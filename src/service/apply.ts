import type { UnitValue } from '../shared/types.ts';
import { validateUnit } from '../shared/validate.ts';
import { cellOf, hashOf, parentDefaults, parentViewOf, ROW_BY_ID, sameValue, slotUnitOf, targetSlots, unresettable, withActiveTheme, withDefaults } from './differences.ts';
import type { MainWindow, RowDef, Values, View } from './differences.ts';
import type { Availability } from './availability.ts';
import type { Signal } from './signal.ts';

export type ApplyMode = 'reset' | 'force';
export interface ApplyItem { rowId: string; from: string; to: string; fromHash: string; toHash: string; mode?: ApplyMode }
export type ApplyResultKind = 'applied' | 'stale' | 'blocked' | 'failed' | 'offline';
export interface ApplyResult { rowId: string; to: string; result: ApplyResultKind; text?: string; signal?: Signal }
export interface Written { rowId: string; from: string; to: string; expected: UnitValue; mode?: ApplyMode; reason?: string }
export interface WriteItem { rowId: string; value: UnitValue; expectHash: string }
export type RowWriteResult = { result: 'written' } | { result: 'stale' | 'uncertain' | 'offline' | 'failed'; text?: string };
export type MachineRows = { ok: true; rows: Values } | { ok: false; kind: 'offline' | 'failed'; text: string };

export interface ApplyDeps {
  parentId: string | undefined;
  nameOf: (machineId: string) => string | undefined;
  read: (machineId: string) => Promise<MachineRows>;
  write: (machineId: string, items: readonly WriteItem[]) => Promise<Record<string, RowWriteResult>>;
  check: (rowId: string, value: UnitValue, machineId: string) => Promise<Availability>;
  mainWindow?: (machineId: string) => MainWindow;
}

export const MAX_APPLY_ITEMS = 200;
export const STALE_TEXT = 'The value changed since the screen showed it. Look again and apply again.';

const viewWords: Record<View, string> = { all: '', desktop: ' (desktop app)', web: ' (browser)', mobile: ' (phone)', computer: ' (desktop app and browser)' };

export const rowLabel = (row: Pick<RowDef, 'id' | 'view'>): string => `${row.id.split('@')[0]}${viewWords[row.view]}`;

