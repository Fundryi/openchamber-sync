import { promises as fs } from 'node:fs';
import path from 'node:path';
import { machineText } from './names.ts';

export interface AppConnection { key: string; name: string; url: string; token: string; serverId?: string; relayOnly?: true; relay?: true }

export const LOCAL_KEY = 'local';
export const LOCAL_NAME = 'This PC';
export const SETTINGS_FILE = 'settings.json';
const MAX_SETTINGS_BYTES = 8 * 1024 * 1024;
const MAX_HOSTS = 100;
const KEY = /^[A-Za-z0-9._:-]{1,128}$/;
const LOOPBACK = /^(localhost|.*\.localhost|127(?:\.\d{1,3}){3}|\[::1\]|::1|0\.0\.0\.0)$/i;

const isLoopback = (url: string): boolean => LOOPBACK.test(new URL(url).hostname);

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const directUrl = (value: unknown): string | undefined => {
  const raw = text(value);
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
    url.hash = '';
    return url.toString().replace(/\/+$/, '');
  } catch {
    return undefined;
  }
};

const nameFor = (label: unknown, url: string | undefined): string => machineText(text(label).slice(0, 60), false) ?? (url ? machineText(new URL(url).hostname.slice(0, 60), false) : undefined) ?? 'Machine';

export const parseAppConnections = (root: unknown): AppConnection[] => {
  if (!isRecord(root)) return [];
  const connections: AppConnection[] = [];
  const port = root.desktopLocalPort;
  const localToken = text(root.desktopLocalClientToken);
  if (typeof port === 'number' && Number.isInteger(port) && port > 0 && port < 65536 && localToken) {
    connections.push({ key: LOCAL_KEY, name: LOCAL_NAME, url: `http://127.0.0.1:${port}`, token: localToken });
  }
  const hosts = Array.isArray(root.desktopHosts) ? root.desktopHosts.slice(0, MAX_HOSTS) : [];
  for (const host of hosts) {
    if (!isRecord(host)) continue;
    const key = text(host.id);
    const token = text(host.clientToken);
    const url = [directUrl(host.apiUrl), directUrl(host.url)].find((candidate) => candidate !== undefined && !isLoopback(candidate));
    const serverId = isRecord(host.relay) ? text(host.relay.serverId) : '';
    if (!KEY.test(key) || key === LOCAL_KEY || !token || (!url && !serverId) || connections.some((known) => known.key === key)) continue;
    if (!url) {
      connections.push({ key, name: nameFor(host.label, undefined), url: '', token, serverId, relayOnly: true, relay: true });
      continue;
    }
    connections.push({ key, name: nameFor(host.label, url), url, token, ...(serverId ? { serverId, relay: true as const } : {}) });
  }
  return connections;
};

export const readAppConnections = async (instanceDir: string): Promise<AppConnection[]> => {
  try {
    const file = path.join(instanceDir, SETTINGS_FILE);
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > MAX_SETTINGS_BYTES) return [];
    return parseAppConnections(JSON.parse(await fs.readFile(file, 'utf8')));
  } catch {
    return [];
  }
};
