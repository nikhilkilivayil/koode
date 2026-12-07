'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const ctx = require('../src/main/context');

test('tokenize keeps Malayalam words whole', () => {
  assert.deepEqual(ctx.tokenize('ശമ്പളം discuss ചെയ്യാം, OK?'), ['ശമ്പളം', 'discuss', 'ചെയ്യാം', 'ok']);
});

test('chunkText splits on paragraphs and hard-splits long ones', () => {
  const text = `${'a'.repeat(900)}\n\n${'b'.repeat(900)}\n\n${'c'.repeat(3000)}`;
  const chunks = ctx.chunkText(text, 1400);
  assert.equal(chunks[0].length, 900);
  assert.equal(chunks[1].length, 900);
  assert.ok(chunks.slice(2).every((c) => c.length <= 1400));
  assert.equal(chunks.slice(2).join('').length, 3000);
});

test('rankChunks puts the matching passage first', () => {
  const chunks = ['fees and pricing are twelve percent', 'holiday plans for onam', 'notice period is two months'];
  assert.equal(ctx.rankChunks(chunks, 'what is the notice period')[0], 2);
  assert.deepEqual(ctx.rankChunks(chunks, ''), []);
});

test('buildReference: none, full, focus and search strategies', () => {
  assert.equal(ctx.buildReference({ files: [] }).strategy, 'none');

  const small = [{ id: 'a', name: 'A.md', text: 'alpha text' }, { id: 'b', name: 'B.md', text: 'beta text' }];
  const full = ctx.buildReference({ files: small });
  assert.equal(full.strategy, 'full');
  assert.ok(full.text.includes('<file name="A.md">') && full.text.includes('beta text'));

  const focus = ctx.buildReference({ files: small, focusFileId: 'b' });
  assert.equal(focus.strategy, 'focus');
  assert.ok(!focus.text.includes('alpha text') && focus.text.includes('beta text'));

  const big = [];
  for (let i = 0; i < 40; i += 1) {
    big.push({ id: `f${i}`, name: `Call_Script_Person${i}.md`, text: `Script for person ${i}.\n\n${'filler words here. '.repeat(250)}` });
  }
  big[17].name = 'Call_Script_Asha.md';
  big[17].text = `Opening for Asha: thank her for the audit note.\n\n${'filler words here. '.repeat(250)}`;
  const search = ctx.buildReference({ files: big, query: 'Hello Asha good afternoon' });
  assert.equal(search.strategy, 'search');
  assert.ok(search.used.includes('Call_Script_Asha.md'), 'the file named after the person greeted is picked');
  assert.ok(search.text.length < 45000);
  assert.ok(search.text.includes('all_file_names'));

  const noQuery = ctx.buildReference({ files: big, query: '' });
  assert.equal(noQuery.strategy, 'search');
  assert.ok(noQuery.used.length > 5, 'without a query, the openings of many files are used');
});

test('formatTranscript keeps the end of a long call', () => {
  const lines = [];
  for (let i = 0; i < 200; i += 1) lines.push({ t: i * 5, speaker: i % 2 ? 'them' : 'me', text: `line number ${i}` });
  const out = ctx.formatTranscript(lines, { maxChars: 600 });
  assert.ok(out.startsWith('[earlier part of the call left out]'));
  assert.ok(out.includes('line number 199'));
  assert.ok(!out.includes('line number 3\n'));
  assert.ok(ctx.formatTranscript(lines.slice(0, 2)).includes('[0:05] Them: line number 1'));
  assert.equal(ctx.formatClock(3725), '1:02:05');
});

