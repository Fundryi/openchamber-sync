import assert from 'node:assert/strict';
import { promises as fs, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { CATALOG, MACHINE_KEY_SOURCES } from '../src/shared/catalog.ts';
import { createInventory } from '../src/service/inventory.ts';
import { MACHINE_KEYS, readMachineValues, writeMachineRows } from '../src/service/machine-file.ts';
import { createPeer } from '../src/service/peer.ts';
import { hashOf } from '../src/service/differences.ts';

const registry = JSON.parse(readFileSync('node_modules/@openchamber/web/build/server/lib/settings/settings-registry.json', 'utf8')) as { fields: Record<string, { scope: string; owner?: string; secret?: boolean; computed?: boolean; derived?: boolean }> };

const tempDir = async (t: TestContext): Promise<string> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ss-machine-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
};

const FIXTURE = {
  agentWebToolEnabled: false,
  agentMemoryToolEnabled: true,
  autoDeleteAfterDays: 999,
  sessionRetentionAction: 'delete',
  isolatedSpacesIdleStop: { enabled: true, hours: 12 },
  browserProvider: 'builtin',
  homeDirectory: 'C:\\Users\\someone',
  desktopUiPassword: 'fake-ui-password-Zx8Kq2LmN9pR4tVw',
  managedRemoteTunnelToken: 'fake-tunnel-token-Qw3Er5Ty7Ui9Op1As2',
  desktopHosts: [{ id: 'h', clientToken: 'fake-client-token-Pq9Wo8Ie7Ru6Ty5Lk4', url: 'http://192.0.2.5:3000' }],
  desktopLocalPort: 47999,
  terminalShell: '/home/someone/bin/fish',
  isolatedSpacesSshHost: 'box.example.test',
  fontSize: 120,
};

const host = (dir: string, seen: { method: string; route: string; auth: string | null; body?: unknown }[], keep = true): typeof fetch => async (input, init) => {
  const url = new URL(String(input));
  seen.push({ method: init?.method ?? 'GET', route: url.pathname, auth: new Headers(init?.headers).get('authorization'), ...(typeof init?.body === 'string' ? { body: JSON.parse(init.body) } : {}) });
  if (url.pathname === '/health') return Response.json({ status: 'ok' });
  if (url.pathname === '/api/config/settings' && init?.method === 'PUT') {
    if (keep) {
      const file = path.join(dir, 'settings.json');
      const current = JSON.parse(await fs.readFile(file, 'utf8')) as Record<string, unknown>;
      await fs.writeFile(file, JSON.stringify({ ...current, ...(JSON.parse(String(init.body)) as Record<string, unknown>) }));
    }
    return Response.json({ desktopUiPassword: 'fake-ui-password-Zx8Kq2LmN9pR4tVw' });
  }
  return new Response('{}', { status: 404 });
};

test('the machine list holds only portable instance settings: no desktop-shell, secret, computed or derived key and no path, host, port, token or project name', () => {
  const machine = Object.values(CATALOG).filter((entry) => entry.scope === 'instance');
  assert.deepEqual(machine.map((entry) => entry.key), [...MACHINE_KEYS]);
  assert.ok(machine.length >= 20);
  for (const entry of machine) {
    const field = registry.fields[entry.key];
    assert.ok(field, `${entry.key} is not in the registry`);
    assert.equal(field.scope, 'instance', entry.key);
    assert.equal(field.owner, undefined, entry.key);
    assert.ok(!field.secret && !field.computed && !field.derived, entry.key);
    assert.doesNotMatch(entry.key, /path|dir|url|tunnel|project|bookmark|port|host|token|install|binary|shell|password/i);
    assert.equal(entry.category, 'machine', entry.key);
    assert.equal(entry.perSurface, false, entry.key);
    assert.match(MACHINE_KEY_SOURCES[entry.key] ?? '', /settings-registry\.json scope instance; ui\/src\/lib\/settings\/registry\.ts:\d+/, entry.key);
  }
  for (const [key, field] of Object.entries(registry.fields)) if (field.scope !== 'instance') assert.notEqual(CATALOG[key]?.scope, 'instance', key);
});

