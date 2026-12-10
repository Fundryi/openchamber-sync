import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { applyItems, STALE_TEXT } from '../src/service/apply.ts';
import type { ApplyDeps, ApplyItem, MachineRows, RowWriteResult, WriteItem } from '../src/service/apply.ts';
import { parseAppConnections, readAppConnections } from '../src/service/app-connections.ts';
import type { AppConnection } from '../src/service/app-connections.ts';
import { createAvailability } from '../src/service/availability.ts';
import { createInventory } from '../src/service/inventory.ts';
import { createControl, FROM_REMOTE_INSTANCES, isPlainHttp, RELAY_CONNECTING_TEXT, SWITCHED_OFF, THIS_MACHINE_TEXT } from '../src/service/control.ts';
import type { RelayInfo } from '../src/service/relay/crypto.ts';
import { createRelays } from '../src/service/relay/relays.ts';
import type { Tunnel, TunnelState } from '../src/service/relay/tunnel.ts';
import { createHandler, STILL_WORKING } from '../src/service/routes.ts';
import http from 'node:http';
import type { State } from '../src/service/control.ts';
import { combinedHash, computeDifferences, defaultCategories, hashOf, ROW_BY_ID, ROW_DEFS, sameValue } from '../src/service/differences.ts';
import type { DiffInput, Values } from '../src/service/differences.ts';
import { packageZip, PACKAGE_FILES, storedZip } from '../src/service/package-zip.ts';
import { createPeer, PEER_PATHS } from '../src/service/peer.ts';
import type { Peer } from '../src/service/peer.ts';
import { BRIDGE_PATH } from '../src/service/reader.ts';
import { watchSettings } from '../src/service/signal.ts';
import type { Doc } from '../src/service/reader.ts';
import type { Secret, SecretName, Secrets } from '../src/service/secure-file.ts';
import { FILE_NAME, openStore } from '../src/service/store.ts';

const P = '00000000000000a1';
const M = '00000000000000b2';
const URLS: Record<string, string> = { [P]: 'http://192.0.2.10:3000', [M]: 'http://192.0.2.20:3000' };
const VERSION = '9.9.9';
const KEY_A = 'a'.repeat(64);
const KEY_B = 'b'.repeat(64);

const memorySecrets = () => {
  const map = new Map<SecretName, Secret>();
  const secrets: Secrets = {
    get: async (name) => map.get(name),
    set: async (name, value) => {
      map.set(name, value);
    },
    delete: async (name) => {
      map.delete(name);
    },
  };
  return { secrets, map };
};

const tempDir = async (t: TestContext): Promise<string> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ocsync-control-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
};

const prefs = (fields: Record<string, unknown>) => JSON.stringify({ version: 1, fields: Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, { updatedAt: 1, value }])) });

const valuesWith = (entries: Record<string, Doc | null>): Values => Object.fromEntries(ROW_DEFS.map((row) => [row.id, Object.hasOwn(entries, row.id) ? entries[row.id] as Values[string] : null]));

const diffInput = (over: Partial<DiffInput> = {}): DiffInput => ({
  machineIds: [P, M],
  values: { [P]: valuesWith({ 'fontSize@desktop': { fontSize: 110 } }), [M]: valuesWith({ 'fontSize@desktop': { fontSize: 120 } }) },
  parentId: P,
  follow: { [M]: { categories: defaultCategories(), keepDifferent: [] } },
  blocked: {},
  didNotStick: {},
  firstSeen: {},
  lastHashes: {},
  lastSeenAt: 0,
  now: 1000,
  separate: true,
  ...over,
});

test('rows are one per catalog unit and shown view; per-view settings never get a shared row', () => {
  assert.ok(ROW_BY_ID.has('fontSize@desktop') && ROW_BY_ID.has('fontSize@web') && ROW_BY_ID.has('fontSize@mobile'));
  assert.ok(!ROW_BY_ID.has('fontSize') && !ROW_BY_ID.has('fontSize@vscode'));
  assert.deepEqual(ROW_BY_ID.get('theme@mobile')!.keys, ['useSystemTheme', 'lightThemeId', 'darkThemeId', 'themeId']);
  assert.equal(ROW_BY_ID.get('defaultModel')!.view, 'all');
  assert.equal(ROW_BY_ID.get('defaultModel')!.reloadOnly, true);
  for (const row of ROW_DEFS) assert.ok(row.entries.every((entry) => entry.perSurface === (row.view !== 'all')), row.id);
});

test('hashes cover every key a row writes, compare:false keys included, while equality still skips them', () => {
  assert.equal(hashOf(null), createHash('sha256').update('null').digest('hex'));
  assert.notEqual(hashOf({ lightThemeId: 'a', themeId: 'x' }), hashOf({ lightThemeId: 'a', themeId: 'y' }));
  assert.equal(hashOf({ themeId: 'x', lightThemeId: 'a' }), hashOf({ lightThemeId: 'a', themeId: 'x' }));
  assert.ok(sameValue(ROW_BY_ID.get('theme@web')!, { lightThemeId: 'a', themeId: 'x' }, { lightThemeId: 'a', themeId: 'y' }));
});

test('differences carry state, since and changedOn, and only counted states count', () => {
  const first = computeDifferences(diffInput());
  const row = first.rows.find((item) => item.id === 'fontSize@desktop')!;
  assert.deepEqual(row.differences, [{ machineId: M, state: 'differs', since: 1000, changedOn: 'unknown' }]);
  assert.deepEqual(first.counts, { differences: 1, new: 1 });
  assert.equal(first.rows.filter((item) => item.differences.length > 0).length, 1);

  const kept = computeDifferences(diffInput({ firstSeen: first.firstSeen, lastHashes: first.hashes, now: 2000, lastSeenAt: 1500 }));
  assert.deepEqual(kept.rows.find((item) => item.id === 'fontSize@desktop')!.differences[0], { machineId: M, state: 'differs', since: 1000, changedOn: 'unknown' });
  assert.deepEqual(kept.counts, { differences: 1, new: 0 });

  const moved = computeDifferences(diffInput({
    values: { [P]: valuesWith({ 'fontSize@desktop': { fontSize: 100 } }), [M]: valuesWith({ 'fontSize@desktop': { fontSize: 120 } }) },
    firstSeen: first.firstSeen, lastHashes: first.hashes, now: 3000,
  }));
  assert.deepEqual(moved.rows.find((item) => item.id === 'fontSize@desktop')!.differences[0], { machineId: M, state: 'differs', since: 3000, changedOn: 'parent' });

  const equal = valuesWith({ 'fontSize@desktop': { fontSize: 110 } });
  const fresh = computeDifferences(diffInput({ values: { [P]: equal, [M]: equal } }));
  const appeared = computeDifferences(diffInput({ lastHashes: fresh.hashes, now: 4000 }));
  assert.equal(appeared.rows.find((item) => item.id === 'fontSize@desktop')!.differences[0]!.changedOn, 'machine');
  assert.deepEqual(computeDifferences(diffInput({ values: { [P]: equal, [M]: equal }, firstSeen: first.firstSeen })).firstSeen, {});

  const states = computeDifferences(diffInput({
    values: {
      [P]: valuesWith({ 'fontSize@desktop': { fontSize: 110 }, defaultModel: { defaultModel: 'a/b' }, diffLayoutPreference: { diffLayoutPreference: 'split' }, 'padding@web': { padding: 100 }, 'theme@web': { lightThemeId: 'x', themeId: 'x' } }),
      [M]: valuesWith({ 'fontSize@desktop': { fontSize: 120 }, defaultModel: { defaultModel: 'a/c' }, diffLayoutPreference: { diffLayoutPreference: 'unified' }, 'padding@web': { padding: 120 }, 'theme@web': { lightThemeId: 'x', themeId: 'y' } }),
    },
    follow: { [M]: { categories: { ...defaultCategories(), look: false }, keepDifferent: ['diffLayoutPreference'] } },
    blocked: { [`${M}|defaultModel`]: 'model "a/b" is not available on Laptop' },
    didNotStick: { [`${M}|padding@web`]: { hash: hashOf({ padding: 120 }) } },
  }));
  const stateOf = (id: string) => states.rows.find((item) => item.id === id)!.differences.map(({ state, reason, fix }) => ({ state, reason, fix }));
  assert.deepEqual(stateOf('fontSize@desktop'), [{ state: 'notFollowed', reason: undefined, fix: undefined }]);
  assert.deepEqual(stateOf('defaultModel'), [{ state: 'blocked', reason: 'model "a/b" is not available on Laptop', fix: 'force' }]);
  assert.equal(stateOf('diffLayoutPreference')[0]!.state, 'keepDifferent');
  assert.equal(stateOf('padding@web')[0]!.state, 'notFollowed');
  assert.deepEqual(stateOf('theme@web'), []);
  const defaults = computeDifferences(diffInput({
    values: {
      [P]: valuesWith({ zenModel: null, defaultModel: { defaultModel: 'a/b' }, 'theme@web': { lightThemeId: 'x' } }),
      [M]: valuesWith({ zenModel: { zenModel: 'zen/x' }, defaultModel: { defaultModel: 'a/c', defaultVariant: 'high' }, 'theme@web': { lightThemeId: 'y', useSystemTheme: true } }),
    },
  }));
  const reasonOf = (id: string) => defaults.rows.find((item) => item.id === id)!.differences.map(({ state, reason, fix }) => `${state}: ${reason}${fix ? ` [${fix}]` : ''}`);
  const unknownDefault = 'OpenChamber\'s default on the parent. Settings Sync does not know that default, so it cannot reset it.';
  assert.deepEqual(reasonOf('zenModel'), [`blocked: zenModel uses ${unknownDefault}`]);
  assert.deepEqual(reasonOf('defaultModel'), ['differs: undefined']);
  assert.deepEqual(reasonOf('theme@web'), [`blocked: useSystemTheme uses ${unknownDefault}`]);
  assert.equal(states.counts.differences, 1);

  const proven = computeDifferences(diffInput({
    values: {
      [P]: valuesWith({ 'fontSize@desktop': null, 'chatFontSize@desktop': null, 'sidebarShowWorkSection@desktop': null, 'sidebarKeepWorkInPlace@desktop': null, defaultModel: { defaultModel: 'a/b' }, autoDeleteAfterDays: null }),
      [M]: valuesWith({ 'fontSize@desktop': { fontSize: 130 }, 'chatFontSize@desktop': { chatFontSize: 100 }, 'sidebarShowWorkSection@desktop': { sidebarShowWorkSection: true }, 'sidebarKeepWorkInPlace@desktop': { sidebarKeepWorkInPlace: true }, defaultModel: { defaultModel: 'a/c' }, autoDeleteAfterDays: { autoDeleteAfterDays: 30 } }),
    },
    blocked: { [`${M}|defaultModel`]: 'model "a/b" is not available on Laptop' },
  }));
  const fixOf = (id: string) => proven.rows.find((item) => item.id === id)!.differences.map(({ state, fix }) => `${state}${fix ? ` ${fix}` : ''}`);
  assert.deepEqual(fixOf('fontSize@desktop'), ['blocked reset']);
  assert.deepEqual(fixOf('sidebarKeepWorkInPlace@desktop'), ['blocked reset']);
  assert.deepEqual(fixOf('chatFontSize@desktop'), []);
  assert.deepEqual(fixOf('sidebarShowWorkSection@desktop'), []);
  assert.deepEqual(fixOf('autoDeleteAfterDays'), []);
  assert.deepEqual(fixOf('defaultModel'), ['blocked force']);
  assert.equal(proven.counts.differences, 3);
  const both = computeDifferences(diffInput({
    values: { [P]: valuesWith({ defaultModel: null }), [M]: valuesWith({ defaultModel: { defaultModel: 'a/c' } }) },
    blocked: { [`${M}|defaultModel`]: 'model "a/c" is not available on Laptop' },
  }));
  assert.deepEqual(both.rows.find((item) => item.id === 'defaultModel')!.differences.map(({ fix }) => fix ?? null), [null]);

  const hidden = computeDifferences(diffInput({
    values: {
      [P]: valuesWith({ 'theme@web': { lightThemeId: 'openchamber-light', darkThemeId: 'openchamber-dark' }, 'wideChatLayoutEnabled@desktop': { wideChatLayoutEnabled: true } }),
      [M]: valuesWith({ 'theme@web': { lightThemeId: 'onedarkpro-light', darkThemeId: 'jetbrains-dark', themeId: 'jetbrains-dark' }, 'chatWidth@desktop': { chatWidth: 'wider' }, 'chatWidth@web': { chatWidth: 'wider' } }),
    },
  }));
  const hiddenOf = (id: string) => hidden.rows.find((item) => item.id === id)!.differences.map(({ state, fix }) => `${state}${fix ? ` ${fix}` : ''}`);
  assert.deepEqual(hiddenOf('theme@web'), ['differs']);
  assert.deepEqual(hiddenOf('chatWidth@desktop'), []);
  assert.deepEqual(hiddenOf('chatWidth@web'), ['blocked reset']);
});

test('views of one setting with equal values and equal difference states share a group, and counts take each group once', () => {
  const theme = (light: string) => ({ lightThemeId: light, darkThemeId: 'aura-dark' });
  const result = computeDifferences(diffInput({
    values: {
      [P]: valuesWith({ 'theme@desktop': theme('ayu-light'), 'theme@web': theme('ayu-light'), 'theme@mobile': theme('ayu-light'), 'fontSize@desktop': { fontSize: 110 }, 'fontSize@web': { fontSize: 110 }, 'fontSize@mobile': { fontSize: 110 }, locale: { locale: 'de' } }),
      [M]: valuesWith({ 'theme@desktop': theme('aura-light'), 'theme@web': theme('aura-light'), 'theme@mobile': theme('aura-light'), 'fontSize@desktop': { fontSize: 120 }, 'fontSize@web': { fontSize: 120 }, 'fontSize@mobile': { fontSize: 100 }, locale: { locale: 'en' } }),
    },
  }));
  const groupOf = (id: string) => result.rows.find((row) => row.id === id)!.group;
  assert.deepEqual(['theme@desktop', 'theme@web', 'theme@mobile'].map(groupOf), Array(3).fill('theme@desktop+web+mobile'));
  assert.deepEqual(['fontSize@desktop', 'fontSize@web', 'fontSize@mobile'].map(groupOf), ['fontSize@desktop+web', 'fontSize@desktop+web', 'fontSize@mobile']);
  assert.equal(groupOf('locale'), 'locale');
  assert.equal(groupOf('padding@web'), 'padding@desktop+web+mobile');
  assert.deepEqual(result.counts, { differences: 4, new: 4 });

  const kept = computeDifferences(diffInput({
    values: {
      [P]: valuesWith({ 'padding@desktop': { padding: 100 }, 'padding@web': { padding: 100 }, 'padding@mobile': { padding: 100 } }),
      [M]: valuesWith({ 'padding@desktop': { padding: 120 }, 'padding@web': { padding: 120 }, 'padding@mobile': { padding: 120 } }),
    },
    follow: { [M]: { categories: defaultCategories(), keepDifferent: ['padding@web'] } },
  }));
  const padding = (id: string) => kept.rows.find((row) => row.id === id)!.group;
  assert.deepEqual(['padding@desktop', 'padding@web', 'padding@mobile'].map(padding), ['padding@desktop+mobile', 'padding@web', 'padding@desktop+mobile']);
  assert.deepEqual(kept.counts, { differences: 1, new: 1 });
});

test('an offline machine shows no values and no differences, and keeps its first-seen times', () => {
  const first = computeDifferences(diffInput());
  const offline = computeDifferences(diffInput({ values: { [P]: diffInput().values[P] }, firstSeen: first.firstSeen }));
  const row = offline.rows.find((item) => item.id === 'fontSize@desktop')!;
  assert.deepEqual(Object.keys(row.values), [P]);
  assert.deepEqual(row.differences, []);
  assert.deepEqual(offline.firstSeen, first.firstSeen);
  const parentOff = computeDifferences(diffInput({ values: { [M]: diffInput().values[M] }, firstSeen: first.firstSeen }));
  assert.equal(parentOff.counts.differences, 0);
  assert.deepEqual(parentOff.firstSeen, first.firstSeen);
});


