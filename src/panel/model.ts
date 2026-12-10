import { CATALOG } from '../shared/catalog.ts';
import { canonical } from '../shared/types.ts';
import type { Json, UnitValue } from '../shared/types.ts';
import type { ApplyItem, ApplyOutcome, ApplyResult, Difference, DiffState, Fix, HistoryEntry, Machine, MainWindow, Row, Signal, State, View } from './types.ts';
import { closed, count, keyLabel, plainText, rowLabel, rowNameOf, rowsName, VIEW_ORDER, viewOf } from './words.ts';

const DECIDE: ReadonlySet<DiffState> = new Set(['differs', 'blocked', 'didNotStick']);
const APPLICABLE: ReadonlySet<DiffState> = new Set(['differs', 'didNotStick']);
const LISTED = 12;

export const readyOnly = (state: State): State => {
  const ready = new Set(state.machines.filter((machine) => machine.copy === 'ready').map((machine) => machine.id));
  return {
    ...state,
    rows: state.rows.map((row) => ({
      ...row,
      values: Object.fromEntries(Object.entries(row.values).filter(([id]) => ready.has(id))),
      differences: row.differences.filter((difference) => ready.has(difference.machineId)),
    })),
  };
};

export const needsDecision = (difference: Difference): boolean => DECIDE.has(difference.state);

export const columns = (state: Pick<State, 'machines' | 'parentId'>): Machine[] => [
  ...state.machines.filter((machine) => machine.thisMachine),
  ...state.machines.filter((machine) => !machine.thisMachine && machine.id === state.parentId),
  ...state.machines.filter((machine) => !machine.thisMachine && machine.id !== state.parentId),
];

export const cardOrder = (state: Pick<State, 'machines' | 'parentId'>, machineId: string): string[] => {
  const here = state.machines.find((machine) => machine.thisMachine)?.id;
  const pair = state.parentId === undefined || state.parentId === machineId ? [machineId] : [machineId, state.parentId];
  return here !== undefined && pair.includes(here) ? [here, ...pair.filter((id) => id !== here)] : pair;
};

export const copyText = (state: Pick<State, 'machines'>, order: readonly string[], from: string, to: string, verb = 'Copy'): { label: string; name: string } => {
  const nameOf = (id: string): string => state.machines.find((machine) => machine.id === id)?.name ?? 'another machine';
  const left = order.indexOf(from);
  const right = order.indexOf(to);
  const name = `${verb} ${nameOf(from)} → ${nameOf(to)}`;
  return { label: left > right && right >= 0 ? `${verb} ${nameOf(to)} ← ${nameOf(from)}` : name, name };
};

export const diffOf = (row: Row, machineId: string): Difference | undefined => row.differences.find((difference) => difference.machineId === machineId);

export const isNew = (difference: Difference, state: Pick<State, 'lastSeenAt'>): boolean => needsDecision(difference) && difference.since > state.lastSeenAt;

export const applyItem = (row: Row, from: string, to: string): ApplyItem | undefined => {
  const source = row.values[from];
  const target = row.values[to];
  if (!source || !target || source.value === null || from === to) return undefined;
  return { rowId: row.id, from, to, fromHash: source.hash, toHash: target.hash };
};

export const applyTo = (state: State, row: Row, difference: Difference): ApplyItem | undefined => (
  state.parentId !== undefined && APPLICABLE.has(difference.state) ? applyItem(row, state.parentId, difference.machineId) : undefined
);

export const takeFrom = (state: State, row: Row, difference: Difference): ApplyItem | undefined => (
  state.parentId !== undefined && needsDecision(difference) ? applyItem(row, difference.machineId, state.parentId) : undefined
);

export const fixItem = (state: Pick<State, 'parentId'>, row: Row, difference: Difference): ApplyItem | undefined => {
  if (state.parentId === undefined || difference.state !== 'blocked' || difference.fix === undefined) return undefined;
  const source = row.values[state.parentId];
  const target = row.values[difference.machineId];
  if (!source || !target || (difference.fix === 'force' && source.value === null)) return undefined;
  return { rowId: row.id, from: state.parentId, to: difference.machineId, fromHash: source.hash, toHash: target.hash, mode: difference.fix };
};

