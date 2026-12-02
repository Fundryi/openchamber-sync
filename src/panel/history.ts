import { back, BACK_TO_MACHINES, box, heading, note } from './dom.ts';
import type { Scope } from './dom.ts';
import { historyText } from './model.ts';
import type { App, State } from './types.ts';
import { ago } from './words.ts';

export const renderHistory = (root: HTMLElement, scope: Scope, state: State, app: App): void => {
  const page = box(root, 'ss-page');
  back(page, BACK_TO_MACHINES, () => app.go({ kind: 'overview' }));
  heading(page, 'History', 'What Settings Sync did from this machine, newest first.');
  if (state.history.length === 0) {
    note(page, 'muted', 'Nothing yet. Every copy shows up here.');
    return;
  }
  const rows = box(page, 'ss-rows');
  for (const entry of [...state.history].sort((a, b) => b.at - a.at)) {
    const row = box(rows, 'ss-row');
    box(box(row, 'ss-row-main'), 'ss-row-title', historyText(entry, state));
    box(row, 'ss-row-side', ago(entry.at, app.now())).title = new Date(entry.at).toLocaleString();
  }
};
