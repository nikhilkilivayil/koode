// Audio worklet: turns the incoming audio into 250 ms blocks of 16-bit PCM
// and posts them to the page. The AudioContext runs at 16 kHz, so no
// resampling is needed here.

const BLOCK = 4000; // samples per message at 16 kHz

class PcmCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Int16Array(BLOCK);
    this.filled = 0;
    this.sumSquares = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input.length) return true;
    const channels = input.length;
    const frames = input[0].length;
    for (let i = 0; i < frames; i += 1) {
      let sample = 0;
      for (let c = 0; c < channels; c += 1) sample += input[c][i];
      sample /= channels;
      if (sample > 1) sample = 1;
      else if (sample < -1) sample = -1;
      this.sumSquares += sample * sample;
      this.buffer[this.filled] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
      this.filled += 1;
      if (this.filled === BLOCK) {
        const out = this.buffer;
        const rms = Math.sqrt(this.sumSquares / BLOCK);
        this.port.postMessage({ pcm: out.buffer, rms }, [out.buffer]);
        this.buffer = new Int16Array(BLOCK);
        this.filled = 0;
        this.sumSquares = 0;
      }
    }
    return true;
  }
}

registerProcessor('pcm-capture', PcmCapture);
