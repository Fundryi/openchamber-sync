import { mountBadge, mountButton, mountSelect, mountSpinner, mountTabs } from '@openchamber/sdk/ui';
import type { BadgeProps } from '@openchamber/sdk/ui';
import { add, back, box, h, labelled, line, note } from './dom.ts';
import type { Scope } from './dom.ts';
import { cardOrder, columns, copyText } from './model.ts';
import { THIS_BADGE } from './machines.ts';
import type { AccountsTab, Compare, CompareCell, CompareRow, ExtensionAction, ExtensionCell, ExtensionRow, ExtensionsTab, HarnessDiff, HarnessTab, MachineTab, TabId, ToolBlock } from '../shared/tabs.ts';
import type { App, Machine, PanelTab, Screen, State, TabData } from './types.ts';
import { count, NOW_LABEL, PARENT_LABEL } from './words.ts';

export interface TabMemory { get: () => Promise<unknown>; set: (tab: PanelTab) => void }

export const TABS: readonly { id: PanelTab; label: string }[] = [
  { id: 'settings', label: 'Settings' },
  { id: 'extensions', label: 'Extensions' },
  { id: 'accounts', label: 'Accounts and providers' },
  { id: 'harness', label: 'Coding tools' },
];

export const COMPARE_ONLY = 'Compare only. Settings Sync shows the differences here but never changes these.';
export const SELF_NOTE = 'Install and update it from the machine list above.';

const SECTION_NOTES: Record<string, string> = {
  codeHosts: 'Code hosts like GitHub, and the accounts signed in on each machine.',
  gitIdentities: 'The name and email each machine uses for commits.',
  trackers: 'Issue trackers connected on each machine.',
  providers: 'Model providers OpenCode can use, and how many models each has.',
  agents: 'OpenCode agents on each machine.',
  mcp: 'MCP servers (tools for agents), by name and status.',
  settings: 'Plain preferences of this tool.',
  plugins: 'Plugins and the places they come from.',
  instructions: 'The global instruction file this tool reads.',
};

const COMPARE_BADGES: Partial<Record<Compare, BadgeProps>> = {
  same: { label: 'Same', tone: 'neutral' },
  different: { label: 'Different', tone: 'primary' },
  missing: { label: 'Missing', tone: 'warning' },
  extra: { label: 'Only here', tone: 'info' },
};
const DIFFERENT: ReadonlySet<Compare> = new Set(['different', 'missing', 'extra']);

type Loaded = { data?: TabData; loading: boolean; failure?: string; again?: boolean };

const tabs: { current: PanelTab; memory?: TabMemory; loaded: Partial<Record<TabId, Loaded>>; confirm?: string; open: Set<string>; phoneMachine?: string } = { current: 'settings', loaded: {}, open: new Set() };
const diffs = new Map<string, { loading: boolean; value?: Extract<HarnessDiff, { ok: true }>; failure?: string }>();

const isTab = (value: unknown): value is PanelTab => TABS.some((tab) => tab.id === value);

export const initTabs = (memory: TabMemory | undefined, redraw: () => void): void => {
  tabs.memory = memory;
  void memory?.get().then((saved) => {
    if (isTab(saved) && saved !== tabs.current) {
      tabs.current = saved;
      redraw();
    }
  }).catch(() => undefined);
};

export const currentTab = (): PanelTab => tabs.current;

export const loadTab = async (app: App, tab: PanelTab = tabs.current): Promise<void> => {
  if (tab === 'settings') return;
  const entry = tabs.loaded[tab] ?? { loading: false };
  if (entry.loading) return;
  tabs.loaded[tab] = { ...entry, loading: true };
  app.redraw();
  const answer = await app.client.tab(tab);
  tabs.loaded[tab] = answer.ok ? { data: answer.value, loading: false } : { ...entry, loading: false, failure: answer.message };
  app.redraw();
  const machines = answer.ok ? Object.values((answer.value as { machines: Record<string, MachineTab> }).machines) : [];
  if (machines.some((machine) => machine.state === 'loading') && !entry.again) {
    tabs.loaded[tab] = { ...tabs.loaded[tab]!, again: true };
    setTimeout(() => {
      tabs.loaded[tab] = { ...tabs.loaded[tab]!, again: false };
      void loadTab(app, tab);
    }, 2500);
  }
};

