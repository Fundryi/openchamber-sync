import { mountBadge, mountBanner, mountButton, mountCheckbox, mountSelect, mountSwitch } from '@openchamber/sdk/ui';
import type { CheckboxHandle } from '@openchamber/sdk/ui';
import type { CategoryId } from '../shared/types.ts';
import { add, box, h, labelled, line, note } from './dom.ts';
import type { Scope } from './dom.ts';
import type { Result } from './client.ts';
import { renderMachineList, THIS_BADGE } from './machines.ts';
import { checkNow, currentTab, renderTab, renderTabBar, tabHeadline } from './tabs.ts';
import { bundleApply, bundleFix, bundleNew, bundleTake, cardOrder, columns, copyText, diffOf, linesOf, machineBundles, needsDecision, parentDefault, quietCounts, splitSlots, targets, valueAt, visibleBundles } from './model.ts';
import type { Bundle, Line } from './model.ts';
import type { App, ApplyItem, Difference, Machine, Row, State } from './types.ts';
import { closed, count, describe, FORCE_CONFIRM, RESET_LABEL, machineProblem, NOT_READY, NOW_LABEL, PARENT_LABEL, plainText, SLOT_NOW, rowLabel, rowsName, STATE_BADGES, viewNote, statusWord, MACHINE_NOTE } from './words.ts';

const selected = new Set<string>();
const more = new Set<string>();
const forcing = new Set<string>();
const full = new Set<string>();
const ui: { showAll: boolean; machine?: string; quiet: boolean } = { showAll: false, quiet: false };

const NAME_REM = 14;
const MACHINE_REM = 12;

const subOf = (state: State, bundle: Bundle): string => (bundle.lead.category === 'machine' ? MACHINE_NOTE : viewNote(bundle.rows.map((row) => row.view), state.separateWindows));

const valueLines = (parent: Node, state: State, row: Row, machine: Machine, key: string, strong: boolean): number => {
  const isParent = machine.id === state.parentId;
  const slots = !isParent && splitSlots(row, machine.id) ? (['desktop', 'web'] as const) : [undefined];
  for (const slot of slots) {
    const who = isParent ? PARENT_LABEL(machine.name, row.view === 'computer' ? machine.mainWindow : undefined) : slot ? SLOT_NOW(machine.name, slot) : NOW_LABEL(machine.name);
    const described = describe(key === '' ? undefined : valueAt(row, machine.id, key, slot));
    const look = [described.unset ? 'ss-unset' : strong ? 'ss-strong' : '', machine.thisMachine ? 'ss-here' : ''].filter(Boolean).join(' ');
    labelled(parent, who, row.values[machine.id] ? described.text : '—', look || undefined);
  }
  return slots.length;
};
const parentName = (state: State): string => state.machines.find((machine) => machine.id === state.parentId)?.name ?? 'the parent';
const bulkLabel = (settings: number, from: string, targets: readonly string[]): string => `Copy ${count(settings, 'setting')} from ${from} to ${targets.length === 1 ? targets[0] : `${targets.length} machines`}`;

const targetCount = (items: readonly ApplyItem[]): number => new Set(items.map((item) => item.to)).size;

const changedText = (difference: Difference): string | undefined => {
  if (!needsDecision(difference)) return undefined;
  if (difference.changedOn === 'parent') return 'The parent changed';
  return difference.changedOn === 'machine' ? 'This machine changed' : undefined;
};

const reasonOf = (state: State, row: Row, difference: Difference): { tone: 'error' | 'warning' | 'muted'; text: string } | undefined => {
  if (difference.state === 'blocked') {
    if (difference.fix === 'reset') return { tone: 'muted', text: `${parentName(state)} uses OpenChamber's default here.` };
    const unset = parentDefault(state, row, difference.machineId);
    return unset ? { tone: 'muted', text: unset } : { tone: 'error', text: closed(`Cannot be copied here: ${plainText(difference.reason, 'the value cannot be used on this machine', state.machines.map((machine) => machine.name))}`) };
  }
  if (difference.state === 'didNotStick') return { tone: 'warning', text: closed(plainText(difference.reason, 'It was copied, but the machine changed it back', state.machines.map((machine) => machine.name))) };
  return difference.state === 'notFollowed' ? { tone: 'muted', text: 'This category is off for this machine.' } : undefined;
};

