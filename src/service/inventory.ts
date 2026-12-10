import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse as parseToml } from 'smol-toml';
import { INSTRUCTION_FILES, TOOL_SETTINGS } from '../shared/coding-tools.ts';
import type { AccountSectionId, ExtensionInfo, ToolId, ToolSectionId } from '../shared/tabs.ts';
import { MAX_INSTRUCTION_BYTES } from '../shared/tabs.ts';
import { storedZip } from './package-zip.ts';
import { OWN_REFUSED } from './own-auth.ts';
import { baseName, isLocalPath, maskLines, scrub } from './scrub.ts';

export interface HostAccess { bearer: string; port?: number; serverId?: string; own?: true }
export interface SummaryRow { key: string; label: string; text: string; value: string; models?: string[] }
export interface AccountSection { id: AccountSectionId; rows: SummaryRow[] }
export interface ToolSummary { id: ToolId; installed: boolean; sections: { id: ToolSectionId; rows: SummaryRow[] }[] }
export type Inventory<T> = { ok: true } & T | { ok: false; code: string; text: string };
export type FileAnswer = { ok: true; text: string | null; tooLarge: boolean } | { ok: false; code: string; text: string };
export type PackAnswer = { ok: true; zip: string; bytes: number } | { ok: false; code: string; text: string };

const MAX_PACK_BYTES = 5_500_000;
const MAX_PACK_FILES = 500;
const MAX_PACK_UNCOMPRESSED = 40 * 1024 * 1024;
const MAX_CONFIG_BYTES = 8 * 1024 * 1024;
const HOST_MS = 7_000;
const PROBE_MS = 1_500;
const HOST_CACHE_MS = 5 * 60_000;
const ROW_MAX = 300;
const CAPABILITY = /^[a-zA-Z]{1,40}$/;
const NAME = /^[\w.@:/ +-]{1,120}$/;

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const hash = (value: string): string => createHash('sha256').update(value).digest('hex').slice(0, 32);
const row = (key: string, label: string, shown: string, value = shown): SummaryRow => ({ key: scrub(key, 160), label: scrub(label, 120), text: shown, value });
const cap = <T>(list: T[]): T[] => list.slice(0, ROW_MAX);
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const stripJsonc = (source: string): string => {
  let out = '';
  let index = 0;
  while (index < source.length) {
    const char = source[index]!;
    const next = source[index + 1];
    if (char === '"') {
      let end = index + 1;
      while (end < source.length && source[end] !== '"') end += source[end] === '\\' ? 2 : 1;
      out += source.slice(index, end + 1);
      index = end + 1;
    } else if (char === '/' && next === '/') {
      while (index < source.length && source[index] !== '\n') index += 1;
    } else if (char === '/' && next === '*') {
      const end = source.indexOf('*/', index + 2);
      index = end === -1 ? source.length : end + 2;
    } else {
      out += char;
      index += 1;
    }
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
};

export const parseJsonc = (source: string): unknown => JSON.parse(stripJsonc(source.replace(/^\uFEFF/, '')));

const readText = async (file: string): Promise<string | undefined> => {
  try {
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > MAX_CONFIG_BYTES) return undefined;
    return await fs.readFile(file, 'utf8');
  } catch {
    return undefined;
  }
};