export const checkNow = async (app: App): Promise<void> => {
  diffs.clear();
  await app.act(() => app.client.refresh(), 'Could not check the machines');
  await loadTab(app);
};

export const renderTabBar = (root: HTMLElement, scope: Scope, app: App): PanelTab => {
  const bar = box(root, 'ss-tabs');
  bar.dataset.focus = 'tabs';
  scope.hold(mountTabs(bar, {
    items: TABS.map((tab) => ({ id: tab.id, label: tab.label })),
    activeId: tabs.current,
    trackBackground: true,
    onChange: (id) => {
      if (!isTab(id)) return;
      tabs.current = id;
      tabs.confirm = undefined;
      tabs.memory?.set(id);
      if (id !== 'settings' && !tabs.loaded[id]?.data) void loadTab(app, id);
      app.redraw();
    },
  }));
  return tabs.current;
};

const parentOf = (state: State): Machine | undefined => state.machines.find((machine) => machine.id === state.parentId);
const nameOf = (state: State, id: string): string => state.machines.find((machine) => machine.id === id)?.name ?? 'another machine';
const cellOf = <T>(perMachine: Record<string, T | null>, machine: Machine): T | null => perMachine[machine.id] ?? null;

const compareOf = (cell: CompareCell): Compare | undefined => cell?.compare;
const rowDiffers = (row: CompareRow): boolean => Object.values(row.perMachine).some((cell) => {
  const compare = compareOf(cell);
  return compare !== undefined && DIFFERENT.has(compare);
});

const extensionDiffers = (row: ExtensionRow): boolean => !row.self && (Object.keys(row.actions).length > 0 || Object.values(row.perMachine).some((cell) => cell !== null && (!cell.present || ['older', 'newer', 'different'].includes(cell.compare))));

const sectionsOf = (data: TabData, tab: TabId): { rows: CompareRow[] }[] => (tab === 'accounts' ? (data as AccountsTab).sections : tab === 'harness' ? (data as HarnessTab).tools.flatMap((tool) => tool.sections) : []);

export const tabHeadline = (tab: PanelTab): string | undefined => {
  if (tab === 'settings') return undefined;
  const entry = tabs.loaded[tab];
  if (!entry?.data) return entry?.failure ? 'Could not load this tab' : 'Loading…';
  if (tab === 'extensions') {
    const differing = (entry.data as ExtensionsTab).extensions.filter(extensionDiffers).length;
    return differing === 0 ? 'No differences' : `${count(differing, 'extension')} ${differing === 1 ? 'differs' : 'differ'}`;
  }
  const differing = sectionsOf(entry.data, tab).flatMap((section) => section.rows).filter(rowDiffers).length;
  return differing === 0 ? 'No differences' : count(differing, 'difference');
};

const badge = (parent: Node, scope: Scope, compare: Compare | undefined): void => {
  const props = compare ? COMPARE_BADGES[compare] : undefined;
  if (props) scope.hold(mountBadge(box(parent, 'ss-badges'), props));
};

const cellText = (cell: CompareCell): { text: string; muted: boolean } => {
  if (cell === null) return { text: '—', muted: true };
  if (!cell.present) return { text: 'not there', muted: true };
  return { text: cell.text, muted: false };
};

const toolText = (tool: ToolBlock | undefined, machine: Machine): string | undefined => (tool?.perMachine[machine.id]?.installed === false ? 'not installed' : undefined);

