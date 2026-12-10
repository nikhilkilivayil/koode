'use strict';

// Defaults for a fresh install: settings, shortcuts and starter modes.

const APP_NAME = 'Koode';

// Koode's privacy policy on the web (its source is in site/). Google shows the same
// address on its sign-in page; the sign-in window and Settings > About open it.
const PRIVACY_URL = 'https://koode-mac.netlify.app/privacy/';

const MODELS = [
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (balanced, recommended)' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (fastest)' },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (deepest)' },
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2 (most capable, slower)' },
];

const TRANSCRIPTION_LANGUAGES = [
  { id: 'ml-en', label: 'Malayalam + English (mixed)' },
  { id: 'auto', label: 'Detect automatically (any mix)' },
  { id: 'en', label: 'English' },
  { id: 'ml', label: 'Malayalam' },
  { id: 'hi', label: 'Hindi' },
  { id: 'ta', label: 'Tamil' },
];

const OUTPUT_LANGUAGES = [
  { id: 'English', label: 'English' },
  { id: 'Malayalam', label: 'Malayalam' },
  { id: 'match', label: 'Same language as the question' },
];

const DEFAULT_SETTINGS = {
  userName: '',
  model: 'claude-sonnet-5-5',
  transcriptionLanguage: 'ml-en',
  outputLanguage: 'English',
  useScreen: true,
  hideFromCapture: false,
  panelOpacity: 0.62, // how solid the bar and panels are (0.3 to 1); lower shows more of the screen behind
  openAtLogin: false,
  captureSystemAudio: true,
  micDeviceId: 'default',
  autoSummary: true,
  repairScript: true, // rewrite English that arrives in Malayalam letters
  usdToInr: 93, // rupees for one US dollar, for the amounts on the Usage page (about the rate of December 2026)
  activeModeId: 'general',
  focusFileId: null,
  overlayPosition: null, // { x, y } once the user has moved it
  shortcuts: {},
};

// scope: always  = registered globally for as long as the app runs
//        visible = registered globally only while the bar is on screen
//        focused = works only while the bar has keyboard focus
const SHORTCUTS = [
  { id: 'toggleOverlay', label: 'Show or hide Koode', accel: 'CommandOrControl+\\', scope: 'always' },
  { id: 'assist', label: 'Ask about the screen or the call', accel: 'CommandOrControl+Return', scope: 'visible' },
  { id: 'toggleSession', label: 'Start or stop listening', accel: 'CommandOrControl+Shift+\\', scope: 'always' },
  { id: 'newChat', label: 'Start a new chat', accel: 'CommandOrControl+R', scope: 'focused' },
  { id: 'openSettings', label: 'Open settings', accel: 'CommandOrControl+,', scope: 'focused' },
  { id: 'moveUp', label: 'Move the bar up', accel: 'CommandOrControl+Up', scope: 'visible' },
  { id: 'moveDown', label: 'Move the bar down', accel: 'CommandOrControl+Down', scope: 'visible' },
  { id: 'moveLeft', label: 'Move the bar left', accel: 'CommandOrControl+Left', scope: 'visible' },
  { id: 'moveRight', label: 'Move the bar right', accel: 'CommandOrControl+Right', scope: 'visible' },
  { id: 'scrollUp', label: 'Scroll the answer up', accel: 'CommandOrControl+Shift+Up', scope: 'visible' },
  { id: 'scrollDown', label: 'Scroll the answer down', accel: 'CommandOrControl+Shift+Down', scope: 'visible' },
];

// Settings that say how Koode behaves. They go along to another Mac in an
// installer (preset.js). Where its windows sit and which microphone it uses
// belong to one Mac and stay there.
const CARRIED_SETTINGS = [
  'model', 'transcriptionLanguage', 'outputLanguage', 'useScreen', 'captureSystemAudio',
  'autoSummary', 'repairScript', 'panelOpacity', 'shortcuts', 'usdToInr',
];
// What follows a person from Mac to Mac when they sign in (backup.js): the
// same, and their name, which an installer made for someone else leaves out.
const ACCOUNT_SETTINGS = [...CARRIED_SETTINGS, 'userName'];

const GENERAL_MODE_ID = 'general';

// Starter modes. They are ordinary, editable modes after the first launch.
const STARTER_MODES = [
  {
    id: GENERAL_MODE_ID,
    name: 'General',
    context: '',
    locked: true,
  },
  {
    id: 'starter-hiring-call',
    name: 'Hiring or invitation call',
    context: [
      'I am the one running this call: I am inviting or assessing the other person.',
      'If a call script is attached, treat it as the plan. Work out where we are in it from the',
      'transcript and give me the next lines to say, in order, close to the script wording.',
      'When the other person asks something the script does not cover, give me a short, honest',
      'answer from the reference files, or say plainly that the files do not cover it.',
      'Keep a running list of what they have told me and any follow-up I promised.',
    ].join(' '),
  },
  {
    id: 'starter-sales-call',
    name: 'Sales conversation',
    context: [
      'I am selling. Help me understand what the buyer needs before I pitch.',
      'When they raise a concern, give me one calm reply and one question that moves us forward.',
      'Use prices, features and case details only from the reference files. If something is',
      'missing there, tell me to check instead of guessing.',
    ].join(' '),
  },
  {
    id: 'starter-team-meeting',
    name: 'Team meeting',
    context: [
      'This is an internal meeting. Track decisions, owners and dates as they come up.',
      'When I ask for help, give me the open points and a clear next step for each.',
      'Point out when two people seem to mean different things by the same word.',
    ].join(' '),
  },
  {
    id: 'starter-class',
    name: 'Class or talk',
    context: [
      'I am listening to a class or a talk. Explain what is being said in simple words,',
      'define any term the speaker uses without explaining, and keep the key points in order.',
      'When I ask, suggest one good question I could raise.',
    ].join(' '),
  },
];

function mergedShortcuts(overrides = {}) {
  return SHORTCUTS.map((s) => {
    const has = Object.prototype.hasOwnProperty.call(overrides, s.id);
    return { ...s, accel: has ? overrides[s.id] : s.accel, isDefault: !has };
  });
}

module.exports = {
  APP_NAME,
  PRIVACY_URL,
  MODELS,
  TRANSCRIPTION_LANGUAGES,
  OUTPUT_LANGUAGES,
  DEFAULT_SETTINGS,
  SHORTCUTS,
  CARRIED_SETTINGS,
  ACCOUNT_SETTINGS,
  STARTER_MODES,
  GENERAL_MODE_ID,
  mergedShortcuts,
};
