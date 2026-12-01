import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { inspect, promisify } from 'node:util';
import { isOwnerOnly, NOT_OWNER_ONLY, openSecrets, secretNameOf, sidFromWhoamiCsv } from '../src/service/secure-file.ts';
import type { SecretName } from '../src/service/secure-file.ts';

const run = promisify(execFile);
const A: SecretName = 'machine-00000000000000a1';
const B: SecretName = 'machine-00000000000000b2';
const isWindows = process.platform === 'win32';

const tempDir = async (t: TestContext): Promise<string> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ocsync-Grüße-日本-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
};

const sddlOf = async (target: string): Promise<string> => {
  const saved = path.join(os.tmpdir(), `ocsync-test-acl-${process.pid}-${Math.random().toString(36).slice(2)}.txt`);
  await run('icacls', [target, '/save', saved], { windowsHide: true });
  try {
    return (await fs.readFile(saved, 'utf16le')).split(/\r?\n/).filter(Boolean).at(-1) ?? '';
  } finally {
    await fs.rm(saved, { force: true });
  }
};

const userSid = async (): Promise<string> => {
  const { stdout } = await run('whoami', ['/user', '/fo', 'csv', '/nh'], { windowsHide: true });
  return stdout.match(/S-1-\d+(?:-\d+)+/)?.[0] ?? '';
};

const grantUsersRead = (target: string, inherit: boolean): Promise<unknown> => run('icacls', [target, '/grant', `*S-1-5-32-545:${inherit ? '(OI)(CI)' : ''}R`], { windowsHide: true });

test('secrets on Windows have no inherited entry and no other principal', { skip: isWindows ? false : 'Windows ACL check runs only on Windows' }, async (t) => {
  const dir = await tempDir(t);
  const secrets = await openSecrets(dir);
  await secrets.set(B, { url: 'http://127.0.0.1:3000', bearer: 'self-bearer' });
  const sid = await userSid();
  assert.equal(await sddlOf(path.join(dir, 'secrets')), `D:PAI(A;OICI;FA;;;${sid})`);
  assert.equal(await sddlOf(path.join(dir, 'secrets', 'machine-00000000000000b2.json')), `D:AI(A;ID;FA;;;${sid})`);
  assert.deepEqual(await secrets.get(B), { url: 'http://127.0.0.1:3000', bearer: 'self-bearer' });
});

test('secrets on Windows refuse a file or folder that grants another principal', { skip: isWindows ? false : 'Windows ACL check runs only on Windows' }, async (t) => {
  const restored = await tempDir(t);
  const first = await openSecrets(restored);
  await first.set(A, { url: 'https://hub.example', bearer: 'restored-bearer' });
  await grantUsersRead(path.join(restored, 'secrets', 'machine-00000000000000a1.json'), false);
  await assert.rejects((await openSecrets(restored)).get(A), /^Error: secret storage is not owner-only; refusing to use it$/);

  const loosened = await tempDir(t);
  const secrets = await openSecrets(loosened);
  await secrets.set(A, { url: 'https://hub.example', bearer: 'b' });
  await grantUsersRead(path.join(loosened, 'secrets'), true);
  await assert.rejects(secrets.set(B, { url: 'http://127.0.0.1:3000', bearer: 'self-bearer' }), /not owner-only/);
  await assert.rejects(secrets.get(A), /not owner-only/);
  assert.deepEqual(await fs.readdir(path.join(loosened, 'secrets')), ['machine-00000000000000a1.json']);
});

test('Windows protection checks read the owner from SDDL and the SID from the second whoami field', () => {
  const sid = 'S-1-5-21-4444-5555-6666-1001';
  assert.equal(isOwnerOnly(`O:${sid}D:PAI(A;OICI;FA;;;${sid})`, sid, 'folder'), true);
  assert.equal(isOwnerOnly(`O:${sid}D:AI(A;ID;FA;;;${sid})`, sid, 'file'), true);
  assert.equal(isOwnerOnly(`O:BAD:PAI(A;OICI;FA;;;${sid})`, sid, 'folder'), false);
  assert.equal(isOwnerOnly(`O:S-1-5-21-4444-5555-6666-1002D:AI(A;ID;FA;;;${sid})`, sid, 'file'), false);
  assert.equal(sidFromWhoamiCsv('"pc\\S-1-5-21-1111-2222-3333-1001","S-1-5-21-4444-5555-6666-1001"\r\n'), sid);
  assert.equal(sidFromWhoamiCsv('"pc\\S-1-5-21-1111-2222-3333-1001"\r\n'), undefined);
});

test('a failed protection check surfaces only the fixed message', async (t) => {
  const dir = await tempDir(t);
  const inspectionError = new Error('Access is denied while reading bearer-value-41');
  const secrets = await openSecrets(dir, { platform: 'win32', run: async () => { throw inspectionError; } });
  const fixed = (error: Error): boolean => error.message === NOT_OWNER_ONLY && error.cause === inspectionError;
  await assert.rejects(secrets.set(A, { url: 'https://hub.example', bearer: 'bearer-value-41' }), fixed);
  await fs.writeFile(path.join(dir, 'secrets', 'machine-00000000000000a1.json'), JSON.stringify({ url: 'https://hub.example', bearer: 'bearer-value-41' }));
  await assert.rejects(secrets.get(A), fixed);
  assert.deepEqual(await fs.readdir(path.join(dir, 'secrets')), ['machine-00000000000000a1.json']);
});

