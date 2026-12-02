import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { CATALOG } from '../shared/catalog.ts';
import { canonical } from '../shared/types.ts';
import type { Json, UnitId, UnitValue } from '../shared/types.ts';
import { validateUnit } from '../shared/validate.ts';
import type { RowsOutcome, RowWrite } from './prefs-file.ts';

export const SETTINGS_FILE = 'settings.json';
const MAX_SETTINGS_BYTES = 8 * 1024 * 1024;

export const MACHINE_KEYS: readonly string[] = Object.values(CATALOG).filter((entry) => entry.scope === 'instance').map((entry) => entry.key);
const MACHINE_SET: ReadonlySet<string> = new Set(MACHINE_KEYS);

export const isMachineUnit = (unit: UnitId): boolean => MACHINE_SET.has(unit);

export type PutSettings = (changes: Record<string, Json>) => Promise<{ ok: true } | { ok: false; text: string }>;

export class MachineFileUnreadable extends Error {
  constructor() {
    super('settings.json cannot be read');
    this.name = 'MachineFileUnreadable';
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const hashOf = (value: UnitValue | null): string => createHash('sha256').update(value === null ? 'null' : canonical(value)).digest('hex');

const readRaw = async (instanceDir: string): Promise<Record<string, unknown>> => {
  const file = path.join(instanceDir, SETTINGS_FILE);
  let text: string;
  try {
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > MAX_SETTINGS_BYTES) throw new MachineFileUnreadable();
    text = await fs.readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error instanceof MachineFileUnreadable ? error : new MachineFileUnreadable();
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isRecord(parsed)) throw new MachineFileUnreadable();
    return parsed;
  } catch {
    throw new MachineFileUnreadable();
  }
};

const project = (raw: Record<string, unknown>, unit: UnitId): UnitValue | null => {
  if (!MACHINE_SET.has(unit) || !Object.hasOwn(raw, unit)) return null;
  const value = { [unit]: raw[unit] as Json };
  return validateUnit(unit, value).ok ? value : null;
};

export const readMachineValues = async (instanceDir: string): Promise<Record<UnitId, UnitValue | null>> => {
  const raw = await readRaw(instanceDir);
  return Object.fromEntries(MACHINE_KEYS.map((key) => [key, project(raw, key)]));
};

export const writeMachineRows = async (instanceDir: string, writes: readonly RowWrite[], put: PutSettings): Promise<RowsOutcome> => {
  const outcome: RowsOutcome = { written: [], stale: [], rejected: [] };
  const before = await readRaw(instanceDir);
  const changes: Record<string, Json> = {};
  const sent: RowWrite[] = [];
  for (const write of writes) {
    if (!MACHINE_SET.has(write.unit) || Object.keys(write.value).length !== 1 || !Object.hasOwn(write.value, write.unit) || !validateUnit(write.unit, write.value).ok) {
      outcome.rejected.push({ unit: write.unit, reason: 'not a machine setting Settings Sync copies' });
      continue;
    }
    if (hashOf(project(before, write.unit)) !== write.expectHash) {
      outcome.stale.push(write.unit);
      continue;
    }
    changes[write.unit] = write.value[write.unit] as Json;
    sent.push(write);
  }
  if (sent.length === 0) return outcome;
  const answer = await put(changes);
  if (!answer.ok) {
    for (const write of sent) outcome.rejected.push({ unit: write.unit, reason: answer.text });
    return outcome;
  }
  const after = await readRaw(instanceDir).catch(() => ({}));
  for (const write of sent) {
    if (hashOf(project(after, write.unit)) === hashOf(write.value)) outcome.written.push(write.unit);
    else outcome.rejected.push({ unit: write.unit, reason: 'OpenChamber on that machine did not keep this value' });
  }
  return outcome;
};