const valueLine = (parent: Node, state: State, cell: CompareCell, machine: Machine, named: boolean, tool?: ToolBlock): void => {
  const missingTool = toolText(tool, machine);
  const { text, muted } = missingTool ? { text: missingTool, muted: true } : cellText(cell);
  if (!named) {
    box(parent, muted ? 'ss-cell-value ss-unset' : 'ss-cell-value', text);
    return;
  }
  const look = [muted ? 'ss-unset' : '', machine.thisMachine ? 'ss-here' : ''].filter(Boolean).join(' ');
  labelled(parent, machine.id === state.parentId ? PARENT_LABEL(machine.name) : NOW_LABEL(machine.name), text, look || undefined);
};

const cardMachines = (state: State, machine: Machine): Machine[] => cardOrder(state, machine.id).map((id) => state.machines.find((entry) => entry.id === id)).filter((entry): entry is Machine => entry !== undefined);

const modelLists = (parent: Node, cell: CompareCell): void => {
  if (!cell?.present || !cell.models) return;
  const { missing, extra } = cell.models;
  if (missing.length > 0) add(parent, h('p', 'ss-why', `On the parent, not here: ${missing.join(', ')}`));
  if (extra.length > 0) add(parent, h('p', 'ss-why', `Only here: ${extra.join(', ')}`));
};

const hasModels = (row: CompareRow): boolean => Object.values(row.perMachine).some((cell) => cell?.present && cell.models && (cell.models.missing.length > 0 || cell.models.extra.length > 0));

const modelsButton = (parent: Element, scope: Scope, row: CompareRow, key: string, app: App): void => {
  if (!hasModels(row)) return;
  const open = tabs.open.has(key);
  scope.hold(mountButton(box(parent, 'ss-row-actions'), {
    label: open ? 'Hide model lists' : 'Show model lists',
    variant: 'ghost',
    size: 'xs',
    onClick: () => {
      if (open) tabs.open.delete(key);
      else tabs.open.add(key);
      app.redraw();
    },
  }));
};

const diffButton = (parent: Element, scope: Scope, tool: ToolBlock, row: CompareRow, machine: Machine, app: App, compact: boolean): void => {
  const wrap = box(parent, 'ss-cell-actions');
  scope.hold(mountButton(wrap, {
    label: 'Show difference',
    variant: 'outline',
    size: compact ? 'xs' : 'sm',
    onClick: () => app.go({ kind: 'file', file: row.file!, label: `${tool.label}: ${row.label}`, machine: machine.id }),
  }));
  wrap.lastElementChild?.setAttribute('aria-label', `Show difference for ${row.label} on ${machine.name}`);
};

const TOO_LARGE = 'too large to compare';
const wantsDiff = (row: CompareRow, cell: CompareCell, machine: Machine, state: State): boolean => {
  if (row.file === undefined || machine.id === state.parentId || cell === null || cell.compare === 'same' || cell.compare === 'noParent') return false;
  const parent = state.parentId ? row.perMachine[state.parentId] : null;
  return !(cell.present && cell.text === TOO_LARGE) && !(parent?.present && parent.text === TOO_LARGE);
};

const sectionHead = (parent: Node, id: string, label: string, differing: number, shown: number): void => {
  const head = box(parent, 'ss-tab-section');
  add(head, h('h3', 'ss-tab-section-title', `${label}${differing > 0 ? ` · ${differing}` : ''}`));
  if (SECTION_NOTES[id]) add(head, h('p', 'ss-lead', SECTION_NOTES[id]));
  if (shown === 0) add(head, h('p', 'ss-lead', differing === 0 ? 'All machines match.' : ''));
};

const phoneMachine = (state: State): Machine | undefined => {
  const others = state.machines.filter((machine) => machine.id !== state.parentId);
  const chosen = state.machines.find((machine) => machine.id === tabs.phoneMachine) ?? others[0] ?? state.machines[0];
  tabs.phoneMachine = chosen?.id;
  return chosen;
};