test('buildMessages: roles alternate, assist text differs in and out of a call', () => {
  const history = [
    { role: 'user', text: 'first question' },
    { role: 'assistant', text: 'first answer' },
    { role: 'user', text: 'orphan question without answer' },
  ];
  const messages = ctx.buildMessages({ question: 'next?', history, screenshot: { mediaType: 'image/jpeg', data: 'AAAA' } });
  assert.deepEqual(messages.map((m) => m.role), ['user', 'assistant', 'user']);
  const last = messages[2].content;
  assert.equal(last[0].type, 'image');
  assert.equal(last[1].text, 'next?');

  const desk = ctx.buildMessages({ question: '' });
  assert.ok(desk[0].content[0].text.includes('Look at my screen'));
  const call = ctx.buildMessages({ question: '', inSession: true, transcript: [{ t: 3, speaker: 'them', text: 'What is the fee?' }] });
  assert.ok(call[0].content[0].text.includes('[0:03] Them: What is the fee?'));
  assert.ok(call[0].content[1].text.includes('next lines'));
});

test('buildSystem adds mode and files as a cached block and follows the language setting', () => {
  const plain = ctx.buildSystem({ settings: { outputLanguage: 'English' } });
  assert.equal(plain.length, 1);
  assert.ok(/short enough to read at a glance/.test(plain[0].text), 'answers are short by default');
  assert.ok(/in full, write out all of it/.test(plain[0].text), 'but a script asked for in full is written in full');
  const rich = ctx.buildSystem({
    settings: { outputLanguage: 'Malayalam', userName: 'Nikhil' },
    mode: { name: 'Board "calls"', context: 'Follow the script.' },
    reference: '<file name="x">y</file>',
    inSession: true,
  });
  assert.equal(rich.length, 2);
  assert.ok(rich[0].text.includes('Nikhil') && rich[0].text.includes('Malayalam script'));
  assert.deepEqual(rich[1].cache_control, { type: 'ephemeral' });
  assert.ok(rich[1].text.includes("<mode name=\"Board 'calls'\">") && rich[1].text.includes('<reference_files>'));
});

test('parseSummary reads JSON, tolerates wrapping text, falls back to plain text', () => {
  assert.deepEqual(
    ctx.parseSummary('Here you go:\n{"title": "Fee review call", "summary": "## Action items\\n- Send note"}\nDone'),
    { title: 'Fee review call', summary: '## Action items\n- Send note' },
  );
  const plain = ctx.parseSummary('# Short call\nNothing clear was said.');
  assert.equal(plain.title, 'Short call');
  assert.ok(plain.summary.includes('Nothing clear'));
  assert.equal(ctx.parseSummary('').title, 'Untitled session');
});

test('parseSummary keeps notes whose JSON was cut off or is not quite JSON', () => {
  // The reply stopped at the length limit: no closing quote, no closing brace.
  const cut = ctx.parseSummary('{"title": "ഫീസ് ചർച്ച", "summary": "## Action items\\n- Nikhil: note അയക്കുക\\n\\n## Fees\\n- 12 percent on closing\\n- The board reviews fe');
  assert.deepEqual(cut, {
    title: 'ഫീസ് ചർച്ച',
    summary: '## Action items\n- Nikhil: note അയക്കുക\n\n## Fees\n- 12 percent on closing',
    cut: true,
  });

  // Stopped in the middle of an escape.
  const midEscape = ctx.parseSummary('{"title": "A", "summary": "## One\\n- first point\\n- second\\');
  assert.equal(midEscape.summary, '## One\n- first point');
  assert.equal(midEscape.cut, true);

  // Stopped inside the title: nothing to keep, so the plain reading applies.
  assert.equal(ctx.parseSummary('{"title": "Half a ti').cut, undefined);

  // Real line breaks inside the string. Complete, so not marked as cut.
  assert.deepEqual(
    ctx.parseSummary('```json\n{"title": "B", "summary": "## One\n- point"}\n```'),
    { title: 'B', summary: '## One\n- point' },
  );

  // A quote that was not escaped: the rest must not be dropped silently.
  const quoted = ctx.parseSummary('{"title": "C", "summary": "He said "no" twice\n- and more"}');
  assert.ok(quoted.summary.includes('twice') && quoted.summary.includes('and more'));
});
