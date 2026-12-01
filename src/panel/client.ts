import type { CategoryId } from '../shared/types.ts';
import type { AccountsTab, CompareRow, DiffLine, ExtensionRow, ExtensionsTab, FileSide, HarnessDiff, HarnessTab, TabId, ToolBlock, ToolId } from '../shared/tabs.ts';
import type { ApplyItem, ApplyResult, Copy, State } from './types.ts';
import { readyOnly } from './model.ts';
import { plainText } from './words.ts';

export type Request = (request: { method: 'GET' | 'POST'; path: string; body?: string }) => Promise<{ status: number; body: string }>;
export type Result<T> = { ok: true; value: T } | { ok: false; code: string; message: string; lost: boolean };

export const APPLY_MAX_ITEMS = 200;
export const APPLY_MAX_BYTES = 56_000;

const APPROVE = 'Settings Sync needs your permission first. Open Settings → Extensions, find Settings Sync and allow its local service.';
const HOST_MESSAGES: Record<string, string> = {
  NO_SERVICE: APPROVE,
  NOT_GRANTED: APPROVE,
  DISABLED: 'Settings Sync is paused. Turn it back on under Settings → Extensions.',
  SERVICE_FAILED: 'Settings Sync stopped in the background. It starts again on the next try.',
  HOST_TIMEOUT: 'Settings Sync did not answer in time.',
  REQUEST_FAILED: 'The answer got lost on the way. It may still have been done.',
  HOST_UNAVAILABLE: 'Open this panel inside OpenChamber.',
};
const UNREADABLE = 'Settings Sync could not read that request. Update the extension, then try again.';
const CODE_MESSAGES: Record<string, string> = {
  invalid: UNREADABLE,
  invalidJson: UNREADABLE,
  tooLarge: 'That was too much at once. Try again with fewer settings.',
  failed: 'Settings Sync ran into a problem. Try again.',
  unauthorized: 'Settings Sync did not accept the request. Reload OpenChamber, then try again.',
};
export const FROM_REMOTE = 'Name and connection come from Settings → Remote Instances.';
export const THIS_MACHINE = 'This is the machine you\'re using. It is always in the list.';
const MACHINE_MESSAGES = (name: string): Record<string, string> => ({
  unreachable: `${name} does not answer. Open OpenChamber on that machine, then try again.`,
  unauthorized: `${name} did not accept its saved connection. Check it in Settings → Remote Instances.`,
  identityMismatch: `${name} answers as a different machine now. Check it in Settings → Remote Instances.`,
  unknownMachine: `${name} is no longer in the list.`,
  busy: 'Settings Sync is busy with another step. Try again in a moment.',
});
const ADD_APP_MESSAGES = (name: string): Record<string, string> => ({
  ...MACHINE_MESSAGES(name),
  unknownConnection: `${name} is no longer in Settings → Remote Instances.`,
  alreadyAdded: `${name} is already in the list.`,
});
const COPY_MESSAGES = (name: string): Record<string, string> => ({
  ...MACHINE_MESSAGES(name),
  uploadRefused: `${name} did not accept Settings Sync. Try again.`,
  otherExtension: `${name} has a different extension using Settings Sync's id. Remove it there first.`,
  installFailed: `Settings Sync could not be installed on ${name}. Try again.`,
  notGranted: `Settings Sync is on ${name} but could not be allowed to run. Allow it there under Settings → Extensions.`,
  managedElsewhere: `${name} is managed from another machine. To manage it from here, open Settings Sync on ${name} and choose Manage from here instead.`,
  claimRefused: `${name} is managed from another machine. To manage it from here, open Settings Sync on ${name} and choose Manage from here instead.`,
  notManaged: `${name} is not managed from here. Press Manage from here first.`,
  notInstalled: `Settings Sync is not on ${name} yet. Install it first.`,
  thisMachine: `${name} is the machine you're using. Settings Sync already runs here.`,
});
const MANAGE_HERE_MESSAGES: Record<string, string> = {
  notManaged: 'This machine is not managed from another machine anymore.',
  busy: 'Settings Sync is busy with another step. Try again in a moment.',
};
const FALLBACK = 'Settings Sync could not do that. Try again.';
const NO_ANSWER = 'The settings service did not answer. Try again in a moment.';
export const BAD_NAME = 'Use a name of 1 to 60 characters, without line breaks.';
const BAD_ANSWER = 'Settings Sync answered in an unexpected format. Update the extension, then try again.';

const COPIES: readonly Copy[] = ['ready', 'missing', 'outdated', 'managedElsewhere', 'unknown'];
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const textOf = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value : undefined);
const bytes = (text: string): number => new TextEncoder().encode(text).length;

export const applyBatches = (items: readonly ApplyItem[]): ApplyItem[][] => {
  const frame = bytes(JSON.stringify({ items: [] }));
  const batches: ApplyItem[][] = [];
  let batch: ApplyItem[] = [];
  let used = frame;
  for (const item of items) {
    const cost = bytes(JSON.stringify(item)) + 1;
    if (batch.length > 0 && (used + cost > APPLY_MAX_BYTES || batch.length >= APPLY_MAX_ITEMS)) {
      batches.push(batch);
      batch = [];
      used = frame;
    }
    batch.push(item);
    used += cost;
  }
  if (batch.length > 0) batches.push(batch);
  return batches;
};