const compareSection = (root: HTMLElement, scope: Scope, state: State, section: { id: string; label: string; rows: CompareRow[] }, showAll: boolean, app: App, tool?: ToolBlock): void => {
  const machines = columns(state);
  const phone = app.narrow() ? phoneMachine(state) : undefined;
  const differs = (row: CompareRow): boolean => (phone ? DIFFERENT.has(compareOf(cellOf(row.perMachine, phone)) ?? 'same') : rowDiffers(row));
  const rows = showAll ? section.rows : section.rows.filter(differs);
  sectionHead(root, section.id, section.label, section.rows.filter(differs).length, rows.length);
  if (rows.length === 0) return;
  const keyOf = (row: CompareRow): string => `${tool?.id ?? 'accounts'}|${section.id}|${row.key}`;
  if (phone) {
    const parent = parentOf(state);
    const list = box(root, 'ss-stack');
    for (const row of rows) {
      const cell = cellOf(row.perMachine, phone);
      const card = box(list, 'ss-card');
      card.setAttribute('role', 'group');
      card.setAttribute('aria-label', row.label);
      const head = box(card, 'ss-card-head');
      add(head, h('div', 'ss-title', row.label));
      badge(head, scope, compareOf(cell));
      const pairs = box(card, 'ss-pairs');
      for (const entry of cardMachines(state, phone)) valueLine(pairs, state, cellOf(row.perMachine, entry), entry, true, tool);
      if (tabs.open.has(keyOf(row))) modelLists(card, cell);
      modelsButton(card, scope, row, keyOf(row), app);
      if (tool && wantsDiff(row, cell, phone, state)) diffButton(card, scope, tool, row, phone, app, false);
    }
    return;
  }
  const scroll = box(root, 'ss-scroll');
  const table = add(scroll, h('table', 'ss-table ss-compare'));
  table.style.minWidth = `${14 + 12 * machines.length}rem`;
  const sizes = add(table, h('colgroup'));
  add(sizes, h('col')).style.width = '14rem';
  for (const _machine of machines) add(sizes, h('col')).style.width = '12rem';
  const headRow = add(add(table, h('thead')), h('tr'));
  add(headRow, h('th', 'ss-muted', section.id === 'instructions' ? 'File' : 'Item')).scope = 'col';
  for (const machine of machines) {
    const th = add(headRow, h('th'));
    th.scope = 'col';
    box(th, 'ss-mname', machine.name).title = machine.name;
    if (machine.thisMachine) {
      th.dataset.here = 'true';
      scope.hold(mountBadge(box(th, 'ss-status'), THIS_BADGE));
    }
    if (machine.id === state.parentId) scope.hold(mountBadge(box(th, 'ss-status'), { label: 'Parent', tone: 'primary' }));
  }
  const body = add(table, h('tbody'));
  for (const row of rows) {
    const tr = add(body, h('tr'));
    tr.dataset.row = row.key;
    const th = add(tr, h('th'));
    th.scope = 'row';
    add(th, h('span', 'ss-name-label', row.label)).title = row.label;
    modelsButton(th, scope, row, keyOf(row), app);
    for (const machine of machines) {
      const cell = cellOf(row.perMachine, machine);
      const td = add(tr, h('td'));
      td.dataset.machine = machine.id;
      if (machine.thisMachine) td.dataset.here = 'true';
      td.dataset.state = compareOf(cell) ?? 'none';
      valueLine(td, state, cell, machine, false, tool);
      badge(td, scope, compareOf(cell));
      if (tabs.open.has(keyOf(row))) modelLists(td, cell);
      if (tool && wantsDiff(row, cell, machine, state)) diffButton(td, scope, tool, row, machine, app, true);
    }
  }
};

