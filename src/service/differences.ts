import { createHash } from 'node:crypto';
import { CATALOG } from '../shared/catalog.ts';
import { DEFAULTS, SIBLING_DEFAULTS } from '../shared/defaults.ts';
import { canonical, keysOf, slotOf, unitEquals, unitsOf } from '../shared/types.ts';
import type { CatalogEntry, CategoryId, Json, UnitId, UnitValue } from '../shared/types.ts';

export type View = 'all' | 'desktop' | 'web' | 'mobile' | 'computer';
export type MainWindow = 'desktop' | 'web';
export interface Slots { desktop: UnitId; web: UnitId }
export interface Cell { value: UnitValue | null; hash: string; slots?: { desktop: { value: UnitValue | null; hash: string }; web: { value: UnitValue | null; hash: string } } }
export type DiffState = 'differs' | 'keepDifferent' | 'notFollowed' | 'blocked' | 'didNotStick';
export type ChangedOn = 'parent' | 'machine' | 'unknown';
export type Values = Record<UnitId, UnitValue | null>;

export interface RowDef { id: UnitId; category: CategoryId; keys: string[]; view: View; reloadOnly: boolean; entries: CatalogEntry[]; slots?: Slots }
export interface Follow { categories: Record<CategoryId, boolean>; keepDifferent: string[] }
export interface FirstSeen { since: number; changedOn: ChangedOn; parentHash: string; machineHash: string }
export type Fix = 'reset' | 'force';
export interface Difference { machineId: string; state: DiffState; reason?: string; fix?: Fix; since: number; changedOn: ChangedOn }
export interface Row {
  id: string;
  group: string;
  category: CategoryId;
  keys: string[];
  view: View;
  reloadOnly: boolean;
  values: Record<string, Cell>;
  differences: Difference[];
}

export interface DiffInput {
  machineIds: readonly string[];
  values: Readonly<Record<string, Values | undefined>>;
  parentId?: string;
  follow: Readonly<Record<string, Follow>>;
  blocked: Readonly<Record<string, string>>;
  didNotStick: Readonly<Record<string, { hash: string }>>;
  firstSeen: Readonly<Record<string, FirstSeen>>;
  lastHashes: Readonly<Record<string, Readonly<Record<UnitId, string>>>>;
  lastSeenAt: number;
  now: number;
  separate?: boolean;
  mainWindow?: Readonly<Record<string, MainWindow>>;
}

export interface DiffOutput {
  rows: Row[];
  counts: { differences: number; new: number };
  firstSeen: Record<string, FirstSeen>;
  hashes: Record<string, Record<UnitId, string>>;
}

export const SHOWN_VIEWS: readonly View[] = ['desktop', 'web', 'mobile'];
const COUNTED: ReadonlySet<DiffState> = new Set(['differs', 'blocked', 'didNotStick']);

const entriesOf = (unit: UnitId): CatalogEntry[] => keysOf(unit).flatMap((key) => (Object.hasOwn(CATALOG, key) ? [CATALOG[key]!] : []));

export const ROW_DEFS: readonly RowDef[] = unitsOf(CATALOG).flatMap((unit): RowDef[] => {
  const entries = entriesOf(unit);
  const slot = slotOf(unit);
  const perView = entries.every((entry) => entry.perSurface);
  if (slot === undefined ? perView : !SHOWN_VIEWS.includes(slot as View)) return [];
  return [{ id: unit, category: entries[0]!.category, keys: entries.map((entry) => entry.key), view: (slot ?? 'all') as View, reloadOnly: entries.some((entry) => entry.reloadOnly === true), entries }];
});

export const computerIdOf = (unit: UnitId): UnitId => `${unit.split('@')[0]}@computer`;

export const COMPUTER_DEFS: readonly RowDef[] = ROW_DEFS.filter((row) => row.view === 'desktop').map((row) => {
  const base = row.id.split('@')[0]!;
  return { ...row, id: `${base}@computer`, view: 'computer' as View, slots: { desktop: `${base}@desktop`, web: `${base}@web` } };
});

