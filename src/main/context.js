'use strict';

// Builds what is sent to the model: system prompt, reference text chosen from a
// mode's files, transcript excerpts and the user turn. Pure functions only.

const FULL_BUDGET = 60000; // characters of reference text that can go in whole
const FOCUS_BUDGET = 150000; // a single focused file may be this long
const SEARCH_BUDGET = 36000; // when files are too many, the best passages up to this size
const CHUNK_SIZE = 1400;
const TRANSCRIPT_TAIL = 6000;

function tokenize(text) {
  // Letters, combining marks and digits, so Malayalam words stay in one piece.
  return (String(text).toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || []).filter((t) => t.length > 1);
}

function chunkText(text, size = CHUNK_SIZE) {
  const chunks = [];
  let current = '';
  const push = () => {
    if (current.trim()) chunks.push(current.trim());
    current = '';
  };
  for (const paragraph of String(text).split(/\n\s*\n/)) {
    const piece = paragraph.trim();
    if (!piece) continue;
    if (piece.length > size) {
      push();
      for (let i = 0; i < piece.length; i += size) chunks.push(piece.slice(i, i + size));
      continue;
    }
    if (current.length + piece.length + 2 > size) push();
    current += (current ? '\n\n' : '') + piece;
  }
  push();
  return chunks;
}

// Okapi BM25 over small in-memory chunks. Returns indexes, best first.
function rankChunks(chunks, query, k1 = 1.4, b = 0.75) {
  const queryTerms = [...new Set(tokenize(query))];
  if (!queryTerms.length || !chunks.length) return [];
  const docs = chunks.map((c) => tokenize(c));
  const avgLen = docs.reduce((n, d) => n + d.length, 0) / docs.length || 1;
  const df = new Map();
  for (const doc of docs) {
    for (const term of new Set(doc)) df.set(term, (df.get(term) || 0) + 1);
  }
  const scored = docs.map((doc, index) => {
    const tf = new Map();
    for (const term of doc) tf.set(term, (tf.get(term) || 0) + 1);
    let score = 0;
    for (const term of queryTerms) {
      const f = tf.get(term);
      if (!f) continue;
      const idf = Math.log(1 + (docs.length - df.get(term) + 0.5) / (df.get(term) + 0.5));
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * doc.length) / avgLen)));
    }
    return { index, score };
  });
  return scored.filter((s) => s.score > 0).sort((a, b2) => b2.score - a.score).map((s) => s.index);
}

function fileBlock(name, text) {
  return `<file name="${String(name).replace(/"/g, "'")}">\n${text}\n</file>`;
}

// files: [{ id, name, text }]
// Returns { text, strategy: 'none' | 'focus' | 'full' | 'search', used: [names] }
function buildReference({ files = [], focusFileId = null, query = '' }) {
  const usable = files.filter((f) => f.text && f.text.trim());
  if (!usable.length) return { text: '', strategy: 'none', used: [] };

  const focus = focusFileId ? usable.find((f) => f.id === focusFileId) : null;
  if (focus) {
    return {
      text: fileBlock(focus.name, focus.text.slice(0, FOCUS_BUDGET)),
      strategy: 'focus',
      used: [focus.name],
    };
  }

  const total = usable.reduce((n, f) => n + f.text.length, 0);
  if (total <= FULL_BUDGET) {
    return {
      text: usable.map((f) => fileBlock(f.name, f.text)).join('\n\n'),
      strategy: 'full',
      used: usable.map((f) => f.name),
    };
  }

  // Too much to send whole: pick the passages that best match the question
  // and the recent conversation.
  const entries = [];
  usable.forEach((file, fileIndex) => {
    chunkText(file.text).forEach((chunk, chunkIndex) => {
      // The file name is searchable too, so "Asha" finds the Asha script.
      entries.push({ fileIndex, chunkIndex, chunk, haystack: `${file.name}\n${chunk}` });
    });
  });
  let order = rankChunks(entries.map((e) => e.haystack), query);
  if (!order.length) {
    // No usable query: take the opening of each file, in turn.
    order = entries.map((e, i) => ({ i, key: e.chunkIndex * 10000 + e.fileIndex }))
      .sort((a, b) => a.key - b.key).map((x) => x.i);
  }
  const picked = [];
  let size = 0;
  for (const index of order) {
    const entry = entries[index];
    if (size + entry.chunk.length > SEARCH_BUDGET) {
      if (picked.length) break;
      continue;
    }
    picked.push(entry);
    size += entry.chunk.length;
  }
  picked.sort((a, b) => a.fileIndex - b.fileIndex || a.chunkIndex - b.chunkIndex);
  const byFile = new Map();
  for (const entry of picked) {
    if (!byFile.has(entry.fileIndex)) byFile.set(entry.fileIndex, []);
    byFile.get(entry.fileIndex).push(entry.chunk);
  }
  const blocks = [];
  for (const [fileIndex, chunks] of byFile) {
    blocks.push(fileBlock(usable[fileIndex].name, chunks.join('\n[...]\n')));
  }
  const listing = usable.map((f) => `- ${f.name}`).join('\n');
  return {
    text: `${blocks.join('\n\n')}\n\n<all_file_names note="only the passages above were loaded; pick a script in Koode to load one file in full">\n${listing}\n</all_file_names>`,
    strategy: 'search',
    used: [...byFile.keys()].map((i) => usable[i].name),
  };
}