const phonePicker = (root: HTMLElement, scope: Scope, state: State, app: App): void => {
  if (!app.narrow()) return;
  const chosen = phoneMachine(state);
  const pick = box(root, 'ss-pick');
  pick.dataset.focus = 'tab-pick';
  scope.hold(mountSelect(pick, {
    label: 'Machine',
    value: chosen?.id ?? null,
    options: state.machines.map((machine) => ({ id: machine.id, label: machine.name })),
    onChange: (id) => {
      tabs.phoneMachine = id;
      tabs.confirm = undefined;
      app.redraw();
    },
  }));
};

const extensionText = (cell: ExtensionCell): { text: string; muted: boolean } => {
  if (cell === null) return { text: '—', muted: true };
  if (!cell.present) return { text: 'missing', muted: true };
  const parts = [cell.version ?? 'installed'];
  if (!cell.enabled) parts.push('off');
  if (cell.compare === 'older') parts.push('older');
  return { text: parts.join(' · '), muted: !cell.enabled };
};

const extensionBadge = (cell: ExtensionCell): Compare | undefined => {
  if (cell === null) return undefined;
  if (!cell.present) return 'missing';
  if (cell.compare === 'same' || cell.compare === 'parent' || cell.compare === 'noParent') return cell.compare === 'same' ? 'same' : undefined;
  return 'different';
};

const runExtension = (app: App, route: 'copy' | 'update', body: { extensionId: string; from?: string; to: string }, failed: string): void => {
  let message = '';
  let still = false;
  void app.act(async () => {
    const answer = await app.client.extension(route, body);
    if (!answer.ok && answer.code === 'busy') {
      still = true;
      message = answer.message;
      return app.client.state();
    }
    if (!answer.ok) return answer;
    message = answer.value.text;
    return app.client.state();
  }, failed).then((done) => {
    if (done && message) app.say({ tone: still ? 'info' : 'success', title: message });
    void loadTab(app, 'extensions');
  });
};

const extensionActions = (parent: Element, scope: Scope, state: State, row: ExtensionRow, machine: Machine, action: ExtensionAction | undefined, app: App, compact: boolean): void => {
  if (!action || row.self) return;
  const size = compact ? 'xs' as const : 'sm' as const;
  if (action.kind === 'refused') {
    add(parent, h('p', 'ss-why', action.text));
    return;
  }
  const wrap = box(parent, 'ss-cell-actions');
  if (action.kind === 'copy') {
    if (tabs.confirm === `${row.id}\n${machine.id}`) return;
    const text = copyText(state, compact ? columns(state).map((entry) => entry.id) : cardOrder(state, machine.id), action.from, action.to);
    scope.hold(mountButton(wrap, {
      label: text.label,
      size,
      onClick: () => {
        tabs.confirm = `${row.id}\n${machine.id}`;
        app.redraw();
      },
    }));
    wrap.lastElementChild?.setAttribute('aria-label', `Copy ${row.name} from ${nameOf(state, action.from)} to ${nameOf(state, action.to)}`);
    return;
  }
  scope.hold(mountButton(wrap, {
    label: 'Update there',
    variant: 'outline',
    size,
    onClick: () => runExtension(app, 'update', { extensionId: row.id, to: action.to }, `Could not update ${row.name} on ${machine.name}`),
  }));
  wrap.lastElementChild?.setAttribute('aria-label', `Update ${row.name} on ${machine.name}`);
};

const confirmBlock = (parent: Element, scope: Scope, state: State, row: ExtensionRow, action: Extract<ExtensionAction, { kind: 'copy' }>, app: App): void => {
  const block = box(parent, 'ss-confirm');
  block.dataset.focus = `confirm|${row.id}|${action.to}`;
  note(block, 'info', action.text);
  const actions = box(block, 'ss-actions');
  scope.hold(mountButton(actions, {
    label: 'Yes, install',
    onClick: () => {
      tabs.confirm = undefined;
      runExtension(app, 'copy', { extensionId: row.id, from: action.from, to: action.to }, `Could not install ${row.name} on ${nameOf(state, action.to)}`);
    },
  }));
  scope.hold(mountButton(actions, {
    label: 'Cancel',
    variant: 'ghost',
    onClick: () => {
      tabs.confirm = undefined;
      app.redraw();
    },
  }));
};