export const SLOT_BY_ID: ReadonlyMap<string, RowDef> = new Map(ROW_DEFS.map((row) => [row.id, row]));

export const ROW_BY_ID: ReadonlyMap<string, RowDef> = new Map([...ROW_DEFS, ...COMPUTER_DEFS].map((row) => [row.id, row]));

export const displayDefs = (separate: boolean): readonly RowDef[] => (separate ? ROW_DEFS : ROW_DEFS.flatMap((row) => {
  if (row.view === 'web') return [];
  return row.view === 'desktop' ? [ROW_BY_ID.get(computerIdOf(row.id))!] : [row];
}));

export const slotUnitOf = (row: RowDef): UnitId => row.slots?.desktop ?? row.id;

export const CATEGORY_IDS: readonly CategoryId[] = [...new Set(Object.values(CATALOG).map((entry) => entry.category))];

export const defaultCategories = (): Record<CategoryId, boolean> => Object.fromEntries(
  CATEGORY_IDS.map((category) => [category, Object.values(CATALOG).find((entry) => entry.category === category)!.defaultOn]),
) as Record<CategoryId, boolean>;

export const pairKey = (machineId: string, rowId: string): string => `${machineId}|${rowId}`;

export const hashOf = (value: UnitValue | null): string => createHash('sha256').update(value === null ? 'null' : canonical(value)).digest('hex');

export const combinedHash = (desktop: UnitValue | null, web: UnitValue | null): string => createHash('sha256').update(canonical([hashOf(desktop), hashOf(web)])).digest('hex');

export const cellOf = (row: RowDef, values: Readonly<Values>, main: MainWindow): Cell => {
  if (!row.slots) {
    const value = values[row.id] ?? null;
    return { value, hash: hashOf(value) };
  }
  const desktop = values[row.slots.desktop] ?? null;
  const web = values[row.slots.web] ?? null;
  return {
    value: main === 'desktop' ? desktop : web,
    hash: combinedHash(desktop, web),
    slots: { desktop: { value: desktop, hash: hashOf(desktop) }, web: { value: web, hash: hashOf(web) } },
  };
};

export const targetSlots = (row: RowDef, cell: Cell): { rowId: UnitId; value: UnitValue | null }[] => (row.slots && cell.slots
  ? [{ rowId: row.slots.desktop, value: cell.slots.desktop.value }, { rowId: row.slots.web, value: cell.slots.web.value }]
  : [{ rowId: row.id, value: cell.value }]);

export const isKept = (row: RowDef, kept: readonly string[]): boolean => {
  if (kept.includes(row.id)) return true;
  if (row.slots) return kept.includes(row.slots.desktop) || kept.includes(row.slots.web);
  return (row.view === 'desktop' || row.view === 'web') && kept.includes(computerIdOf(row.id));
};

export const rowValue = (row: Pick<RowDef, 'keys'>, doc: Readonly<Record<string, Json>>): UnitValue | null => {
  const value: UnitValue = {};
  for (const key of row.keys) if (Object.hasOwn(doc, key) && doc[key] !== undefined) value[key] = doc[key]!;
  return Object.keys(value).length === 0 ? null : value;
};

export const sameValue = (row: Pick<RowDef, 'entries'>, a: UnitValue | null, b: UnitValue | null): boolean => unitEquals(row.entries, a ?? {}, b ?? {});

export const unresettable = (row: Pick<RowDef, 'keys'>, from: UnitValue | null, to: UnitValue | null): string[] =>
  row.keys.filter((key) => (from === null || !Object.hasOwn(from, key)) && to !== null && Object.hasOwn(to, key) && CATALOG[key]!.compare !== false && (from === null || CATALOG[key]!.clearWith === undefined));

export type DefaultOf = (key: string) => Json | undefined;

export const staticDefault: DefaultOf = (key) => (Object.hasOwn(DEFAULTS, key) ? DEFAULTS[key] : undefined);

