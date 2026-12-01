import { connectHost } from '@openchamber/sdk';
import { applyHostReady } from '@openchamber/sdk/ui';
import { startApp } from './app.ts';

const host = connectHost();
const TAB_KEY = 'panel-tab';
const root = document.querySelector<HTMLElement>('#root');
if (!root) throw new Error('Missing #root');
let started = false;
host.onReady((context) => {
  applyHostReady(context, document.documentElement);
  if (started) return;
  started = true;
  startApp(root, (request) => host.serviceRequest(request), {
    get: () => host.storage.get(TAB_KEY),
    set: (tab) => void host.storage.set(TAB_KEY, tab).catch(() => undefined),
  });
});