const confirming = (row: ExtensionRow, machine: Machine): Extract<ExtensionAction, { kind: 'copy' }> | undefined => {
  const action = row.actions[machine.id];
  return action?.kind === 'copy' && tabs.confirm === `${row.id}\n${machine.id}` ? action : undefined;
};

const renderExtensions = (root: HTMLElement, scope: Scope, state: State, data: ExtensionsTab, showAll: boolean, app: App): void => {
  note(root, 'muted', 'Extensions installed on each machine. Copy one to a machine that doesn\'t have it.');
  const phone = app.narrow() ? phoneMachine(state) : undefined;
  const differs = (row: ExtensionRow): boolean => (phone ? !row.self && (row.actions[phone.id] !== undefined || ['missing', 'different'].includes(extensionBadge(cellOf(row.perMachine, phone)) ?? '')) : extensionDiffers(row));
  const rows = showAll ? data.extensions : data.extensions.filter(differs);
  if (rows.length === 0) {
    note(root, 'muted', data.extensions.length === 0 ? 'No extensions found.' : 'Every machine has the same extensions.');
    return;
  }
  if (phone) {
    const parent = parentOf(state);
    const list = box(root, 'ss-stack');
    for (const row of rows) {
      const cell = cellOf(row.perMachine, phone);
      const card = box(list, 'ss-card');
      card.setAttribute('role', 'group');
      card.setAttribute('aria-label', row.name);
      const head = box(card, 'ss-card-head');
      add(head, h('div', 'ss-title', row.name));
      badge(head, scope, extensionBadge(cell));
      if (row.self) box(card, 'ss-meta', SELF_NOTE);
      const pairs = box(card, 'ss-pairs');
      for (const entry of cardMachines(state, phone)) {
        const shown = extensionText(cellOf(row.perMachine, entry));
        const look = [shown.muted ? 'ss-unset' : entry.id === phone.id ? 'ss-strong' : '', entry.thisMachine ? 'ss-here' : ''].filter(Boolean).join(' ');
        labelled(pairs, entry.id === state.parentId ? PARENT_LABEL(entry.name) : NOW_LABEL(entry.name), shown.text, look || undefined);
      }
      extensionActions(card, scope, state, row, phone, row.actions[phone.id], app, false);
      const copy = confirming(row, phone);
      if (copy) confirmBlock(card, scope, state, row, copy, app);
    }
    return;
  }
  const machines = columns(state);
  const scroll = box(root, 'ss-scroll');
  const table = add(scroll, h('table', 'ss-table ss-compare'));
  table.style.minWidth = `${14 + 12 * machines.length}rem`;
  const sizes = add(table, h('colgroup'));
  add(sizes, h('col')).style.width = '14rem';
  for (const _machine of machines) add(sizes, h('col')).style.width = '12rem';
  const headRow = add(add(table, h('thead')), h('tr'));
  add(headRow, h('th', 'ss-muted', 'Extension')).scope = 'col';
  for (const machine of machines) {
    const th = add(headRow, h('th'));
    th.scope = 'col';
    box(th, 'ss-mname', machine.name).title = machine.name;
    if (machine.thisMachine) {
      th.dataset.here = 'true';
      scope.hold(mountBadge(box(th, 'ss-status'), THIS_BADGE));
    }
    if (machine.id === state.parentId) scope.hold(mountBadge(box(th, 'ss-status'), { label: 'Parent', tone: 'primary' }));
  }
  const body = add(table, h('tbody'));
  for (const row of rows) {
    const tr = add(body, h('tr'));
    tr.dataset.row = row.id;
    const th = add(tr, h('th'));
    th.scope = 'row';
    add(th, h('span', 'ss-name-label', row.name)).title = row.name;
    if (row.self) add(th, h('span', 'ss-name-sub', SELF_NOTE));
    let open: Extract<ExtensionAction, { kind: 'copy' }> | undefined;
    for (const machine of machines) {
      const cell = cellOf(row.perMachine, machine);
      const td = add(tr, h('td'));
      td.dataset.machine = machine.id;
      if (machine.thisMachine) td.dataset.here = 'true';
      td.dataset.state = row.self ? 'none' : extensionBadge(cell) ?? 'none';
      const shown = extensionText(cell);
      line(td, shown.text, shown.muted ? 'ss-unset' : undefined);
      extensionActions(td, scope, state, row, machine, row.actions[machine.id], app, true);
      open ??= confirming(row, machine);
    }
    if (open) {
      const detail = add(add(body, h('tr', 'ss-detail')), h('td'));
      detail.colSpan = machines.length + 1;
      confirmBlock(detail, scope, state, row, open, app);
    }
  }
};