export const bundleFix = (state: Pick<State, 'parentId'>, bundle: Bundle, machineId: string): { fix: Fix; items: ApplyItem[] } | undefined => {
  const fixes = new Set(bundle.rows.map((row) => diffOf(row, machineId)?.fix));
  const fix = fixes.size === 1 ? [...fixes][0] : undefined;
  if (fix === undefined) return undefined;
  const items = perRow(bundle, machineId, (row, difference) => fixItem(state, row, difference));
  return items.length === bundle.rows.length ? { fix, items } : undefined;
};

export const parentDefault = (state: State, row: Row, machineId: string): string | undefined => {
  if (state.parentId === undefined || !row.values[state.parentId] || !row.values[machineId]) return undefined;
  const keys = row.keys.filter((key) => CATALOG[key]?.compare !== false && valueAt(row, state.parentId!, key) === undefined && valueAt(row, machineId, key) !== undefined);
  if (keys.length === 0) return undefined;
  return `The parent uses the default ${row.keys.length > 1 ? `for ${keys.map(keyLabel).join(', ')}` : 'here'}. A default cannot be copied.`;
};

export interface Bundle { key: string; rows: Row[]; lead: Row }

export const bundlesOf = (rows: readonly Row[]): Bundle[] => {
  const byKey = new Map<string, Row[]>();
  for (const row of rows) byKey.set(row.group ?? row.id, [...(byKey.get(row.group ?? row.id) ?? []), row]);
  return [...byKey].map(([key, members]) => {
    const ordered = [...members].sort((x, y) => VIEW_ORDER.indexOf(x.view) - VIEW_ORDER.indexOf(y.view));
    return { key, rows: ordered, lead: ordered[0]! };
  });
};

export const bundleNew = (bundle: Bundle, machineId: string, state: Pick<State, 'lastSeenAt'>): boolean => bundle.rows.some((row) => {
  const difference = diffOf(row, machineId);
  return difference !== undefined && isNew(difference, state);
});

const perRow = (bundle: Bundle, machineId: string, item: (row: Row, difference: Difference) => ApplyItem | undefined): ApplyItem[] => bundle.rows.flatMap((row) => {
  const difference = diffOf(row, machineId);
  return difference ? item(row, difference) ?? [] : [];
});

export const bundleApply = (state: State, bundle: Bundle, machineId: string): ApplyItem[] => perRow(bundle, machineId, (row, difference) => applyTo(state, row, difference));

export const bundleTake = (state: State, bundle: Bundle, machineId: string): ApplyItem[] => perRow(bundle, machineId, (row, difference) => takeFrom(state, row, difference));

export const targets = (state: State, bundle: Bundle): ApplyItem[] => bundle.lead.differences.flatMap((difference) => bundleApply(state, bundle, difference.machineId));

const sorted = (state: State, bundles: readonly Bundle[]): Bundle[] => {
  const category = new Map(state.categories.map((entry, index) => [entry.id, index]));
  const rank = (bundle: Bundle): number => category.get(bundle.lead.category) ?? category.size;
  const fresh = (bundle: Bundle): number => (bundle.rows.some((row) => row.differences.some((difference) => isNew(difference, state))) ? 0 : 1);
  const view = (bundle: Bundle): number => VIEW_ORDER.indexOf(bundle.lead.view);
  return [...bundles].sort((a, b) => rank(a) - rank(b) || fresh(a) - fresh(b) || rowLabel(a.lead).localeCompare(rowLabel(b.lead)) || view(a) - view(b) || a.key.localeCompare(b.key));
};

export const visibleBundles = (state: State, showAll: boolean): Bundle[] => sorted(state, bundlesOf(state.rows).filter((bundle) => showAll || bundle.lead.differences.some(needsDecision)));

export const machineBundles = (state: State, machineId: string): { decide: Bundle[]; quiet: Bundle[] } => {
  const mine = sorted(state, bundlesOf(state.rows).filter((bundle) => diffOf(bundle.lead, machineId)));
  return { decide: mine.filter((bundle) => needsDecision(diffOf(bundle.lead, machineId)!)), quiet: mine.filter((bundle) => !needsDecision(diffOf(bundle.lead, machineId)!)) };
};

