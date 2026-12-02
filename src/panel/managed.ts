import { mountButton } from '@openchamber/sdk/ui';
import { add, box, h, note } from './dom.ts';
import type { Scope } from './dom.ts';
import type { App, State } from './types.ts';
import { ago, isMachineRow, MACHINE_LABEL, rowLabel, viewLabel, viewOf } from './words.ts';

const ui: { confirming: boolean } = { confirming: false };

export const renderManaged = (root: HTMLElement, scope: Scope, state: State, managedBy: string, app: App): void => {
  const page = box(root, 'ss-page');
  page.dataset.focus = 'managed';
  const here = state.machines.find((machine) => machine.thisMachine)?.name ?? 'This machine';
  add(page, h('h2', 'ss-h', `${here} is managed from ${managedBy}. Make changes there.`));

  add(page, h('h3', 'ss-section', `Last received from ${managedBy}:`));
  const received = [...state.received].sort((a, b) => b.at - a.at);
  if (received.length === 0) note(page, 'muted', 'Nothing received yet.');
  else {
    const list = box(page, 'ss-rows');
    list.setAttribute('role', 'list');
    for (const entry of received) {
      const item = box(list, 'ss-row');
      item.setAttribute('role', 'listitem');
      const main = box(item, 'ss-row-main');
      box(main, 'ss-row-title', rowLabel({ id: entry.rowId }));
      box(main, 'ss-row-sub', `${isMachineRow(entry.rowId) ? MACHINE_LABEL : viewLabel(viewOf(entry.rowId))}${entry.from && entry.from !== managedBy ? ` · from ${entry.from}` : ''}`);
      box(item, 'ss-row-side', ago(entry.at, app.now()));
    }
  }

  const bottom = box(page, 'ss-stack ss-gap');
  bottom.dataset.focus = 'manage-here';
  if (!ui.confirming) {
    scope.hold(mountButton(box(bottom, 'ss-cell-actions'), {
      label: 'Manage from here instead',
      variant: 'outline',
      size: 'sm',
      onClick: () => {
        ui.confirming = true;
        app.redraw();
      },
    }));
    return;
  }
  note(bottom, 'warning', `Settings Sync on ${managedBy} will stop managing this machine.`);
  const actions = box(bottom, 'ss-actions');
  scope.hold(mountButton(actions, {
    label: 'Yes, manage from here',
    onClick: () => {
      ui.confirming = false;
      void app.act(() => app.client.manageHere(), 'Could not manage this machine from here', { tone: 'success', title: 'This machine is managed from here now' });
    },
  }));
  scope.hold(mountButton(actions, {
    label: 'Cancel',
    variant: 'ghost',
    onClick: () => {
      ui.confirming = false;
      app.redraw();
    },
  }));
};
