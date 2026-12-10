import { capabilityWords, TOOL_LABELS } from '../shared/coding-tools.ts';
import type { AccountSectionId, AccountsTab, Compare, CompareCell, CompareRow, DiffLine, ExtensionAction, ExtensionCell, ExtensionInfo, ExtensionRow, ExtensionsTab, FileSide, HarnessDiff, HarnessTab, MachineTab, TabAnswer, TabId, ToolId, ToolSectionId } from '../shared/tabs.ts';
import type { AccountSection, FileAnswer, HostAccess, InventoryReader, PackAnswer, SummaryRow, ToolSummary } from './inventory.ts';
import { OWN_REFUSED } from './own-auth.ts';
import { PEER_PATHS } from './peer.ts';
import { EXTENSION_ID } from './reader.ts';
import type { Failure, Target } from './reader.ts';

const TAB_WAIT_MS = 10_000;
const PEER_TAB_MS = 12_000;
const INSTALL_MS = 100_000;
const DIFF_LINES = 4_000;
const DIFF_CELLS = 4_000_000;
const MODEL_LIST = 200;

export interface TabMachine { id: string; name: string; local: boolean; ready: boolean; unavailable?: string }
export type Remote = (id: string, path: string, payload: Record<string, unknown>, timeoutMs: number) => Promise<{ ok: true; body: unknown } | { ok: false; text: string }>;

export interface TabsDeps {
  machines: () => TabMachine[];
  parentId: () => string | undefined;
  inventory: InventoryReader;
  localAccess: () => HostAccess | undefined;
  remote: Remote;
  target: (id: string) => Promise<Target | Failure>;
  fetch: typeof fetch;
  now: () => number;
  log: (message: string) => void;
  waitMs?: number;
}

type Summary = { extensions: ExtensionInfo[] } | { sections: AccountSection[] } | { tools: ToolSummary[] };
interface Cached { at: number; data: Summary }

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const SECTION_LABELS: Record<AccountSectionId, string> = {
  codeHosts: 'Code hosts and accounts',
  gitIdentities: 'Git identities',
  trackers: 'Issue trackers',
  providers: 'OpenCode providers',
  agents: 'Agents',
  mcp: 'MCP servers',
};
const TOOL_SECTION_LABELS: Record<ToolSectionId, string> = { settings: 'Settings', plugins: 'Plugins and marketplaces', mcp: 'MCP servers', instructions: 'Instruction files' };
const ACCOUNT_ORDER: readonly AccountSectionId[] = ['codeHosts', 'gitIdentities', 'trackers', 'providers', 'agents', 'mcp'];
const TOOL_ORDER: readonly ToolId[] = ['claude', 'codex', 'opencode'];
const TOOL_SECTION_ORDER: readonly ToolSectionId[] = ['settings', 'plugins', 'mcp', 'instructions'];

const compareVersions = (a: string, b: string): number => {
  const parts = (value: string) => value.split(/[.+-]/).map((part) => (/^\d+$/.test(part) ? Number(part) : part));
  const left = parts(a);
  const right = parts(b);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const x = left[index];
    const y = right[index];
    if (x === y) continue;
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (typeof x === 'number' && typeof y === 'number') return x < y ? -1 : 1;
    return String(x) < String(y) ? -1 : 1;
  }
  return 0;
};

const isSummaryRow = (value: unknown): value is SummaryRow => isRecord(value) && typeof value.key === 'string' && typeof value.label === 'string' && typeof value.text === 'string' && typeof value.value === 'string';

