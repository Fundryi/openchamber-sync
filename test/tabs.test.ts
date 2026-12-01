import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import type { ExtensionInfo } from '../src/shared/tabs.ts';
import { createInventory, harnessOf, packFolder, parseJsonc } from '../src/service/inventory.ts';
import type { HostAccess } from '../src/service/inventory.ts';
import { createPeer } from '../src/service/peer.ts';
import { looksSecret, maskLines } from '../src/service/scrub.ts';
import { compareRows, createTabs, lineDiff } from '../src/service/tabs.ts';
import type { TabMachine, TabsDeps } from '../src/service/tabs.ts';

const SECRETS = [
  'sk-fake-provider-key-0000000000',
  'sk-fake-model-key-1111111111',
  'Bearer fake-model-header-2222222222',
  'fake-mcp-env-value-Zx8Kq2LmN9pR4tVw7yB3',
  'Bearer fake-mcp-auth-3333333333',
  'fake-plugin-option-Qw3Er5Ty7Ui9Op1As2Df',
  'ghp_fakeGithubToken4444444444',
  'fake-link-setting-Hj6Kl8Mn0Bv2Cx4Za6Sd',
  'sk-fake-claude-env-5555555555',
  'fake-codex-bearer-Pq9Wo8Ie7Ru6Ty5Lk4Jh',
  'sk-fake-instruction-line-6666666666',
  'fake-oauth-client-secret-Mn3Bv5Cx7Za9Sd1Fg',
];
const LOCAL_PATHS = ['C:\\Users\\someone', '/home/someone', 'D:\\private'];

const tempDir = async (t: TestContext): Promise<string> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ss-tabs-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
};

const assertClean = (value: unknown): void => {
  const text = JSON.stringify(value);
  for (const secret of SECRETS) {
    const needle = secret.replace(/^Bearer /, '');
    assert.ok(!text.includes(needle), `leaked ${needle}`);
  }
  for (const local of LOCAL_PATHS) assert.ok(!text.includes(local.replace(/\\/g, '\\\\')) && !text.includes(local), `leaked path ${local}`);
};

