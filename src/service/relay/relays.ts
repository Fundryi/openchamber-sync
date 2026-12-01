import { createHash } from 'node:crypto';
import type { RelayInfo } from './crypto.ts';
import { openTunnel, relayError } from './tunnel.ts';
import type { Tunnel } from './tunnel.ts';

export const RELAY_CONNECTING = 'RELAY_CONNECTING';
export const RELAY_UNAVAILABLE = 'RELAY_UNAVAILABLE';
export const RELAY_REFUSED = 'RELAY_REFUSED';
export const RELAY_READY_MS = 6_000;
export const RELAY_CONNECT_MS = 10_000;
const IDLE_MS = 2 * 60_000;
const SWEEP_MS = 30_000;
const REFUSED_MS = 60_000;
const SUFFIX = '.relay.invalid';
const TERMINAL = new Set([4002, 4010, 4029]);

export interface Relays {
  fetch: typeof fetch;
  urlFor(info: RelayInfo): string;
  warm(info: RelayInfo): void;
  isRelayUrl(url: string): boolean;
  onReady(listener: (url: string) => void): void;
  close(): void;
}

export interface RelaysOptions {
  appVersion: string;
  fetch?: typeof fetch;
  open?: (info: RelayInfo) => Tunnel;
  readyMs?: number;
  connectMs?: number;
  idleMs?: number;
  now?: () => number;
  log?: (message: string) => void;
}

interface Live { tunnel: Tunnel; usedAt: number; waited: boolean }

const hostOf = (info: RelayInfo): string => `r${createHash('sha256').update(`${info.relayUrl}\n${info.serverId}\n${info.hostEncPubJwk.x}\n${info.hostEncPubJwk.y}`).digest('hex').slice(0, 32)}${SUFFIX}`;

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export const createRelays = (options: RelaysOptions): Relays => {
  const direct = options.fetch ?? fetch;
  const connectMs = options.connectMs ?? RELAY_CONNECT_MS;
  const open = options.open ?? ((info: RelayInfo) => openTunnel(info, { appVersion: options.appVersion, helloMs: connectMs }));
  const readyMs = options.readyMs ?? RELAY_READY_MS;
  const idleMs = options.idleMs ?? IDLE_MS;
  const now = options.now ?? Date.now;
  const log = options.log ?? (() => {});
  const infos = new Map<string, RelayInfo>();
  const live = new Map<string, Live>();
  const refusedUntil = new Map<string, number>();
  const listeners = new Set<(url: string) => void>();
  const failed = new Map<string, number>();
  let sweeper: ReturnType<typeof setInterval> | undefined;

  const sweep = (): void => {
    for (const [host, entry] of live) {
      if (entry.tunnel.state === 'closed') forgetClosed(host, entry);
      else if (entry.tunnel.active === 0 && now() - entry.usedAt > idleMs) {
        entry.tunnel.close();
        live.delete(host);
      }
    }
    if (live.size === 0 && sweeper !== undefined) {
      clearInterval(sweeper);
      sweeper = undefined;
    }
  };

  const forgetClosed = (host: string, entry: Live): void => {
    if (entry.tunnel.closeCode !== undefined && TERMINAL.has(entry.tunnel.closeCode)) refusedUntil.set(host, now() + REFUSED_MS);
    live.delete(host);
  };

  const tunnelFor = (host: string, info: RelayInfo): Live => {
    const known = live.get(host);
    if (known && known.tunnel.state !== 'closed') return known;
    if (known) forgetClosed(host, known);
    if ((refusedUntil.get(host) ?? 0) > now()) throw relayError(RELAY_REFUSED, 'The relay refused the connection for now.');
    const entry: Live = { tunnel: open(info), usedAt: now(), waited: false };
    live.set(host, entry);
    const announce = (): void => {
      if (!entry.waited) return;
      entry.waited = false;
      for (const listener of listeners) {
        try {
          listener(`https://${host}`);
        } catch (error) {
          log(`after the relay connect: ${messageOf(error)}`);
        }
      }
    };
    entry.tunnel.ready.then(() => {
      failed.delete(host);
      announce();
    }, (error: unknown) => {
      const before = failed.has(host);
      failed.set(host, now());
      log(`relay connection: ${messageOf(error)}`);
      if (!before) announce();
      else entry.waited = false;
    });
    if (sweeper === undefined) {
      sweeper = setInterval(sweep, SWEEP_MS);
      sweeper.unref?.();
    }
    return entry;
  };

  const settled = (tunnel: Tunnel, signal: AbortSignal | undefined): Promise<boolean> => new Promise((resolve, reject) => {
    const timer = setTimeout(() => done(() => resolve(false)), readyMs);
    timer.unref?.();
    const onAbort = (): void => done(() => resolve(false));
    const done = (then: () => void): void => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      then();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    tunnel.ready.then(() => done(() => resolve(true)), (error: unknown) => done(() => reject(error)));
  });

  const viaRelay = async (url: URL, init: RequestInit): Promise<Response> => {
    const info = infos.get(url.hostname);
    if (!info) throw relayError('RELAY_UNKNOWN', 'Unknown relay address.');
    const entry = tunnelFor(url.hostname, info);
    entry.usedAt = now();
    init.signal?.throwIfAborted();
    if (entry.tunnel.state === 'connecting' && failed.has(url.hostname)) {
      entry.waited = true;
      throw relayError(RELAY_UNAVAILABLE, 'The relay could not connect to that machine on the last try.');
    }
    if (entry.tunnel.state === 'connecting') {
      let opened: boolean;
      try {
        opened = await settled(entry.tunnel, init.signal ?? undefined);
      } catch (error) {
        throw relayError(RELAY_UNAVAILABLE, `The relay could not connect: ${messageOf(error)}`);
      }
      if (!opened) {
        entry.waited = true;
        throw relayError(RELAY_CONNECTING, 'The relay connection is still opening.');
      }
    }
    try {
      return await entry.tunnel.fetch(`${url.pathname}${url.search}`, init);
    } finally {
      entry.usedAt = now();
    }
  };

  const isRelayUrl = (value: string): boolean => {
    try {
      return new URL(value).hostname.endsWith(SUFFIX);
    } catch {
      return false;
    }
  };

  const routed: typeof fetch = async (input, init) => {
    const raw = input instanceof Request ? input.url : String(input);
    if (!isRelayUrl(raw)) return direct(input, init);
    if (input instanceof Request) throw relayError('RELAY_UNKNOWN', 'Relay requests take a URL and options.');
    return viaRelay(new URL(raw), init ?? {});
  };

  return {
    fetch: routed,
    urlFor(info) {
      const host = hostOf(info);
      infos.set(host, info);
      return `https://${host}`;
    },
    warm(info) {
      const host = hostOf(info);
      infos.set(host, info);
      try {
        tunnelFor(host, info).usedAt = now();
      } catch (error) {
        log(`relay connection: ${messageOf(error)}`);
      }
    },
    isRelayUrl,
    onReady(listener) {
      listeners.add(listener);
    },
    close() {
      for (const entry of live.values()) entry.tunnel.close();
      live.clear();
      if (sweeper !== undefined) clearInterval(sweeper);
      sweeper = undefined;
    },
  };
};