const unavailableNotes = (root: HTMLElement, state: State, data: TabData): void => {
  const texts = new Set<string>();
  for (const machine of state.machines) {
    const entry = data.machines[machine.id];
    if (entry?.state === 'unavailable') texts.add(entry.text);
    if (entry?.state === 'loading') texts.add(`Still reading ${machine.name}…`);
  }
  for (const text of texts) note(root, 'muted', text);
};

export const renderTab = (root: HTMLElement, scope: Scope, state: State, showAll: boolean, app: App): void => {
  const tab = tabs.current;
  if (tab === 'settings') return;
  const entry = tabs.loaded[tab];
  if (!entry) void loadTab(app, tab);
  if (!entry?.data) {
    if (entry?.failure && !entry.loading) {
      note(root, 'error', entry.failure);
      scope.hold(mountButton(box(root, 'ss-actions'), { label: 'Try again', variant: 'outline', onClick: () => void loadTab(app, tab) }));
    } else scope.hold(mountSpinner(box(root, 'ss-center'), { label: 'Loading' }));
    return;
  }
  phonePicker(root, scope, state, app);
  const content = box(root, 'ss-stack ss-tab-content');
  unavailableNotes(content, state, entry.data);
  if (tab === 'extensions') renderExtensions(content, scope, state, entry.data as ExtensionsTab, showAll, app);
  else if (tab === 'accounts') {
    note(content, 'muted', COMPARE_ONLY);
    for (const section of (entry.data as AccountsTab).sections) compareSection(content, scope, state, section, showAll, app);
  } else {
    note(content, 'muted', COMPARE_ONLY);
    for (const tool of (entry.data as HarnessTab).tools) {
      const block = box(content, 'ss-tool');
      block.dataset.focus = `tool|${tool.id}`;
      add(block, h('h2', 'ss-h', tool.label));
      const missing = state.machines.filter((machine) => tool.perMachine[machine.id]?.installed === false);
      if (missing.length > 0) add(block, h('p', 'ss-lead', `Not installed on ${missing.map((machine) => machine.name).join(', ')}.`));
      for (const section of tool.sections) compareSection(block, scope, state, section, showAll, app, tool);
    }
  }
};

const CONTEXT = 3;
type Shown = { kind: 'same' | 'removed' | 'added'; text: string } | { kind: 'gap'; count: number };

const collapse = (lines: Extract<HarnessDiff, { ok: true }>['lines']): Shown[] => {
  const near = lines.map((_entry, index) => lines.slice(Math.max(0, index - CONTEXT), index + CONTEXT + 1).some((other) => other.kind !== 'same'));
  const out: Shown[] = [];
  let held: Shown[] = [];
  const flush = (): void => {
    if (held.length > 2) out.push({ kind: 'gap', count: held.length });
    else out.push(...held);
    held = [];
  };
  lines.forEach((entry, index) => {
    if (entry.kind === 'same' && !near[index]) {
      held.push(entry);
      return;
    }
    flush();
    out.push(entry);
  });
  flush();
  return out;
};

const HIDDEN = /^\s*\(hidden line\)\s*$/;