const HOST: Record<string, unknown> = {
  '/health': { status: 'ok', serverId: 'srv-1' },
  '/api/guests': {
    guests: [
      { id: 'notes', name: 'Notes', source: 'git', version: '1.2.0', enabled: true, path: 'C:\\Users\\someone\\.config\\openchamber\\extensions\\notes', origin: { url: 'https://github.com/example/notes', ref: 'v1' }, capabilities: { requested: ['service', 'network'], granted: ['service', 'network'] }, storageId: 'storage-id-1', toolLinkSettings: { token: 'fake-link-setting-Hj6Kl8Mn0Bv2Cx4Za6Sd' }, service: { socketBindings: [{ id: 's', resolved: '/home/someone/sock' }] }, integration: { settings: [{ id: 'key', secret: true }] } },
      { id: 'private', name: 'Private', source: 'git', version: '0.1.0', enabled: false, path: '/home/someone/ext', origin: { url: 'https://user:ghp_fakeGithubToken4444444444@github.com/example/private' }, capabilities: { requested: [], granted: [] } },
      { id: 'local-tool', name: 'Local tool', source: 'path', enabled: true, path: 'D:\\private\\tool', capabilities: { requested: ['service'], granted: [] } },
      { id: 'builtin', name: 'Built in', source: 'bundled', enabled: true, capabilities: { requested: [], granted: [] } },
    ],
    opencodePlugins: { globalConfigPath: '/home/someone/.config/opencode/opencode.json' },
  },
  '/api/provider': { location: { directory: '/home/someone/project' }, data: [{ id: 'acme', name: 'Acme AI', integrationID: 'acme', settings: { apiKey: 'sk-fake-provider-key-0000000000', baseURL: 'https://api.example.test/v1?key=x' }, headers: { Authorization: 'Bearer fake-model-header-2222222222' } }, { id: 'other', name: 'Other', settings: { apiKey: 'sk-fake-provider-key-0000000000' } }] },
  '/api/model': { location: { directory: '/home/someone/project' }, data: [
    { id: 'acme/large', modelID: 'large', providerID: 'acme', enabled: true, settings: { apiKey: 'sk-fake-model-key-1111111111' }, headers: { 'X-Key': 'Bearer fake-model-header-2222222222' }, variants: [] },
    { id: 'acme/small', modelID: 'small', providerID: 'acme', enabled: true, settings: { apiKey: 'sk-fake-model-key-1111111111' } },
    { id: 'acme/off', modelID: 'off', providerID: 'acme', enabled: false },
  ] },
  '/api/integration': { data: [{ id: 'acme', name: 'Acme', connections: [{ type: 'credential', id: 'cred-1', label: 'alice@example.test', method: 'api' }], methods: [{ form: [{ key: 'apiKey' }] }] }] },
  '/api/agent': { data: [{ id: 'build', name: 'build', hidden: false, system: 'key sk-fake-instruction-line-6666666666', request: { headers: { Authorization: 'Bearer fake-mcp-auth-3333333333' } } }, { id: 'secret-agent', name: 'helper', hidden: true }] },
  '/api/mcp': { data: [{ name: 'docs', status: { status: 'connected' } }, { name: 'broken', status: { status: 'failed', error: 'token fake-mcp-env-value-Zx8Kq2LmN9pR4tVw7yB3 rejected' } }] },
  '/api/config/mcp': [{ name: 'docs', environment: { TOKEN: 'fake-mcp-env-value-Zx8Kq2LmN9pR4tVw7yB3' }, headers: { Authorization: 'Bearer fake-mcp-auth-3333333333' } }],
  '/api/source-control/instances': { instances: [{ provider: 'github', instance: 'github.com', instanceSshUrl: 'git@github.com' }] },
  '/api/source-control/github/auth/accounts?instance=github.com': { accounts: [{ id: 'a1', credentialId: 'cred-xyz', current: true, user: { username: 'alice', email: 'alice@example.test', avatarUrl: 'https://avatars.example.test/u/1?token=abc' }, scope: 'repo' }, { id: 'a2', user: { username: 'bob' } }] },
  '/api/git/identities': [{ id: 'g1', name: 'Work', userName: 'Alice', userEmail: 'alice@example.test', transport: 'ssh', sshKey: '/home/someone/.ssh/id_ed25519', signingKey: 'ghp_fakeGithubToken4444444444', sshCredentialId: 'x' }],
  '/api/tracker/providers': { providers: [{ id: 'linear', name: 'Linear' }] },
  '/api/tracker/linear/auth/status': { connected: true, account: { id: 'acc', name: 'alice' }, accounts: [{ id: 'acc', name: 'alice', authorizedAt: 1 }] },
};

const hostFetch = (seen: string[], bearer = 'host-bearer'): typeof fetch => async (input, init) => {
  const url = new URL(String(input));
  const route = `${url.pathname}${url.search}`;
  seen.push(route);
  if (url.hostname !== '127.0.0.1') throw new Error('not loopback');
  if (route !== '/health' && new Headers(init?.headers).get('authorization') !== `Bearer ${bearer}`) return new Response('{}', { status: 401 });
  if (!(route in HOST)) return Response.json({ error: 'nope' }, { status: 404 });
  return Response.json(HOST[route]);
};