test('the store saves choices atomically, drops unknown entries, and sets aside an unreadable file', async (t) => {
  const dir = await tempDir(t);
  const store = await openStore(dir);
  await store.update((data) => {
    data.machines.push({ id: P, name: 'Parent', url: URLS[P]!, addedAt: 1, source: 'link' });
    data.parentId = P;
    data.follow[P] = { categories: defaultCategories(), keepDifferent: ['locale', 'nope'] };
    for (let index = 0; index < 250; index += 1) data.history.push({ at: index, text: `entry ${index}` });
    data.history.push({ at: 300, text: 'Copied', kind: 'applied', rowId: 'fontSize@web', from: P, to: 'not-an-id', category: 'look', on: true });
    data.history.push({ at: 301, text: 'Odd', kind: 'unknown' as never, rowId: 'nope' });
  });
  const again = await openStore(dir);
  assert.equal(again.get().parentId, P);
  assert.deepEqual(again.get().follow[P]!.keepDifferent, ['locale']);
  assert.equal(again.get().history.length, 200);
  assert.equal(again.get().history[0]!.text, 'entry 52');
  assert.deepEqual(again.get().history.slice(-2), [
    { at: 300, text: 'Copied', kind: 'applied', rowId: 'fontSize@web', from: P, category: 'look', on: true },
    { at: 301, text: 'Odd' },
  ]);
  assert.deepEqual((await fs.readdir(dir)).sort(), [FILE_NAME]);
  await fs.writeFile(path.join(dir, FILE_NAME), '{ broken');
  const reset = await openStore(dir, () => 42);
  assert.deepEqual(reset.get().machines, []);
  assert.match(reset.resetNotice ?? '', /could not be read/);
  assert.deepEqual((await fs.readdir(dir)).sort(), [`${FILE_NAME}.unreadable-42`]);
});

test('app connections come from the desktop settings file; anything unreadable or unknown gives none, and relay-only or tokenless hosts are skipped', async (t) => {
  const root = {
    desktopLocalPort: 47210,
    desktopLocalClientToken: 'local-token-secret',
    desktopHosts: [
      { id: 'srv', label: 'Server', url: 'http://192.0.2.30:3000/', apiUrl: 'http://192.0.2.30:3001', clientToken: 'srv-token-secret' },
      { id: 'lap', label: '', url: 'http://laptop.test:3000', clientToken: 'lap-token' },
      { id: 'relay', label: 'Away', url: 'relay://abc', clientToken: 'x', relay: {} },
      { id: 'notoken', label: 'No token', url: 'http://192.0.2.31:3000' },
      { id: 'local', label: 'Fake local', url: 'http://192.0.2.32:3000', clientToken: 'y' },
      'junk',
    ],
  };
  assert.deepEqual(parseAppConnections(root), [
    { key: 'local', name: 'This PC', url: 'http://127.0.0.1:47210', token: 'local-token-secret' },
    { key: 'srv', name: 'Server', url: 'http://192.0.2.30:3001', token: 'srv-token-secret' },
    { key: 'lap', name: 'laptop.test', url: 'http://laptop.test:3000', token: 'lap-token' },
  ]);
  assert.deepEqual(parseAppConnections({ desktopHosts: 'changed format' }), []);
  assert.deepEqual(parseAppConnections({ desktopLocalPort: 47210 }), [{ key: 'local', name: 'This PC', url: 'http://127.0.0.1:47210', token: '' }]);
  assert.deepEqual(parseAppConnections(null), []);
  const dir = await tempDir(t);
  assert.deepEqual(await readAppConnections(dir), []);
  await fs.writeFile(path.join(dir, 'settings.json'), '{ half written');
  assert.deepEqual(await readAppConnections(dir), []);
  await fs.writeFile(path.join(dir, 'settings.json'), JSON.stringify(root));
  assert.equal((await readAppConnections(dir)).length, 3);
});


const newPeer = async (t: TestContext, fields: Record<string, unknown> | null, id = 'fffffffffffffff1', version = VERSION) => {
  const instanceDir = await tempDir(t);
  if (fields !== null) await fs.writeFile(path.join(instanceDir, 'preferences.json'), prefs(fields));
  const dataDir = path.join(instanceDir, 'guest-data', 'openchamber-sync');
  return { instanceDir, dataDir, peer: createPeer({ instanceDir, dataDir, version, instanceId: () => id, log: () => {} }) };
};

const claimBody = (controlId: string, key: string, currentKey?: string) => ({ controlId, controlName: `Control ${controlId.slice(-1)}`, key, ...(currentKey ? { currentKey } : {}) });

test('peer: reading and writing need the claim key; a claim holds until its key or a local reset frees it', async (t) => {
  const { peer, dataDir } = await newPeer(t, { locale: 'de', projects: [{ path: 'private' }] });
  assert.deepEqual(await peer.read({ key: KEY_A }), { ok: false, code: 'notManaged', text: 'Settings Sync on this machine is not managed from there.' });
  assert.deepEqual(await peer.hello(), { version: VERSION, instance: 'fffffffffffffff1' });
  assert.deepEqual(await peer.claim(claimBody('00000000000000c1', KEY_A)), { ok: true });
  assert.deepEqual(await peer.hello(), { version: VERSION, instance: 'fffffffffffffff1', managedBy: { name: 'Control 1', id: '00000000000000c1' } });
  const other = await peer.claim(claimBody('00000000000000c2', KEY_B));
  assert.deepEqual(other, { ok: false, code: 'managedElsewhere', text: 'That machine is managed from Control 1.', managedBy: { name: 'Control 1', id: '00000000000000c1' } });
  assert.deepEqual(await peer.claim(claimBody('00000000000000c2', KEY_B, KEY_B)), other);
  assert.deepEqual(await peer.claim(claimBody('00000000000000c1', KEY_A)), { ok: true });
  const read = await peer.read({ key: KEY_A });
  assert.ok(read.ok);
  assert.deepEqual(read.rows.locale, { locale: 'de' });
  assert.equal(read.rows.zenModel, null);
  assert.equal(Object.keys(read.rows).length, ROW_DEFS.length);
  assert.ok(!JSON.stringify(read).includes('private'));
  assert.ok(!(await fs.readFile(path.join(dataDir, 'claim.json'), 'utf8')).includes(KEY_A));
  assert.deepEqual(await peer.read({ key: KEY_B }), { ok: false, code: 'notManaged', text: 'Settings Sync on this machine is not managed from there.' });
  await peer.reset();
  assert.deepEqual(await peer.hello(), { version: VERSION, instance: 'fffffffffffffff1' });
  assert.deepEqual(await peer.claim(claimBody('00000000000000c2', KEY_B)), { ok: true });
  assert.deepEqual(await peer.release({ key: KEY_A }), { ok: false, code: 'notManaged', text: 'Settings Sync on this machine is not managed from there.' });
  assert.deepEqual(await peer.release({ key: KEY_B }), { ok: true });
  assert.deepEqual(await peer.hello(), { version: VERSION, instance: 'fffffffffffffff1' });
});

test('peer: a write checks the hash of its own projection, so a change or an unexpected absence there is stale', async (t) => {
  const { peer, instanceDir } = await newPeer(t, { locale: 'de', defaultModel: 'a/c' });
  await peer.claim(claimBody('00000000000000c1', KEY_A));
  const answer = await peer.write({ key: KEY_A, items: [
    { rowId: 'locale', value: { locale: 'fr' }, expectHash: hashOf({ locale: 'de' }) },
    { rowId: 'defaultModel', value: { defaultModel: 'a/b' }, expectHash: hashOf({ defaultModel: 'a/c', defaultVariant: 'high' }) },
    { rowId: 'uiFont', value: { uiFont: 'not-a-font' }, expectHash: hashOf(null) },
    { rowId: 'fontSize@web', value: { fontSize: 120 }, expectHash: hashOf(null) },
  ] });
  assert.deepEqual(answer, { ok: true, results: [{ rowId: 'locale', result: 'applied' }, { rowId: 'defaultModel', result: 'stale' }, { rowId: 'uiFont', result: 'invalid' }, { rowId: 'fontSize@web', result: 'applied' }] });
  const saved = JSON.parse(await fs.readFile(path.join(instanceDir, 'preferences.json'), 'utf8'));
  assert.equal(saved.fields.locale.value, 'fr');
  assert.equal(saved.fields.defaultModel.value, 'a/c');
  assert.equal(saved.fields.fontSize.surfaces.web.value, 120);
  assert.deepEqual(await peer.write({ key: KEY_B, items: [] }), { ok: false, code: 'notManaged', text: 'Settings Sync on this machine is not managed from there.' });
  for (const items of [[], [{ rowId: 'projects', value: {}, expectHash: hashOf(null) }], [{ rowId: 'locale', value: 'x', expectHash: hashOf(null) }]]) {
    assert.deepEqual(await peer.write({ key: KEY_A, items }), { ok: false, code: 'invalid', text: 'The request is malformed.' });
  }
  const fresh = await newPeer(t, null);
  await fresh.peer.claim(claimBody('00000000000000c1', KEY_A));
  const empty = await fresh.peer.read({ key: KEY_A });
  assert.ok(empty.ok && Object.values(empty.rows).every((value) => value === null));
  assert.equal((await fresh.peer.write({ key: KEY_A, items: [{ rowId: 'locale', value: { locale: 'de' }, expectHash: hashOf(null) }] })).ok, false);
});

const zipEntries = (zip: Buffer): { name: string; data: string; flags: number; method: number }[] => {
  const entries = [];
  let offset = 0;
  while (zip.readUInt32LE(offset) === 0x04034b50) {
    const flags = zip.readUInt16LE(offset + 6);
    const method = zip.readUInt16LE(offset + 8);
    const size = zip.readUInt32LE(offset + 18);
    const nameLength = zip.readUInt16LE(offset + 26);
    const extra = zip.readUInt16LE(offset + 28);
    const name = zip.subarray(offset + 30, offset + 30 + nameLength).toString('utf8');
    const start = offset + 30 + nameLength + extra;
    entries.push({ name, data: zip.subarray(start, start + size).toString('utf8'), flags, method });
    offset = start + size;
  }
  assert.equal(zip.readUInt32LE(offset), 0x02014b50);
  assert.equal(zip.readUInt32LE(zip.length - 22), 0x06054b50);
  return entries;
};

test('the package ZIP holds only the package files, stored, without data descriptors', async (t) => {
  const root = await tempDir(t);
  for (const name of [...PACKAGE_FILES, 'src/secret.ts', 'node_modules/x/index.js', 'spike/notes.md']) {
    await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await fs.writeFile(path.join(root, name), `content of ${name}`);
  }
  const entries = zipEntries(await packageZip(root));
  assert.deepEqual(entries.map((entry) => entry.name), [...PACKAGE_FILES]);
  assert.ok(entries.every((entry) => entry.method === 0 && (entry.flags & 0x0009) === 0 && entry.data === `content of ${entry.name}`));
  await fs.rm(path.join(root, 'service', 'main.js'));
  await assert.rejects(packageZip(root), /no service\/main\.js/);
  assert.equal(zipEntries(storedZip([{ name: 'a.txt', data: Buffer.from('é') }]))[0]!.data, 'é');
});

const rowsWith = (entries: Record<string, Doc | null>): Values => Object.fromEntries(ROW_DEFS.map((row) => [row.id, Object.hasOwn(entries, row.id) ? entries[row.id] as Values[string] : null]));

const applyWorld = (machines: Record<string, Record<string, Doc | null>>) => {
  const rows: Record<string, Values> = Object.fromEntries(Object.entries(machines).map(([id, entries]) => [id, rowsWith(entries)]));
  const steps: string[] = [];
  const writes: { to: string; items: WriteItem[] }[] = [];
  const down = new Set<string>();
  const deps: ApplyDeps = {
    parentId: P,
    nameOf: (id) => ({ [P]: 'Parent', [M]: 'Laptop' })[id],
    read: async (id): Promise<MachineRows> => {
      steps.push(`read ${id === P ? 'Parent' : 'Laptop'}`);
      return down.has(id) ? { ok: false, kind: 'offline', text: 'Cannot reach Laptop.' } : { ok: true, rows: structuredClone(rows[id]!) };
    },
    write: async (id, items): Promise<Record<string, RowWriteResult>> => {
      steps.push(`write ${id === P ? 'Parent' : 'Laptop'}`);
      writes.push({ to: id, items: [...items] });
      const results: Record<string, RowWriteResult> = {};
      for (const item of items) {
        if (hashOf(rows[id]![item.rowId] ?? null) !== item.expectHash) results[item.rowId] = { result: 'stale' };
        else {
          rows[id]![item.rowId] = item.value;
          results[item.rowId] = { result: 'written' };
        }
      }
      return results;
    },
    check: async (rowId, value) => {
      steps.push(`check ${rowId}`);
      return value.defaultModel === 'gone/model' ? { supported: true, blocked: 'model "gone/model" is not available on Laptop' } : { supported: true };
    },
  };
  return { rows, steps, writes, down, deps };
};

const item = (rowId: string, from: Doc | null, to: Doc | null, over: Partial<ApplyItem> = {}): ApplyItem => ({ rowId, from: P, to: M, fromHash: hashOf(from), toHash: hashOf(to), ...over });

test('apply checks availability, re-reads the source last, and hands the target the hash it showed so the target decides stale', async () => {
  const world = applyWorld({ [P]: { locale: { locale: 'de' }, uiFont: { uiFont: 'inter' } }, [M]: { locale: { locale: 'en' }, uiFont: { uiFont: 'system' } } });
  const read = world.deps.read;
  let laptopReads = 0;
  world.deps.read = async (id) => {
    const answer = await read(id);
    if (id === M && (laptopReads += 1) === 1) world.rows[M]!.locale = { locale: 'fr' };
    return answer;
  };
  const { results, written } = await applyItems([item('locale', { locale: 'de' }, { locale: 'en' }), item('uiFont', { uiFont: 'inter' }, { uiFont: 'system' })], world.deps);
  assert.deepEqual(results.map((result) => result.result), ['stale', 'applied']);
  assert.deepEqual(world.steps, ['read Laptop', 'read Parent', 'check locale', 'check uiFont', 'read Parent', 'write Laptop']);
  assert.deepEqual(world.writes, [{ to: M, items: [
    { rowId: 'locale', value: { locale: 'de' }, expectHash: hashOf({ locale: 'en' }) },
    { rowId: 'uiFont', value: { uiFont: 'inter' }, expectHash: hashOf({ uiFont: 'system' }) },
  ] }]);
  assert.deepEqual(world.rows[M]!.locale, { locale: 'fr' });
  assert.deepEqual(written.map((entry) => entry.rowId), ['uiFont']);
});

