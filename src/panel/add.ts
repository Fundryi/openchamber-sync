import { mountButton, mountTextField } from '@openchamber/sdk/ui';
import { add, back, box, h, heading, next, note, step, steps } from './dom.ts';
import type { Scope } from './dom.ts';
import { draft, takeLink } from './draft.ts';
import type { App, State } from './types.ts';
import { WHERE_DEVICES, WHERE_LINK } from './words.ts';

const ADDED_BODY = 'It shows in the machine list now.';

const picker = (page: HTMLElement, scope: Scope, state: State, app: App): void => {
  const section = box(page, 'ss-stack');
  section.dataset.focus = 'remote';
  add(section, h('h3', 'ss-h', 'Add a machine from Remote Instances'));
  const open = state.appConnections.filter((connection) => !connection.added);
  if (open.length === 0) {
    note(section, 'muted', 'All your Remote Instances are added.');
    return;
  }
  const list = add(section, h('ul', 'ss-mlist'));
  list.setAttribute('aria-label', 'Remote Instances not added yet');
  for (const connection of open) {
    const item = add(list, h('li', 'ss-mrow ss-pickrow'));
    item.dataset.focus = `remote|${connection.key}`;
    add(box(item, 'ss-mrow-main'), h('span', 'ss-mrow-name', connection.name)).title = connection.name;
    const action = box(item, 'ss-mrow-action');
    scope.hold(mountButton(action, {
      label: 'Add',
      variant: 'outline',
      size: 'sm',
      onClick: () => void app.act(() => app.client.addApp(connection.key, connection.name), `Could not add ${connection.name}`, { tone: 'success', title: `Added ${connection.name}`, body: ADDED_BODY }).then((done) => {
        if (done) app.go({ kind: 'overview' });
      }),
    }));
    action.lastElementChild?.setAttribute('aria-label', `Add ${connection.name}`);
  }
  note(section, 'muted', `Names come from ${WHERE_DEVICES}.`);
};

const linkForm = (page: HTMLElement, scope: Scope, state: State, app: App): void => {
  const list = steps(page);
  step(list, 1, `On the machine you want to add, open ${WHERE_LINK}.`);
  step(list, 2, 'Copy the link it shows.');
  const paste = step(list, 3, 'Paste it here and name the machine.');
  const actions = h('div', 'ss-actions');
  const ready = (): boolean => draft.link.trim() !== '' && draft.name.trim() !== '';
  const send = scope.hold(mountButton(actions, {
    label: 'Add',
    disabled: !ready(),
    onClick: () => {
      const name = draft.name.trim();
      const link = takeLink();
      const before = new Set(state.machines.map((machine) => machine.id));
      void app.act(() => app.client.add(link, name), 'Could not add the machine').then((done) => {
        draft.link = '';
        if (!done) {
          app.redraw();
          return;
        }
        const added = app.state().machines.find((machine) => !before.has(machine.id));
        draft.name = '';
        app.say({ tone: 'success', title: `Added ${added?.name ?? 'the machine'}`, body: ADDED_BODY });
        app.go({ kind: 'overview' });
      });
    },
  }));
  scope.hold(mountTextField(paste, {
    label: 'Device link',
    value: draft.link,
    mono: true,
    password: true,
    helper: 'Each link works once. It only works on your home network or VPN.',
    onChange: (value) => {
      draft.link = value;
      send.update({ disabled: !ready() });
    },
  }));
  scope.hold(mountTextField(paste, {
    label: 'Name',
    placeholder: 'For example: Server',
    helper: 'How this machine is called here.',
    value: draft.name,
    onChange: (value) => {
      draft.name = value;
      send.update({ disabled: !ready() });
    },
  }));
  add(paste, actions);
};

export const renderAdd = (root: HTMLElement, scope: Scope, state: State, app: App): void => {
  const page = box(root, 'ss-page');
  const first = state.machines.length === 0;
  const remote = state.appConnections.length > 0;
  if (first) {
    heading(page, 'Settings Sync');
    add(page, h('p', 'ss-intro', 'See the OpenChamber settings of your machines side by side. Copy a setting from one machine to another with one click; nothing changes on its own.'));
    if (!remote) add(page, h('h3', 'ss-h', 'Add a machine'));
  } else {
    back(page, scope, () => app.go({ kind: 'overview' }));
    heading(page, 'Add a machine');
  }

  if (remote) {
    picker(page, scope, state, app);
    add(page, h('h3', 'ss-h ss-gap', 'Not in Remote Instances? Paste a device link instead.'));
  }
  linkForm(page, scope, state, app);
  if (!remote) note(page, 'muted', 'Add this machine the same way. It is not included on its own.');
  next(page, first ? 'add a second machine, then choose the parent.' : 'the machine shows up in the machine list.');
};