const fixtureHome = async (t: TestContext): Promise<string> => {
  const home = await tempDir(t);
  await fs.mkdir(path.join(home, '.claude'), { recursive: true });
  await fs.writeFile(path.join(home, '.claude', 'settings.json'), JSON.stringify({
    model: 'opus',
    theme: 'dark',
    alwaysThinkingEnabled: true,
    env: { ANTHROPIC_API_KEY: 'sk-fake-claude-env-5555555555' },
    apiKeyHelper: '/home/someone/bin/key sk-fake-claude-env-5555555555',
    hooks: { Stop: [{ command: 'notify sk-fake-claude-env-5555555555' }] },
    statusLine: { command: 'C:\\Users\\someone\\status.cmd' },
    permissions: { defaultMode: 'acceptEdits', additionalDirectories: ['D:\\private'] },
    enabledPlugins: { 'superpowers@claude-plugins-official': true, 'old@market': false },
    extraKnownMarketplaces: { team: { source: { source: 'github', repo: 'example/marketplace' } }, mine: { source: { source: 'directory', path: 'D:\\private\\market' } } },
  }));
  await fs.writeFile(path.join(home, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'alice@example.test' }, mcpServers: { context7: { env: { KEY: 'fake-mcp-env-value-Zx8Kq2LmN9pR4tVw7yB3' } } }, projects: { 'C:\\Users\\someone\\code': { trust: true } } }));
  await fs.writeFile(path.join(home, '.claude', 'CLAUDE.md'), 'Use plain words.\nMy key is sk-fake-instruction-line-6666666666\nNever push.\n');
  await fs.mkdir(path.join(home, '.codex'), { recursive: true });
  await fs.writeFile(path.join(home, '.codex', 'config.toml'), [
    'model = "gpt-large"',
    'model_reasoning_effort = "high"',
    'notify = ["C:\\\\Users\\\\someone\\\\notify.exe"]',
    '[tui]',
    'theme = "night"',
    '[model_providers.custom]',
    'experimental_bearer_token = "fake-codex-bearer-Pq9Wo8Ie7Ru6Ty5Lk4Jh"',
    '[mcp_servers.docs]',
    'command = "/home/someone/bin/docs"',
    'env = { TOKEN = "fake-mcp-env-value-Zx8Kq2LmN9pR4tVw7yB3" }',
    '[mcp_servers.docs.oauth]',
    'client_secret = "fake-oauth-client-secret-Mn3Bv5Cx7Za9Sd1Fg"',
    '[plugins."tools@market"]',
    'enabled = true',
    '[projects."D:\\\\private\\\\repo"]',
    'trust_level = "trusted"',
  ].join('\n'));
  await fs.writeFile(path.join(home, '.codex', 'AGENTS.md'), 'Be brief.\n');
  await fs.mkdir(path.join(home, '.config', 'opencode'), { recursive: true });
  await fs.writeFile(path.join(home, '.config', 'opencode', 'opencode.jsonc'), `{
    // comment with sk-fake-provider-key-0000000000
    "model": "acme/large",
    "default_agent": "build", /* block */
    "compaction": { "auto": true },
    "providers": { "acme": { "settings": { "apiKey": "sk-fake-provider-key-0000000000" }, "headers": { "Authorization": "Bearer fake-model-header-2222222222" } } },
    "plugins": [["@example/opencode-plugin@1.0.0", { "token": "fake-plugin-option-Qw3Er5Ty7Ui9Op1As2Df" }], "file:///home/someone/plugins/mine.ts", "plain-plugin"],
    "mcp": { "servers": { "search": { "url": "https://mcp.example.test/?key=abc", "headers": { "Authorization": "Bearer fake-mcp-auth-3333333333" }, "environment": { "K": "fake-mcp-env-value-Zx8Kq2LmN9pR4tVw7yB3" } } } },
    "shell": "C:\\\\Users\\\\someone\\\\pwsh.exe",
  }`);
  await fs.writeFile(path.join(home, '.config', 'opencode', 'cli.json'), JSON.stringify({ theme: 'flexoki' }));
  return home;
};

test('the secret scrubber hides keys, tokens and URL secrets but keeps model ids, package names and plain text', () => {
  for (const secret of SECRETS) assert.ok(looksSecret(secret), secret);
  for (const secret of ['https://user:pw@example.test/x', 'https://example.test/x?token=abc', 'apiKey: hunter2xx', 'Zx8Kq2LmN9pR4tVw7yB3cD6fH1jS5uA0']) assert.ok(looksSecret(secret), secret);
  for (const plain of ['claude-opus-4-5-20251101', 'gpt-5.1-codex-max', '@opencode-ai/plugin@1.2.3', 'openrouter/anthropic/claude-sonnet-4.5', 'fireworks-ai/accounts/fireworks/models/kimi-k2-instruct-0905', 'alice@example.test', 'Use plain words. Never push without asking.', 'qwen3-coder-480b-a35b-instruct']) assert.ok(!looksSecret(plain), plain);
  assert.equal(maskLines('one\npassword = hunter2xyz\nthree'), 'one\n(hidden line)\nthree');
});