test('apply refuses stale, default, blocked, invalid and off-parent items without writing them, and writes only the target', async () => {
  const world = applyWorld({
    [P]: { locale: { locale: 'de' }, defaultModel: { defaultModel: 'gone/model' }, uiFont: { uiFont: 'not-a-font' }, chatFontSize: { chatFontSize: 100 } },
    [M]: { locale: { locale: 'en' }, zenModel: { zenModel: 'zen/x' }, defaultModel: { defaultModel: 'a/c' }, uiFont: { uiFont: 'inter' } },
  });
  const { results } = await applyItems([
    item('locale', { locale: 'de' }, { locale: 'fr' }),
    item('zenModel', null, { zenModel: 'zen/x' }),
    item('defaultModel', { defaultModel: 'gone/model' }, { defaultModel: 'a/c' }),
    { ...item('locale', { locale: 'en' }, { locale: 'de' }), from: M, to: M },
    item('uiFont', { uiFont: 'not-a-font' }, { uiFont: 'inter' }),
  ], world.deps);
  assert.deepEqual(results.map((result) => result.result), ['stale', 'blocked', 'blocked', 'failed', 'failed']);
  assert.equal(results[2]!.text, 'model "gone/model" is not available on Laptop');
  assert.equal(world.writes.length, 0);
  world.down.add(M);
  assert.deepEqual((await applyItems([item('locale', { locale: 'de' }, { locale: 'en' })], world.deps)).results, [{ rowId: 'locale', to: M, result: 'offline', text: 'Cannot reach Laptop.' }]);
  world.down.clear();
  const taken = await applyItems([{ rowId: 'locale', from: M, to: P, fromHash: hashOf({ locale: 'en' }), toHash: hashOf({ locale: 'de' }) }], world.deps);
  assert.equal(taken.results[0]!.result, 'applied');
  assert.deepEqual(world.writes.map((entry) => entry.to), [P]);
});

test('reset writes the proven default through the stale check, force skips only the availability check, and both refuse the rows they do not fit', async () => {
  const world = applyWorld({
    [P]: { 'fontSize@desktop': null, zenModel: null, defaultModel: { defaultModel: 'gone/model' }, locale: { locale: 'de' } },
    [M]: { 'fontSize@desktop': { fontSize: 130 }, zenModel: { zenModel: 'zen/x' }, defaultModel: { defaultModel: 'a/c' }, locale: { locale: 'en' } },
  });
  const reset = await applyItems([item('fontSize@desktop', null, { fontSize: 130 }, { mode: 'reset' })], world.deps);
  assert.deepEqual(reset.results, [{ rowId: 'fontSize@desktop', to: M, result: 'applied' }]);
  assert.deepEqual(world.writes, [{ to: M, items: [{ rowId: 'fontSize@desktop', value: { fontSize: 100 }, expectHash: hashOf({ fontSize: 130 }) }] }]);
  assert.deepEqual(reset.written, [{ rowId: 'fontSize@desktop', from: P, to: M, expected: { fontSize: 100 }, mode: 'reset' }]);
  world.writes.length = 0;
  const refused = await applyItems([
    item('fontSize@desktop', null, { fontSize: 130 }, { mode: 'reset' }),
    item('zenModel', null, { zenModel: 'zen/x' }, { mode: 'reset' }),
    item('locale', { locale: 'de' }, { locale: 'en' }, { mode: 'reset' }),
  ], world.deps);
  assert.deepEqual(refused.results.map((result) => [result.result, result.text]), [
    ['stale', STALE_TEXT],
    ['failed', 'Settings Sync does not know OpenChamber\'s default for zenModel, so it cannot reset it on Laptop.'],
    ['failed', 'Laptop does not differ from Parent by OpenChamber\'s default here, so there is nothing to reset.'],
  ]);
  const forceOther = await applyItems([item('locale', { locale: 'de' }, { locale: 'en' }, { mode: 'force' })], world.deps);
  assert.deepEqual(forceOther.results.map((result) => [result.result, result.text]), [['failed', 'Copy anyway is only for a setting Laptop cannot use. Copy it the normal way.']]);
  const forceDefault = await applyItems([item('zenModel', null, { zenModel: 'zen/x' }, { mode: 'force' })], world.deps);
  assert.equal(forceDefault.results[0]!.result, 'blocked');
  assert.equal(world.writes.length, 0);
  world.steps.length = 0;
  const forced = await applyItems([item('defaultModel', { defaultModel: 'gone/model' }, { defaultModel: 'a/c' }, { mode: 'force' })], world.deps);
  assert.deepEqual(forced.results, [{ rowId: 'defaultModel', to: M, result: 'applied' }]);
  assert.ok(world.steps.includes('check defaultModel'));
  assert.deepEqual(forced.written, [{ rowId: 'defaultModel', from: P, to: M, expected: { defaultModel: 'gone/model' }, mode: 'force', reason: 'model "gone/model" is not available on Laptop' }]);
  const staleForce = await applyItems([item('defaultModel', { defaultModel: 'gone/model' }, { defaultModel: 'a/c' }, { mode: 'force' })], world.deps);
  assert.equal(staleForce.results[0]!.result, 'stale');
  const normal = await applyItems([item('defaultModel', { defaultModel: 'gone/model' }, { defaultModel: 'gone/model' })], world.deps);
  assert.equal(normal.results[0]!.result, 'applied');
  const theme = applyWorld({
    [P]: { 'theme@web': { lightThemeId: 'openchamber-light', darkThemeId: 'openchamber-dark' }, 'wideChatLayoutEnabled@desktop': { wideChatLayoutEnabled: true } },
    [M]: { 'theme@web': { lightThemeId: 'onedarkpro-light', darkThemeId: 'jetbrains-dark', themeId: 'jetbrains-dark' }, 'chatWidth@desktop': { chatWidth: 'full' }, 'chatWidth@web': { chatWidth: 'wider' } },
  });
  const copied = await applyItems([
    item('theme@web', { lightThemeId: 'openchamber-light', darkThemeId: 'openchamber-dark' }, { lightThemeId: 'onedarkpro-light', darkThemeId: 'jetbrains-dark', themeId: 'jetbrains-dark' }),
    item('chatWidth@desktop', null, { chatWidth: 'full' }, { mode: 'reset' }),
    item('chatWidth@web', null, { chatWidth: 'wider' }, { mode: 'reset' }),
  ], theme.deps);
  assert.deepEqual(copied.results.map((result) => result.result), ['applied', 'applied', 'applied']);
  assert.deepEqual(theme.writes[0]!.items.map((entry) => [entry.rowId, entry.value]), [
    ['theme@web', { lightThemeId: 'openchamber-light', darkThemeId: 'openchamber-dark', themeId: 'openchamber-dark' }],
    ['chatWidth@desktop', { chatWidth: 'wider' }],
    ['chatWidth@web', { chatWidth: 'default' }],
  ]);
  const plain = applyWorld({ [P]: { defaultModel: { defaultModel: 'gone/model' } }, [M]: { defaultModel: { defaultModel: 'a/c' } } });
  assert.equal((await applyItems([item('defaultModel', { defaultModel: 'gone/model' }, { defaultModel: 'a/c' })], plain.deps)).results[0]!.result, 'blocked');
  assert.equal(plain.writes.length, 0);
});

