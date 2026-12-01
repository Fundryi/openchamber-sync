import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { BigIntStats } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';

import { CATALOG } from '../shared/catalog.ts';
import { canonical, isSurface, keysOf, slotOf } from '../shared/types.ts';
import type { Json, Surface, UnitId, UnitValue } from '../shared/types.ts';
import { stripUnit, validateUnit } from '../shared/validate.ts';

export const LOCK_WAIT_MS = 10_000;
export const STALE_LOCK_MS = 5 * 60_000;
export const GUARD_STALE_MS = 10_000;
export const RELEASED_RECORD = '{"released":true}\n';
export const PREFERENCES_FILE = 'preferences.json';
export const LOCK_FILE = 'settings.json.lock';
const RETRY_ATTEMPTS = 6;
const TRANSIENT_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);

export type SurfaceEntry = { value: Json; updatedAt: number };
export type PrefsField = { updatedAt: number; value?: Json; surfaces?: Partial<Record<Surface, SurfaceEntry>> };
export type PrefsDoc = { version: 1; fields: Record<string, PrefsField> };
export type RowWrite = { unit: UnitId; expectHash: string; value: UnitValue };
export type RowsOutcome = { written: UnitId[]; stale: UnitId[]; rejected: { unit: UnitId; reason: string }[] };

export class LockError extends Error {
  readonly code: 'LOCK_BUSY' | 'LOCK_FAILED';
  constructor(code: 'LOCK_BUSY' | 'LOCK_FAILED', message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'LockError';
    this.code = code;
  }
}

export class PrefsMissing extends Error {
  name = 'PrefsMissing';
}

export class PrefsMalformed extends Error {
  name = 'PrefsMalformed';
}

export class PrefsUnsupported extends Error {
  name = 'PrefsUnsupported';
}

export class InvalidWrite extends Error {
  name = 'InvalidWrite';
}

export class PrefsChanged extends Error {
  name = 'PrefsChanged';
}

const errorCode = (error: unknown): string | undefined => (
  typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string' ? error.code : undefined
);

const isPlainObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

const ownerRecord = (): string => `${JSON.stringify({ pid: process.pid, host: os.hostname(), at: Date.now(), nonce: randomUUID() })}\n`;

const processAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return errorCode(error) === 'EPERM';
  }
};

export const isAbandoned = (content: string, mtimeMs: number, now = Date.now()): boolean => {
  let owner: unknown;
  try {
    owner = JSON.parse(content);
  } catch {
    return now - mtimeMs > STALE_LOCK_MS;
  }
  if (isPlainObject(owner)) {
    if (owner.released === true) return true;
    const pid = owner.pid;
    if (typeof pid === 'number' && Number.isSafeInteger(pid) && pid > 0 && owner.host === os.hostname()) return !processAlive(pid);
  }
  return now - mtimeMs > STALE_LOCK_MS;
};

const sameFile = (a: Pick<BigIntStats, 'dev' | 'ino'>, b: Pick<BigIntStats, 'dev' | 'ino'>): boolean => a.dev === b.dev && a.ino === b.ino;

const withReclaimGuard = async (lockPath: string, deadline: number, operation: () => Promise<boolean>): Promise<boolean> => {
  const guard = `${lockPath}.guard`;
  let handle: FileHandle | undefined;
  let backoff = 2;
  while (!handle) {
    try {
      handle = await fs.open(guard, 'wx', 0o600);
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') return false;
      try {
        const stats = await fs.lstat(guard);
        if (Date.now() - stats.mtimeMs > GUARD_STALE_MS && await fs.unlink(guard).then(() => true, () => false)) continue;
      } catch (statError) {
        if (errorCode(statError) === 'ENOENT') continue;
      }
      const remaining = deadline - performance.now();
      if (remaining <= 0) return false;
      await delay(Math.min(backoff, remaining));
      backoff = Math.min(backoff * 2, 50);
    }
  }
  try {
    return await operation();
  } finally {
    await handle.close().catch(() => {});
    await fs.unlink(guard).catch(() => {});
  }
};

const reclaimAbandoned = async (lockPath: string): Promise<boolean> => {
  let handle: FileHandle;
  try {
    handle = await fs.open(lockPath, 'r');
  } catch {
    return false;
  }
  try {
    const stats = await handle.stat({ bigint: true });
    if (!stats.isFile()) return false;
    const content = await handle.readFile('utf8');
    if (!isAbandoned(content, Number(stats.mtimeMs))) return false;
    const current = await fs.lstat(lockPath, { bigint: true });
    if (!sameFile(current, stats)) return false;
    await fs.unlink(lockPath);
    return true;
  } catch {
    return false;
  } finally {
    await handle.close().catch(() => {});
  }
};