test('extension, account and provider summaries are built on the machine itself and carry no keys, headers, env values, options or paths', async (t) => {
  const dir = await tempDir(t);
  await fs.mkdir(path.join(dir, 'run'));
  await fs.writeFile(path.join(dir, 'run', 'openchamber-47999.json'), '{}');
  const seen: string[] = [];
  const inventory = createInventory({ instanceDir: dir, home: dir, env: {}, fetch: hostFetch(seen), log: () => {} });
  const access: HostAccess = { bearer: 'host-bearer', serverId: 'srv-1' };
  const extensions = await inventory.extensions(access);
  assert.ok(extensions.ok);
  assertClean(extensions);
  assert.deepEqual(extensions.extensions.map((entry) => [entry.id, entry.source, entry.gitUrl ?? null, entry.enabled]), [['notes', 'git', 'https://github.com/example/notes', true], ['private', 'git', null, false], ['local-tool', 'folder', null, true]]);
  assert.equal(extensions.extensions[0]!.ref, 'v1');
  assert.ok(!JSON.stringify(extensions).includes('storage-id-1'));
  const accounts = await inventory.accounts(access);
  assert.ok(accounts.ok);
  assertClean(accounts);
  assert.ok(!seen.includes('/api/config/mcp'), 'MCP config with secrets is never read');
  const section = (id: string) => accounts.sections.find((entry) => entry.id === id)!.rows;
  assert.deepEqual(section('codeHosts').map((row) => row.text), ['2 accounts: alice (active), bob']);
  assert.deepEqual(section('gitIdentities').map((row) => row.text), ['Alice · alice@example.test · ssh']);
  assert.deepEqual(section('trackers').map((row) => row.text), ['connected']);
  assert.deepEqual(section('providers').map((row) => [row.key, row.text, row.models]), [['acme', 'connected · 2 models', ['large', 'small']], ['other', 'not connected · 0 models', []]]);
  assert.deepEqual(section('agents').map((row) => [row.label, row.text]), [['build', 'shown'], ['helper', 'hidden']]);
  assert.deepEqual(section('mcp').map((row) => [row.label, row.text]), [['docs', 'connected'], ['broken', 'failed']]);
  assert.ok(!JSON.stringify(accounts).includes('cred-'));
  assert.ok(!JSON.stringify(accounts).includes('avatars'));
  const partial = createInventory({ instanceDir: dir, home: dir, env: {}, fetch: async (input, init) => (String(input).includes('/api/agent') ? new Response('{}', { status: 503 }) : hostFetch([])(input, init)), log: () => {} });
  const some = await partial.accounts(access);
  assert.ok(some.ok && !some.sections.some((entry) => entry.id === 'agents') && some.sections.some((entry) => entry.id === 'mcp'));
  const silent = createInventory({ instanceDir: dir, home: dir, env: {}, fetch: async () => {
    throw new TypeError('fetch failed');
  }, log: () => {} });
  assert.equal((await silent.accounts({ bearer: 'host-bearer', port: 47999 })).ok, false);
  const wrong = createInventory({ instanceDir: dir, home: dir, env: {}, fetch: hostFetch([]), log: () => {} });
  assert.deepEqual(await wrong.extensions({ bearer: 'host-bearer', serverId: 'another-server' }), { ok: false, code: 'noHost', text: 'Settings Sync could not reach OpenChamber on its own machine.' });
});

test('coding tool summaries keep only allowlisted settings, plugin names and MCP names, and mask secret lines in instruction files', async (t) => {
  const home = await fixtureHome(t);
  const tools = await harnessOf(home, {});
  assertClean(tools);
  const tool = (id: string) => tools.find((entry) => entry.id === id)!;
  const rows = (id: string, section: string) => tool(id).sections.find((entry) => entry.id === section)!.rows.map((row) => [row.key, row.text]);
  assert.deepEqual(rows('claude', 'settings'), [['model', 'opus'], ['alwaysThinkingEnabled', 'on'], ['theme', 'dark'], ['permissions.defaultMode', 'acceptEdits']]);
  assert.deepEqual(rows('claude', 'plugins'), [['plugin:old@market', 'off'], ['plugin:superpowers@claude-plugins-official', 'on'], ['marketplace:mine', 'local: market'], ['marketplace:team', 'example/marketplace']]);
  assert.deepEqual(rows('claude', 'mcp'), [['context7', 'configured']]);
  assert.deepEqual(rows('claude', 'instructions'), [['file:claude', '4 lines']]);
  assert.deepEqual(rows('codex', 'settings'), [['model', 'gpt-large'], ['model_reasoning_effort', 'high'], ['tui.theme', 'night']]);
  assert.deepEqual(rows('codex', 'plugins'), [['plugin:tools@market', 'on']]);
  assert.deepEqual(rows('codex', 'mcp'), [['docs', 'configured']]);
  assert.deepEqual(rows('opencode', 'settings'), [['model', 'acme/large'], ['default_agent', 'build'], ['compaction.auto', 'on'], ['cli.theme', 'flexoki']]);
  assert.deepEqual(rows('opencode', 'plugins'), [['plugin:@example/opencode-plugin@1.0.0', 'listed'], ['plugin:local plugin: mine.ts', 'local'], ['plugin:plain-plugin', 'listed']]);
  assert.deepEqual(rows('opencode', 'mcp'), [['search', 'configured']]);
  const inventory = createInventory({ instanceDir: home, home, env: {}, fetch: hostFetch([]), log: () => {} });
  const file = await inventory.file('claude');
  assert.deepEqual(file, { ok: true, text: 'Use plain words.\n(hidden line)\nNever push.\n', tooLarge: false });
  assert.deepEqual(await inventory.file('opencode'), { ok: true, text: null, tooLarge: false });
  const empty = await tempDir(t);
  assert.deepEqual((await harnessOf(empty, {})).map((entry) => [entry.id, entry.installed]), [['claude', false], ['codex', false], ['opencode', false]]);
  assert.deepEqual(parseJsonc('{ "a": "// not a comment", /* x */ "b": [1, 2,], }'), { a: '// not a comment', b: [1, 2] });
});