export const stateOf = (answer: unknown): State | undefined => {
  const raw = isRecord(answer) && isRecord(answer.state) ? answer.state : answer;
  if (!isRecord(raw) || !Array.isArray(raw.machines) || !Array.isArray(raw.rows)) return undefined;
  const counts = isRecord(raw.counts) ? raw.counts : {};
  return readyOnly({
    ...(raw as unknown as State),
    machines: (raw.machines as State['machines']).map((machine) => ({ ...machine, source: machine.source === 'app' ? 'app' : 'link', thisMachine: machine.thisMachine === true, copy: COPIES.includes(machine.copy) ? machine.copy : 'unknown', mainWindow: machine.mainWindow === 'desktop' ? 'desktop' : 'web', reach: machine.reach === 'relay' ? 'relay' : machine.online === true ? 'direct' : 'offline' })),
    appConnections: Array.isArray(raw.appConnections) ? raw.appConnections as State['appConnections'] : [],
    hiddenConnections: Array.isArray(raw.hiddenConnections) ? (raw.hiddenConnections as State['hiddenConnections']).filter((entry) => isRecord(entry) && typeof entry.key === 'string' && typeof entry.name === 'string') : [],
    managedBy: textOf(raw.managedBy),
    separateWindows: raw.separateWindows === true,
    received: Array.isArray(raw.received) ? (raw.received as State['received']).filter((entry) => isRecord(entry) && typeof entry.rowId === 'string' && typeof entry.at === 'number') : [],
    categories: Array.isArray(raw.categories) ? raw.categories as State['categories'] : [],
    follow: isRecord(raw.follow) ? raw.follow as State['follow'] : {},
    counts: { differences: Number(counts.differences) || 0, new: Number(counts.new) || 0 },
    lastSeenAt: Number(raw.lastSeenAt) || 0,
    history: Array.isArray(raw.history) ? raw.history as State['history'] : [],
    notices: Array.isArray(raw.notices) ? raw.notices as State['notices'] : [],
  });
};

export type TabPayload = ExtensionsTab | AccountsTab | HarnessTab;

const recordOf = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {});
const listOf = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isRecord) : []);
const rowsOf = (value: unknown): CompareRow[] => listOf(value).filter((row) => typeof row.key === 'string' && isRecord(row.perMachine)).map((row) => ({ ...row, label: typeof row.label === 'string' ? row.label : String(row.key) }) as unknown as CompareRow);
const sectionsOf = <S>(value: unknown): S[] => listOf(value).filter((section) => typeof section.id === 'string').map((section) => ({ ...section, label: typeof section.label === 'string' ? section.label : '', rows: rowsOf(section.rows) }) as unknown as S);

export const tabOf = (tab: TabId, raw: Record<string, unknown>): TabPayload | undefined => {
  const base = { ok: true as const, ...(typeof raw.parentId === 'string' ? { parentId: raw.parentId } : {}), machines: recordOf(raw.machines) as ExtensionsTab['machines'] };
  if (tab === 'extensions' && Array.isArray(raw.extensions)) {
    return { ...base, extensions: listOf(raw.extensions).filter((row) => typeof row.id === 'string' && isRecord(row.perMachine)).map((row) => ({ ...row, name: typeof row.name === 'string' ? row.name : String(row.id), self: row.self === true, actions: recordOf(row.actions) }) as unknown as ExtensionRow) };
  }
  if (tab === 'accounts' && Array.isArray(raw.sections)) return { ...base, sections: sectionsOf<AccountsTab['sections'][number]>(raw.sections) };
  if (tab === 'harness' && Array.isArray(raw.tools)) {
    return { ...base, tools: listOf(raw.tools).filter((tool) => typeof tool.id === 'string').map((tool) => ({ ...tool, label: typeof tool.label === 'string' ? tool.label : String(tool.id), perMachine: recordOf(tool.perMachine), sections: sectionsOf<ToolBlock['sections'][number]>(tool.sections) }) as unknown as ToolBlock) };
  }
  return undefined;
};

