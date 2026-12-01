import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mock, test } from 'node:test';
import type { RowWrite } from '../src/service/prefs-file.ts';
import { effectiveUnit, InvalidWrite, LockError, PrefsMalformed, PrefsMissing, PrefsUnsupported, projectionHash, readPreferences, writeRows } from '../src/service/prefs-file.ts';

const h = (value: Record<string, unknown> | null): string => projectionHash(value as never);

type Fixture = { version: number; fields: Record<string, { updatedAt: number; value?: unknown; surfaces?: Record<string, { value: unknown; updatedAt: number }> }> };

const initial: Fixture = {
  version: 1,
  fields: {
    fontSize: { updatedAt: 1, value: 100, surfaces: { mobile: { value: 110, updatedAt: 2 } } },
    useSystemTheme: { updatedAt: 3, value: false, surfaces: { mobile: { value: true, updatedAt: 3 } } },
    darkThemeId: { updatedAt: 3, value: 'aura-dark', surfaces: { mobile: { value: 'aura-dark', updatedAt: 3 } } },
    lightThemeId: { updatedAt: 3, value: 'aura-light', surfaces: { mobile: { value: 'aura-light', updatedAt: 3 } } },
    themeId: { updatedAt: 3, value: 'aura-dark', surfaces: { mobile: { value: 'aura-light', updatedAt: 3 } } },
    chatWidth: { updatedAt: 0, surfaces: { desktop: { value: 'wider', updatedAt: 4 } } },
    showReasoningTraces: { updatedAt: 5, value: true },
    nested: { updatedAt: 5, value: { a: [1, 2, { b: null }] } },
  },
};

const setup = (t: { after: (fn: () => void) => void }, content: string | null = JSON.stringify(initial)) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-file-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'preferences.json');
  const lock = path.join(dir, 'settings.json.lock');
  if (content !== null) fs.writeFileSync(file, content);
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  const noLeftovers = () => {
    assert.equal(fs.existsSync(lock), false, 'lock file left behind');
    assert.equal(fs.existsSync(`${lock}.guard`), false, 'guard file left behind');
    assert.deepEqual(fs.readdirSync(dir).filter((name) => name.includes('.tmp-')), [], 'temp files left behind');
  };
  const holdLock = (pid = process.pid) => fs.writeFileSync(lock, `${JSON.stringify({ pid, host: os.hostname(), at: Date.now(), nonce: 'test' })}\n`);
  return { dir, file, lock, read, noLeftovers, holdLock };
};

const othersEqual = (before: Fixture, after: Fixture, except: string[]) => {
  for (const key of Object.keys(before.fields)) {
    if (except.includes(key)) continue;
    assert.deepEqual(after.fields[key], before.fields[key], `field ${key} changed`);
  }
  assert.equal(after.version, 1);
};

const deadPid = () => Number(spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))']).stdout.toString());

test('write base slot keeps surface slots and other fields', async (t) => {
  const f = setup(t);
  const before = f.read();
  const result = await writeRows(f.dir, [{ unit: 'fontSize', expectHash: h({ fontSize: 100 }), value: { fontSize: 120 } }]);
  assert.deepEqual(result, { written: ['fontSize'], stale: [], rejected: [] });
  const after = f.read();
  assert.equal(after.fields.fontSize.value, 120);
  assert.ok(after.fields.fontSize.updatedAt > 1000);
  assert.deepEqual(after.fields.fontSize.surfaces, before.fields.fontSize.surfaces);
  othersEqual(before, after, ['fontSize']);
  f.noLeftovers();
});

test('write an inherited surface slot keeps base, base updatedAt and other slots', async (t) => {
  const f = setup(t);
  const before = f.read();
  const result = await writeRows(f.dir, [{ unit: 'fontSize@web', expectHash: h({ fontSize: 100 }), value: { fontSize: 90 } }]);
  assert.deepEqual(result.written, ['fontSize@web']);
  const after = f.read();
  assert.equal(after.fields.fontSize.surfaces.web.value, 90);
  assert.ok(after.fields.fontSize.surfaces.web.updatedAt > 1000);
  assert.deepEqual(after.fields.fontSize.surfaces.mobile, before.fields.fontSize.surfaces.mobile);
  assert.equal(after.fields.fontSize.value, 100);
  assert.equal(after.fields.fontSize.updatedAt, 1);
  othersEqual(before, after, ['fontSize']);
  f.noLeftovers();
});