function formatClock(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

const SPEAKER_NAMES = { me: 'Me', them: 'Them', call: 'Call' };

function formatTranscript(lines, { maxChars = Infinity } = {}) {
  const rows = lines.map((l) => `[${formatClock(l.t)}] ${SPEAKER_NAMES[l.speaker] || 'Call'}: ${l.text}`);
  if (maxChars === Infinity) return rows.join('\n');
  // Keep the end of the conversation: that is where help is needed.
  const kept = [];
  let size = 0;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (size + rows[i].length > maxChars && kept.length) break;
    kept.unshift(rows[i]);
    size += rows[i].length + 1;
  }
  const prefix = kept.length < rows.length ? '[earlier part of the call left out]\n' : '';
  return prefix + kept.join('\n');
}

function languageRule(outputLanguage) {
  if (outputLanguage === 'Malayalam') {
    return 'Answer in Malayalam, written in Malayalam script. Keep names and technical terms in English.';
  }
  if (outputLanguage === 'match') {
    return 'Answer in the language the user writes in. If they typed nothing, use the language most of the call is in.';
  }
  return 'Answer in English. When you quote words for the user to say, keep them in the language of the script or of the call.';
}

function buildSystem({ settings = {}, mode = null, reference = '', inSession = false }) {
  const who = settings.userName ? settings.userName : 'the user';
  const core = [
    `You are Koode, a quiet on-screen companion for ${who}. You help during calls and at the desk.`,
    'You may be given a screenshot of their screen, a live transcript of the call they are on, instructions for the current mode, and reference files.',
    '',
    'How to answer:',
    '- Lead with the answer, or with the exact words to say. Keep it short enough to read at a glance: a few lines or bullets, no preamble and no closing remarks.',
    '- The one exception to short: when the user asks to see a script, a file or any other text in full, write out all of it, in its own order and wording, leaving nothing out and summarising nothing. Length does not matter then.',
    '- You are talking to the user, not to the other person on the call. Put words meant to be spoken aloud in a quote block (lines starting with ">").',
    '- Stay grounded in the transcript, the screenshot, the mode instructions and the reference files. When they do not hold the answer, say so in one line. Never invent names, numbers, prices or promises.',
    '- The transcript is automatic speech recognition of speech that may mix Malayalam and English. Expect small errors and read for meaning. "Me" is the user, "Them" is the other side, "Call" is audio where the speaker is not known.',
    `- ${languageRule(settings.outputLanguage)}`,
  ];
  if (inSession) {
    core.push('- A call is in progress. Speed matters more than polish.');
  }
  const blocks = [{ type: 'text', text: core.join('\n') }];

  const parts = [];
  if (mode && mode.context && mode.context.trim()) {
    parts.push(`<mode name="${String(mode.name).replace(/"/g, "'")}">\n${mode.context.trim()}\n</mode>`);
  }
  if (reference) {
    parts.push(`<reference_files>\n${reference}\n</reference_files>`);
  }
  if (parts.length) {
    // Stable between questions in one call, so it is marked for prompt caching.
    blocks.push({ type: 'text', text: parts.join('\n\n'), cache_control: { type: 'ephemeral' } });
  }
  return blocks;
}

