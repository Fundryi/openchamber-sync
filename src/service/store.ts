import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { CategoryId } from '../shared/types.ts';
import { CATEGORY_IDS, defaultCategories, ROW_BY_ID } from './differences.ts';
import type { ChangedOn, FirstSeen, Follow } from './differences.ts';
import { machineText } from './names.ts';

export type MachineSource = 'app' | 'link';
export interface MachineRecord { id: string; name: string; url: string; serverId?: string; addedAt: number; source: MachineSource; appKey?: string; pendingRevoke?: boolean; pendingClaim?: boolean }
export type HistoryKind = 'applied' | 'didNotStick' | 'parent' | 'follow' | 'keepDifferent' | 'machineAdded' | 'machineRemoved' | 'machineRenamed';
export interface HistoryEntry { at: number; text: string; kind?: HistoryKind; rowId?: string; from?: string; to?: string; category?: CategoryId; on?: boolean }
export interface ControlData {
  version: 1;
  machines: MachineRecord[];
  parentId?: string;
  follow: Record<string, Follow>;
  firstSeen: Record<string, FirstSeen>;
  didNotStick: Record<string, { at: number; hash: string }>;
  lastSeenAt: number;
  history: HistoryEntry[];
  localOffered: boolean;
  controlId?: string;
  separateWindows: boolean;
  hiddenKeys: string[];
}
export interface Store {
  get(): ControlData;
  update(change: (data: ControlData) => void): Promise<ControlData>;
  resetNotice?: string;
}

export const FILE_NAME = 'control.json';
export const HISTORY_KEPT = 200;
export const MACHINE_ID = /^[0-9a-f]{16}$/;
const HASH = /^[0-9a-f]{64}$/;
const APP_KEY = /^[A-Za-z0-9._:-]{1,128}$/;
const CHANGED_ON: ReadonlySet<string> = new Set(['parent', 'machine', 'unknown']);
const HISTORY_KINDS: ReadonlySet<string> = new Set(['applied', 'didNotStick', 'parent', 'follow', 'keepDifferent', 'machineAdded', 'machineRemoved', 'machineRenamed']);

export const emptyData = (): ControlData => ({ version: 1, machines: [], follow: {}, firstSeen: {}, didNotStick: {}, lastSeenAt: 0, history: [], localOffered: false, separateWindows: false, hiddenKeys: [] });

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const entries = (value: unknown): [string, unknown][] => (isRecord(value) ? Object.entries(value) : []);

const pairOf = (key: string, ids: ReadonlySet<string>): boolean => {
  const split = key.indexOf('|');
  return split > 0 && ids.has(key.slice(0, split)) && ROW_BY_ID.has(key.slice(split + 1));
};

