import { promises as fs } from 'node:fs';
import path from 'node:path';
import { SETTINGS_FILE } from './app-connections.ts';

type Mode = 'bearer' | 'open' | 'cookie';

const MAX_SETTINGS_BYTES = 8 * 1024 * 1024;
const LOGIN_MS = 5_000;

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

export const OWN_REFUSED = 'Settings Sync could not sign in to OpenChamber on this machine.';

export const createOwnAuth = (options: { instanceDir: string; fetch?: typeof fetch }) => {
  const doFetch = options.fetch ?? fetch;
  const modes = new Map<string, Mode>();
  const cookies = new Map<string, string>();

  const readOwn = async (): Promise<{ origin?: string; password?: string }> => {
    try {
      const file = path.join(options.instanceDir, SETTINGS_FILE);
      const stat = await fs.stat(file);
      if (!stat.isFile() || stat.size > MAX_SETTINGS_BYTES) return {};
      const root: unknown = JSON.parse(await fs.readFile(file, 'utf8'));
      if (!isRecord(root)) return {};
      const port = root.desktopLocalPort;
      const password = typeof root.desktopUiPassword === 'string' ? root.desktopUiPassword.trim() : '';
      return {
        ...(typeof port === 'number' && Number.isInteger(port) && port > 0 && port < 65536 ? { origin: `http://127.0.0.1:${port}` } : {}),
        ...(password ? { password } : {}),
      };
    } catch {
      return {};
    }
  };

  const login = async (origin: string, signal: AbortSignal | null | undefined): Promise<string | undefined> => {
    const { password } = await readOwn();
    if (!password) return undefined;
    try {
      const timeout = AbortSignal.timeout(LOGIN_MS);
      const response = await doFetch(`${origin}/auth/session`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify({ password }),
        redirect: 'manual',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      await response.body?.cancel().catch(() => {});
      if (!response.ok) return undefined;
      const cookie = response.headers.getSetCookie().map((value) => value.split(';', 1)[0]!).filter((value) => /^oc_ui_session(?:_[^=]+)?=/.test(value)).join('; ');
      return cookie || undefined;
    } catch {
      return undefined;
    }
  };

  const ownFetch: typeof fetch = async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const headers = new Headers(init.headers);
    const auth = headers.get('authorization') ?? '';
    const bearer = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
    const { origin } = await readOwn();
    if (input instanceof Request || origin !== url.origin) return doFetch(input, init);
    const send = async (mode: Mode): Promise<Response | undefined> => {
      const next = new Headers(headers);
      next.delete('authorization');
      if (mode === 'bearer') {
        if (!bearer) return undefined;
        next.set('authorization', `Bearer ${bearer}`);
      }
      if (mode === 'cookie') {
        const cached = cookies.get(url.origin);
        if (cached) {
          next.set('cookie', cached);
          const response = await doFetch(url, { ...init, headers: next });
          if (response.status !== 401) return response;
          await response.body?.cancel().catch(() => {});
          cookies.delete(url.origin);
        }
        const cookie = await login(url.origin, init.signal);
        if (!cookie) return undefined;
        cookies.set(url.origin, cookie);
        next.set('cookie', cookie);
      }
      return doFetch(url, { ...init, headers: next });
    };
    const known = modes.get(url.origin);
    const order: Mode[] = [...new Set<Mode>([...(known ? [known] : []), 'bearer', 'open', 'cookie'])];
    let last: Response | undefined;
    for (const mode of order) {
      const response = await send(mode);
      if (!response) continue;
      if (response.status !== 401) {
        modes.set(url.origin, mode);
        return response;
      }
      if (last) await last.body?.cancel().catch(() => {});
      last = response;
    }
    modes.delete(url.origin);
    return last ?? doFetch(url, { ...init, headers });
  };

  return { fetch: ownFetch };
};

export type OwnAuth = ReturnType<typeof createOwnAuth>;
