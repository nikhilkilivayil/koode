'use strict';

// Mixed Malayalam + English speech. The transcriber sometimes writes words
// that were spoken in English with Malayalam letters ("സോ, നൗ വി വിൽ കണ്ടിന്യൂ
// ഇൻ ഇംഗ്ലീഷ്" for "So, now we will continue in English"). These helpers decide
// when a line is worth a rewrite, build the request for the model, and check
// the reply before it replaces the line.

const MALAYALAM_LETTER = /\p{Script=Malayalam}/u;
const MALAYALAM_WORDS = /[\p{Script=Malayalam}‌‍]+/gu;
const LATIN_LETTERS = /\p{Script=Latin}/gu;

// The model used for the rewrite: small and quick, because the line is short
// and the corrected text should land while the conversation is still there.
const REPAIR_MODEL = 'claude-haiku-5-5';

// English words as the transcriber spells them in Malayalam letters. Mostly
// function words and numbers: a Malayalam sentence borrows nouns freely
// (സോഫ്റ്റ്‌വെയർ, മീറ്റിംഗ്) but rarely says "is", "that" or "should".
const ENGLISH_IN_MALAYALAM = new Set([
  // pronouns, articles
  'ഐ', 'ഐം', 'അയാം', 'യു', 'യൂ', 'വി', 'വീ', 'ഹി', 'ഹീ', 'ഷി', 'ഷീ', 'ഇറ്റ്', 'ഇറ്റ്സ്', 'ദെം',
  'മൈ', 'യുവർ', 'യോർ', 'ഔവർ', 'മീ', 'അസ്', 'ദ', 'ദി', 'എ', 'ആൻ', 'ദിസ്', 'ദാറ്റ്', 'ദാറ്റ്സ്', 'ദീസ്', 'ദോസ്',
  // be, do, have, modals
  'ഈസ്', 'ഇസ്', 'ആം', 'ആർ', 'വാസ്', 'ബി', 'ബീൻ', 'ഡു', 'ഡസ്', 'ഡിഡ്', 'ഡോണ്ട്', 'ഹാവ്', 'ഹാസ്', 'ഹാഡ്',
  'വിൽ', 'വുഡ്', 'ഷുഡ്', 'കുഡ്', 'ക്യാൻ', 'കാൻ', 'മസ്റ്റ്', 'നോട്ട്',
  // prepositions, conjunctions, question words
  'ഇൻ', 'ഓൺ', 'ഓഫ്', 'ടു', 'ഫോർ', 'ഫ്രം', 'വിത്ത്', 'വിത്', 'അറ്റ്', 'ആസ്', 'ബൈ', 'എബൗട്ട്',
  'ആൻഡ്', 'ആന്റ്', 'ഓർ', 'ബട്ട്', 'ഇഫ്', 'ബിക്കോസ്', 'വെൻ', 'വാട്ട്', 'വാട്ട്സ്', 'വൈ', 'ഹൗ', 'വേർ', 'വെയർ', 'ഹൂ', 'വിച്ച്',
  // adverbs and small words
  'സോ', 'നൗ', 'ദെൻ', 'ദെയർ', 'ദേർ', 'ഹിയർ', 'ജസ്റ്റ്', 'വെരി', 'ഓൾസോ', 'ആൾസോ', 'സ്റ്റിൽ', 'എഗെയ്ൻ', 'ഒൺലി',
  'ലൈക്', 'ലൈക്ക്', 'യെസ്', 'നോ', 'പ്ലീസ്', 'താങ്ക്', 'താങ്ക്സ്', 'ഗുഡ്', 'റൈറ്റ്', 'എവരി', 'എനി', 'സം', 'ഓൾ', 'മോർ', 'മച്ച്', 'മെനി',
  // common verbs
  'ഗോ', 'കം', 'സീ', 'തിങ്ക്', 'വാണ്ട്', 'നീഡ്', 'ഗെറ്റ്', 'മേക്ക്', 'ടേക്ക്', 'ഗിവ്', 'ടെൽ', 'സേ', 'ടോക്ക്', 'ടോക്കിങ്',
  'ടെല്ലിങ്', 'ഷോയിങ്', 'ചെക്ക്', 'യൂസ്', 'കണ്ടിന്യൂ',
  // numbers
  'വൺ', 'ത്രീ', 'ഫൈവ്', 'സിക്സ്', 'സെവൻ', 'എയ്റ്റ്', 'നയൻ', 'ടെൻ', 'ട്വന്റി', 'തേർട്ടി', 'ഫോർട്ടി', 'ഫിഫ്റ്റി',
  'സിക്സ്റ്റി', 'സെവന്റി', 'എയ്റ്റി', 'നയന്റി', 'ഹൺഡ്രഡ്', 'തൗസൻഡ്', 'മിനിറ്റ്സ്',
]);