const ASSIST_IN_CALL = [
  'Assist me now.',
  'From the latest part of the transcript, work out where the conversation is and give me what to say or do next.',
  'If the other side has just asked something, answer that first.',
  'If a script is in the reference files, find our place in it and give me the next lines.',
].join(' ');

const ASSIST_AT_DESK = [
  'Assist me now.',
  'Look at my screen and help with what I am most likely doing: answer the question on screen, or explain the main thing shown, in a few lines.',
].join(' ');

// history: [{ role: 'user' | 'assistant', text }]
function buildMessages({ question = '', history = [], transcript = [], screenshot = null, inSession = false }) {
  const messages = [];
  for (const turn of history.slice(-8)) {
    if (!turn.text) continue;
    messages.push({ role: turn.role === 'assistant' ? 'assistant' : 'user', content: turn.text });
  }
  // The API needs alternating roles that start with the user.
  const cleaned = [];
  for (const m of messages) {
    if (!cleaned.length && m.role !== 'user') continue;
    if (cleaned.length && cleaned[cleaned.length - 1].role === m.role) {
      cleaned[cleaned.length - 1].content += `\n\n${m.content}`;
    } else {
      cleaned.push({ ...m });
    }
  }
  if (cleaned.length && cleaned[cleaned.length - 1].role === 'user') cleaned.pop();

  const content = [];
  if (transcript.length) {
    content.push({
      type: 'text',
      text: `<live_transcript>\n${formatTranscript(transcript, { maxChars: TRANSCRIPT_TAIL })}\n</live_transcript>`,
    });
  } else if (inSession) {
    content.push({ type: 'text', text: '<live_transcript>\n(nothing has been said yet)\n</live_transcript>' });
  }
  if (screenshot) {
    content.push({
      type: 'image',
      source: { type: 'base64', media_type: screenshot.mediaType, data: screenshot.data },
    });
  }
  const ask = question.trim() || (inSession ? ASSIST_IN_CALL : ASSIST_AT_DESK);
  content.push({ type: 'text', text: ask });
  cleaned.push({ role: 'user', content });
  return cleaned;
}

// What retrieval should match against: the question plus the last things said.
function retrievalQuery({ question = '', transcript = [] }) {
  const tail = transcript.slice(-12).map((l) => l.text).join(' ');
  return `${question} ${tail}`.trim();
}

function buildSummaryRequest({ transcript, settings = {}, modeName = '' }) {
  const language = settings.outputLanguage === 'Malayalam'
    ? 'Malayalam (Malayalam script; names and technical terms in English)'
    : settings.outputLanguage === 'match'
      ? 'the language most of the call is in'
      : 'English';
  const system = [
    'You turn a call transcript into notes the user can act on.',
    'The transcript is automatic speech recognition of speech that may mix Malayalam and English, so read for meaning and do not quote garbled words.',
    'If the transcript is too short or too unclear to summarise, say that in one line instead of inventing content.',
  ].join(' ');
  const user = [
    `<transcript mode="${String(modeName).replace(/"/g, "'")}">`,
    formatTranscript(transcript, { maxChars: 120000 }),
    '</transcript>',
    '',
    'Write the notes as a JSON object and nothing else:',
    '{"title": "<at most 8 words naming the call>", "summary": "<markdown>"}',
    `Write both in ${language}.`,
    'The summary starts with "## Action items" (one line each, with the owner when known; leave the section out if there are none), then two to four short sections with "## " headings for the main topics, each a few one-line points.',
    'However long the call was, keep the notes to what fits on one screen: at most ten action items and at most six points in a section.',
  ].join('\n');
  return { system, user };
}