const badges = (parent: Node, scope: Scope, difference: Difference, fresh: boolean): void => {
  const wrap = box(parent, 'ss-badges');
  scope.hold(mountBadge(wrap, STATE_BADGES[difference.state]));
  if (fresh) scope.hold(mountBadge(wrap, { label: 'New', tone: 'info' }));
};

const hasFull = (row: Row, lines: readonly Line[]): boolean => Object.keys(row.values).some((id) => lines.some(({ key }) => describe(valueAt(row, id, key)).full !== undefined));

const fulls = (parent: Node, state: State, row: Row, machines: readonly Machine[], lines: readonly Line[], group: boolean): void => {
  const grid = box(parent, 'ss-fulls');
  for (const machine of machines) {
    if (!row.values[machine.id]) continue;
    const isParent = machine.id === state.parentId;
    for (const slot of !isParent && splitSlots(row, machine.id) ? (['desktop', 'web'] as const) : [undefined]) {
      const block = box(grid);
      box(block, 'ss-full-name', isParent ? PARENT_LABEL(machine.name, row.view === 'computer' ? machine.mainWindow : undefined) : slot ? SLOT_NOW(machine.name, slot) : machine.name);
      for (const { key, label } of lines) {
        const described = describe(valueAt(row, machine.id, key, slot));
        add(block, h('pre', 'ss-pre', `${group ? `${label}:\n` : ''}${described.full ?? described.text}`));
      }
    }
  }
};

export const keepRows = async (app: App, rows: readonly Row[], machineId: string, on: boolean): Promise<Result<State>> => {
  let last: Result<State> = { ok: true, value: app.state() };
  for (const row of rows) {
    last = await app.client.keepDifferent(machineId, row.id, on);
    if (!last.ok) return last;
  }
  return last;
};

const keepDifferent = (app: App, bundle: Bundle, machine: Machine, on: boolean): void => {
  void app.act(() => keepRows(app, bundle.rows, machine.id, on), 'Could not save it', on
    ? { tone: 'info', title: `${rowsName(bundle.rows)} stays different on ${machine.name}`, body: 'It is no longer counted. To undo, turn on "Show all settings" and press Follow again.' }
    : { tone: 'info', title: `${rowsName(bundle.rows)} follows the parent again on ${machine.name}`, body: 'If it still differs, it is counted again.' });
};

const forceConfirm = (parent: Node, scope: Scope, state: State, bundle: Bundle, machine: Machine, difference: Difference, app: App): void => {
  const key = `${bundle.key}\n${machine.id}`;
  const fix = bundleFix(state, bundle, machine.id);
  if (fix?.fix !== 'force') return;
  const block = box(parent, 'ss-confirm');
  block.dataset.focus = `force|${key}`;
  note(block, 'info', FORCE_CONFIRM(plainText(difference.reason, 'The value cannot be used there', state.machines.map((entry) => entry.name)), machine.name));
  const answer = box(block, 'ss-actions');
  scope.hold(mountButton(answer, {
    label: 'Yes, copy anyway',
    onClick: () => {
      forcing.delete(key);
      void app.apply(fix.items);
    },
  }));
  scope.hold(mountButton(answer, {
    label: 'Cancel',
    variant: 'ghost',
    onClick: () => {
      forcing.delete(key);
      app.redraw();
    },
  }));
};