export const applyItems = async (items: readonly ApplyItem[], deps: ApplyDeps): Promise<{ results: ApplyResult[]; written: Written[]; uncertain: Written[] }> => {
  const results: (ApplyResult | undefined)[] = items.map(() => undefined);
  const written: Written[] = [];
  const uncertain: Written[] = [];
  const groups = new Map<string, number[]>();

  const settle = (index: number, result: ApplyResultKind, text?: string): void => {
    results[index] = { rowId: items[index]!.rowId, to: items[index]!.to, result, ...(text === undefined ? {} : { text }) };
  };

  items.forEach((item, index) => {
    const row = ROW_BY_ID.get(item.rowId);
    if (!row) return settle(index, 'failed', 'This setting is not one Settings Sync knows.');
    if (deps.nameOf(item.from) === undefined || deps.nameOf(item.to) === undefined) return settle(index, 'failed', 'That machine is not in the list any more.');
    if (item.from === item.to) return settle(index, 'failed', 'A setting cannot be copied to the machine it comes from.');
    if (deps.parentId === undefined) return settle(index, 'failed', 'Choose a parent machine first.');
    if (item.from !== deps.parentId && item.to !== deps.parentId) return settle(index, 'failed', 'Settings are copied from the parent or into the parent only.');
    groups.set(item.to, [...(groups.get(item.to) ?? []), index]);
  });

  const mainOf = (id: string): MainWindow => deps.mainWindow?.(id) ?? 'web';

  const readAll = async (ids: readonly string[]): Promise<Map<string, MachineRows>> => {
    const reads = new Map<string, MachineRows>();
    for (const id of ids) reads.set(id, await deps.read(id));
    return reads;
  };

  for (const [to, indexes] of groups) {
    const sources = [...new Set(indexes.map((index) => items[index]!.from))];
    const firstReads = await readAll([to, ...sources]);
    const target = firstReads.get(to)!;
    if (!target.ok) {
      for (const index of indexes) settle(index, target.kind, target.text);
      continue;
    }
    const candidates: number[] = [];
    const slotsOf = new Map<number, { rowId: string; value: UnitValue | null }[]>();
    const forcedOf = new Map<number, string>();
    for (const index of indexes) {
      const item = items[index]!;
      const row = ROW_BY_ID.get(item.rowId)!;
      const source = firstReads.get(item.from)!;
      if (!source.ok) {
        settle(index, source.kind, source.text);
        continue;
      }
      const fromCell = cellOf(row, source.rows, mainOf(item.from));
      const toCell = cellOf(row, target.rows, mainOf(to));
      const fromValue = fromCell.value;
      const defaultOf = parentDefaults(source.rows, parentViewOf(row, mainOf(item.from)));
      const slots = targetSlots(row, toCell);
      if (fromCell.hash !== item.fromHash || toCell.hash !== item.toHash) {
        settle(index, 'stale', STALE_TEXT);
        continue;
      }
      const fromName = deps.nameOf(item.from)!;
      const toName = deps.nameOf(item.to)!;
      const unclearable = [...new Set(slots.flatMap((slot) => unresettable(row, fromValue, slot.value)))];
      if (item.mode === 'reset') {
        if (unclearable.length === 0) {
          settle(index, 'failed', `${toName} does not differ from ${fromName} by OpenChamber's default here, so there is nothing to reset.`);
          continue;
        }
        const unknown = unclearable.filter((key) => defaultOf(key) === undefined);
        if (unknown.length > 0) {
          settle(index, 'failed', `Settings Sync does not know OpenChamber's default for ${unknown.join(', ')}, so it cannot reset it on ${toName}.`);
          continue;
        }
      } else if (fromValue === null) {
        settle(index, 'blocked', `${fromName} uses OpenChamber's default here. Use Reset to default instead.`);
        continue;
      } else if (unclearable.length > 0) {
        settle(index, 'blocked', `${unclearable.join(', ')} ${unclearable.length === 1 ? 'uses' : 'use'} OpenChamber's default on ${fromName}. Use Reset to default for ${toName} instead.`);
        continue;
      }
      const used = item.mode === 'reset' ? slots.filter((slot) => unresettable(row, fromValue, slot.value).length > 0) : slots;
      const planned = used.map((slot) => ({ rowId: slot.rowId, value: slot.value, next: withActiveTheme(row, item.mode === 'reset' ? withDefaults(row, fromValue, slot.value, defaultOf) : fromValue, slot.value) }));
      if (planned.some((slot) => slot.next === null)) {
        settle(index, 'failed', `Settings Sync cannot reset this setting on ${toName}.`);
        continue;
      }
      const invalid = planned.map((slot) => validateUnit(slotUnitOf(row), slot.next!)).find((check) => !check.ok);
      if (invalid !== undefined && !invalid.ok) {
        settle(index, 'failed', item.mode === 'reset' ? `OpenChamber's default cannot be written here: ${invalid.reason}.` : `The value on ${fromName} cannot be copied: ${invalid.reason}.`);
        continue;
      }
      if (planned.every((slot) => sameValue(row, slot.next, slot.value) && hashOf(slot.next) === hashOf(slot.value))) {
        settle(index, 'applied');
        continue;
      }
      const checked = planned.find((slot) => slot.next !== null)!.next!;
      const availability = await deps.check(slotUnitOf(row), checked, to);
      if (!availability.supported) {
        settle(index, 'failed', 'This setting is not one Settings Sync knows.');
        continue;
      }
      if (item.mode === 'force') {
        if (availability.blocked === undefined) {
          settle(index, 'failed', `Copy anyway is only for a setting ${toName} cannot use. Copy it the normal way.`);
          continue;
        }
        forcedOf.set(index, availability.blocked);
      } else if (availability.blocked !== undefined) {
        settle(index, 'blocked', availability.blocked);
        continue;
      }
      candidates.push(index);
      slotsOf.set(index, used);
    }
    if (candidates.length === 0) continue;

    const lastReads = await readAll([...new Set(candidates.map((index) => items[index]!.from))]);
    const payload: WriteItem[] = [];
    const pending = new Map<number, Written[]>();
    for (const index of candidates) {
      const item = items[index]!;
      const row = ROW_BY_ID.get(item.rowId)!;
      const source = lastReads.get(item.from)!;
      if (!source.ok) {
        settle(index, source.kind, source.text);
        continue;
      }
      const fromCell = cellOf(row, source.rows, mainOf(item.from));
      if (fromCell.hash !== item.fromHash || (fromCell.value === null && item.mode !== 'reset')) {
        settle(index, 'stale', STALE_TEXT);
        continue;
      }
      const slots = slotsOf.get(index)!;
      if (slots.some((slot) => payload.some((entry) => entry.rowId === slot.rowId))) {
        settle(index, 'failed', 'This setting is already part of this copy in another row.');
        continue;
      }
      const defaultsThen = parentDefaults(source.rows, parentViewOf(row, mainOf(item.from)));
      const writes = slots.map((slot) => ({ slot, value: withActiveTheme(row, item.mode === 'reset' ? withDefaults(row, fromCell.value, slot.value, defaultsThen) : fromCell.value, slot.value)! }));
      for (const { slot, value } of writes) payload.push({ rowId: slot.rowId, value, expectHash: hashOf(slot.value) });
      const forced = forcedOf.get(index);
      pending.set(index, writes.map(({ slot, value }) => ({ rowId: slot.rowId, from: item.from, to, expected: value, ...(item.mode ? { mode: item.mode } : {}), ...(forced === undefined ? {} : { reason: forced }) })));
    }
    if (pending.size === 0) continue;
    const answers = await deps.write(to, payload);
    for (const [index, entries] of pending) {
      const outcomes = entries.map((entry) => answers[entry.rowId] ?? { result: 'failed' as const });
      entries.forEach((entry, position) => {
        const outcome = outcomes[position]!;
        if (outcome.result === 'written') written.push(entry);
        else if (outcome.result === 'uncertain') uncertain.push(entry);
      });
      const problem = outcomes.find((outcome) => outcome.result === 'uncertain') ?? outcomes.find((outcome) => outcome.result === 'stale') ?? outcomes.find((outcome) => outcome.result !== 'written');
      if (problem === undefined) settle(index, 'applied');
      else if (problem.result === 'stale') settle(index, 'stale', STALE_TEXT);
      else if (problem.result === 'uncertain') settle(index, 'offline', `${problem.text ?? `Cannot reach ${deps.nameOf(to)}.`} Settings Sync checks again in a few seconds whether the change landed.`);
      else settle(index, problem.result === 'offline' ? 'offline' : 'failed', ('text' in problem ? problem.text : undefined) ?? `${deps.nameOf(to)} did not take the change.`);
    }
  }

  return { results: results.map((result, index) => result ?? { rowId: items[index]!.rowId, to: items[index]!.to, result: 'failed' }), written, uncertain };
};