test('the bulk copy never carries a reset or force, and the apply route refuses an unknown mode', async () => {
  const { applyTo } = await import('../src/panel/model.ts');
  const row = { id: 'fontSize@desktop', group: 'fontSize@desktop', category: 'look', keys: ['fontSize'], view: 'desktop', reloadOnly: false, values: { [P]: { value: null, hash: hashOf(null) }, [M]: { value: { fontSize: 130 }, hash: hashOf({ fontSize: 130 }) } }, differences: [] };
  for (const fix of ['reset', 'force'] as const) {
    const difference = { machineId: M, state: 'blocked' as const, reason: 'x', fix, since: 1, changedOn: 'unknown' as const };
    const made = applyTo({ parentId: P } as unknown as Parameters<typeof applyTo>[0], row as unknown as Parameters<typeof applyTo>[1], difference as unknown as Parameters<typeof applyTo>[2]);
    assert.ok(made === undefined || (made as { mode?: string }).mode === undefined);
  }
  const never = new Promise<never>(() => {});
  const control = { apply: () => never } as unknown as Parameters<typeof createHandler>[0]['control'];
  const server = http.createServer(createHandler({ token: 't', control, peer: {} as Peer, log: () => {} }));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = (server.address() as { port: number }).port;
    const response = await fetch(`http://127.0.0.1:${port}/apply`, { method: 'POST', headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' }, body: JSON.stringify({ items: [{ rowId: 'locale', from: P, to: M, fromHash: hashOf(null), toHash: hashOf(null), mode: 'replace' }] }) });
    assert.equal(response.status, 400);
    assert.equal(((await response.json()) as { text: string }).text, 'items[0].mode must be reset, force or left out.');
  } finally {
    server.close();
  }
});

interface Remote {
  manages?: boolean;
  url: string;
  token: string;
  serverId: string;
  instanceId: string;
  peer?: Peer;
  dir: string;
  version: string;
  disabled?: boolean;
  notApproved?: boolean;
  down?: boolean;
  dropWrites?: boolean;
  clients: { id: string; label: string }[];
  revoked: string[];
  uploads: number;
  grants: number;
  enables?: number;
  guests?: unknown[];
  dropClaims?: number;
  listed?: number;
  events?: 'emit' | 'silent' | 'refuse';
  streams?: { push: (type: string) => void; closed: boolean }[];
  labelReads?: number;
  failBridge?: ('refused' | 'timeout' | 'dropped')[];
  failWrite?: ('refused' | 'timeout' | 'dropped')[];
  writes?: number;
  healthFails?: number;
  git?: 'ok' | 'clone-failed' | 'timeout' | 'host-too-old' | 'refused';
  gitVersion?: string;
  gitInstalls?: { url: string; replace: boolean }[];
  hang?: boolean;
  hits?: string[];
  slowGit?: number;
  otherTokens?: string[];
}

const eventStream = (target: Remote, signal?: AbortSignal): Response => {
  const encoder = new TextEncoder();
  const entry = { push: (_type: string) => {}, closed: false };
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      entry.push = (type) => {
        if (!entry.closed) controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type, properties: { path: '/private/settings.json' } })}\n\n`));
      };
      entry.push('openchamber:event-stream-ready');
      signal?.addEventListener('abort', () => {
        entry.closed = true;
        controller.error(new Error('aborted'));
      });
    },
    cancel() {
      entry.closed = true;
    },
  });
  (target.streams ??= []).push(entry);
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
};

const world = async (t: TestContext) => {
  const calls: string[] = [];
  const remotes = new Map<string, Remote>();
  const remote = async (url: string, options: Partial<Remote> & { fields?: Record<string, unknown>; installed?: boolean } = {}): Promise<Remote> => {
    const dir = await tempDir(t);
    if (options.fields) await fs.writeFile(path.join(dir, 'preferences.json'), prefs(options.fields));
    const entry: Remote = { url, token: `token-${remotes.size}-secret`, serverId: `server-${remotes.size}`, instanceId: `fffffffffffff${remotes.size + 100}`, dir, version: VERSION, clients: [], revoked: [], uploads: 0, grants: 0, ...options };
    if (options.installed !== false) entry.peer = createPeer({ instanceDir: dir, dataDir: path.join(dir, 'data'), version: entry.version, instanceId: () => entry.instanceId, log: () => {} });
    remotes.set(url, entry);
    return entry;
  };
  const relayed = new Map<string, { url: string; delayMs?: number; down?: boolean; hang?: number; opened: number }>();
  const relayTo = (serverId: string, url: string, options: { delayMs?: number; down?: boolean; hang?: number } = {}) => {
    const route = { url, opened: 0, ...options };
    relayed.set(serverId, route);
    return route;
  };
  const relayInfo = (serverId: string): RelayInfo => ({ relayUrl: 'wss://relay.example/', serverId, hostEncPubJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' } });
  const openTunnel = (info: RelayInfo): Tunnel => {
    const route = relayed.get(info.serverId);
    if (route) route.opened += 1;
    let state: TunnelState = 'connecting';
    let active = 0;
    const ready = new Promise<void>((resolve, reject) => setTimeout(() => {
      if (!route || route.down) {
        state = 'closed';
        reject(Object.assign(new Error('relay closed the connection'), { code: 'RELAY_CLOSED' }));
        return;
      }
      state = 'open';
      resolve();
    }, route?.delayMs ?? 0));
    ready.catch(() => {});
    return {
      ready,
      get state() {
        return state;
      },
      get active() {
        return active;
      },
      closeCode: undefined,
      async fetch(path, init) {
        await ready;
        if (state !== 'open' || !route) throw Object.assign(new Error('relay closed the connection'), { code: 'RELAY_CLOSED' });
        calls.push(`RELAY ${info.serverId} ${path}`);
        if (route.hang) {
          route.hang -= 1;
          const signal = init?.signal;
          return new Promise<Response>((_resolve, reject) => signal?.addEventListener('abort', () => {
            state = 'closed';
            reject(signal.reason);
          }, { once: true }));
        }
        active += 1;
        try {
          return await doFetch(`${route.url}${path}`, init);
        } finally {
          active -= 1;
        }
      },
      close() {
        state = 'closed';
      },
    };
  };
  const doFetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const target = remotes.get(url.origin);
    const auth = JSON.stringify(init?.headers ?? {}).match(/Bearer ([^"]+)/)?.[1];
    calls.push(`${init?.method ?? 'GET'} ${url.origin}${url.pathname}${auth ? ` ${auth}` : ''}`);
    if (!target || target.down) throw new Error('connect refused');
    (target.hits ??= []).push(`${init?.method ?? 'GET'} ${url.pathname}`);
    if (target.hang) {
      const signal = init?.signal;
      return new Promise<Response>((_resolve, reject) => {
        if (!signal) return;
        if (signal.aborted) reject(signal.reason);
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    }
    if (url.pathname === '/health') {
      if (target.healthFails) {
        target.healthFails -= 1;
        throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
      }
      return Response.json({ status: 'ok', serverId: target.serverId });
    }
    if (auth !== target.token && !target.otherTokens?.includes(auth ?? '')) return new Response('{}', { status: 401 });
    if (url.pathname === '/api/config/settings') return Response.json({ error: 'settings API must not be used' }, { status: 500 });
    if (url.pathname === BRIDGE_PATH) {
      const peek = JSON.parse(String(init?.body)) as { path?: string };
      const failure = peek.path === PEER_PATHS.write && target.failWrite?.length ? target.failWrite.shift() : target.failBridge?.shift();
      if (failure === 'refused') throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
      if (failure === 'timeout') throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
      if (failure === 'dropped') return Response.json({ error: 'REQUEST_FAILED', message: 'Guest service request failed.' }, { status: 502 });
      if (!target.peer) return Response.json({ error: 'not-found' }, { status: 404 });
      if (target.disabled) return Response.json({ error: 'DISABLED', message: 'Settings Sync is disabled in Settings → Extensions.' }, { status: 400 });
      if (target.notApproved) return Response.json({ error: 'NO_SERVICE', message: 'Allow this extension\'s local service in Settings → Extensions.' }, { status: 400 });
      const request = JSON.parse(String(init?.body)) as { method: string; path: string; body?: string };
      const body = request.body === undefined ? {} : JSON.parse(request.body);
      const peer = target.peer;
      const routes: Record<string, () => Promise<unknown>> = {
        [PEER_PATHS.hello]: () => peer.hello(),
        [PEER_PATHS.claim]: async () => {
          const answer = await peer.claim(body);
          if (target.dropClaims) {
            target.dropClaims -= 1;
            throw new Error('dropped');
          }
          return answer;
        },
        [PEER_PATHS.read]: () => peer.read(body),
        [PEER_PATHS.write]: async () => {
          target.writes = (target.writes ?? 0) + 1;
          const answer = await peer.write(body);
          if (target.events === 'emit') setTimeout(() => { for (const stream of target.streams ?? []) stream.push('openchamber:settings-changed'); }, 10);
          if (target.dropWrites) throw new Error('dropped');
          return answer;
        },
        [PEER_PATHS.release]: () => peer.release(body),
      };
      const route = target.version === 'old' ? undefined : routes[request.path];
      if (!route) return Response.json({ status: 404, body: JSON.stringify({ error: 'notFound' }) });
      try {
        return Response.json({ status: 200, body: JSON.stringify(await route()) });
      } catch {
        return Response.json({ error: 'REQUEST_FAILED', message: 'Guest service request failed.' }, { status: 502 });
      }
    }
    if (url.pathname === '/api/guests' && (init?.method ?? 'GET') === 'GET') {
      target.listed = (target.listed ?? 0) + 1;
      const own = target.peer ? [{ id: 'openchamber-sync', name: 'Settings Sync', service: { runtime: 'host' } }] : [];
      return Response.json({ guests: target.guests ?? own });
    }
    if (url.pathname === '/api/guests' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { url: string; replace?: boolean };
      (target.gitInstalls ??= []).push({ url: body.url, replace: body.replace === true });
      if (target.slowGit) await new Promise((resolve) => setTimeout(resolve, target.slowGit));
      if (target.git === 'refused') throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
      if (target.git === 'timeout') throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
      if (target.git === 'clone-failed' || target.git === 'host-too-old') return Response.json({ error: target.git }, { status: 400 });
      const listed = (target.guests ?? (target.peer ? [{}] : [])).length > 0;
      assert.equal(body.replace === true, listed);
      const version = target.gitVersion ?? VERSION;
      target.version = version;
      target.peer = createPeer({ instanceDir: target.dir, dataDir: path.join(target.dir, 'data'), version, instanceId: () => target.instanceId, ...(target.manages ? { managesOthers: async () => true } : {}), log: () => {} });
      return Response.json({ guest: { id: 'openchamber-sync' } }, { status: listed ? 200 : 201 });
    }
    if (url.pathname === '/api/guests/upload') {
      const listed = (target.guests ?? (target.peer ? [{}] : [])).length > 0;
      assert.equal(url.searchParams.get('replace'), listed ? 'true' : null);
      assert.equal(new Headers(init?.headers).get('content-type'), 'application/octet-stream');
      target.uploads += 1;
      target.version = VERSION;
      target.peer = createPeer({ instanceDir: target.dir, dataDir: path.join(target.dir, 'data'), version: VERSION, instanceId: () => target.instanceId, ...(target.manages ? { managesOthers: async () => true } : {}), log: () => {} });
      return Response.json({ guest: { id: 'openchamber-sync' } }, { status: 201 });
    }
    if (url.pathname === '/api/guests/openchamber-sync/capabilities') {
      target.grants += 1;
      target.notApproved = false;
      return Response.json({ ok: true });
    }
    if (url.pathname === '/api/guests/openchamber-sync/enabled') {
      assert.deepEqual(JSON.parse(String(init?.body)), { enabled: true });
      target.enables = (target.enables ?? 0) + 1;
      target.disabled = false;
      return Response.json({ guest: { id: 'openchamber-sync' } });
    }
    if (url.pathname === '/api/client-auth/clients') {
      target.labelReads = (target.labelReads ?? 0) + 1;
      return Response.json({ clients: target.clients });
    }
    if (url.pathname === '/api/openchamber/events') {
      if (!target.events) return Response.json({ error: 'not here' }, { status: 404 });
      if (target.events === 'refuse') return Response.json({ error: 'unauthorized' }, { status: 403 });
      return eventStream(target, init?.signal ?? undefined);
    }
    if (url.pathname.startsWith('/api/client-auth/clients/') && init?.method === 'DELETE') {
      target.revoked.push(decodeURIComponent(url.pathname.split('/').pop()!));
      return Response.json({ revoked: true });
    }
    if (url.pathname === '/api/config/themes') return Response.json({ themes: [] });
    return Response.json({ location: { directory: '/x' }, data: [] });
  };
  const control = async (options: { connections?: AppConnection[]; localFields?: Record<string, unknown>; redeem?: Parameters<typeof createControl>[0]['redeem']; signalMs?: { ready: number; changed: number }; gitUrl?: string; answerMs?: number; timeouts?: { health: number; bridge: number }; relayReadyMs?: number } = {}) => {
    const dir = await tempDir(t);
    if (options.localFields) await fs.writeFile(path.join(dir, 'preferences.json'), prefs(options.localFields));
    const store = await openStore(path.join(dir, 'data'));
    const { secrets, map } = memorySecrets();
    const peer = createPeer({ instanceDir: dir, dataDir: path.join(dir, 'data'), version: VERSION, instanceId: () => store.get().controlId ?? '', managesOthers: () => made.managesOthers(), log: () => {} });
    const ids = ['00000000000000c1', '00000000000000d2', '00000000000000e3', '00000000000000f4', '00000000000000a5'];
    let keys = 0;
    const timers: { fn: () => void; ms: number; cancelled: boolean }[] = [];
    const logs: string[] = [];
    const waits: number[] = [];
    let connections = options.connections ?? [];
    const relays = createRelays({ appVersion: VERSION, fetch: doFetch, open: openTunnel, ...(options.relayReadyMs ? { readyMs: options.relayReadyMs } : {}) });
    const made = createControl({
      store,
      secrets,
      availability: createAvailability({ fetch: relays.fetch }),
      relays,
      peer,
      version: VERSION,
      controlName: 'Control PC',
      packageZip: async () => storedZip([{ name: 'package.json', data: Buffer.from('{}') }]),
      ...(options.gitUrl ? { gitUrl: options.gitUrl } : {}),
      ...(options.answerMs ? { answerMs: options.answerMs } : {}),
      ...(options.timeouts ? { timeouts: options.timeouts } : {}),
      fetch: doFetch,
      ...(options.redeem ? { redeem: options.redeem } : {}),
      readConnections: async () => connections,
      newId: () => ids.shift()!,
      newKey: () => String(keys += 1).repeat(64).slice(0, 64),
      now: () => 5000,
      setTimer: (fn, ms) => {
        const timer = { fn, ms, cancelled: false };
        timers.push(timer);
        return () => {
          timer.cancelled = true;
        };
      },
      wait: async (ms) => {
        waits.push(ms);
      },
      signalMs: options.signalMs ?? { ready: 300, changed: 150 },
      log: (message) => logs.push(message),
    });
    t.after(() => made.stop());
    const fire = async (ms: number) => {
      for (const timer of timers.filter((entry) => entry.ms === ms && !entry.cancelled)) {
        timer.cancelled = true;
        timer.fn();
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    };
    return { control: made, dir, store, secrets: map, peer, timers, fire, logs, waits, setConnections: (next: AppConnection[]) => { connections = next; } };
  };
  return { remote, control, calls, remotes, relayTo, relayInfo };
};

const LOCAL_URL = 'http://192.0.2.10:3000';
const REMOTE_URL = 'http://192.0.2.20:3000';
const ok = (answer: { ok: boolean }): State => {
  assert.ok(answer.ok, JSON.stringify(answer));
  return (answer as unknown as { state: State }).state;
};

test('This PC is read in-process; a machine without Settings Sync shows missing until Install copies, approves and claims it', async (t) => {
  const w = await world(t);
  const local = await w.remote(LOCAL_URL, { installed: false });
  const target = await w.remote(REMOTE_URL, { installed: false, fields: { locale: 'en' } });
  const c = await w.control({ localFields: { locale: 'de' }, connections: [
    { key: 'local', name: 'This PC', url: LOCAL_URL, token: local.token },
    { key: 'srv', name: 'Server', url: REMOTE_URL, token: target.token },
  ] });
  await c.control.start();
  let state = await c.control.state();
  assert.deepEqual(state.machines.map((machine) => [machine.name, machine.thisMachine, machine.copy, machine.online]), [['This PC', true, 'ready', true], ['Server', false, 'missing', true]]);
  assert.deepEqual(await c.control.install(state.machines[0]!.id), { ok: false, code: 'thisMachine', text: 'Settings Sync already runs on this machine.' });
  state = ok(await c.control.addApp('srv'));
  assert.equal(state.machines.length, 2);
  const server = state.machines.find((machine) => machine.name === 'Server')!;
  assert.deepEqual([server.copy, server.online, server.error], ['missing', true, 'Settings Sync is not installed on Server.']);
  state = ok(await c.control.setParent(state.machines[0]!.id));
  assert.deepEqual(state.counts, { differences: 0, new: 0 });
  assert.deepEqual(await c.control.remove(state.machines[0]!.id), { ok: false, code: 'thisMachine', text: THIS_MACHINE_TEXT });
  assert.deepEqual(await c.control.rename(server.id, 'Other'), { ok: false, code: 'notRenamable', text: FROM_REMOTE_INSTANCES });

  state = ok(await c.control.install(server.id));
  assert.deepEqual([target.uploads, target.grants], [1, 1]);
  const ready = state.machines.find((machine) => machine.id === server.id)!;
  assert.deepEqual([ready.copy, ready.copyVersion], ['ready', VERSION]);
  assert.deepEqual(await target.peer!.hello(), { version: VERSION, instance: target.instanceId, managedBy: { name: 'Control PC', id: c.control.controlId() } });
  assert.deepEqual(state.counts, { differences: 1, new: 1 });
  const row = state.rows.find((entry) => entry.id === 'locale')!;
  const local0 = state.machines[0]!.id;
  const applied = await c.control.apply([{ rowId: 'locale', from: local0, to: server.id, fromHash: row.values[local0]!.hash, toHash: row.values[server.id]!.hash }]);
  assert.deepEqual(applied.results, [{ rowId: 'locale', to: server.id, result: 'applied', signal: 'unknown' }]);
  assert.equal(JSON.parse(await fs.readFile(path.join(target.dir, 'preferences.json'), 'utf8')).fields.locale.value, 'de');
  await c.fire(3000);
  await c.fire(15000);
  const after = await c.control.state();
  assert.ok(!after.history.some((entry) => entry.kind === 'didNotStick'));
  assert.deepEqual(after.counts, { differences: 0, new: 0 });
  assert.deepEqual(w.calls.filter((call) => call.includes('/api/config/settings')), []);
  const saved = await fs.readFile(path.join(c.dir, 'data', FILE_NAME), 'utf8');
  for (const secret of [local.token, target.token, '1'.repeat(64)]) assert.ok(!saved.includes(secret) && !JSON.stringify(after).includes(secret));
});

test('a copy managed from another machine shows who manages it; take-over waits for its reset there, and Manage from here resets this one', async (t) => {
  const w = await world(t);
  const target = await w.remote(REMOTE_URL, { fields: { locale: 'en' } });
  await target.peer!.claim(claimBody('0000000000000099', KEY_B));
  const c = await w.control({ connections: [{ key: 'srv', name: 'Server', url: REMOTE_URL, token: target.token }] });
  await c.control.start();
  let state = ok(await c.control.addApp('srv'));
  const server = state.machines[0]!;
  assert.deepEqual([server.copy, server.managedBy], ['managedElsewhere', 'Control 9']);
  assert.deepEqual(await c.control.takeOver(server.id), { ok: false, code: 'managedElsewhere', text: 'Server is managed from Control 9. On Server, open Settings Sync and choose Manage from here instead, then try again.' });
  await target.peer!.reset();
  state = ok(await c.control.refresh());
  assert.deepEqual([state.machines[0]!.copy, state.machines[0]!.managedBy], ['managedElsewhere', undefined]);
  state = ok(await c.control.takeOver(server.id));
  assert.equal(state.machines[0]!.copy, 'ready');
  assert.deepEqual((await target.peer!.hello()).managedBy, { name: 'Control PC', id: c.control.controlId() });

  assert.equal(state.managedBy, undefined);
  await c.peer.claim(claimBody('0000000000000099', KEY_B));
  assert.equal((await c.control.state()).managedBy, 'Control 9');
  assert.equal(ok(await c.control.manageHere()).managedBy, undefined);
});

test('outdated, disabled and unapproved copies read as such, and none of their rows count', async (t) => {
  const w = await world(t);
  const old = await w.remote(REMOTE_URL, { fields: { locale: 'en' }, version: 'old' });
  const c = await w.control({ localFields: { locale: 'de' }, connections: [{ key: 'local', name: 'This PC', url: LOCAL_URL, token: 'x' }, { key: 'srv', name: 'Server', url: REMOTE_URL, token: old.token }] });
  await w.remote(LOCAL_URL, { installed: false, token: 'x' });
  await c.control.start();
  let state = ok(await c.control.addApp('srv'));
  state = ok(await c.control.setParent(state.machines[0]!.id));
  const copyOf = (current: State) => current.machines.find((machine) => machine.name === 'Server')!;
  assert.deepEqual([copyOf(state).copy, copyOf(state).copyVersion], ['outdated', undefined]);
  old.version = '1.0.0';
  old.peer = createPeer({ instanceDir: old.dir, dataDir: path.join(old.dir, 'data'), version: '1.0.0', instanceId: () => old.instanceId, log: () => {} });
  state = ok(await c.control.refresh());
  assert.deepEqual([copyOf(state).copy, copyOf(state).copyVersion], ['outdated', '1.0.0']);
  assert.deepEqual(state.counts, { differences: 0, new: 0 });
  old.disabled = true;
  state = ok(await c.control.refresh());
  assert.deepEqual([copyOf(state).copy, copyOf(state).error], ['missing', 'Settings Sync is turned off on Server. Turn it on under Settings → Extensions there.']);
  state = ok(await c.control.install(copyOf(state).id));
  assert.deepEqual([old.enables, old.disabled, copyOf(state).copy], [1, false, 'ready']);
  assert.equal(old.uploads, 1);
  ok(await c.control.install(copyOf(state).id));
  assert.equal(old.enables, 1);
  old.notApproved = true;
  assert.equal(copyOf(ok(await c.control.refresh())).copy, 'missing');
  old.down = true;
  const offline = copyOf(ok(await c.control.refresh()));
  assert.deepEqual([offline.copy, offline.online, offline.error], ['missing', false, 'Cannot reach Server.']);
});

test('an app connection that carries a relay identity sends no token to an address that answers as another machine', async (t) => {
  const w = await world(t);
  const target = await w.remote(REMOTE_URL);
  const c = await w.control({ connections: [{ key: 'srv', name: 'Server', url: REMOTE_URL, token: target.token, serverId: 'relay-identity-of-server' }] });
  await c.control.start();
  const server = (await c.control.state()).machines[0]!;
  assert.deepEqual([server.name, server.online, server.error], ['Server', false, 'This address now answers as a different machine. Remove it and add it again.']);
  assert.deepEqual(w.calls.filter((call) => call.includes(target.token)), []);
  assert.equal(parseAppConnections({ desktopHosts: [{ id: 'srv', url: REMOTE_URL, clientToken: 't', relay: { serverId: 'abc' } }] })[0]!.serverId, 'abc');
});

const linkFor = (who: string) => `openchamber://connect?v=2&p=${Buffer.from(JSON.stringify({ v: 2, pairingId: who, secret: 's', candidates: [{ type: 'lan', url: `http://${who}.test:3000` }] })).toString('base64url')}`;

test('a device-link machine keeps its device id; Remove revokes exactly that id, and an old record without it is never revoked', async (t) => {
  const w = await world(t);
  const target = await w.remote(REMOTE_URL, { fields: { locale: 'en' } });
  const c = await w.control({ redeem: async () => ({ url: REMOTE_URL, bearer: target.token, deviceId: 'device-42' }) });
  await c.control.start();
  let state = ok(await c.control.add({ link: linkFor('m'), name: 'Laptop' }));
  const id = state.machines[0]!.id;
  assert.equal(state.machines[0]!.copy, 'ready');
  assert.equal(c.secrets.get(`machine-${id}` as SecretName)?.deviceId, 'device-42');
  state = ok(await c.control.remove(id));
  assert.deepEqual(target.revoked, ['device-42']);
  assert.equal((await target.peer!.hello()).managedBy, undefined);
  assert.equal(c.secrets.size, 0);

  const second = await w.control({ redeem: async () => ({ url: REMOTE_URL, bearer: target.token, deviceId: 'device-43' }) });
  await second.control.start();
  const added = ok(await second.control.add({ link: linkFor('m'), name: 'Laptop' }));
  second.secrets.set(`machine-${added.machines[0]!.id}` as SecretName, { url: REMOTE_URL, bearer: target.token });
  target.clients = [{ id: 'desktop-app', label: 'Settings Sync' }];
  const before = w.calls.length;
  const removed = ok(await second.control.remove(added.machines[0]!.id));
  assert.deepEqual(target.revoked, ['device-42']);
  assert.deepEqual(w.calls.slice(before).filter((call) => call.includes('/api/client-auth/clients')), []);
  assert.match(removed.notices.find((notice) => notice.id.startsWith('revoke-'))?.text ?? '', /left its old device entry on Laptop/);
});