const actions = (parent: Node, scope: Scope, state: State, bundle: Bundle, machine: Machine, difference: Difference, app: App, compact: boolean): void => {
  if (difference.state === 'notFollowed') return;
  const wrap = box(parent, compact ? 'ss-cell-actions' : 'ss-actions');
  const size = compact ? 'xs' as const : 'default' as const;
  if (difference.state === 'keepDifferent') {
    scope.hold(mountButton(wrap, { label: 'Follow again', variant: 'outline', size, onClick: () => keepDifferent(app, bundle, machine, false) }));
    return;
  }
  const whole = (items: ApplyItem[]): ApplyItem[] => (items.length === bundle.rows.length ? items : []);
  const item = whole(bundleApply(state, bundle, machine.id));
  const take = whole(bundleTake(state, bundle, machine.id));
  const order = compact ? columns(state).map((entry) => entry.id) : cardOrder(state, machine.id);
  const named = (target: Element, text: { label: string; name: string }): void => {
    if (text.label !== text.name) target.lastElementChild?.setAttribute('aria-label', text.name);
  };
  if (difference.state !== 'blocked' && state.parentId !== undefined) {
    const text = copyText(state, order, state.parentId, machine.id, difference.state === 'didNotStick' ? 'Copy again' : 'Copy');
    scope.hold(mountButton(wrap, { label: text.label, size, disabled: item.length === 0, onClick: () => void app.apply(item) }));
    named(wrap, text);
  }
  const key = `${bundle.key}\n${machine.id}`;
  const fix = difference.state === 'blocked' ? bundleFix(state, bundle, machine.id) : undefined;
  if (fix && state.parentId !== undefined) {
    if (fix.fix === 'reset') {
      scope.hold(mountButton(wrap, { label: RESET_LABEL(machine.name), size, onClick: () => void app.apply(fix.items) }));
    } else if (!forcing.has(key)) {
      const text = copyText(state, order, state.parentId, machine.id, 'Copy');
      scope.hold(mountButton(wrap, {
        label: `${text.label} anyway`,
        size,
        onClick: () => {
          forcing.add(key);
          app.redraw();
        },
      }));
      wrap.lastElementChild?.setAttribute('aria-label', `Copy ${rowsName(bundle.rows)} from ${parentName(state)} to ${machine.name} anyway`);
    } else if (!compact) forceConfirm(parent, scope, state, bundle, machine, difference, app);
  }
  const extra = compact ? h('div', 'ss-more') : wrap;
  if (compact) {
    scope.hold(mountButton(wrap, {
      label: 'More',
      variant: 'ghost',
      size,
      onClick: () => {
        if (more.has(key)) more.delete(key);
        else more.add(key);
        app.redraw();
      },
    }));
    wrap.lastElementChild?.setAttribute('aria-expanded', more.has(key) ? 'true' : 'false');
    if (!more.has(key)) return;
    add(parent, extra);
  }
  scope.hold(mountButton(extra, { label: 'Keep different here', variant: 'outline', size, onClick: () => keepDifferent(app, bundle, machine, true) }));
  if (state.parentId === undefined) return;
  const back = copyText(state, order, machine.id, state.parentId);
  scope.hold(mountButton(extra, { label: back.label, variant: 'outline', size, disabled: take.length === 0, onClick: () => void app.apply(take) }));
  named(extra, back);
};