test('write a catalog key absent from the file on a surface only', async (t) => {
  const f = setup(t);
  const before = f.read();
  await writeRows(f.dir, [{ unit: 'padding@desktop', expectHash: h(null), value: { padding: 120 } }]);
  const after = f.read();
  assert.equal(after.fields.padding.updatedAt, 0);
  assert.equal(after.fields.padding.value, undefined);
  assert.equal(after.fields.padding.surfaces.desktop.value, 120);
  othersEqual(before, after, ['padding']);
});

test('a value in the file that differs from the one shown is stale and leaves the file untouched', async (t) => {
  const f = setup(t);
  const bytes = fs.readFileSync(f.file);
  const result = await writeRows(f.dir, [
    { unit: 'fontSize@mobile', expectHash: h({ fontSize: 99 }), value: { fontSize: 130 } },
    { unit: 'fontSize@desktop', expectHash: h({ fontSize: 110 }), value: { fontSize: 130 } },
    { unit: 'chatWidth@desktop', expectHash: h(null), value: { chatWidth: 'full' } },
  ]);
  assert.deepEqual(result, { written: [], stale: ['fontSize@mobile', 'fontSize@desktop', 'chatWidth@desktop'], rejected: [] });
  assert.ok(fs.readFileSync(f.file).equals(bytes));
  f.noLeftovers();
});

test('an empty assignment is refused and writes nothing', async (t) => {
  const f = setup(t);
  const bytes = fs.readFileSync(f.file);
  await assert.rejects(writeRows(f.dir, [{ unit: 'fontSize', expectHash: h({ fontSize: 100 }), value: {} }]), InvalidWrite);
  assert.ok(fs.readFileSync(f.file).equals(bytes));
  f.noLeftovers();
});

test('two racing writers with the same expect: one wins', async (t) => {
  const f = setup(t);
  const results = await Promise.all([
    writeRows(f.dir, [{ unit: 'fontSize', expectHash: h({ fontSize: 100 }), value: { fontSize: 60 } }]),
    writeRows(f.dir, [{ unit: 'fontSize', expectHash: h({ fontSize: 100 }), value: { fontSize: 70 } }]),
  ]);
  assert.deepEqual(results.map((r) => r.written.length).sort(), [0, 1]);
  assert.deepEqual(results.map((r) => r.stale.length).sort(), [0, 1]);
  assert.ok([60, 70].includes(f.read().fields.fontSize.value));
  f.noLeftovers();
});

test('effectiveUnit reads a view slot, else the base value, like OpenChamber does', async (t) => {
  const f = setup(t);
  const doc = await readPreferences(f.dir);
  assert.deepEqual(effectiveUnit(doc, 'fontSize'), { fontSize: 100 });
  assert.deepEqual(effectiveUnit(doc, 'fontSize@mobile'), { fontSize: 110 });
  assert.deepEqual(effectiveUnit(doc, 'fontSize@desktop'), { fontSize: 100 });
  assert.deepEqual(effectiveUnit(doc, 'chatWidth'), {});
  assert.deepEqual(effectiveUnit(doc, 'chatWidth@desktop'), { chatWidth: 'wider' });
  assert.deepEqual(effectiveUnit(doc, 'theme@mobile'), { useSystemTheme: true, darkThemeId: 'aura-dark', lightThemeId: 'aura-light', themeId: 'aura-light' });
  assert.deepEqual(effectiveUnit(doc, 'padding'), {});
});

test('lock held by a live pid: writer waits, then writes after release', async (t) => {
  const f = setup(t);
  f.holdLock();
  setTimeout(() => fs.unlinkSync(f.lock), 500);
  const started = Date.now();
  const result = await writeRows(f.dir, [{ unit: 'fontSize', expectHash: h({ fontSize: 100 }), value: { fontSize: 120 } }], 5000);
  assert.deepEqual(result.written, ['fontSize']);
  assert.ok(Date.now() - started >= 400, `returned after ${Date.now() - started} ms`);
  f.noLeftovers();
});