export const compareRows = (data: Record<string, SummaryRow[] | undefined>, order: readonly string[], parentId: string | undefined, withModels = false): CompareRow[] => {
  const parentRows = parentId === undefined || data[parentId] === undefined ? undefined : new Map(data[parentId]!.map((entry) => [entry.key, entry]));
  const byMachine = new Map<string, Map<string, SummaryRow>>();
  for (const id of order) {
    const map = new Map<string, SummaryRow>();
    for (const entry of data[id] ?? []) if (!map.has(entry.key)) map.set(entry.key, entry);
    byMachine.set(id, map);
  }
  const keys = new Map<string, string>();
  for (const id of [...(parentId ? [parentId] : []), ...order]) for (const entry of data[id] ?? []) if (!keys.has(entry.key)) keys.set(entry.key, entry.label);
  return [...keys].map(([key, label]): CompareRow => {
    const theirs = parentRows?.get(key);
    const perMachine: Record<string, CompareCell> = {};
    for (const id of order) {
      if (data[id] === undefined) {
        perMachine[id] = null;
        continue;
      }
      const own = byMachine.get(id)!.get(key);
      let compare: Compare;
      if (id === parentId) compare = 'parent';
      else if (parentRows === undefined) compare = 'noParent';
      else if (own && theirs) compare = own.value === theirs.value ? 'same' : 'different';
      else if (own) compare = 'extra';
      else compare = theirs ? 'missing' : 'same';
      if (!own) {
        perMachine[id] = { present: false, compare };
        continue;
      }
      const models = withModels && theirs && id !== parentId && own.models && theirs.models
        ? { missing: theirs.models.filter((model) => !own.models!.includes(model)).slice(0, MODEL_LIST), extra: own.models.filter((model) => !theirs.models!.includes(model)).slice(0, MODEL_LIST) }
        : undefined;
      perMachine[id] = { present: true, text: own.text, compare, ...(models && (models.missing.length > 0 || models.extra.length > 0) ? { models } : {}) };
    }
    return { key, label, perMachine };
  });
};

export const lineDiff = (left: readonly string[], right: readonly string[]): { lines: DiffLine[]; truncated: boolean } => {
  let start = 0;
  while (start < left.length && start < right.length && left[start] === right[start]) start += 1;
  let endLeft = left.length;
  let endRight = right.length;
  while (endLeft > start && endRight > start && left[endLeft - 1] === right[endRight - 1]) {
    endLeft -= 1;
    endRight -= 1;
  }
  const a = left.slice(start, endLeft);
  const b = right.slice(start, endRight);
  const middle: DiffLine[] = [];
  if (a.length * b.length <= DIFF_CELLS) {
    const width = b.length + 1;
    const table = new Uint32Array((a.length + 1) * width);
    for (let i = a.length - 1; i >= 0; i -= 1) {
      for (let j = b.length - 1; j >= 0; j -= 1) {
        table[i * width + j] = a[i] === b[j] ? table[(i + 1) * width + j + 1]! + 1 : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) {
        middle.push({ kind: 'same', text: a[i]! });
        i += 1;
        j += 1;
      } else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) {
        middle.push({ kind: 'removed', text: a[i]! });
        i += 1;
      } else {
        middle.push({ kind: 'added', text: b[j]! });
        j += 1;
      }
    }
    for (; i < a.length; i += 1) middle.push({ kind: 'removed', text: a[i]! });
    for (; j < b.length; j += 1) middle.push({ kind: 'added', text: b[j]! });
  } else {
    middle.push(...a.map((text): DiffLine => ({ kind: 'removed', text })), ...b.map((text): DiffLine => ({ kind: 'added', text })));
  }
  const lines = [
    ...left.slice(0, start).map((text): DiffLine => ({ kind: 'same', text })),
    ...middle,
    ...left.slice(endLeft).map((text): DiffLine => ({ kind: 'same', text })),
  ];
  return { lines: lines.slice(0, DIFF_LINES), truncated: lines.length > DIFF_LINES };
};

const validExtensions = (body: unknown): ExtensionInfo[] | undefined => (isRecord(body) && body.ok === true && Array.isArray(body.extensions)
  ? body.extensions.filter((entry): entry is ExtensionInfo => isRecord(entry) && typeof entry.id === 'string' && typeof entry.name === 'string' && ['git', 'zip', 'folder'].includes(String(entry.source)) && Array.isArray(entry.requested) && Array.isArray(entry.granted))
  : undefined);

const validSections = (body: unknown): AccountSection[] | undefined => (isRecord(body) && body.ok === true && Array.isArray(body.sections)
  ? body.sections.flatMap((section): AccountSection[] => (isRecord(section) && ACCOUNT_ORDER.includes(section.id as AccountSectionId) && Array.isArray(section.rows)
    ? [{ id: section.id as AccountSectionId, rows: section.rows.filter(isSummaryRow) }]
    : []))
  : undefined);