const shared = (root: HTMLElement, scope: Scope, state: State, app: App): void => {
  const parent = state.machines.find((machine) => machine.id === state.parentId);
  const alone = state.machines.length === 1;
  const away = state.machines.filter((machine) => machine.id !== state.parentId && !machine.online && machine.reach !== 'relay');
  if (alone) note(root, 'info', 'Add another machine to compare.');
  else if (!parent) note(root, 'info', 'The parent is the machine the others are compared with. Pick it below; nothing changes on any machine.');
  else if (!parent.online) scope.hold(mountBanner(root, { tone: 'warning', title: `${parent.name} does not answer`, body: closed(`${machineProblem(parent) ? `${machineProblem(parent)} ` : ''}Differences show again when it is back. Or choose another parent`) }));
  else if (away.length > 0) note(root, 'warning', `${away.map((machine) => machine.name).join(', ')} ${away.length === 1 ? 'is' : 'are'} offline. ${away.length === 1 ? 'Its' : 'Their'} differences show when ${away.length === 1 ? 'it is' : 'they are'} back.`);

  const bar = box(root, 'ss-toolbar');
  bar.dataset.focus = 'toolbar';
  scope.hold(mountSelect(bar, {
    label: 'Parent',
    value: state.parentId ?? null,
    placeholder: 'Choose the parent',
    options: state.machines.map((machine) => ({ id: machine.id, label: machine.name })),
    onChange: (id) => {
      const chosen = state.machines.find((machine) => machine.id === id);
      if (!chosen || id === state.parentId) return;
      void app.act(() => app.client.parent(id), 'Could not change the parent', { tone: 'info', title: `${chosen.name} is the parent now`, body: 'Nothing was changed on any machine. The others are compared with it now.' });
    },
  }));
  if (state.appConnections.length === 0) scope.hold(mountButton(bar, { label: 'Add a machine', variant: alone ? 'default' : 'outline', size: 'sm', onClick: () => app.go({ kind: 'add' }) }));
  scope.hold(mountButton(bar, { label: 'History', variant: 'outline', size: 'sm', onClick: () => app.go({ kind: 'history' }) }));
  box(bar, 'ss-grow');
  scope.hold(mountButton(bar, { label: 'Check now', variant: 'outline', size: 'sm', onClick: () => void checkNow(app) }));
};

const top = (root: HTMLElement, scope: Scope, state: State, app: App): void => {
  const parent = state.machines.find((machine) => machine.id === state.parentId);
  const alone = state.machines.length === 1;
  const { differences, new: fresh } = state.counts;
  const summary = box(root, 'ss-summary');
  summary.dataset.focus = 'summary';
  const headline = alone ? 'One machine so far' : !parent ? 'Choose the parent' : !parent.online ? 'The parent is offline' : differences === 0 ? 'No differences' : count(differences, 'difference');
  const title = add(summary, h('h2', 'ss-count', headline));
  if (fresh > 0) {
    add(title, h('span', 'ss-count-new', ` · ${fresh} new`));
    scope.hold(mountButton(summary, { label: 'Mark as seen', variant: 'outline', size: 'sm', onClick: () => void app.act(() => app.client.seen(), 'Could not mark them as seen') }));
  }
  if (parent?.online && !alone) note(root, 'muted', differences > 0 ? 'Each Copy button says from which machine to which. Nothing changes until you click.' : 'Every machine matches the parent in what it follows. A new difference shows up here.');

  const bar = box(root, 'ss-toolbar');
  bar.dataset.focus = 'settings-toolbar';
  if (!app.narrow()) {
    const all = scope.hold(mountSwitch(bar, {
      label: 'Show all settings',
      checked: ui.showAll,
      onChange: (checked) => {
        ui.showAll = checked;
        all.update({ checked });
        app.redraw();
      },
    }));
  }
  const separate = scope.hold(mountSwitch(bar, {
    label: 'Each window type separately',
    checked: state.separateWindows,
    onChange: (checked) => {
      separate.update({ checked });
      selected.clear();
      void app.act(() => app.client.separateWindows(checked), 'Could not change how window types are shown');
    },
  }));
};

const hiddenText = (state: State): string => {
  const { kept, notFollowed } = quietCounts(state);
  const hidden = [kept > 0 ? `${kept} kept different` : '', notFollowed > 0 ? `${notFollowed} not followed` : ''].filter(Boolean).join(', ');
  return `${hidden ? `Not shown: ${hidden}. ` : ''}Turn on "Show all settings" to see every setting.`;
};

const emptyText = (state: State): string => {
  const parent = state.machines.find((machine) => machine.id === state.parentId);
  if (state.machines.length === 1) return '';
  if (!parent) return 'Choose the parent above to see the differences.';
  if (!parent.online) return 'Nothing to compare while the parent is offline.';
  if (parent.copy !== 'ready') return NOT_READY(parent);
  const online = state.machines.every((machine) => machine.online) ? '' : ' on the machines that are online';
  return ui.showAll ? 'No settings to show.' : `Nothing to decide${online}. ${hiddenText(state)}`;
};