test('reading the machine settings takes only listed keys with valid values from settings.json and nothing else', async (t) => {
  const dir = await tempDir(t);
  await fs.writeFile(path.join(dir, 'settings.json'), JSON.stringify(FIXTURE));
  const values = await readMachineValues(dir);
  assert.deepEqual(Object.keys(values), [...MACHINE_KEYS]);
  assert.deepEqual(values.agentWebToolEnabled, { agentWebToolEnabled: false });
  assert.deepEqual(values.isolatedSpacesIdleStop, { isolatedSpacesIdleStop: { enabled: true, hours: 12 } });
  assert.equal(values.autoDeleteAfterDays, null);
  assert.equal(values.agentImageToolEnabled, null);
  const text = JSON.stringify(values);
  for (const leak of ['fake-ui-password', 'fake-tunnel-token', 'fake-client-token', 'someone', '47999', 'box.example.test', 'fontSize']) assert.ok(!text.includes(leak), leak);
  assert.deepEqual(await readMachineValues(await tempDir(t)), Object.fromEntries(MACHINE_KEYS.map((key) => [key, null])));
});

test('a copy sends only the listed keys to the machine\'s own settings route, checks the file before and after, and refuses a stale value', async (t) => {
  const dir = await tempDir(t);
  await fs.writeFile(path.join(dir, 'settings.json'), JSON.stringify(FIXTURE));
  const seen: { method: string; route: string; auth: string | null; body?: unknown }[] = [];
  const inventory = createInventory({ instanceDir: dir, home: dir, env: {}, fetch: host(dir, seen), log: () => {} });
  const peer = createPeer({ instanceDir: dir, dataDir: path.join(dir, 'data'), version: '0.10.0', instanceId: () => 'x', inventory, log: () => {} });
  const key = 'a'.repeat(64);
  assert.deepEqual(await peer.claim({ controlId: '0123456789abcdef', controlName: 'PC', key }), { ok: true });
  const read = await peer.read({ key });
  assert.ok(read.ok && read.rows.agentWebToolEnabled !== undefined);
  const answer = await peer.write({ key, bearer: 'host-bearer', items: [
    { rowId: 'agentWebToolEnabled', value: { agentWebToolEnabled: true }, expectHash: hashOf({ agentWebToolEnabled: false }) },
    { rowId: 'agentImageToolEnabled', value: { agentImageToolEnabled: false }, expectHash: hashOf(null) },
    { rowId: 'agentMemoryToolEnabled', value: { agentMemoryToolEnabled: false }, expectHash: hashOf(null) },
  ] });
  assert.deepEqual(answer, { ok: true, results: [{ rowId: 'agentWebToolEnabled', result: 'applied' }, { rowId: 'agentImageToolEnabled', result: 'applied' }, { rowId: 'agentMemoryToolEnabled', result: 'stale' }] });
  const puts = seen.filter((call) => call.method === 'PUT');
  assert.deepEqual(puts, [{ method: 'PUT', route: '/api/config/settings', auth: 'Bearer host-bearer', body: { agentWebToolEnabled: true, agentImageToolEnabled: false } }]);
  const file = JSON.parse(await fs.readFile(path.join(dir, 'settings.json'), 'utf8')) as Record<string, unknown>;
  assert.equal(file.desktopUiPassword, FIXTURE.desktopUiPassword);
  assert.ok(!JSON.stringify(answer).includes('fake-ui-password'));
  const noAccess = await peer.write({ key, items: [{ rowId: 'agentWebToolEnabled', value: { agentWebToolEnabled: false }, expectHash: hashOf({ agentWebToolEnabled: true }) }] });
  assert.deepEqual(noAccess, { ok: true, results: [{ rowId: 'agentWebToolEnabled', result: 'invalid', text: 'Settings Sync cannot reach OpenChamber on that machine to change its machine settings.' }] });
  assert.equal(seen.filter((call) => call.method === 'PUT').length, 1);
});

test('a value OpenChamber does not keep is reported as not taken, and a key outside the list is never sent', async (t) => {
  const dir = await tempDir(t);
  await fs.writeFile(path.join(dir, 'settings.json'), JSON.stringify(FIXTURE));
  const changes: Record<string, unknown>[] = [];
  const outcome = await writeMachineRows(dir, [
    { unit: 'agentWebToolEnabled', value: { agentWebToolEnabled: true }, expectHash: hashOf({ agentWebToolEnabled: false }) },
    { unit: 'homeDirectory', value: { homeDirectory: 'D:\\x' }, expectHash: hashOf(null) },
    { unit: 'fontSize', value: { fontSize: 100 }, expectHash: hashOf(null) },
  ], async (body) => {
    changes.push(body);
    return { ok: true };
  });
  assert.deepEqual(changes, [{ agentWebToolEnabled: true }]);
  assert.deepEqual(outcome, { written: [], stale: [], rejected: [
    { unit: 'homeDirectory', reason: 'not a machine setting Settings Sync copies' },
    { unit: 'fontSize', reason: 'not a machine setting Settings Sync copies' },
    { unit: 'agentWebToolEnabled', reason: 'OpenChamber on that machine did not keep this value' },
  ] });
});