test('lock held by a live pid past the wait: busy, file and foreign lock untouched', async (t) => {
  const f = setup(t);
  f.holdLock();
  const bytes = fs.readFileSync(f.file);
  await assert.rejects(writeRows(f.dir, [{ unit: 'fontSize', expectHash: h({ fontSize: 100 }), value: { fontSize: 120 } }], 300), (error: unknown) => error instanceof LockError && error.code === 'LOCK_BUSY');
  assert.ok(fs.readFileSync(f.file).equals(bytes));
  assert.ok(fs.existsSync(f.lock), 'foreign lock must stay');
});

test('stale lock from a dead local pid is reclaimed', async (t) => {
  const f = setup(t);
  f.holdLock(deadPid());
  const result = await writeRows(f.dir, [{ unit: 'fontSize', expectHash: h({ fontSize: 100 }), value: { fontSize: 120 } }], 300);
  assert.deepEqual(result.written, ['fontSize']);
  f.noLeftovers();
});

test('released marker lock is reclaimed', async (t) => {
  const f = setup(t);
  fs.writeFileSync(f.lock, '{"released":true}\n');
  const result = await writeRows(f.dir, [{ unit: 'fontSize', expectHash: h({ fontSize: 100 }), value: { fontSize: 120 } }], 300);
  assert.deepEqual(result.written, ['fontSize']);
  f.noLeftovers();
});

test('foreign host and malformed lock records wait until 5 minutes of mtime', async (t) => {
  const f = setup(t);
  fs.writeFileSync(f.lock, `${JSON.stringify({ pid: deadPid(), host: 'another-host', at: Date.now(), nonce: 'x' })}\n`);
  await assert.rejects(writeRows(f.dir, [{ unit: 'fontSize', expectHash: h({ fontSize: 100 }), value: { fontSize: 120 } }], 200), LockError);
  fs.writeFileSync(f.lock, 'not json');
  await assert.rejects(writeRows(f.dir, [{ unit: 'fontSize', expectHash: h({ fontSize: 100 }), value: { fontSize: 120 } }], 200), LockError);
  const old = new Date(Date.now() - 6 * 60_000);
  fs.utimesSync(f.lock, old, old);
  const result = await writeRows(f.dir, [{ unit: 'fontSize', expectHash: h({ fontSize: 100 }), value: { fontSize: 120 } }], 200);
  assert.deepEqual(result.written, ['fontSize']);
  f.noLeftovers();
});

test('a group unit is written all keys or none, and themeId is compared too', async (t) => {
  const f = setup(t);
  const value = { useSystemTheme: false, darkThemeId: 'night', lightThemeId: 'day', themeId: 'night' };
  const conflict = await writeRows(f.dir, [{ unit: 'theme@mobile', expectHash: h({ useSystemTheme: true, darkThemeId: 'other', lightThemeId: 'aura-light', themeId: 'aura-light' }), value }]);
  assert.deepEqual(conflict.written, []);
  assert.deepEqual(f.read().fields, initial.fields);
  const other = await writeRows(f.dir, [{ unit: 'theme@mobile', expectHash: h({ useSystemTheme: true, darkThemeId: 'aura-dark', lightThemeId: 'aura-light', themeId: 'something-else' }), value }]);
  assert.deepEqual(other.stale, ['theme@mobile']);
  const written = await writeRows(f.dir, [{ unit: 'theme@mobile', expectHash: h({ useSystemTheme: true, darkThemeId: 'aura-dark', lightThemeId: 'aura-light', themeId: 'aura-light' }), value }]);
  assert.deepEqual(written.written, ['theme@mobile']);
  const after = f.read();
  for (const [key, keyValue] of Object.entries(value)) {
    assert.equal(after.fields[key].surfaces.mobile.value, keyValue);
    assert.equal(after.fields[key].value, initial.fields[key]?.value);
    assert.equal(after.fields[key].updatedAt, 3);
  }
});