export const keptBundles = (state: State, machineId: string): Bundle[] => {
  const kept = new Set(state.follow[machineId]?.keepDifferent ?? []);
  return sorted(state, bundlesOf(state.rows.filter((row) => kept.has(row.id))));
};

export const quietCounts = (state: State): { kept: number; notFollowed: number } => {
  const all = bundlesOf(state.rows).flatMap((bundle) => bundle.lead.differences);
  return { kept: all.filter((difference) => difference.state === 'keepDifferent').length, notFollowed: all.filter((difference) => difference.state === 'notFollowed').length };
};

const pick = (value: UnitValue | null | undefined, key: string): Json | undefined => (value && Object.hasOwn(value, key) ? value[key] : undefined);

export const valueAt = (row: Row, machineId: string, key: string, slot?: MainWindow): Json | undefined => {
  const entry = row.values[machineId];
  return pick(slot ? entry?.slots?.[slot].value : entry?.value, key);
};

export const splitSlots = (row: Row, machineId: string): boolean => {
  const slots = row.view === 'computer' ? row.values[machineId]?.slots : undefined;
  return slots !== undefined && slots.desktop.hash !== slots.web.hash;
};

export interface Line { key: string; label: string }

export const linesOf = (row: Row): { group: boolean; lines: Line[] } => {
  const keys = row.keys.filter((key) => CATALOG[key]?.compare !== false);
  const machines = Object.keys(row.values);
  const texts = (key: string): string[] => machines.flatMap((id) => [undefined, ...(splitSlots(row, id) ? ['desktop', 'web'] as const : [])].map((slot) => {
    const value = valueAt(row, id, key, slot);
    return value === undefined ? '' : canonical(value);
  }));
  const group = keys.length > 1;
  if (!group) return { group, lines: keys.map((key) => ({ key, label: keyLabel(key) })) };
  const differing = keys.filter((key) => new Set(texts(key)).size > 1);
  const shown = differing.length > 0 ? differing : keys.filter((key) => texts(key).some((text) => text !== ''));
  return { group, lines: shown.map((key) => ({ key, label: keyLabel(key) })) };
};

export interface NoticeText { tone: 'info' | 'success' | 'warning' | 'error'; title: string; body?: string }

export interface ApplyReport {
  sent: readonly ApplyItem[];
  results: readonly ApplyResult[];
  unknown: readonly ApplyItem[];
  unsent: readonly ApplyItem[];
  failure?: string;
}

type Kind = ApplyOutcome | 'unknown' | 'unsent';

const HEADLINES: Record<Kind, { tone: NoticeText['tone']; one: string; many: string; tail?: string }> = {
  applied: { tone: 'success', one: 'Copied', many: 'Copied' },
  stale: { tone: 'info', one: 'Changed meanwhile, not copied', many: 'changed meanwhile, not copied', tail: 'The values shown now are current. Check and copy again.' },
  blocked: { tone: 'warning', one: 'Blocked, not copied', many: 'blocked, not copied' },
  failed: { tone: 'error', one: 'Failed, not copied', many: 'failed, not copied' },
  offline: { tone: 'warning', one: 'Machine offline, not copied', many: 'not copied, machine offline' },
  unknown: { tone: 'error', one: 'No answer, maybe copied', many: 'without an answer, maybe copied', tail: 'The values shown now are current.' },
  unsent: { tone: 'error', one: 'Not copied', many: 'not copied' },
};
const RESULT_FALLBACK: Partial<Record<Kind, string>> = {
  blocked: 'it cannot be used on that machine',
  failed: 'it could not be copied',
  offline: 'the machine does not answer',
};
const ORDER: readonly Kind[] = ['unknown', 'unsent', 'failed', 'blocked', 'offline', 'stale', 'applied'];
const SIGNALS: readonly Signal[] = ['notSeen', 'unknown', 'seen', 'reload'];
const WINDOWS: Record<View, readonly string[]> = { all: ['desktop app', 'browser', 'phone'], computer: ['desktop app', 'browser'], desktop: ['desktop app'], web: ['browser'], mobile: ['phone'] };
const WINDOW_ORDER: readonly string[] = ['desktop app', 'browser', 'phone'];