const validTools = (body: unknown): ToolSummary[] | undefined => (isRecord(body) && body.ok === true && Array.isArray(body.tools)
  ? body.tools.flatMap((tool): ToolSummary[] => (isRecord(tool) && TOOL_ORDER.includes(tool.id as ToolId) && Array.isArray(tool.sections)
    ? [{
      id: tool.id as ToolId,
      installed: tool.installed === true,
      sections: tool.sections.flatMap((section) => (isRecord(section) && TOOL_SECTION_ORDER.includes(section.id as ToolSectionId) && Array.isArray(section.rows) ? [{ id: section.id as ToolSectionId, rows: section.rows.filter(isSummaryRow) }] : [])),
    }]
    : []))
  : undefined);

const validFile = (body: unknown): FileAnswer | undefined => (isRecord(body) && body.ok === true && (typeof body.text === 'string' || body.text === null) ? { ok: true, text: body.text as string | null, tooLarge: body.tooLarge === true } : undefined);

const approvedOf = (info: Pick<ExtensionInfo, 'requested' | 'granted'>): boolean => info.requested.every((capability) => info.granted.includes(capability));

export const createTabs = (deps: TabsDeps) => {
  const waitMs = deps.waitMs ?? TAB_WAIT_MS;
  const cache: Record<TabId, Map<string, Cached>> = { extensions: new Map(), accounts: new Map(), harness: new Map() };
  const failures: Record<TabId, Map<string, string>> = { extensions: new Map(), accounts: new Map(), harness: new Map() };
  const inflight = new Map<string, Promise<void>>();
  const working = new Set<string>();

  const fetchSummary = async (tab: TabId, machine: TabMachine): Promise<Summary | string> => {
    if (machine.local) {
      const access = deps.localAccess();
      if (tab !== 'harness' && !access) return 'This machine\'s own OpenChamber connection is not known.';
      const answer = tab === 'harness' ? await deps.inventory.harness() : tab === 'extensions' ? await deps.inventory.extensions(access!) : await deps.inventory.accounts(access!);
      if (!answer.ok) return answer.text;
      return answer;
    }
    const answer = await deps.remote(machine.id, PEER_PATHS.tab, { tab }, PEER_TAB_MS);
    if (!answer.ok) return answer.text;
    const extensions = tab === 'extensions' ? validExtensions(answer.body) : undefined;
    const sections = tab === 'accounts' ? validSections(answer.body) : undefined;
    const tools = tab === 'harness' ? validTools(answer.body) : undefined;
    if (extensions) return { extensions };
    if (sections) return { sections };
    if (tools) return { tools };
    return isRecord(answer.body) && typeof answer.body.text === 'string' ? `${machine.name}: ${answer.body.text}` : `Settings Sync on ${machine.name} did not send this list.`;
  };

  const load = (tab: TabId, machine: TabMachine): Promise<void> => {
    const key = `${tab}|${machine.id}`;
    const running = inflight.get(key);
    if (running) return running;
    const run = fetchSummary(tab, machine).then((result) => {
      if (typeof result === 'string') failures[tab].set(machine.id, result);
      else {
        cache[tab].set(machine.id, { at: deps.now(), data: result });
        failures[tab].delete(machine.id);
      }
    }, (error: unknown) => {
      deps.log(`reading the ${tab} of ${machine.id}: ${messageOf(error)}`);
      failures[tab].set(machine.id, `Settings Sync could not read ${machine.name}.`);
    }).finally(() => inflight.delete(key));
    inflight.set(key, run);
    return run;
  };

  const gather = async (tab: TabId): Promise<{ machines: TabMachine[]; views: Record<string, MachineTab>; data: Record<string, Summary | undefined> }> => {
    const machines = deps.machines();
    const ready = machines.filter((machine) => machine.ready);
    const loads = ready.map((machine) => load(tab, machine));
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([Promise.allSettled(loads), new Promise<void>((resolve) => {
      timer = setTimeout(resolve, waitMs);
      timer.unref?.();
    })]);
    clearTimeout(timer);
    const views: Record<string, MachineTab> = {};
    const data: Record<string, Summary | undefined> = {};
    for (const machine of machines) {
      const cached = machine.ready ? cache[tab].get(machine.id) : undefined;
      data[machine.id] = cached?.data;
      if (!machine.ready) views[machine.id] = { state: 'unavailable', text: machine.unavailable ?? `${machine.name} cannot be read right now.` };
      else if (cached) views[machine.id] = { state: 'ready', at: cached.at };
      else if (failures[tab].has(machine.id) && !inflight.has(`${tab}|${machine.id}`)) views[machine.id] = { state: 'unavailable', text: failures[tab].get(machine.id)! };
      else views[machine.id] = { state: 'loading' };
    }
    return { machines, views, data };
  };

  const extensions = async (): Promise<ExtensionsTab> => {
    const { machines, views, data } = await gather('extensions');
    const lists: Record<string, ExtensionInfo[] | undefined> = Object.fromEntries(machines.map((machine) => [machine.id, (data[machine.id] as { extensions: ExtensionInfo[] } | undefined)?.extensions]));
    const parentId = deps.parentId();
    const parentList = parentId === undefined ? undefined : lists[parentId];
    const names = new Map<string, string>();
    const order = parentId ? [parentId, ...machines.map((machine) => machine.id).filter((id) => id !== parentId)] : machines.map((machine) => machine.id);
    for (const id of order) for (const info of lists[id] ?? []) if (!names.has(info.id)) names.set(info.id, info.name);
    const nameOf = (id: string): string => machines.find((machine) => machine.id === id)?.name ?? 'that machine';
    const rows: ExtensionRow[] = [...names].map(([id, name]) => {
      const perMachine: Record<string, ExtensionCell> = {};
      const actions: Record<string, ExtensionAction> = {};
      const parentInfo = parentList?.find((info) => info.id === id);
      const holders = order.flatMap((machineId) => {
        const info = lists[machineId]?.find((entry) => entry.id === id);
        return info ? [{ machineId, info }] : [];
      });
      const newest = holders.map((holder) => holder.info.version).filter((version): version is string => version !== undefined).sort(compareVersions).at(-1);
      for (const machine of machines) {
        const list = lists[machine.id];
        if (list === undefined) {
          perMachine[machine.id] = null;
          continue;
        }
        const info = list.find((entry) => entry.id === id);
        if (!info) {
          perMachine[machine.id] = { present: false };
          if (id === EXTENSION_ID) continue;
          const source = holders.find((holder) => holder.info.source !== 'folder') ?? holders[0];
          if (!source) continue;
          if (source.info.source === 'folder') {
            actions[machine.id] = { kind: 'refused', from: source.machineId, to: machine.id, text: `Installed from a folder on ${nameOf(source.machineId)}; copy it there by hand.` };
            continue;
          }
          const approvals = approvedOf(source.info) ? capabilityWords(source.info.requested) : [];
          actions[machine.id] = {
            kind: 'copy',
            from: source.machineId,
            to: machine.id,
            approvals,
            text: approvals.length > 0 ? `This installs ${source.info.name} on ${machine.name} and approves: ${approvals.join(', ')}.` : `This installs ${source.info.name} on ${machine.name}.`,
          };
          continue;
        }
        let compare: 'parent' | 'same' | 'older' | 'newer' | 'different' | 'noParent';
        if (machine.id === parentId) compare = 'parent';
        else if (!parentList) compare = 'noParent';
        else if (!parentInfo) compare = 'different';
        else if (info.version && parentInfo.version) {
          const order = compareVersions(info.version, parentInfo.version);
          compare = order === 0 ? 'same' : order < 0 ? 'older' : 'newer';
        } else compare = info.version === parentInfo.version ? 'same' : 'different';
        perMachine[machine.id] = { ...info, present: true, approved: approvedOf(info), compare };
        if (id !== EXTENSION_ID && info.source === 'git' && info.version && newest && compareVersions(info.version, newest) < 0) {
          actions[machine.id] = { kind: 'update', to: machine.id, text: `This updates ${info.name} on ${machine.name} from its Git source. Its saved data stays.` };
        }
      }
      return { id, name, self: id === EXTENSION_ID, perMachine, actions };
    });
    return { ok: true, ...(parentId ? { parentId } : {}), machines: views, extensions: rows };
  };

  const accounts = async (): Promise<AccountsTab> => {
    const { machines, views, data } = await gather('accounts');
    const order = machines.map((machine) => machine.id);
    const parentId = deps.parentId();
    const sections = ACCOUNT_ORDER.map((id) => {
      const rows: Record<string, SummaryRow[] | undefined> = Object.fromEntries(order.map((machineId) => {
        const summary = data[machineId] as { sections: AccountSection[] } | undefined;
        return [machineId, summary?.sections.find((section) => section.id === id)?.rows];
      }));
      return { id, label: SECTION_LABELS[id], rows: compareRows(rows, order, parentId, id === 'providers') };
    });
    return { ok: true, ...(parentId ? { parentId } : {}), machines: views, sections };
  };

  const harness = async (): Promise<HarnessTab> => {
    const { machines, views, data } = await gather('harness');
    const order = machines.map((machine) => machine.id);
    const parentId = deps.parentId();
    const tools = TOOL_ORDER.map((toolId) => {
      const perMachine: Record<string, null | { installed: boolean }> = {};
      const toolOf = (machineId: string): ToolSummary | undefined => (data[machineId] as { tools: ToolSummary[] } | undefined)?.tools.find((tool) => tool.id === toolId);
      for (const machineId of order) {
        const summary = data[machineId];
        perMachine[machineId] = summary === undefined ? null : { installed: toolOf(machineId)?.installed === true };
      }
      const sections = TOOL_SECTION_ORDER.map((sectionId) => {
        const rows: Record<string, SummaryRow[] | undefined> = Object.fromEntries(order.map((machineId) => [machineId, data[machineId] === undefined ? undefined : toolOf(machineId)?.sections.find((section) => section.id === sectionId)?.rows ?? []]));
        const compared = compareRows(rows, order, parentId);
        return { id: sectionId, label: TOOL_SECTION_LABELS[sectionId], rows: sectionId === 'instructions' ? compared.map((entry) => ({ ...entry, file: toolId })) : compared };
      });
      return { id: toolId, label: TOOL_LABELS[toolId], perMachine, sections };
    });
    return { ok: true, ...(parentId ? { parentId } : {}), machines: views, tools };
  };

  const fileOf = async (machine: TabMachine, file: ToolId): Promise<FileSide | string> => {
    let answer: FileAnswer | undefined;
    if (machine.local) answer = await deps.inventory.file(file);
    else {
      const remote = await deps.remote(machine.id, PEER_PATHS.file, { file }, PEER_TAB_MS);
      if (!remote.ok) return remote.text;
      answer = validFile(remote.body);
    }
    if (!answer || !answer.ok) return `Settings Sync on ${machine.name} did not send the file.`;
    return { machineId: machine.id, text: answer.text, tooLarge: answer.tooLarge };
  };

  const diff = async (machineId: string, file: ToolId): Promise<HarnessDiff> => {
    const machines = deps.machines();
    const parentId = deps.parentId();
    const parent = machines.find((machine) => machine.id === parentId);
    const machine = machines.find((entry) => entry.id === machineId);
    if (!parent) return { ok: false, code: 'noParent', text: 'Choose a parent first.' };
    if (!machine) return { ok: false, code: 'invalid', text: 'That machine is not in the list any more.' };
    for (const entry of [parent, machine]) if (!entry.ready) return { ok: false, code: 'unavailable', text: entry.unavailable ?? `${entry.name} cannot be read right now.` };
    const [left, right] = await Promise.all([fileOf(parent, file), fileOf(machine, file)]);
    if (typeof left === 'string') return { ok: false, code: 'unavailable', text: left };
    if (typeof right === 'string') return { ok: false, code: 'unavailable', text: right };
    if (left.tooLarge || right.tooLarge) return { ok: false, code: 'tooLarge', text: 'The file is larger than 200 KB on one machine, too large to compare.' };
    const split = (side: FileSide): string[] => (side.text === null || side.text === '' ? [] : side.text.split('\n'));
    const { lines, truncated } = lineDiff(split(left), split(right));
    return { ok: true, file, parent: left, machine: right, lines, truncated };
  };

  const send = async (target: Target, route: string, init: RequestInit): Promise<{ status: number; body: unknown } | { status: 0; error: string }> => {
    try {
      const response = await deps.fetch(`${target.url.replace(/\/+$/, '')}${route}`, {
        ...init,
        headers: { Accept: 'application/json', Authorization: `Bearer ${target.bearer}`, ...(init.headers as Record<string, string> | undefined) },
        redirect: 'manual',
        signal: AbortSignal.timeout(INSTALL_MS),
      });
      const raw = await response.text();
      let body: unknown;
      try {
        body = JSON.parse(raw);
      } catch {
        body = undefined;
      }
      return { status: response.status, body };
    } catch (error) {
      return { status: 0, error: messageOf(error) };
    }
  };

  const freshList = async (machine: TabMachine): Promise<ExtensionInfo[] | string> => {
    await load('extensions', machine);
    const failure = failures.extensions.get(machine.id);
    if (failure) return failure;
    return (cache.extensions.get(machine.id)?.data as { extensions: ExtensionInfo[] } | undefined)?.extensions ?? `Settings Sync could not read the extensions of ${machine.name}.`;
  };

  const packOf = async (from: TabMachine, id: string): Promise<PackAnswer> => {
    if (from.local) {
      const access = deps.localAccess();
      return access ? deps.inventory.pack(access, id) : { ok: false, code: 'unavailable', text: 'This machine\'s own OpenChamber connection is not known.' };
    }
    const answer = await deps.remote(from.id, PEER_PATHS.pack, { id }, 60_000);
    if (!answer.ok) return { ok: false, code: 'unavailable', text: answer.text };
    const body = answer.body;
    if (isRecord(body) && body.ok === true && typeof body.zip === 'string') return { ok: true, zip: body.zip, bytes: Number(body.bytes) || 0 };
    return { ok: false, code: isRecord(body) && typeof body.code === 'string' ? body.code : 'failed', text: isRecord(body) && typeof body.text === 'string' ? body.text : `Settings Sync on ${from.name} could not pack the extension.` };
  };

  const refuse = (code: string, text: string): TabAnswer => ({ ok: false, code, text });
  const refusedBy = (machine: TabMachine): string => (machine.local ? OWN_REFUSED : `${machine.name} refused the saved connection. Connect it again in Settings → Remote Instances.`);

  const copyInner = async (extensionId: string, fromId: string, toId: string): Promise<TabAnswer> => {
    const machines = deps.machines();
    const from = machines.find((machine) => machine.id === fromId);
    const to = machines.find((machine) => machine.id === toId);
    if (!from || !to || from.id === to.id) return refuse('invalid', 'Pick two different machines from the list.');
    if (extensionId === EXTENSION_ID) return refuse('invalid', 'Settings Sync itself is installed with Install in the machine list.');
    for (const machine of [from, to]) if (!machine.ready) return refuse('unavailable', machine.unavailable ?? `${machine.name} cannot be read right now.`);
    const [sourceList, targetList] = await Promise.all([freshList(from), freshList(to)]);
    if (typeof sourceList === 'string') return refuse('unavailable', sourceList);
    if (typeof targetList === 'string') return refuse('unavailable', targetList);
    const source = sourceList.find((info) => info.id === extensionId);
    if (!source) return refuse('notFound', `That extension is not on ${from.name} any more.`);
    const present = targetList.find((info) => info.id === extensionId);
    if (present) return refuse('exists', `${source.name} is already on ${to.name}. Settings Sync never replaces an extension, because that erases its saved data there.`);
    if (source.source === 'folder') return refuse('folder', `Installed from a folder on ${from.name}; copy it there by hand.`);
    const target = await deps.target(to.id);
    if ('ok' in target) return refuse('unavailable', target.error);
    let installed: { status: number; body: unknown } | { status: 0; error: string };
    if (source.source === 'git') {
      if (!source.gitUrl) return refuse('installFailed', `${source.name} on ${from.name} does not come from a public https Git address, so Settings Sync does not copy it.`);
      installed = await send(target, '/api/guests', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: `${source.gitUrl}${source.ref ? `#${source.ref}` : ''}` }) });
    } else {
      const packed = await packOf(from, extensionId);
      if (!packed.ok) return refuse(packed.code === 'tooLarge' ? 'tooLarge' : 'installFailed', packed.text);
      installed = await send(target, '/api/guests/upload', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(Buffer.from(packed.zip, 'base64')) });
    }
    const code = 'error' in installed ? 'unreachable' : isRecord(installed.body) && typeof installed.body.error === 'string' ? installed.body.error : `HTTP ${installed.status}`;
    if (installed.status === 401) return refuse('refused', refusedBy(to));
    if (installed.status === 409 || code === 'already-installed' || code === 'id-taken') return refuse('exists', `${source.name} is already on ${to.name}. Settings Sync never replaces an extension, because that erases its saved data there.`);
    if (installed.status < 200 || installed.status >= 300) {
      deps.log(`copying ${extensionId} to ${to.id} failed: ${code}`);
      return refuse('installFailed', `${to.name} did not install ${source.name} (${code.slice(0, 40)}).`);
    }
    cache.extensions.delete(to.id);
    const after = await freshList(to);
    const copied = typeof after === 'string' ? undefined : after.find((info) => info.id === extensionId);
    const notes: string[] = [];
    if (!source.enabled) {
      const off = await send(target, `/api/guests/${encodeURIComponent(extensionId)}/enabled`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: false }) });
      notes.push(off.status >= 200 && off.status < 300 ? `it is off there, as on ${from.name}` : 'turn it off there by hand');
    }
    let approved = false;
    if (copied && approvedOf(source) && copied.requested.length > 0) {
      if (copied.requested.every((capability) => source.granted.includes(capability))) {
        const granted = await send(target, `/api/guests/${encodeURIComponent(extensionId)}/capabilities`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ granted: copied.requested }) });
        approved = granted.status >= 200 && granted.status < 300;
        if (!approved) notes.push(`approve it on ${to.name}`);
      } else notes.push(`it asks for more there than on ${from.name}; approve it on ${to.name}`);
    }
    cache.extensions.delete(to.id);
    await load('extensions', to);
    return { ok: true, text: `Installed ${source.name} on ${to.name}${approved ? ' and approved it' : ''}${notes.length > 0 ? `; ${notes.join('; ')}` : ''}.` };
  };

  const guarded = async (key: string, work: () => Promise<TabAnswer>): Promise<TabAnswer> => {
    if (working.has(key)) return refuse('busy', 'Settings Sync is still working on this extension. Try again in a moment.');
    working.add(key);
    try {
      return await work();
    } finally {
      working.delete(key);
    }
  };

  const copy = (extensionId: string, from: string, to: string): Promise<TabAnswer> => guarded(`${extensionId}|${to}`, () => copyInner(extensionId, from, to));

  const update = (extensionId: string, toId: string): Promise<TabAnswer> => guarded(`${extensionId}|${toId}`, async () => {
    const machines = deps.machines();
    const to = machines.find((machine) => machine.id === toId);
    if (!to) return refuse('invalid', 'That machine is not in the list any more.');
    if (!to.ready) return refuse('unavailable', to.unavailable ?? `${to.name} cannot be read right now.`);
    const list = await freshList(to);
    if (typeof list === 'string') return refuse('unavailable', list);
    const info = list.find((entry) => entry.id === extensionId);
    if (!info || info.source !== 'git' || extensionId === EXTENSION_ID) return refuse('notOffered', `Update there is only offered for an extension installed from Git on ${to.name}.`);
    const target = await deps.target(to.id);
    if ('ok' in target) return refuse('unavailable', target.error);
    const answer = await send(target, `/api/guests/${encodeURIComponent(extensionId)}/update`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    cache.extensions.delete(to.id);
    if (answer.status === 401) return refuse('refused', refusedBy(to));
    if (answer.status < 200 || answer.status >= 300) {
      const code = 'error' in answer ? 'unreachable' : isRecord(answer.body) && typeof answer.body.error === 'string' ? answer.body.error : `HTTP ${answer.status}`;
      return refuse('updateFailed', `${to.name} did not update ${info.name} (${code.slice(0, 40)}).`);
    }
    await load('extensions', to);
    return { ok: true, text: `Updated ${info.name} on ${to.name}. Its saved data stays.` };
  });

  const forget = (id: string): void => {
    for (const tab of ['extensions', 'accounts', 'harness'] as const) {
      cache[tab].delete(id);
      failures[tab].delete(id);
    }
  };

  return { extensions, accounts, harness, diff, copy, update, forget };
};
