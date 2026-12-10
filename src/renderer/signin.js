'use strict';

// The sign-in window: shown instead of the bar when Google sign-in is set up
// in this copy of Koode and nobody is signed in. The signing in itself happens
// in the person's browser, on Google's page; this window only sends them there
// and waits.

(function initSignIn() {
  const { h, mark } = window.K;
  const api = window.koode;
  const root = document.getElementById('root');
  let state = null;
  let asked = false; // "use without sign-in" was pressed once and waits for a second press

  async function signIn() {
    asked = false;
    await api.invoke('account:signin');
  }

  function render() {
    if (!state) return;
    const busy = Boolean(state.signingIn);
    const withoutSignIn = state.setupMac ? h('button', {
      class: 'link', type: 'button', id: 'without',
      onclick: async () => {
        if (!asked) {
          asked = true;
          render();
          return;
        }
        await api.invoke('account:removeSetup');
      },
    }, asked
      ? 'Press again to take sign-in off this Mac. Koode then opens without it, and nothing is backed up.'
      : 'Use Koode without sign-in on this Mac') : null;

    const parts = [
      h('span', { class: 'mark', html: mark(46) }),
      h('h1', {}, 'Sign in to Koode'),
      h('p', { class: 'lead' }, 'Your sessions, modes and settings are kept in a folder of your own Google Drive, so they are with you on any Mac you sign in on.'),
      h('button', { class: 'go', type: 'button', id: 'go', disabled: busy, onclick: signIn }, busy ? 'Waiting for Google in your browser…' : 'Sign in with Google'),
      busy ? h('button', { class: 'link', type: 'button', id: 'cancel', onclick: () => api.invoke('account:cancel') }, 'Cancel') : null,
      state.error ? h('p', { class: 'problem', role: 'alert' }, state.error) : null,
      h('ul', { class: 'points' },
        h('li', {}, 'You sign in on Google’s own page, in your browser. Koode never sees your password.'),
        h('li', {}, `In your Drive, Koode can reach only the folder it makes itself, “${state.folderName}”.`),
        h('li', {}, 'The API keys stay on this Mac. They are never part of the backup.')),
      h('div', { class: 'foot' },
        withoutSignIn,
        h('div', { class: 'row' },
          h('button', { class: 'link', type: 'button', id: 'privacy', onclick: () => api.invoke('account:privacy') }, 'Privacy policy'),
          h('button', { class: 'link', type: 'button', id: 'quit', onclick: () => api.invoke('app:quit') }, 'Quit Koode'))),
    ];
    root.replaceChildren(...parts.filter(Boolean));
  }

  api.on('account', (next) => {
    state = next;
    render();
  });
  api.invoke('account:get').then((first) => {
    state = first;
    render();
  });
}());