export const createClient = (request: Request) => {
  const call = async (method: 'GET' | 'POST', path: string, body?: unknown, invalid?: string): Promise<Result<Record<string, unknown>>> => {
    try {
      const answer = await request({ method, path, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      let parsed: unknown;
      try {
        parsed = JSON.parse(answer.body);
      } catch {
        parsed = undefined;
      }
      if (answer.status === 200 && isRecord(parsed) && parsed.ok !== false) return { ok: true, value: parsed };
      const failure = isRecord(parsed) ? parsed : {};
      const code = textOf(failure.code) ?? textOf(failure.error) ?? `http${answer.status}`;
      const fixed = answer.status === 200 ? undefined : code === 'invalid' && invalid ? invalid : CODE_MESSAGES[code] ?? FALLBACK;
      return { ok: false, code, message: fixed ?? (isRecord(parsed) ? plainText(textOf(failure.text), FALLBACK) : BAD_ANSWER), lost: false };
    } catch (error) {
      const code = isRecord(error) && typeof error.code === 'string' ? error.code : 'unknown';
      return { ok: false, code, message: HOST_MESSAGES[code] ?? NO_ANSWER, lost: code === 'HOST_TIMEOUT' || code === 'REQUEST_FAILED' };
    }
  };

  const state = async (method: 'GET' | 'POST', path: string, body?: unknown, invalid?: string): Promise<Result<State>> => {
    const answer = await call(method, path, body, invalid);
    if (!answer.ok) return answer;
    const value = stateOf(answer.value);
    return value ? { ok: true, value } : { ok: false, code: 'badAnswer', message: BAD_ANSWER, lost: false };
  };

  const worded = (answer: Result<State>, messages: Record<string, string>): Result<State> => (
    answer.ok || !Object.hasOwn(messages, answer.code) ? answer : { ...answer, message: messages[answer.code]! }
  );

  return {
    state: () => state('GET', '/state'),
    add: (link: string, name: string) => state('POST', '/machines/add', { link, ...(name ? { name } : {}) }, `Check the link and the name. ${BAD_NAME}`),
    remove: async (id: string) => worded(await state('POST', '/machines/remove', { id }), { thisMachine: THIS_MACHINE }),
    addApp: async (key: string, name: string) => worded(await state('POST', '/machines/add-app', { key }), ADD_APP_MESSAGES(name)),
    show: async (key: string, name: string) => worded(await state('POST', '/machines/show', { key }), ADD_APP_MESSAGES(name)),
    install: async (id: string, name: string) => worded(await state('POST', '/machines/install', { id }), COPY_MESSAGES(name)),
    takeOver: async (id: string, name: string) => worded(await state('POST', '/machines/take-over', { id }), COPY_MESSAGES(name)),
    manageHere: async () => worded(await state('POST', '/manage-here', {}), MANAGE_HERE_MESSAGES),
    rename: async (id: string, name: string) => worded(await state('POST', '/machines/rename', { id, name }, BAD_NAME), { notRenamable: FROM_REMOTE }),
    parent: (id: string) => state('POST', '/parent', { id }),
    follow: (machineId: string, category: CategoryId, on: boolean) => state('POST', '/follow', { machineId, category, on }),
    keepDifferent: (machineId: string, rowId: string, on: boolean) => state('POST', '/keep-different', { machineId, rowId, on }),
    refresh: () => state('POST', '/refresh', {}),
    seen: () => state('POST', '/seen', {}),
    tab: async (tab: TabId): Promise<Result<TabPayload>> => {
      const answer = await call('GET', `/tabs/${tab}`);
      if (!answer.ok) return answer;
      const value = tabOf(tab, answer.value);
      return value ? { ok: true, value } : { ok: false, code: 'badAnswer', message: BAD_ANSWER, lost: false };
    },
    harnessDiff: async (machineId: string, file: ToolId): Promise<Result<Extract<HarnessDiff, { ok: true }>>> => {
      const answer = await call('POST', '/tabs/harness/diff', { machineId, file });
      if (!answer.ok) return answer;
      const raw = answer.value;
      const side = (value: unknown, id: string): FileSide => {
        const entry = recordOf(value);
        return { machineId: typeof entry.machineId === 'string' ? entry.machineId : id, text: typeof entry.text === 'string' ? entry.text : null, tooLarge: entry.tooLarge === true };
      };
      const lines = listOf(raw.lines).filter((entry) => (entry.kind === 'same' || entry.kind === 'removed' || entry.kind === 'added') && typeof entry.text === 'string') as unknown as DiffLine[];
      return { ok: true, value: { ok: true, file, parent: side(raw.parent, ''), machine: side(raw.machine, machineId), lines, truncated: raw.truncated === true } };
    },
    extension: async (route: 'copy' | 'update', body: { extensionId: string; from?: string; to: string }): Promise<Result<{ text: string }>> => {
      const answer = await call('POST', `/extensions/${route}`, body);
      if (!answer.ok) return answer;
      return { ok: true, value: { text: textOf(answer.value.text) ?? '' } };
    },
    separateWindows: (on: boolean) => state('POST', '/separate-windows', { on }),
    apply: async (items: readonly ApplyItem[]): Promise<Result<{ results: ApplyResult[]; state: State }>> => {
      const answer = await call('POST', '/apply', { items });
      if (!answer.ok) return answer;
      const value = stateOf(answer.value);
      const results = answer.value.results;
      if (!value || !Array.isArray(results)) return { ok: false, code: 'badAnswer', message: BAD_ANSWER, lost: true };
      return { ok: true, value: { results: results.filter((result): result is ApplyResult => isRecord(result) && typeof result.rowId === 'string' && typeof result.to === 'string' && typeof result.result === 'string'), state: value } };
    },
  };
};

export type Client = ReturnType<typeof createClient>;