const bulkBar = (root: HTMLElement, scope: Scope, label: () => string, items: () => ApplyItem[], app: App): { sync: () => void } => {
  const bar = add(root, h('div', 'ss-bulk'));
  bar.dataset.focus = 'bulk';
  const text = add(bar, h('span', 'ss-bulk-count'));
  const go = scope.hold(mountButton(bar, {
    label: label(),
    size: 'sm',
    onClick: () => {
      const chosen = items();
      selected.clear();
      void app.apply(chosen);
    },
  }));
  scope.hold(mountButton(bar, {
    label: 'Clear',
    variant: 'ghost',
    size: 'sm',
    onClick: () => {
      selected.clear();
      app.redraw();
    },
  }));
  return {
    sync: () => {
      bar.hidden = selected.size === 0;
      text.textContent = `${count(selected.size, 'setting')} selected`;
      if (selected.size > 0) go.update({ label: label() });
    },
  };
};

const table = (root: HTMLElement, scope: Scope, state: State, app: App): void => {
  const bundles = visibleBundles(state, ui.showAll);
  const machines = columns(state);
  const able = new Map(bundles.map((bundle) => [bundle.key, targets(state, bundle)]));
  for (const id of [...selected]) if ((able.get(id)?.length ?? 0) === 0) selected.delete(id);
  const scroll = box(root, 'ss-scroll');
  const grid = add(scroll, h('table', 'ss-table'));
  grid.style.minWidth = `${NAME_REM + MACHINE_REM * machines.length}rem`;
  root.style.setProperty('--ss-cols', String(machines.length));
  const sizes = add(grid, h('colgroup'));
  add(sizes, h('col')).style.width = `${NAME_REM}rem`;
  for (const _machine of machines) add(sizes, h('col')).style.width = `${MACHINE_REM}rem`;

  const headRow = add(add(grid, h('thead')), h('tr'));
  add(headRow, h('th', 'ss-muted', 'Setting')).scope = 'col';
  for (const machine of machines) {
    const th = add(headRow, h('th'));
    th.scope = 'col';
    th.dataset.machine = machine.id;
    th.dataset.focus = `machine|${machine.id}`;
    if (machine.thisMachine) th.dataset.here = 'true';
    const head = box(th, 'ss-mhead');
    box(head, 'ss-mname', machine.name).title = machine.name;
    if (machine.thisMachine) scope.hold(mountBadge(head, THIS_BADGE));
    const status = box(head, 'ss-status');
    add(status, h('span', 'ss-dot')).dataset.on = String(machine.online);
    add(status, h('span', undefined, statusWord(machine)));
    if (!machine.online && machine.error) status.title = machineProblem(machine) ?? '';
    if (machine.id === state.parentId) scope.hold(mountBadge(status, { label: 'Parent', tone: 'primary' }));
  }

  const body = add(grid, h('tbody'));
  const rowChecks = new Map<string, CheckboxHandle>();
  const catChecks: { handle: CheckboxHandle; ids: string[] }[] = [];
  const bulk = { sync: (): void => undefined };
  const sync = (): void => {
    for (const { handle, ids } of catChecks) handle.update({ checked: ids.every((id) => selected.has(id)) });
    bulk.sync();
  };

  if (bundles.length === 0) {
    const text = emptyText(state);
    if (text) add(add(body, h('tr', 'ss-none')), h('td', undefined, text)).colSpan = machines.length + 1;
    return;
  }

  let category: CategoryId | undefined;
  for (const bundle of bundles) {
    const row = bundle.lead;
    if (row.category !== category) {
      category = row.category;
      const inCategory = bundles.filter((other) => other.lead.category === category);
      const ids = inCategory.filter((other) => (able.get(other.key)?.length ?? 0) > 0).map((other) => other.key);
      const open = inCategory.reduce((sum, other) => sum + other.lead.differences.filter(needsDecision).length, 0);
      const label = `${state.categories.find((entry) => entry.id === category)?.label ?? category}${open > 0 ? ` · ${open}` : ''}`;
      const th = add(add(body, h('tr', 'ss-cat')), h('th'));
      th.colSpan = machines.length + 1;
      th.scope = 'colgroup';
      th.dataset.focus = `category|${category}`;
      if (ids.length === 0) add(th, h('span', 'ss-cat-label', label));
      else {
        const handle = scope.hold(mountCheckbox(th, {
          label,
          checked: ids.every((id) => selected.has(id)),
          onChange: (checked) => {
            for (const id of ids) {
              if (checked) selected.add(id);
              else selected.delete(id);
              rowChecks.get(id)?.update({ checked });
            }
            sync();
          },
        }));
        catChecks.push({ handle, ids });
      }
    }

    const { group, lines } = linesOf(row);
    const items = able.get(bundle.key) ?? [];
    const tr = add(body, h('tr'));
    tr.dataset.row = row.id;
    if (subOf(state, bundle) !== viewNote(['all'])) tr.dataset.tall = 'true';
    const th = add(tr, h('th'));
    th.scope = 'row';
    th.dataset.focus = `row|${bundle.key}`;
    const name = box(th, 'ss-name');
    const label = rowLabel(row);
    if (items.length > 0) {
      name.dataset.check = 'true';
      const handle = scope.hold(mountCheckbox(name, {
        label,
        description: subOf(state, bundle),
        checked: selected.has(bundle.key),
        onChange: (checked) => {
          if (checked) selected.add(bundle.key);
          else selected.delete(bundle.key);
          handle.update({ checked });
          sync();
        },
      }));
      rowChecks.set(bundle.key, handle);
    } else {
      add(name, h('span', 'ss-name-label', label)).title = label;
      add(name, h('span', 'ss-name-sub', subOf(state, bundle)));
    }
    const shownLines = lines.length > 0 ? lines : [{ key: '', label: '' }];
    const rowSplit = machines.some((machine) => machine.id !== state.parentId && splitSlots(row, machine.id));
    if (group) {
      const keys = box(th, 'ss-keys');
      for (const entry of lines) {
        line(keys, entry.label);
        if (rowSplit) line(keys, '', 'ss-spacer');
      }
    }
    const expandable = hasFull(row, lines);
    if (targetCount(items) > 1 || expandable) {
      const rowActions = box(th, 'ss-row-actions');
      if (targetCount(items) > 1) scope.hold(mountButton(rowActions, { label: `Copy ${parentName(state)} → all ${targetCount(items)} machines`, variant: 'outline', size: 'xs', onClick: () => void app.apply(items) }));
      if (expandable) {
        scope.hold(mountButton(rowActions, {
          label: full.has(bundle.key) ? 'Hide full values' : 'Show full values',
          variant: 'ghost',
          size: 'xs',
          onClick: () => {
            if (full.has(bundle.key)) full.delete(bundle.key);
            else full.add(bundle.key);
            app.redraw();
          },
        }));
      }
    }

    for (const machine of machines) {
      const td = add(tr, h('td'));
      td.dataset.row = row.id;
      td.dataset.machine = machine.id;
      td.dataset.focus = `${bundle.key}|${machine.id}`;
      if (machine.thisMachine) td.dataset.here = 'true';
      const isParent = machine.id === state.parentId;
      const difference = isParent ? undefined : diffOf(row, machine.id);
      const kind = !row.values[machine.id] ? 'offline' : isParent ? 'parent' : difference ? 'diff' : state.parentId === undefined ? 'plain' : 'same';
      td.dataset.kind = kind;
      if (difference) td.dataset.state = difference.state;
      const band = group ? box(td, 'ss-band') : undefined;
      if (kind === 'offline') {
        line(td, '—');
        continue;
      }
      const marks = (parent: Node): void => {
        if (!difference) return;
        badges(parent, scope, difference, bundleNew(bundle, machine.id, state));
        const changed = changedText(difference);
        if (changed) box(parent, 'ss-changed', changed);
      };
      if (band) marks(band);
      for (const { key } of shownLines) {
        const count = valueLines(td, state, row, machine, key, false);
        if (rowSplit && group) for (let pad = count; pad < 2; pad += 1) line(td, '', 'ss-spacer');
      }
      if (!band) marks(td);
      if (!difference) continue;
      const reason = reasonOf(state, row, difference);
      if (reason) box(td, 'ss-why', reason.text).dataset.tone = reason.tone;
      actions(td, scope, state, bundle, machine, difference, app, true);
    }

    for (const machine of machines) {
      const difference = machine.id === state.parentId ? undefined : diffOf(row, machine.id);
      if (!difference || !forcing.has(`${bundle.key}\n${machine.id}`)) continue;
      const confirm = add(add(body, h('tr', 'ss-detail')), h('td'));
      confirm.colSpan = machines.length + 1;
      forceConfirm(confirm, scope, state, bundle, machine, difference, app);
    }
    if (expandable && full.has(bundle.key)) {
      const detail = add(add(body, h('tr', 'ss-detail')), h('td'));
      detail.colSpan = machines.length + 1;
      fulls(detail, state, row, machines, lines, group);
    }
  }

  if (!ui.showAll) note(root, 'muted', hiddenText(state));
  const chosen = (): ApplyItem[][] => [...selected].map((id) => able.get(id) ?? []);
  const names = new Map(state.machines.map((machine) => [machine.id, machine.name]));
  const targetNames = (): string[] => [...new Set(chosen().flat().map((item) => item.to))].map((id) => names.get(id) ?? id);
  Object.assign(bulk, bulkBar(root, scope, () => bulkLabel(selected.size, parentName(state), targetNames()), () => chosen().flat(), app));
  sync();
};