function plain(word) {
  return word.replace(/[‌‍]/g, '');
}

function malayalamWords(text) {
  return (String(text || '').match(MALAYALAM_WORDS) || []).map(plain).filter(Boolean);
}

function latinCount(text) {
  return (String(text || '').match(LATIN_LETTERS) || []).length;
}

// True when the line has Malayalam letters and at least two of its words look
// like English written in them.
function needsScriptRepair(text) {
  if (!text || !MALAYALAM_LETTER.test(text)) return false;
  let hits = 0;
  for (const word of malayalamWords(text)) {
    if (ENGLISH_IN_MALAYALAM.has(word)) {
      hits += 1;
      if (hits >= 2) return true;
    }
  }
  return false;
}

function buildScriptRepairRequest(line) {
  const system = [
    'You repair the writing of one line from a live speech transcript. The speakers mix Malayalam and English.',
    'The speech recogniser sometimes writes words that were SPOKEN IN ENGLISH using Malayalam letters.',
    '',
    'Rewrite the line so that:',
    '- every stretch of two or more words that was spoken in English is written in ordinary English spelling;',
    '- everything spoken in Malayalam stays in Malayalam script exactly as given;',
    '- a single English word used inside a Malayalam sentence (a loanword such as സോഫ്റ്റ്‌വെയർ, മീറ്റിംഗ്, ഓർഡർ) stays as it is;',
    '- nothing is translated, added, removed, reordered or corrected. Keep the punctuation and the order of the words.',
    '',
    'Reply with the rewritten line only: no quotes, no notes. If nothing needs changing, reply with the line unchanged.',
    '',
    'Examples',
    'Line: സോ, നൗ വി വിൽ കണ്ടിന്യൂ ഇൻ ഇംഗ്ലീഷ്. ദാറ്റ്സ് എ പ്രോബ്ലം.',
    'Rewritten: So, now we will continue in English. That\'s a problem.',
    'Line: പിന്നെ, സോ വാട്ട് ഐ ആം ടെല്ലിങ് ഈസ് ദാറ്റ്, നാളെ രാവിലെ വരാം.',
    'Rewritten: പിന്നെ, so what I am telling is that, നാളെ രാവിലെ വരാം.',
    'Line: ആ സോഫ്റ്റ്‌വെയറിൽ മലയാളം എഴുതി കാണിക്കുന്നുണ്ട്. മീറ്റിംഗ് എട്ടുമണിക്കാ.',
    'Rewritten: ആ സോഫ്റ്റ്‌വെയറിൽ മലയാളം എഴുതി കാണിക്കുന്നുണ്ട്. മീറ്റിംഗ് എട്ടുമണിക്കാ.',
  ].join('\n');
  return { system, user: `Line: ${line}` };
}

// Returns the rewritten line when it is safe to use, otherwise null.
function acceptRepair(original, reply) {
  let text = String(reply || '').replace(/\s+/g, ' ').trim();
  text = text.replace(/^(Rewritten|Line)\s*:\s*/i, '').trim();
  const quoted = text.match(/^["“'](.*)["”']$/);
  if (quoted) text = quoted[1].trim();
  if (!text || text === original) return null;
  if (text.length > original.length * 2 + 20 || text.length < original.length * 0.3) return null;
  // The rewrite may only turn Malayalam-letter words into English ones; it
  // must not bring in Malayalam words that were not in the line.
  const had = new Set(malayalamWords(original));
  for (const word of malayalamWords(text)) {
    if (!had.has(word)) return null;
  }
  if (latinCount(text) <= latinCount(original)) return null;
  return text;
}

module.exports = { REPAIR_MODEL, needsScriptRepair, buildScriptRepairRequest, acceptRepair };