test('one conflicting unit does not block other units; updatedAt changes only on written slots', async (t) => {
  const f = setup(t);
  const before = f.read();
  const result = await writeRows(f.dir, [
    { unit: 'fontSize', expectHash: h({ fontSize: 1 }), value: { fontSize: 120 } },
    { unit: 'showReasoningTraces', expectHash: h({ showReasoningTraces: true }), value: { showReasoningTraces: false } },
    { unit: 'chatWidth@desktop', expectHash: h({ chatWidth: 'wider' }), value: { chatWidth: 'full' } },
  ]);
  assert.deepEqual(result, { written: ['showReasoningTraces', 'chatWidth@desktop'], stale: ['fontSize'], rejected: [] });
  const after = f.read();
  assert.equal(after.fields.showReasoningTraces.value, false);
  assert.ok(after.fields.showReasoningTraces.updatedAt > 1000);
  assert.equal(after.fields.chatWidth.surfaces.desktop.value, 'full');
  assert.ok(after.fields.chatWidth.surfaces.desktop.updatedAt > 1000);
  assert.equal(after.fields.chatWidth.updatedAt, 0);
  assert.deepEqual(after.fields.fontSize, before.fields.fontSize);
  assert.deepEqual(after.fields.nested, before.fields.nested);
  othersEqual(before, after, ['showReasoningTraces', 'chatWidth']);
});

test('unknown top-level properties survive a write', async (t) => {
  const f = setup(t, JSON.stringify({ ...initial, extra: { keep: 1 } }));
  await writeRows(f.dir, [{ unit: 'fontSize', expectHash: h({ fontSize: 100 }), value: { fontSize: 120 } }]);
  assert.deepEqual(f.read().extra, { keep: 1 });
});

test('missing, malformed and version 2 files throw and are not rewritten', async (t) => {
  const write = [{ unit: 'fontSize', expectHash: h(null), value: { fontSize: 120 } }];
  const missing = setup(t, null);
  await assert.rejects(readPreferences(missing.dir), PrefsMissing);
  await assert.rejects(writeRows(missing.dir, write), PrefsMissing);
  assert.equal(fs.existsSync(missing.file), false);
  missing.noLeftovers();
  const cases: [string, new (...args: never[]) => Error][] = [
    ['{not json', PrefsMalformed],
    ['[]', PrefsMalformed],
    [JSON.stringify({ version: 1 }), PrefsMalformed],
    [JSON.stringify({ version: 1, fields: { fontSize: 5 } }), PrefsMalformed],
    [JSON.stringify({ version: 1, fields: { fontSize: { updatedAt: 1, surfaces: { tv: { value: 1 } } } } }), PrefsMalformed],
    [JSON.stringify({ version: 2, fields: {} }), PrefsUnsupported],
    [JSON.stringify({ fields: {} }), PrefsUnsupported],
  ];
  for (const [content, kind] of cases) {
    const f = setup(t, content);
    await assert.rejects(readPreferences(f.dir), kind, content);
    await assert.rejects(writeRows(f.dir, write), kind, content);
    assert.equal(fs.readFileSync(f.file, 'utf8'), content);
    f.noLeftovers();
  }
});

test('a non-catalog key, invalid slot or invalid value is rejected before the lock', async (t) => {
  const f = setup(t);
  f.holdLock();
  const bytes = fs.readFileSync(f.file);
  const bad: RowWrite[] = [
    { unit: 'nested', expectHash: h(null), value: { nested: 1 } },
    { unit: 'fontSize@tv', expectHash: h(null), value: { fontSize: 100 } },
    { unit: 'showReasoningTraces@web', expectHash: h(null), value: { showReasoningTraces: true } },
    { unit: 'fontSize', expectHash: h(null), value: { chatWidth: 'full' } },
    { unit: 'fontSize', expectHash: h(null), value: { fontSize: 'big' } },
    { unit: 'fontSize', expectHash: 'shown', value: { fontSize: 100 } },
  ];
  for (const write of bad) {
    const started = Date.now();
    await assert.rejects(writeRows(f.dir, [{ unit: 'chatWidth', expectHash: h(null), value: { chatWidth: 'full' } }, write], 2000), InvalidWrite, write.unit);
    assert.ok(Date.now() - started < 500, `${write.unit} waited for the lock`);
  }
  assert.ok(fs.readFileSync(f.file).equals(bytes));
});