test('a write whose answer is lost is read back and counts as applied when it landed', async (t) => {
  const w = await world(t);
  const target = await w.remote(REMOTE_URL, { fields: { locale: 'en' } });
  const c = await w.control({ localFields: { locale: 'de' }, connections: [{ key: 'local', name: 'This PC', url: LOCAL_URL, token: 'x' }, { key: 'srv', name: 'Server', url: REMOTE_URL, token: target.token }] });
  await w.remote(LOCAL_URL, { installed: false, token: 'x' });
  await c.control.start();
  let state = ok(await c.control.addApp('srv'));
  state = ok(await c.control.setParent(state.machines[0]!.id));
  const [local, server] = state.machines;
  const row = state.rows.find((entry) => entry.id === 'locale')!;
  target.dropWrites = true;
  const lost = await c.control.apply([{ rowId: 'locale', from: local!.id, to: server!.id, fromHash: row.values[local!.id]!.hash, toHash: row.values[server!.id]!.hash }]);
  assert.equal(lost.results[0]!.result, 'offline');
  assert.match(lost.results[0]!.text!, /checks again/);
  target.dropWrites = false;
  await c.fire(3000);
  assert.deepEqual((await c.control.state()).history.filter((entry) => entry.kind === 'applied').map((entry) => entry.rowId), ['locale']);
});

test('a device-link machine that answers with this service\'s own id is this machine and cannot be removed', async (t) => {
  const w = await world(t);
  const target = await w.remote(REMOTE_URL);
  const c = await w.control({ redeem: async () => ({ url: REMOTE_URL, bearer: target.token, deviceId: 'd' }) });
  await c.control.start();
  target.instanceId = c.control.controlId();
  const state = ok(await c.control.add({ link: linkFor('m'), name: 'Server' }));
  assert.deepEqual(state.machines.map((machine) => [machine.thisMachine, machine.copy]), [[true, 'ready']]);
  assert.deepEqual(await c.control.remove(state.machines[0]!.id), { ok: false, code: 'thisMachine', text: THIS_MACHINE_TEXT });
});

test('install never replaces a different extension that uses Settings Sync\'s id, and installs fresh without replace', async (t) => {
  const w = await world(t);
  const target = await w.remote(REMOTE_URL, { installed: false, guests: [{ id: 'openchamber-sync', name: 'Something else', entry: 'index.html' }] });
  const c = await w.control({ connections: [{ key: 'srv', name: 'Server', url: REMOTE_URL, token: target.token }] });
  await c.control.start();
  const state = ok(await c.control.addApp('srv'));
  assert.deepEqual(await c.control.install(state.machines[0]!.id), { ok: false, code: 'otherExtension', text: 'Server has a different extension using Settings Sync\'s id. Remove it there first.' });
  assert.equal(target.uploads, 0);
  target.guests = [{ id: 'openchamber-sync', name: 'Settings Sync', entry: 'panel/index.html' }];
  assert.equal((await c.control.install(state.machines[0]!.id) as { code?: string }).code, 'otherExtension');
  delete target.guests;
  assert.equal(ok(await c.control.install(state.machines[0]!.id)).machines[0]!.copy, 'ready');
  assert.equal(target.uploads, 1);
});

test('the package ZIP refuses a symlinked folder or a non-file in the allowlist', async (t) => {
  const root = await tempDir(t);
  const outside = await tempDir(t);
  for (const name of PACKAGE_FILES) {
    await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await fs.writeFile(path.join(root, name), name);
  }
  await fs.writeFile(path.join(outside, 'main.js'), 'private');
  await fs.writeFile(path.join(outside, 'index.html'), 'private');
  await fs.rm(path.join(root, 'panel'), { recursive: true });
  await fs.symlink(outside, path.join(root, 'panel'), 'junction');
  await assert.rejects(packageZip(root), /panel in the installed package is not a plain folder/);
  await fs.rm(path.join(root, 'panel'));
  await fs.mkdir(path.join(root, 'panel'));
  await fs.writeFile(path.join(root, 'panel', 'index.html'), 'x');
  await fs.writeFile(path.join(root, 'panel', 'main.js'), 'x');
  await fs.rm(path.join(root, 'LICENSE'));
  await fs.mkdir(path.join(root, 'LICENSE'));
  await assert.rejects(packageZip(root), /LICENSE in the installed package is not a plain file/);
});

test('peer reads strip nested fields the catalog does not know, and writes refuse them', async (t) => {
  const section = { kind: 'custom', id: 'mine', name: 'Mine', filter: { states: ['running'], projectPath: '/home/someone/private' } };
  const { peer } = await newPeer(t, { sidebarSections: [section] });
  await peer.claim(claimBody('00000000000000c1', KEY_A));
  const read = await peer.read({ key: KEY_A });
  assert.ok(read.ok);
  assert.deepEqual(read.rows.sidebarSections, { sidebarSections: [{ kind: 'custom', id: 'mine', name: 'Mine', filter: { states: ['running'] } }] });
  assert.ok(!JSON.stringify(read).includes('private'));
  const written = await peer.write({ key: KEY_A, items: [{ rowId: 'sidebarSections', value: { sidebarSections: [section] }, expectHash: hashOf(read.rows.sidebarSections) }] });
  assert.deepEqual(written, { ok: true, results: [{ rowId: 'sidebarSections', result: 'invalid' }] });
  const clean = await peer.write({ key: KEY_A, items: [{ rowId: 'sidebarSections', value: read.rows.sidebarSections!, expectHash: hashOf(read.rows.sidebarSections) }] });
  assert.deepEqual(clean, { ok: true, results: [{ rowId: 'sidebarSections', result: 'applied' }] });
});

test('a claim whose answer is lost keeps its key and is completed with that same key', async (t) => {
  const w = await world(t);
  const target = await w.remote(REMOTE_URL, { fields: { locale: 'en' }, dropClaims: 1 });
  const c = await w.control({ connections: [{ key: 'srv', name: 'Server', url: REMOTE_URL, token: target.token }] });
  await c.control.start();
  const state = ok(await c.control.addApp('srv'));
  const id = state.machines[0]!.id;
  const key = c.secrets.get(`claim-${id}` as SecretName)?.bearer;
  assert.ok(key);
  assert.equal(state.machines[0]!.copy, 'ready');
  await target.peer!.reset();
  target.dropClaims = 1;
  assert.equal((await c.control.takeOver(id) as { code?: string }).code, 'unreachable');
  assert.equal(c.secrets.get(`claim-${id}` as SecretName)?.bearer, key);
  assert.equal(ok(await c.control.takeOver(id)).machines[0]!.copy, 'ready');
  assert.equal(c.secrets.get(`claim-${id}` as SecretName)?.bearer, key);
});

const fakeStream = () => {
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  let aborted = false;
  const doFetch: typeof fetch = async (_input, init) => {
    init?.signal?.addEventListener('abort', () => {
      aborted = true;
    });
    return new Response(new ReadableStream<Uint8Array>({ start(made) {
      controller = made;
    } }), { headers: { 'Content-Type': 'text/event-stream' } });
  };
  return {
    doFetch,
    push: (type: string) => controller!.enqueue(encoder.encode(`data: ${JSON.stringify({ type })}\n\n`)),
    end: () => controller!.close(),
    aborted: () => aborted,
  };
};

test('the signal check waits for the stream to be ready, then for a settings change, and closes the stream after', async () => {
  const target = { url: 'http://192.0.2.20:3000', bearer: 'b' };
  const seen = fakeStream();
  const opening = watchSettings(seen.doFetch, target, { readyMs: 500 });
  await new Promise((resolve) => setTimeout(resolve, 10));
  seen.push('openchamber:settings-changed');
  seen.push('openchamber:event-stream-ready');
  const watch = await opening;
  const waiting = watch.changed(500);
  seen.push('openchamber:heartbeat');
  seen.push('openchamber:settings-changed');
  assert.equal(await waiting, 'seen');
  watch.close();
  assert.ok(seen.aborted());

  const quiet = fakeStream();
  const quietOpen = watchSettings(quiet.doFetch, target, { readyMs: 500 });
  await new Promise((resolve) => setTimeout(resolve, 10));
  quiet.push('openchamber:event-stream-ready');
  const quietWatch = await quietOpen;
  const started = Date.now();
  assert.equal(await quietWatch.changed(120), 'notSeen');
  assert.ok(Date.now() - started >= 100);
  quietWatch.close();

  const ending = fakeStream();
  const endingOpen = watchSettings(ending.doFetch, target, { readyMs: 500 });
  await new Promise((resolve) => setTimeout(resolve, 10));
  ending.push('openchamber:event-stream-ready');
  const endingWatch = await endingOpen;
  ending.end();
  const endStart = Date.now();
  assert.equal(await endingWatch.changed(5_000), 'notSeen');
  assert.ok(Date.now() - endStart < 1_000);

  const never = fakeStream();
  assert.equal(await (await watchSettings(never.doFetch, target, { readyMs: 80 })).changed(50), 'unknown');
  assert.ok(never.aborted());
  const refused: typeof fetch = async () => new Response('{}', { status: 401 });
  assert.equal(await (await watchSettings(refused, target)).changed(50), 'unknown');
  const thrown: typeof fetch = async () => {
    throw new Error('connect refused');
  };
  assert.equal(await (await watchSettings(thrown, target)).changed(50), 'unknown');
});

test('every copy reports whether the target\'s open windows got the signal, and the event stream is closed afterwards', async (t) => {
  const w = await world(t);
  const target = await w.remote(REMOTE_URL, { fields: { locale: 'en', uiFont: 'system', timeFormatPreference: '24h' }, events: 'emit' });
  const c = await w.control({ localFields: { locale: 'de', uiFont: 'inter', timeFormatPreference: '12h' }, connections: [{ key: 'local', name: 'This PC', url: LOCAL_URL, token: 'x' }, { key: 'srv', name: 'Server', url: REMOTE_URL, token: target.token }] });
  await w.remote(LOCAL_URL, { installed: false, token: 'x' });
  await c.control.start();
  let state = ok(await c.control.addApp('srv'));
  state = ok(await c.control.setParent(state.machines[0]!.id));
  const [local, server] = state.machines;
  const copy = async (rowId: string) => {
    const current = await c.control.state();
    const row = current.rows.find((entry) => entry.id === rowId)!;
    return (await c.control.apply([{ rowId, from: local!.id, to: server!.id, fromHash: row.values[local!.id]!.hash, toHash: row.values[server!.id]!.hash }])).results;
  };
  assert.deepEqual(await copy('locale'), [{ rowId: 'locale', to: server!.id, result: 'applied', signal: 'seen' }]);
  target.events = 'silent';
  assert.deepEqual(await copy('uiFont'), [{ rowId: 'uiFont', to: server!.id, result: 'applied', signal: 'notSeen' }]);
  target.events = 'refuse';
  assert.deepEqual(await copy('timeFormatPreference'), [{ rowId: 'timeFormatPreference', to: server!.id, result: 'applied', signal: 'unknown' }]);
  assert.equal(target.streams!.length, 2);
  assert.ok(target.streams!.every((stream) => stream.closed));
  assert.ok(!JSON.stringify(await c.control.state()).includes('/private/settings.json'));
});

test('a managed copy keeps the last 50 settings it received, applied writes only, and shows them in its state', async (t) => {
  let clock = 1000;
  const instanceDir = await tempDir(t);
  await fs.writeFile(path.join(instanceDir, 'preferences.json'), prefs({ locale: 'en' }));
  const dataDir = path.join(instanceDir, 'data');
  const peer = createPeer({ instanceDir, dataDir, version: VERSION, instanceId: () => 'fffffffffffffff1', now: () => clock, log: () => {} });
  await peer.claim(claimBody('00000000000000c1', KEY_A));
  const values = ['de', 'fr', 'nl'];
  let current: Doc = { locale: 'en' };
  for (let index = 0; index < 60; index += 1) {
    clock += 1;
    const next = { locale: values[index % 3]! };
    const answer = await peer.write({ key: KEY_A, items: [{ rowId: 'locale', value: next, expectHash: hashOf(current) }, { rowId: 'uiFont', value: { uiFont: 'inter' }, expectHash: hashOf({ uiFont: 'wrong' }) }] });
    assert.deepEqual(answer.ok && answer.results.map((entry) => entry.result), ['applied', 'stale']);
    current = next;
  }
  assert.equal((await peer.write({ key: KEY_B, items: [{ rowId: 'locale', value: { locale: 'de' }, expectHash: hashOf(current) }] })).ok, false);
  const received = await peer.received();
  assert.equal(received.length, 50);
  assert.deepEqual(received[0], { at: 1011, rowId: 'locale', from: 'Control 1' });
  assert.deepEqual(received.at(-1), { at: 1060, rowId: 'locale', from: 'Control 1' });
  assert.ok(received.every((entry) => entry.rowId === 'locale'));

  const w = await world(t);
  const c = await w.control({ localFields: { locale: 'en' } });
  await c.control.start();
  await c.peer.claim(claimBody('0000000000000099', KEY_B));
  await c.peer.write({ key: KEY_B, items: [{ rowId: 'locale', value: { locale: 'de' }, expectHash: hashOf({ locale: 'en' }) }] });
  await c.peer.write({ key: KEY_B, items: [{ rowId: 'uiFont', value: { uiFont: 'inter' }, expectHash: hashOf(null) }] });
  const state = await c.control.state();
  assert.equal(state.managedBy, 'Control 9');
  assert.deepEqual(state.received.map((entry) => [entry.rowId, entry.from]), [['uiFont', 'Control 9'], ['locale', 'Control 9']]);
});

test('each remote machine shows the label of its own device entry, read again at most every ten minutes', async (t) => {
  const w = await world(t);
  const target = await w.remote(REMOTE_URL, { fields: { locale: 'en' } });
  target.clients = [{ id: 'dev-1', label: 'Office desktop' }];
  const c = await w.control({ localFields: { locale: 'de' }, connections: [{ key: 'local', name: 'This PC', url: LOCAL_URL, token: 'x' }, { key: 'srv', name: 'Server', url: REMOTE_URL, token: target.token }] });
  const local = await w.remote(LOCAL_URL, { installed: false, token: 'x' });
  await c.control.start();
  let state = ok(await c.control.addApp('srv'));
  assert.deepEqual(state.machines.map((machine) => [machine.name, machine.deviceLabel]), [['This PC', undefined], ['Server', 'Office desktop']]);
  assert.equal(local.labelReads ?? 0, 0);
  const reads = target.labelReads;
  target.clients = [{ id: 'dev-1', label: 'Renamed' }];
  state = ok(await c.control.refresh());
  assert.equal(target.labelReads, reads);
  assert.equal(state.machines[1]!.deviceLabel, 'Office desktop');
  target.clients = [{ id: 'a', label: 'one' }, { id: 'b', label: 'two' }];
  const ambiguous = await w.remote('http://192.0.2.30:3000', { fields: { locale: 'en' } });
  ambiguous.clients = [{ id: 'a', label: 'one' }, { id: 'b', label: 'two' }];
  c.setConnections([{ key: 'local', name: 'This PC', url: LOCAL_URL, token: 'x' }, { key: 'srv', name: 'Server', url: REMOTE_URL, token: target.token }, { key: 'lap', name: 'Laptop', url: 'http://192.0.2.30:3000', token: ambiguous.token }]);
  await c.control.refresh();
  state = ok(await c.control.addApp('lap'));
  assert.equal(state.machines.find((machine) => machine.name === 'Laptop')!.deviceLabel, undefined);
});