export const sanitize = (raw: unknown): ControlData => {
  if (!isRecord(raw) || raw.version !== 1) throw new Error('unsupported control file');
  const data = emptyData();
  for (const item of Array.isArray(raw.machines) ? raw.machines : []) {
    if (!isRecord(item) || typeof item.id !== 'string' || !MACHINE_ID.test(item.id) || data.machines.some((machine) => machine.id === item.id)) continue;
    const name = machineText(item.name, false);
    if (name === undefined || typeof item.url !== 'string' || !isTime(item.addedAt)) continue;
    const app = item.source === 'app';
    if (!(app && item.url === '')) {
      let url: URL;
      try {
        url = new URL(item.url);
      } catch {
        continue;
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
    }
    if (app && (typeof item.appKey !== 'string' || !APP_KEY.test(item.appKey) || data.machines.some((machine) => machine.appKey === item.appKey))) continue;
    data.machines.push({
      id: item.id,
      name,
      url: item.url,
      ...(typeof item.serverId === 'string' && item.serverId ? { serverId: item.serverId } : {}),
      ...(item.pendingRevoke === true ? { pendingRevoke: true } : {}),
      ...(item.pendingClaim === true ? { pendingClaim: true } : {}),
      addedAt: item.addedAt,
      source: app ? 'app' : 'link',
      ...(app ? { appKey: item.appKey as string } : {}),
    });
  }
  const ids = new Set(data.machines.map((machine) => machine.id));
  if (typeof raw.parentId === 'string' && ids.has(raw.parentId)) data.parentId = raw.parentId;
  for (const id of ids) {
    const saved = isRecord(raw.follow) ? raw.follow[id] : undefined;
    const categories = defaultCategories();
    for (const category of CATEGORY_IDS) {
      const on = isRecord(saved) && isRecord(saved.categories) ? saved.categories[category] : undefined;
      if (typeof on === 'boolean') categories[category as CategoryId] = on;
    }
    const kept = isRecord(saved) && Array.isArray(saved.keepDifferent) ? saved.keepDifferent : [];
    data.follow[id] = { categories, keepDifferent: [...new Set(kept.filter((row): row is string => typeof row === 'string' && ROW_BY_ID.has(row)))] };
  }
  for (const [key, value] of entries(raw.firstSeen)) {
    if (!pairOf(key, ids) || !isRecord(value) || !isTime(value.since) || typeof value.changedOn !== 'string' || !CHANGED_ON.has(value.changedOn)) continue;
    if (typeof value.parentHash !== 'string' || !HASH.test(value.parentHash) || typeof value.machineHash !== 'string' || !HASH.test(value.machineHash)) continue;
    data.firstSeen[key] = { since: value.since, changedOn: value.changedOn as ChangedOn, parentHash: value.parentHash, machineHash: value.machineHash };
  }
  for (const [key, value] of entries(raw.didNotStick)) {
    if (pairOf(key, ids) && isRecord(value) && isTime(value.at) && typeof value.hash === 'string' && HASH.test(value.hash)) data.didNotStick[key] = { at: value.at, hash: value.hash };
  }
  if (isTime(raw.lastSeenAt)) data.lastSeenAt = raw.lastSeenAt;
  data.localOffered = raw.localOffered === true;
  data.separateWindows = raw.separateWindows === true;
  data.hiddenKeys = Array.isArray(raw.hiddenKeys) ? [...new Set(raw.hiddenKeys.filter((key): key is string => typeof key === 'string' && APP_KEY.test(key) && key !== 'local'))].slice(0, 200) : [];
  if (typeof raw.controlId === 'string' && MACHINE_ID.test(raw.controlId)) data.controlId = raw.controlId;
  for (const item of Array.isArray(raw.history) ? raw.history.slice(-HISTORY_KEPT) : []) {
    if (!isRecord(item) || !isTime(item.at) || typeof item.text !== 'string') continue;
    const entry: HistoryEntry = { at: item.at, text: item.text.slice(0, 500) };
    if (typeof item.kind === 'string' && HISTORY_KINDS.has(item.kind)) entry.kind = item.kind as HistoryKind;
    if (typeof item.rowId === 'string' && ROW_BY_ID.has(item.rowId)) entry.rowId = item.rowId;
    if (typeof item.from === 'string' && MACHINE_ID.test(item.from)) entry.from = item.from;
    if (typeof item.to === 'string' && MACHINE_ID.test(item.to)) entry.to = item.to;
    if (typeof item.category === 'string' && CATEGORY_IDS.includes(item.category as CategoryId)) entry.category = item.category as CategoryId;
    if (typeof item.on === 'boolean') entry.on = item.on;
    data.history.push(entry);
  }
  return data;
};

const writeAtomic = async (file: string, text: string): Promise<void> => {
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    const handle = await fs.open(tmp, 'wx', 0o600);
    try {
      await handle.writeFile(text, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(tmp, file);
  } catch (error) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw error;
  }
};

export const openStore = async (dir: string, now: () => number = Date.now): Promise<Store> => {
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, FILE_NAME);
  let data = emptyData();
  let resetNotice: string | undefined;
  let text: string | undefined;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  if (text !== undefined) {
    try {
      data = sanitize(JSON.parse(text));
    } catch {
      const kept = `${FILE_NAME}.unreadable-${now()}`;
      await fs.rename(file, path.join(dir, kept));
      resetNotice = 'The saved machine list and choices could not be read, so Settings Sync started empty. Add the machines again.';
    }
  }
  let queue: Promise<unknown> = Promise.resolve();
  const store: Store = {
    get: () => data,
    update(change) {
      const run = queue.then(async () => {
        const next = structuredClone(data);
        change(next);
        next.history = next.history.slice(-HISTORY_KEPT);
        await writeAtomic(file, `${JSON.stringify(next)}\n`);
        data = next;
        return data;
      });
      queue = run.catch(() => {});
      return run;
    },
  };
  if (resetNotice !== undefined) store.resetNotice = resetNotice;
  return store;
};
