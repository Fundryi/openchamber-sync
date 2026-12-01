import type { Json } from '../shared/types.ts';
import { machineText } from './names.ts';

export interface Target { id: string; name: string; url: string; bearer: string }
export type Doc = Record<string, Json>;
export type Failure = { ok: false; code: 'unauthorized' | 'unreachable' | 'failed' | 'otherMachine'; error: string; cause?: string; notSent?: boolean };
export type Identity = { ok: true; serverId?: string; runtime?: string } | Failure;
export type CopyProblem = 'missing' | 'disabled' | 'notApproved' | 'unavailable';
export type BridgeAnswer = { ok: true; status: number; body: unknown } | Failure | { ok: false; code: CopyProblem; error: string };

const CALL_TIMEOUT_MS = 10_000;
export const HEALTH_TIMEOUT_MS = 4_000;
export const BRIDGE_TIMEOUT_MS = 8_000;
const INSTALL_TIMEOUT_MS = 100_000;
const MAX_HEALTH_CHARS = 64 * 1024;
const MAX_BRIDGE_CHARS = 8 * 1024 * 1024;
export const BRIDGE_PATH = '/api/guests/openchamber-sync/service/request';
export const BRIDGE_BODY_MAX = 36_000;
export const OTHER_MACHINE = 'This address now answers as a different machine. Remove it and add it again.';

const isRecord = (value: unknown): value is Record<string, Json> => value !== null && typeof value === 'object' && !Array.isArray(value);
const base = (target: Pick<Target, 'url'>): string => target.url.replace(/\/+$/, '');
const signalOf = (ms: number, signal?: AbortSignal): AbortSignal => (signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms));

const NOT_SENT: ReadonlySet<string> = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN', 'EADDRNOTAVAIL']);

export const causeOf = (error: unknown): string => {
  const nested = error instanceof Error && error.cause !== null && typeof error.cause === 'object' ? (error.cause as { code?: unknown }).code : undefined;
  if (typeof nested === 'string') return nested;
  if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) return error.name;
  const own = error !== null && typeof error === 'object' ? (error as { code?: unknown }).code : undefined;
  return typeof own === 'string' ? own : 'unknown';
};

const unreachable = (target: Pick<Target, 'name'>, cause?: string): Failure => ({
  ok: false,
  code: 'unreachable',
  error: `Cannot reach ${target.name}.`,
  ...(cause === undefined ? {} : { cause, notSent: NOT_SENT.has(cause) }),
});
const refused = (target: Pick<Target, 'name'>): Failure => ({ ok: false, code: 'unauthorized', error: `${target.name} refused the saved access. Remove it and add it again.` });

