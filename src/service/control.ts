import { CATALOG, CATEGORY_LABELS } from '../shared/catalog.ts';
import type { CategoryId, UnitValue } from '../shared/types.ts';
import { applyItems, rowLabel } from './apply.ts';
import type { ApplyItem, ApplyResult, MachineRows, RowWriteResult, WriteItem, Written } from './apply.ts';
import { LOCAL_KEY } from './app-connections.ts';
import type { AppConnection } from './app-connections.ts';
import type { AvailabilityChecker } from './availability.ts';
import { CATEGORY_IDS, cellOf, computeDifferences, computerIdOf, defaultCategories, displayDefs, hashOf, isKept, pairKey, ROW_BY_ID, ROW_DEFS, sameValue, slotUnitOf, targetSlots } from './differences.ts';
import type { Follow, MainWindow, Row, Values } from './differences.ts';
import { machineText } from './names.ts';
import { parsePairingLink, redeemPairing, TransportError } from './pairing.ts';
import type { RelayInfo } from './relay/crypto.ts';
import { createRelays, RELAY_CONNECTING, RELAY_REFUSED, RELAY_UNAVAILABLE } from './relay/relays.ts';
import type { Relays } from './relay/relays.ts';
import type { Tunnel } from './relay/tunnel.ts';
import type { HostAccess, InventoryReader } from './inventory.ts';
import { isMachineUnit } from './machine-file.ts';
import { createTabs } from './tabs.ts';
import type { TabMachine } from './tabs.ts';
import { newClaimKey, PEER_PATHS } from './peer.ts';
import type { Hello, Peer, Received, WriteAnswer } from './peer.ts';
import { BRIDGE_BODY_MAX, callBridge, OTHER_MACHINE, readDeviceLabel, readIdentity, revokeOwnDevice, installPackage } from './reader.ts';
import type { BridgeAnswer, Failure, Target } from './reader.ts';
import { claimNameOf, secretNameOf } from './secure-file.ts';
import { CHANGED_MS, READY_MS, watchSettings } from './signal.ts';
import type { Signal } from './signal.ts';
import type { Secret, Secrets } from './secure-file.ts';
import type { ControlData, HistoryEntry, MachineRecord, MachineSource, Store } from './store.ts';

export const POLL_MS = 30_000;
export const READ_BACK_MS = [3_000, 15_000] as const;
export const NOT_SET_UP = 'Not set up yet. Open Settings Sync from Pages in the left sidebar.';
export const CHOOSE_PARENT = 'Choose a parent machine in Settings Sync.';
export const NEEDS_ATTENTION = 'A machine needs attention. Open Settings Sync.';
export const FROM_REMOTE_INSTANCES = 'Name and connection come from Settings → Remote Instances.';
export const THIS_MACHINE_TEXT = 'This is the machine Settings Sync runs on. It cannot be removed.';
export const SWITCHED_OFF = (name: string): string => `Cannot reach ${name}. It may be switched off.`;
export const RELAY_CONNECTING_TEXT = (name: string): string => `Connecting to ${name} through OpenChamber's relay.`;
const DIRECT_RECHECK_MS = 2 * 60_000;
export const RELAY_RETRY_MS = 4_000;
const SERVER_ID_MS = 5 * 60_000;
const NOTICE_MS = 60 * 60_000;
const LABEL_MS = 10 * 60_000;
const RETRY_MS = 2_000;
const DOWN_MS = 20_000;
export const ANSWER_MS = 10_000;
const INSTALL_WAIT_MS = 45_000;
const BRIDGE_REQUEST_MAX = 78_000;
const SECRETS_REFUSED = 'The saved access could not be read safely, so Settings Sync does not use it. Its folder must be readable by this user only.';

export type Tone = 'info' | 'warning' | 'error';
export type CopyState = 'ready' | 'missing' | 'outdated' | 'managedElsewhere' | 'unknown';
export interface Notice { id: string; tone: Tone; text: string }
export interface MachineView {
  id: string;
  name: string;
  online: boolean;
  error?: string;
  isParent: boolean;
  lastReadAt?: number;
  source: MachineSource;
  thisMachine: boolean;
  copy: CopyState;
  copyVersion?: string;
  managedBy?: string;
  deviceLabel?: string;
  mainWindow: MainWindow;
  plainHttp: boolean;
  reach: 'direct' | 'relay' | 'offline';
}
export interface AppConnectionView { key: string; name: string; added: boolean }
export interface State {
  machines: MachineView[];
  parentId?: string;
  managedBy?: string;
  categories: { id: CategoryId; label: string; defaultOn: boolean }[];
  follow: Record<string, Follow>;
  rows: Row[];
  counts: { differences: number; new: number };
  lastSeenAt: number;
  history: HistoryEntry[];
  notices: Notice[];
  appConnections: AppConnectionView[];
  hiddenConnections: { key: string; name: string }[];
  received: Received[];
  separateWindows: boolean;
}
export type Answer = { ok: true; state: State; text?: string } | { ok: false; code: string; text: string };

export interface ControlDeps {
  store: Store;
  secrets: Secrets;
  availability: AvailabilityChecker;
  peer: Peer;
  version: string;
  controlName: string;
  packageZip: () => Promise<Buffer>;
  gitUrl?: string;
  fetch?: typeof fetch;
  relays?: Relays;
  openTunnel?: (info: RelayInfo) => Tunnel;
  redeem?: typeof redeemPairing;
  readConnections?: () => Promise<AppConnection[]>;
  needsConfiguration?: (message: string | null) => Promise<unknown>;
  newId: () => string;
  newKey?: () => string;
  now: () => number;
  setTimer: (fn: () => void, ms: number) => () => void;
  wait?: (ms: number) => Promise<void>;
  signalMs?: { ready: number; changed: number };
  answerMs?: number;
  timeouts?: { health: number; bridge: number };
  inventory?: InventoryReader;
  log: (message: string) => void;
}

interface ReadState { at: number; seq: number; reachable: boolean; values?: Values; failure?: Failure; copy: CopyState; copyVersion?: string; managedBy?: string; disabled?: boolean }

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

const LOOPBACK = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i;

export const isPlainHttp = (url: string): boolean => {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' && !LOOPBACK.test(parsed.hostname);
  } catch {
    return false;
  }
};

export const peerRequest = (path: string, payload: unknown): { method: 'POST'; path: string; body: string } => ({ method: 'POST', path, body: JSON.stringify(payload) });

export const fitsBridge = (path: string, payload: unknown): boolean => {
  const request = peerRequest(path, payload);
  return request.body.length <= BRIDGE_BODY_MAX && Buffer.byteLength(JSON.stringify(request)) <= BRIDGE_REQUEST_MAX;
};

