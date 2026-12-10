'use strict';

// The only bridge between the pages and the main process. Channels are listed
// explicitly; pages cannot reach anything else.

const { contextBridge, ipcRenderer } = require('electron');

const INVOKE = new Set([
  'state:get', 'settings:set', 'keys:set', 'keys:test',
  'modes:save', 'modes:delete', 'modes:activate', 'modes:focus', 'modes:addFiles', 'modes:removeFile',
  'ask', 'ask:cancel', 'chat:new', 'turn:screenshot',
  'session:start', 'session:pause', 'session:resume', 'session:stop',
  'history:list', 'history:get', 'history:trash', 'history:export', 'history:summarise',
  'shortcuts:set', 'clipboard:write', 'open:external', 'permission:open', 'data:open', 'app:quit',
  'log:show', 'copy:make', 'copy:reveal', 'usage:get', 'usage:plan',
  'account:get', 'account:signin', 'account:cancel', 'account:signout', 'account:setup', 'account:removeSetup',
  'backup:now', 'backup:open', 'account:privacy',
]);
const SEND = new Set(['audio', 'audio:system-unavailable', 'overlay:height', 'overlay:hide', 'overlay:blur', 'settings:open', 'diag', 'overlay:pointer', 'overlay:drag', 'overlay:mini']);
const LISTEN = new Set(['state', 'engine', 'command', 'copy', 'usage', 'account']);

contextBridge.exposeInMainWorld('koode', {
  invoke(channel, ...args) {
    if (!INVOKE.has(channel)) return Promise.reject(new Error(`Unknown channel: ${channel}`));
    return ipcRenderer.invoke(channel, ...args);
  },
  send(channel, ...args) {
    if (SEND.has(channel)) ipcRenderer.send(channel, ...args);
  },
  on(channel, listener) {
    if (!LISTEN.has(channel)) return () => {};
    const wrapped = (_event, payload) => listener(payload);
    ipcRenderer.on(channel, wrapped);
    return () => ipcRenderer.removeListener(channel, wrapped);
  },
});