const twoMachines = async (t: TestContext, options: { events?: 'emit' | 'silent'; signalMs?: { ready: number; changed: number }; third?: boolean } = {}) => {
  const w = await world(t);
  const fields = { locale: 'en', uiFont: 'system' };
  const target = await w.remote(REMOTE_URL, { fields, ...(options.events ? { events: options.events } : {}) });
  const other = options.third ? await w.remote('http://192.0.2.30:3000', { fields, ...(options.events ? { events: options.events } : {}) }) : undefined;
  const connections: AppConnection[] = [{ key: 'local', name: 'This PC', url: LOCAL_URL, token: 'x' }, { key: 'srv', name: 'Server', url: REMOTE_URL, token: target.token }];
  if (other) connections.push({ key: 'lap', name: 'Laptop', url: 'http://192.0.2.30:3000', token: other.token });
  const c = await w.control({ localFields: { locale: 'de', uiFont: 'inter' }, connections, ...(options.signalMs ? { signalMs: options.signalMs } : {}) });
  await w.remote(LOCAL_URL, { installed: false, token: 'x' });
  await c.control.start();
  ok(await c.control.addApp('srv'));
  if (other) ok(await c.control.addApp('lap'));
  const state = ok(await c.control.setParent((await c.control.state()).machines[0]!.id));
  const itemsFor = async (rowId: string): Promise<ApplyItem[]> => {
    const current = await c.control.state();
    const row = current.rows.find((entry) => entry.id === rowId)!;
    const parent = current.parentId!;
    return current.machines.filter((machine) => machine.id !== parent).map((machine) => ({ rowId, from: parent, to: machine.id, fromHash: row.values[parent]!.hash, toHash: row.values[machine.id]!.hash }));
  };
  return { w, c, target, other, state, itemsFor };
};

test('a read whose bridge call fails is tried once more after 2 s before the machine counts as offline, and the first failure is logged without payloads', async (t) => {
  const { c, target } = await twoMachines(t);
  target.failBridge = ['dropped'];
  target.healthFails = 1;
  let state = ok(await c.control.refresh());
  const server = state.machines.find((machine) => machine.name === 'Server')!;
  assert.deepEqual([server.online, server.copy, server.error], [true, 'ready', undefined]);
  assert.deepEqual(c.waits, [2000, 2000]);
  assert.ok(c.logs.some((line) => line === 'health of 00000000000000e3 failed: ECONNRESET; trying once more in 2 s'), c.logs.join('\n'));
  assert.ok(c.logs.some((line) => line === 'bridge /peer/hello to 00000000000000e3 failed: HTTP 502 REQUEST_FAILED; trying once more in 2 s'), c.logs.join('\n'));
  assert.ok(!c.logs.join('\n').includes(target.token));
  target.failBridge = ['timeout', 'timeout'];
  state = ok(await c.control.refresh());
  assert.deepEqual([state.machines.find((machine) => machine.name === 'Server')!.online], [false]);
});

test('a write is sent again only when the first call provably never went out', async (t) => {
  const { c, target, itemsFor } = await twoMachines(t);
  target.writes = 0;
  target.failWrite = ['refused'];
  const refused = await c.control.apply(await itemsFor('locale'));
  assert.deepEqual([refused.results[0]!.result, target.writes], ['applied', 1]);
  assert.ok(c.logs.some((line) => line === 'bridge /peer/write to 00000000000000e3 failed: ECONNREFUSED; trying once more in 2 s'), c.logs.join('\n'));
  target.failWrite = ['dropped'];
  const dropped = await c.control.apply(await itemsFor('uiFont'));
  assert.deepEqual([dropped.results[0]!.result, target.writes], ['offline', 1]);
  assert.ok(c.logs.some((line) => line === 'bridge /peer/write to 00000000000000e3 failed: HTTP 502 REQUEST_FAILED'), c.logs.join('\n'));
});

test('the signals of all targets in one batch are awaited together', async (t) => {
  const { c, itemsFor } = await twoMachines(t, { events: 'silent', signalMs: { ready: 300, changed: 400 }, third: true });
  const items = await itemsFor('locale');
  assert.equal(items.length, 2);
  const started = Date.now();
  const answer = await c.control.apply(items);
  const elapsed = Date.now() - started;
  assert.deepEqual(answer.results.map((result) => [result.result, result.signal]), [['applied', 'notSeen'], ['applied', 'notSeen']]);
  assert.ok(elapsed >= 380 && elapsed < 750, `${elapsed} ms`);
});

test('by default per-view settings get one computer row and one phone row; the parent\'s main window slot is compared with both computer slots of each machine', () => {
  const values = {
    [P]: valuesWith({ 'fontSize@desktop': { fontSize: 110 }, 'fontSize@web': { fontSize: 90 }, 'chatWidth@desktop': { chatWidth: 'wide' }, 'chatWidth@web': { chatWidth: 'wide' }, 'fontSize@mobile': { fontSize: 70 } }),
    [M]: valuesWith({ 'fontSize@desktop': { fontSize: 110 }, 'fontSize@web': { fontSize: 100 }, 'chatWidth@desktop': { chatWidth: 'wide' }, 'chatWidth@web': { chatWidth: 'wide' }, 'fontSize@mobile': { fontSize: 80 } }),
  };
  const combined = computeDifferences(diffInput({ values, separate: false, mainWindow: { [P]: 'desktop', [M]: 'web' } }));
  const ids = combined.rows.map((row) => row.id);
  assert.ok(ids.includes('fontSize@computer') && ids.includes('fontSize@mobile') && ids.includes('theme@computer') && ids.includes('locale'));
  assert.ok(!ids.some((id) => id.endsWith('@desktop') || id.endsWith('@web')));
  const font = combined.rows.find((row) => row.id === 'fontSize@computer')!;
  assert.equal(font.view, 'computer');
  const equal = computeDifferences(diffInput({ values: { [P]: valuesWith({ 'fontSize@desktop': { fontSize: 100 }, 'fontSize@web': { fontSize: 100 }, 'fontSize@mobile': { fontSize: 100 } }), [M]: valuesWith({ 'fontSize@desktop': { fontSize: 100 }, 'fontSize@web': { fontSize: 100 }, 'fontSize@mobile': { fontSize: 100 } }) }, separate: false, mainWindow: { [P]: 'desktop', [M]: 'web' } }));
  assert.deepEqual(['fontSize@computer', 'fontSize@mobile'].map((id) => equal.rows.find((row) => row.id === id)!.group), ['fontSize@computer', 'fontSize@mobile']);
  assert.deepEqual(font.values[P], {
    value: { fontSize: 110 }, hash: combinedHash({ fontSize: 110 }, { fontSize: 90 }),
    slots: { desktop: { value: { fontSize: 110 }, hash: hashOf({ fontSize: 110 }) }, web: { value: { fontSize: 90 }, hash: hashOf({ fontSize: 90 }) } },
  });
  assert.deepEqual(font.values[M]!.value, { fontSize: 100 });
  assert.deepEqual(font.differences.map((difference) => difference.state), ['differs']);
  assert.deepEqual(combined.rows.find((row) => row.id === 'chatWidth@computer')!.differences, []);
  assert.deepEqual(combined.rows.find((row) => row.id === 'fontSize@mobile')!.differences.map((difference) => difference.state), ['differs']);
  const separate = computeDifferences(diffInput({ values, separate: true }));
  assert.ok(separate.rows.some((row) => row.id === 'fontSize@desktop') && !separate.rows.some((row) => row.id === 'fontSize@computer'));
  assert.deepEqual(separate.rows.find((row) => row.id === 'fontSize@desktop')!.differences, []);
});

test('a computer copy writes exactly the two computer slots with their own expect hashes, never the phone slot, and is stale when either slot changed', async () => {
  const world = applyWorld({
    [P]: { 'fontSize@desktop': { fontSize: 110 }, 'fontSize@web': { fontSize: 90 }, 'fontSize@mobile': { fontSize: 70 } },
    [M]: { 'fontSize@desktop': { fontSize: 100 }, 'fontSize@web': { fontSize: 105 }, 'fontSize@mobile': { fontSize: 80 } },
  });
  world.deps.mainWindow = (id) => (id === P ? 'desktop' : 'web');
  const shown = { rowId: 'fontSize@computer', from: P, to: M, fromHash: combinedHash({ fontSize: 110 }, { fontSize: 90 }), toHash: combinedHash({ fontSize: 100 }, { fontSize: 105 }) };
  world.rows[M]!['fontSize@desktop'] = { fontSize: 101 };
  assert.deepEqual((await applyItems([shown], world.deps)).results.map((result) => result.result), ['stale']);
  assert.equal(world.writes.length, 0);
  world.rows[M]!['fontSize@desktop'] = { fontSize: 100 };
  const { results, written } = await applyItems([shown], world.deps);
  assert.deepEqual(results, [{ rowId: 'fontSize@computer', to: M, result: 'applied' }]);
  assert.deepEqual(world.writes, [{ to: M, items: [
    { rowId: 'fontSize@desktop', value: { fontSize: 110 }, expectHash: hashOf({ fontSize: 100 }) },
    { rowId: 'fontSize@web', value: { fontSize: 110 }, expectHash: hashOf({ fontSize: 105 }) },
  ] }]);
  assert.deepEqual(world.rows[M]!['fontSize@mobile'], { fontSize: 80 });
  assert.deepEqual(written.map((entry) => entry.rowId), ['fontSize@desktop', 'fontSize@web']);
  assert.deepEqual(world.steps.filter((step) => step.startsWith('check')), ['check fontSize@desktop']);
});

test('take into parent copies the machine\'s main window slot into both of the parent\'s computer slots', async () => {
  const world = applyWorld({
    [P]: { 'theme@desktop': { lightThemeId: 'a' }, 'theme@web': { lightThemeId: 'b' } },
    [M]: { 'theme@desktop': { lightThemeId: 'c' }, 'theme@web': { lightThemeId: 'd' } },
  });
  world.deps.mainWindow = (id) => (id === P ? 'desktop' : 'web');
  const { results } = await applyItems([{ rowId: 'theme@computer', from: M, to: P, fromHash: combinedHash({ lightThemeId: 'c' }, { lightThemeId: 'd' }), toHash: combinedHash({ lightThemeId: 'a' }, { lightThemeId: 'b' }) }], world.deps);
  assert.equal(results[0]!.result, 'applied');
  assert.deepEqual(world.writes.map((entry) => [entry.to, entry.items.map((item) => [item.rowId, item.value])]), [[P, [['theme@desktop', { lightThemeId: 'd' }], ['theme@web', { lightThemeId: 'd' }]]]]);
});

test('a copy on a computer row lands in both slots of the target\'s own file, the phone slot keeps inheriting, and the result names one signal per target', async (t) => {
  const w = await world(t);
  const target = await w.remote(REMOTE_URL, { fields: { fontSize: 100 }, events: 'emit' });
  const c = await w.control({ localFields: { fontSize: 110 }, connections: [{ key: 'local', name: 'This PC', url: LOCAL_URL, token: 'x' }, { key: 'srv', name: 'Server', url: REMOTE_URL, token: target.token }] });
  await w.remote(LOCAL_URL, { installed: false, token: 'x' });
  await c.control.start();
  let state = ok(await c.control.addApp('srv'));
  state = ok(await c.control.setParent(state.machines[0]!.id));
  assert.deepEqual(state.machines.map((machine) => machine.mainWindow), ['desktop', 'web']);
  assert.deepEqual(state.machines.map((machine) => machine.plainHttp), [false, true]);
  assert.deepEqual(['https://server.example', 'http://127.0.0.1:3000', 'http://localhost:3000', 'http://[::1]:3000', 'http://192.0.2.5:3000', 'not a url'].map(isPlainHttp), [false, false, false, false, true, false]);
  const [local, server] = state.machines;
  const row = state.rows.find((entry) => entry.id === 'fontSize@computer')!;
  const answer = await c.control.apply([{ rowId: row.id, from: local!.id, to: server!.id, fromHash: row.values[local!.id]!.hash, toHash: row.values[server!.id]!.hash }]);
  assert.deepEqual(answer.results, [{ rowId: 'fontSize@computer', to: server!.id, result: 'applied', signal: 'seen' }]);
  const saved = JSON.parse(await fs.readFile(path.join(target.dir, 'preferences.json'), 'utf8')).fields.fontSize;
  assert.deepEqual([saved.value, saved.surfaces.desktop.value, saved.surfaces.web.value, saved.surfaces.mobile], [100, 110, 110, undefined]);
  assert.deepEqual(answer.state.rows.find((entry) => entry.id === 'fontSize@computer')!.differences, []);
  assert.deepEqual(answer.state.rows.find((entry) => entry.id === 'fontSize@mobile')!.differences.map((difference) => difference.state), ['differs']);
  await c.fire(3000);
  await c.fire(15000);
  assert.ok(!(await c.control.state()).history.some((entry) => entry.kind === 'didNotStick'));
});

test('old keep-different marks on a desktop or browser row keep the computer row different, and the window mode is stored per control machine', async (t) => {
  const { c, state } = await twoMachines(t);
  const server = state.machines.find((machine) => machine.name === 'Server')!;
  await c.store.update((draft) => {
    draft.follow[server.id]!.keepDifferent = ['fontSize@web'];
  });
  let current = await c.control.state();
  assert.deepEqual(current.follow[server.id]!.keepDifferent, ['fontSize@computer']);
  assert.equal(current.separateWindows, false);
  current = ok(await c.control.setSeparate(true));
  assert.equal(current.separateWindows, true);
  assert.equal(c.store.get().separateWindows, true);
  assert.deepEqual(current.follow[server.id]!.keepDifferent, ['fontSize@web']);
  current = ok(await c.control.setSeparate(false));
  current = ok(await c.control.keepDifferent({ machineId: server.id, rowId: 'theme@computer', on: true }));
  assert.deepEqual(c.store.get().follow[server.id]!.keepDifferent, ['fontSize@web', 'theme@computer']);
  ok(await c.control.setSeparate(true));
  current = ok(await c.control.keepDifferent({ machineId: server.id, rowId: 'theme@desktop', on: false }));
  assert.deepEqual(c.store.get().follow[server.id]!.keepDifferent, ['fontSize@web', 'theme@web']);
  ok(await c.control.setSeparate(false));
  ok(await c.control.keepDifferent({ machineId: server.id, rowId: 'fontSize@computer', on: false }));
  assert.deepEqual(c.store.get().follow[server.id]!.keepDifferent, ['theme@web']);
});

const GIT_URL = 'https://git.example/owner/openchamber-sync.git';

const gitInstall = async (t: TestContext, options: Partial<Remote> & { installed?: boolean } = {}) => {
  const w = await world(t);
  const target = await w.remote(REMOTE_URL, { installed: false, fields: { locale: 'en' }, ...options });
  const c = await w.control({ gitUrl: GIT_URL, connections: [{ key: 'srv', name: 'Server', url: REMOTE_URL, token: target.token }] });
  await c.control.start();
  const id = ok(await c.control.addApp('srv')).machines[0]!.id;
  return { w, c, target, id };
};

test('install asks the target to clone from Git first, without replace on a fresh machine, then approves and claims it', async (t) => {
  const { c, target, id } = await gitInstall(t, { git: 'ok' });
  const answer = await c.control.install(id);
  const state = ok(answer);
  assert.equal((answer as { text?: string }).text, undefined);
  assert.deepEqual(target.gitInstalls, [{ url: GIT_URL, replace: false }]);
  assert.deepEqual([target.uploads, target.grants], [0, 1]);
  assert.equal(state.machines[0]!.copy, 'ready');
  assert.deepEqual((await target.peer!.hello()).managedBy?.id, c.control.controlId());
  target.version = '0.0.1';
  target.peer = createPeer({ instanceDir: target.dir, dataDir: path.join(target.dir, 'data'), version: '0.0.1', instanceId: () => target.instanceId, log: () => {} });
  assert.equal(ok(await c.control.refresh()).machines[0]!.copy, 'outdated');
  ok(await c.control.install(id));
  assert.deepEqual(target.gitInstalls!.at(-1), { url: GIT_URL, replace: true });
  assert.equal(target.uploads, 0);
});