// Reads a JSON string that starts at `from`, just after its opening quote.
// `closed` is false when the text ends before the closing quote; then what
// there is of the string is returned, without an escape that was cut in half.
function readJsonString(text, from) {
  let i = from;
  let end = text.length;
  let closed = false;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"') {
      end = i;
      closed = true;
      break;
    }
    if (ch === '\\') {
      const size = text[i + 1] === 'u' ? 6 : 2;
      if (i + size > text.length) {
        end = i;
        break;
      }
      i += size;
    } else {
      i += 1;
    }
  }
  // Models sometimes put real line breaks inside the string, which JSON forbids.
  const body = text.slice(from, end)
    .replace(/\r\n?|\n/g, '\\n')
    .replace(/\t/g, '\\t')
    .replace(/[\u0000-\u001f]/g, '');
  try {
    // A pair of \u escapes cut between its halves leaves half a character.
    const value = JSON.parse(`"${body}"`).replace(/[\ud800-\udbff]$/, '');
    return { value, closed, end };
  } catch {
    return null;
  }
}

// The notes when the reply is not valid JSON: it stopped before the closing
// brace because the notes ran past the length limit, or it has line breaks
// inside a string. Without this the raw JSON would be shown as the notes.
function salvageSummary(text) {
  const summaryAt = /"summary"\s*:\s*"/.exec(text);
  if (!summaryAt) return null;
  const body = readJsonString(text, summaryAt.index + summaryAt[0].length);
  if (!body || !body.value.trim()) return null;
  if (body.closed) {
    // After the notes only a title and the closing brace may follow. Anything
    // else means the notes held a quote that was not escaped, and reading on
    // would silently drop the rest of them: leave that to the plain reading.
    const rest = text.slice(body.end + 1);
    if (!/^\s*,?\s*("title"\s*:\s*"(?:[^"\\]|\\.)*"?)?\s*\}?[^"]*$/.test(rest)) return null;
  }
  const titleRe = /"title"\s*:\s*"/;
  const before = text.slice(0, summaryAt.index);
  let title = null;
  let titleAt = titleRe.exec(before);
  if (titleAt) {
    title = readJsonString(before, titleAt.index + titleAt[0].length);
  } else if (body.closed) {
    const after = text.slice(body.end + 1);
    titleAt = titleRe.exec(after);
    if (titleAt) title = readJsonString(after, titleAt.index + titleAt[0].length);
  }
  let summary = body.value;
  if (!body.closed) {
    // The last line is most likely half a sentence.
    const lastBreak = summary.trimEnd().lastIndexOf('\n');
    if (lastBreak > 0) summary = summary.slice(0, lastBreak);
  }
  return {
    title: (title && title.closed && title.value.trim().slice(0, 120)) || 'Untitled session',
    summary: summary.trim(),
    cut: !body.closed,
  };
}

function parseSummary(raw) {
  const text = String(raw || '').trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(text.slice(start, end + 1));
      if (parsed && typeof parsed.summary === 'string') {
        return {
          title: String(parsed.title || '').trim().slice(0, 120) || 'Untitled session',
          summary: parsed.summary.trim(),
        };
      }
    } catch { /* fall through */ }
  }
  if (start >= 0) {
    const salvaged = salvageSummary(text.slice(start));
    if (salvaged) return salvaged.cut ? salvaged : { title: salvaged.title, summary: salvaged.summary };
  }
  const lines = text.split('\n').filter((l) => l.trim());
  const first = (lines[0] || '').replace(/^#+\s*/, '').trim();
  return { title: first.slice(0, 80) || 'Untitled session', summary: text };
}

module.exports = {
  tokenize,
  chunkText,
  rankChunks,
  buildReference,
  formatClock,
  formatTranscript,
  buildSystem,
  buildMessages,
  retrievalQuery,
  buildSummaryRequest,
  parseSummary,
  FULL_BUDGET,
};