export const windowsOf = (rowIds: readonly string[]): string => {
  const shown = WINDOW_ORDER.filter((window) => rowIds.some((id) => WINDOWS[viewOf(id)].includes(window)));
  if (shown.length === WINDOW_ORDER.length) return 'all windows';
  return shown.length <= 1 ? shown[0] ?? '' : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
};
const SIGNAL_NOTICE: Record<Signal, { tone: NoticeText['tone']; title: (machine: string) => string }> = {
  seen: { tone: 'success', title: (machine) => `Copied to ${machine}. Open windows there updated.` },
  notSeen: { tone: 'warning', title: (machine) => `${machine} has the new value, but its open windows didn't get the signal. Reload them there.` },
  unknown: { tone: 'info', title: (machine) => `Copied to ${machine}. Couldn't check its open windows; reload them if the change doesn't show.` },
  reload: { tone: 'info', title: (machine) => `Saved on ${machine}. Open windows there show it after a reload.` },
};

const RESET_WINDOWS: Record<Signal, string> = {
  seen: 'Open windows there updated.',
  notSeen: "Its open windows didn't get the signal. Reload them there.",
  unknown: "Couldn't check its open windows; reload them if the change doesn't show.",
  reload: 'Open windows there show it after a reload.',
};

export const applyNotices = (report: ApplyReport, state: Pick<State, 'machines' | 'rows'>): NoticeText[] => {
  const resets = new Set(report.sent.filter((item) => item.mode === 'reset').map((item) => `${item.rowId}\n${item.to}`));
  const groupOf = new Map(state.rows.map((row) => [row.id, row.group ?? row.id]));
  const names = new Map(state.machines.map((machine) => [machine.id, machine.name]));
  const nameOf = (id: string): string => names.get(id) ?? 'a removed machine';
  const merged = new Map<string, { kind: Kind; ids: string[]; to: string; text?: string; signal: Signal; reset: boolean }>();
  const put = (kind: Kind, item: { rowId: string; to: string }, text?: string, signal: Signal = 'unknown'): void => {
    const reset = resets.has(`${item.rowId}\n${item.to}`);
    const key = [kind, groupOf.get(item.rowId) ?? item.rowId, item.to, text ?? '', signal, reset].join('\n');
    const entry = merged.get(key) ?? { kind, ids: [], to: item.to, signal, reset, ...(text ? { text } : {}) };
    entry.ids.push(item.rowId);
    merged.set(key, entry);
  };
  const answers = new Map(report.results.map((result) => [`${result.rowId}\n${result.to}`, result]));
  for (const item of report.sent) {
    const answer = answers.get(`${item.rowId}\n${item.to}`);
    const kind: Kind = answer && answer.result in HEADLINES ? answer.result : 'failed';
    if (answer) put(kind, item, answer.result === 'applied' || answer.result === 'stale' || answer.text === undefined ? undefined : plainText(answer.text, RESULT_FALLBACK[kind] ?? RESULT_FALLBACK.failed!, [...names.values()]), answer.signal && SIGNALS.includes(answer.signal) ? answer.signal : 'unknown');
    else put('failed', item, 'no answer for this one');
  }
  for (const item of report.unknown) put('unknown', item);
  for (const item of report.unsent) put('unsent', item);
  const groups = new Map<Kind, { text: string; to: string }[]>();
  const copied = new Map<string, { signal: Signal; to: string; names: string[]; ids: string[]; reset: boolean }>();
  for (const { kind, ids, to, text, signal, reset } of merged.values()) {
    if (kind === 'applied') {
      const key = `${signal}\n${to}\n${reset}`;
      const entry = copied.get(key) ?? { signal, to, names: [], ids: [], reset };
      entry.names.push(rowsName(ids.map((id) => ({ id, view: viewOf(id) }))));
      entry.ids.push(...ids);
      copied.set(key, entry);
      continue;
    }
    const label = `${rowsName(ids.map((id) => ({ id, view: viewOf(id) })))} → ${nameOf(to)}${text ? `: ${text.replace(/[.\s]+$/, '')}` : ''}`;
    groups.set(kind, [...(groups.get(kind) ?? []), { text: label, to }]);
  }

  const copiedNotices = SIGNALS.flatMap((signal) => [...copied.values()].filter((entry) => entry.signal === signal).map((entry): NoticeText => {
    const list = entry.names.slice(0, LISTED);
    if (entry.names.length > LISTED) list.push(`and ${entry.names.length - LISTED} more`);
    if (entry.reset) {
      const what = entry.names.length === 1 ? entry.names[0]! : count(entry.names.length, 'setting');
      return { tone: SIGNAL_NOTICE[signal].tone, title: `Reset ${what} to OpenChamber's default on ${nameOf(entry.to)}.`, body: [entry.names.length > 1 ? closed(list.join('; ')) : '', RESET_WINDOWS[signal]].filter(Boolean).join(' ') };
    }
    const windows = signal === 'reload' ? '' : windowsOf(entry.ids);
    return { tone: SIGNAL_NOTICE[signal].tone, title: SIGNAL_NOTICE[signal].title(`${nameOf(entry.to)}${windows ? ` (${windows})` : ''}`), body: closed(list.join('; ')) };
  }));

  return ORDER.flatMap((kind): NoticeText[] => {
    if (kind === 'applied') return copiedNotices;
    const items = groups.get(kind);
    if (!items) return [];
    const head = HEADLINES[kind];
    const list = items.slice(0, LISTED).map((item) => item.text);
    if (items.length > LISTED) list.push(`and ${items.length - LISTED} more`);
    const title = items.length === 1 ? head.one : `${items.length} ${head.many}`;
    const parts = [closed(list.join('; '))];
    if ((kind === 'unknown' || kind === 'unsent') && report.failure) parts.push(closed(report.failure));
    if (head.tail) parts.push(head.tail);
    return [{ tone: head.tone, title, ...(parts.length > 0 ? { body: parts.join(' ') } : {}) }];
  });
};