export const createControl = (deps: ControlDeps) => {
  const relays = deps.relays ?? createRelays({ appVersion: deps.version, fetch: deps.fetch ?? fetch, ...(deps.openTunnel ? { open: deps.openTunnel } : {}), log: deps.log });
  const doFetch = relays.fetch;
  const redeem = deps.redeem ?? redeemPairing;
  const newKey = deps.newKey ?? newClaimKey;
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const reads = new Map<string, ReadState>();
  const blocked: Record<string, string> = {};
  let lastHashes: Record<string, Record<string, string>> = {};
  let readSeq = 0;
  let secretsRefused = false;
  let queue: Promise<unknown> = Promise.resolve();
  let pollCancel: (() => void) | undefined;
  let polling: Promise<void> | undefined;
  let stopping = false;
  let sentMessage: string | null | undefined;
  const timers = new Set<() => void>();
  const readBacks = new Map<string, (() => void)[]>();
  const mismatched = new Set<string>();
  const selfIds = new Set<string>();
  const serverIds = new Map<string, { at: number; serverId?: string }>();
  const timedNotices = new Map<string, { at: number; tone: Tone; text: string }>();
  const labels = new Map<string, { at: number; label?: string }>();
  const runtimes = new Map<string, string>();
  const routes = new Map<string, 'direct' | 'relay'>();
  const directTried = new Map<string, number>();
  const downUntil = new Map<string, number>();
  const answerMs = deps.answerMs ?? ANSWER_MS;
  const readConnections = deps.readConnections ?? (async () => []);
  let connections: AppConnection[] = [];
  const stopSignal = new AbortController();

  const data = (): ControlData => deps.store.get();
  const controlId = (): string => data().controlId ?? '';
  const machine = (id: string): MachineRecord | undefined => data().machines.find((item) => item.id === id);
  const nameOf = (id: string): string | undefined => machine(id)?.name;
  const isLocal = (record: MachineRecord | undefined): boolean => record?.source === 'app' && record.appKey === LOCAL_KEY;

  const exclusive = <T>(work: () => Promise<T>): Promise<T> => {
    const run = queue.then(work);
    queue = run.catch(() => {});
    return run;
  };

  const secretOf = async (name: ReturnType<typeof secretNameOf>, label: string): Promise<Secret | undefined | Failure> => {
    try {
      const secret = await deps.secrets.get(name);
      secretsRefused = false;
      return secret;
    } catch (error) {
      secretsRefused = true;
      deps.log(`reading saved access for ${label}: ${messageOf(error)}`);
      return { ok: false, code: 'failed', error: SECRETS_REFUSED };
    }
  };

  const isDown = (url: string): boolean => (downUntil.get(url) ?? 0) > deps.now();
  const noteDown = (url: string, failure: Failure): void => {
    if (relays.isRelayUrl(url)) {
      if (failure.cause === RELAY_UNAVAILABLE || failure.cause === RELAY_REFUSED) downUntil.set(url, deps.now() + DOWN_MS);
      return;
    }
    if (failure.cause === 'TimeoutError' || failure.cause === 'recent') downUntil.set(url, deps.now() + DOWN_MS);
  };

  const identityOf = async (id: string, name: string, url: string, retry = true): Promise<Awaited<ReturnType<typeof readIdentity>>> => {
    if (isDown(url)) return { ok: false, code: 'unreachable', error: `Cannot reach ${name}.`, cause: 'recent' };
    let identity = await readIdentity(doFetch, { name, url }, stopSignal.signal, deps.timeouts?.health);
    if (!identity.ok && identity.cause === 'TimeoutError' && relays.isRelayUrl(url) && !stopping) {
      deps.log(`health of ${id} timed out through the relay; trying once more on a fresh connection`);
      identity = await readIdentity(doFetch, { name, url }, stopSignal.signal, RELAY_RETRY_MS);
    } else if (!identity.ok && identity.code === 'unreachable' && !stopping && retry && identity.cause !== RELAY_CONNECTING) {
      const timedOut = identity.cause === 'TimeoutError';
      deps.log(`health of ${id} failed: ${identity.cause ?? 'unknown'}${timedOut ? '' : '; trying once more in 2 s'}`);
      if (!timedOut) {
        await wait(RETRY_MS);
        identity = await readIdentity(doFetch, { name, url }, stopSignal.signal, deps.timeouts?.health);
      }
    }
    if (identity.ok) downUntil.delete(url);
    else if (identity.code === 'unreachable') noteDown(url, identity);
    return identity;
  };

  interface Reach { direct: string; relay?: RelayInfo; bearer: string; expected?: string }

  const reachOf = async (record: MachineRecord): Promise<Reach | Failure> => {
    if (record.source === 'app') {
      const connection = connections.find((entry) => entry.key === record.appKey);
      if (!connection) return { ok: false, code: 'failed', error: `${record.name} is not in Settings → Remote Instances any more.` };
      const expected = connection.relay?.serverId ?? connection.serverId ?? record.serverId;
      return { direct: connection.url, bearer: connection.token, ...(connection.relay ? { relay: connection.relay } : {}), ...(expected === undefined ? {} : { expected }) };
    }
    return linkReach(record);
  };

  const linkReach = async (record: MachineRecord): Promise<Reach | Failure> => {
    const secret = await secretOf(secretNameOf(record.id), record.id);
    if (secret && 'ok' in secret) return secret;
    if (!secret) return { ok: false, code: 'unauthorized', error: `The saved access for ${record.name} is missing. Remove it and add it again with a new device link.` };
    const expected = secret.relay?.serverId ?? record.serverId;
    return { direct: secret.url, bearer: secret.bearer, ...(secret.relay ? { relay: secret.relay } : {}), ...(expected === undefined ? {} : { expected }) };
  };

  const verify = async (record: MachineRecord, url: string, expected: string | undefined, retry: boolean): Promise<{ ok: true } | Failure> => {
    const id = record.id;
    if (expected === undefined && record.source !== 'app') return { ok: true };
    const identity = await identityOf(id, record.name, url, retry);
    if (!identity.ok) return identity;
    runtimes.set(id, identity.runtime ?? 'web');
    if (expected === undefined) {
      if (identity.serverId !== undefined && machine(id)) {
        const learned = identity.serverId;
        await deps.store.update((draft) => {
          const entry = draft.machines.find((item) => item.id === id);
          if (entry && entry.serverId === undefined) entry.serverId = learned;
        });
      }
      return { ok: true };
    }
    if (identity.serverId !== expected || (record.serverId !== undefined && identity.serverId !== record.serverId)) return { ok: false, code: 'otherMachine', error: OTHER_MACHINE };
    return { ok: true };
  };

  const routeTo = async (record: MachineRecord, reach: Reach): Promise<Target | Failure> => {
    const id = record.id;
    const chosen = (url: string, via: 'direct' | 'relay'): Target => {
      if (routes.get(id) !== via) deps.log(`${id} is reached ${via === 'relay' ? 'through the relay' : 'directly'}`);
      routes.set(id, via);
      return { id, name: record.name, url, bearer: reach.bearer };
    };
    if (!reach.relay) {
      if (!reach.direct) return { ok: false, code: 'unreachable', error: `Cannot reach ${record.name}.` };
      if (mismatched.has(id)) return { ok: false, code: 'otherMachine', error: OTHER_MACHINE };
      const checked = await verify(record, reach.direct, reach.expected, true);
      if (!checked.ok) {
        if (checked.code === 'otherMachine') mismatched.add(id);
        return checked;
      }
      return chosen(reach.direct, 'direct');
    }
    if (reach.direct && (routes.get(id) !== 'relay' || deps.now() - (directTried.get(id) ?? 0) >= DIRECT_RECHECK_MS)) {
      directTried.set(id, deps.now());
      const checked = await verify(record, reach.direct, reach.expected, false);
      if (checked.ok) return chosen(reach.direct, 'direct');
    }
    const relayUrl = relays.urlFor(reach.relay);
    const checked = await verify(record, relayUrl, reach.expected, false);
    if (!checked.ok) return checked.code === 'unreachable' && checked.cause !== RELAY_CONNECTING ? { ...checked, error: SWITCHED_OFF(record.name) } : checked;
    return chosen(relayUrl, 'relay');
  };

  const targetOf = async (id: string): Promise<Target | Failure> => {
    const record = machine(id);
    if (!record) return { ok: false, code: 'failed', error: 'That machine is not in the list any more.' };
    const reach = await reachOf(record);
    if ('ok' in reach) return reach;
    return routeTo(record, reach);
  };

  const mainWindowOf = (id: string): MainWindow => {
    const record = machine(id);
    if (isLocal(record)) return connections.some((entry) => entry.key === LOCAL_KEY) ? 'desktop' : 'web';
    return runtimes.get(id) === 'desktop' ? 'desktop' : 'web';
  };

  const urlOf = (record: MachineRecord): string => (record.source === 'app' ? connections.find((entry) => entry.key === record.appKey)?.url ?? record.url : record.url);

  const mainWindows = (): Record<string, MainWindow> => Object.fromEntries(data().machines.map((item) => [item.id, mainWindowOf(item.id)]));

  const claimKeyOf = async (id: string): Promise<string | undefined> => {
    const secret = await secretOf(claimNameOf(id), id);
    return secret && !('ok' in secret) ? secret.bearer : undefined;
  };

  const bridgeOnce = (target: Target, path: string, payload: unknown, timeoutMs = deps.timeouts?.bridge): Promise<BridgeAnswer> => callBridge(doFetch, target, peerRequest(path, payload), stopSignal.signal, timeoutMs);

  const bridgeTo = async (target: Target, path: string, payload: unknown, mode: 'read' | 'write' = 'read'): Promise<BridgeAnswer> => {
    if (isDown(target.url)) return { ok: false, code: 'unreachable', error: `Cannot reach ${target.name}.`, cause: 'recent' };
    const first = await bridgeOnce(target, path, payload);
    if (first.ok || first.code !== 'unreachable' || stopping) return first;
    const failure = first as Failure;
    noteDown(target.url, failure);
    if (mode === 'read' && failure.cause === 'TimeoutError' && relays.isRelayUrl(target.url)) {
      deps.log(`bridge ${path} to ${target.id || 'new machine'} timed out through the relay; trying once more on a fresh connection`);
      return bridgeOnce(target, path, payload, RELAY_RETRY_MS);
    }
    const again = failure.cause !== 'TimeoutError' && failure.cause !== RELAY_CONNECTING && failure.cause !== RELAY_UNAVAILABLE && failure.cause !== RELAY_REFUSED && (mode === 'read' || failure.notSent === true);
    deps.log(`bridge ${path} to ${target.id || 'new machine'} failed: ${failure.cause ?? 'unknown'}${again ? '; trying once more in 2 s' : ''}`);
    if (!again) return first;
    await wait(RETRY_MS);
    return bridgeOnce(target, path, payload);
  };

  const isThisMachine = (record: MachineRecord): boolean => {
    if (record.source === 'app') return record.appKey === LOCAL_KEY;
    if (selfIds.has(record.id)) return true;
    const local = data().machines.find((item) => isLocal(item));
    return record.serverId !== undefined && local?.serverId === record.serverId;
  };

  const valuesOf = (): Record<string, Values | undefined> => Object.fromEntries(data().machines.map((item) => [item.id, reads.get(item.id)?.values]));

  const notices = (): Notice[] => {
    const list: Notice[] = [];
    const current = data();
    if (deps.store.resetNotice) list.push({ id: 'store-reset', tone: 'warning', text: deps.store.resetNotice });
    if (secretsRefused) list.push({ id: 'secrets', tone: 'error', text: SECRETS_REFUSED });
    for (const item of current.machines) {
      const failure = reads.get(item.id)?.failure;
      if (failure?.code === 'unauthorized' || failure?.code === 'otherMachine') list.push({ id: `machine-${item.id}`, tone: 'error', text: failure.error });
    }
    if (current.parentId !== undefined) {
      const parent = reads.get(current.parentId);
      if (parent && parent.values === undefined) list.push({ id: 'parent-offline', tone: 'warning', text: `The parent, ${nameOf(current.parentId)}, cannot be read right now. Differences show when it is back.` });
    } else if (current.machines.length > 1) {
      list.push({ id: 'no-parent', tone: 'info', text: 'Choose the parent.' });
    }
    for (const [id, notice] of timedNotices) {
      if (deps.now() - notice.at > NOTICE_MS) timedNotices.delete(id);
      else list.push({ id, tone: notice.tone, text: notice.text });
    }
    if (current.machines.length === 1) list.push({ id: 'one-machine', tone: 'info', text: 'Add another machine to compare.' });
    return list;
  };

  const configurationMessage = (): string | null => {
    const current = data();
    if (current.machines.length === 0) return NOT_SET_UP;
    if (current.parentId === undefined) return CHOOSE_PARENT;
    const attention = secretsRefused || current.machines.some((item) => ['unauthorized', 'otherMachine'].includes(reads.get(item.id)?.failure?.code ?? ''));
    return attention ? NEEDS_ATTENTION : null;
  };

  const syncCard = async (): Promise<void> => {
    if (!deps.needsConfiguration) return;
    const message = configurationMessage();
    if (message === sentMessage) return;
    sentMessage = message;
    try {
      await deps.needsConfiguration(message);
    } catch (error) {
      sentMessage = undefined;
      deps.log(`setting the extension card message: ${messageOf(error)}`);
    }
  };

  const compute = () => {
    const current = data();
    return computeDifferences({
      machineIds: current.machines.map((item) => item.id),
      values: valuesOf(),
      ...(current.parentId === undefined ? {} : { parentId: current.parentId }),
      follow: current.follow,
      blocked,
      didNotStick: current.didNotStick,
      firstSeen: current.firstSeen,
      lastHashes,
      lastSeenAt: current.lastSeenAt,
      now: deps.now(),
      separate: current.separateWindows,
      mainWindow: mainWindows(),
    });
  };

  const persistFirstSeen = async (firstSeen: ControlData['firstSeen']): Promise<void> => {
    const current = data();
    const stale = Object.keys(current.didNotStick).filter((key) => !Object.hasOwn(firstSeen, key) && !Object.hasOwn(firstSeen, `${key.slice(0, key.indexOf('|'))}|${computerIdOf(key.slice(key.indexOf('|') + 1))}`));
    if (JSON.stringify(firstSeen) === JSON.stringify(current.firstSeen) && stale.length === 0) return;
    await deps.store.update((draft) => {
      draft.firstSeen = firstSeen;
      for (const key of stale) delete draft.didNotStick[key];
    });
  };

  const shownMarks = (kept: readonly string[], separate: boolean): string[] => [...new Set(kept.flatMap((rowId) => {
    const row = ROW_BY_ID.get(rowId);
    if (!row) return [];
    if (!separate && (row.view === 'desktop' || row.view === 'web')) return [computerIdOf(rowId)];
    if (separate && row.slots) return [row.slots.desktop, row.slots.web];
    return [rowId];
  }))];

  const nextMarks = (kept: readonly string[], rowId: string, on: boolean): string[] => {
    const row = ROW_BY_ID.get(rowId)!;
    if (on) return [...new Set([...kept, rowId])];
    if (row.slots) return kept.filter((mark) => mark !== rowId && mark !== row.slots!.desktop && mark !== row.slots!.web);
    const computer = computerIdOf(rowId);
    if ((row.view === 'desktop' || row.view === 'web') && kept.includes(computer)) {
      const other = `${rowId.split('@')[0]}@${row.view === 'desktop' ? 'web' : 'desktop'}`;
      return [...new Set([...kept.filter((mark) => mark !== rowId && mark !== computer), other])];
    }
    return kept.filter((mark) => mark !== rowId);
  };

  const state = async (): Promise<State> => {
    const result = compute();
    await persistFirstSeen(result.firstSeen).catch((error: unknown) => deps.log(`saving first-seen times: ${messageOf(error)}`));
    const current = data();
    const owner = await deps.peer.managedBy().catch(() => undefined);
    return {
      machines: current.machines.map((item): MachineView => {
        const read = reads.get(item.id);
        const online = read?.reachable === true;
        const viaRelay = routes.get(item.id) === 'relay';
        const connecting = !online && read?.failure?.cause === RELAY_CONNECTING;
        const error = connecting ? RELAY_CONNECTING_TEXT(item.name) : read?.failure?.error;
        return {
          id: item.id,
          name: item.name,
          online,
          reach: connecting || (online && viaRelay) ? 'relay' : online ? 'direct' : 'offline',
          ...(error ? { error } : {}),
          isParent: item.id === current.parentId,
          ...(read?.values !== undefined ? { lastReadAt: read.at } : {}),
          source: item.source,
          thisMachine: isThisMachine(item),
          copy: read?.copy ?? 'unknown',
          ...(read?.copyVersion === undefined ? {} : { copyVersion: read.copyVersion }),
          ...(read?.managedBy === undefined ? {} : { managedBy: read.managedBy }),
          ...(labels.get(item.id)?.label === undefined || isLocal(item) ? {} : { deviceLabel: labels.get(item.id)!.label! }),
          mainWindow: mainWindowOf(item.id),
          plainHttp: !isLocal(item) && !viaRelay && isPlainHttp(urlOf(item)),
        };
      }),
      ...(current.parentId === undefined ? {} : { parentId: current.parentId }),
      ...(owner && owner.id !== controlId() ? { managedBy: owner.name } : {}),
      categories: CATEGORY_IDS.map((id) => ({ id, label: CATEGORY_LABELS[id], defaultOn: Object.values(CATALOG).find((entry) => entry.category === id)!.defaultOn })),
      follow: Object.fromEntries(Object.entries(current.follow).map(([id, entry]) => [id, { categories: entry.categories, keepDifferent: shownMarks(entry.keepDifferent, current.separateWindows) }])),
      rows: result.rows,
      counts: result.counts,
      lastSeenAt: current.lastSeenAt,
      history: [...current.history],
      notices: notices(),
      appConnections: connections.map((entry) => ({ key: entry.key, name: entry.name, added: current.machines.some((item) => item.appKey === entry.key) || twinOf(entry) !== undefined })),
      hiddenConnections: connections.filter((entry) => current.hiddenKeys.includes(entry.key) && !current.machines.some((item) => item.appKey === entry.key) && twinOf(entry) === undefined).map((entry) => ({ key: entry.key, name: entry.name })),
      received: [...(await deps.peer.received().catch(() => []))].reverse(),
      separateWindows: current.separateWindows,
    };
  };

  const check = async (rowId: string, value: UnitValue, machineId: string) => {
    const target = await targetOf(machineId);
    if ('ok' in target) return { supported: true, unknown: target.error };
    return deps.availability.check(rowId, value, target);
  };

  const updateBlocked = async (): Promise<void> => {
    const current = data();
    const parentId = current.parentId;
    const parentValues = parentId === undefined ? undefined : reads.get(parentId)?.values;
    for (const key of Object.keys(blocked)) delete blocked[key];
    if (parentValues === undefined || parentId === undefined) return;
    const checks: Promise<void>[] = [];
    const defs = displayDefs(current.separateWindows).filter((row) => row.entries.some((entry) => entry.requires !== undefined));
    for (const item of current.machines) {
      if (item.id === parentId) continue;
      const values = reads.get(item.id)?.values;
      if (values === undefined) continue;
      const needed = defs.flatMap((row) => {
        const parentValue = cellOf(row, parentValues, mainWindowOf(parentId)).value;
        if (parentValue === null) return [];
        const differs = targetSlots(row, cellOf(row, values, mainWindowOf(item.id))).some((slot) => !sameValue(row, parentValue, slot.value));
        return differs ? [{ row, parentValue }] : [];
      });
      if (needed.length === 0) continue;
      checks.push((async () => {
        for (const { row, parentValue } of needed) {
          const verdict = await check(slotUnitOf(row), parentValue, item.id);
          if (verdict.blocked !== undefined) blocked[pairKey(item.id, row.id)] = verdict.blocked;
        }
      })());
    }
    await Promise.all(checks);
  };

  const hello = async (target: Target): Promise<{ kind: 'hello'; hello: Hello } | { kind: 'outdated' } | { kind: 'problem'; answer: Exclude<BridgeAnswer, { ok: true }> }> => {
    const answer = await bridgeTo(target, PEER_PATHS.hello, {});
    if (!answer.ok) return { kind: 'problem', answer };
    const body = answer.body;
    if (answer.status !== 200 || !isRecord(body) || typeof body.version !== 'string' || typeof body.instance !== 'string') return { kind: 'outdated' };
    if (body.instance === controlId()) selfIds.add(target.id);
    const owner = isRecord(body.managedBy) && typeof body.managedBy.name === 'string' && typeof body.managedBy.id === 'string' ? { name: body.managedBy.name, id: body.managedBy.id } : undefined;
    return { kind: 'hello', hello: { version: body.version, instance: body.instance, ...(owner ? { managedBy: owner } : {}), ...(body.manages === true ? { manages: true as const } : {}) } };
  };

  const peerRead = async (id: string): Promise<{ rows: Values } | Omit<ReadState, 'at' | 'seq'>> => {
    const record = machine(id);
    if (isLocal(record)) {
      const local = await deps.peer.readLocal();
      return local.ok ? { rows: local.rows } : { reachable: true, copy: 'ready', copyVersion: deps.version, failure: { ok: false, code: 'failed', error: `${record!.name}: ${local.text}` } };
    }
    const target = await targetOf(id);
    if ('ok' in target) return { reachable: false, copy: 'unknown', failure: target };
    if (!runtimes.has(id)) {
      const identity = await identityOf(id, target.name, target.url);
      if (identity.ok) runtimes.set(id, identity.runtime ?? 'web');
    }
    const greeted = await hello(target);
    if (greeted.kind === 'problem') {
      const { answer } = greeted;
      if (answer.code === 'unreachable' || answer.code === 'unauthorized' || answer.code === 'failed' || answer.code === 'otherMachine') return { reachable: answer.code !== 'unreachable', copy: 'unknown', failure: answer };
      const copy: CopyState = answer.code === 'unavailable' ? 'unknown' : 'missing';
      return { reachable: true, copy, failure: { ok: false, code: 'failed', error: answer.error }, ...(answer.code === 'disabled' ? { disabled: true } : {}) };
    }
    if (greeted.kind === 'outdated') return { reachable: true, copy: 'outdated' };
    const { version, managedBy } = greeted.hello;
    if (version !== deps.version) return { reachable: true, copy: 'outdated', copyVersion: version };
    if (managedBy?.id !== controlId()) return { reachable: true, copy: 'managedElsewhere', copyVersion: version, ...(managedBy ? { managedBy: managedBy.name } : {}) };
    const key = await claimKeyOf(id);
    if (key === undefined) return { reachable: true, copy: 'managedElsewhere', copyVersion: version };
    const answer = await bridgeTo(target, PEER_PATHS.read, { key });
    if (!answer.ok) return { reachable: answer.code !== 'unreachable', copy: 'unknown', copyVersion: version, failure: { ok: false, code: answer.code === 'unreachable' ? 'unreachable' : 'failed', error: answer.error } };
    const body: unknown = answer.body;
    if (isRecord(body) && body.ok === true && isRecord(body.rows)) {
      const rows = body.rows as Values;
      return { rows: Object.fromEntries(ROW_DEFS.map((row) => [row.id, rows[row.id] ?? null])) };
    }
    if (isRecord(body) && body.code === 'notManaged') return { reachable: true, copy: 'managedElsewhere', copyVersion: version };
    return { reachable: true, copy: 'ready', copyVersion: version, failure: { ok: false, code: 'failed', error: isRecord(body) && typeof body.text === 'string' ? `${target.name}: ${body.text}` : `Settings Sync on ${target.name} did not answer.` } };
  };

  const refreshLabel = async (id: string): Promise<void> => {
    const known = labels.get(id);
    if (isLocal(machine(id)) || (known && deps.now() - known.at < LABEL_MS)) return;
    const target = await targetOf(id);
    if ('ok' in target) return;
    const answer = await readDeviceLabel(doFetch, target, stopSignal.signal);
    if (answer.ok && machine(id)) labels.set(id, { at: deps.now(), ...(answer.label === undefined ? {} : { label: answer.label }) });
  };

  const readOne = async (id: string): Promise<void> => {
    const seq = ++readSeq;
    await refreshLabel(id).catch((error: unknown) => deps.log(`reading the device label: ${messageOf(error)}`));
    const result = await peerRead(id);
    const previous = reads.get(id);
    if (stopping || (previous && previous.seq > seq) || !machine(id)) return;
    if ('rows' in result) {
      reads.set(id, { at: deps.now(), seq, reachable: true, values: result.rows, copy: 'ready', copyVersion: deps.version });
      return;
    }
    const keep = result.copy === 'unknown' && previous !== undefined && previous.copy !== 'unknown' ? { copy: previous.copy, ...(previous.copyVersion === undefined ? {} : { copyVersion: previous.copyVersion }), ...(previous.managedBy === undefined ? {} : { managedBy: previous.managedBy }) } : {};
    reads.set(id, { at: deps.now(), seq, ...result, ...keep });
  };

  const rowsOf = async (id: string): Promise<MachineRows> => {
    const result = await peerRead(id);
    if ('rows' in result) return { ok: true, rows: result.rows };
    const name = nameOf(id) ?? 'That machine';
    const text = result.failure?.error ?? (result.copy === 'missing' ? `Settings Sync is not installed on ${name}.` : result.copy === 'outdated' ? `Settings Sync on ${name} needs an update.` : `${name} is managed from another machine.`);
    return { ok: false, kind: result.reachable ? 'failed' : 'offline', text };
  };

  const afterRead = async (): Promise<void> => {
    await updateBlocked();
    const result = compute();
    lastHashes = { ...lastHashes, ...result.hashes };
    await persistFirstSeen(result.firstSeen);
    await syncCard();
  };

  const revoking = new Set<string>();

  const revokePending = async (id: string): Promise<void> => {
    const record = machine(id);
    if (!record?.pendingRevoke || revoking.has(id) || reads.get(id)?.reachable !== true) return;
    revoking.add(id);
    try {
      const link = await linkTarget(record);
      if (link !== undefined && 'ok' in link && link.code === 'unreachable') return;
      if (link !== undefined) {
        const result = 'ok' in link ? 'notOurs' : await revokeOwnDevice(doFetch, link.target, link.deviceId, stopSignal.signal);
        if (result === 'failed') return;
        if (result === 'notOurs') timedNotices.set(`revoke-${id}`, { at: deps.now(), tone: 'warning', text: `Settings Sync left its old device entry on ${record.name}. Remove "Settings Sync" under Settings → Remote Instances on that machine.` });
      }
      await deps.secrets.delete(secretNameOf(id)).catch((error: unknown) => deps.log(`deleting saved access: ${messageOf(error)}`));
      await deps.store.update((draft) => {
        const entry = draft.machines.find((item) => item.id === id);
        if (entry) delete entry.pendingRevoke;
      });
    } finally {
      revoking.delete(id);
    }
  };

  const readAll = async (ids?: readonly string[]): Promise<void> => {
    const list = ids ?? data().machines.map((item) => item.id);
    await Promise.all(list.map(readOne));
    await afterRead();
    await Promise.all(list.map((id) => revokePending(id).catch((error: unknown) => deps.log(`removing the old device entry: ${messageOf(error)}`))));
    const claims = list.filter((id) => machine(id)?.pendingClaim && reads.get(id)?.reachable === true);
    for (const id of claims) {
      await claimIfFree(id).catch((error: unknown) => deps.log(`claiming ${id}: ${messageOf(error)}`));
      await deps.store.update((draft) => {
        const entry = draft.machines.find((item) => item.id === id);
        if (entry) delete entry.pendingClaim;
      });
    }
    if (claims.length > 0) await Promise.all(claims.map(readOne));
  };

  const history = (draft: ControlData, text: string, fields: Omit<HistoryEntry, 'at' | 'text'>): void => {
    draft.history.push({ at: deps.now(), text, ...fields });
  };

  const answer = async (): Promise<Answer> => ({ ok: true, state: await state() });
  const refusal = (code: string, text: string): Answer => ({ ok: false, code, text });
  const targetCode = (failure: Failure, fallback: string): string => (failure.code === 'otherMachine' ? 'identityMismatch' : failure.code === 'failed' ? fallback : failure.code);
  const unknownMachine = (): Answer => refusal('unknownMachine', 'That machine is not in the list any more.');

  const sameUrl = (a: string, b: string): boolean => {
    const hostPort = (value: string): string => {
      const url = new URL(value);
      return `${url.hostname.toLowerCase()}:${url.port || (url.protocol === 'https:' ? '443' : '80')}`;
    };
    if (!a || !b) return false;
    try {
      return hostPort(a) === hostPort(b);
    } catch {
      return a === b;
    }
  };

  const twinOf = (connection: AppConnection, serverId = connection.serverId): MachineRecord | undefined => data().machines.find((item) => item.appKey !== connection.key
    && ((serverId !== undefined && item.serverId === serverId) || sameUrl(item.url, connection.url)));

  const claim = async (id: string, target: Target): Promise<{ ok: true } | { ok: false; text: string; managedBy?: string; ambiguous: boolean }> => {
    const current = await claimKeyOf(id);
    const key = current ?? newKey();
    if (current === undefined) await deps.secrets.set(claimNameOf(id), { url: target.url, bearer: key });
    const sent = await bridgeTo(target, PEER_PATHS.claim, { controlId: controlId(), controlName: deps.controlName, key, currentKey: key }, 'write');
    if (sent.ok && sent.status === 200 && isRecord(sent.body) && sent.body.ok === true) return { ok: true };
    const owner = sent.ok && isRecord(sent.body) && isRecord(sent.body.managedBy) && typeof sent.body.managedBy.name === 'string' ? sent.body.managedBy.name : undefined;
    const refused = sent.ok && sent.status === 200 && isRecord(sent.body) && sent.body.ok === false && (sent.body.code === 'managedElsewhere' || sent.body.code === 'invalid');
    if (refused && current === undefined) await deps.secrets.delete(claimNameOf(id)).catch(() => {});
    return { ok: false, ambiguous: !refused, text: sent.ok ? `Settings Sync on ${target.name} did not accept this machine.` : sent.error, ...(owner ? { managedBy: owner } : {}) };
  };

  const managesOthers = async (): Promise<boolean> => {
    for (const item of data().machines) {
      if (isLocal(item) || isThisMachine(item)) continue;
      const copy = reads.get(item.id)?.copy;
      if (copy === 'managedElsewhere' || copy === 'missing') continue;
      if (await claimKeyOf(item.id) !== undefined) return true;
    }
    return false;
  };

  const claimIfFree = async (id: string): Promise<'manager' | undefined> => {
    const target = await targetOf(id);
    if ('ok' in target) return undefined;
    const greeted = await hello(target);
    if (greeted.kind !== 'hello') return undefined;
    if (greeted.hello.managedBy === undefined) {
      const owner = await deps.peer.managedBy().catch(() => undefined);
      if (greeted.hello.manages === true || owner?.id === greeted.hello.instance) {
        deps.log(`not claiming ${id}: it manages other machines`);
        return 'manager';
      }
    }
    if (greeted.hello.version === deps.version && (greeted.hello.managedBy === undefined || greeted.hello.managedBy.id === controlId())) {
      const claimed = await claim(id, target);
      if (!claimed.ok) deps.log(`claiming ${id} did not work`);
    }
    return undefined;
  };

  const removeRecord = async (record: MachineRecord): Promise<void> => {
    await deps.store.update((draft) => {
      draft.machines = draft.machines.filter((item) => item.id !== record.id);
      if (draft.parentId === record.id) delete draft.parentId;
      delete draft.follow[record.id];
      for (const key of Object.keys(draft.firstSeen)) if (key.startsWith(`${record.id}|`) || draft.parentId === undefined) delete draft.firstSeen[key];
      for (const key of Object.keys(draft.didNotStick)) if (key.startsWith(`${record.id}|`)) delete draft.didNotStick[key];
      history(draft, `Removed ${record.name}.`, { kind: 'machineRemoved', to: record.id });
    });
  };

  const release = async (record: MachineRecord): Promise<void> => {
    const key = await claimKeyOf(record.id);
    if (key !== undefined && !isLocal(record)) {
      const target = await targetOf(record.id);
      if (!('ok' in target)) await bridgeTo(target, PEER_PATHS.release, { key }, 'write').catch(() => undefined);
    }
    await deps.secrets.delete(claimNameOf(record.id)).catch(() => {});
  };

  const linkTarget = async (record: MachineRecord): Promise<{ target: Target; deviceId?: string } | Failure | undefined> => {
    const secret = await secretOf(secretNameOf(record.id), record.id);
    if (secret && 'ok' in secret) return secret;
    if (!secret) return undefined;
    const expected = secret.relay?.serverId ?? record.serverId;
    const target = await routeTo({ ...record, source: 'link' }, { direct: secret.url, bearer: secret.bearer, ...(secret.relay ? { relay: secret.relay } : {}), ...(expected === undefined ? {} : { expected }) });
    if ('ok' in target) return target;
    return { target, ...(secret.deviceId === undefined ? {} : { deviceId: secret.deviceId }) };
  };

  const revokeLink = async (record: MachineRecord): Promise<void> => {
    const link = await linkTarget(record);
    if (link === undefined) return;
    const result = 'ok' in link ? 'failed' : await revokeOwnDevice(doFetch, link.target, link.deviceId, stopSignal.signal);
    if (result === 'notOurs') timedNotices.set(`revoke-${record.id}`, { at: deps.now(), tone: 'warning', text: `Settings Sync left its old device entry on ${record.name}. Remove "Settings Sync" under Settings → Remote Instances on that machine.` });
    else if (result === 'failed') timedNotices.set(`revoke-${record.id}`, { at: deps.now(), tone: 'warning', text: `Settings Sync could not remove its device entry on ${record.name}. Remove "Settings Sync" under Settings → Remote Instances on that machine.` });
    await deps.secrets.delete(secretNameOf(record.id)).catch((error: unknown) => deps.log(`deleting saved access: ${messageOf(error)}`));
  };

  const forget = (id: string): void => {
    reads.delete(id);
    runtimes.delete(id);
    routes.delete(id);
    directTried.delete(id);
    labels.delete(id);
    selfIds.delete(id);
    mismatched.delete(id);
    for (const [key, cancels] of readBacks) if (key.startsWith(`${id}|`)) {
      for (const cancel of cancels) cancel();
      readBacks.delete(key);
    }
    delete lastHashes[id];
    deps.availability.forget(id);
    tabs?.forget(id);
  };

  const add = (input: { link: string; name?: string }): Promise<Answer> => exclusive(async () => {
    let parsed;
    try {
      parsed = parsePairingLink(input.link);
    } catch (error) {
      return refusal('badLink', error instanceof Error ? error.message : 'This is not a usable OpenChamber device link.');
    }
    const known = data().machines;
    const duplicate = (url: string | undefined, serverId: string | undefined) => known.find((item) => (serverId !== undefined && item.serverId === serverId) || (url !== undefined && sameUrl(item.url, url)));
    const early = parsed.candidates.filter((candidate) => candidate.kind === 'direct').map((candidate) => duplicate(candidate.url, undefined)).find(Boolean) ?? duplicate(undefined, parsed.serverId);
    if (early) return refusal('alreadyAdded', `This machine is already in the list as ${early.name}.`);
    let redeemed;
    try {
      redeemed = await redeem(input.link, { signal: stopSignal.signal, fetch: doFetch, timeoutMs: 6_000, relayUrlFor: relays.urlFor, warm: relays.warm });
    } catch (error) {
      if (error instanceof TransportError) {
        if (error.code === 'BadLink') return refusal('badLink', error.message);
        if (error.code === 'Unreachable' || error.code === 'Stopped') return refusal('unreachable', 'The machine did not answer. Check that it is on and reachable from here, then create a new device link and try again.');
        return refusal('unauthorized', 'The machine refused the link. It may be used or expired. Create a new device link and try again.');
      }
      throw error;
    }
    const direct = redeemed.direct ?? (relays.isRelayUrl(redeemed.url) ? undefined : redeemed.url);
    const fallback = (() => {
      try {
        return direct ? new URL(direct).hostname : 'Machine';
      } catch {
        return 'Machine';
      }
    })();
    const name = input.name ?? machineText(fallback.slice(0, 60), false) ?? 'Machine';
    const identity = await readIdentity(doFetch, { name, url: redeemed.url }, stopSignal.signal, deps.timeouts?.health);
    if (!identity.ok) return refusal('unreachable', 'The machine accepted the link but did not say which machine it is. Check that it is reachable from here, then try again with a new device link.');
    if (parsed.serverId !== undefined && identity.serverId !== parsed.serverId) return refusal('badLink', 'The address in this link answers as a different machine than the link names. Create a new device link on the machine you want to add.');
    const serverId = identity.serverId ?? parsed.serverId;
    const probe = await bridgeTo({ id: '', name, url: redeemed.url, bearer: redeemed.bearer }, PEER_PATHS.hello, {});
    if (!probe.ok && probe.code === 'unauthorized') return refusal('unauthorized', 'The machine accepted the link but then refused it. Create a new device link and try again.');
    if (!probe.ok && probe.code === 'unreachable') return refusal('unreachable', 'The machine accepted the link but then did not answer. Check that it is reachable from here, then try again with a new device link.');
    const late = duplicate(direct, serverId);
    if (late) return refusal('alreadyAdded', `This machine is already in the list as ${late.name}.`);
    const id = deps.newId();
    await deps.secrets.set(secretNameOf(id), { url: direct ?? '', bearer: redeemed.bearer, deviceId: redeemed.deviceId, ...(redeemed.relay ? { relay: redeemed.relay } : {}) });
    try {
      await deps.store.update((draft) => {
        draft.machines.push({ id, name, url: direct ?? '', ...(serverId ? { serverId } : {}), addedAt: deps.now(), source: 'link' });
        draft.follow[id] = { categories: defaultCategories(), keepDifferent: [] };
        history(draft, `Added ${name}.`, { kind: 'machineAdded', to: id });
      });
    } catch (error) {
      await deps.secrets.delete(secretNameOf(id)).catch(() => {});
      throw error;
    }
    await claimIfFree(id);
    await readAll([id]);
    return answer();
  });

  const serverIdOf = async (connection: AppConnection): Promise<string | undefined> => {
    const known = serverIds.get(connection.url);
    if (known && deps.now() - known.at < SERVER_ID_MS) return known.serverId;
    const identity = await readIdentity(doFetch, { name: connection.name, url: connection.url }, stopSignal.signal, deps.timeouts?.health);
    if (!identity.ok) return undefined;
    serverIds.set(connection.url, { at: deps.now(), ...(identity.serverId ? { serverId: identity.serverId } : {}) });
    return identity.serverId;
  };

  const upgrade = async (record: MachineRecord, connection: AppConnection): Promise<void> => {
    await deps.store.update((draft) => {
      const entry = draft.machines.find((item) => item.id === record.id);
      if (!entry) return;
      entry.source = 'app';
      entry.appKey = connection.key;
      entry.name = connection.name;
      entry.url = connection.url;
      entry.pendingRevoke = true;
      if (connection.serverId !== undefined) entry.serverId ??= connection.serverId;
      history(draft, `${record.name} now uses its connection from Settings → Remote Instances.`, { kind: 'machineRenamed', to: record.id });
    });
    mismatched.delete(record.id);
    labels.delete(record.id);
    deps.availability.forget(record.id);
  };

  const addAppInner = async (key: string): Promise<Answer> => {
    const connection = connections.find((entry) => entry.key === key);
    if (!connection) return refusal('unknownConnection', 'That machine is not in Settings → Remote Instances any more.');
    const existing = data().machines.find((item) => item.appKey === key);
    if (existing) return refusal('alreadyAdded', `This machine is already in the list as ${existing.name}.`);
    const known = twinOf(connection);
    if (known?.source === 'link') {
      await upgrade(known, connection);
      await readAll([known.id]);
      return answer();
    }
    if (known) return refusal('alreadyAdded', `This machine is already in the list as ${known.name}.`);
    let url = connection.url;
    let identity = url ? await readIdentity(doFetch, { name: connection.name, url }, stopSignal.signal, deps.timeouts?.health) : undefined;
    const expectedId = connection.relay?.serverId ?? connection.serverId;
    if (connection.relay && (!identity?.ok || identity.serverId !== expectedId)) {
      url = relays.urlFor(connection.relay);
      identity = await readIdentity(doFetch, { name: connection.name, url }, stopSignal.signal, deps.timeouts?.health);
    }
    if (!identity?.ok) return refusal('unreachable', `${connection.name} does not answer. Check that it is on and reachable from here.`);
    if (connection.serverId !== undefined && identity.serverId !== connection.serverId) return refusal('identityMismatch', `The address saved for ${connection.name} now answers as a different machine. Check the connection in Settings → Remote Instances.`);
    const serverId = identity.serverId;
    const twin = twinOf(connection, serverId);
    if (twin?.source === 'link') {
      await upgrade(twin, connection);
      await readAll([twin.id]);
      return answer();
    }
    if (twin) return refusal('alreadyAdded', `This machine is already in the list as ${twin.name}.`);
    if (key !== LOCAL_KEY) {
      const probe = await bridgeTo({ id: '', name: connection.name, url, bearer: connection.token }, PEER_PATHS.hello, {});
      if (!probe.ok && probe.code === 'unauthorized') return refusal('unauthorized', `${connection.name} refused the connection from Remote Instances. Connect it again there.`);
      if (!probe.ok && probe.code === 'unreachable') return refusal('unreachable', `${connection.name} does not answer. Check that it is on and reachable from here.`);
    }
    const id = deps.newId();
    await deps.store.update((draft) => {
      draft.machines.push({ id, name: connection.name, url: connection.url, ...(serverId ? { serverId } : {}), addedAt: deps.now(), source: 'app', appKey: key });
      draft.follow[id] = { categories: defaultCategories(), keepDifferent: [] };
      if (key === LOCAL_KEY) draft.localOffered = true;
      history(draft, `Added ${connection.name}.`, { kind: 'machineAdded', to: id });
    });
    if (key !== LOCAL_KEY) await claimIfFree(id);
    await readAll([id]);
    return answer();
  };

  const addApp = (key: string): Promise<Answer> => exclusive(async () => {
    if (!data().machines.some((item) => item.appKey === key)) await syncConnections();
    if (data().hiddenKeys.includes(key) && connections.some((entry) => entry.key === key)) return showInner(key);
    const existing = data().machines.find((item) => item.appKey === key);
    if (existing) {
      if (!reads.has(existing.id)) await readAll([existing.id]);
      return answer();
    }
    return addAppInner(key);
  });

  const showInner = async (key: string): Promise<Answer> => {
    if (!connections.some((entry) => entry.key === key)) return refusal('unknownConnection', 'That machine is not in Settings → Remote Instances any more.');
    await deps.store.update((draft) => {
      draft.hiddenKeys = draft.hiddenKeys.filter((entry) => entry !== key);
    });
    await syncConnections();
    const added = data().machines.find((item) => item.appKey === key);
    if (added) await readAll([added.id]);
    return answer();
  };

  const show = (key: string): Promise<Answer> => exclusive(() => showInner(key));

  const syncConnections = async (): Promise<void> => {
    if (!data().controlId) {
      await deps.store.update((draft) => {
        draft.controlId ??= deps.newId();
      });
    }
    connections = await readConnections();
    const changed = data().machines.some((item) => {
      const connection = item.source === 'app' ? connections.find((entry) => entry.key === item.appKey) : undefined;
      return connection !== undefined && (connection.name !== item.name || connection.url !== item.url);
    });
    if (changed) {
      await deps.store.update((draft) => {
        for (const item of draft.machines) {
          const connection = item.source === 'app' ? connections.find((entry) => entry.key === item.appKey) : undefined;
          if (!connection) continue;
          item.name = connection.name;
          item.url = connection.url;
        }
      });
    }
    for (const connection of connections) {
      if (data().machines.some((item) => item.appKey === connection.key)) continue;
      const known = twinOf(connection);
      if (known?.source === 'link') await upgrade(known, connection);
    }
    const links = data().machines.filter((item) => item.source === 'link' && item.serverId !== undefined);
    if (links.length > 0) {
      for (const connection of connections.filter((entry) => !data().machines.some((item) => item.appKey === entry.key) && twinOf(entry) === undefined)) {
        const serverId = await serverIdOf(connection);
        if (serverId === undefined || (connection.serverId !== undefined && connection.serverId !== serverId)) continue;
        const record = links.find((item) => item.serverId === serverId && machine(item.id)?.source === 'link');
        if (record) await upgrade(record, connection);
      }
    }
    const fresh = connections.filter((entry) => !data().hiddenKeys.includes(entry.key) && !data().machines.some((item) => item.appKey === entry.key) && twinOf(entry) === undefined);
    if (fresh.length > 0) {
      const added: string[] = [];
      await deps.store.update((draft) => {
        for (const connection of fresh) {
          if (draft.machines.some((item) => item.appKey === connection.key)) continue;
          const id = deps.newId();
          added.push(id);
          draft.machines.push({
            id,
            name: connection.name,
            url: connection.url,
            ...(connection.serverId ? { serverId: connection.serverId } : {}),
            addedAt: deps.now(),
            source: 'app',
            appKey: connection.key,
            ...(connection.key === LOCAL_KEY ? {} : { pendingClaim: true }),
          });
          draft.follow[id] = { categories: defaultCategories(), keepDifferent: [] };
          if (connection.key === LOCAL_KEY) draft.localOffered = true;
          history(draft, `Added ${connection.name}.`, { kind: 'machineAdded', to: id });
        }
      });
      for (const id of added) deps.log(`added ${id} from Remote Instances`);
    }
  };

  const remove = (id: string): Promise<Answer> => exclusive(async () => {
    const record = machine(id);
    if (!record) return unknownMachine();
    if (isThisMachine(record)) return refusal('thisMachine', THIS_MACHINE_TEXT);
    await release(record);
    if (record.source === 'link' || record.pendingRevoke) await revokeLink(record);
    await removeRecord(record);
    if (record.source === 'app' && record.appKey !== undefined) {
      const key = record.appKey;
      await deps.store.update((draft) => {
        if (!draft.hiddenKeys.includes(key)) draft.hiddenKeys.push(key);
      });
    }
    forget(id);
    await afterRead();
    return answer();
  });

  const rename = (id: string, name: string): Promise<Answer> => exclusive(async () => {
    const record = machine(id);
    if (!record) return unknownMachine();
    if (record.source === 'app') return refusal('notRenamable', FROM_REMOTE_INSTANCES);
    if (record.name === name) return answer();
    await deps.store.update((draft) => {
      draft.machines.find((item) => item.id === id)!.name = name;
      history(draft, `Renamed ${record.name} to ${name}.`, { kind: 'machineRenamed', to: id });
    });
    deps.availability.forget(id);
    return answer();
  });

  const installNow = (id: string): Promise<Answer> => exclusive(async () => {
    const record = machine(id);
    if (!record) return unknownMachine();
    if (isThisMachine(record)) return refusal('thisMachine', 'Settings Sync already runs on this machine.');
    const target = await targetOf(id);
    if ('ok' in target) return refusal(targetCode(target, 'installFailed'), target.error);
    const waitForCopy = async (): Promise<string | undefined> => {
      const deadline = deps.now() + INSTALL_WAIT_MS;
      while (deps.now() < deadline && !stopping) {
        const greeted = await hello(target);
        if (greeted.kind === 'hello') return greeted.hello.version;
        await wait(1000);
      }
      return undefined;
    };
    const updating = reads.get(id)?.copy === 'outdated' || reads.get(id)?.copyVersion !== undefined;
    const options = { zip: deps.packageZip, enable: reads.get(id)?.disabled === true, signal: stopSignal.signal, log: deps.log };
    const first = await installPackage(doFetch, target, { ...options, ...(deps.gitUrl ? { gitUrl: deps.gitUrl } : {}) });
    if (!first.ok) return refusal(first.code, first.error);
    let note = first.source === 'zip' && deps.gitUrl ? `Installed from this machine's copy; ${record.name} could not reach GitHub.` : undefined;
    let version = await waitForCopy();
    if (first.source === 'git' && version !== undefined && version !== deps.version) {
      deps.log(`GitHub has Settings Sync ${version.slice(0, 20)}, this machine ${deps.version}; using this machine's copy`);
      const again = await installPackage(doFetch, target, options);
      if (!again.ok) return refusal(again.code, again.error);
      note = `Installed from this machine's copy, because GitHub has a different version (${version.slice(0, 20)}) than this machine (${deps.version}).`;
      version = await waitForCopy();
    }
    if (version !== deps.version) {
      await readAll([id]);
      return refusal('installFailed', `Settings Sync was copied to ${record.name} but has not started there yet. Check again in a minute.`);
    }
    if (await claimIfFree(id) === 'manager') {
      const kept = `${updating ? 'Updated' : 'Installed'} Settings Sync on ${record.name}. ${record.name} manages other machines, so it stays the main machine for them.`;
      note = note === undefined ? kept : `${kept} ${note}`;
    }
    await deps.store.update((draft) => {
      history(draft, `Installed Settings Sync on ${record.name}.`, { to: id });
    });
    await readAll([id]);
    if (note === undefined) return answer();
    timedNotices.set(`install-${id}`, { at: deps.now(), tone: 'info', text: note });
    return { ok: true, state: await state(), text: note };
  });

  const install = async (id: string): Promise<Answer> => {
    const running = installNow(id);
    const result = await within(running, answerMs);
    if (result.done) return result.value;
    const name = nameOf(id) ?? 'that machine';
    const text = `Still installing Settings Sync on ${name}. Check again in a moment.`;
    timedNotices.set(`install-${id}`, { at: deps.now(), tone: 'info', text });
    void running.then((late) => {
      if (late.ok) timedNotices.delete(`install-${id}`);
      else timedNotices.set(`install-${id}`, { at: deps.now(), tone: 'warning', text: late.text });
    }, (error: unknown) => deps.log(`installing in the background: ${messageOf(error)}`));
    return { ok: true, state: await state(), text };
  };

  const takeOver = (id: string): Promise<Answer> => exclusive(async () => {
    const record = machine(id);
    if (!record) return unknownMachine();
    if (isThisMachine(record)) return answer();
    const target = await targetOf(id);
    if ('ok' in target) return refusal(targetCode(target, 'claimRefused'), target.error);
    const greeted = await hello(target);
    if (greeted.kind === 'hello' && greeted.hello.manages === true && greeted.hello.managedBy?.id !== controlId()) {
      return refusal('managesOthers', `${record.name} manages other machines. Open Settings Sync on ${record.name} and take the machines it manages out of its list first (Stop syncing or Remove), or keep ${record.name} as the main machine.`);
    }
    const claimed = await claim(id, target);
    if (!claimed.ok) {
      if (claimed.managedBy !== undefined) return refusal('managedElsewhere', `${record.name} is managed from ${claimed.managedBy}. On ${record.name}, open Settings Sync and choose Manage from here instead, then try again.`);
      return refusal(claimed.ambiguous ? 'unreachable' : 'claimRefused', claimed.text);
    }
    await deps.store.update((draft) => {
      history(draft, `${record.name} is managed from here now.`, { to: id });
    });
    await readAll([id]);
    return answer();
  });

  const manageHere = (): Promise<Answer> => exclusive(async () => {
    await deps.peer.reset();
    return answer();
  });

  const setParent = (id: string): Promise<Answer> => exclusive(async () => {
    const record = machine(id);
    if (!record) return unknownMachine();
    if (data().parentId === id) return answer();
    await deps.store.update((draft) => {
      draft.parentId = id;
      history(draft, `${record.name} is now the parent.`, { kind: 'parent', to: id });
    });
    await afterRead();
    return answer();
  });

  const follow = (input: { machineId: string; category: CategoryId; on: boolean }): Promise<Answer> => exclusive(async () => {
    const record = machine(input.machineId);
    if (!record) return unknownMachine();
    if (data().follow[input.machineId]?.categories[input.category] === input.on) return answer();
    await deps.store.update((draft) => {
      (draft.follow[input.machineId] ??= { categories: defaultCategories(), keepDifferent: [] }).categories[input.category] = input.on;
      history(draft, `${record.name} ${input.on ? 'follows' : 'no longer follows'} ${CATEGORY_LABELS[input.category]}.`, { kind: 'follow', to: input.machineId, category: input.category, on: input.on });
    });
    await syncCard();
    return answer();
  });

  const keepDifferent = (input: { machineId: string; rowId: string; on: boolean }): Promise<Answer> => exclusive(async () => {
    const record = machine(input.machineId);
    if (!record) return unknownMachine();
    const kept = data().follow[input.machineId]?.keepDifferent ?? [];
    if (isKept(ROW_BY_ID.get(input.rowId)!, kept) === input.on) return answer();
    const label = rowLabel(ROW_BY_ID.get(input.rowId)!);
    await deps.store.update((draft) => {
      const entry = (draft.follow[input.machineId] ??= { categories: defaultCategories(), keepDifferent: [] });
      entry.keepDifferent = nextMarks(entry.keepDifferent, input.rowId, input.on);
      history(draft, input.on ? `${record.name} keeps ${label} different.` : `${record.name} follows ${label} again.`, { kind: 'keepDifferent', to: input.machineId, rowId: input.rowId, on: input.on });
    });
    return answer();
  });

  const writeTo = async (id: string, items: readonly WriteItem[]): Promise<Record<string, RowWriteResult>> => {
    const results: Record<string, RowWriteResult> = {};
    const name = nameOf(id) ?? 'That machine';
    const fill = (rows: readonly WriteItem[], result: RowWriteResult): void => {
      for (const row of rows) results[row.rowId] = result;
    };
    const mapAnswer = (rows: readonly WriteItem[], answer: WriteAnswer | undefined): void => {
      const body: unknown = answer;
      if (!isRecord(body) || body.ok !== true || !Array.isArray(body.results)) {
        const text = isRecord(body) && body.code === 'notManaged' ? `${name} is managed from another machine now.` : isRecord(body) && typeof body.text === 'string' ? `${name}: ${body.text}` : `${name} did not take the change.`;
        fill(rows, { result: 'failed', text });
        return;
      }
      for (const row of rows) {
        const entry = (body.results as { rowId?: unknown; result?: unknown; text?: unknown }[]).find((item) => isRecord(item) && item.rowId === row.rowId);
        const got = entry?.result;
        const said = typeof entry?.text === 'string' && entry.text.length > 0 && entry.text.length <= 300 ? `${name}: ${entry.text}` : undefined;
        results[row.rowId] = got === 'applied' ? { result: 'written' } : got === 'stale' ? { result: 'stale' } : { result: 'failed', text: said ?? `The value cannot be used on ${name}.` };
      }
    };
    if (isLocal(machine(id))) {
      mapAnswer(items, await deps.peer.writeLocal(items, localHostAccess()));
      return results;
    }
    const target = await targetOf(id);
    if ('ok' in target) {
      fill(items, { result: target.code === 'unreachable' || target.code === 'otherMachine' ? 'offline' : 'failed', text: target.error });
      return results;
    }
    const key = await claimKeyOf(id);
    if (key === undefined) {
      fill(items, { result: 'failed', text: `${name} is managed from another machine.` });
      return results;
    }
    const serverId = machine(id)?.serverId;
    const hostAccess = items.some((item) => isMachineUnit(item.rowId)) ? { bearer: target.bearer, ...(serverId === undefined ? {} : { serverId }) } : {};
    const chunks: WriteItem[][] = [];
    for (const item of items) {
      const last = chunks.at(-1);
      if (last && fitsBridge(PEER_PATHS.write, { key, ...hostAccess, items: [...last, item] })) last.push(item);
      else if (fitsBridge(PEER_PATHS.write, { key, ...hostAccess, items: [item] })) chunks.push([item]);
      else results[item.rowId] = { result: 'failed', text: 'This setting is too large to send to another machine.' };
    }
    for (const [position, chunk] of chunks.entries()) {
      const sent = await bridgeTo(target, PEER_PATHS.write, { key, ...hostAccess, items: chunk }, 'write');
      if (!sent.ok && sent.code === 'unreachable') {
        fill(chunk, { result: 'uncertain', text: sent.error });
        fill(chunks.slice(position + 1).flat(), { result: 'offline', text: sent.error });
        return results;
      }
      if (!sent.ok) {
        fill(chunk, { result: 'failed', text: sent.error });
        continue;
      }
      mapAnswer(chunk, sent.status === 200 ? sent.body as WriteAnswer : undefined);
    }
    return results;
  };

  const writeWatched = async (id: string, items: readonly WriteItem[], pending: Promise<{ to: string; machine: boolean; signal: Signal }>[]): Promise<Record<string, RowWriteResult>> => {
    const record = machine(id);
    const watched = items.some((item) => !isMachineUnit(item.rowId));
    let events: { url: string; bearer: string } | undefined;
    if (!watched) events = undefined;
    else if (isLocal(record)) {
      const local = connections.find((entry) => entry.key === LOCAL_KEY);
      if (local) events = { url: local.url, bearer: local.token };
    } else {
      const target = await targetOf(id);
      if (!('ok' in target)) events = target;
    }
    const timing = deps.signalMs ?? { ready: READY_MS, changed: CHANGED_MS };
    const watch = watched && events ? await watchSettings(doFetch, events, { readyMs: timing.ready, signal: stopSignal.signal }) : undefined;
    let results: Record<string, RowWriteResult>;
    try {
      results = await writeTo(id, items);
    } catch (error) {
      watch?.close();
      throw error;
    }
    const rowIds = Object.entries(results).filter(([, result]) => result.result === 'written').map(([rowId]) => rowId);
    if (rowIds.some(isMachineUnit)) pending.push(Promise.resolve({ to: id, machine: true, signal: 'reload' as const }));
    if (!rowIds.some((rowId) => !isMachineUnit(rowId))) {
      watch?.close();
      return results;
    }
    const waited: Promise<Signal> = watch ? watch.changed(timing.changed) : Promise.resolve('unknown');
    pending.push(waited.catch((): Signal => 'unknown').finally(() => watch?.close()).then((signal) => ({ to: id, machine: false, signal })));
    return results;
  };

  const recordApplied = (draft: ControlData, item: Written): void => {
    delete draft.didNotStick[pairKey(item.to, item.rowId)];
    history(draft, `Copied ${rowLabel(ROW_BY_ID.get(item.rowId)!)} from ${nameOf(item.from)} to ${nameOf(item.to)}.`, { kind: 'applied', rowId: item.rowId, from: item.from, to: item.to });
  };

  const readBack = async (item: Written, uncertain: boolean, final: boolean, cancelled: () => boolean): Promise<boolean> => {
    const read = await rowsOf(item.to);
    if (!read.ok || stopping || cancelled() || !machine(item.to)) return false;
    const row = ROW_BY_ID.get(item.rowId)!;
    const observed = read.rows[item.rowId] ?? null;
    const key = pairKey(item.to, item.rowId);
    const stuck = sameValue(row, item.expected, observed);
    if (uncertain) {
      if (!stuck) return false;
      await exclusive(() => deps.store.update((draft) => recordApplied(draft, item)));
      await readAll([item.to]);
      return true;
    }
    const marked = data().didNotStick[key];
    if (stuck && !marked) return false;
    if (!stuck && marked?.hash === hashOf(observed)) return false;
    await exclusive(() => deps.store.update((draft) => {
      if (stuck) {
        delete draft.didNotStick[key];
        return;
      }
      draft.didNotStick[key] = { at: deps.now(), hash: hashOf(observed) };
      if (!marked) history(draft, `${rowLabel(row)} did not stick on ${nameOf(item.to)}.`, { kind: 'didNotStick', to: item.to, rowId: item.rowId });
    }));
    if (final || !stuck) await readAll([item.to]);
    return false;
  };

  const scheduleReadBacks = (item: Written, uncertain: boolean): void => {
    const key = pairKey(item.to, item.rowId);
    for (const cancel of readBacks.get(key) ?? []) cancel();
    const cancels: (() => void)[] = [];
    readBacks.set(key, cancels);
    let settled = false;
    READ_BACK_MS.forEach((ms, index) => {
      const final = index === READ_BACK_MS.length - 1;
      let cancelled = false;
      const clear = deps.setTimer(() => {
        timers.delete(cancel);
        if (cancelled || stopping || settled) return;
        if (final && readBacks.get(key) === cancels) readBacks.delete(key);
        void readBack(item, uncertain, final, () => cancelled).then((done) => {
          if (done) settled = true;
        }).catch((error: unknown) => deps.log(`read-back: ${messageOf(error)}`));
      }, ms);
      const cancel = (): void => {
        cancelled = true;
        clear();
        timers.delete(cancel);
      };
      timers.add(cancel);
      cancels.push(cancel);
    });
  };

  const apply = (items: readonly ApplyItem[]): Promise<{ ok: true; results: ApplyResult[]; state: State }> => exclusive(async () => {
    const involved = [...new Set(items.flatMap((item) => [item.from, item.to]))].filter((id) => machine(id) && !isLocal(machine(id)));
    await Promise.all(involved.map((id) => targetOf(id)));
    const pending: Promise<{ to: string; machine: boolean; signal: Signal }>[] = [];
    const { results, written, uncertain } = await applyItems(items, {
      parentId: data().parentId,
      nameOf,
      read: rowsOf,
      write: (id, rows) => writeWatched(id, rows, pending),
      check,
      mainWindow: mainWindowOf,
    });
    for (const { to, machine: machineRows, signal } of await Promise.all(pending)) {
      for (const result of results) if (result.to === to && result.result === 'applied' && isMachineUnit(result.rowId) === machineRows) result.signal = signal;
    }
    if (written.length > 0) {
      await deps.store.update((draft) => {
        for (const item of written) recordApplied(draft, item);
      });
    }
    for (const item of written) scheduleReadBacks(item, false);
    for (const item of uncertain) scheduleReadBacks(item, true);
    const touched = [...new Set(items.flatMap((item) => [item.from, item.to]))].filter((id) => machine(id));
    await readAll(touched);
    return { ok: true, results, state: await state() };
  });

  const setSeparate = (on: boolean): Promise<Answer> => exclusive(async () => {
    if (data().separateWindows === on) return answer();
    await deps.store.update((draft) => {
      draft.separateWindows = on;
    });
    return answer();
  });

  const seen = (): Promise<Answer> => exclusive(async () => {
    await deps.store.update((draft) => {
      draft.lastSeenAt = deps.now();
    });
    return answer();
  });

  const poll = (): Promise<void> => {
    polling ??= exclusive(syncConnections).catch((error: unknown) => deps.log(`reading Remote Instances: ${messageOf(error)}`)).then(() => readAll()).catch((error: unknown) => deps.log(`reading machines: ${messageOf(error)}`)).finally(() => {
      polling = undefined;
    });
    return polling;
  };

  const within = <T>(work: Promise<T>, ms: number): Promise<{ done: true; value: T } | { done: false }> => new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve({ done: false }), ms);
    timer.unref?.();
    work.then((value) => {
      clearTimeout(timer);
      resolve({ done: true, value });
    }, (error: unknown) => {
      clearTimeout(timer);
      reject(error);
    });
  });

  const refresh = async (): Promise<Answer> => {
    await within(poll(), answerMs);
    return answer();
  };

  const tabMachines = (): TabMachine[] => data().machines.map((item): TabMachine => {
    const local = isLocal(item);
    const read = reads.get(item.id);
    const ready = local || (read?.reachable === true && read.copy === 'ready');
    let unavailable: string | undefined;
    if (!ready) {
      if (!read) unavailable = `${item.name} has not been read yet.`;
      else if (!read.reachable) unavailable = read.failure?.error ?? `Cannot reach ${item.name}.`;
      else if (read.copy === 'missing') unavailable = `Settings Sync is not installed on ${item.name}.`;
      else if (read.copy === 'outdated') unavailable = `Settings Sync on ${item.name} needs an update to show this.`;
      else if (read.copy === 'managedElsewhere') unavailable = `${item.name} is managed from ${read.managedBy ?? 'another machine'}.`;
      else unavailable = read.failure?.error ?? `${item.name} cannot be read right now.`;
    }
    return { id: item.id, name: item.name, local, ready, ...(unavailable === undefined ? {} : { unavailable }), ...(item.serverId === undefined ? {} : { serverId: item.serverId }) };
  });

  const localHostAccess = (): HostAccess | undefined => {
    const local = connections.find((entry) => entry.key === LOCAL_KEY);
    if (!local) return undefined;
    const port = Number(new URL(local.url).port);
    return Number.isInteger(port) && port > 0 ? { bearer: local.token, port } : undefined;
  };

  const tabs = deps.inventory ? createTabs({
    machines: tabMachines,
    parentId: () => data().parentId,
    inventory: deps.inventory,
    localAccess: localHostAccess,
    remote: async (id, path, payload, timeoutMs) => {
      const target = await targetOf(id);
      if ('ok' in target) return { ok: false, text: target.error };
      const key = await claimKeyOf(id);
      if (key === undefined) return { ok: false, text: `${target.name} is managed from another machine.` };
      const serverId = machine(id)?.serverId;
      const answer = await callBridge(doFetch, target, peerRequest(path, { ...payload, key, bearer: target.bearer, ...(serverId === undefined ? {} : { serverId }) }), stopSignal.signal, timeoutMs);
      return answer.ok ? { ok: true, body: answer.body } : { ok: false, text: answer.error };
    },
    target: targetOf,
    fetch: doFetch,
    now: deps.now,
    log: deps.log,
  }) : undefined;

  const noTabs = { ok: false as const, code: 'unavailable', text: 'This part of Settings Sync is not available here.' };

  relays.onReady((url) => {
    downUntil.delete(url);
    if (!stopping) void poll();
  });

  const schedule = (): void => {
    if (stopping) return;
    pollCancel = deps.setTimer(() => {
      void poll().finally(schedule);
    }, POLL_MS);
  };

  return {
    async start(): Promise<void> {
      await syncCard();
      await poll();
      schedule();
    },
    async stop(): Promise<void> {
      stopping = true;
      pollCancel?.();
      for (const cancel of timers) cancel();
      timers.clear();
      stopSignal.abort();
      relays.close();
      await Promise.race([Promise.all([queue, polling]), new Promise((resolve) => setTimeout(resolve, 5_000))]);
    },
    controlId,
    managesOthers,
    state,
    add,
    addApp,
    show,
    remove,
    rename,
    install,
    takeOver,
    manageHere,
    setParent,
    follow,
    keepDifferent,
    apply,
    seen,
    refresh,
    setSeparate,
    tabs: {
      extensions: () => (tabs ? tabs.extensions() : Promise.resolve(noTabs)),
      accounts: () => (tabs ? tabs.accounts() : Promise.resolve(noTabs)),
      harness: () => (tabs ? tabs.harness() : Promise.resolve(noTabs)),
      diff: (machineId: string, file: 'claude' | 'codex' | 'opencode') => (tabs ? tabs.diff(machineId, file) : Promise.resolve(noTabs)),
      copy: (extensionId: string, from: string, to: string) => (tabs ? tabs.copy(extensionId, from, to) : Promise.resolve(noTabs)),
      update: (extensionId: string, to: string) => (tabs ? tabs.update(extensionId, to) : Promise.resolve(noTabs)),
    },
  };
};

export type Control = ReturnType<typeof createControl>;
