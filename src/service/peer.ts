import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { UnitValue } from '../shared/types.ts';
import { validateUnit } from '../shared/validate.ts';
import { ROW_DEFS, SLOT_BY_ID } from './differences.ts';
import type { Values } from './differences.ts';
import { machineText } from './names.ts';
import { LockError, PrefsMalformed, PrefsMissing, PrefsUnsupported, projectUnit, readPreferences, writeRows } from './prefs-file.ts';
import type { PrefsDoc, RowWrite } from './prefs-file.ts';
import type { FileAnswer, HostAccess, InventoryReader, PackAnswer } from './inventory.ts';
import { isMachineUnit, MachineFileUnreadable, readMachineValues, writeMachineRows } from './machine-file.ts';

export const PEER_PATHS = { hello: '/peer/hello', claim: '/peer/claim', read: '/peer/read', write: '/peer/write', release: '/peer/release', tab: '/peer/tab', file: '/peer/file', pack: '/peer/pack' } as const;
export const PEER_TABS = ['extensions', 'accounts', 'harness'] as const;
export type PeerTab = (typeof PEER_TABS)[number];
const TOOLS = ['claude', 'codex', 'opencode'] as const;
export const PEER_MAX_ITEMS = 200;
export const CLAIM_FILE = 'claim.json';
export const RECEIVED_FILE = 'received.json';
export const RECEIVED_KEPT = 50;
export const NOT_MANAGED = 'Settings Sync on this machine is not managed from there.';

export type PeerWriteResult = 'applied' | 'stale' | 'invalid';
export interface PeerItem { rowId: string; value: UnitValue; expectHash: string }
export interface Hello { version: string; instance: string; managedBy?: { name: string; id: string }; manages?: true }
export type Refusal = { ok: false; code: 'notManaged' | 'managedElsewhere' | 'invalid' | 'notReady' | 'busy' | 'failed'; text: string; managedBy?: { name: string; id: string } };
export type ReadAnswer = { ok: true; rows: Values } | Refusal;
export type WriteAnswer = { ok: true; results: { rowId: string; result: PeerWriteResult; text?: string }[] } | Refusal;
interface ClaimRecord { controlId: string; controlName: string; keyHash: string }
export interface Received { at: number; rowId: string; from: string }

const HEX16 = /^[0-9a-f]{16}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const INVALID: Refusal = { ok: false, code: 'invalid', text: 'The request is malformed.' };
const NOT_READY: Refusal = { ok: false, code: 'notReady', text: 'The settings file on that machine cannot be read by Settings Sync.' };

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const keyHash = (key: string): string => createHash('sha256').update(key).digest('hex');
const sameHash = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export const newClaimKey = (): string => randomBytes(32).toString('hex');

export const projectRows = (doc: PrefsDoc): Values => Object.fromEntries(ROW_DEFS.map((row) => [row.id, projectUnit(doc, row.id)]));

const emptyDoc = (): PrefsDoc => ({ version: 1, fields: {} });

const accessOf = (body: Record<string, unknown>): HostAccess | undefined => {
  if (typeof body.bearer !== 'string' || body.bearer.length === 0 || body.bearer.length > 4096) return undefined;
  if (body.serverId !== undefined && (typeof body.serverId !== 'string' || body.serverId.length > 200)) return undefined;
  return { bearer: body.bearer, ...(typeof body.serverId === 'string' ? { serverId: body.serverId } : {}) };
};