const unlinkOwned = async (lockPath: string, owned: Pick<BigIntStats, 'dev' | 'ino'>): Promise<void> => {
  for (let attempt = 1; ; attempt += 1) {
    const current = await fs.lstat(lockPath, { bigint: true });
    if (!sameFile(owned, current)) throw new LockError('LOCK_FAILED', 'lock replaced by another owner');
    try {
      await fs.unlink(lockPath);
      return;
    } catch (error) {
      if (!TRANSIENT_CODES.has(errorCode(error) ?? '') || attempt === RETRY_ATTEMPTS) throw error;
      await delay(25 * attempt);
    }
  }
};

const release = async (lockPath: string, handle: FileHandle): Promise<void> => {
  try {
    const owned = await handle.stat({ bigint: true });
    await unlinkOwned(lockPath, owned);
  } catch (error) {
    await handle.truncate(0).then(() => handle.write(RELEASED_RECORD, 0, 'utf8')).catch(() => {});
    throw new LockError('LOCK_FAILED', `release of ${path.basename(lockPath)} failed`, { cause: error });
  } finally {
    await handle.close().catch(() => {});
  }
};

export const withSettingsLock = async <T>(dataDir: string, fn: () => Promise<T>, waitMs = LOCK_WAIT_MS): Promise<T> => {
  const lockPath = path.join(dataDir, LOCK_FILE);
  const deadline = performance.now() + waitMs;
  let handle: FileHandle | undefined;
  let reclaimed = false;
  while (!handle) {
    try {
      handle = await fs.open(lockPath, 'wx', 0o600);
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') throw new LockError('LOCK_FAILED', `cannot create ${LOCK_FILE}`, { cause: error });
      if (!reclaimed) {
        reclaimed = await withReclaimGuard(lockPath, deadline, () => reclaimAbandoned(lockPath));
        if (reclaimed) continue;
      }
      const remaining = deadline - performance.now();
      if (remaining <= 0) throw new LockError('LOCK_BUSY', `${LOCK_FILE} is busy`);
      await delay(Math.min(20, remaining));
    }
  }
  try {
    try {
      await handle.writeFile(ownerRecord(), 'utf8');
    } catch (error) {
      throw new LockError('LOCK_FAILED', 'cannot write owner record', { cause: error });
    }
    return await fn();
  } finally {
    await release(lockPath, handle);
  }
};

const fieldProblem = (key: string, entry: unknown): string | undefined => {
  if (!isPlainObject(entry) || (!('value' in entry) && !isPlainObject(entry.surfaces))) return `field "${key}" is not a { value, updatedAt } entry`;
  if (!isPlainObject(entry.surfaces)) return undefined;
  for (const [surface, surfaceEntry] of Object.entries(entry.surfaces)) {
    if (!isSurface(surface) || !isPlainObject(surfaceEntry) || !('value' in surfaceEntry)) return `field "${key}" has an invalid surface entry "${surface}"`;
  }
  return undefined;
};

export const readPreferences = async (dataDir: string): Promise<PrefsDoc> => (await loadPreferences(dataDir)).doc;

const loadPreferences = async (dataDir: string): Promise<{ doc: PrefsDoc; text: string }> => {
  const file = path.join(dataDir, PREFERENCES_FILE);
  let text: string;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch (error) {
    if (errorCode(error) === 'ENOENT') throw new PrefsMissing(`${PREFERENCES_FILE} does not exist`, { cause: error });
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new PrefsMalformed(`${PREFERENCES_FILE} is not JSON`, { cause: error });
  }
  if (!isPlainObject(parsed)) throw new PrefsMalformed(`${PREFERENCES_FILE} is not an object`);
  if (parsed.version !== 1) throw new PrefsUnsupported(`${PREFERENCES_FILE} version ${JSON.stringify(parsed.version) ?? 'undefined'} is not 1`);
  if (!isPlainObject(parsed.fields)) throw new PrefsMalformed(`${PREFERENCES_FILE} has no fields object`);
  for (const [key, entry] of Object.entries(parsed.fields)) {
    const problem = fieldProblem(key, entry);
    if (problem) throw new PrefsMalformed(`${PREFERENCES_FILE}: ${problem}`);
  }
  return { doc: parsed as PrefsDoc, text };
};

const surfacesOf = (field: PrefsField | undefined): Partial<Record<Surface, SurfaceEntry>> => (isPlainObject(field?.surfaces) ? field.surfaces : {});

const assign = (doc: PrefsDoc, key: string, slot: Surface | undefined, value: Json, now: number): void => {
  const field = doc.fields[key];
  if (slot) {
    const surfaces = surfacesOf(field);
    doc.fields[key] = { ...(field ?? { updatedAt: 0 }), surfaces: { ...surfaces, [slot]: { ...surfaces[slot], value: structuredClone(value), updatedAt: now } } };
  } else {
    doc.fields[key] = { ...(field ?? {}), value: structuredClone(value), updatedAt: now };
  }
};

const unchanged = async (file: string, original: string): Promise<boolean> => {
  try {
    return (await fs.readFile(file, 'utf8')) === original;
  } catch {
    return false;
  }
};