const readConfig = async (file: string, kind: 'json' | 'toml'): Promise<Record<string, unknown> | undefined> => {
  const source = await readText(file);
  if (source === undefined) return undefined;
  try {
    const parsed: unknown = kind === 'toml' ? parseToml(source) : parseJsonc(source);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
};

const exists = async (dir: string): Promise<boolean> => {
  try {
    return (await fs.stat(dir)).isDirectory();
  } catch {
    return false;
  }
};

const at = (root: Record<string, unknown> | undefined, dotted: string): unknown => dotted.split('.').reduce<unknown>((value, part) => (isRecord(value) ? value[part] : undefined), root);

const valueText = (value: unknown): string | undefined => {
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string') return scrub(value);
  return undefined;
};

const versionOf = (value: unknown): string | undefined => {
  const shown = text(value);
  return /^[0-9A-Za-z.+_-]{1,40}$/.test(shown) ? shown : undefined;
};

const publicGitUrl = (value: unknown): string | undefined => {
  try {
    const url = new URL(text(value));
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return undefined;
    return url.toString().replace(/\/$/, '');
  } catch {
    return undefined;
  }
};

const extensionsOf = (catalog: unknown): ExtensionInfo[] => {
  const guests = isRecord(catalog) && Array.isArray(catalog.guests) ? catalog.guests : [];
  const list: ExtensionInfo[] = [];
  for (const guest of guests.slice(0, ROW_MAX)) {
    if (!isRecord(guest) || !NAME.test(text(guest.id)) || guest.source === 'bundled') continue;
    const source = guest.source === 'git' ? 'git' : guest.source === 'zip' ? 'zip' : guest.source === 'path' ? 'folder' : undefined;
    if (!source) continue;
    const capabilities = isRecord(guest.capabilities) ? guest.capabilities : {};
    const names = (value: unknown): string[] => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string' && CAPABILITY.test(entry)) : []);
    const origin = isRecord(guest.origin) ? guest.origin : {};
    const gitUrl = source === 'git' ? publicGitUrl(origin.url) : undefined;
    const ref = source === 'git' && typeof origin.ref === 'string' && /^[\w./-]{1,120}$/.test(origin.ref) ? origin.ref : undefined;
    const version = versionOf(guest.version);
    list.push({
      id: text(guest.id),
      name: scrub(text(guest.name) || text(guest.id), 120),
      ...(version ? { version } : {}),
      enabled: guest.enabled !== false,
      source,
      ...(gitUrl ? { gitUrl } : {}),
      ...(ref ? { ref } : {}),
      requested: names(capabilities.requested),
      granted: names(capabilities.granted),
    });
  }
  return list;
};

const loginOf = (account: unknown): string | undefined => {
  if (!isRecord(account)) return undefined;
  const user = isRecord(account.user) ? account.user : {};
  const login = text(user.username) || text(user.login) || text(user.name);
  return login ? scrub(login, 60) : undefined;
};

const hostOf = (instance: string): string => {
  try {
    return new URL(instance.includes('://') ? instance : `https://${instance}`).host;
  } catch {
    return scrub(instance, 80);
  }
};

const dataOf = (body: unknown): unknown[] => (isRecord(body) && Array.isArray(body.data) ? body.data : Array.isArray(body) ? body : []);

const providersOf = (providers: unknown, models: unknown, integrations: unknown): SummaryRow[] => {
  const connected = new Set<string>();
  for (const entry of dataOf(integrations)) {
    if (isRecord(entry) && Array.isArray(entry.connections) && entry.connections.length > 0 && typeof entry.id === 'string') connected.add(entry.id);
  }
  const modelIds = new Map<string, string[]>();
  for (const model of dataOf(models)) {
    if (!isRecord(model) || typeof model.providerID !== 'string' || model.enabled === false) continue;
    const id = text(model.modelID) || text(model.id);
    if (!id) continue;
    const list = modelIds.get(model.providerID) ?? [];
    list.push(scrub(id, 120));
    modelIds.set(model.providerID, list);
  }
  return cap(dataOf(providers).flatMap((provider): SummaryRow[] => {
    if (!isRecord(provider) || typeof provider.id !== 'string' || !NAME.test(provider.id)) return [];
    const ids = [...new Set(modelIds.get(provider.id) ?? [])].sort();
    const integration = text(provider.integrationID) || provider.id;
    const state = connected.has(integration) ? 'connected' : 'not connected';
    const shown = `${state} · ${ids.length} ${ids.length === 1 ? 'model' : 'models'}`;
    return [{ ...row(provider.id, text(provider.name) || provider.id, shown, `${state}|${ids.join(',')}`), models: ids }];
  }));
};

const agentsOf = (agents: unknown): SummaryRow[] => cap(dataOf(agents).flatMap((agent): SummaryRow[] => {
  if (!isRecord(agent)) return [];
  const name = text(agent.name) || text(agent.id);
  if (!name) return [];
  return [row(name, name, agent.hidden === true ? 'hidden' : 'shown')];
}));

const mcpOf = (servers: unknown): SummaryRow[] => cap(dataOf(servers).flatMap((server): SummaryRow[] => {
  if (!isRecord(server) || typeof server.name !== 'string') return [];
  const status = isRecord(server.status) && typeof server.status.status === 'string' ? server.status.status : 'unknown';
  return [row(server.name, server.name, ['connected', 'pending', 'disabled', 'failed', 'needs_auth'].includes(status) ? status : 'unknown')];
}));

const identitiesOf = (identities: unknown): SummaryRow[] => cap((Array.isArray(identities) ? identities : []).flatMap((identity): SummaryRow[] => {
  if (!isRecord(identity)) return [];
  const name = text(identity.name) || text(identity.userName);
  if (!name) return [];
  const parts = [text(identity.userName), text(identity.userEmail), text(identity.transport)].filter(Boolean).map((part) => scrub(part, 120));
  return [row(name, name, parts.join(' · '))];
}));

const pluginSpec = (entry: unknown): string | undefined => {
  const spec = typeof entry === 'string' ? entry : Array.isArray(entry) ? entry[0] : isRecord(entry) ? entry.package ?? entry.name ?? entry.module : undefined;
  if (typeof spec !== 'string' || !spec.trim()) return undefined;
  return isLocalPath(spec.trim()) ? `local plugin: ${baseName(spec.trim().replace(/^file:(\/\/)?/, ''))}` : scrub(spec.trim(), 160);
};

const marketplaceText = (source: unknown): string => {
  const inner = isRecord(source) && isRecord(source.source) ? source.source : source;
  if (!isRecord(inner)) return typeof inner === 'string' ? (isLocalPath(inner) ? `local: ${baseName(inner)}` : scrub(inner)) : 'configured';
  if (typeof inner.repo === 'string') return scrub(inner.repo, 160);
  if (typeof inner.url === 'string') {
    try {
      const url = new URL(inner.url);
      if (url.protocol === 'file:') return `local: ${baseName(url.pathname)}`;
      return scrub(`${url.host}${url.pathname}`, 160);
    } catch {
      return isLocalPath(inner.url) ? `local: ${baseName(inner.url)}` : 'configured';
    }
  }
  if (typeof inner.path === 'string') return `local: ${baseName(inner.path)}`;
  return 'configured';
};

const namesRows = (value: unknown): SummaryRow[] => (isRecord(value) ? cap(Object.keys(value).sort().map((name) => row(name, name, 'configured'))) : []);

const toolPaths = (home: string, env: Record<string, string | undefined>): Record<ToolId, { dir: string; instructions: string }> => {
  const claude = path.join(home, '.claude');
  const codex = env.CODEX_HOME?.trim() || path.join(home, '.codex');
  const opencode = path.join(env.XDG_CONFIG_HOME?.trim() || path.join(home, '.config'), 'opencode');
  return {
    claude: { dir: claude, instructions: path.join(claude, 'CLAUDE.md') },
    codex: { dir: codex, instructions: path.join(codex, 'AGENTS.md') },
    opencode: { dir: opencode, instructions: path.join(opencode, 'AGENTS.md') },
  };
};

const readInstruction = async (file: string): Promise<FileAnswer> => {
  try {
    const stat = await fs.stat(file);
    if (!stat.isFile()) return { ok: true, text: null, tooLarge: false };
    if (stat.size > MAX_INSTRUCTION_BYTES) return { ok: true, text: null, tooLarge: true };
    return { ok: true, text: maskLines(await fs.readFile(file, 'utf8')), tooLarge: false };
  } catch {
    return { ok: true, text: null, tooLarge: false };
  }
};

const settingsRows = (id: ToolId, sources: Record<string, Record<string, unknown> | undefined>): SummaryRow[] => TOOL_SETTINGS[id].flatMap((setting) => {
  const [head, ...rest] = setting.key.split('.');
  const value = sources[head!] !== undefined && rest.length > 0 && id === 'opencode' && head === 'cli' ? at(sources.cli, rest.join('.')) : at(sources.main, setting.key);
  const shown = valueText(value);
  return shown === undefined ? [] : [row(setting.key, setting.label, shown)];
});

export const harnessOf = async (home: string, env: Record<string, string | undefined> = {}): Promise<ToolSummary[]> => {
  const paths = toolPaths(home, env);
  const tools: ToolSummary[] = [];
  for (const id of ['claude', 'codex', 'opencode'] as const) {
    const { dir, instructions } = paths[id];
    const installed = await exists(dir);
    if (!installed) {
      tools.push({ id, installed: false, sections: [] });
      continue;
    }
    let main: Record<string, unknown> | undefined;
    let cli: Record<string, unknown> | undefined;
    let plugins: SummaryRow[] = [];
    let mcp: SummaryRow[] = [];
    if (id === 'claude') {
      main = await readConfig(path.join(dir, 'settings.json'), 'json');
      const enabled = isRecord(main?.enabledPlugins) ? main.enabledPlugins : {};
      const markets = isRecord(main?.extraKnownMarketplaces) ? main.extraKnownMarketplaces : {};
      plugins = [
        ...Object.keys(enabled).sort().map((name) => row(`plugin:${name}`, name, enabled[name] === false ? 'off' : 'on')),
        ...Object.keys(markets).sort().map((name) => row(`marketplace:${name}`, name, marketplaceText(markets[name]))),
      ];
      const state = await readConfig(path.join(home, '.claude.json'), 'json');
      mcp = namesRows(state?.mcpServers);
    } else if (id === 'codex') {
      main = await readConfig(path.join(dir, 'config.toml'), 'toml');
      const pluginTable = isRecord(main?.plugins) ? main.plugins : {};
      const markets = isRecord(main?.marketplaces) ? main.marketplaces : {};
      plugins = [
        ...Object.keys(pluginTable).sort().map((name) => {
          const entry = pluginTable[name];
          return row(`plugin:${name}`, name, isRecord(entry) && entry.enabled === false ? 'off' : 'on');
        }),
        ...Object.keys(markets).sort().map((name) => row(`marketplace:${name}`, name, marketplaceText(markets[name]))),
      ];
      mcp = namesRows(main?.mcp_servers);
    } else {
      for (const name of ['opencode.jsonc', 'opencode.json', 'config.json']) {
        main = await readConfig(path.join(dir, name), 'json');
        if (main) break;
      }
      cli = await readConfig(path.join(dir, 'cli.json'), 'json');
      const list = Array.isArray(main?.plugins) ? main.plugins : Array.isArray(main?.plugin) ? main.plugin : [];
      plugins = list.flatMap((entry) => {
        const spec = pluginSpec(entry);
        return spec ? [row(`plugin:${spec}`, spec, spec.startsWith('local plugin:') ? 'local' : 'listed')] : [];
      });
      const servers = isRecord(main?.mcp) && isRecord(main.mcp.servers) ? main.mcp.servers : main?.mcp;
      mcp = namesRows(servers);
    }
    const file = await readInstruction(instructions);
    const instructionRows = file.ok && (file.text !== null || file.tooLarge)
      ? [row(`file:${id}`, INSTRUCTION_FILES[id], file.tooLarge ? 'too large to compare' : `${file.text!.split('\n').length} lines`, file.tooLarge ? 'too-large' : hash(file.text!))]
      : [];
    tools.push({
      id,
      installed: true,
      sections: [
        { id: 'settings', rows: settingsRows(id, { main, cli }) },
        { id: 'plugins', rows: cap(plugins) },
        { id: 'mcp', rows: mcp },
        { id: 'instructions', rows: instructionRows },
      ],
    });
  }
  return tools;
};

const walk = async (root: string): Promise<{ name: string; file: string; size: number }[]> => {
  const found: { name: string; file: string; size: number }[] = [];
  const visit = async (dir: string, prefix: string): Promise<void> => {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(dir, entry.name);
      const name = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (entry.name === '.git') continue;
        await visit(file, name);
      } else if (entry.isFile()) {
        const stat = await fs.lstat(file);
        if (!stat.isFile()) continue;
        found.push({ name, file, size: stat.size });
        if (found.length > MAX_PACK_FILES) throw new Error('too many files');
      }
    }
  };
  await visit(root, '');
  return found;
};