export const createPeer = (options: { instanceDir: string; dataDir: string; version: string; instanceId: () => string; managesOthers?: () => Promise<boolean>; inventory?: InventoryReader; write?: typeof writeRows; now?: () => number; log: (message: string) => void }) => {
  const write = options.write ?? writeRows;
  const now = options.now ?? Date.now;
  const claimFile = path.join(options.dataDir, CLAIM_FILE);
  const receivedFile = path.join(options.dataDir, RECEIVED_FILE);
  let receivedQueue: Promise<unknown> = Promise.resolve();

  const readReceived = async (): Promise<Received[]> => {
    try {
      const raw = JSON.parse(await fs.readFile(receivedFile, 'utf8')) as unknown;
      if (!Array.isArray(raw)) return [];
      return raw.flatMap((entry): Received[] => {
        if (!isRecord(entry) || typeof entry.at !== 'number' || !Number.isSafeInteger(entry.at) || typeof entry.rowId !== 'string' || !SLOT_BY_ID.has(entry.rowId)) return [];
        return [{ at: entry.at, rowId: entry.rowId, from: machineText(entry.from, false) ?? 'another machine' }];
      }).slice(-RECEIVED_KEPT);
    } catch {
      return [];
    }
  };

  const writeJson = async (file: string, value: unknown): Promise<void> => {
    await fs.mkdir(options.dataDir, { recursive: true });
    const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${randomBytes(4).toString('hex')}`;
    try {
      await fs.writeFile(tmp, JSON.stringify(value), { encoding: 'utf8', mode: 0o600 });
      await fs.rename(tmp, file);
    } catch (error) {
      await fs.rm(tmp, { force: true }).catch(() => {});
      throw error;
    }
  };

  const noteReceived = (rowIds: readonly string[], from: string): Promise<void> => {
    const run = receivedQueue.then(async () => {
      const at = now();
      const list = [...(await readReceived()), ...rowIds.map((rowId) => ({ at, rowId, from }))].slice(-RECEIVED_KEPT);
      await writeJson(receivedFile, list);
    });
    receivedQueue = run.catch(() => {});
    return run.catch((error: unknown) => options.log(`saving the received list: ${error instanceof Error ? error.message : String(error)}`));
  };

  const readClaim = async (): Promise<ClaimRecord | undefined> => {
    try {
      const raw = JSON.parse(await fs.readFile(claimFile, 'utf8')) as unknown;
      if (!isRecord(raw) || typeof raw.controlId !== 'string' || !HEX16.test(raw.controlId) || typeof raw.keyHash !== 'string' || !HEX64.test(raw.keyHash)) return undefined;
      const name = machineText(raw.controlName, false) ?? 'another machine';
      return { controlId: raw.controlId, controlName: name, keyHash: raw.keyHash };
    } catch {
      return undefined;
    }
  };

  const saveClaim = async (record: ClaimRecord | undefined): Promise<void> => {
    if (record === undefined) {
      await fs.rm(claimFile, { force: true });
      return;
    }
    await writeJson(claimFile, record);
  };

  const authorizedClaim = async (body: unknown): Promise<ClaimRecord | undefined> => {
    if (!isRecord(body) || typeof body.key !== 'string' || !HEX64.test(body.key)) return undefined;
    const claim = await readClaim();
    return claim !== undefined && sameHash(claim.keyHash, keyHash(body.key)) ? claim : undefined;
  };
  const authorized = async (body: unknown): Promise<boolean> => (await authorizedClaim(body)) !== undefined;

  const machineValues = async (): Promise<Values> => {
    try {
      return await readMachineValues(options.instanceDir);
    } catch (error) {
      options.log(`reading own machine settings: ${error instanceof MachineFileUnreadable ? 'settings.json cannot be read' : error instanceof Error ? error.message : String(error)}`);
      return {};
    }
  };

  const readLocal = async (): Promise<ReadAnswer> => {
    let rows: Values;
    try {
      rows = projectRows(await readPreferences(options.instanceDir));
    } catch (error) {
      if (error instanceof PrefsMissing) rows = projectRows(emptyDoc());
      else {
        if (!(error instanceof PrefsMalformed || error instanceof PrefsUnsupported)) options.log(`reading own settings: ${error instanceof Error ? error.message : String(error)}`);
        return NOT_READY;
      }
    }
    return { ok: true, rows: { ...rows, ...(await machineValues()) } };
  };

  const parseItems = (items: unknown): PeerItem[] | undefined => {
    if (!Array.isArray(items) || items.length === 0 || items.length > PEER_MAX_ITEMS) return undefined;
    const seen = new Set<string>();
    const parsed: PeerItem[] = [];
    for (const item of items) {
      if (!isRecord(item) || typeof item.rowId !== 'string' || !SLOT_BY_ID.has(item.rowId) || seen.has(item.rowId)) return undefined;
      if (!isRecord(item.value) || typeof item.expectHash !== 'string' || !HEX64.test(item.expectHash)) return undefined;
      seen.add(item.rowId);
      parsed.push({ rowId: item.rowId, value: item.value as UnitValue, expectHash: item.expectHash });
    }
    return parsed;
  };

  const writeMachine = async (writes: readonly RowWrite[], access: HostAccess | undefined, results: Map<string, { result: PeerWriteResult; text?: string }>): Promise<void> => {
    if (writes.length === 0) return;
    const inventory = options.inventory;
    if (!inventory || !access) {
      for (const { unit } of writes) results.set(unit, { result: 'invalid', text: 'Settings Sync cannot reach OpenChamber on that machine to change its machine settings.' });
      return;
    }
    try {
      const outcome = await writeMachineRows(options.instanceDir, writes, (changes) => inventory.putSettings(access, changes));
      for (const unit of outcome.written) results.set(unit, { result: 'applied' });
      for (const unit of outcome.stale) results.set(unit, { result: 'stale' });
      for (const { unit, reason } of outcome.rejected) results.set(unit, { result: 'invalid', text: reason });
    } catch (error) {
      const text = error instanceof MachineFileUnreadable ? 'The settings file on that machine cannot be read by Settings Sync.' : 'Settings Sync on that machine could not change the setting.';
      if (!(error instanceof MachineFileUnreadable)) options.log(`writing own machine settings: ${error instanceof Error ? error.message : String(error)}`);
      for (const { unit } of writes) results.set(unit, { result: 'invalid', text });
    }
  };

  const writeLocal = async (items: readonly PeerItem[], access?: HostAccess): Promise<WriteAnswer> => {
    const results = new Map<string, { result: PeerWriteResult; text?: string }>();
    const writes: RowWrite[] = [];
    const machineWrites: RowWrite[] = [];
    for (const item of items) {
      if (Object.keys(item.value).length === 0 || !validateUnit(item.rowId, item.value).ok) results.set(item.rowId, { result: 'invalid' });
      else (isMachineUnit(item.rowId) ? machineWrites : writes).push({ unit: item.rowId, expectHash: item.expectHash, value: item.value });
    }
    await writeMachine(machineWrites, access, results);
    if (writes.length > 0) {
      let refusal: Refusal | undefined;
      try {
        const outcome = await write(options.instanceDir, writes);
        for (const unit of outcome.written) results.set(unit, { result: 'applied' });
        for (const unit of outcome.stale) results.set(unit, { result: 'stale' });
        for (const { unit } of outcome.rejected) results.set(unit, { result: 'invalid' });
      } catch (error) {
        if (error instanceof PrefsMissing) refusal = { ok: false, code: 'notReady', text: 'OpenChamber on that machine has not saved its settings file yet. Change any setting there once, then try again.' };
        else if (error instanceof PrefsMalformed || error instanceof PrefsUnsupported) refusal = NOT_READY;
        else if (error instanceof LockError) refusal = { ok: false, code: 'busy', text: 'The settings file on that machine is busy. Try again.' };
        else {
          options.log(`writing own settings: ${error instanceof Error ? error.message : String(error)}`);
          refusal = { ok: false, code: 'failed', text: 'Settings Sync on that machine could not save the settings.' };
        }
      }
      if (refusal && machineWrites.length === 0) return refusal;
      if (refusal) for (const { unit } of writes) results.set(unit, { result: 'invalid', text: refusal.text });
    }
    return { ok: true, results: items.map((item) => ({ rowId: item.rowId, ...(results.get(item.rowId) ?? { result: 'invalid' as const }) })) };
  };

  const managedBy = async (): Promise<{ name: string; id: string } | undefined> => {
    const claim = await readClaim();
    return claim === undefined ? undefined : { name: claim.controlName, id: claim.controlId };
  };

  return {
    readLocal,
    writeLocal,
    managedBy,
    async hello(): Promise<Hello> {
      const owner = await managedBy();
      const manages = await (options.managesOthers?.() ?? Promise.resolve(false)).catch(() => false);
      return { version: options.version, instance: options.instanceId(), ...(owner ? { managedBy: owner } : {}), ...(manages ? { manages: true as const } : {}) };
    },
    async claim(body: unknown): Promise<{ ok: true } | Refusal> {
      if (!isRecord(body) || typeof body.controlId !== 'string' || !HEX16.test(body.controlId) || typeof body.key !== 'string' || !HEX64.test(body.key)) return INVALID;
      if (body.currentKey !== undefined && (typeof body.currentKey !== 'string' || !HEX64.test(body.currentKey))) return INVALID;
      const name = machineText(body.controlName, false);
      if (name === undefined) return INVALID;
      const claim = await readClaim();
      const allowed = claim === undefined
        || (typeof body.currentKey === 'string' && sameHash(claim.keyHash, keyHash(body.currentKey)))
        || (claim.controlId === body.controlId && sameHash(claim.keyHash, keyHash(body.key)));
      if (!allowed) return { ok: false, code: 'managedElsewhere', text: `That machine is managed from ${claim.controlName}.`, managedBy: { name: claim.controlName, id: claim.controlId } };
      await saveClaim({ controlId: body.controlId, controlName: name, keyHash: keyHash(body.key) });
      return { ok: true };
    },
    async read(body: unknown): Promise<ReadAnswer> {
      if (!(await authorized(body))) return { ok: false, code: 'notManaged', text: NOT_MANAGED };
      return readLocal();
    },
    async write(body: unknown): Promise<WriteAnswer> {
      const claim = await authorizedClaim(body);
      if (!claim) return { ok: false, code: 'notManaged', text: NOT_MANAGED };
      const items = isRecord(body) ? parseItems(body.items) : undefined;
      if (items === undefined || !isRecord(body)) return INVALID;
      const answer = await writeLocal(items, accessOf(body));
      const applied = answer.ok ? answer.results.filter((entry) => entry.result === 'applied').map((entry) => entry.rowId) : [];
      if (applied.length > 0) await noteReceived(applied, claim.controlName);
      return answer;
    },
    async tab(body: unknown): Promise<unknown> {
      if (!(await authorized(body)) || !isRecord(body)) return { ok: false, code: 'notManaged', text: NOT_MANAGED };
      const inventory = options.inventory;
      if (!inventory || typeof body.tab !== 'string' || !(PEER_TABS as readonly string[]).includes(body.tab)) return INVALID;
      if (body.tab === 'harness') return inventory.harness();
      const access = accessOf(body);
      if (!access) return INVALID;
      return body.tab === 'extensions' ? inventory.extensions(access) : inventory.accounts(access);
    },
    async file(body: unknown): Promise<FileAnswer | Refusal> {
      if (!(await authorized(body)) || !isRecord(body)) return { ok: false, code: 'notManaged', text: NOT_MANAGED };
      if (!options.inventory || typeof body.file !== 'string' || !(TOOLS as readonly string[]).includes(body.file)) return INVALID;
      return options.inventory.file(body.file as (typeof TOOLS)[number]);
    },
    async pack(body: unknown): Promise<PackAnswer | Refusal> {
      if (!(await authorized(body)) || !isRecord(body)) return { ok: false, code: 'notManaged', text: NOT_MANAGED };
      const access = accessOf(body);
      if (!options.inventory || !access || typeof body.id !== 'string' || !/^[\w.@-]{1,120}$/.test(body.id)) return INVALID;
      return options.inventory.pack(access, body.id);
    },
    received: readReceived,
    async release(body: unknown): Promise<{ ok: true } | Refusal> {
      if (!(await authorized(body))) return { ok: false, code: 'notManaged', text: NOT_MANAGED };
      await saveClaim(undefined);
      return { ok: true };
    },
    async reset(): Promise<void> {
      await saveClaim(undefined);
    },
  };
};

export type Peer = ReturnType<typeof createPeer>;
