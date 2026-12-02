import assert from 'node:assert/strict';
import { execFile as runFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { copyFile, mkdir, open as openFile, readFile, readdir, rename, writeFile, appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { setTimeout as wait } from 'node:timers/promises';
import { login, request } from '../../tools/scratch/login.mjs';
import { createPairing, redeemPairing, relayOnlyLink } from '../../tools/scratch/pair.mjs';
import { startProxy } from '../../tools/scratch/proxy.mjs';
import { button, capture, chooseMachine, launchBrowser, machineCell, openPage, openPanel, settingCard, settingRow, settings } from './browser.mjs';

const exec = promisify(runFile);
const repo = fileURLToPath(new URL('../../', import.meta.url));
const suite = `run-${randomUUID().slice(0, 8)}`;
const runRoot = join(repo, 'spike', 'scratch-e2e', suite);
const out = join(repo, 'spike', 'evidence', 'cv-e2e-v5', suite);
const heartbeat = join(repo, 'spike', 'fronts', 'C-e2e.log');
const env = { ...process.env, SYNC_SCRATCH_RUN: suite };
delete env.SYNC_SCRATCH_PROBE_PORT;

const guest = '/api/guests/openchamber-sync';
const settingsPath = '/api/config/settings';
const [c, a, l] = [
  ['p', 'This PC', 47202], ['q', 'Windows a', 47203], ['h', 'Linux l', 47201],
].map(([name, label, port]) => ({ name, label, url: `http://127.0.0.1:${port}` }));
const instances = [c, a, l];
const started = new Set();
const stopped = new Set();
const pages = new Set();
const proxies = [];
const requestAudit = new Map();
const results = [];
const cancellation = new AbortController();
const projectMarker = 'cv-private-project.example';
const bearerPrefix = 'oc_client_';
const bearerInLog = /\bBearer\s+[a-z0-9._~+/-]{24,}/i;
const fontRow = 'fontSize@computer';
const chatFontRow = 'chatFontSize@computer';
const themeRow = 'theme@computer';
const phoneRow = 'padding@mobile';
const parentTheme = { useSystemTheme: false, lightThemeId: 'aura-light', darkThemeId: 'aura-dark', themeId: 'aura-dark' };
const targetTheme = { useSystemTheme: true, lightThemeId: 'ayu-light', darkThemeId: 'ayu-dark', themeId: 'ayu-light' };
const olderVersion = '0.0.0';
const idPattern = /^[a-z0-9_-]+$/i;
let browser;
let controlPage;
let panel;
let watchedPage;
let appConnections;
let packageVersion;
let guardNumber = 0;
let guardFailed = false;
let wslHold;
let applyEvidence = 0;

const psArgs = (script, args) => ['-NoProfile', '-File', join(repo, 'tools', 'scratch', `${script}.ps1`), ...args];
const ps = (script, ...args) => exec('pwsh', psArgs(script, args), { cwd: repo, env, timeout: 115_000, windowsHide: true });
const save = (name, data) => writeFile(join(out, `${name}.json`), `${JSON.stringify(data, null, 2)}\n`);
const pulse = (message) => appendFile(heartbeat, `${new Date().toISOString()} ${suite}: ${message}\n`);
const secretFree = (text) => text
  .replace(/openchamber:\/\/connect\?[^\s'"<>]+/g, '[pairing link]')
  .replace(/oc_client_[\w-]*/g, '[device bearer]')
  .replace(/\bBearer [\w.+/_=-]+/gi, 'Bearer [redacted]');

async function launchInstance(script, instance, args) {
  const log = await openFile(join(out, `launch-${instance.name}.log`), 'a');
  try {
    await new Promise((resolve, reject) => {
      const child = spawn('pwsh', psArgs(script, args), {
        cwd: repo, env, windowsHide: true, stdio: ['ignore', log.fd, log.fd],
      });
      const timeout = setTimeout(() => {
        child.kill();
        reject(new Error(`Launch ${instance.name} timed out`));
      }, instance === l ? 300_000 : 115_000);
      child.once('error', (error) => {
        clearTimeout(timeout);
        reject(error);
      });
      child.once('exit', (code) => {
        clearTimeout(timeout);
        if (code === 0) resolve();
        else reject(new Error(`Launch ${instance.name} exited ${code}; see launch-${instance.name}.log`));
      });
    });
  } finally {
    await log.close();
  }
}

async function stageExtension() {
  const root = join(runRoot, 'extension');
  await mkdir(join(root, 'service'), { recursive: true });
  await mkdir(join(root, 'panel'), { recursive: true });
  const assets = ['package.json', 'icon.svg', 'LICENSE', 'README.md', 'panel/index.html', 'panel/main.js'];
  await Promise.all(assets.map((file) => copyFile(join(repo, file), join(root, file))));
  const logging = await readFile(join(repo, 'test/e2e/service-log.mjs'), 'utf8');
  const service = await readFile(join(repo, 'service/main.js'), 'utf8');
  await writeFile(join(root, 'service/main.js'), `${logging}\n${service}`);
  packageVersion = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version;
  return root;
}

async function guard(label) {
  const file = join(out, `guard-${++guardNumber}.log`);
  try {
    const { stdout, stderr } = await ps('guard', 'check');
    await writeFile(file, `${label}\n${stdout}${stderr}`);
  } catch (error) {
    guardFailed = true;
    await writeFile(file, `${label}\n${error.stdout ?? ''}${error.stderr ?? ''}`);
    throw new Error(`Guard failed during ${label}. See ${file}.`);
  }
}

async function start(instance) {
  cancellation.signal.throwIfAborted();
  if (instance === l && !wslHold) {
    const child = spawn('wsl.exe', ['-d', 'Ubuntu', '--cd', '/', '-e', 'bash', '-c', 'printf ready; cat >/dev/null'], {
      cwd: repo, env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    });
    wslHold = child;
    await once(child.stdout, 'data', { signal: AbortSignal.timeout(20_000) });
  }
  stopped.delete(instance);
  started.add(instance);
  await (instance === l
    ? launchInstance('start-linux', instance, ['-StageRuntime'])
    : launchInstance('start', instance, ['-Name', instance.name]));
  const anonymous = await request(instance.url, settingsPath);
  assert.equal(anonymous.status, 401, `${instance.label} requires UI authentication`);
  instance.cookie = await login(instance.url, suite, instance.name);
}

async function installControl(staged) {
  const install = await request(c.url, '/api/guests', {
    cookie: c.cookie, method: 'POST', data: { path: staged }, timeout: 100_000,
  });
  assert.ok([200, 201].includes(install.status), `Control extension installation: HTTP ${install.status}`);
  assert.equal(install.body?.guest?.id, 'openchamber-sync');
  await api(c, `${guest}/capabilities`, 'PUT', { granted: ['service'] }, 90_000);
  await waitForService(c);
}

const waitForService = (instance) => eventually(`${instance.label} service ready`,
  async () => (await api(instance, `${guest}/service/status`)).status === 'ready');

const scratchData = (instance) => join(runRoot, instance.name, 'openchamber-data');
const serviceData = (root) => join(root, 'guest-data', 'openchamber-sync');
const controlSettings = () => join(scratchData(c), 'settings.json');
const appFixture = (hosts) => ({
  desktopLocalPort: Number(new URL(c.pairUrl).port),
  desktopLocalClientToken: appConnections.local.clientToken,
  desktopHosts: hosts,
});

async function setDesktopHosts(hosts) {
  assert.ok(!started.has(c) && stopped.has(c), 'The control server must be stopped before editing its desktop fixture');
  const file = controlSettings();
  const current = JSON.parse(await readFile(file, 'utf8'));
  const fixture = appFixture(hosts);
  if (Object.keys(fixture).every((key) => JSON.stringify(current[key]) === JSON.stringify(fixture[key]))) return;
  const pending = `${file}.fixture-${randomUUID()}`;
  await writeFile(pending, JSON.stringify({ ...current, ...fixture }), { flag: 'wx', mode: 0o600 });
  await rename(pending, file);
}

async function restartControlWithHosts(hosts, installed = true) {
  await stop(c);
  await guard('Control stopped before changing scratch desktop connections');
  await setDesktopHosts(hosts);
  await start(c);
  if (installed) await waitForService(c);
}

async function clients(instance) {
  const result = await api(instance, '/api/client-auth/clients');
  assert.ok(Array.isArray(result.clients), `${instance.label} client list is readable`);
  return result.clients;
}

async function proxyFor(instance) {
  const totals = requestAudit.get(instance.name) ?? new Map();
  requestAudit.set(instance.name, totals);
  const proxy = await startProxy({
    host: '127.0.0.1', port: 0, target: instance.url, disconnectOnError: true,
    observeRequest(incoming) {
      const route = `${incoming.method} ${new URL(incoming.url, instance.url).pathname.toLowerCase().replace(/\/+$/, '') || '/'}`;
      totals.set(route, (totals.get(route) ?? 0) + 1);
    },
  });
  proxies.push(proxy);
  return `http://127.0.0.1:${proxy.port}`;
}

const pairingFor = (instance, origin = instance.pairUrl) => createPairing(instance.url, instance.cookie, origin, { pinOrigin: true });

async function stop(instance, cleanup = false) {
  if (cleanup) {
    const root = instance === l ? await linuxData().catch(() => undefined) : scratchData(instance);
    if (root) {
      const output = await readFile(join(serviceData(root), 'e2e-service.log'), 'utf8').catch(() => undefined);
      if (output !== undefined) await writeFile(join(out, `${instance.name}-service.log`), secretFree(output));
    }
  }
  const { stdout } = await ps('stop', '-Name', instance.name, ...(cleanup && instance === l ? ['-Cleanup'] : []));
  assert.ok(stdout.includes(`Scratch ${instance.name} stopped and checked.`), `Stop ${instance.name} did not confirm cleanup`);
  started.delete(instance);
  stopped.add(instance);
  for (const name of ['serve.log', 'serve.stderr.log']) {
    let text;
    try {
      text = await readFile(join(runRoot, instance.name, name), 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    await writeFile(join(out, `${instance.name}-${name}`), secretFree(text));
  }
}

async function eventually(label, test, ms = 40_000) {
  const deadline = Date.now() + ms;
  let last;
  do {
    cancellation.signal.throwIfAborted();
    try {
      const value = await test();
      if (value) return value;
    } catch (error) {
      last = error;
    }
    await wait(300);
  } while (Date.now() < deadline);
  throw new Error(`${label} timed out${last ? `: ${last.message}` : ''}`);
}

function checkResponse(response, label) {
  assert.equal(response.status, 200, `${label}: HTTP ${response.status}`);
  return response.body;
}

async function api(instance, path, method = 'GET', data, timeout = 6_000) {
  return checkResponse(await request(instance.url, path, { cookie: instance.cookie, method, data, timeout }), `${instance.label} ${method} ${path}`);
}

async function bridge(path, data, instance = c) {
  const wrapped = await api(instance, `${guest}/service/request`, 'POST', {
    method: data === undefined ? 'GET' : 'POST', path,
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  }, 40_000);
  const body = typeof wrapped.body === 'string' ? JSON.parse(wrapped.body) : wrapped.body;
  return checkResponse({ status: wrapped.status, body }, `Service ${path}`);
}

const state = (instance = c) => bridge('/state', undefined, instance);
async function refresh(instance = c) {
  const result = await bridge('/refresh', {}, instance);
  assert.equal(result.ok, true, 'Refresh succeeded');
  return result.state;
}

async function refreshOverview() {
  if (!await button(panel, 'Check now').isVisible()) {
    await controlPage.reload({ waitUntil: 'domcontentloaded' });
    panel = await openPanel(controlPage);
  }
  const all = panel.getByRole('switch', { name: 'Show all settings', exact: true });
  if (await all.isVisible() && await all.getAttribute('aria-checked') === 'true') await all.click();
  return (await clicked('/refresh', button(panel, 'Check now'))).state;
}

const settingsUrl = (surface) => `${settingsPath}${surface ? `?surface=${surface}` : ''}`;
const get = (instance, surface) => api(instance, settingsUrl(surface));
const put = (instance, values, surface) => api(instance, settingsUrl(surface), 'PUT', values);
async function seedProject(instance) {
  let root;
  if (instance === l) {
    const linuxRoot = (await readFile(join(runRoot, l.name, 'linux-root'), 'utf8')).trim();
    assert.match(linuxRoot, /^\/tmp\/openchamber-sync-e2e\.[a-z0-9]{8}$/i);
    await mkdir(join(await linuxData(), projectMarker), { recursive: true });
    root = `${linuxRoot}/openchamber-data/${projectMarker}`;
  } else {
    root = join(runRoot, instance.name, projectMarker);
    await mkdir(root, { recursive: true });
  }
  await put(instance, { projects: [{ id: 'scratch-project', path: root, label: 'Scratch project', labelSource: 'manual' }] });
  assert.ok((await get(instance)).projects?.some(({ path }) => path.includes(projectMarker)), 'Privacy fixture is present in upstream settings');
}

function machineIn(view, instance) {
  const machine = view.machines.find(({ name }) => name === instance.label);
  assert.ok(machine, `${instance.label} is in state`);
  return machine;
}

function rowIn(view, id) {
  const row = view.rows.find((candidate) => candidate.id === id);
  assert.ok(row, `${id} is in state`);
  return row;
}

const valueOf = (view, id, machine) => rowIn(view, id).values[machine.id]?.value;
const differenceOf = (view, id, machine) => rowIn(view, id).differences.find(({ machineId }) => machineId === machine.id);

function itemFor(view, rowId, from, to) {
  const { values } = rowIn(view, rowId);
  assert.match(values[from.id]?.hash ?? '', /^[a-f0-9]{64}$/);
  assert.match(values[to.id]?.hash ?? '', /^[a-f0-9]{64}$/);
  return { rowId, from: from.id, to: to.id, fromHash: values[from.id].hash, toHash: values[to.id].hash };
}

async function expectApply(item, expected) {
  const { ok, results: applied } = await bridge('/apply', { items: [item] });
  assert.equal(ok, true);
  assert.equal(applied?.length, 1);
  assert.equal(applied[0].rowId, item.rowId);
  assert.equal(applied[0].to, item.to);
  assert.equal(applied[0].result, expected);
}

async function panelAction(path, action, page = controlPage) {
  const [response] = await Promise.all([
    page.waitForResponse((reply) => new URL(reply.url()).pathname === `${guest}/service/request`
      && reply.request().method() === 'POST' && reply.request().postDataJSON()?.path === path, { timeout: 40_000 }),
    action(),
  ]);
  const envelope = await response.json();
  if (path === '/apply') await recordApply(response.status(), envelope);
  const wrapped = checkResponse({ status: response.status(), body: envelope }, `Panel bridge ${path}`);
  const body = typeof wrapped.body === 'string' ? JSON.parse(wrapped.body) : wrapped.body;
  return checkResponse({ status: wrapped.status, body }, `Panel service ${path}`);
}

async function recordApply(httpStatus, envelope) {
  const body = typeof envelope.body === 'string' ? JSON.parse(envelope.body) : envelope.body;
  const name = `apply-bridge-${++applyEvidence}`;
  const entries = Array.isArray(body?.results) ? body.results : [];
  await save(name, {
    httpStatus, serviceStatus: envelope.status, error: secretFree(envelope.error ?? envelope.message ?? ''),
    ok: body?.ok, code: body?.code,
    results: entries.map(({ rowId, to, result, signal, text }) => ({ rowId, to, result, signal, text: text && secretFree(text) })),
  });
  if (httpStatus === 200 && envelope.status === 200 && body?.ok === true && entries.every(({ result, signal }) => result === 'applied' && signal === 'seen')) return;
  for (const instance of instances.filter((candidate) => started.has(candidate))) {
    const root = instance === l ? await linuxData().catch(() => undefined) : scratchData(instance);
    if (!root) continue;
    const output = await readFile(join(serviceData(root), 'e2e-service.log'), 'utf8').catch(() => undefined);
    if (output !== undefined) await writeFile(join(out, `${name}-${instance.name}-service.log`), secretFree(output));
    const failure = await api(instance, `${guest}/service/failure`).catch(() => null);
    if (failure?.failure) await save(`${name}-${instance.name}-host-failure`, {
      at: failure.failure.at, output: secretFree(failure.failure.output ?? ''),
    });
  }
}

async function clicked(path, control, page) {
  const answer = await panelAction(path, () => control.click(), page);
  assert.equal(answer.ok, true, `Panel ${path} succeeded (${answer.code ?? 'no refusal'})`);
  return answer;
}

async function watchLive(page, matches, document) {
  await page.waitForResponse(async (response) => {
    if (response.request().method() !== 'GET' || new URL(response.url()).pathname !== settingsPath || !response.ok()) return false;
    const value = await response.json().catch(() => null);
    return value !== null && matches(value);
  }, { timeout: 15_000 });
  assert.equal(await page.evaluate(() => performance.timeOrigin), document, 'The target fetched the new settings in the same document');
}

async function liveApply(action, windows, frame = panel) {
  const documents = await Promise.all(windows.map(([page]) => page.evaluate(() => performance.timeOrigin)));
  const watches = windows.map(([page, matches], index) => watchLive(page, matches, documents[index]));
  const applied = action().then((answer) => {
    assert.equal(answer.ok, true, 'Panel apply succeeded');
    assert.ok(answer.results.length > 0 && answer.results.every(({ result }) => result === 'applied'),
      `Expected every item applied; saw ${answer.results.map(({ rowId, result, text }) => `${rowId}: ${result}${text ? ` (${text})` : ''}`).join('; ')}`);
    for (const result of answer.results) {
      assert.equal(result.signal, 'seen', `${result.rowId} signal on ${result.to}`);
    }
    return answer;
  });
  const [answer] = await Promise.all([applied, ...watches]);
  const windowLabels = { computer: 'desktop app and browser', desktop: 'desktop app', web: 'browser', mobile: 'phone', all: 'all windows' };
  for (const id of new Set(answer.results.map(({ to }) => to))) {
    const target = answer.state.machines.find((machine) => machine.id === id);
    assert.ok(target, 'Copy result names a machine in state');
    const modes = new Set(answer.results.filter(({ to }) => to === id).map(({ rowId }) => rowId.split('@')[1] ?? 'all'));
    assert.equal(modes.size, 1, 'The check copies one window scope to each target');
    await frame.getByText(`Copied to ${target.name} (${windowLabels[[...modes][0]]}). Open windows there updated.`, { exact: true }).waitFor();
  }
  return answer;
}

async function open(instance, options) {
  browser ??= await launchBrowser(runRoot);
  const page = await openPage(browser, instance, options);
  pages.add(page);
  return page;
}

async function screenshot(page, name) {
  const file = join(out, name);
  await writeFile(`${file}.txt`, secretFree(await capture(page, file)));
}

const desktopFont = (page, chat = false) => page.getByRole('textbox', {
  name: chat ? 'Chat font size percentage' : 'Font size percentage', exact: true,
});

async function showFont(page, chat = false) {
  const field = desktopFont(page, chat);
  await settings(page, chat ? 'chat font size' : 'interface font size');
  if (!await field.isVisible()) await button(page, chat ? /^Chat font size/i : /^Interface font size/i).first().click();
  await field.waitFor();
  return field;
}

async function editFont(page, value, chat = false) {
  const field = await showFont(page, chat);
  await field.fill(String(value));
  await field.press('Tab');
}

const computerView = 'Desktop app and browser windows. Phones have their own row.';
const phoneView = 'Phone windows only.';
const browserView = 'Browser only: the desktop app and phone keep their own value.';
const copyName = (from, to) => `Copy ${from.label} → ${to.label}`;
const fontSetting = (view = computerView) => settingRow(panel, /^(?:Interface )?Font size$/i, view);
const themeSetting = () => settingRow(panel, 'Theme', computerView);
const fontCell = (instance) => machineCell(panel, fontSetting(), instance);

async function addMachine(link, machine, frame = panel, page = controlPage) {
  const linkInput = frame.locator('label').filter({ has: frame.getByText('Device link', { exact: true }) }).locator('input');
  const openForm = button(frame, 'Add a machine');
  await Promise.any([linkInput.waitFor(), openForm.waitFor()]);
  if (!await linkInput.isVisible()) await openForm.click();
  const name = frame.getByRole('textbox', { name: /^Name\b/i });
  await linkInput.waitFor();
  assert.equal(await linkInput.getAttribute('type'), 'password');
  await linkInput.fill(link);
  await name.fill(machine.label);
  return clicked('/machines/add', button(frame, 'Add'), page);
}

const settingsButton = (instance) => button(panel, `Settings for ${instance.label}`);
const machineRow = (instance, frame = panel) => frame.getByRole('list', { name: 'Machines', exact: true })
  .getByRole('listitem').filter({ has: button(frame, `Settings for ${instance.label}`) });
const expectMachineBadge = (instance, badge) => machineRow(instance).getByText(badge, { exact: true }).waitFor();

async function checkConnection(instance, deviceId, source) {
  const entries = (await clients(instance)).filter(({ id, revokedAt }) => !revokedAt && (deviceId === undefined || id === deviceId));
  assert.equal(entries.length, 1, 'The expected connection identifies one active device on the target');
  const expectedLabel = entries[0].label;
  assert.ok(expectedLabel, 'The target device has a label');
  assert.equal(machineIn(await state(), instance).deviceLabel, expectedLabel);
  await settingsButton(instance).click();
  const how = source === 'app' ? "Uses your desktop app's connection (Settings → Remote Instances)." : 'Uses a device link.';
  await panel.getByText(`${how} On ${instance.label} it is the device '${expectedLabel}'.`, { exact: true }).waitFor();
  if (source === 'app') assert.equal(await button(panel, 'Rename').count(), 0, 'App machines cannot be renamed from the panel');
  await button(panel, 'Back to all machines').click();
  if (source === 'app') assert.equal((await bridge('/machines/rename', { id: machineIn(await state(), instance).id, name: 'Other name' })).code, 'notRenamable');
}

async function checkUpgrade() {
  const linkUrl = await proxyFor(a);
  assert.notEqual(linkUrl, appConnections.remote.apiUrl, 'Upgrade relies on server identity, not identical URLs');
  const identity = (await request(appConnections.remote.apiUrl, '/health')).body?.serverId;
  assert.ok(typeof identity === 'string' && identity.length > 0, 'The app route exposes a server identity');
  assert.equal((await request(linkUrl, '/health')).body?.serverId, identity, 'Both routes identify the same instance');
  const existing = machineIn(await state(), a);
  await restartControlWithHosts([]);
  let linked;
  let hostsRestored = false;
  try {
    const withoutHost = await refresh();
    assert.ok(!withoutHost.appConnections.some(({ key }) => key === appConnections.remote.id));
    const offline = machineIn(withoutHost, a);
    assert.equal(offline.id, existing.id);
    assert.equal(offline.online, false);
    assert.equal(offline.error, `${a.label} is not in Settings → Remote Instances any more.`);
    assert.equal((await bridge('/machines/remove', { id: existing.id })).ok, true);
    const priorDevices = new Set((await clients(a)).map(({ id }) => id));
    const pairing = await pairingFor(a, linkUrl);
    const temporaryName = 'Windows device link';
    const added = await bridge('/machines/add', { name: temporaryName, link: pairing.link });
    assert.equal(added.ok, true, 'Windows was first added by link for the upgrade check');
    linked = added.state.machines.find(({ name }) => name === temporaryName);
    assert.equal(linked?.source, 'link');
    const newDevices = (await clients(a)).filter(({ id }) => !priorDevices.has(id));
    assert.equal(newDevices.length, 1, 'Adding the link issued exactly one device entry');
    const [linkDevice] = newDevices;
    assert.equal(linkDevice.revokedAt, null);
    assert.match(linked.id, idPattern);
    const secret = join(serviceData(scratchData(c)), 'secrets', `machine-${linked.id}.json`);
    assert.equal(JSON.parse(await readFile(secret, 'utf8')).url, linkUrl, 'Linked machine used its distinct URL');

    assert.equal((await bridge('/parent', { id: linked.id })).ok, true);
    assert.equal((await bridge('/follow', { machineId: linked.id, category: 'notifications', on: false })).ok, true);
    assert.equal((await bridge('/keep-different', { machineId: linked.id, rowId: chatFontRow, on: true })).ok, true);
    const before = await state();
    assert.equal(before.parentId, linked.id);
    assert.equal(before.follow[linked.id]?.categories.notifications, false);
    assert.ok(before.follow[linked.id]?.keepDifferent.includes(chatFontRow));

    await restartControlWithHosts([appConnections.remote]);
    hostsRestored = true;
    const upgraded = await eventually('A poll promoted Windows to an app machine', async () => {
      const current = await state();
      return current.machines.some(({ name, source }) => name === a.label && source === 'app') && current;
    }, 45_000);
    const machine = machineIn(upgraded, a);
    assert.equal(machine.id, linked.id);
    assert.equal(machine.source, 'app');
    assert.equal(upgraded.parentId, linked.id);
    assert.equal(machine.isParent, true);
    assert.deepEqual(upgraded.follow[machine.id], before.follow[linked.id]);
    assert.ok(upgraded.history.some(({ kind, to }) => kind === 'machineRenamed' && to === linked.id), 'Upgrade history entry was retained');
    await eventually('The linked Windows device was self-revoked', async () => {
      const list = await clients(a);
      return Boolean(list.find(({ id }) => id === linkDevice.id)?.revokedAt)
        && list.find(({ id }) => id === appConnections.remoteClientId)?.revokedAt === null;
    });
    await assert.rejects(readFile(secret), { code: 'ENOENT' });
    await save('01-upgrade', { missingAppStayedOffline: true, matchingServerIdAcrossUrls: true, idKept: true, parentKept: true, followKept: true, historyRecorded: true, linkRevoked: true, linkSecretRemoved: true, appCredentialActive: true });
  } finally {
    if (!guardFailed) {
      if (!hostsRestored && started.has(c)) await restartControlWithHosts([appConnections.remote]);
      if (linked) {
        await bridge('/follow', { machineId: linked.id, category: 'notifications', on: true });
        await bridge('/keep-different', { machineId: linked.id, rowId: chatFontRow, on: false });
      }
      await bridge('/parent', { id: machineIn(await state(), l).id });
    }
  }
}

async function machineSettings(instance) {
  await settingsButton(instance).click();
  return panel.getByRole('switch', { name: /^Look\b/i });
}

async function setLookFollowing(instance, on) {
  const look = await machineSettings(instance);
  await look.waitFor();
  assert.equal(await look.getAttribute('aria-checked'), String(!on), 'Look switch was in the expected starting state');
  await clicked('/follow', look);
  await eventually(`${instance.label} Look follow choice`, async () => {
    const view = await state();
    return view.follow[machineIn(view, instance).id]?.categories.look === on;
  });
  await button(panel, 'Back to all machines').click();
}

async function showAll() {
  const name = 'Show all settings';
  const toggle = panel.getByRole('checkbox', { name, exact: true })
    .or(panel.getByRole('switch', { name, exact: true }))
    .or(button(panel, name));
  await toggle.click();
}

async function expectHistory(after, instance) {
  await eventually('Apply history entry', async () => {
    const view = await state();
    const target = machineIn(view, instance);
    const rows = view.history.filter(({ at, kind, to }) => at >= after && kind === 'applied' && to === target.id).map(({ rowId }) => rowId);
    return rows.includes('fontSize@desktop') && rows.includes('fontSize@web');
  });
  await button(panel, 'History').click();
  await panel.getByText(`Copied Font size (Desktop app) from ${c.label} to ${instance.label}`, { exact: true }).waitFor();
  await panel.getByText(`Copied Font size (Browser) from ${c.label} to ${instance.label}`, { exact: true }).waitFor();
  await screenshot(controlPage, '03-history');
  await button(panel, 'Back to all machines').click();
}

async function modelFixture() {
  return eventually('An enabled model from the target catalog', async () => {
    const { data } = await api(a, '/api/model');
    assert.ok(Array.isArray(data), 'OpenCode model list envelope');
    const enabled = data.filter((model) => model.enabled === true && model.providerID && model.modelID && Array.isArray(model.variants));
    const model = enabled.find(({ variants }) => variants.some(({ id }) => id)) ?? enabled[0];
    if (model) return {
      defaultModel: `${model.providerID}/${model.modelID}`,
      oldVariant: model.variants.find(({ id }) => id)?.id ?? 'scratch-variant',
    };
  });
}

function pickTheme(document) {
  return Object.fromEntries(Object.keys(parentTheme).map((key) => [key, document[key]]));
}

async function linuxData() {
  const root = (await readFile(join(runRoot, l.name, 'linux-root'), 'utf8')).trim();
  assert.match(root, /^\/tmp\/openchamber-sync-e2e\.[a-z0-9]{8}$/i, 'Linux path is inside the scratch root');
  const { stdout } = await exec('wsl.exe', ['-d', 'Ubuntu', '-e', 'wslpath', '-w', `${root}/openchamber-data`], {
    timeout: 15_000, windowsHide: true,
  });
  return stdout.trim();
}

const notReadyCopy = (instance) => `${instance.label} can be compared once Settings Sync runs there. Use the button in the machine list.`;

async function checkUnreadyCopies() {
  const current = await state();
  if (!machineIn(current, c).isParent) await panelAction('/parent', () => chooseMachine(panel, /^Parent$/i, c));
  await showAll();
  for (const instance of [a, l]) {
    assert.equal(machineIn(current, instance).copy, 'missing');
    assert.equal((await request(instance.url, `${guest}/service/status`, { cookie: instance.cookie })).status, 404);
    await button(machineRow(instance), `Install Settings Sync on ${instance.label}`).waitFor();
    const cell = await fontCell(instance);
    await cell.getByText('—', { exact: true }).waitFor();
    assert.equal(await cell.getByRole('button').count(), 0, 'No compare actions without a ready copy');
    await settingsButton(instance).click();
    await panel.getByText(notReadyCopy(instance), { exact: true }).waitFor();
    await button(panel, 'Back to all machines').click();
  }
  await screenshot(controlPage, '01-missing-copies');
  const phone = await open(c, { mobile: true });
  try {
    const view = await openPanel(phone, true);
    await chooseMachine(view, /^Machine$/i, a);
    await view.getByText(notReadyCopy(a), { exact: true }).waitFor();
    await screenshot(phone, '01-missing-copy-phone');
  } catch (error) {
    await screenshot(phone, '01-missing-copy-phone-failure').catch(() => {});
    throw error;
  } finally {
    await phone.context().close();
    pages.delete(phone);
  }
  await showAll();
}

async function installCopy(instance, { update = false, switchedOff = false } = {}) {
  const launch = button(machineRow(instance), `${update ? 'Update' : 'Install'} Settings Sync on ${instance.label}`);
  const confirm = `This installs Settings Sync on ${instance.label} and lets it run there.`;
  if (!update && !switchedOff) {
    await launch.click();
    await machineRow(instance).getByText(confirm, { exact: true }).waitFor();
    await button(machineRow(instance), 'Cancel').click();
    await launch.waitFor();
    assert.equal((await request(instance.url, `${guest}/service/status`, { cookie: instance.cookie })).status, 404, 'Cancel did not install anything');
  }
  await launch.click();
  await machineRow(instance).getByText(confirm, { exact: true }).waitFor();
  const { state: view } = await clicked('/machines/install', button(machineRow(instance), update ? 'Yes, update' : 'Yes, install'));
  const copy = machineIn(view, instance);
  assert.equal(copy.copy, 'ready');
  assert.equal(copy.copyVersion, packageVersion);
  await waitForService(instance);
}

async function checkUpdate() {
  const installedRoot = join(await linuxData(), 'extensions', 'openchamber-sync');
  const manifest = join(installedRoot, 'package.json');
  const entry = join(installedRoot, 'service', 'main.js');
  await stop(l);
  await guard('Linux stopped before lowering the scratch package version');
  const installed = JSON.parse(await readFile(manifest, 'utf8'));
  assert.equal(installed.name, 'openchamber-sync');
  assert.equal(installed.version, packageVersion);
  assert.notEqual(installed.version, olderVersion);
  const bundled = await readFile(entry, 'utf8');
  const versionLiteral = `version: ${JSON.stringify(packageVersion)}`;
  assert.equal(bundled.split(versionLiteral).length, 2, 'The built service contains exactly one inlined manifest version');
  for (const [path, content] of [
    [manifest, JSON.stringify({ ...installed, version: olderVersion })],
    [entry, bundled.replace(versionLiteral, `version: ${JSON.stringify(olderVersion)}`)],
  ]) {
    const older = `${path}.older-fixture`;
    await writeFile(older, content, { flag: 'wx', mode: 0o600 });
    await rename(older, path);
  }
  await start(l);
  await waitForService(l);
  const view = await refreshOverview();
  assert.equal(machineIn(view, l).copy, 'outdated');
  assert.equal(machineIn(view, l).copyVersion, olderVersion);
  await screenshot(controlPage, '01-linux-update-offered');
  await installCopy(l, { update: true });
  assert.equal(JSON.parse(await readFile(manifest, 'utf8')).version, packageVersion);
  assert.ok((await readFile(entry, 'utf8')).includes(versionLiteral), 'Update restored the current service version');
}

async function managedBanner(instance, frame) {
  const view = await eventually(`${instance.label} reports its manager`, async () => {
    const current = await state(instance);
    return current.managedBy && current;
  });
  const { managedBy } = view;
  const name = view.machines.find(({ thisMachine }) => thisMachine)?.name ?? 'This machine';
  await frame.getByRole('heading', { name: `${name} is managed from ${managedBy}. Make changes there.`, exact: true }).waitFor();
  await frame.getByRole('heading', { name: `Last received from ${managedBy}:`, exact: true }).waitFor();
  assert.equal(await button(frame, 'Add a machine').count(), 0);
  assert.equal(await frame.getByRole('table').count(), 0);
  assert.equal(await frame.getByRole('list', { name: 'Machines', exact: true }).count(), 0);
  return managedBy;
}

async function manageHere(instance, page, frame, checkCancel = false) {
  const manager = await managedBanner(instance, frame);
  const open = () => button(frame, 'Manage from here instead')
    .or(frame.getByRole('link', { name: 'Manage from here instead', exact: true })).click();
  const warning = frame.getByText(`Settings Sync on ${manager} will stop managing this machine.`, { exact: true });
  await open();
  await warning.waitFor();
  if (checkCancel) {
    await button(frame, 'Cancel').click();
    await warning.waitFor({ state: 'hidden' });
    assert.equal((await state(instance)).managedBy, manager, 'Cancel kept the manager');
    await open();
    await warning.waitFor();
  }
  const { state: view } = await clicked('/manage-here', button(frame, 'Yes, manage from here'), page);
  assert.equal(view.managedBy, undefined);
}

async function checkReceived(instance, after) {
  const page = await open(instance);
  try {
    const frame = await openPanel(page);
    const manager = await managedBanner(instance, frame);
    const received = (await state(instance)).received;
    for (const [slot, label] of [['desktop', 'Desktop app'], ['web', 'Browser']]) {
      assert.ok(received.some((entry) => entry.rowId === `fontSize@${slot}` && entry.at >= after && entry.from === manager), `The managed copy recorded ${slot}`);
      await frame.getByRole('listitem').filter({ has: frame.getByText('Font size', { exact: true }) })
        .filter({ has: frame.getByText(label, { exact: true }) }).first().waitFor();
    }
    await screenshot(page, '03-managed-received');
  } finally {
    await page.context().close();
    pages.delete(page);
  }
}

async function takeManagement(instance, page, frame) {
  const refreshed = await clicked('/refresh', button(frame, 'Check now'), page);
  const available = machineIn(refreshed.state, instance);
  assert.equal(available.copy, 'managedElsewhere');
  assert.equal(available.managedBy, undefined, 'The previous manager released its claim');
  const { state: view } = await clicked('/machines/take-over', button(machineRow(instance, frame), `Manage ${instance.label} from here`), page);
  assert.equal(machineIn(view, instance).copy, 'ready');
}

async function transferManagement() {
  const qPage = await open(a);
  const qPanel = await openPanel(qPage);
  const hPage = await open(l);
  const hPanel = await openPanel(hPage);
  try {
    await managedBanner(a, qPanel);
    await qPanel.getByText('Nothing received yet.', { exact: true }).waitFor();
    await screenshot(qPage, '01-windows-managed');
    await manageHere(a, qPage, qPanel, true);

    const hLink = await pairingFor(l);
    const { state: offered } = await addMachine(hLink.link, l, qPanel, qPage);
    const hAtQ = machineIn(offered, l);
    assert.equal(hAtQ.copy, 'managedElsewhere');
    const pName = await managedBanner(l, hPanel);
    const locked = machineRow(l, qPanel);
    await locked.getByText(`Managed from ${pName}`, { exact: true }).waitFor();
    await locked.getByText(`To manage it from here, open Settings Sync on ${l.label} and choose Manage from here instead.`, { exact: true }).waitFor();
    assert.equal(await button(locked, `Manage ${l.label} from here`).count(), 0);
    const refused = await bridge('/machines/take-over', { id: hAtQ.id }, a);
    assert.equal(refused.ok, false, 'A different controller cannot take ownership before a local reset');
    assert.equal(refused.code, 'managedElsewhere');

    await manageHere(l, hPage, hPanel);
    await takeManagement(l, qPage, qPanel);
    const elsewhere = machineIn(await refreshOverview(), l);
    assert.equal(elsewhere.copy, 'managedElsewhere');
    const qName = await managedBanner(l, hPanel);
    assert.equal(elsewhere.managedBy, qName);
    await machineRow(l).getByText(`Managed from ${qName}`, { exact: true }).waitFor();
    await screenshot(controlPage, '01-linux-managed-from-windows');

    await manageHere(l, hPage, hPanel);
    await takeManagement(l, controlPage, panel);
    await managedBanner(l, hPanel);
    await takeManagement(a, controlPage, panel);
    await managedBanner(a, qPanel);
    assert.equal((await bridge('/machines/remove', { id: hAtQ.id }, a)).ok, true, 'Remove the temporary Windows link');
    await save('01-management', { refusedBeforeReset: true, windowsClaimedLinux: true, controlReclaimedBothTargets: true });
  } catch (error) {
    await screenshot(qPage, '01-management-windows-failure').catch(() => {});
    await screenshot(hPage, '01-management-linux-failure').catch(() => {});
    throw error;
  } finally {
    for (const page of [qPage, hPage]) {
      await page.context().close();
      pages.delete(page);
    }
  }
}

async function recoverManagement() {
  for (const instance of [a, l]) {
    const target = machineIn(await refresh(), instance);
    if (target.copy === 'ready') continue;
    const local = await bridge('/manage-here', {}, instance);
    assert.equal(local.ok, true, 'Recovery released the target claim');
    const claimed = await bridge('/machines/take-over', { id: target.id });
    assert.equal(claimed.ok, true, 'Recovery returned the target to the control machine');
  }
  const temporary = (await state(a)).machines.find(({ name }) => name === l.label);
  if (temporary) assert.equal((await bridge('/machines/remove', { id: temporary.id }, a)).ok, true, 'Recovery removed the temporary link');
}

async function privacyCheck() {
  const controlData = serviceData(scratchData(c));
  const view = await state();
  const allowedSecrets = new Set(view.machines.filter(({ source }) => source === 'link').map(({ id }) => {
    assert.match(id, idPattern);
    return join(controlData, 'secrets', `machine-${id}.json`);
  }));
  assert.equal(allowedSecrets.size, 1);
  const linux = await linuxData();
  const roots = [controlData, serviceData(scratchData(a)), serviceData(linux)];
  const files = [];
  for (const root of roots) {
    const entries = await readdir(root, { recursive: true, withFileTypes: true });
    const paths = entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
    assert.ok(paths.includes(join(root, 'e2e-service.log')), 'Service output was captured on each machine');
    files.push(...paths);
  }
  assert.ok(files.includes(join(controlData, 'control.json')), 'Service data includes the control store');
  const hostLogPaths = [c, a].flatMap((instance) => ['serve.log', 'serve.stderr.log'].map((name) => join(runRoot, instance.name, name)));
  const scanned = [...files, ...hostLogPaths, join(linux, '..', 'serve.log')];
  let secretFiles = 0;
  for (const file of scanned) {
    const text = await readFile(file, 'utf8');
    assert.ok(!text.includes(projectMarker), 'Non-catalog project path leaked into service data or logs');
    assert.ok(!text.includes(appConnections.local.clientToken) && !text.includes(appConnections.remote.clientToken), 'App credentials were copied into extension data or logs');
    if (allowedSecrets.has(file)) {
      secretFiles += 1;
      const secret = JSON.parse(text);
      assert.ok(typeof secret.bearer === 'string' && secret.bearer.startsWith(bearerPrefix), 'Expected bearer in its dedicated secret file');
      assert.equal(text.split(bearerPrefix).length, 2, 'Unexpected bearer in the secret record');
    } else {
      assert.ok(!text.includes(bearerPrefix) && !bearerInLog.test(text), 'Bearer leaked outside dedicated secret storage');
    }
  }
  assert.equal(secretFiles, 1, 'Only the Linux link has a dedicated secret file');
  const serializedState = JSON.stringify(view);
  assert.ok(!serializedState.includes(projectMarker) && !serializedState.includes(bearerPrefix), 'Settings state exposed private data');
  const desktop = JSON.parse(await readFile(controlSettings(), 'utf8'));
  const expected = appFixture([appConnections.remote]);
  for (const key of Object.keys(expected)) {
    assert.ok(JSON.stringify(desktop[key]) === JSON.stringify(expected[key]), `Sync changed the desktop-owned field ${key}`);
  }
  await save('13-privacy', { filesChecked: scanned.length, allowedSecretFiles: secretFiles, stateChecked: true, appFixtureUnchanged: true });
}

async function checkRequestAudit() {
  const routes = Object.fromEntries(instances.map(({ name }) => [name, Object.fromEntries(requestAudit.get(name) ?? [])]));
  const forbidden = Object.entries(routes).flatMap(([instance, counts]) =>
    ['GET', 'PUT'].flatMap((method) => {
      const count = counts[`${method} ${settingsPath}`] ?? 0;
      return count ? [{ instance, method, path: settingsPath, count }] : [];
    }));
  await save('request-audit', { source: 'Loopback proxies for extension origins only; browser and fixture traffic goes directly to scratch instances', routes, forbidden });
  assert.deepEqual(forbidden, [], 'Settings Sync never used GET or PUT /api/config/settings on any machine');
  if (results.some(({ number, result }) => number === 1 && result === 'pass')) {
    assert.ok(routes.p['GET /health'] > 0, 'The control proxy recorded its health request');
    for (const instance of [a, l]) {
      assert.ok(routes[instance.name]['POST /api/guests/upload'] > 0, `${instance.label} proxy recorded package installation`);
      assert.ok(routes[instance.name][`POST ${guest}/service/request`] > 0, `${instance.label} proxy recorded guest bridge activity`);
    }
  }
}

const steps = [
  ['Pair the machines, install both peers from the panel, update Linux, and transfer management there and back', async () => {
    const staged = await stageExtension();
    for (const instance of instances) {
      await start(instance);
      await guard(`Started ${instance.label}`);
    }
    for (const instance of instances) instance.pairUrl = await proxyFor(instance);
    checkResponse(await request(c.pairUrl, '/health'), 'Control proxy health');
    for (const instance of instances) await seedProject(instance);

    await put(c, { fontSize: 100, chatFontSize: 100 }, 'desktop');
    await put(a, { fontSize: 100, chatFontSize: 100 }, 'desktop');
    await put(l, { fontSize: 115, chatFontSize: 100 }, 'desktop');
    await put(c, { fontSize: 95, chatFontSize: 90 }, 'web');
    await put(a, { fontSize: 120, chatFontSize: 100 }, 'web');
    await put(l, { fontSize: 115, chatFontSize: 100 }, 'web');
    await put(a, { fontSize: 135 }, 'mobile');

    const local = await redeemPairing(c.url, (await pairingFor(c)).payload);
    const remote = await redeemPairing(a.url, (await pairingFor(a)).payload);
    appConnections = {
      local,
      remote: { id: 'scratch-windows', label: a.label, url: a.pairUrl, apiUrl: a.pairUrl, clientToken: remote.clientToken },
      remoteClientId: remote.client.id,
    };
    await restartControlWithHosts([appConnections.remote], false);
    await installControl(staged);
    await guard(`Installed Settings Sync by hand on ${c.label}`);

    controlPage = await open(c);
    panel = await openPanel(controlPage);
    const initial = await refresh();
    assert.equal(initial.machines.length, 1, 'This PC was added automatically');
    const thisPc = machineIn(initial, c);
    assert.equal(thisPc.source, 'app');
    assert.equal(thisPc.copy, 'ready');
    assert.equal(thisPc.thisMachine, true);
    assert.ok(initial.appConnections.some(({ key, name, added }) => key === 'local' && name === c.label && added));
    assert.ok(initial.appConnections.some(({ key, name, added }) => key === appConnections.remote.id && name === a.label && !added));
    await expectMachineBadge(c, 'Online');
    await settingsButton(c).click();
    assert.equal(thisPc.deviceLabel, undefined);
    await panel.getByText("This is the machine you're using. No connection needed.", { exact: true }).waitFor();
    assert.equal(await button(panel, 'Remove').count(), 0);
    const refusedRemoval = await bridge('/machines/remove', { id: thisPc.id });
    assert.equal(refusedRemoval.ok, false);
    assert.equal(refusedRemoval.code, 'thisMachine');
    await button(panel, 'Back to all machines').click();
    await button(panel, 'Add a machine').click();
    await panel.getByRole('heading', { name: 'Add a machine from Remote Instances', exact: true }).waitFor();
    const appButton = panel.getByRole('button', { name: `Add ${a.label}`, exact: true });
    const panelChecks = [];
    try {
      const answer = await clicked('/machines/add-app', appButton);
      assert.equal(answer.ok, true, `Panel app add: ${answer.code ?? 'accepted'}`);
      await save('01-app-add-response', { ok: answer.ok, source: machineIn(answer.state, a).source });
      await panel.getByText(`Added ${a.label}`, { exact: true }).waitFor({ timeout: 8_000 });
      await machineRow(a).waitFor();
    } catch (error) {
      panelChecks.push(secretFree(error.message));
      await screenshot(controlPage, '01-app-add-notice-missing').catch(() => {});
      const view = await state();
      if (!view.machines.some(({ name }) => name === a.label)) {
        assert.equal((await bridge('/machines/add-app', { key: appConnections.remote.id })).ok, true, 'Recover Windows app machine for later checks');
      }
    }
    assert.equal(machineIn(await state(), a).source, 'app');
    await refreshOverview();
    await checkConnection(a, appConnections.remoteClientId, 'app');
    await button(panel, 'Add a machine').click();
    await panel.getByText('All your Remote Instances are added.', { exact: true }).waitFor();
    await button(panel, 'Back to all machines').click();
    const hPairing = await pairingFor(l);
    try {
      await addMachine(hPairing.link, l);
      await machineRow(l).getByText('Added with a device link', { exact: true }).waitFor({ timeout: 8_000 });
    } catch (error) {
      panelChecks.push(secretFree(error.message));
      await screenshot(controlPage, '01-link-add-failure').catch(() => {});
      const view = await state();
      if (!view.machines.some(({ name }) => name === l.label)) {
        const { link } = await pairingFor(l);
        assert.equal((await bridge('/machines/add', { name: l.label, link })).ok, true, 'Recover Linux link machine for later checks');
      }
    }
    const duplicate = await pairingFor(l);
    const denied = await bridge('/machines/add', { link: duplicate.link, name: l.label });
    assert.equal(denied.ok, false);
    assert.equal(denied.code, 'alreadyAdded');
    assert.equal((await bridge('/machines/add-app', { key: appConnections.remote.id })).code, 'alreadyAdded');
    const relay = await bridge('/machines/add', { link: relayOnlyLink(duplicate.payload), name: 'Relay fixture' });
    assert.equal(relay.ok, false);
    assert.equal(relay.code, 'relayOnly');
    await refreshOverview();
    try {
      await checkUnreadyCopies();
    } catch (error) {
      panelChecks.push(`Unavailable copy UI: ${secretFree(error.message)}`);
      await refreshOverview();
    }
    await installCopy(a);
    await guard(`Installed Settings Sync from the panel on ${a.label}`);
    await api(a, `${guest}/enabled`, 'PUT', { enabled: false });
    await refreshOverview();
    await machineRow(a).getByText(`Settings Sync is turned off on ${a.label}.`, { exact: false }).waitFor();
    await installCopy(a, { switchedOff: true });
    await installCopy(l);
    await guard(`Installed Settings Sync from the panel on ${l.label}`);
    await checkUpdate();
    await checkUpgrade();
    try {
      await refreshOverview();
      await transferManagement();
    } catch (error) {
      panelChecks.push(`Management transfer: ${secretFree(error.message)}`);
      await recoverManagement();
    }
    const view = await refreshOverview();
    assert.equal(view.machines.length, 3);
    for (const instance of instances) {
      const machine = machineIn(view, instance);
      assert.equal(machine.source, instance === l ? 'link' : 'app');
      assert.equal(machine.online, true);
      assert.equal(machine.copy, 'ready');
      assert.equal(Object.hasOwn(machine, 'live'), false);
      await expectMachineBadge(instance, 'Online');
    }
    await checkConnection(l, undefined, 'link');
    await save('01-pairing', { added: view.machines.map(({ name, source, copy, copyVersion }) => ({ name, source, copy, copyVersion })), duplicate: denied.code, relayOnly: relay.code, panelChecks });
    assert.equal(panelChecks.length, 0, panelChecks.join('\n'));
  }],
  ['Choose the parent and detect settings screen edits', async () => {
    let pickerFailure;
    try {
      const { state: view } = await panelAction('/parent', () => chooseMachine(panel, /^Parent$/i, c));
      assert.equal(view.parentId, machineIn(view, c).id, 'Control selected as parent');
      await expectMachineBadge(c, 'Parent');
    } catch (error) {
      pickerFailure = error;
      await screenshot(controlPage, '02-parent-picker-failure').catch(() => {});
      const view = await state();
      await bridge('/parent', { id: machineIn(view, c).id });
      await refreshOverview();
    }
    watchedPage = await open(a, { desktopPreferences: true });
    await editFont(watchedPage, 125);
    await editFont(watchedPage, 130, true);
    await eventually('Windows settings screen persisted both edits', async () => {
      const { fontSize, chatFontSize } = await get(a, 'desktop');
      return fontSize === 125 && chatFontSize === 130;
    });
    const field = await showFont(watchedPage);
    assert.equal(await field.inputValue(), '125');
    const view = await refreshOverview();
    const target = machineIn(view, a);
    assert.equal(view.separateWindows, false);
    assert.deepEqual([c, a, l].map((instance) => machineIn(view, instance).mainWindow), ['desktop', 'web', 'web']);
    assert.deepEqual(view.rows.filter(({ id }) => id.startsWith('fontSize@')).map(({ id }) => id).sort(), [fontRow, 'fontSize@mobile']);
    const slots = rowIn(view, fontRow).values[target.id].slots;
    assert.equal(slots.desktop.value.fontSize, 125);
    assert.equal(slots.web.value.fontSize, 120);
    assert.equal(differenceOf(view, fontRow, target)?.state, 'differs');
    assert.equal(differenceOf(view, chatFontRow, target)?.state, 'differs');
    const row = fontSetting();
    await row.getByText(computerView, { exact: true }).waitFor();
    await (await machineCell(panel, row, c)).getByText(`${c.label} (parent, desktop app): 100`, { exact: true }).waitFor();
    await (await fontCell(a)).getByText(`${a.label} desktop app now: 125`, { exact: true }).waitFor();
    await (await fontCell(a)).getByText(`${a.label} browser now: 120`, { exact: true }).waitFor();
    await button(await fontCell(a), copyName(c, a)).waitFor();
    await screenshot(controlPage, '02-visible-differences');
    if (pickerFailure) throw pickerFailure;
  }],
  ['Apply one row to Windows and verify read-back and history', async () => {
    const after = Date.now();
    const apply = button(await fontCell(a), copyName(c, a));
    watchedPage ??= await open(a, { desktopPreferences: true });
    const field = await showFont(watchedPage);
    await liveApply(() => clicked('/apply', apply), [[watchedPage, ({ fontSize }) => fontSize === 100]]);
    await eventually('The open Windows settings display reads 100%', async () => await field.inputValue({ timeout: 500 }) === '100', 3_000);
    await eventually('Windows desktop font read-back', async () => (await get(a, 'desktop')).fontSize === 100);
    assert.equal((await get(a, 'web')).fontSize, 100);
    assert.equal((await get(a, 'mobile')).fontSize, 135);
    await eventually('Windows desktop font difference cleared', async () => {
      const view = await state();
      const target = machineIn(view, a);
      return valueOf(view, fontRow, target)?.fontSize === 100 && !differenceOf(view, fontRow, target);
    });
    assert.equal((await get(a, 'desktop')).chatFontSize, 130, 'Single-row apply did not also apply the chat font');
    assert.equal((await get(l, 'desktop')).fontSize, 115, 'Single-row apply did not change Linux');
    await expectHistory(after, a);
    await checkReceived(a, after);
  }],
  ['Copy the parent desktop value into an open plain browser and check both slots and separate mode', async () => {
    const browserWindow = await open(a);
    try {
      const field = await showFont(browserWindow);
      const before = await field.inputValue();
      assert.notEqual(before, '105', 'Live-test value was not already visible');
      const document = await browserWindow.evaluate(() => performance.timeOrigin);
      const parentBrowserBefore = (await get(c, 'web')).fontSize;
      const phoneBefore = (await get(a, 'mobile')).fontSize;
      await put(c, { fontSize: 105 }, 'desktop');
      await refreshOverview();
      const apply = button(await fontCell(a), copyName(c, a));
      const startedAt = Date.now();
      const [, elapsedMs] = await Promise.all([
        liveApply(() => clicked('/apply', apply), [[browserWindow, ({ fontSize }) => fontSize === 105]]),
        eventually('Windows settings showed 105% within 15 seconds without reload', async () => {
          if (await field.inputValue({ timeout: 250 }) !== '105') return false;
          return await browserWindow.evaluate(() => performance.timeOrigin) === document;
        }, 15_000).then(() => Date.now() - startedAt),
      ]);
      assert.ok(elapsedMs <= 15_000, 'Windows UI updated within 15 seconds');
      assert.equal((await get(a, 'desktop')).fontSize, 105);
      assert.equal((await get(a, 'web')).fontSize, 105);
      assert.equal((await get(a, 'mobile')).fontSize, phoneBefore);
      assert.equal((await get(c, 'web')).fontSize, parentBrowserBefore, 'Parent changed only its desktop slot');
      await save('04-live-window', { before, after: '105', desktop: 105, phoneUnchanged: true, parentBrowserUnchanged: true, sameDocument: true, elapsedMs });
      await screenshot(browserWindow, '04-live-window');

      await put(c, { fontSize: 110 }, 'web');
      await refreshOverview();
      const separate = () => panel.getByRole('switch', { name: 'Each window type separately', exact: true });
      const { state: split } = await clicked('/separate-windows', separate());
      try {
        assert.equal(split.separateWindows, true);
        assert.deepEqual(split.rows.filter(({ id }) => id.startsWith('fontSize@')).map(({ id }) => id).sort(), ['fontSize@desktop', 'fontSize@mobile', 'fontSize@web']);
        const browserCell = await machineCell(panel, fontSetting(browserView), a);
        await liveApply(() => clicked('/apply', button(browserCell, copyName(c, a))), [[browserWindow, ({ fontSize }) => fontSize === 110]]);
        await eventually('The same browser displays the browser-only value', async () => await field.inputValue({ timeout: 500 }) === '110', 3_000);
        assert.equal((await get(a, 'desktop')).fontSize, 105);
        assert.equal((await get(a, 'web')).fontSize, 110);
        assert.equal((await get(a, 'mobile')).fontSize, phoneBefore);
        await save('04-separate-windows', { browser: 110, desktop: 105, phoneUnchanged: true });
        await screenshot(controlPage, '04-separate-windows');
      } finally {
        assert.equal((await clicked('/separate-windows', separate())).state.separateWindows, false);
      }
    } finally {
      for (const page of [browserWindow, watchedPage].filter(Boolean)) {
        await page.context().close();
        pages.delete(page);
      }
    }
  }],
  ['Apply the Theme category to all and clear an absent parent model variant', async () => {
    await put(c, parentTheme, 'desktop');
    for (const instance of [a, l]) {
      await put(instance, targetTheme, 'desktop');
      await put(instance, targetTheme, 'web');
    }
    const untouched = await Promise.all([a, l].map(async (instance) => pickTheme(await get(instance, 'mobile'))));
    await refreshOverview();
    const row = themeSetting();
    await button(row, `Copy ${c.label} → all 2 machines`).waitFor();
    await panel.getByRole('checkbox', { name: /^Theme · \d+$/i }).click();
    await panel.getByText('1 setting selected', { exact: true }).waitFor();
    const qPage = await open(a, { desktopPreferences: true });
    const hPage = await open(l, { desktopPreferences: true });
    const hasTheme = (settings) => Object.entries(parentTheme).every(([key, value]) => settings[key] === value);
    try {
      await liveApply(() => clicked('/apply', button(panel, `Copy 1 setting from ${c.label} to 2 machines`)), [[qPage, hasTheme], [hPage, hasTheme]]);
      await eventually('Both targets persisted all four desktop theme keys', async () => {
        for (const instance of [a, l]) assert.deepEqual(pickTheme(await get(instance, 'desktop')), parentTheme);
        return true;
      });
      for (const [index, instance] of [a, l].entries()) {
        assert.deepEqual(pickTheme(await get(instance, 'web')), parentTheme);
        assert.deepEqual(pickTheme(await get(instance, 'mobile')), untouched[index]);
      }

      const { defaultModel, oldVariant } = await modelFixture();
      await put(c, { defaultModel, defaultVariant: '' });
      await put(a, { defaultModel, defaultVariant: oldVariant });
      assert.equal((await get(c)).defaultVariant, undefined, 'Parent variant is actually absent');
      assert.equal((await get(a)).defaultVariant, oldVariant, 'Target variant exists before apply');
      await refreshOverview();
      const cell = await machineCell(panel, settingRow(panel, 'Default model', 'All views'), a);
      const cleared = (saved) => saved.defaultModel === defaultModel && !Object.hasOwn(saved, 'defaultVariant');
      await liveApply(() => clicked('/apply', button(cell, copyName(c, a))), [[qPage, cleared]]);
      assert.ok(cleared(await get(a)), 'Windows model variant stayed cleared');
      await save('05-group-readback', { theme: parentTheme, clearedWindowsDefaultVariant: true });
    } finally {
      for (const page of [qPage, hPage]) {
        await page.context().close();
        pages.delete(page);
      }
    }
  }],
  ['Keep a Linux difference and follow it again', async () => {
    const before = await refreshOverview();
    const target = machineIn(before, l);
    const group = rowIn(before, fontRow).group;
    const grouped = before.rows.filter((row) => row.group === group).map(({ id }) => id);
    assert.equal(differenceOf(before, fontRow, target)?.state, 'differs');
    await button(await fontCell(l), /^More\b/i).click();
    await clicked('/keep-different', button(panel, 'Keep different here').or(panel.getByRole('menuitem', { name: 'Keep different here', exact: true })).first());
    const kept = await eventually('Linux difference was removed from the count', async () => {
      const view = await state();
      return grouped.every((id) => differenceOf(view, id, target)?.state === 'keepDifferent') && view;
    });
    assert.equal(kept.counts.differences, before.counts.differences - 1);
    await showAll();
    await clicked('/keep-different', button(await fontCell(l), 'Follow again'));
    const restored = await eventually('Linux difference returned to the count', async () => {
      const view = await state();
      return grouped.every((id) => differenceOf(view, id, target)?.state === 'differs') && view;
    });
    assert.equal(restored.counts.differences, before.counts.differences);
  }],
  ['Turn Look off for Windows and show not followed', async () => {
    await put(a, { fontSize: 140 }, 'desktop');
    await put(a, { fontSize: 145 }, 'web');
    await refreshOverview();
    await setLookFollowing(a, false);
    await showAll();
    const view = await state();
    assert.equal(differenceOf(view, fontRow, machineIn(view, a))?.state, 'notFollowed');
    await (await fontCell(a)).getByText('Not followed', { exact: true }).waitFor();
    await screenshot(controlPage, '07-not-followed');
  }],
  ['Take Windows browser font into both parent computer slots', async () => {
    await setLookFollowing(a, true);
    const parentWindow = await open(c, { desktopPreferences: true });
    await button(await fontCell(a), /^More\b/i).click();
    const take = button(panel, copyName(a, c)).or(panel.getByRole('menuitem', { name: copyName(a, c), exact: true })).first();
    try {
      await liveApply(() => clicked('/apply', take), [[parentWindow, ({ fontSize }) => fontSize === 145]]);
    } finally {
      await parentWindow.context().close();
      pages.delete(parentWindow);
    }
    assert.equal((await get(c, 'desktop')).fontSize, 145);
    assert.equal((await get(c, 'web')).fontSize, 145);
    assert.equal((await get(a, 'desktop')).fontSize, 140);
    assert.equal((await get(a, 'web')).fontSize, 145);
    assert.equal((await get(l, 'desktop')).fontSize, 115);
  }],
  ['Reject a stale apply without changing either value', async () => {
    const originalParentFont = (await get(c, 'desktop')).fontSize;
    await put(a, { fontSize: 155 }, 'desktop');
    await refresh();
    const before = await state();
    const item = itemFor(before, fontRow, machineIn(before, c), machineIn(before, a));
    const originalTargetDesktop = (await get(a, 'desktop')).fontSize;
    await put(a, { fontSize: 165 }, 'web');
    await expectApply(item, 'stale');
    assert.equal((await get(a, 'web')).fontSize, 165);
    assert.equal((await get(a, 'desktop')).fontSize, originalTargetDesktop);
    assert.equal((await get(c, 'desktop')).fontSize, originalParentFont);
  }],
  ['Block a missing Linux theme with a visible reason and no write', async () => {
    const missing = 'cv-unavailable-theme.example';
    const former = pickTheme(await get(l, 'desktop'));
    const { themes } = await api(l, '/api/config/themes');
    assert.ok(Array.isArray(themes) && !themes.some((theme) => theme.metadata.id === missing), 'Fixture is not a Linux custom theme');
    await put(c, { ...parentTheme, darkThemeId: missing, themeId: missing }, 'desktop');
    const view = await refreshOverview();
    const target = machineIn(view, l);
    const item = itemFor(view, themeRow, machineIn(view, c), target);
    const difference = differenceOf(view, themeRow, target);
    assert.equal(difference?.state, 'blocked');
    assert.match(difference.reason ?? '', /\S/, 'Missing theme has a reason');
    const cell = await machineCell(panel, themeSetting(), l);
    await cell.getByText(difference.reason, { exact: false }).waitFor();
    assert.equal(await button(cell, copyName(c, l)).count(), 0);
    await expectApply(item, 'blocked');
    assert.deepEqual(pickTheme(await get(l, 'desktop')), former);
    await screenshot(controlPage, '10-missing-theme');
  }],
  ['Report Linux offline, refuse apply, then see it return online', async () => {
    const before = await refresh();
    const item = itemFor(before, fontRow, machineIn(before, c), machineIn(before, l));
    await stop(l);
    await guard('Linux stopped for the offline check');
    try {
      const offline = await refreshOverview();
      const target = machineIn(offline, l);
      assert.equal(target.online, false);
      assert.ok(offline.rows.every(({ values, differences }) => !Object.hasOwn(values, target.id)
        && !differences.some(({ machineId }) => machineId === target.id)), 'No Linux values or differences while offline');
      await expectMachineBadge(l, 'Offline');
      await screenshot(controlPage, '11-linux-offline');
      await expectApply(item, 'offline');
    } finally {
      if (!guardFailed) {
        await start(l);
        await waitForService(l);
      }
    }
    const online = await refreshOverview();
    assert.equal(machineIn(online, l).online, true);
    assert.equal(valueOf(online, fontRow, machineIn(online, l))?.fontSize, 115);
    await expectMachineBadge(l, 'Online');
    await screenshot(controlPage, '11-linux-back-online');
  }],
  ['Apply the phone-only padding from a card', async () => {
    await put(c, { padding: 125 }, 'mobile');
    await put(l, { padding: 110 }, 'mobile');
    const desktopBefore = (await get(l, 'desktop')).padding;
    const view = await refresh();
    assert.equal(differenceOf(view, phoneRow, machineIn(view, l))?.state, 'differs');
    const phone = await open(c, { mobile: true });
    assert.equal(await phone.evaluate(() => window.__OPENCHAMBER_SURFACE__), 'mobile');
    const mobilePanel = await openPanel(phone, true);
    await chooseMachine(mobilePanel, /^(?:Choose |Select )?(?:a )?Machine\b/i, l);
    assert.equal(await mobilePanel.getByRole('table').count(), 0, 'Phone uses cards instead of a table');
    const card = settingCard(mobilePanel, 'Padding', phoneView);
    await card.getByText(`${l.label} now: 110`, { exact: true }).waitFor();
    await card.getByText(`${c.label} (parent): 125`, { exact: true }).waitFor();
    await screenshot(phone, '12-phone-before');
    const targetWindow = await open(l, { mobile: true });
    try {
      await liveApply(() => panelAction('/apply', () => button(card, copyName(c, l)).tap(), phone), [[targetWindow, ({ padding }) => padding === 125]], mobilePanel);
    } finally {
      await targetWindow.context().close();
      pages.delete(targetWindow);
    }
    await eventually('Linux phone padding changed', async () => (await get(l, 'mobile')).padding === 125);
    assert.equal((await get(l, 'desktop')).padding, desktopBefore);
    await screenshot(phone, '12-phone-after');
  }],
  ['Check service privacy and audit settings API requests on all proxies', async () => {
    await checkRequestAudit();
    await privacyCheck();
  }],
];

async function run() {
  await guard('Preflight');
  const offlineAndPhone = process.argv.includes('--offline-and-phone');
  const pairingAndLive = process.argv.includes('--pairing-and-live');
  const provisioning = process.argv.includes('--provisioning');
  for (const [index, [label, step]] of steps.entries()) {
    cancellation.signal.throwIfAborted();
    const number = index + 1;
    if (offlineAndPhone && ![1, 11, 12].includes(number)) continue;
    if ((pairingAndLive && number > 4) || (provisioning && number > 1)) break;
    await pulse(`step ${number}: ${label}`);
    console.log(`${number}. ${label}`);
    let failure;
    try {
      await step();
      results.push({ number, label, result: 'pass' });
    } catch (error) {
      failure = error;
      results.push({ number, label, result: 'fail', error: secretFree(error.stack ?? String(error)) });
    } finally {
      try {
        await save('results', results);
      } finally {
        await guard(`Step ${number}: ${label}`);
      }
    }
    if (failure) {
      for (const [index, page] of Array.from(pages).entries()) {
        await screenshot(page, `step-${number}-error-page-${index}`).catch(() => {});
      }
      console.error(`Step ${number}: ${secretFree(failure.message ?? String(failure))}`);
      process.exitCode = 1;
      if (number === 1 && (!panel || !(await state().catch(() => null))?.machines?.length)) break;
    }
    if (offlineAndPhone && number === 1) {
      const view = await state();
      const parent = await bridge('/parent', { id: machineIn(view, c).id });
      assert.equal(parent.ok, true);
      await guard('Selected the parent for focused replay');
    }
  }
}

async function cleanUp() {
  const failures = [];
  const cleanup = Array.from(started).reverse();
  if (stopped.has(l)) cleanup.push(l);
  for (const instance of cleanup) {
    try {
      await stop(instance, true);
    } catch (error) {
      failures.push(`${instance.name}: ${secretFree(error.message)}`);
    }
  }
  for (const proxy of proxies) {
    try {
      await proxy.close();
    } catch (error) {
      failures.push(`proxy: ${secretFree(error.message)}`);
    }
  }
  try {
    await checkRequestAudit();
  } catch (error) {
    failures.push(secretFree(error.message));
  }
  if (wslHold) {
    try {
      if (wslHold.exitCode === null && wslHold.signalCode === null) {
        const exited = once(wslHold, 'exit', { signal: AbortSignal.timeout(10_000) });
        wslHold.stdin.end();
        await exited;
      }
    } catch (error) {
      wslHold.kill();
      failures.push(`WSL hold: ${secretFree(error.message)}`);
    }
  }
  try {
    await browser?.close();
  } catch (error) {
    failures.push(`browser: ${secretFree(error.message)}`);
  }
  try {
    await guard('After shutdown');
  } catch (error) {
    failures.push(error.message);
  }
  await save('cleanup', {
    stopped: instances.filter((instance) => stopped.has(instance)).map(({ name }) => name),
    running: instances.filter((instance) => started.has(instance)).map(({ name }) => name),
    failures, guardFailed,
  });
  if (failures.length) throw new Error(failures.join('\n'));
}

for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => cancellation.abort(new Error(signal)));
await mkdir(out, { recursive: true });
await mkdir(runRoot, { recursive: true });
await mkdir(join(repo, 'spike', 'fronts'), { recursive: true });
try {
  await run();
} catch (error) {
  console.error(secretFree(error.stack ?? String(error)));
  process.exitCode = 1;
} finally {
  try {
    await cleanUp();
  } catch (error) {
    console.error(secretFree(error.stack ?? String(error)));
    process.exitCode = 1;
  }
}
