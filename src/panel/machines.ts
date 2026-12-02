import { mountBadge, mountButton } from '@openchamber/sdk/ui';
import type { BadgeProps } from '@openchamber/sdk/ui';
import { add, box, h, note, sectionTitle } from './dom.ts';
import type { Scope } from './dom.ts';
import { columns } from './model.ts';
import type { App, Machine, State } from './types.ts';
import { FROM_REMOTE_LINE, INSTALL_CONFIRM, machineProblem, statusWord } from './words.ts';

const ui: { confirming?: string } = {};

const named = (parent: Element, label: string): void => {
  parent.lastElementChild?.setAttribute('aria-label', label);
};

const copyLine = (item: HTMLElement, scope: Scope, machine: Machine, app: App): void => {
  if (machine.copy === 'ready' || machine.copy === 'unknown') return;
  const line = box(item, 'ss-mrow-copy');
  line.dataset.focus = `copy|${machine.id}`;
  if (machine.copy === 'managedElsewhere' && machine.managedBy) {
    line.dataset.stack = 'true';
    add(line, h('span', undefined, `Managed from ${machine.managedBy}`));
    add(line, h('span', 'ss-mrow-managed', `To manage it from here, open Settings Sync on ${machine.name} and choose Manage from here instead.`));
    return;
  }
  if (machine.copy === 'managedElsewhere') {
    scope.hold(mountButton(line, {
      label: 'Manage from here',
      variant: 'outline',
      size: 'sm',
      onClick: () => void app.act(() => app.client.takeOver(machine.id, machine.name), `Could not manage ${machine.name} from here`, { tone: 'success', title: `${machine.name} is managed from here now` }),
    }));
    named(line, `Manage ${machine.name} from here`);
    return;
  }
  const update = machine.copy === 'outdated';
  if (ui.confirming !== machine.id) {
    scope.hold(mountButton(line, {
      label: update ? 'Update there' : 'Install Settings Sync there',
      variant: 'outline',
      size: 'sm',
      onClick: () => {
        ui.confirming = machine.id;
        app.redraw();
      },
    }));
    named(line, `${update ? 'Update' : 'Install'} Settings Sync on ${machine.name}`);
    return;
  }
  line.dataset.confirm = 'true';
  note(line, 'info', INSTALL_CONFIRM(machine.name));
  const actions = box(line, 'ss-actions');
  scope.hold(mountButton(actions, {
    label: update ? 'Yes, update' : 'Yes, install',
    size: 'sm',
    onClick: () => {
      ui.confirming = undefined;
      void app.act(() => app.client.install(machine.id, machine.name), `Could not ${update ? 'update' : 'install'} Settings Sync on ${machine.name}`, { tone: 'success', title: `Settings Sync ${update ? 'updated' : 'installed'} on ${machine.name}` });
    },
  }));
  scope.hold(mountButton(actions, {
    label: 'Cancel',
    variant: 'ghost',
    size: 'sm',
    onClick: () => {
      ui.confirming = undefined;
      app.redraw();
    },
  }));
};

export const THIS_BADGE: BadgeProps = { label: 'This machine', tone: 'success' };

export const renderMachineList = (root: HTMLElement, scope: Scope, state: State, app: App): void => {
  if (!state.machines.some((machine) => machine.id === ui.confirming)) ui.confirming = undefined;
  const section = box(root, 'ss-stack ss-machines');
  section.dataset.focus = 'machines';
  sectionTitle(section, 'Machines');
  const list = add(section, h('ul', 'ss-mlist'));
  list.setAttribute('aria-label', 'Machines');
  for (const machine of columns(state)) {
    const item = add(list, h('li', 'ss-mrow'));
    item.dataset.machine = machine.id;
    item.dataset.focus = `list|${machine.id}`;
    if (machine.thisMachine) item.dataset.here = 'true';
    const main = box(item, 'ss-mrow-main');
    const title = box(main, 'ss-mrow-title');
    add(title, h('span', 'ss-mrow-name', machine.name)).title = machine.name;
    if (machine.thisMachine) scope.hold(mountBadge(title, THIS_BADGE));
    if (machine.id === state.parentId) scope.hold(mountBadge(title, { label: 'Parent', tone: 'primary' }));
    if (machine.source === 'link') box(main, 'ss-row-sub', 'Added with a device link');
    const problem = machine.online || machine.reach === 'relay' ? machineProblem(machine) : undefined;
    if (problem) box(main, 'ss-row-sub ss-mrow-problem', problem);
    const status = box(item, 'ss-status ss-mrow-status');
    add(status, h('span', 'ss-dot')).dataset.on = String(machine.online);
    add(status, h('span', undefined, statusWord(machine)));
    if (!machine.online) status.title = machineProblem(machine) ?? '';
    const action = box(item, 'ss-mrow-action');
    scope.hold(mountButton(action, { label: 'Settings', variant: 'outline', size: 'sm', onClick: () => app.go({ kind: 'machine', id: machine.id }) }));
    named(action, `Settings for ${machine.name}`);
    copyLine(item, scope, machine, app);
  }
  if (state.appConnections.length === 0) return;
  for (const hidden of state.hiddenConnections) {
    const line = box(section, 'ss-hidden-line');
    line.dataset.focus = `hidden|${hidden.key}`;
    add(line, h('span', 'ss-row-sub', `Not synced: ${hidden.name} ·`));
    scope.hold(mountButton(line, {
      label: 'Sync again',
      variant: 'outline',
      size: 'sm',
      onClick: () => void app.act(() => app.client.show(hidden.key, hidden.name), `Could not sync ${hidden.name} again`, { tone: 'success', title: `${hidden.name} is synced again` }),
    }));
    named(line, `Sync ${hidden.name} again`);
  }
  note(section, 'muted', FROM_REMOTE_LINE);
};