const card = (parent: Node, scope: Scope, state: State, bundle: Bundle, machine: Machine, difference: Difference, app: App, onSelect?: () => void): void => {
  const row = bundle.lead;
  const { group, lines } = linesOf(row);
  const node = box(parent, 'ss-card');
  node.setAttribute('role', 'group');
  node.setAttribute('aria-label', `${rowLabel(row)}, ${subOf(state, bundle)}`);
  node.dataset.row = row.id;
  node.dataset.machine = machine.id;
  node.dataset.focus = `${bundle.key}|${machine.id}`;
  const head = box(node, 'ss-card-head');
  const label = rowLabel(row);
  if (onSelect) {
    const handle = scope.hold(mountCheckbox(head, {
      label,
      checked: selected.has(bundle.key),
      onChange: (checked) => {
        if (checked) selected.add(bundle.key);
        else selected.delete(bundle.key);
        handle.update({ checked });
        onSelect();
      },
    }));
  } else {
    add(head, h('div', 'ss-title', label));
  }
  badges(head, scope, difference, bundleNew(bundle, machine.id, state));
  box(node, 'ss-meta', [subOf(state, bundle), changedText(difference)].filter(Boolean).join(' · '));

  const pairs = box(node, 'ss-pairs');
  const shown = lines.length > 0 ? lines : [{ key: '', label: '' }];
  for (const { key, label: keyName } of shown) {
    if (group) add(pairs, h('div', 'ss-key', keyName));
    for (const id of cardOrder(state, machine.id)) {
      const entry = state.machines.find((other) => other.id === id);
      if (entry) valueLines(pairs, state, row, entry, key, entry.id === machine.id);
    }
  }
  const reason = reasonOf(state, row, difference);
  if (reason) note(node, reason.tone, reason.text);
  actions(node, scope, state, bundle, machine, difference, app, false);
  if (hasFull(row, lines)) {
    scope.hold(mountButton(box(node, 'ss-cell-actions'), {
      label: full.has(bundle.key) ? 'Hide full values' : 'Show full values',
      variant: 'ghost',
      size: 'sm',
      onClick: () => {
        if (full.has(bundle.key)) full.delete(bundle.key);
        else full.add(bundle.key);
        app.redraw();
      },
    }));
    if (full.has(bundle.key)) fulls(node, state, row, [machine, ...state.machines.filter((other) => other.id === state.parentId)], lines, group);
  }
};

