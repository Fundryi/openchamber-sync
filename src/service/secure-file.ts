import { execFile } from 'node:child_process';
import { constants, promises as fs } from 'node:fs';
import type { Stats } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { relayInfoOf } from './relay/crypto.ts';
import type { RelayInfo } from './relay/crypto.ts';

export type SecretName = `machine-${string}` | `claim-${string}`;
export interface Secret { url: string; bearer: string; deviceId?: string; relay?: RelayInfo }
export interface Secrets {
  get(name: SecretName): Promise<Secret | undefined>;
  set(name: SecretName, value: Secret): Promise<void>;
  delete(name: SecretName): Promise<void>;
}
export interface SecretsIo {
  platform: NodeJS.Platform;
  readMounts: () => Promise<string>;
  realpath: (target: string) => Promise<string>;
  run: (system32Exe: string, args: string[], env?: Record<string, string>) => Promise<string>;
  open: (file: string, flags: string | number, mode?: number) => Promise<FileHandle>;
}

export const NOT_OWNER_ONLY = 'secret storage is not owner-only; refusing to use it';
const ON_WINDOWS_DRIVE = 'secrets folder is on a WSL Windows drive, where file modes are not kept; refusing to store secrets';
const FIXED_REFUSALS = new Set([NOT_OWNER_ONLY, ON_WINDOWS_DRIVE]);

const SDDL_SCRIPT = "$ErrorActionPreference = 'Stop'; [System.Security.AccessControl.DirectorySecurity]::new($env:OPENCHAMBER_SYNC_FOLDER, 'Owner, Access').GetSecurityDescriptorSddlForm('Owner, Access'); [System.Security.AccessControl.FileSecurity]::new($env:OPENCHAMBER_SYNC_FILE, 'Owner, Access').GetSecurityDescriptorSddlForm('Owner, Access')";

const execFileAsync = promisify(execFile);

const runSystemTool: SecretsIo['run'] = async (system32Exe, args, env) => {
  const exe = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', system32Exe);
  const { stdout } = await execFileAsync(exe, args, { windowsHide: true, timeout: 15000, env: env ? { ...process.env, ...env } : undefined });
  return stdout;
};

const codeOf = (error: unknown): string | undefined => (error as { code?: string }).code;

const failClosed = async <T>(work: () => Promise<T>): Promise<T> => {
  try {
    return await work();
  } catch (error) {
    if (error instanceof Error && FIXED_REFUSALS.has(error.message)) throw error;
    throw new Error(NOT_OWNER_ONLY, { cause: error });
  }
};

const SECRET_NAME = /^(?:machine|claim)-[0-9a-f]{16}$/;

export const secretNameOf = (machineId: string): SecretName => `machine-${machineId}`;

export const claimNameOf = (machineId: string): SecretName => `claim-${machineId}`;

const checkName = (name: string): SecretName => {
  if (!SECRET_NAME.test(name)) throw new Error('unknown secret name');
  return name as SecretName;
};

const toSecret = (raw: unknown): Secret => {
  const value = raw as Partial<Secret> | null;
  if (typeof value !== 'object' || value === null || typeof value.url !== 'string' || typeof value.bearer !== 'string' || (value.deviceId !== undefined && typeof value.deviceId !== 'string')) {
    throw new Error('secret has the wrong shape');
  }
  const relay = relayInfoOf(value.relay);
  return { url: value.url, bearer: value.bearer, ...(value.deviceId === undefined ? {} : { deviceId: value.deviceId }), ...(relay ? { relay } : {}) };
};

const unescapeMount = (field: string): string => field.replace(/\\([0-7]{3})/g, (_, octal: string) => String.fromCharCode(parseInt(octal, 8)));

const covers = (mountPoint: string, target: string): boolean => mountPoint === '/' || target === mountPoint || target.startsWith(`${mountPoint}/`);

const onWindowsDrive = (target: string, mounts: string): boolean => {
  let best: { point: string; windows: boolean } | undefined;
  for (const line of mounts.split('\n')) {
    const [, rawPoint, type, options = ''] = line.trim().split(/\s+/);
    if (!rawPoint || !type) continue;
    const point = unescapeMount(rawPoint);
    if (!covers(point, target) || (best && best.point.length > point.length)) continue;
    const drvfs = options.split(/[,;]/).includes('aname=drvfs');
    best = { point, windows: type === 'v9fs' || type === 'drvfs' || (type === '9p' && drvfs) };
  }
  return best?.windows ?? false;
};

const existingRealpath = async (target: string, realpath: SecretsIo['realpath']): Promise<string> => {
  try {
    return await realpath(target);
  } catch (error) {
    const parent = path.dirname(target);
    if (codeOf(error) !== 'ENOENT' || parent === target) throw error;
    return path.posix.join(await existingRealpath(parent, realpath), path.basename(target));
  }
};

const csvFields = (row: string): string[] | undefined => {
  const field = /"((?:[^"]|"")*)"(,|$)/y;
  const fields: string[] = [];
  while (field.lastIndex < row.length) {
    const match = field.exec(row);
    if (!match) return undefined;
    fields.push(match[1].replace(/""/g, '"'));
    if (match[2] === '') break;
  }
  return field.lastIndex === row.length ? fields : undefined;
};

export const sidFromWhoamiCsv = (output: string): string | undefined => {
  const fields = csvFields(output.trim());
  return fields?.length === 2 && /^S-1-\d+(?:-\d+)+$/i.test(fields[1]) ? fields[1].toUpperCase() : undefined;
};