const replaceFile = async (tmp: string, target: string, original: string): Promise<void> => {
  const attempts = process.platform === 'win32' ? RETRY_ATTEMPTS : 1;
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    if (!(await unchanged(target, original))) {
      await fs.rm(tmp, { force: true }).catch(() => {});
      throw new PrefsChanged(`${PREFERENCES_FILE} changed while it was being written`);
    }
    try {
      await fs.rename(tmp, target);
      return;
    } catch (error) {
      lastError = error;
      if (process.platform !== 'win32' || !TRANSIENT_CODES.has(errorCode(error) ?? '') || attempt === attempts) break;
      await delay(25 * attempt);
    }
  }
  await fs.rm(tmp, { force: true }).catch(() => {});
  throw lastError;
};

const writeDoc = async (dataDir: string, doc: PrefsDoc, original: string): Promise<void> => {
  const file = path.join(dataDir, PREFERENCES_FILE);
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${randomUUID().slice(0, 8)}`;
  await fs.writeFile(tmp, JSON.stringify(doc, null, 2), { encoding: 'utf8', mode: 0o600 });
  await replaceFile(tmp, file, original);
};

const unitKeys = (unit: UnitId): string[] => keysOf(unit).filter((key) => Object.hasOwn(CATALOG, key));

export const effectiveUnit = (doc: PrefsDoc, unit: UnitId): UnitValue => {
  const slot = slotOf(unit);
  const value: UnitValue = {};
  for (const key of unitKeys(unit)) {
    const field = doc.fields[key];
    if (!field) continue;
    const own = slot ? surfacesOf(field)[slot] : undefined;
    const holder = isPlainObject(own) && Object.hasOwn(own, 'value') ? own : field;
    if (isPlainObject(holder) && Object.hasOwn(holder, 'value')) value[key] = structuredClone(holder.value as Json);
  }
  return value;
};

export const projectUnit = (doc: PrefsDoc, unit: UnitId): UnitValue | null => {
  const value = stripUnit(effectiveUnit(doc, unit));
  return Object.keys(value).length === 0 ? null : value;
};

export const projectionHash = (value: UnitValue | null): string => createHash('sha256').update(value === null ? 'null' : canonical(value)).digest('hex');

const clearKey = (doc: PrefsDoc, key: string): void => {
  const field = doc.fields[key];
  if (!field || !Object.hasOwn(field, 'value')) return;
  if (isPlainObject(field.surfaces) && Object.keys(field.surfaces).length > 0) {
    const rest: PrefsField = { ...field };
    delete rest.value;
    doc.fields[key] = rest;
  } else {
    delete doc.fields[key];
  }
};

export const writeRows = async (dataDir: string, writes: readonly RowWrite[], waitMs = LOCK_WAIT_MS): Promise<RowsOutcome> => {
  for (const write of writes) {
    const check = validateUnit(write.unit, write.value);
    if (!check.ok) throw new InvalidWrite(check.reason);
    if (Object.keys(write.value).length === 0) throw new InvalidWrite(`${write.unit} has no value`);
    if (typeof write.expectHash !== 'string' || !/^[0-9a-f]{64}$/.test(write.expectHash)) throw new InvalidWrite(`${write.unit} needs the hash of the value shown`);
  }
  return withSettingsLock(dataDir, async () => {
    const { doc, text } = await loadPreferences(dataDir);
    const outcome: RowsOutcome = { written: [], stale: [], rejected: [] };
    const now = Date.now();
    for (const { unit, expectHash, value } of writes) {
      const current = stripUnit(effectiveUnit(doc, unit));
      if (projectionHash(projectUnit(doc, unit)) !== expectHash) {
        outcome.stale.push(unit);
        continue;
      }
      const keys = unitKeys(unit);
      const cleared = keys.filter((key) => !Object.hasOwn(value, key) && CATALOG[key]!.clearWith !== undefined);
      const merged: UnitValue = { ...current, ...value };
      for (const key of cleared) delete merged[key];
      const check = validateUnit(unit, merged);
      if (!check.ok) {
        outcome.rejected.push({ unit, reason: check.reason });
        continue;
      }
      const slot = slotOf(unit);
      for (const [key, keyValue] of Object.entries(value)) {
        assign(doc, key, slot, keyValue, now);
        const companion = CATALOG[key]!.companion;
        if (companion) for (const [extra, extraValue] of Object.entries(companion)) assign(doc, extra, undefined, extraValue, now);
      }
      for (const key of cleared) clearKey(doc, key);
      outcome.written.push(unit);
    }
    if (outcome.written.length === 0) return outcome;
    try {
      await writeDoc(dataDir, doc, text);
    } catch (error) {
      if (!(error instanceof PrefsChanged)) throw error;
      return { written: [], stale: [...outcome.stale, ...outcome.written], rejected: outcome.rejected };
    }
    return outcome;
  }, waitMs);
};