export const uniqueItems = (items: readonly ApplyItem[]): ApplyItem[] => [...new Map(items.map((item) => [`${item.rowId}\n${item.to}`, item])).values()];

export const historyText = (entry: HistoryEntry, state: Pick<State, 'machines' | 'categories'>): string => {
  const names = new Map(state.machines.map((machine) => [machine.id, machine.name]));
  const known = (id: string | undefined): string | undefined => (id === undefined ? undefined : names.get(id));
  const machine = (id: string | undefined): string => known(id) ?? 'a removed machine';
  const setting = entry.rowId === undefined ? undefined : rowNameOf(entry.rowId);
  const to = known(entry.to);
  if (entry.kind === 'applied' && setting) return `Copied ${setting} from ${machine(entry.from)} to ${machine(entry.to)}`;
  if (entry.kind === 'didNotStick' && setting) return `${setting} did not stick on ${machine(entry.to)}`;
  if (entry.kind === 'keepDifferent' && setting) return entry.on === false ? `${setting} follows the parent again on ${machine(entry.to)}` : `${setting} is kept different on ${machine(entry.to)}`;
  if (entry.kind === 'follow' && entry.category) {
    const label = state.categories.find((category) => category.id === entry.category)?.label ?? 'a category';
    return `${machine(entry.to)} ${entry.on === false ? 'no longer follows' : 'follows'} the parent in ${label}`;
  }
  if (entry.kind === 'parent' && to) return `${to} is the parent`;
  if (entry.kind === 'machineAdded' && to) return `Added ${to}`;
  if (entry.kind === 'machineRenamed' && to) return `Renamed a machine to ${to}`;
  if (entry.kind === 'applied' || entry.kind === 'didNotStick' || entry.kind === 'keepDifferent' || entry.kind === 'follow') return 'A setting was changed';
  return plainText(entry.text, 'Something was changed', [...names.values()]);
};