test('when the target cannot clone, install falls back to this machine\'s copy and says so', async (t) => {
  for (const git of ['clone-failed', 'timeout'] as const) {
    const { c, target, id } = await gitInstall(t, { git });
    const answer = await c.control.install(id);
    const state = ok(answer);
    assert.equal((answer as { text?: string }).text, 'Installed from this machine\'s copy; Server could not reach GitHub.');
    assert.deepEqual([target.gitInstalls!.length, target.uploads, target.grants, state.machines[0]!.copy], [1, 1, 1, 'ready']);
    assert.ok(state.notices.some((notice) => notice.id === `install-${id}` && notice.tone === 'info'));
    assert.ok(c.logs.some((line) => line.includes(`did not work: ${git === 'timeout' ? 'TimeoutError' : 'clone-failed'}`)), c.logs.join('\n'));
  }
});

test('a Git copy of another version is replaced by this machine\'s copy; a refused connection or too old a host stops the install', async (t) => {
  const other = await gitInstall(t, { git: 'ok', gitVersion: '99.0.0' });
  const answer = await other.c.control.install(other.id);
  const state = ok(answer);
  assert.match((answer as { text?: string }).text ?? '', /GitHub has a different version \(99\.0\.0\)/);
  assert.deepEqual([other.target.gitInstalls!.length, other.target.uploads, state.machines[0]!.copy, state.machines[0]!.copyVersion], [1, 1, 'ready', VERSION]);

  const refused = await gitInstall(t, { git: 'refused' });
  assert.equal((await refused.c.control.install(refused.id) as { code?: string }).code, 'unreachable');
  assert.equal(refused.target.uploads, 0);
  const old = await gitInstall(t, { git: 'host-too-old' });
  assert.deepEqual(await old.c.control.install(old.id), { ok: false, code: 'uploadRefused', text: 'OpenChamber on Server is too old for this version of Settings Sync. Update OpenChamber there first.' });
  assert.equal(old.target.uploads, 0);
  const foreign = await gitInstall(t, { git: 'ok', guests: [{ id: 'openchamber-sync', name: 'Something else' }] });
  assert.equal((await foreign.c.control.install(foreign.id) as { code?: string }).code, 'otherExtension');
  assert.equal(foreign.target.gitInstalls, undefined);
});

const hangingWorld = async (t: TestContext, extra: { answerMs?: number; gitUrl?: string } = {}) => {
  const w = await world(t);
  const fields = { locale: 'en' };
  const good = await w.remote(REMOTE_URL, { fields, events: 'emit' });
  const off = await w.remote('http://192.0.2.30:3000', { fields });
  const c = await w.control({
    localFields: { locale: 'de' },
    connections: [{ key: 'local', name: 'This PC', url: LOCAL_URL, token: 'x' }, { key: 'srv', name: 'Server', url: REMOTE_URL, token: good.token }, { key: 'lap', name: 'Laptop', url: 'http://192.0.2.30:3000', token: off.token }],
    timeouts: { health: 400, bridge: 600 },
    answerMs: extra.answerMs ?? 1_000,
    ...(extra.gitUrl ? { gitUrl: extra.gitUrl } : {}),
  });
  await w.remote(LOCAL_URL, { installed: false, token: 'x' });
  await c.control.start();
  ok(await c.control.addApp('srv'));
  ok(await c.control.addApp('lap'));
  const state = ok(await c.control.setParent((await c.control.state()).machines[0]!.id));
  return { w, c, good, off, state };
};

const timed = async <T>(work: Promise<T>): Promise<{ value: T; ms: number }> => {
  const started = Date.now();
  const value = await work;
  return { value, ms: Date.now() - started };
};

test('a machine whose address hangs is given up after one health timeout, is not retried, and is not asked again right away', async (t) => {
  const { c, off } = await hangingWorld(t);
  off.hang = true;
  off.hits = [];
  const waitsBefore = c.waits.length;
  const first = await timed(c.control.refresh());
  const laptop = ok(first.value).machines.find((machine) => machine.name === 'Laptop')!;
  assert.deepEqual([laptop.online, laptop.error], [false, 'Cannot reach Laptop.']);
  assert.ok(first.ms < 900, `${first.ms} ms`);
  assert.deepEqual(off.hits, ['GET /health']);
  assert.equal(c.waits.length, waitsBefore);
  assert.ok(c.logs.some((line) => /^health of \w+ failed: TimeoutError$/.test(line)), c.logs.join('\n'));
  const second = await timed(c.control.refresh());
  assert.ok(second.ms < 200, `${second.ms} ms`);
  assert.deepEqual(off.hits, ['GET /health']);
});

test('Check now answers within its budget even while a machine is still being read, and keeps that machine\'s last state', async (t) => {
  const { c, off } = await hangingWorld(t, { answerMs: 150 });
  off.hang = true;
  const answer = await timed(c.control.refresh());
  assert.ok(answer.ms < 350, `${answer.ms} ms`);
  const laptop = ok(answer.value).machines.find((machine) => machine.name === 'Laptop')!;
  assert.deepEqual([laptop.online, laptop.copy], [true, 'ready']);
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.equal((await c.control.state()).machines.find((machine) => machine.name === 'Laptop')!.online, false);
});

test('a copy to one hanging machine and one working machine finishes in about one health timeout plus the signal wait', async (t) => {
  const { c, off } = await hangingWorld(t);
  off.hang = true;
  off.hits = [];
  const current = await c.control.state();
  const row = current.rows.find((entry) => entry.id === 'locale')!;
  const parent = current.parentId!;
  const items = current.machines.filter((machine) => machine.id !== parent).map((machine) => ({ rowId: 'locale', from: parent, to: machine.id, fromHash: row.values[parent]!.hash, toHash: row.values[machine.id]!.hash }));
  const answer = await timed(c.control.apply(items));
  assert.ok(answer.ms < 1_200, `${answer.ms} ms`);
  assert.deepEqual(answer.value.results.map((result) => [result.result, result.signal ?? null]), [['applied', 'seen'], ['offline', null]]);
  assert.deepEqual(off.hits, ['GET /health']);
});

test('an install that cannot finish within the budget answers "still installing" and finishes in the background', async (t) => {
  const { c, off, state } = await hangingWorld(t, { answerMs: 200, gitUrl: GIT_URL });
  const laptop = state.machines.find((machine) => machine.name === 'Laptop')!;
  off.peer = undefined;
  off.git = 'ok';
  off.slowGit = 600;
  const answer = await timed(c.control.install(laptop.id));
  assert.ok(answer.ms < 500, `${answer.ms} ms`);
  const value = answer.value as { ok: boolean; text?: string; state?: State };
  assert.deepEqual([value.ok, value.text], [true, 'Still installing Settings Sync on Laptop. Check again in a moment.']);
  assert.ok(value.state!.notices.some((notice) => notice.id === `install-${laptop.id}`));
  await new Promise((resolve) => setTimeout(resolve, 1_200));
  const after = await c.control.state();
  assert.equal(after.machines.find((machine) => machine.name === 'Laptop')!.copy, 'ready');
  assert.ok(!after.notices.some((notice) => notice.id === `install-${laptop.id}`));
});

test('every panel route answers within its limit even when the work behind it does not finish', async (t) => {
  const never = new Promise<never>(() => {});
  const control = { apply: () => never, refresh: () => never, state: async () => ({}) } as unknown as Parameters<typeof createHandler>[0]['control'];
  const server = http.createServer(createHandler({ token: 't', control, peer: {} as never, log: () => {}, routeMs: 100 }));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const port = (server.address() as { port: number }).port;
  const started = Date.now();
  const response = await fetch(`http://127.0.0.1:${port}/refresh`, { method: 'POST', headers: { Authorization: 'Bearer t' }, body: '{}' });
  assert.ok(Date.now() - started < 400);
  assert.deepEqual(await response.json(), { ok: false, code: 'busy', text: STILL_WORKING });
});

test('a device-link machine that is also in Remote Instances switches over while offline, keeps its choices, and revokes its old entry once it is back', async (t) => {
  const w = await world(t);
  const target = await w.remote(REMOTE_URL, { fields: { locale: 'en' } });
  const c = await w.control({ redeem: async () => ({ url: REMOTE_URL, bearer: 'link-bearer', deviceId: 'device-7' }) });
  target.token = 'link-bearer';
  await c.control.start();
  const added = ok(await c.control.add({ link: linkFor('m'), name: 'Work-Laptop' }));
  const id = added.machines[0]!.id;
  ok(await c.control.keepDifferent({ machineId: id, rowId: 'locale', on: true }));
  ok(await c.control.setParent(id));
  target.down = true;
  c.setConnections([{ key: 'hp', name: 'WORK-LAPTOP', url: 'http://192.0.2.20:3000/', token: 'app-token', serverId: target.serverId }]);
  let state = ok(await c.control.refresh());
  assert.deepEqual(state.machines.map((machine) => [machine.id, machine.name, machine.source, machine.online]), [[id, 'WORK-LAPTOP', 'app', false]]);
  assert.deepEqual([state.parentId, state.follow[id]!.keepDifferent], [id, ['locale']]);
  assert.deepEqual(state.appConnections, [{ key: 'hp', name: 'WORK-LAPTOP', added: true }]);
  assert.equal(c.store.get().machines[0]!.pendingRevoke, true);
  assert.ok(c.secrets.has(`machine-${id}` as SecretName));
  assert.deepEqual(target.revoked, []);
  target.down = false;
  target.token = 'app-token';
  target.otherTokens = ['link-bearer'];
  state = ok(await c.control.refresh());
  assert.equal(state.machines[0]!.online, true);
  assert.deepEqual(target.revoked, ['device-7']);
  assert.equal(c.store.get().machines[0]!.pendingRevoke, undefined);
  assert.ok(!c.secrets.has(`machine-${id}` as SecretName));
});

test('an app connection matching an existing machine by relay identity or address is listed as added and refused as a duplicate, and so is a device link to it', async (t) => {
  const w = await world(t);
  const target = await w.remote(REMOTE_URL, { fields: { locale: 'en' } });
  const c = await w.control({ redeem: async () => ({ url: REMOTE_URL, bearer: target.token, deviceId: 'd' }), connections: [{ key: 'srv', name: 'Server', url: REMOTE_URL, token: target.token }] });
  await c.control.start();
  c.setConnections([
    { key: 'srv', name: 'Server', url: REMOTE_URL, token: target.token },
    { key: 'again', name: 'Server again', url: 'http://192.0.2.20:3000/', token: target.token },
    { key: 'relay', name: 'Server by relay', url: 'http://192.0.2.99:3000', token: target.token, serverId: target.serverId },
  ]);
  const state = ok(await c.control.refresh());
  assert.deepEqual(state.appConnections.map((entry) => [entry.key, entry.added]), [['srv', true], ['again', true], ['relay', true]]);
  assert.deepEqual(await c.control.addApp('again'), { ok: false, code: 'alreadyAdded', text: 'This machine is already in the list as Server.' });
  assert.deepEqual(await c.control.addApp('relay'), { ok: false, code: 'alreadyAdded', text: 'This machine is already in the list as Server.' });
  const sameHost = `openchamber://connect?v=2&p=${Buffer.from(JSON.stringify({ v: 2, pairingId: 'x', secret: 's', candidates: [{ type: 'lan', url: 'https://192.0.2.20:3000' }] })).toString('base64url')}`;
  assert.equal((await c.control.add({ link: sameHost }) as { code?: string }).code, 'alreadyAdded');
  assert.equal((await c.control.add({ link: linkFor('other') }) as { code?: string }).code, 'alreadyAdded');
  assert.equal(c.store.get().machines.length, 1);
});

test('every Remote Instances entry becomes a machine on its own, hidden ones stay out until shown again, and This PC cannot be hidden', async (t) => {
  const w = await world(t);
  const local = await w.remote(LOCAL_URL, { installed: false });
  const target = await w.remote(REMOTE_URL, { fields: { locale: 'en' } });
  const c = await w.control({ localFields: { locale: 'de' }, connections: [
    { key: 'local', name: 'This PC', url: LOCAL_URL, token: local.token },
    { key: 'srv', name: 'Server', url: REMOTE_URL, token: target.token },
    { key: 'mac', name: 'Mac', url: '', token: 'relay-token', serverId: 'relay-mac' },
  ] });
  await c.control.start();
  let state = await c.control.state();
  assert.deepEqual(state.machines.map((machine) => [machine.name, machine.source, machine.copy]), [['This PC', 'app', 'ready'], ['Server', 'app', 'ready'], ['Mac', 'app', 'unknown']]);
  assert.deepEqual((await target.peer!.hello()).managedBy?.id, c.control.controlId());
  const mac = state.machines.find((machine) => machine.name === 'Mac')!;
  assert.deepEqual([mac.online, mac.reach, mac.error], [false, 'offline', 'Cannot reach Mac.']);
  assert.ok(!w.calls.some((call) => call.includes('relay-token')));
  assert.deepEqual(state.hiddenConnections, []);
  const server = state.machines.find((machine) => machine.name === 'Server')!;
  state = ok(await c.control.remove(server.id));
  assert.deepEqual(state.machines.map((machine) => machine.name), ['This PC', 'Mac']);
  assert.deepEqual(state.hiddenConnections, [{ key: 'srv', name: 'Server' }]);
  assert.equal((await target.peer!.hello()).managedBy, undefined);
  state = ok(await c.control.refresh());
  assert.deepEqual(state.machines.map((machine) => machine.name), ['This PC', 'Mac']);
  assert.equal((await c.control.remove(state.machines[0]!.id) as { code?: string }).code, 'thisMachine');
  state = ok(await c.control.show('srv'));
  assert.deepEqual(state.machines.map((machine) => [machine.name, machine.copy]), [['This PC', 'ready'], ['Mac', 'unknown'], ['Server', 'ready']]);
  assert.deepEqual(state.hiddenConnections, []);
  assert.equal((await c.control.show('gone') as { code?: string }).code, 'unknownConnection');
  assert.deepEqual(parseAppConnections({ desktopHosts: [{ id: 'mac', label: 'Mac', url: 'relay://x', clientToken: 't', relay: { serverId: 'abc', relayUrl: 'wss://relay.example', hostEncPubJwk: {} } }] }), [{ key: 'mac', name: 'Mac', url: '', token: 't', serverId: 'abc' }]);
});

test('a device link that is cut off or not a device link at all gets a plain explanation', async () => {
  const { parsePairingLink, INCOMPLETE_LINK, NOT_A_LINK } = await import('../src/service/pairing.ts');
  const full = Buffer.from(JSON.stringify({ v: 2, pairingId: 'p', secret: 's', candidates: [{ type: 'lan', url: 'http://192.0.2.1:3000' }] })).toString('base64url');
  const cut = `openchamber://connect?v=2&p=${full.slice(0, Math.floor(full.length / 2))}`;
  assert.throws(() => parsePairingLink(cut), { message: INCOMPLETE_LINK });
  assert.throws(() => parsePairingLink('openchamber://connect?v=2&p='), { message: INCOMPLETE_LINK });
  assert.throws(() => parsePairingLink('https://example.test/some/page'), { message: NOT_A_LINK });
  assert.throws(() => parsePairingLink('just some words'), { message: NOT_A_LINK });
  assert.throws(() => parsePairingLink(`openchamber://connect?v=2&p=${Buffer.from('hello').toString('base64url')}`), { message: NOT_A_LINK });
});