const lineCell = (parent: Node, text: string | undefined, kind: string, prefix = ''): void => {
  const node = add(parent, h('div', 'ss-diff-line'));
  node.dataset.kind = kind;
  if (text === undefined) return;
  if (HIDDEN.test(text)) node.dataset.hidden = 'true';
  node.textContent = `${prefix}${text}` || ' ';
};

const loadDiff = (app: App, machine: string, file: string): void => {
  const id = `${file}\n${machine}`;
  if (diffs.has(id)) return;
  diffs.set(id, { loading: true });
  void app.client.harnessDiff(machine, file as never).then((answer) => {
    diffs.set(id, answer.ok ? { loading: false, value: answer.value } : { loading: false, failure: answer.message });
    app.redraw();
  });
};

export const renderFile = (root: HTMLElement, scope: Scope, state: State, screen: Extract<Screen, { kind: 'file' }>, app: App): void => {
  const page = box(root, 'ss-page ss-page-wide');
  back(page, `Back to ${TABS.find((tab) => tab.id === tabs.current)?.label ?? 'all machines'}`, () => app.go({ kind: 'overview' }));
  const parent = parentOf(state);
  const machine = state.machines.find((entry) => entry.id === screen.machine);
  const head = box(page, 'ss-head');
  add(head, h('h2', 'ss-h', screen.label));
  if (!parent || !machine) {
    note(page, 'muted', 'This machine is not in the list anymore.');
    return;
  }
  add(head, h('p', 'ss-lead', `Left: ${parent.name} (parent). Right: ${machine.name}. Lines that look like secrets show as (hidden line).`));
  loadDiff(app, machine.id, screen.file);
  const entry = diffs.get(`${screen.file}\n${machine.id}`);
  if (!entry || entry.loading) {
    scope.hold(mountSpinner(box(page, 'ss-center'), { label: 'Loading' }));
    return;
  }
  if (!entry.value) {
    note(page, 'error', entry.failure ?? 'Could not compare this file.');
    return;
  }
  const { parent: left, machine: right, lines, truncated } = entry.value;
  if (left.tooLarge || right.tooLarge) {
    note(page, 'muted', `This file is too large to compare on ${left.tooLarge ? parent.name : machine.name}.`);
    return;
  }
  if (left.text === null) note(page, 'warning', `${parent.name} has no such file.`);
  if (right.text === null) note(page, 'warning', `${machine.name} has no such file.`);
  const removed = lines.filter((entry) => entry.kind === 'removed').length;
  const added = lines.filter((entry) => entry.kind === 'added').length;
  add(head, h('p', 'ss-lead', removed + added === 0 ? 'No differences.' : `${count(removed, 'line')} only on ${parent.name}, ${count(added, 'line')} only on ${machine.name}.`));
  if (truncated) note(page, 'muted', 'Only the first 4000 lines are compared.');
  const view = box(page, app.narrow() ? 'ss-diff ss-diff-one' : 'ss-diff');
  view.setAttribute('aria-label', `Difference between ${parent.name} and ${machine.name}`);
  if (!app.narrow()) {
    box(view, 'ss-diff-head', `${parent.name} (parent)`);
    box(view, 'ss-diff-head', machine.name);
  }
  for (const entry of collapse(lines)) {
    if (entry.kind === 'gap') {
      box(view, 'ss-diff-gap', count(entry.count, 'unchanged line'));
      continue;
    }
    if (app.narrow()) {
      lineCell(view, entry.text, entry.kind, entry.kind === 'removed' ? `${parent.name}: ` : entry.kind === 'added' ? `${machine.name}: ` : '');
      continue;
    }
    lineCell(view, entry.kind === 'added' ? undefined : entry.text, entry.kind === 'added' ? 'empty' : entry.kind);
    lineCell(view, entry.kind === 'removed' ? undefined : entry.text, entry.kind === 'removed' ? 'empty' : entry.kind);
  }
};
