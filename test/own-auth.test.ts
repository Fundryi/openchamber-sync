import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { createInventory } from '../src/service/inventory.ts';
import { createOwnAuth, OWN_REFUSED } from '../src/service/own-auth.ts';

const PASSWORD = 'fake-ui-password-Zx8Kq2LmN9pR4tVw';
const OWN = 'http://127.0.0.1:47888';

const tempDir = async (t: TestContext): Promise<string> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ss-own-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
};

interface Call { url: string; auth: string | null; cookie: string | null; body?: string }

const host = (options: { password?: string; window?: string }) => {
  const calls: Call[] = [];
  let sessions = 0;
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    calls.push({ url: `${url.origin}${url.pathname}`, auth: headers.get('authorization'), cookie: headers.get('cookie'), ...(typeof init?.body === 'string' ? { body: init.body } : {}) });
    if (url.pathname === '/health') return Response.json({ status: 'ok' });
    if (url.pathname === '/auth/session') {
      if (!options.password || JSON.parse(String(init?.body)).password !== options.password) return Response.json({ error: 'Invalid credentials' }, { status: 401 });
      sessions += 1;
      return new Response('{"authenticated":true}', { headers: [['content-type', 'application/json'], ['set-cookie', `oc_ui_session_47888=s${sessions}; Path=/; HttpOnly`]] });
    }
    const bearer = headers.get('authorization')?.replace(/^Bearer /, '') ?? '';
    const cookie = headers.get('cookie') ?? '';
    const allowed = (options.window !== undefined && bearer === options.window) || (options.password ? cookie === `oc_ui_session_47888=s${sessions}` && sessions > 0 : !bearer.startsWith('oc_client_'));
    if (!allowed) return Response.json({ error: 'UI authentication required' }, { status: 401 });
    if (url.pathname === '/api/guests') return Response.json({ guests: [{ id: 'notes', name: 'Notes', source: 'zip', version: '1.0.0', enabled: true, capabilities: { requested: [], granted: [] } }] });
    if (url.pathname === '/api/config/settings') return Response.json({});
    return Response.json({ data: [] });
  };
  return { calls, fetcher, expire: () => {
    sessions += 1;
  } };
};

const settings = async (dir: string, extra: Record<string, unknown>): Promise<void> => {
  await fs.writeFile(path.join(dir, 'settings.json'), JSON.stringify({ desktopLocalPort: 47888, desktopLocalClientToken: 'oc_client_stale_from_an_older_desktop', ...extra }));
};

test('on its own machine a refused stored token falls back to a password session, signs in once and signs in again when the session ends', async (t) => {
  const dir = await tempDir(t);
  await settings(dir, { desktopUiPassword: PASSWORD });
  const fake = host({ password: PASSWORD });
  const own = createOwnAuth({ instanceDir: dir, fetch: fake.fetcher });
  const inventory = createInventory({ instanceDir: dir, home: dir, env: {}, fetch: fake.fetcher, ownFetch: own.fetch, log: () => {} });
  const access = { bearer: 'oc_client_stale_from_an_older_desktop', port: 47888, own: true as const };
  const first = await inventory.extensions(access);
  assert.ok(first.ok && first.extensions[0]!.id === 'notes');
  const logins = () => fake.calls.filter((call) => call.url.endsWith('/auth/session'));
  assert.equal(logins().length, 1);
  assert.equal(logins()[0]!.url, `${OWN}/auth/session`);
  const before = fake.calls.length;
  assert.ok((await inventory.extensions(access)).ok);
  assert.deepEqual(fake.calls.slice(before).filter((call) => call.url.endsWith('/api/guests')).map((call) => [call.auth, call.cookie]), [[null, 'oc_ui_session_47888=s1']]);
  fake.expire();
  assert.ok((await inventory.extensions(access)).ok);
  assert.equal(logins().length, 2);
  assert.deepEqual(await inventory.putSettings(access, { agentWebToolEnabled: false }), { ok: true });
  const elsewhere = await own.fetch('http://127.0.0.1:47999/api/guests', { headers: { Authorization: 'Bearer token-for-another-port' } });
  assert.equal(elsewhere.status, 401);
  assert.deepEqual(fake.calls.at(-1), { url: 'http://127.0.0.1:47999/api/guests', auth: 'Bearer token-for-another-port', cookie: null });
  assert.equal(logins().length, 2);
});

test('the window token still works where it is accepted, and an OpenChamber without a password is reached without any credential', async (t) => {
  const dir = await tempDir(t);
  await settings(dir, { desktopLocalClientToken: 'oc_client_desktop_still-valid' });
  const accepted = host({ window: 'oc_client_desktop_still-valid' });
  const own = createOwnAuth({ instanceDir: dir, fetch: accepted.fetcher });
  assert.equal((await own.fetch(`${OWN}/api/guests`, { headers: { Authorization: 'Bearer oc_client_desktop_still-valid' } })).status, 200);
  assert.deepEqual(accepted.calls.map((call) => call.auth), ['Bearer oc_client_desktop_still-valid']);
  const open = host({});
  const plain = createOwnAuth({ instanceDir: dir, fetch: open.fetcher });
  assert.equal((await plain.fetch(`${OWN}/api/guests`, { headers: { Authorization: 'Bearer oc_client_stale_from_an_older_desktop' } })).status, 200);
  assert.equal((await plain.fetch(`${OWN}/api/guests`, { headers: { Authorization: 'Bearer oc_client_stale_from_an_older_desktop' } })).status, 200);
  assert.deepEqual(open.calls.map((call) => call.auth), ['Bearer oc_client_stale_from_an_older_desktop', null, null]);
  assert.ok(!open.calls.some((call) => call.url.endsWith('/auth/session')));
});

test('when nothing gets in on this machine the tabs say so plainly, and a refused remote connection is never retried with this machine\'s password', async (t) => {
  const dir = await tempDir(t);
  await settings(dir, { desktopUiPassword: 'not-the-right-one' });
  const fake = host({ password: PASSWORD });
  const own = createOwnAuth({ instanceDir: dir, fetch: fake.fetcher });
  const inventory = createInventory({ instanceDir: dir, home: dir, env: {}, fetch: fake.fetcher, ownFetch: own.fetch, log: () => {} });
  assert.deepEqual(await inventory.extensions({ bearer: 'oc_client_x', port: 47888, own: true }), { ok: false, code: 'refused', text: OWN_REFUSED });
  assert.deepEqual(await inventory.accounts({ bearer: 'oc_client_x', port: 47888, own: true }), { ok: false, code: 'refused', text: OWN_REFUSED });
  assert.deepEqual(await inventory.putSettings({ bearer: 'oc_client_x', port: 47888, own: true }, { agentWebToolEnabled: false }), { ok: false, text: OWN_REFUSED });
  const before = fake.calls.length;
  assert.deepEqual(await inventory.extensions({ bearer: 'oc_client_from_the_manager', port: 47888 }), { ok: false, code: 'refused', text: 'OpenChamber on that machine refused the saved connection.' });
  assert.deepEqual(fake.calls.slice(before).filter((call) => !call.url.endsWith('/health')).map((call) => [call.url, call.auth, call.cookie]), [[`${OWN}/api/guests`, 'Bearer oc_client_from_the_manager', null]]);
  assert.ok(!JSON.stringify(fake.calls.slice(before)).includes('not-the-right-one'));
});
