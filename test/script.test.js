'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { needsScriptRepair, buildScriptRepairRequest, acceptRepair, REPAIR_MODEL } = require('../src/main/script');

test('a line is sent for a rewrite only when it looks like English in Malayalam letters', () => {
  // Spoken English that came back in Malayalam letters (real transcriber output).
  assert.equal(needsScriptRepair('സോ, നൗ വി വിൽ കണ്ടിന്യൂ ഇൻ ഇംഗ്ലീഷ്. ആ, സോ ദാറ്റ്സ് എ പ്രോബ്ലം.'), true);
  assert.equal(needsScriptRepair('സിക്സ്റ്റി നയൻ മിനിറ്റ്സ്.'), true);
  assert.equal(needsScriptRepair('പിന്നെ, സോ വാട്ട് ഐ ആം ടെല്ലിങ് ഈസ് ദാറ്റ്, ഉം…'), true);
  // Plain Malayalam, with the loanwords such speech normally has.
  assert.equal(needsScriptRepair('ആ സോഫ്റ്റ്‌വെയറിൽ ഞാൻ പറയണ മലയാളം എഴുതി കാണിക്കണില്ലേ നോക്കിയേ.'), false);
  assert.equal(needsScriptRepair('ആറുമണിക്ക് മീറ്റിംഗ് മാറ്റിവെച്ചു. എട്ടുമണിക്കാ മീറ്റിംഗ്.'), false);
  assert.equal(needsScriptRepair('എനിക്ക് മലയാളത്തിൽ സംസാരിക്കാൻ പറ്റുമോ?'), false);
  // Already in English, or empty.
  assert.equal(needsScriptRepair('So this is a test call.'), false);
  assert.equal(needsScriptRepair(''), false);
});

test('the rewrite request carries the line and asks for the small model', () => {
  const request = buildScriptRepairRequest('സോ യു ക്യാൻ ചെക്ക് ദാറ്റ്.');
  assert.ok(request.system.includes('Malayalam') && request.system.includes('Rewritten:'));
  assert.equal(request.user, 'Line: സോ യു ക്യാൻ ചെക്ക് ദാറ്റ്.');
  assert.equal(REPAIR_MODEL, 'claude-haiku-5-5');
});

test('a rewrite is accepted only when it changes script and nothing else', () => {
  const line = 'പിന്നെ, സോ വാട്ട് ഐ ആം ടെല്ലിങ് ഈസ് ദാറ്റ്, നാളെ വരാം.';
  assert.equal(
    acceptRepair(line, 'പിന്നെ, so what I am telling is that, നാളെ വരാം.'),
    'പിന്നെ, so what I am telling is that, നാളെ വരാം.',
  );
  // Labels and quotes around the reply are dropped.
  assert.equal(acceptRepair('സോ യു ക്യാൻ ചെക്ക് ദാറ്റ്.', 'Rewritten: "So you can check that."'), 'So you can check that.');
  // Unchanged, empty, or no more English than before.
  assert.equal(acceptRepair(line, line), null);
  assert.equal(acceptRepair(line, ''), null);
  assert.equal(acceptRepair('ഞാൻ വരാം.', 'ഞാൻ വരാം'), null);
  // A Malayalam word that was not in the line: the model changed more than the script.
  assert.equal(acceptRepair(line, 'പിന്നെ, so what I am telling is that, നാളെ രാവിലെ വരാം.'), null);
  // A reply that is far longer than the line is a comment, not a rewrite.
  assert.equal(acceptRepair('സോ യു ക്യാൻ ചെക്ക് ദാറ്റ്.', `So you can check that. ${'Note: this line was spoken in English. '.repeat(6)}`), null);
});
