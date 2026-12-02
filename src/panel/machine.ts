import { mountBadge, mountButton, mountSwitch, mountTextField } from '@openchamber/sdk/ui';
import { add, back, BACK_TO_MACHINES, box, h, note, sectionTitle } from './dom.ts';
import type { Scope } from './dom.ts';
import { keptBundles } from './model.ts';
import { keepRows } from './overview.ts';
import type { App, Machine, State } from './types.ts';
import { FROM_REMOTE } from './client.ts';
import { ago, CATEGORY_NOTES, connectionLine, machineProblem, NOT_READY, PLAIN_HTTP_NOTE, rowLabel, statusWord, STOP_CONFIRM, viewsLabel, MACHINE_LABEL } from './words.ts';

const ui: { id?: string; name: string; removing: boolean } = { name: '', removing: false };

export const renderMachine = (root: HTMLElement, scope: Scope, state: State, machine: Machine, app: App): void => {
  if (ui.id !== machine.id) Object.assign(ui, { id: machine.id, name: machine.name, removing: false });
  const isParent = machine.id === state.parentId;
  const page = box(root, 'ss-page');
  back(page, BACK_TO_MACHINES, () => app.go({ kind: 'overview' }));

  const head = box(page, 'ss-head');
  const title = box(head, 'ss-card-head');
  add(title, h('h2', 'ss-h', machine.name));
  if (isParent) scope.hold(mountBadge(title, { label: 'Parent', tone: 'primary' }));
  const status = box(head, 'ss-status');
  add(status, h('span', 'ss-dot')).dataset.on = String(machine.online);
  add(status, h('span', undefined, machine.online
    ? `${statusWord(machine)}${machine.lastReadAt ? ` · settings read ${ago(machine.lastReadAt, app.now())}` : ''}`
    : `${statusWord(machine)}.${machineProblem(machine) ? ` ${machineProblem(machine)}` : ''}`));
  add(head, h('p', 'ss-lead', connectionLine(machine))).dataset.focus = 'connection';
  if (machine.plainHttp === true && !machine.thisMachine) add(head, h('p', 'ss-lead', PLAIN_HTTP_NOTE));
  const problem = machine.online ? machineProblem(machine) : undefined;
  if (problem) note(page, 'warning', problem);
  if (machine.copy !== 'ready' && machine.copy !== 'unknown') note(page, 'warning', NOT_READY(machine));

  if (isParent) {
    note(page, 'muted', 'This is the parent. The other machines are compared with it. To change that, open another machine and make it the parent.');
  } else {
    const parent = box(page, 'ss-stack');
    parent.dataset.focus = 'parent';
    scope.hold(mountButton(box(parent, 'ss-actions'), {
      label: 'Make this the parent',
      variant: 'outline',
      onClick: () => void app.act(() => app.client.parent(machine.id), 'Could not change the parent', { tone: 'info', title: `${machine.name} is the parent now`, body: 'Nothing was changed on any machine. The others are compared with it now.' }),
    }));
    note(parent, 'muted', 'Nothing changes on any machine. The others are then compared with this one.');

    sectionTitle(page, 'Follows the parent in');
    note(page, 'muted', 'Off: differences in that category are not counted for this machine.');
    const switches = box(page, 'ss-switches');
    switches.dataset.focus = 'follow';
    const follow = state.follow[machine.id]?.categories ?? {};
    for (const category of state.categories) {
      const handle = scope.hold(mountSwitch(switches, {
        label: category.label,
        description: CATEGORY_NOTES[category.id],
        checked: follow[category.id] ?? category.defaultOn,
        onChange: (on) => {
          handle.update({ checked: on });
          void app.act(() => app.client.follow(machine.id, category.id, on), `Could not turn ${category.label} ${on ? 'on' : 'off'}`);
        },
      }));
    }

    const kept = keptBundles(state, machine.id);
    if (kept.length > 0) {
      sectionTitle(page, `Kept different here (${kept.length})`);
      const rows = box(page, 'ss-rows');
      for (const bundle of kept) {
        const item = box(rows, 'ss-row');
        item.dataset.focus = `kept|${bundle.key}`;
        const main = box(item, 'ss-row-main');
        box(main, 'ss-row-title', rowLabel(bundle.lead));
        box(main, 'ss-row-sub', bundle.lead.category === 'machine' ? MACHINE_LABEL : viewsLabel(bundle.rows.map((row) => row.view)));
        scope.hold(mountButton(box(item, 'ss-actions'), { label: 'Follow again', variant: 'outline', size: 'sm', onClick: () => void app.act(() => keepRows(app, bundle.rows, machine.id, false), 'Could not save it') }));
      }
    }
  }

  if (machine.source === 'app') {
    sectionTitle(page, 'Name');
    note(page, 'muted', FROM_REMOTE);
  } else renameForm(page, scope, machine, app);

  if (machine.thisMachine) {
    note(page, 'muted', 'It is always in the list.');
    return;
  }
  const fromRemote = machine.source === 'app';
  sectionTitle(page, fromRemote ? 'Stop syncing' : 'Remove');
  const remove = box(page, 'ss-stack');
  remove.dataset.focus = 'remove';
  if (!ui.removing) {
    scope.hold(mountButton(box(remove, 'ss-actions'), {
      label: fromRemote ? `Stop syncing ${machine.name}` : 'Remove',
      variant: 'outline',
      onClick: () => {
        ui.removing = true;
        app.redraw();
      },
    }));
    return;
  }
  if (fromRemote) note(remove, 'warning', STOP_CONFIRM(machine.name));
  else note(remove, 'warning', `Takes ${machine.name} out of Settings Sync. Its settings stay as they are.`);
  const confirm = box(remove, 'ss-actions');
  scope.hold(mountButton(confirm, {
    label: fromRemote ? 'Yes, stop syncing' : 'Yes, remove',
    variant: 'destructive',
    onClick: () => void app.act(() => app.client.remove(machine.id), fromRemote ? `Could not stop syncing ${machine.name}` : 'Could not remove the machine', fromRemote ? { tone: 'info', title: `Stopped syncing ${machine.name}`, body: 'Its settings were not changed.' } : { tone: 'info', title: `Removed ${machine.name}`, body: 'Its settings were not changed.' }).then((done) => {
      ui.removing = false;
      if (done) app.go({ kind: 'overview' });
      else app.redraw();
    }),
  }));
  scope.hold(mountButton(confirm, {
    label: 'Cancel',
    variant: 'ghost',
    onClick: () => {
      ui.removing = false;
      app.redraw();
    },
  }));
};

const renameForm = (page: HTMLElement, scope: Scope, machine: Machine, app: App): void => {
  const form = box(page, 'ss-form');
  form.dataset.focus = 'rename';
  const actions = h('div', 'ss-actions');
  const changed = (): boolean => ui.name.trim() !== '' && ui.name.trim() !== machine.name;
  const rename = scope.hold(mountButton(actions, {
    label: 'Rename',
    variant: 'outline',
    disabled: !changed(),
    onClick: () => void app.act(() => app.client.rename(machine.id, ui.name.trim()), 'Could not rename the machine'),
  }));
  scope.hold(mountTextField(form, {
    label: 'Name',
    value: ui.name,
    helper: 'Up to 60 characters.',
    onChange: (value) => {
      ui.name = value;
      rename.update({ disabled: !changed() });
    },
  }));
  add(form, actions);
};