test('the peer answers tab requests only with the claim key and never reads data for an unmanaged caller', async (t) => {
  const dir = await tempDir(t);
  await fs.mkdir(path.join(dir, 'run'));
  await fs.writeFile(path.join(dir, 'run', 'openchamber-47999.json'), '{}');
  const seen: string[] = [];
  const peer = createPeer({ instanceDir: dir, dataDir: path.join(dir, 'data'), version: '0.8.0', instanceId: () => 'x', inventory: createInventory({ instanceDir: dir, home: dir, env: {}, fetch: hostFetch(seen), log: () => {} }), log: () => {} });
  const key = 'a'.repeat(64);
  assert.deepEqual(await peer.claim({ controlId: '0123456789abcdef', controlName: 'PC', key }), { ok: true });
  assert.equal((await peer.tab({ tab: 'extensions', key: 'b'.repeat(64), bearer: 'host-bearer' }) as { code: string }).code, 'notManaged');
  assert.equal((await peer.pack({ id: 'notes', key: 'b'.repeat(64), bearer: 'host-bearer' }) as { code: string }).code, 'notManaged');
  assert.deepEqual(seen, []);
  const answer = await peer.tab({ tab: 'extensions', key, bearer: 'host-bearer' }) as { ok: boolean; extensions: ExtensionInfo[] };
  assert.equal(answer.extensions.length, 3);
  assert.equal((await peer.tab({ tab: 'accounts', key }) as { code: string }).code, 'invalid');
  assert.equal((await peer.pack({ id: 'notes', key, bearer: 'host-bearer' }) as { code: string }).code, 'notZip');
});

test('a ZIP-installed extension is packed from OpenChamber\'s own extension folder only, as regular files without its .git folder', async (t) => {
  const dir = await tempDir(t);
  const root = path.join(dir, 'extensions', 'zipped');
  await fs.mkdir(path.join(root, 'panel'), { recursive: true });
  await fs.mkdir(path.join(root, '.git'), { recursive: true });
  await fs.writeFile(path.join(root, 'package.json'), '{"name":"zipped"}');
  await fs.writeFile(path.join(root, 'panel', 'index.html'), '<p>hi</p>');
  await fs.writeFile(path.join(root, '.git', 'config'), 'x');
  const packed = await packFolder(root);
  assert.ok(packed.ok);
  const zip = Buffer.from(packed.zip, 'base64');
  assert.ok(zip.includes(Buffer.from('package.json')) && zip.includes(Buffer.from('panel/index.html')) && !zip.includes(Buffer.from('.git/config')));
  const outside = path.join(dir, 'elsewhere');
  await fs.mkdir(outside);
  const fetcher: typeof fetch = async (input) => {
    const route = new URL(String(input)).pathname;
    if (route === '/health') return Response.json({ serverId: 's' });
    return Response.json({ guests: [{ id: 'zipped', source: 'zip', path: root }, { id: 'moved', source: 'zip', path: outside }] });
  };
  const inventory = createInventory({ instanceDir: dir, home: dir, env: {}, fetch: fetcher, log: () => {} });
  assert.ok((await inventory.pack({ bearer: 'b', port: 1 }, 'zipped')).ok);
  assert.equal((await inventory.pack({ bearer: 'b', port: 1 }, 'moved') as { code: string }).code, 'notZip');
});