export const parentDefaults = (parentValues: Readonly<Values> | undefined, view: View | MainWindow): DefaultOf => (key) => {
  const rule = SIBLING_DEFAULTS[key];
  if (!rule) return staticDefault(key);
  const sibling = CATALOG[rule.sibling];
  const unit = sibling?.perSurface ? `${rule.sibling}@${view}` : rule.sibling;
  return parentValues?.[unit]?.[rule.sibling] === true ? rule.whenTrue : rule.otherwise;
};

export const parentViewOf = (row: Pick<RowDef, 'view'>, parentMain: MainWindow): View | MainWindow => (row.view === 'computer' || row.view === 'all' ? parentMain : row.view);

export const withDefaults = (row: Pick<RowDef, 'keys'>, parent: UnitValue | null, target: UnitValue | null, defaultOf: DefaultOf = staticDefault): UnitValue | null => {
  const filled: UnitValue = { ...(parent ?? {}) };
  for (const key of row.keys) {
    const value = defaultOf(key);
    if (Object.hasOwn(filled, key) || target === null || !Object.hasOwn(target, key) || value === undefined) continue;
    filled[key] = value;
  }
  return Object.keys(filled).length === 0 ? null : filled;
};

export const withActiveTheme = (row: Pick<RowDef, 'keys'>, value: UnitValue | null, target: UnitValue | null): UnitValue | null => {
  if (value === null || !row.keys.includes('themeId') || Object.hasOwn(value, 'themeId') || target === null || typeof target.themeId !== 'string') return value;
  const active = target.themeId === target.darkThemeId ? value.darkThemeId : target.themeId === target.lightThemeId ? value.lightThemeId : undefined;
  return typeof active === 'string' ? { ...value, themeId: active } : value;
};

export const sameAsParent = (row: Pick<RowDef, 'keys' | 'entries'>, parent: UnitValue | null, target: UnitValue | null, defaultOf: DefaultOf = staticDefault): boolean =>
  sameValue(row, parent, target) || sameValue(row, withDefaults(row, parent, target, defaultOf), target);

const stateOf = (input: DiffInput, machineId: string, row: RowDef, mine: Cell, parentValue: UnitValue | null, defaultOf: DefaultOf): { state: DiffState; reason?: string; fix?: Fix } => {
  const key = pairKey(machineId, row.id);
  const follow = input.follow[machineId];
  if (follow && follow.categories[row.category] === false) return { state: 'notFollowed' };
  if (follow && isKept(row, follow.keepDifferent)) return { state: 'keepDifferent' };
  const slots = targetSlots(row, mine);
  if (input.didNotStick[key]?.hash === mine.hash || (row.slots && slots.some((slot) => input.didNotStick[pairKey(machineId, slot.rowId)]?.hash === hashOf(slot.value)))) return { state: 'didNotStick' };
  const defaults = [...new Set(slots.flatMap((slot) => unresettable(row, parentValue, slot.value)))];
  const reason = input.blocked[key];
  if (reason !== undefined) return { state: 'blocked', reason, ...(defaults.length === 0 && parentValue !== null ? { fix: 'force' as const } : {}) };
  if (defaults.length > 0) {
    const known = defaults.every((name) => defaultOf(name) !== undefined);
    const used = `${defaults.join(', ')} ${defaults.length === 1 ? 'uses' : 'use'} OpenChamber's default on the parent.`;
    return known ? { state: 'blocked', reason: used, fix: 'reset' } : { state: 'blocked', reason: `${used} Settings Sync does not know that default, so it cannot reset it.` };
  }
  return { state: 'differs' };
};

const VIEW_ORDER: readonly View[] = ['computer', 'desktop', 'web', 'mobile'];

const signatureOf = (row: Row): string => JSON.stringify([
  Object.entries(row.values).map(([id, cell]) => [id, cell.hash]).sort(),
  row.differences.map((difference) => [difference.machineId, difference.state, difference.reason ?? null, difference.fix ?? null]).sort(),
]);