test('a rename that keeps failing removes the temp file and never writes the target in place', async (t) => {
  const f = setup(t);
  const bytes = fs.readFileSync(f.file);
  const rename = mock.method(fsp, 'rename', async () => {
    throw Object.assign(new Error('rename blocked'), { code: 'EPERM' });
  });
  const copyFile = mock.method(fsp, 'copyFile');
  t.after(() => mock.restoreAll());
  await assert.rejects(writeRows(f.dir, [{ unit: 'fontSize', expectHash: h({ fontSize: 100 }), value: { fontSize: 120 } }]), { code: 'EPERM' });
  assert.ok(rename.mock.callCount() >= 1);
  assert.equal(copyFile.mock.callCount(), 0);
  assert.ok(fs.readFileSync(f.file).equals(bytes));
  f.noLeftovers();
});

test('a non-object surfaces value is readable and replaced on a slot write; unknown slot properties survive', async (t) => {
  const fields = structuredClone(initial.fields);
  fields.fontSize = { updatedAt: 1, value: 100, surfaces: ['opaque'] as never };
  fields.chatWidth = { updatedAt: 0, surfaces: { desktop: { value: 'wider', updatedAt: 4, note: 'keep' } as never } };
  const f = setup(t, JSON.stringify({ version: 1, fields }));
  const doc = await readPreferences(f.dir);
  assert.deepEqual(effectiveUnit(doc, 'fontSize'), { fontSize: 100 });
  assert.deepEqual(effectiveUnit(doc, 'fontSize@web'), { fontSize: 100 });
  const result = await writeRows(f.dir, [
    { unit: 'fontSize@web', expectHash: h({ fontSize: 100 }), value: { fontSize: 90 } },
    { unit: 'chatWidth@desktop', expectHash: h({ chatWidth: 'wider' }), value: { chatWidth: 'full' } },
  ]);
  assert.deepEqual(result.written, ['fontSize@web', 'chatWidth@desktop']);
  const after = f.read();
  assert.deepEqual(Object.keys(after.fields.fontSize.surfaces), ['web']);
  assert.equal(after.fields.fontSize.surfaces.web.value, 90);
  assert.equal(after.fields.fontSize.value, 100);
  assert.equal(after.fields.chatWidth.surfaces.desktop.note, 'keep');
  assert.equal(after.fields.chatWidth.surfaces.desktop.value, 'full');
  assert.deepEqual(effectiveUnit(await readPreferences(f.dir), 'fontSize@web'), { fontSize: 90 });
});

test('a patch that makes the merged unit invalid is rejected; other units proceed', async (t) => {
  const f = setup(t, JSON.stringify({ version: 1, fields: { ...initial.fields, sessionCostCriticalThreshold: { updatedAt: 1, value: 10 } } }));
  const result = await writeRows(f.dir, [
    { unit: 'sessionCost', expectHash: h({ sessionCostCriticalThreshold: 10 }), value: { sessionCostWarnThreshold: 15 } },
    { unit: 'fontSize', expectHash: h({ fontSize: 100 }), value: { fontSize: 120 } },
  ]);
  assert.deepEqual(result.written, ['fontSize']);
  assert.deepEqual(result.stale, []);
  assert.equal(result.rejected.length, 1);
  assert.equal(result.rejected[0]?.unit, 'sessionCost');
  assert.match(result.rejected[0]?.reason ?? '', /sessionCostWarnThreshold/);
  const after = f.read();
  assert.equal(after.fields.sessionCostWarnThreshold, undefined);
  assert.equal(after.fields.fontSize.value, 120);
});

test('a stale guard that cannot be removed backs off and gives up at the deadline', async (t) => {
  const f = setup(t);
  f.holdLock(deadPid());
  const guard = `${f.lock}.guard`;
  fs.writeFileSync(guard, '');
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(guard, old, old);
  const realUnlink = fsp.unlink;
  const unlink = mock.method(fsp, 'unlink', async (target: fs.PathLike) => {
    if (String(target) === guard) throw Object.assign(new Error('guard blocked'), { code: 'EPERM' });
    return realUnlink(target);
  });
  t.after(() => mock.restoreAll());
  await assert.rejects(writeRows(f.dir, [{ unit: 'fontSize', expectHash: h({ fontSize: 100 }), value: { fontSize: 120 } }], 300), LockError);
  const guardAttempts = unlink.mock.calls.filter((call) => String(call.arguments[0]) === guard).length;
  assert.ok(guardAttempts <= 20, `${guardAttempts} guard unlink attempts in 300 ms`);
});

