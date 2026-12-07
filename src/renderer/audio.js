'use strict';

// Captures the microphone ("me") and the computer's own sound ("them") while a
// session runs, and hands 16 kHz PCM blocks to the main process.
// Silence is not sent: each source has a gate that opens on sound, keeps a
// short lead-in, and closes a few seconds after the sound stops.

(function initAudio() {
  const SAMPLE_RATE = 16000;
  const BLOCK = 4000; // samples per block: 250 ms
  const PRE_ROLL = 3; // blocks kept before speech starts (0.75 s)
  const HANG = 10; // blocks sent after speech ends (2.5 s), so the segment can close
  // Loudness (RMS) above which a microphone block counts as sound. A quiet room
  // with the browser's automatic gain sits around 0.005 to 0.01; speech starts near 0.03.
  const MIC_GATE = 0.012;

  class Gate {
    constructor(minThreshold) {
      this.min = minThreshold;
      this.noise = minThreshold / 3;
      this.hang = 0;
      this.pre = [];
    }

    // Returns the blocks that should be sent now (possibly none).
    push(block, rms) {
      const threshold = Math.max(this.min, this.noise * 3);
      if (rms > threshold) {
        const out = [...this.pre, block];
        this.pre = [];
        this.hang = HANG;
        return out;
      }
      this.noise = this.noise * 0.95 + rms * 0.05;
      if (this.hang > 0) {
        this.hang -= 1;
        return [block];
      }
      this.pre.push(block);
      if (this.pre.length > PRE_ROLL) this.pre.shift();
      return [];
    }
  }

  class Capture {
    // onInfo(name, data): optional sink for technical notes (set-up, levels).
    constructor({ onChunk, onLevel, onProblem, onInfo }) {
      this.onChunk = onChunk;
      this.onLevel = onLevel;
      this.onProblem = onProblem;
      this.onInfo = typeof onInfo === 'function' ? onInfo : () => {};
      this.stats = {};
      this.ctx = null;
      this.streams = [];
      this.nodes = {};
      this.sending = false;
      this.mixed = false;
      this.running = false;
      this.engine = ''; // 'worklet' or 'script', for diagnostics
    }

    async start({ micDeviceId = 'default', systemAudio = true } = {}) {
      if (this.running) return;
      this.running = true;
      this.sending = true;
      const ctx = new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: 'interactive' });
      this.ctx = ctx;
      try {
        await ctx.audioWorklet.addModule('pcm-worklet.js');
        this.engine = 'worklet';
      } catch {
        // Some setups refuse to load worklet files; the older in-page
        // processor does the same job.
        this.engine = 'script';
      }
      if (this.ctx !== ctx) return; // stopped while loading
      this.stats = {};
      this.onInfo('audio:context', { engine: this.engine, sampleRate: ctx.sampleRate, state: ctx.state });
      // The graph must end somewhere for the processors to run; this ends in silence.
      this.sink = ctx.createGain();
      this.sink.gain.value = 0;
      this.sink.connect(ctx.destination);

      try {
        const mic = await navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: micDeviceId && micDeviceId !== 'default' ? { ideal: micDeviceId } : undefined,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: 1,
          },
        });
        const [micTrack] = mic.getAudioTracks();
        const micSettings = micTrack && micTrack.getSettings ? micTrack.getSettings() : {};
        this.onInfo('audio:mic', {
          ok: true,
          sampleRate: micSettings.sampleRate || null,
          channels: micSettings.channelCount || null,
          echoCancellation: micSettings.echoCancellation === undefined ? null : micSettings.echoCancellation,
        });
        this._attach(mic, 'me', new Gate(MIC_GATE));
      } catch (error) {
        this.onInfo('audio:mic', { ok: false, error: `${error && error.name}: ${error && error.message}` });
        this.onProblem({ source: 'me', error });
      }

      if (systemAudio && this.ctx === ctx) {
        try {
          const display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
          for (const track of display.getVideoTracks()) track.stop(); // only the sound is wanted
          const [audioTrack] = display.getAudioTracks();
          if (!audioTrack || audioTrack.readyState === 'ended') {
            throw new Error('no system audio track');
          }
          audioTrack.addEventListener('ended', () => {
            if (this.running) this.onProblem({ source: 'them', error: new Error('system audio ended') });
          });
          const sysSettings = audioTrack.getSettings ? audioTrack.getSettings() : {};
          this.onInfo('audio:system', {
            ok: true,
            sampleRate: sysSettings.sampleRate || null,
            channels: sysSettings.channelCount || null,
          });
          this._attach(new MediaStream([audioTrack]), 'them', new Gate(0.002));
        } catch (error) {
          this.onInfo('audio:system', { ok: false, error: `${error && error.name}: ${error && error.message}` });
          this.onProblem({ source: 'them', error });
        }
      }
      if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
    }

    // Returns a node that calls onBlock(pcmArrayBuffer, rms) every 250 ms.
    _tap(onBlock) {
      if (this.engine === 'worklet') {
        const node = new AudioWorkletNode(this.ctx, 'pcm-capture', { numberOfInputs: 1, numberOfOutputs: 1 });
        node.port.onmessage = (event) => onBlock(event.data.pcm, event.data.rms);
        return node;
      }
      const node = this.ctx.createScriptProcessor(4096, 1, 1);
      let buffer = new Int16Array(BLOCK);
      let filled = 0;
      let sumSquares = 0;
      node.onaudioprocess = (event) => {
        const samples = event.inputBuffer.getChannelData(0);
        for (let i = 0; i < samples.length; i += 1) {
          const sample = Math.max(-1, Math.min(1, samples[i]));
          sumSquares += sample * sample;
          buffer[filled] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
          filled += 1;
          if (filled === BLOCK) {
            onBlock(buffer.buffer, Math.sqrt(sumSquares / BLOCK));
            buffer = new Int16Array(BLOCK);
            filled = 0;
            sumSquares = 0;
          }
        }
      };
      return node;
    }

    _attach(stream, source, gate) {
      if (!this.ctx) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      this.streams.push(stream);
      const stat = { blocks: 0, sent: 0, peak: 0 };
      this.stats[source] = stat;
      const node = this._tap((pcm, rms) => {
        this.onLevel(source, rms);
        stat.blocks += 1;
        if (rms > stat.peak) stat.peak = rms;
        if (!this.sending) return;
        // Once mixed, the system sound is heard through the microphone's node.
        if (this.mixed && source === 'them' && this.nodes.me) return;
        for (const block of gate.push(pcm, rms)) {
          stat.sent += 1;
          this.onChunk(this.mixed ? 'me' : source, block);
        }
      });
      const input = this.ctx.createMediaStreamSource(stream);
      input.connect(node);
      node.connect(this.sink);
      this.nodes[source] = { input, node };
      if (this.mixed) this._applyMix();
    }

    setSending(on) {
      this.sending = on;
    }

    // Blocks heard and sent per source since the last call, with the loudest level.
    takeStats() {
      const out = {};
      for (const [source, stat] of Object.entries(this.stats)) {
        out[source] = { blocks: stat.blocks, sent: stat.sent, peak: Math.round(stat.peak * 10000) / 10000 };
        stat.blocks = 0;
        stat.sent = 0;
        stat.peak = 0;
      }
      return out;
    }

    // When only one transcription stream is available, the system sound is
    // added to the microphone signal so both sides land in that one stream.
    setMixed(on) {
      this.mixed = on;
      this._applyMix();
    }

    _applyMix() {
      const { me, them } = this.nodes;
      if (!this.mixed || !me || !them || them.joined) return;
      them.input.connect(me.node);
      them.joined = true;
    }

    async stop() {
      this.running = false;
      this.sending = false;
      for (const stream of this.streams) {
        for (const track of stream.getTracks()) track.stop();
      }
      this.streams = [];
      for (const { node } of Object.values(this.nodes)) {
        if (node.port) node.port.onmessage = null;
        else node.onaudioprocess = null;
      }
      this.nodes = {};
      const ctx = this.ctx;
      this.ctx = null;
      if (ctx) await ctx.close().catch(() => {});
    }
  }

  window.KAudio = { Capture, Gate };
}());