const cards = (root: HTMLElement, scope: Scope, state: State, app: App): void => {
  const others = state.machines.filter((machine) => machine.id !== state.parentId);
  const open = (machine: Machine): number => machineBundles(state, machine.id).decide.length;
  const machine = state.machines.find((entry) => entry.id === ui.machine) ?? others.find((entry) => open(entry) > 0) ?? others[0] ?? state.machines[0];
  if (!machine) return;
  ui.machine = machine.id;

  const pick = box(root, 'ss-pick');
  pick.dataset.focus = 'pick';
  scope.hold(mountSelect(pick, {
    label: 'Machine',
    value: machine.id,
    options: state.machines.map((entry) => ({ id: entry.id, label: entry.name })),
    onChange: (id) => {
      ui.machine = id;
      selected.clear();
      app.redraw();
    },
  }));

  const parent = state.machines.find((entry) => entry.id === state.parentId);
  if (!parent) return;
  if (!parent.online) {
    note(root, 'muted', 'Nothing to compare while the parent is offline.');
    return;
  }
  if (parent.copy !== 'ready') {
    note(root, 'muted', NOT_READY(parent));
    return;
  }
  if (machine.id === parent.id) {
    note(root, 'muted', 'This is the parent. Pick another machine to see how it differs.');
    return;
  }
  if (!machine.online) {
    note(root, 'muted', machineProblem(machine) ?? closed(`${machine.name} is offline`));
    return;
  }
  if (machine.copy !== 'ready') {
    note(root, 'muted', NOT_READY(machine));
    return;
  }

  const { decide, quiet } = machineBundles(state, machine.id);
  const items = (bundle: Bundle): ApplyItem[] => bundleApply(state, bundle, machine.id);
  for (const id of [...selected]) if (!decide.some((bundle) => bundle.key === id && items(bundle).length > 0)) selected.delete(id);
  if (decide.length === 0) note(root, 'muted', `${machine.name} matches the parent in what it follows.`);
  else add(root, h('h3', 'ss-section', `${count(decide.length, 'difference')} on ${machine.name}`));
  const bulk = { sync: (): void => undefined };
  const list = box(root, 'ss-stack');
  for (const bundle of decide) card(list, scope, state, bundle, machine, diffOf(bundle.lead, machine.id)!, app, items(bundle).length > 0 && decide.length > 1 ? () => bulk.sync() : undefined);

  if (quiet.length > 0) {
    const fold = box(root, 'ss-stack');
    scope.hold(mountButton(box(fold, 'ss-cell-actions'), {
      label: `${ui.quiet ? 'Hide' : 'Show'} ${quiet.length} kept different or not followed`,
      variant: 'ghost',
      size: 'sm',
      onClick: () => {
        ui.quiet = !ui.quiet;
        app.redraw();
      },
    }));
    if (ui.quiet) for (const bundle of quiet) card(fold, scope, state, bundle, machine, diffOf(bundle.lead, machine.id)!, app);
  }
  Object.assign(bulk, bulkBar(root, scope, () => bulkLabel(selected.size, parent.name, [machine.name]), () => decide.flatMap((bundle) => (selected.has(bundle.key) ? items(bundle) : [])), app));
  bulk.sync();
};

export const renderOverview = (root: HTMLElement, scope: Scope, state: State, app: App): void => {
  shared(root, scope, state, app);
  renderMachineList(root, scope, state, app);
  renderTabBar(root, scope, app);
  const tab = currentTab();
  if (tab !== 'settings') {
    const summary = box(root, 'ss-summary');
    summary.dataset.focus = 'summary';
    add(summary, h('h2', 'ss-count', tabHeadline(tab) ?? ''));
    const bar = box(root, 'ss-toolbar');
    bar.dataset.focus = 'tab-toolbar';
    const all = scope.hold(mountSwitch(bar, {
      label: 'Show everything',
      checked: ui.showAll,
      onChange: (checked) => {
        ui.showAll = checked;
        all.update({ checked });
        app.redraw();
      },
    }));
    renderTab(root, scope, state, ui.showAll, app);
    return;
  }
  top(root, scope, state, app);
  if (app.narrow()) cards(root, scope, state, app);
  else table(root, scope, state, app);
};