export const packFolder = async (root: string): Promise<PackAnswer> => {
  let files;
  try {
    files = await walk(root);
  } catch (error) {
    return { ok: false, code: 'tooLarge', text: messageOf(error) === 'too many files' ? 'This extension has more files than OpenChamber accepts in a package.' : 'The extension folder could not be read.' };
  }
  const total = files.reduce((sum, entry) => sum + entry.size, 0);
  if (total > MAX_PACK_UNCOMPRESSED) return { ok: false, code: 'tooLarge', text: 'This extension is larger than OpenChamber accepts in a package.' };
  const zip = storedZip(await Promise.all(files.map(async (entry) => ({ name: entry.name, data: await fs.readFile(entry.file) }))));
  if (zip.length > MAX_PACK_BYTES) return { ok: false, code: 'tooLarge', text: 'This extension is too large to copy through Settings Sync.' };
  return { ok: true, zip: zip.toString('base64'), bytes: zip.length };
};

export interface InventoryOptions {
  instanceDir: string;
  home?: string;
  env?: Record<string, string | undefined>;
  fetch?: typeof fetch;
  ownFetch?: typeof fetch;
  now?: () => number;
  log: (message: string) => void;
}

export const createInventory = (options: InventoryOptions) => {
  const doFetch = options.fetch ?? fetch;
  const fetchFor = (access: HostAccess): typeof fetch => (access.own ? options.ownFetch ?? doFetch : doFetch);
  const refusedText = (access: HostAccess): string => (access.own ? OWN_REFUSED : 'OpenChamber on that machine refused the saved connection.');
  const now = options.now ?? Date.now;
  const home = options.home ?? os.homedir();
  const env = options.env ?? process.env;
  let found: { at: number; url: string; serverId?: string } | undefined;

  const candidates = async (): Promise<number[]> => {
    const ports = new Set<number>();
    const settings = await readConfig(path.join(options.instanceDir, 'settings.json'), 'json');
    if (typeof settings?.desktopLocalPort === 'number') ports.add(settings.desktopLocalPort);
    try {
      for (const name of await fs.readdir(path.join(options.instanceDir, 'run'))) {
        const match = /^openchamber-(\d{2,5})\.json$/.exec(name);
        if (match) ports.add(Number(match[1]));
      }
    } catch {
      return [...ports];
    }
    return [...ports].filter((port) => port > 0 && port < 65536);
  };

  const probe = async (port: number, serverId: string | undefined): Promise<boolean> => {
    try {
      const response = await doFetch(`http://127.0.0.1:${port}/health`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(PROBE_MS) });
      if (!response.ok) return false;
      const body: unknown = await response.json();
      return isRecord(body) && (serverId === undefined || body.serverId === serverId);
    } catch {
      return false;
    }
  };

  const hostUrl = async (access: HostAccess): Promise<string | undefined> => {
    if (access.port !== undefined) return (await probe(access.port, undefined)) ? `http://127.0.0.1:${access.port}` : undefined;
    if (found && now() - found.at < HOST_CACHE_MS && found.serverId === access.serverId) return found.url;
    const ports = await candidates();
    const answers = await Promise.all(ports.map((port) => probe(port, access.serverId)));
    const port = ports.find((_, index) => answers[index]);
    if (port === undefined) return undefined;
    found = { at: now(), url: `http://127.0.0.1:${port}`, ...(access.serverId === undefined ? {} : { serverId: access.serverId }) };
    return found.url;
  };

  const getJson = async (base: string, access: HostAccess, route: string, seen?: { refused: boolean }): Promise<unknown> => {
    try {
      const response = await fetchFor(access)(`${base}${route}`, { headers: { Accept: 'application/json', Authorization: `Bearer ${access.bearer}` }, redirect: 'manual', signal: AbortSignal.timeout(HOST_MS) });
      if (!response.ok) {
        if (response.status === 401 && seen) seen.refused = true;
        await response.body?.cancel().catch(() => {});
        return undefined;
      }
      return await response.json();
    } catch {
      return undefined;
    }
  };

  const noHost = { ok: false as const, code: 'noHost', text: 'Settings Sync could not reach OpenChamber on its own machine.' };

  const extensions = async (access: HostAccess): Promise<Inventory<{ extensions: ExtensionInfo[] }>> => {
    const base = await hostUrl(access);
    if (!base) return noHost;
    const seen = { refused: false };
    const catalog = await getJson(base, access, '/api/guests', seen);
    if (seen.refused) return { ok: false, code: 'refused', text: refusedText(access) };
    if (catalog === undefined) return { ok: false, code: 'failed', text: 'OpenChamber did not list its extensions.' };
    return { ok: true, extensions: extensionsOf(catalog) };
  };

  const codeHosts = async (base: string, access: HostAccess, seen: { refused: boolean }): Promise<SummaryRow[] | undefined> => {
    const listed = await getJson(base, access, '/api/source-control/instances', seen);
    if (listed === undefined) return undefined;
    const instances = isRecord(listed) && Array.isArray(listed.instances) ? listed.instances.slice(0, 20) : [];
    const rows = await Promise.all(instances.map(async (entry): Promise<SummaryRow | undefined> => {
      if (!isRecord(entry) || !NAME.test(text(entry.provider)) || !text(entry.instance)) return undefined;
      const provider = text(entry.provider);
      const instance = text(entry.instance);
      const answer = await getJson(base, access, `/api/source-control/${encodeURIComponent(provider)}/auth/accounts?instance=${encodeURIComponent(instance)}`);
      const accounts = isRecord(answer) && Array.isArray(answer.accounts) ? answer.accounts : [];
      const logins = accounts.flatMap((account) => {
        const login = loginOf(account);
        return login ? [`${login}${isRecord(account) && account.current === true ? ' (active)' : ''}`] : [];
      }).sort();
      const host = hostOf(instance);
      const shown = logins.length === 0 ? 'no account' : `${logins.length} ${logins.length === 1 ? 'account' : 'accounts'}: ${logins.join(', ')}`;
      return row(`${provider}|${host}`, `${provider} · ${host}`, shown);
    }));
    return rows.filter((entry): entry is SummaryRow => entry !== undefined);
  };

  const trackers = async (base: string, access: HostAccess, seen: { refused: boolean }): Promise<SummaryRow[] | undefined> => {
    const listed = await getJson(base, access, '/api/tracker/providers', seen);
    if (listed === undefined) return undefined;
    const providers = isRecord(listed) && Array.isArray(listed.providers) ? listed.providers.slice(0, 20) : [];
    const rows = await Promise.all(providers.map(async (provider): Promise<SummaryRow | undefined> => {
      if (!isRecord(provider) || !NAME.test(text(provider.id))) return undefined;
      const status = await getJson(base, access, `/api/tracker/${encodeURIComponent(text(provider.id))}/auth/status`);
      const shown = status === undefined ? 'unknown' : isRecord(status) && status.connected === true ? 'connected' : 'not connected';
      return row(text(provider.id), text(provider.name) || text(provider.id), shown);
    }));
    return rows.filter((entry): entry is SummaryRow => entry !== undefined);
  };

  const accounts = async (access: HostAccess): Promise<Inventory<{ sections: AccountSection[] }>> => {
    const base = await hostUrl(access);
    if (!base) return noHost;
    const seen = { refused: false };
    const [hosts, identities, trackerRows, providers, models, integrations, agents, mcp] = await Promise.all([
      codeHosts(base, access, seen),
      getJson(base, access, '/api/git/identities', seen),
      trackers(base, access, seen),
      getJson(base, access, '/api/provider', seen),
      getJson(base, access, '/api/model', seen),
      getJson(base, access, '/api/integration', seen),
      getJson(base, access, '/api/agent', seen),
      getJson(base, access, '/api/mcp', seen),
    ]);
    const sections: AccountSection[] = [
      ...(hosts === undefined ? [] : [{ id: 'codeHosts' as const, rows: hosts }]),
      ...(identities === undefined ? [] : [{ id: 'gitIdentities' as const, rows: identitiesOf(identities) }]),
      ...(trackerRows === undefined ? [] : [{ id: 'trackers' as const, rows: trackerRows }]),
      ...(providers === undefined || models === undefined || integrations === undefined ? [] : [{ id: 'providers' as const, rows: providersOf(providers, models, integrations) }]),
      ...(agents === undefined ? [] : [{ id: 'agents' as const, rows: agentsOf(agents) }]),
      ...(mcp === undefined ? [] : [{ id: 'mcp' as const, rows: mcpOf(mcp) }]),
    ];
    if (sections.length === 0) return seen.refused ? { ok: false, code: 'refused', text: refusedText(access) } : { ok: false, code: 'failed', text: 'OpenChamber on that machine did not answer these lists.' };
    return { ok: true, sections };
  };

  const harness = async (): Promise<Inventory<{ tools: ToolSummary[] }>> => ({ ok: true, tools: await harnessOf(home, env) });

  const file = async (tool: ToolId): Promise<FileAnswer> => readInstruction(toolPaths(home, env)[tool].instructions);

  const pack = async (access: HostAccess, id: string): Promise<PackAnswer> => {
    const base = await hostUrl(access);
    if (!base) return noHost;
    const seen = { refused: false };
    const catalog = await getJson(base, access, '/api/guests', seen);
    if (seen.refused) return { ok: false, code: 'refused', text: refusedText(access) };
    const guests = isRecord(catalog) && Array.isArray(catalog.guests) ? catalog.guests : [];
    const guest = guests.find((entry) => isRecord(entry) && entry.id === id);
    if (!isRecord(guest)) return { ok: false, code: 'notFound', text: 'That extension is not installed there.' };
    if (guest.source !== 'zip' || typeof guest.path !== 'string') return { ok: false, code: 'notZip', text: 'Only extensions installed from a ZIP are packed this way.' };
    const copies = path.join(options.instanceDir, 'extensions');
    let root: string;
    let allowed: string;
    try {
      root = await fs.realpath(guest.path);
      allowed = await fs.realpath(copies);
    } catch {
      return { ok: false, code: 'notFound', text: 'The extension folder could not be read.' };
    }
    const relative = path.relative(allowed, root);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return { ok: false, code: 'notZip', text: 'The extension is not in OpenChamber\'s own extension folder.' };
    try {
      return await packFolder(root);
    } catch (error) {
      options.log(`packing an extension: ${messageOf(error)}`);
      return { ok: false, code: 'failed', text: 'The extension folder could not be packed.' };
    }
  };

  const putSettings = async (access: HostAccess, changes: Record<string, unknown>): Promise<{ ok: true } | { ok: false; text: string }> => {
    const base = await hostUrl(access);
    if (!base) return { ok: false, text: noHost.text };
    try {
      const response = await fetchFor(access)(`${base}/api/config/settings`, {
        method: 'PUT',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${access.bearer}` },
        body: JSON.stringify(changes),
        redirect: 'manual',
        signal: AbortSignal.timeout(HOST_MS),
      });
      await response.body?.cancel().catch(() => {});
      if (response.status === 401) return { ok: false, text: refusedText(access) };
      return response.ok ? { ok: true } : { ok: false, text: `OpenChamber on that machine refused the change (HTTP ${response.status}).` };
    } catch {
      return { ok: false, text: 'OpenChamber on that machine did not answer.' };
    }
  };

  return { extensions, accounts, harness, file, pack, putSettings };
};

export type InventoryReader = ReturnType<typeof createInventory>;
