import type { UnitValue } from '../shared/types.ts';
import { validateUnit } from '../shared/validate.ts';
import { cellOf, hashOf, ROW_BY_ID, sameValue, slotUnitOf, targetSlots, unresettable } from './differences.ts';
import type { MainWindow, RowDef, Values, View } from './differences.ts';
import type { Availability } from './availability.ts';
import type { Signal } from './signal.ts';

export interface ApplyItem { rowId: string; from: string; to: string; fromHash: string; toHash: string }
export type ApplyResultKind = 'applied' | 'stale' | 'blocked' | 'failed' | 'offline';
export interface ApplyResult { rowId: string; to: string; result: ApplyResultKind; text?: string; signal?: Signal }
export interface Written { rowId: string; from: string; to: string; expected: UnitValue }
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
      const slots = targetSlots(row, toCell);
      if (fromCell.hash !== item.fromHash || toCell.hash !== item.toHash) {
        settle(index, 'stale', STALE_TEXT);
        continue;
      }
      const fromName = deps.nameOf(item.from)!;
      const toName = deps.nameOf(item.to)!;
      if (fromValue === null) {
        settle(index, 'blocked', `${fromName} uses the default here. Version 1 cannot reset a setting to its default.`);
        continue;
      }
      const unclearable = [...new Set(slots.flatMap((slot) => unresettable(row, fromValue, slot.value)))];
      if (unclearable.length > 0) {
        settle(index, 'blocked', `${unclearable.join(', ')} ${unclearable.length === 1 ? 'uses' : 'use'} the default on ${fromName}. Version 1 cannot reset it on ${toName}.`);
        continue;
      }
      const valid = validateUnit(slotUnitOf(row), fromValue);
      if (!valid.ok) {
        settle(index, 'failed', `The value on ${fromName} cannot be copied: ${valid.reason}.`);
        continue;
      }
      if (slots.every((slot) => sameValue(row, fromValue, slot.value) && hashOf(fromValue) === hashOf(slot.value))) {
        settle(index, 'applied');
        continue;
      }
      const availability = await deps.check(slotUnitOf(row), fromValue, to);
      if (!availability.supported) {
        settle(index, 'failed', 'This setting is not one Settings Sync knows.');
        continue;
      }
      if (availability.blocked !== undefined) {
        settle(index, 'blocked', availability.blocked);
        continue;
      }
      candidates.push(index);
      slotsOf.set(index, slots);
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
      if (fromCell.hash !== item.fromHash || fromCell.value === null) {
        settle(index, 'stale', STALE_TEXT);
        continue;
      }
      const slots = slotsOf.get(index)!;
      if (slots.some((slot) => payload.some((entry) => entry.rowId === slot.rowId))) {
        settle(index, 'failed', 'This setting is already part of this copy in another row.');
        continue;
      }
      for (const slot of slots) payload.push({ rowId: slot.rowId, value: fromCell.value, expectHash: hashOf(slot.value) });
      pending.set(index, slots.map((slot) => ({ rowId: slot.rowId, from: item.from, to, expected: fromCell.value! })));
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