test('a write adds companions and clears variants the source does not have', async (t) => {
  const f = setup(t, JSON.stringify({ version: 1, fields: { ...initial.fields, defaultModel: { updatedAt: 1, value: 'a/c' }, defaultVariant: { updatedAt: 1, value: 'high' } } }));
  const result = await writeRows(f.dir, [
    { unit: 'enterToSend', expectHash: h(null), value: { enterToSend: false } },
    { unit: 'defaultModel', expectHash: h({ defaultModel: 'a/c', defaultVariant: 'high' }), value: { defaultModel: 'a/b' } },
    { unit: 'theme@web', expectHash: h({ lightThemeId: 'aura-light', darkThemeId: 'aura-dark', useSystemTheme: false, themeId: 'aura-dark' }), value: { lightThemeId: 'day', darkThemeId: 'night', useSystemTheme: false, themeId: 'night' } },
  ]);
  assert.deepEqual(result, { written: ['enterToSend', 'defaultModel', 'theme@web'], stale: [], rejected: [] });
  const after = f.read();
  assert.equal(after.fields.enterToSend.value, false);
  assert.equal(after.fields.enterToSendConfigured.value, true);
  assert.equal(after.fields.defaultModel.value, 'a/b');
  assert.equal(after.fields.defaultVariant, undefined);
  assert.equal(after.fields.lightThemeId.surfaces.web.value, 'day');
  assert.equal(after.fields.lightThemeId.value, 'aura-light');
  f.noLeftovers();
});

test('an expected value that is now absent from the file is stale, not an injected default', async (t) => {
  const f = setup(t, JSON.stringify({ version: 1, fields: { defaultModel: { updatedAt: 1, value: 'a/c' } } }));
  const result = await writeRows(f.dir, [{ unit: 'defaultModel', expectHash: h({ defaultModel: 'a/c', defaultVariant: 'high' }), value: { defaultModel: 'a/b' } }]);
  assert.deepEqual(result, { written: [], stale: ['defaultModel'], rejected: [] });
  assert.equal(f.read().fields.defaultModel.value, 'a/c');
});

test('an outside edit made while the writer works aborts the write as stale and keeps the edit', async (t) => {
  const f = setup(t);
  const realWrite = fsp.writeFile;
  const writeFile = mock.method(fsp, 'writeFile', async (...args: Parameters<typeof fsp.writeFile>) => {
    await realWrite(...args);
    if (String(args[0]).includes('.tmp-')) fs.writeFileSync(f.file, JSON.stringify({ ...initial, fields: { ...initial.fields, locale: { updatedAt: 9, value: 'fr' } } }));
  });
  t.after(() => mock.restoreAll());
  const result = await writeRows(f.dir, [{ unit: 'fontSize', expectHash: h({ fontSize: 100 }), value: { fontSize: 120 } }]);
  assert.ok(writeFile.mock.callCount() >= 1);
  assert.deepEqual(result, { written: [], stale: ['fontSize'], rejected: [] });
  assert.equal(f.read().fields.locale.value, 'fr');
  assert.equal(f.read().fields.fontSize.value, 100);
  f.noLeftovers();
});

test('a rename retried after a busy target re-checks the file first and stops when it changed meanwhile', { skip: process.platform === 'win32' ? false : 'rename retries run only on Windows' }, async (t) => {
  const f = setup(t);
  const realRename = fsp.rename;
  let calls = 0;
  const rename = mock.method(fsp, 'rename', async (...args: Parameters<typeof fsp.rename>) => {
    calls += 1;
    if (calls === 1) {
      fs.writeFileSync(f.file, JSON.stringify({ ...initial, fields: { ...initial.fields, locale: { updatedAt: 9, value: 'fr' } } }));
      throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    }
    return realRename(...args);
  });
  t.after(() => mock.restoreAll());
  const result = await writeRows(f.dir, [{ unit: 'fontSize', expectHash: h({ fontSize: 100 }), value: { fontSize: 120 } }]);
  assert.equal(rename.mock.callCount(), 1);
  assert.deepEqual(result, { written: [], stale: ['fontSize'], rejected: [] });
  assert.equal(f.read().fields.locale.value, 'fr');
  assert.equal(f.read().fields.fontSize.value, 100);
  f.noLeftovers();
});