test('compare rows mark same, different, missing and extra against the parent, with model lists for providers', () => {
  const rows = compareRows({
    p: [{ key: 'a', label: 'A', text: 'x', value: 'x' }, { key: 'b', label: 'B', text: '1 model', value: 'b', models: ['m1', 'm2'] }],
    q: [{ key: 'a', label: 'A', text: 'y', value: 'y' }, { key: 'b', label: 'B', text: '1 model', value: 'c', models: ['m2', 'm3'] }, { key: 'c', label: 'C', text: 'z', value: 'z' }],
    r: undefined,
  }, ['p', 'q', 'r'], 'p', true);
  assert.deepEqual(rows.map((row) => [row.key, row.perMachine.p, row.perMachine.q, row.perMachine.r]), [
    ['a', { present: true, text: 'x', compare: 'parent' }, { present: true, text: 'y', compare: 'different' }, null],
    ['b', { present: true, text: '1 model', compare: 'parent' }, { present: true, text: '1 model', compare: 'different', models: { missing: ['m1'], extra: ['m3'] } }, null],
    ['c', { present: false, compare: 'parent' }, { present: true, text: 'z', compare: 'extra' }, null],
  ]);
  const { lines } = lineDiff(['a', 'b', 'c'], ['a', 'x', 'c', 'd']);
  assert.deepEqual(lines.map((line) => `${line.kind[0]}${line.text}`), ['sa', 'rb', 'ax', 'sc', 'ad']);
});

const notes = (extra: Partial<ExtensionInfo> = {}): ExtensionInfo => ({ id: 'notes', name: 'Notes', version: '1.2.0', enabled: true, source: 'git', gitUrl: 'https://github.com/example/notes', requested: ['service'], granted: ['service'], ...extra });

const tabWorld = (lists: Record<string, ExtensionInfo[] | 'hang'>, options: { waitMs?: number } = {}) => {
  const calls: { url: string; method: string; body?: string }[] = [];
  const installedOnTarget: ExtensionInfo[] = [];
  let hangRelease: () => void = () => {};
  const hang = new Promise<void>((resolve) => {
    hangRelease = resolve;
  });
  const machines: TabMachine[] = Object.keys(lists).map((id) => ({ id, name: id.toUpperCase(), local: false, ready: true }));
  const deps: TabsDeps = {
    machines: () => machines,
    parentId: () => 'p',
    inventory: createInventory({ instanceDir: os.tmpdir(), home: os.tmpdir(), env: {}, log: () => {} }),
    localAccess: () => undefined,
    remote: async (id, route, payload) => {
      const list = lists[id];
      if (list === 'hang') {
        await hang;
        return { ok: true, body: { ok: true, extensions: [notes()] } };
      }
      if (route === '/peer/tab') return { ok: true, body: { ok: true, extensions: id === 'q' ? [...list!, ...installedOnTarget] : list } };
      if (route === '/peer/pack') return { ok: true, body: { ok: true, zip: Buffer.from(`zip of ${String(payload.id)}`).toString('base64'), bytes: 10 } };
      return { ok: false, text: 'no' };
    },
    target: async (id) => ({ id, name: id.toUpperCase(), url: `http://${id}.example.test:3000`, bearer: `token-${id}` }),
    fetch: async (input, init) => {
      calls.push({ url: String(input), method: init?.method ?? 'GET', ...(typeof init?.body === 'string' ? { body: init.body } : {}) });
      if (String(input).endsWith('/api/guests') || String(input).endsWith('/api/guests/upload')) {
        const source = (lists.p as ExtensionInfo[])[0]!;
        installedOnTarget.push({ ...source, granted: [], enabled: true });
        return Response.json({ guest: { id: source.id } }, { status: 201 });
      }
      return Response.json({ ok: true });
    },
    now: () => 1000,
    log: () => {},
    ...(options.waitMs ? { waitMs: options.waitMs } : {}),
  };
  return { tabs: createTabs(deps), calls, release: () => hangRelease() };
};