const readJson = async (response: Response, max: number): Promise<unknown> => {
  try {
    const text = await response.text();
    return text.length > max ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
};

export const readIdentity = async (doFetch: typeof fetch, target: Pick<Target, 'name' | 'url'>, signal?: AbortSignal, timeoutMs = HEALTH_TIMEOUT_MS): Promise<Identity> => {
  const failed: Failure = { ok: false, code: 'failed', error: `${target.name} did not say which machine it is.` };
  let response: Response;
  try {
    response = await doFetch(`${base(target)}/health`, { headers: { Accept: 'application/json' }, redirect: 'manual', signal: signalOf(timeoutMs, signal) });
  } catch (error) {
    return unreachable(target, causeOf(error));
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return failed;
  }
  const body = await readJson(response, MAX_HEALTH_CHARS);
  if (!isRecord(body)) return failed;
  const serverId = typeof body.serverId === 'string' && body.serverId.trim() ? body.serverId.trim() : undefined;
  const runtime = typeof body.runtime === 'string' && body.runtime.length <= 40 ? body.runtime : undefined;
  return { ok: true, ...(serverId === undefined ? {} : { serverId }), ...(runtime === undefined ? {} : { runtime }) };
};

export const bridgeProblem = (status: number, body: unknown): CopyProblem | 'unreachable' | 'unauthorized' => {
  const code = isRecord(body) && typeof body.error === 'string' ? body.error : '';
  const message = isRecord(body) && typeof body.message === 'string' ? body.message : '';
  if (status === 401 || status === 403) return 'unauthorized';
  if (status === 404 && code === 'not-found') return 'missing';
  if (code === 'DISABLED') return 'disabled';
  if (code === 'NO_SERVICE' && message.startsWith('Allow this extension')) return 'notApproved';
  if (code === 'REQUEST_FAILED') return 'unreachable';
  return 'unavailable';
};

const PROBLEM_TEXT: Record<CopyProblem, (name: string) => string> = {
  missing: (name) => `Settings Sync is not installed on ${name}.`,
  disabled: (name) => `Settings Sync is turned off on ${name}. Turn it on under Settings → Extensions there.`,
  notApproved: (name) => `Settings Sync is not approved on ${name}.`,
  unavailable: (name) => `Settings Sync on ${name} does not answer right now.`,
};

export const callBridge = async (doFetch: typeof fetch, target: Target, request: { method: 'GET' | 'POST'; path: string; body?: string }, signal?: AbortSignal, timeoutMs = BRIDGE_TIMEOUT_MS): Promise<BridgeAnswer> => {
  let response: Response;
  try {
    response = await doFetch(`${base(target)}${BRIDGE_PATH}`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${target.bearer}` },
      body: JSON.stringify(request),
      redirect: 'manual',
      signal: signalOf(timeoutMs, signal),
    });
  } catch (error) {
    return unreachable(target, causeOf(error));
  }
  const wrapped = await readJson(response, MAX_BRIDGE_CHARS);
  if (!response.ok) {
    const problem = bridgeProblem(response.status, wrapped);
    if (problem === 'unreachable') return { ...unreachable(target), cause: `HTTP ${response.status} ${isRecord(wrapped) && typeof wrapped.error === 'string' ? wrapped.error.slice(0, 40) : ''}`.trim(), notSent: false };
    if (problem === 'unauthorized') return refused(target);
    return { ok: false, code: problem, error: PROBLEM_TEXT[problem](target.name) };
  }
  if (!isRecord(wrapped) || typeof wrapped.status !== 'number') return { ok: false, code: 'unavailable', error: PROBLEM_TEXT.unavailable(target.name) };
  let body: unknown;
  try {
    body = typeof wrapped.body === 'string' ? JSON.parse(wrapped.body) : wrapped.body;
  } catch {
    body = undefined;
  }
  return { ok: true, status: wrapped.status, body };
};

export type UploadFailure = { ok: false; code: 'unreachable' | 'unauthorized' | 'uploadRefused' | 'notGranted' | 'installFailed' | 'otherExtension'; error: string; cause?: string };
export const EXTENSION_ID = 'openchamber-sync';
export const EXTENSION_NAME = 'Settings Sync';

export type InstallSource = 'git' | 'zip';
export interface InstallOptions { gitUrl?: string; zip: () => Promise<Buffer>; enable: boolean; signal?: AbortSignal; log?: (message: string) => void }

const TOO_OLD = (name: string): string => `OpenChamber on ${name} is too old for this version of Settings Sync. Update OpenChamber there first.`;

export const installPackage = async (doFetch: typeof fetch, target: Target, options: InstallOptions): Promise<{ ok: true; source: InstallSource; gitProblem?: string } | UploadFailure> => {
  const send = async (path: string, init: RequestInit): Promise<Response | UploadFailure> => {
    try {
      return await doFetch(`${base(target)}${path}`, { ...init, redirect: 'manual', signal: signalOf(INSTALL_TIMEOUT_MS, options.signal) });
    } catch (error) {
      return { ok: false, code: 'unreachable', error: `Cannot reach ${target.name}.`, cause: causeOf(error) };
    }
  };
  const auth = { Accept: 'application/json', Authorization: `Bearer ${target.bearer}` };
  const denied: UploadFailure = { ok: false, code: 'unauthorized', error: `${target.name} refused the saved access. Remove it and add it again.` };
  const presence = async (): Promise<{ replace: boolean } | UploadFailure> => {
    const listed = await send('/api/guests', { method: 'GET', headers: auth });
    if (!(listed instanceof Response)) return listed;
    if (listed.status === 401 || listed.status === 403) return denied;
    const catalog = listed.ok ? await readJson(listed, MAX_BRIDGE_CHARS) : undefined;
    if (!isRecord(catalog) || !Array.isArray(catalog.guests)) return { ok: false, code: 'installFailed', error: `${target.name} did not list its extensions.` };
    const present = catalog.guests.find((entry) => isRecord(entry) && entry.id === EXTENSION_ID);
    if (present !== undefined && !(isRecord(present) && present.name === EXTENSION_NAME && isRecord(present.service))) {
      return { ok: false, code: 'otherExtension', error: `${target.name} has a different extension using Settings Sync's id. Remove it there first.` };
    }
    return { replace: present !== undefined };
  };

  let found = await presence();
  if ('ok' in found) return found;
  let source: InstallSource | undefined;
  let gitProblem: string | undefined;
  if (options.gitUrl) {
    const cloned = await send('/api/guests', {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: options.gitUrl, ...(found.replace ? { replace: true } : {}) }),
    });
    if (cloned instanceof Response) {
      const answer = await readJson(cloned, MAX_HEALTH_CHARS);
      const code = isRecord(answer) && typeof answer.error === 'string' ? answer.error.slice(0, 40) : `HTTP ${cloned.status}`;
      if (cloned.status === 401 || cloned.status === 403) return denied;
      if (cloned.ok) source = 'git';
      else if (code === 'host-too-old') return { ok: false, code: 'uploadRefused', error: TOO_OLD(target.name) };
      else gitProblem = code;
    } else if (cloned.cause === 'ECONNREFUSED') {
      return cloned;
    } else {
      gitProblem = cloned.cause ?? 'no answer';
    }
    if (source === undefined) {
      options.log?.(`installing from Git on ${target.id || 'new machine'} did not work: ${gitProblem}; using this machine's copy`);
      found = await presence();
      if ('ok' in found) return found;
    }
  }
  if (source === undefined) {
    let zip: Buffer;
    try {
      zip = await options.zip();
    } catch (error) {
      options.log?.(`packing the installed extension: ${error instanceof Error ? error.message : String(error)}`);
      return { ok: false, code: 'installFailed', error: 'Settings Sync could not pack its own files on this machine.' };
    }
    const uploaded = await send(`/api/guests/upload${found.replace ? '?replace=true' : ''}`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/octet-stream' },
      body: new Uint8Array(zip),
    });
    if (!(uploaded instanceof Response)) return uploaded;
    const answer = await readJson(uploaded, MAX_HEALTH_CHARS);
    if (uploaded.status === 401 || uploaded.status === 403) return denied;
    if (!uploaded.ok) return { ok: false, code: 'uploadRefused', error: isRecord(answer) && answer.error === 'host-too-old' ? TOO_OLD(target.name) : `${target.name} did not accept the Settings Sync package.` };
    source = 'zip';
  }
  const granted = await send('/api/guests/openchamber-sync/capabilities', {
    method: 'PUT',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ granted: ['service'] }),
  });
  if (!(granted instanceof Response)) return granted;
  await granted.body?.cancel().catch(() => {});
  if (granted.status === 401 || granted.status === 403) return denied;
  if (!granted.ok) return { ok: false, code: 'notGranted', error: `${target.name} installed Settings Sync but did not let it run.` };
  const done = { ok: true as const, source, ...(gitProblem === undefined ? {} : { gitProblem }) };
  if (!options.enable) return done;
  const enabled = await send('/api/guests/openchamber-sync/enabled', {
    method: 'PUT',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: true }),
  });
  if (!(enabled instanceof Response)) return enabled;
  await enabled.body?.cancel().catch(() => {});
  if (enabled.status === 401 || enabled.status === 403) return denied;
  return enabled.ok ? done : { ok: false, code: 'installFailed', error: `${target.name} installed Settings Sync but did not turn it on.` };
};