test('a malformed secret file never leaks its contents into the error', async (t) => {
  const dir = await tempDir(t);
  const bearer = 'tok9-bearer';
  const secrets = await openSecrets(dir);
  await secrets.set(A, { url: 'https://hub.example', bearer: 'valid' });
  const file = path.join(dir, 'secrets', 'machine-00000000000000a1.json');
  for (const content of [`bearer=${bearer}`, JSON.stringify({ url: 'https://hub.example', bearer: 42, note: bearer })]) {
    await fs.writeFile(file, content);
    const error: unknown = await secrets.get(A).then(() => assert.fail('malformed secret was returned'), (caught: unknown) => caught);
    assert.ok(error instanceof Error);
    for (let link: unknown = error; link !== undefined; link = (link as Error).cause) {
      assert.ok(!String((link as Error).message ?? link).includes(bearer), 'bearer leaked into an error message');
    }
    assert.ok(!inspect(error, { depth: Infinity }).includes(bearer), 'bearer leaked into the error');
  }
});

test('a close failure during a failed check never replaces the fixed refusal', async (t) => {
  const dir = await tempDir(t);
  const inspectionError = new Error('inspection failed');
  const closeError = new Error('close failed');
  let closes = 0;
  const secrets = await openSecrets(dir, {
    platform: 'win32',
    run: async (exe) => {
      if (exe === 'whoami.exe') return '"pc\\someone","S-1-5-21-4444-5555-6666-1001"\r\n';
      if (exe === 'icacls.exe') return '';
      throw inspectionError;
    },
    open: async (file, flags, mode) => {
      const handle = await fs.open(file, flags, mode);
      const close = handle.close.bind(handle);
      handle.close = async () => {
        await close();
        closes += 1;
        throw closeError;
      };
      return handle;
    },
  });
  const fixed = (error: Error): boolean => error.message === NOT_OWNER_ONLY && error.cause === inspectionError;
  await assert.rejects(secrets.set(A, { url: 'https://hub.example', bearer: 'b' }), fixed);
  await fs.writeFile(path.join(dir, 'secrets', 'machine-00000000000000a1.json'), JSON.stringify({ url: 'https://hub.example', bearer: 'b' }));
  await assert.rejects(secrets.get(A), fixed);
  assert.equal(closes, 2);
  assert.deepEqual(await fs.readdir(path.join(dir, 'secrets')), ['machine-00000000000000a1.json']);
});

test('secrets on POSIX are mode 0600 inside a 0700 folder and refuse anything looser', { skip: isWindows ? 'POSIX mode check runs only on POSIX' : false }, async (t) => {
  const dir = await tempDir(t);
  const folder = path.join(dir, 'secrets');
  const file = path.join(folder, 'machine-00000000000000a1.json');
  const secrets = await openSecrets(dir);
  await secrets.set(A, { url: 'https://hub.example', bearer: 'b' });
  assert.equal((await fs.stat(folder)).mode & 0o777, 0o700);
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  await fs.chmod(file, 0o644);
  await assert.rejects(secrets.get(A), /^Error: secret storage is not owner-only; refusing to use it$/);
  await fs.chmod(file, 0o600);
  await fs.chmod(folder, 0o755);
  await assert.rejects(secrets.get(A), /not owner-only/);
  await assert.rejects(secrets.set(B, { url: 'http://127.0.0.1:3000', bearer: 'x' }), /not owner-only/);
  assert.deepEqual(await fs.readdir(folder), ['machine-00000000000000a1.json']);
});

test('secrets refuse a WSL Windows drive before any write', async (t) => {
  const mountTables = [
    'none / ext4 rw,relatime 0 0\nC:\\134 /mnt/c 9p rw,noatime,dirsync,aname=drvfs;path=C:\\;uid=1000;gid=1000 0 0\n',
    'rootfs / ext4 rw 0 0\nD: /mnt/c v9fs rw 0 0\n',
  ];
  for (const mounts of mountTables) {
    const dir = await tempDir(t);
    const secrets = await openSecrets(dir, { platform: 'linux', readMounts: async () => mounts, realpath: async () => '/mnt/c/Users/someone/data' });
    await assert.rejects(secrets.set(A, { url: 'https://hub.example', bearer: 'b' }), /Windows drive/);
    assert.deepEqual(await fs.readdir(dir), []);
  }
});

test('secret names are one per machine id, and any other name is refused before touching the disk', async (t) => {
  const dir = await tempDir(t);
  const secrets = await openSecrets(dir);
  assert.equal(secretNameOf('00000000000000a1'), A);
  for (const name of ['hub', 'self', 'machine-', 'machine-../../x', 'machine-00000000000000A1', 'machine-00000000000000a1.json', `${A}0`]) {
    await assert.rejects(secrets.set(name as SecretName, { url: 'http://192.0.2.1:3000', bearer: 'b' }), /^Error: unknown secret name$/);
    await assert.rejects(secrets.get(name as SecretName), /^Error: unknown secret name$/);
  }
  assert.deepEqual(await fs.readdir(dir), []);
  await secrets.set(A, { url: 'http://192.0.2.1:3000', bearer: 'a' });
  await secrets.set(B, { url: 'http://192.0.2.2:3000', bearer: 'b' });
  await secrets.delete(A);
  assert.equal(await secrets.get(A), undefined);
  assert.deepEqual(await secrets.get(B), { url: 'http://192.0.2.2:3000', bearer: 'b' });
});