test('a Remote Instances entry whose direct address is loopback counts as having none, and its token never goes there', () => {
  const relay = { relayUrl: 'wss://relay.example', serverId: 'srv-relay', hostEncPubJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' } };
  const parsed = parseAppConnections({ desktopHosts: [
    { id: 'pc', label: 'PC', url: 'http://127.0.0.1:47210', apiUrl: 'http://localhost:47210', clientToken: 'pc-token', relay },
    { id: 'lan', label: 'Server', url: 'http://192.0.2.40:3000', clientToken: 'srv-token', relay },
    { id: 'loop', label: 'Loop', url: 'http://[::1]:3000', clientToken: 'loop-token' },
    { id: 'mixed', label: 'Mixed', url: 'http://192.0.2.41:3000', apiUrl: 'http://127.0.0.1:3000', clientToken: 'mixed-token' },
  ] });
  assert.deepEqual(parsed, [
    { key: 'pc', name: 'PC', url: '', token: 'pc-token', serverId: 'srv-relay', relay: { ...relay, relayUrl: 'wss://relay.example/' } },
    { key: 'lan', name: 'Server', url: 'http://192.0.2.40:3000', token: 'srv-token', serverId: 'srv-relay', relay: { ...relay, relayUrl: 'wss://relay.example/' } },
    { key: 'mixed', name: 'Mixed', url: 'http://192.0.2.41:3000', token: 'mixed-token' },
  ]);
});

test('a machine is reached directly while its address answers, through the relay otherwise, and offline only when neither answers', async (t) => {
  const w = await world(t);
  const mac = await w.remote(REMOTE_URL, { fields: { locale: 'en' } });
  const plain = await w.remote('http://192.0.2.30:3000', { fields: { locale: 'en' } });
  const route = w.relayTo(mac.serverId, REMOTE_URL);
  const c = await w.control({ connections: [
    { key: 'mac', name: 'Mac', url: REMOTE_URL, token: mac.token, serverId: mac.serverId, relay: w.relayInfo(mac.serverId) },
    { key: 'nas', name: 'NAS', url: 'http://192.0.2.30:3000', token: plain.token },
  ] });
  await c.control.start();
  let state = await c.control.state();
  assert.deepEqual(state.machines.map((machine) => [machine.name, machine.reach, machine.online]), [['Mac', 'direct', true], ['NAS', 'direct', true]]);
  assert.equal(route.opened, 0);
  c.setConnections([
    { key: 'mac', name: 'Mac', url: 'http://192.0.2.99:3000', token: mac.token, serverId: mac.serverId, relay: w.relayInfo(mac.serverId) },
    { key: 'nas', name: 'NAS', url: 'http://192.0.2.30:3000', token: plain.token },
  ]);
  plain.down = true;
  state = ok(await c.control.refresh());
  const reached = state.machines.find((machine) => machine.name === 'Mac')!;
  const nas = state.machines.find((machine) => machine.name === 'NAS')!;
  assert.deepEqual([reached.online, reached.reach, reached.plainHttp, reached.copy], [true, 'relay', false, 'ready']);
  assert.deepEqual([nas.online, nas.reach, nas.error], [false, 'offline', 'Cannot reach NAS.']);
  assert.equal(route.opened, 1);
  assert.ok(w.calls.includes(`RELAY ${mac.serverId} ${BRIDGE_PATH}`));
  assert.ok(!w.calls.some((call) => call.startsWith('POST http://192.0.2.99:3000') && call.includes(mac.token)));
});

test('the relay only counts when its host is the machine the entry names, and a slow first relay connect answers in time and finishes later', async (t) => {
  const w = await world(t);
  const mac = await w.remote(REMOTE_URL, { fields: { locale: 'en' } });
  w.relayTo(mac.serverId, REMOTE_URL, { delayMs: 400 });
  const c = await w.control({ relayReadyMs: 100, connections: [{ key: 'mac', name: 'Mac', url: '', token: mac.token, serverId: mac.serverId, relay: w.relayInfo(mac.serverId) }] });
  const started = Date.now();
  await c.control.start();
  assert.ok(Date.now() - started < 2_000);
  let state = await c.control.state();
  let reached = state.machines[0]!;
  assert.deepEqual([reached.online, reached.reach, reached.error], [false, 'relay', RELAY_CONNECTING_TEXT('Mac')]);
  for (let tries = 0; tries < 40 && reached.copy !== 'ready'; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    reached = (await c.control.state()).machines[0]!;
  }
  assert.deepEqual([reached.online, reached.reach, reached.copy], [true, 'relay', 'ready']);
  const other = await w.remote('http://192.0.2.31:3000', { fields: { locale: 'en' } });
  w.relayTo('server-wrong', 'http://192.0.2.31:3000');
  const d = await w.control({ connections: [{ key: 'odd', name: 'Odd', url: '', token: other.token, relay: w.relayInfo('server-wrong') }] });
  await d.control.start();
  state = await d.control.state();
  assert.deepEqual([state.machines[0]!.online, state.machines[0]!.reach, state.machines[0]!.error], [false, 'offline', 'This address now answers as a different machine. Remove it and add it again.']);
  assert.ok(!w.calls.some((call) => call.includes(other.token)));
});

test('a slow request through the relay closes that connection and is retried once on a fresh one; only a failed relay connect counts the machine as down', async (t) => {
  const w = await world(t);
  const mac = await w.remote(REMOTE_URL, { fields: { locale: 'en' } });
  const route = w.relayTo(mac.serverId, REMOTE_URL);
  const c = await w.control({ timeouts: { health: 300, bridge: 300 }, connections: [{ key: 'mac', name: 'Mac', url: '', token: mac.token, serverId: mac.serverId, relay: w.relayInfo(mac.serverId) }] });
  await c.control.start();
  assert.equal((await c.control.state()).machines[0]!.reach, 'relay');
  const opened = route.opened;
  route.hang = 1;
  let state = ok(await c.control.refresh());
  assert.deepEqual([state.machines[0]!.online, state.machines[0]!.reach], [true, 'relay']);
  assert.equal(route.opened, opened + 1);
  assert.ok(c.logs.some((line) => line.includes('trying once more on a fresh connection')));
  route.hang = 2;
  state = ok(await c.control.refresh());
  assert.equal(state.machines[0]!.online, false);
  state = ok(await c.control.refresh());
  assert.deepEqual([state.machines[0]!.online, state.machines[0]!.reach], [true, 'relay']);
  route.down = true;
  route.hang = 1;
  const before = route.opened;
  state = ok(await c.control.refresh());
  assert.deepEqual([state.machines[0]!.online, state.machines[0]!.reach, state.machines[0]!.error], [false, 'offline', SWITCHED_OFF('Mac')]);
  const after = route.opened;
  assert.ok(after > before);
  route.down = false;
  state = ok(await c.control.refresh());
  assert.equal(state.machines[0]!.online, false);
  assert.equal(route.opened, after);
});

test('adding a Remote Instances connection that is not listed yet reaches it through the relay when its direct address does not answer', async (t) => {
  const w = await world(t);
  const mac = await w.remote(REMOTE_URL, { fields: { locale: 'en' } });
  w.relayTo(mac.serverId, REMOTE_URL);
  const c = await w.control();
  await c.control.start();
  c.setConnections([{ key: 'mac', name: 'Mac', url: 'http://192.0.2.99:3000', token: mac.token, serverId: mac.serverId, relay: w.relayInfo(mac.serverId) }]);
  const state = ok(await c.control.addApp('mac'));
  const added = state.machines.find((machine) => machine.name === 'Mac')!;
  assert.deepEqual([added.online, added.reach, added.copy], [true, 'relay', 'ready']);
  assert.ok(!w.calls.some((call) => call.startsWith('POST http://192.0.2.99:3000')));
});

test('a switched-off machine whose relay connect is refused or never completes reads offline, not Connecting forever', async (t) => {
  const w = await world(t);
  const mac = await w.remote(REMOTE_URL, { fields: { locale: 'en' } });
  const route = w.relayTo(mac.serverId, REMOTE_URL, { down: true, delayMs: 300 });
  const c = await w.control({ relayReadyMs: 50, connections: [{ key: 'mac', name: 'Mac', url: 'http://192.0.2.99:3000', token: mac.token, serverId: mac.serverId, relay: w.relayInfo(mac.serverId) }] });
  await c.control.start();
  let machine = (await c.control.state()).machines[0]!;
  assert.deepEqual([machine.online, machine.reach, machine.error], [false, 'relay', RELAY_CONNECTING_TEXT('Mac')]);
  for (let tries = 0; tries < 40 && machine.reach === 'relay'; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    machine = (await c.control.state()).machines[0]!;
  }
  assert.deepEqual([machine.online, machine.reach, machine.error], [false, 'offline', SWITCHED_OFF('Mac')]);
  for (let check = 0; check < 3; check += 1) {
    const started = Date.now();
    machine = ok(await c.control.refresh()).machines[0]!;
    assert.ok(Date.now() - started < 1_000);
    assert.deepEqual([machine.online, machine.reach, machine.error], [false, 'offline', SWITCHED_OFF('Mac')]);
  }
  assert.ok(route.opened >= 2);
});

test('machine settings are saved without waiting for an open-window signal; a mixed copy still checks the signal for the other rows', async (t) => {
  const w = await world(t);
  const target = await w.remote(REMOTE_URL, { fields: { locale: 'en' }, events: 'emit' });
  await fs.mkdir(path.join(target.dir, 'run'), { recursive: true });
  await fs.writeFile(path.join(target.dir, 'run', 'openchamber-47999.json'), '{}');
  await fs.writeFile(path.join(target.dir, 'settings.json'), '{}');
  const puts: unknown[] = [];
  const host: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === '/health') return Response.json({ serverId: target.serverId });
    if (url.pathname === '/api/config/settings' && init?.method === 'PUT') {
      const changes = JSON.parse(String(init.body)) as Record<string, unknown>;
      puts.push(changes);
      const file = path.join(target.dir, 'settings.json');
      await fs.writeFile(file, JSON.stringify({ ...JSON.parse(await fs.readFile(file, 'utf8')), ...changes }));
      return Response.json({});
    }
    return new Response('{}', { status: 404 });
  };
  target.peer = createPeer({ instanceDir: target.dir, dataDir: path.join(target.dir, 'data'), version: VERSION, instanceId: () => target.instanceId, inventory: createInventory({ instanceDir: target.dir, home: target.dir, env: {}, fetch: host, log: () => {} }), log: () => {} });
  const c = await w.control({ localFields: { locale: 'de' }, connections: [{ key: 'local', name: 'This PC', url: LOCAL_URL, token: 'x' }, { key: 'srv', name: 'Server', url: REMOTE_URL, token: target.token }] });
  await fs.writeFile(path.join(c.dir, 'settings.json'), JSON.stringify({ agentWebToolEnabled: false, agentImageToolEnabled: false }));
  await c.control.start();
  const state = ok(await c.control.setParent((await c.control.state()).machines[0]!.id));
  const [local, server] = state.machines;
  const item = (current: State, rowId: string) => {
    const row = current.rows.find((entry) => entry.id === rowId)!;
    return { rowId, from: local!.id, to: server!.id, fromHash: row.values[local!.id]!.hash, toHash: row.values[server!.id]!.hash };
  };
  const first = await c.control.apply([item(state, 'agentWebToolEnabled')]);
  assert.deepEqual(first.results, [{ rowId: 'agentWebToolEnabled', to: server!.id, result: 'applied', signal: 'reload' }]);
  assert.equal(target.streams?.length ?? 0, 0);
  const mixed = await c.control.apply([item(first.state, 'locale'), item(first.state, 'agentImageToolEnabled')]);
  assert.deepEqual(mixed.results.map((result) => [result.rowId, result.result, result.signal]).sort(), [['agentImageToolEnabled', 'applied', 'reload'], ['locale', 'applied', 'seen']]);
  assert.equal(target.streams!.length, 1);
  assert.deepEqual(puts, [{ agentWebToolEnabled: false }, { agentImageToolEnabled: false }]);
});

test('a newly added free copy is claimed only when it manages no other machine; a manager stays in the Manage from here state and take-over refuses it', async (t) => {
  const w = await world(t);
  const plain = await w.remote(REMOTE_URL, { fields: { locale: 'en' } });
  const manager = await w.remote('http://192.0.2.31:3000', { fields: { locale: 'en' } });
  manager.peer = createPeer({ instanceDir: manager.dir, dataDir: path.join(manager.dir, 'data'), version: VERSION, instanceId: () => manager.instanceId, managesOthers: async () => true, log: () => {} });
  const c = await w.control({ connections: [
    { key: 'srv', name: 'Server', url: REMOTE_URL, token: plain.token },
    { key: 'pc', name: 'Main PC', url: 'http://192.0.2.31:3000', token: manager.token },
  ] });
  await c.control.start();
  const state = await c.control.state();
  const server = state.machines.find((machine) => machine.name === 'Server')!;
  const pc = state.machines.find((machine) => machine.name === 'Main PC')!;
  assert.equal(server.copy, 'ready');
  assert.equal((await plain.peer!.hello()).managedBy?.id, c.control.controlId());
  assert.deepEqual([pc.copy, pc.managedBy], ['managedElsewhere', undefined]);
  assert.equal((await manager.peer!.hello()).managedBy, undefined);
  assert.deepEqual(await c.control.takeOver(pc.id), { ok: false, code: 'managesOthers', text: 'Main PC manages other machines. Open Settings Sync on Main PC and take the machines it manages out of its list first (Stop syncing or Remove), or keep Main PC as the main machine.' });
  assert.equal((await manager.peer!.hello()).managedBy, undefined);
  manager.version = '0.0.1';
  manager.manages = true;
  manager.peer = createPeer({ instanceDir: manager.dir, dataDir: path.join(manager.dir, 'data'), version: '0.0.1', instanceId: () => manager.instanceId, managesOthers: async () => true, log: () => {} });
  ok(await c.control.refresh());
  const updated = await c.control.install(pc.id);
  assert.ok(updated.ok, JSON.stringify(updated));
  assert.equal(updated.text, 'Updated Settings Sync on Main PC. Main PC manages other machines, so it stays the main machine for them.');
  assert.equal(manager.uploads, 1);
  assert.equal((await manager.peer!.hello()).managedBy, undefined);
  const said = await c.peer.hello();
  assert.deepEqual(Object.keys(said).sort(), ['instance', 'manages', 'version']);
  assert.equal(said.manages, true);
  const text = JSON.stringify(said);
  for (const leak of [server.id, 'Server', plain.token, plain.instanceId, plain.url]) assert.ok(!text.includes(leak), leak);
});

test('two machines that add each other do not end up managing each other', async (t) => {
  const w = await world(t);
  const a = await w.control();
  const b = await w.control();
  const urlA = 'http://192.0.2.41:3000';
  const urlB = 'http://192.0.2.42:3000';
  const remoteA = await w.remote(urlA);
  const remoteB = await w.remote(urlB);
  await a.control.start();
  await b.control.start();
  remoteA.peer = a.peer;
  remoteB.peer = b.peer;
  remoteA.serverId = 'server-a';
  remoteB.serverId = 'server-b';
  a.setConnections([{ key: 'b', name: 'Mac', url: urlB, token: remoteB.token }]);
  ok(await a.control.refresh());
  b.setConnections([{ key: 'a', name: 'PC', url: urlA, token: remoteA.token }]);
  ok(await b.control.refresh());
  ok(await a.control.refresh());
  assert.equal((await b.peer.hello()).managedBy?.id, a.control.controlId());
  assert.equal((await a.peer.hello()).managedBy, undefined);
  const fromB = (await b.control.state()).machines.find((machine) => machine.name === 'PC')!;
  assert.deepEqual([fromB.copy, fromB.managedBy], ['managedElsewhere', undefined]);
  assert.equal((await a.control.state()).machines.find((machine) => machine.name === 'Mac')!.copy, 'ready');
});