export type Revoked = 'revoked' | 'notOurs' | 'failed';

export const revokeOwnDevice = async (doFetch: typeof fetch, target: Target, deviceId: string | undefined, signal?: AbortSignal): Promise<Revoked> => {
  const call = (path: string, method: 'GET' | 'DELETE') => doFetch(`${base(target)}${path}`, {
    method,
    headers: { Accept: 'application/json', Authorization: `Bearer ${target.bearer}` },
    redirect: 'manual',
    signal: signalOf(CALL_TIMEOUT_MS, signal),
  });
  try {
    if (deviceId === undefined) return 'notOurs';
    const revoked = await call(`/api/client-auth/clients/${encodeURIComponent(deviceId)}`, 'DELETE');
    await revoked.body?.cancel().catch(() => {});
    return revoked.ok ? 'revoked' : 'failed';
  } catch {
    return 'failed';
  }
};

export const readDeviceLabel = async (doFetch: typeof fetch, target: Target, signal?: AbortSignal): Promise<{ ok: true; label?: string } | { ok: false }> => {
  let response: Response;
  try {
    response = await doFetch(`${base(target)}/api/client-auth/clients`, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${target.bearer}` },
      redirect: 'manual',
      signal: signalOf(CALL_TIMEOUT_MS, signal),
    });
  } catch {
    return { ok: false };
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return { ok: false };
  }
  const body = await readJson(response, MAX_HEALTH_CHARS);
  const clients = isRecord(body) && Array.isArray(body.clients) ? body.clients : undefined;
  if (clients === undefined) return { ok: false };
  const only = clients.length === 1 && isRecord(clients[0]) && typeof clients[0].label === 'string' ? clients[0].label.trim().slice(0, 60) : undefined;
  const label = only ? machineText(only, false) : undefined;
  return label === undefined ? { ok: true } : { ok: true, label };
};
