export type Signal = 'seen' | 'notSeen' | 'unknown' | 'reload';
export interface Watch { changed(ms: number): Promise<Signal>; close(): void }

export const EVENTS_PATH = '/api/openchamber/events';
export const READY_MS = 5_000;
export const CHANGED_MS = 8_000;
const READY = 'openchamber:event-stream-ready';
const CHANGED = 'openchamber:settings-changed';
const MAX_LINE = 1024 * 1024;

const typeOf = (line: string): string | undefined => {
  if (!line.startsWith('data:')) return undefined;
  try {
    const parsed: unknown = JSON.parse(line.slice(5).trim());
    return parsed !== null && typeof parsed === 'object' && typeof (parsed as { type?: unknown }).type === 'string' ? (parsed as { type: string }).type : undefined;
  } catch {
    return undefined;
  }
};

const closedWatch: Watch = { changed: async () => 'unknown', close: () => {} };

export const watchSettings = async (doFetch: typeof fetch, target: { url: string; bearer: string }, options: { readyMs?: number; signal?: AbortSignal } = {}): Promise<Watch> => {
  const abort = new AbortController();
  const stop = (): void => abort.abort();
  options.signal?.addEventListener('abort', stop, { once: true });
  const close = (): void => {
    options.signal?.removeEventListener('abort', stop);
    stop();
  };
  let readyResolve: (ok: boolean) => void = () => {};
  const ready = new Promise<boolean>((resolve) => {
    readyResolve = resolve;
  });
  let isReady = false;
  let seen = false;
  let ended = false;
  const waiters = new Set<() => void>();
  const wake = (): void => {
    for (const waiter of waiters) waiter();
  };
  const readyTimer = setTimeout(() => readyResolve(false), options.readyMs ?? READY_MS);
  try {
    const response = await doFetch(`${target.url.replace(/\/+$/, '')}${EVENTS_PATH}`, {
      headers: { Accept: 'text/event-stream', Authorization: `Bearer ${target.bearer}` },
      redirect: 'manual',
      signal: abort.signal,
    });
    if (!response.ok || !response.body) {
      clearTimeout(readyTimer);
      await response.body?.cancel().catch(() => {});
      close();
      return closedWatch;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    void (async () => {
      let buffer = '';
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let newline = buffer.indexOf('\n');
          while (newline >= 0) {
            const type = typeOf(buffer.slice(0, newline).replace(/\r$/, ''));
            buffer = buffer.slice(newline + 1);
            if (type === READY) {
              isReady = true;
              readyResolve(true);
            } else if (type === CHANGED && isReady) {
              seen = true;
              wake();
            }
            newline = buffer.indexOf('\n');
          }
          if (buffer.length > MAX_LINE) buffer = '';
        }
      } catch {
        ended = true;
      } finally {
        ended = true;
        readyResolve(false);
        wake();
      }
    })();
  } catch {
    clearTimeout(readyTimer);
    close();
    return closedWatch;
  }
  const opened = await ready;
  clearTimeout(readyTimer);
  if (!opened) {
    close();
    return closedWatch;
  }
  return {
    close,
    changed: (ms) => new Promise<Signal>((resolve) => {
      if (seen) {
        resolve('seen');
        return;
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const check = (): void => {
        if (!seen && !ended) return;
        if (timer) clearTimeout(timer);
        waiters.delete(check);
        resolve(seen ? 'seen' : 'notSeen');
      };
      timer = setTimeout(() => {
        waiters.delete(check);
        resolve(seen ? 'seen' : 'notSeen');
      }, ms);
      waiters.add(check);
      check();
    }),
  };
};