export const isOwnerOnly = (sddl: string, sid: string, kind: 'folder' | 'file'): boolean => {
  const match = /^O:(S-1-[\d-]+|[A-Z]{2})D:([A-Z]*)((?:\([^()]*\))+)$/i.exec(sddl.trim());
  const owner = sid.toUpperCase();
  if (!match || match[1].toUpperCase() !== owner) return false;
  const aces = match[3].slice(1, -1).split(')(').map((ace) => ace.split(';'));
  if (aces.length !== 1 || aces[0].length !== 6) return false;
  const [type, flags, rights, , , aceSid] = aces[0];
  if (type !== 'A' || rights !== 'FA' || aceSid.toUpperCase() !== owner) return false;
  return kind === 'folder' ? match[2].includes('P') && flags === 'OICI' : flags === '' || flags === 'ID';
};

const posixOwnerOnly = (stat: Stats, mode: number): boolean => (stat.mode & 0o777) === mode && (!process.getuid || stat.uid === process.getuid());

export const openSecrets = async (dir: string, overrides: Partial<SecretsIo> = {}): Promise<Secrets> => {
  const io: SecretsIo = {
    platform: process.platform,
    readMounts: () => fs.readFile('/proc/mounts', 'utf8'),
    realpath: (target) => fs.realpath(target),
    run: runSystemTool,
    open: (file, flags, mode) => fs.open(file, flags, mode),
    ...overrides,
  };
  const windows = io.platform === 'win32';
  const folder = path.join(dir, 'secrets');
  const fileOf = (name: string): string => path.join(folder, `${checkName(name)}.json`);
  let sid: Promise<string> | undefined;
  let prepared: Promise<void> | undefined;

  const userSid = (): Promise<string> => {
    sid ??= io.run('whoami.exe', ['/user', '/fo', 'csv', '/nh']).then((output) => {
      const found = sidFromWhoamiCsv(output);
      if (!found) throw new Error('could not read the current user SID');
      return found;
    }).catch((error: unknown) => {
      sid = undefined;
      throw error;
    });
    return sid;
  };

  const prepare = async (): Promise<void> => {
    if (io.platform === 'linux' && onWindowsDrive(await existingRealpath(folder, io.realpath), await io.readMounts())) {
      throw new Error(ON_WINDOWS_DRIVE);
    }
    if (windows) {
      await fs.mkdir(folder, { recursive: true });
      await io.run('icacls.exe', [folder, '/inheritance:r', '/grant:r', `*${await userSid()}:(OI)(CI)F`]);
      await io.run('icacls.exe', [folder, '/setowner', `*${await userSid()}`]);
    } else {
      await fs.mkdir(folder, { recursive: true, mode: 0o700 });
      await fs.chmod(folder, 0o700);
    }
  };

  const prepareOnce = (): Promise<void> => {
    prepared ??= prepare().catch((error: unknown) => {
      prepared = undefined;
      throw error;
    });
    return prepared;
  };

  const verify = async (file: string, handle: FileHandle): Promise<void> => {
    const folderStat = await fs.lstat(folder);
    const fileStat = await handle.stat();
    if (!folderStat.isDirectory() || !fileStat.isFile()) throw new Error(NOT_OWNER_ONLY);
    if (windows) {
      if ((await fs.lstat(file)).isSymbolicLink()) throw new Error(NOT_OWNER_ONLY);
      const owner = await userSid();
      const lines = (await io.run('WindowsPowerShell\\v1.0\\powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', SDDL_SCRIPT], { OPENCHAMBER_SYNC_FOLDER: folder, OPENCHAMBER_SYNC_FILE: file })).split(/\r?\n/).filter(Boolean);
      if (lines.length !== 2 || !isOwnerOnly(lines[0], owner, 'folder') || !isOwnerOnly(lines[1], owner, 'file')) throw new Error(NOT_OWNER_ONLY);
    } else if (!posixOwnerOnly(folderStat, 0o700) || !posixOwnerOnly(fileStat, 0o600)) {
      throw new Error(NOT_OWNER_ONLY);
    }
  };

  return {
    async get(name) {
      const file = fileOf(name);
      let handle: FileHandle;
      try {
        handle = await io.open(file, windows ? 'r' : constants.O_RDONLY | constants.O_NOFOLLOW);
      } catch (error) {
        if (codeOf(error) === 'ENOENT') return undefined;
        throw new Error(NOT_OWNER_ONLY, { cause: error });
      }
      try {
        await failClosed(() => verify(file, handle));
        let raw: string;
        try {
          raw = await handle.readFile('utf8');
        } catch (error) {
          throw new Error('secret is unreadable', { cause: error });
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch {
          throw new Error('secret is unreadable');
        }
        return toSecret(parsed);
      } finally {
        await handle.close().catch(() => {});
      }
    },
    async set(name, value) {
      const file = fileOf(name);
      const body = JSON.stringify(toSecret(value));
      const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      let handle: FileHandle | undefined;
      try {
        handle = await failClosed(async () => {
          await prepareOnce();
          const created = await io.open(tmp, 'wx', 0o600);
          try {
            if (windows) await io.run('icacls.exe', [tmp, '/setowner', `*${await userSid()}`]);
            else await created.chmod(0o600);
            await verify(tmp, created);
          } catch (error) {
            await created.close().catch(() => {});
            throw error;
          }
          return created;
        });
        await handle.writeFile(body, 'utf8');
        await handle.sync();
        await handle.close();
        handle = undefined;
        await fs.rename(tmp, file);
      } catch (error) {
        await handle?.close().catch(() => {});
        await fs.rm(tmp, { force: true }).catch(() => {});
        throw error;
      }
    },
    async delete(name) {
      await fs.rm(fileOf(name), { force: true });
    },
  };
};