export const groupViews = (rows: Row[]): void => {
  const byBase = new Map<string, Row[]>();
  for (const row of rows) if (row.view !== 'all' && row.view !== 'computer') byBase.set(row.id.split('@')[0]!, [...(byBase.get(row.id.split('@')[0]!) ?? []), row]);
  for (const [base, members] of byBase) {
    const bySignature = new Map<string, Row[]>();
    for (const row of members) bySignature.set(signatureOf(row), [...(bySignature.get(signatureOf(row)) ?? []), row]);
    for (const same of bySignature.values()) {
      const views = VIEW_ORDER.filter((view) => same.some((row) => row.view === view));
      for (const row of same) row.group = `${base}@${views.join('+')}`;
    }
  }
};

export const countGroups = (rows: readonly Row[], lastSeenAt: number): { differences: number; new: number } => {
  const counted = new Map<string, number>();
  for (const row of rows) {
    for (const difference of row.differences) {
      if (!COUNTED.has(difference.state)) continue;
      const key = `${row.group}|${difference.machineId}`;
      counted.set(key, Math.max(counted.get(key) ?? 0, difference.since));
    }
  }
  return { differences: counted.size, new: [...counted.values()].filter((since) => since > lastSeenAt).length };
};

export const computeDifferences = (input: DiffInput): DiffOutput => {
  const firstSeen: Record<string, FirstSeen> = {};
  const hashes: Record<string, Record<UnitId, string>> = {};
  const parentValues = input.parentId === undefined ? undefined : input.values[input.parentId];
  const online = input.machineIds.filter((id) => input.values[id] !== undefined);

  for (const [key, entry] of Object.entries(input.firstSeen)) {
    const machineId = key.slice(0, key.indexOf('|'));
    if (machineId === input.parentId || !input.machineIds.includes(machineId)) continue;
    if (parentValues === undefined || input.values[machineId] === undefined) firstSeen[key] = entry;
  }

  const mainOf = (id: string): MainWindow => input.mainWindow?.[id] ?? 'web';
  const rows = displayDefs(input.separate === true).map((def): Row => {
    const values: Row['values'] = {};
    for (const id of online) {
      const cell = cellOf(def, input.values[id]!, mainOf(id));
      values[id] = cell;
      (hashes[id] ??= {})[def.id] = cell.hash;
    }
    const differences: Difference[] = [];
    if (parentValues !== undefined && input.parentId !== undefined) {
      const parent = values[input.parentId]!;
      for (const id of online) {
        if (id === input.parentId) continue;
        const mine = values[id]!;
        const defaultOf = parentDefaults(parentValues, parentViewOf(def, mainOf(input.parentId)));
        if (targetSlots(def, mine).every((slot) => sameAsParent(def, parent.value, slot.value, defaultOf))) continue;
        const key = pairKey(id, def.id);
        const known = input.firstSeen[key];
        let seen: FirstSeen;
        if (known && known.parentHash === parent.hash && known.machineHash === mine.hash) {
          seen = known;
        } else {
          const lastParent = known ? known.parentHash : input.lastHashes[input.parentId]?.[def.id];
          const lastMine = known ? known.machineHash : input.lastHashes[id]?.[def.id];
          const parentMoved = lastParent !== undefined && lastParent !== parent.hash;
          const mineMoved = lastMine !== undefined && lastMine !== mine.hash;
          const changedOn: ChangedOn = lastParent === undefined || lastMine === undefined || parentMoved === mineMoved ? 'unknown' : parentMoved ? 'parent' : 'machine';
          seen = { since: input.now, changedOn, parentHash: parent.hash, machineHash: mine.hash };
        }
        firstSeen[key] = seen;
        const { state, reason, fix } = stateOf(input, id, def, mine, parent.value, defaultOf);
        differences.push({ machineId: id, state, ...(reason === undefined ? {} : { reason }), ...(fix === undefined ? {} : { fix }), since: seen.since, changedOn: seen.changedOn });
      }
    }
    return { id: def.id, group: def.id, category: def.category, keys: [...def.keys], view: def.view, reloadOnly: def.reloadOnly, values, differences };
  });

  groupViews(rows);
  return { rows, counts: countGroups(rows, input.lastSeenAt), firstSeen, hashes };
};