test('copying an extension installs it from its public Git address or as a ZIP without replace, then matches on/off and approvals', async () => {
  const git = tabWorld({ p: [notes({ enabled: false })], q: [] });
  let tab = await git.tabs.extensions();
  assert.deepEqual(tab.extensions[0]!.actions.q, { kind: 'copy', from: 'p', to: 'q', approvals: ['run its own local service with your user rights'], text: 'This installs Notes on Q and approves: run its own local service with your user rights.' });
  const copied = await git.tabs.copy('notes', 'p', 'q');
  assert.deepEqual(copied, { ok: true, text: 'Installed Notes on Q and approved it; it is off there, as on P.' });
  assert.deepEqual(git.calls.map((call) => `${call.method} ${call.url} ${call.body ?? ''}`), [
    'POST http://q.example.test:3000/api/guests {"url":"https://github.com/example/notes"}',
    'PUT http://q.example.test:3000/api/guests/notes/enabled {"enabled":false}',
    'PUT http://q.example.test:3000/api/guests/notes/capabilities {"granted":["service"]}',
  ]);
  const zip = tabWorld({ p: [notes({ source: 'zip', gitUrl: undefined, requested: ['service'], granted: [] })], q: [] });
  assert.deepEqual(await zip.tabs.copy('notes', 'p', 'q'), { ok: true, text: 'Installed Notes on Q.' });
  assert.deepEqual(zip.calls.map((call) => `${call.method} ${call.url}`), ['POST http://q.example.test:3000/api/guests/upload']);
  tab = await zip.tabs.extensions();
  assert.equal(tab.extensions[0]!.actions.q, undefined);
});

test('copy never overwrites an extension the target already has, refuses folder installs, and offers Update only for Git installs', async () => {
  const exists = tabWorld({ p: [notes({ version: '1.3.0' })], q: [notes({ version: '1.2.0', enabled: false })] });
  assert.deepEqual(await exists.tabs.copy('notes', 'p', 'q'), { ok: false, code: 'exists', text: 'Notes is already on Q. Settings Sync never replaces an extension, because that erases its saved data there.' });
  assert.equal(exists.calls.length, 0);
  const tab = await exists.tabs.extensions();
  const cell = tab.extensions[0]!.perMachine.q as { compare: string; enabled: boolean };
  assert.deepEqual([cell.compare, cell.enabled], ['older', false]);
  assert.deepEqual(tab.extensions[0]!.actions.q, { kind: 'update', to: 'q', text: 'This updates Notes on Q from its Git source. Its saved data stays.' });
  assert.deepEqual(await exists.tabs.update('notes', 'q'), { ok: true, text: 'Updated Notes on Q. Its saved data stays.' });
  assert.deepEqual(exists.calls.map((call) => `${call.method} ${call.url}`), ['POST http://q.example.test:3000/api/guests/notes/update']);
  const folder = tabWorld({ p: [notes({ source: 'folder', gitUrl: undefined })], q: [] });
  assert.deepEqual((await folder.tabs.extensions()).extensions[0]!.actions.q, { kind: 'refused', from: 'p', to: 'q', text: 'Installed from a folder on P; copy it there by hand.' });
  assert.deepEqual(await folder.tabs.copy('notes', 'p', 'q'), { ok: false, code: 'folder', text: 'Installed from a folder on P; copy it there by hand.' });
  const zipOlder = tabWorld({ p: [notes({ version: '2.0.0' })], q: [notes({ version: '1.0.0', source: 'zip', gitUrl: undefined })] });
  assert.equal((await zipOlder.tabs.extensions()).extensions[0]!.actions.q, undefined);
  assert.equal((await zipOlder.tabs.update('notes', 'q')).ok, false);
  assert.equal(folder.calls.length, 0);
});

test('a tab answers within its wait even when one machine hangs, and fills that machine in on the next call', async () => {
  const world = tabWorld({ p: [notes()], q: 'hang' }, { waitMs: 150 });
  const started = Date.now();
  let tab = await world.tabs.extensions();
  assert.ok(Date.now() - started < 1_000);
  assert.deepEqual([tab.machines.p, tab.machines.q], [{ state: 'ready', at: 1000 }, { state: 'loading' }]);
  assert.equal(tab.extensions[0]!.perMachine.q, null);
  world.release();
  await new Promise((resolve) => setTimeout(resolve, 20));
  tab = await world.tabs.extensions();
  assert.deepEqual(tab.machines.q, { state: 'ready', at: 1000 });
  assert.equal((tab.extensions[0]!.perMachine.q as unknown as { compare: string }).compare, 'same');
});
