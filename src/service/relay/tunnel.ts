import { decodeFrame, encodeFrame, ackFrame, FrameType, jsonFrame, jsonOf, slices } from './codec.ts';
import { PROTOCOL_VERSION, readyOf, retireOf, startHandshake } from './crypto.ts';
import type { Channel, RelayInfo } from './crypto.ts';

export interface WireSocket {
  binaryType: string;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  send(data: string | Uint8Array): void;
  close(code?: number, reason?: string): void;
}

export interface TunnelOptions {
  appVersion: string;
  socket?: (url: string) => WireSocket;
  helloMs?: number;
  pingMs?: number;
  pongMs?: number;
}

export type TunnelState = 'connecting' | 'open' | 'closed';

export interface Tunnel {
  readonly ready: Promise<void>;
  readonly state: TunnelState;
  readonly active: number;
  readonly closeCode: number | undefined;
  fetch(path: string, init?: RequestInit): Promise<Response>;
  close(): void;
}

interface Stream { frame(type: number, payload: Uint8Array): void; fail(error: unknown): void }

const ACK_BYTES = 16 * 1024;
const ACK_MS = 10;
const HELLO_RETRY_MS = 1_000;
const NULL_BODY = new Set([204, 205, 304]);

export const relayError = (code: string, message: string): Error & { code: string } => Object.assign(new Error(message), { code });

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const defaultSocket = (url: string): WireSocket => new WebSocket(url) as unknown as WireSocket;

export const relaySocketUrl = (info: RelayInfo, appVersion: string): string => {
  const url = new URL(info.relayUrl);
  url.searchParams.set('v', String(PROTOCOL_VERSION));
  url.searchParams.set('role', 'client');
  url.searchParams.set('serverId', info.serverId);
  url.searchParams.set('appId', 'openchamber-sync');
  url.searchParams.set('appVersion', appVersion);
  return url.toString();
};

const bytesOf = (data: unknown): Uint8Array | undefined => {
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return undefined;
};

export const openTunnel = (info: RelayInfo, options: TunnelOptions): Tunnel => {
  const helloMs = options.helloMs ?? 20_000;
  const pingMs = options.pingMs ?? 25_000;
  const pongMs = options.pongMs ?? 15_000;
  let state: TunnelState = 'connecting';
  let closeCode: number | undefined;
  let channel: Channel | undefined;
  let flowControl = false;
  let nextStream = 1;
  let received = 0;
  let acked = 0;
  let lastHeard = Date.now();
  let sendChain: Promise<void> = Promise.resolve();
  let recvChain: Promise<void> = Promise.resolve();
  const streams = new Map<number, Stream>();
  const timers: { hello?: ReturnType<typeof setInterval>; deadline?: ReturnType<typeof setTimeout>; ping?: ReturnType<typeof setInterval>; pong?: ReturnType<typeof setTimeout>; ack?: ReturnType<typeof setTimeout> } = {};
  let markReady = (): void => {};
  let markFailed = (_error: Error): void => {};
  const ready = new Promise<void>((resolve, reject) => {
    markReady = resolve;
    markFailed = reject;
  });
  ready.catch(() => {});
  const handshake = startHandshake(info.hostEncPubJwk, true);
  handshake.catch(() => {});

  const clearTimers = (): void => {
    clearInterval(timers.hello);
    clearTimeout(timers.deadline);
    clearInterval(timers.ping);
    clearTimeout(timers.pong);
    clearTimeout(timers.ack);
  };

  let socket: WireSocket | undefined;

  const fail = (code: number | undefined, message: string): void => {
    if (state === 'closed') return;
    state = 'closed';
    closeCode = code;
    clearTimers();
    const error = relayError('RELAY_CLOSED', message);
    markFailed(error);
    for (const stream of streams.values()) stream.fail(error);
    streams.clear();
    try {
      socket?.close(1000);
    } catch {
      return;
    }
  };

  const send = (frame: Uint8Array): void => {
    sendChain = sendChain.then(async () => {
      if (state !== 'open' || !channel || !socket) return;
      const sealed = await channel.seal(frame);
      if (state === 'open') socket.send(sealed);
    }).catch((error: unknown) => fail(undefined, `relay send failed: ${messageOf(error)}`));
  };

  const acknowledge = (): void => {
    clearTimeout(timers.ack);
    timers.ack = undefined;
    if (received === acked || state !== 'open') return;
    acked = received;
    send(ackFrame(received));
  };

  const handle = (plain: Uint8Array): void => {
    const frame = decodeFrame(plain);
    if (frame.type === FrameType.DeliveryAck) {
      fail(1011, 'relay sent an unexpected acknowledgement');
      return;
    }
    if (flowControl && frame.stream !== 0) {
      received += plain.length;
      if (received - acked >= ACK_BYTES) acknowledge();
      else timers.ack ??= setTimeout(acknowledge, ACK_MS);
    }
    lastHeard = Date.now();
    clearTimeout(timers.pong);
    timers.pong = undefined;
    if (frame.type === FrameType.Ping) {
      send(encodeFrame(FrameType.Pong, frame.stream));
      return;
    }
    if (frame.type === FrameType.Pong) return;
    if (frame.more) {
      fail(1011, 'relay sent a fragmented frame');
      return;
    }
    streams.get(frame.stream)?.frame(frame.type, frame.payload);
  };

  const established = async (raw: string): Promise<void> => {
    const answer = readyOf(raw);
    if (state === 'open') {
      if (!answer) fail(1011, 'relay sent unexpected plain text');
      return;
    }
    if (!answer) return;
    channel = await (await handshake).finish();
    if (state !== 'connecting') return;
    flowControl = answer.flowControl;
    state = 'open';
    clearInterval(timers.hello);
    clearTimeout(timers.deadline);
    lastHeard = Date.now();
    timers.ping = setInterval(() => {
      if (Date.now() - lastHeard < pingMs) return;
      send(encodeFrame(FrameType.Ping, 0));
      timers.pong ??= setTimeout(() => fail(undefined, 'relay keepalive timed out'), pongMs);
    }, pingMs);
    timers.ping.unref?.();
    markReady();
  };

  try {
    socket = (options.socket ?? defaultSocket)(relaySocketUrl(info, options.appVersion));
    socket.binaryType = 'arraybuffer';
  } catch (error) {
    fail(undefined, `relay connection failed: ${messageOf(error)}`);
  }

  if (socket) {
    const wire = socket;
    timers.deadline = setTimeout(() => fail(undefined, 'relay handshake timed out'), helloMs);
    timers.deadline.unref?.();
    wire.onopen = () => {
      void handshake.then((started) => {
        if (state !== 'connecting') return;
        const hello = (): void => {
          try {
            wire.send(started.hello);
          } catch {
            return;
          }
        };
        hello();
        timers.hello = setInterval(hello, HELLO_RETRY_MS);
        timers.hello.unref?.();
      }, (error: unknown) => fail(undefined, `relay key setup failed: ${messageOf(error)}`));
    };
    wire.onmessage = (event) => {
      if (state === 'closed') return;
      const data = event.data;
      if (typeof data === 'string') {
        const retire = retireOf(data);
        if (retire) {
          fail(retire.code, `relay closed the connection (${retire.code})`);
          return;
        }
        recvChain = recvChain.then(() => established(data)).catch((error: unknown) => fail(1011, messageOf(error)));
        return;
      }
      const bytes = bytesOf(data);
      if (!bytes) return;
      recvChain = recvChain.then(async () => {
        if (state === 'closed') return;
        if (state !== 'open' || !channel) {
          fail(1011, 'relay sent data before the handshake');
          return;
        }
        handle(await channel.open(bytes));
      }).catch((error: unknown) => fail(1011, messageOf(error)));
    };
    wire.onclose = (event) => fail(event.code, `relay closed the connection (${event.code})`);
    wire.onerror = () => {};
  }

  const request = async (path: string, init: RequestInit = {}): Promise<Response> => {
    const signal = init.signal ?? undefined;
    signal?.throwIfAborted();
    await ready;
    const prepared = new Request(new URL(path, 'https://relay.invalid'), { ...init, signal: null });
    const body = prepared.body ? new Uint8Array(await prepared.arrayBuffer()) : undefined;
    signal?.throwIfAborted();
    if (state !== 'open') throw relayError('RELAY_CLOSED', 'relay connection closed');
    const headers: Record<string, string> = {};
    prepared.headers.forEach((value, key) => {
      headers[key] = value;
    });
    const target = new URL(prepared.url);
    const id = nextStream;
    nextStream += 2;
    return new Promise<Response>((resolve, reject) => {
      let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
      let answered = false;
      let done = false;
      const finish = (): void => {
        done = true;
        streams.delete(id);
        signal?.removeEventListener('abort', onAbort);
      };
      const abortStream = (reason: string): void => send(jsonFrame(FrameType.StreamAbort, id, { reason }));
      const failWith = (error: unknown): void => {
        if (done) return;
        finish();
        if (!answered) reject(error);
        else {
          try {
            controller?.error(error);
          } catch {
            return;
          }
        }
      };
      function onAbort(): void {
        if (done) return;
        abortStream('aborted');
        failWith(signal?.reason);
        if (signal?.reason instanceof Error && signal.reason.name === 'TimeoutError') fail(undefined, 'a relay request timed out');
      }
      streams.set(id, {
        fail: failWith,
        frame(type, payload) {
          if (done) return;
          if (type === FrameType.HttpResponse) {
            if (answered) return;
            const head = jsonOf(payload);
            if (!isRecord(head) || typeof head.status !== 'number' || !isRecord(head.headers)) {
              abortStream('malformed response head');
              failWith(relayError('RELAY_FAILED', 'relay sent an unreadable answer'));
              return;
            }
            const empty = NULL_BODY.has(head.status) || prepared.method === 'HEAD';
            let response: Response;
            try {
              const answerHeaders = new Headers();
              for (const [name, value] of Object.entries(head.headers)) {
                if (typeof value !== 'string') continue;
                try {
                  answerHeaders.append(name, value);
                } catch {
                  continue;
                }
              }
              const stream = empty ? null : new ReadableStream<Uint8Array>({
                start(own) {
                  controller = own;
                },
                cancel() {
                  if (done) return;
                  finish();
                  abortStream('response body cancelled');
                },
              });
              response = new Response(stream, { status: head.status, headers: answerHeaders });
            } catch {
              abortStream('unusable response head');
              failWith(relayError('RELAY_FAILED', 'relay sent an unusable answer'));
              return;
            }
            answered = true;
            resolve(response);
            if (empty) finish();
            return;
          }
          if (type === FrameType.HttpBody) {
            if (!answered) return;
            try {
              controller?.enqueue(payload);
            } catch {
              return;
            }
            return;
          }
          if (type === FrameType.StreamEnd) {
            if (!answered) {
              failWith(relayError('RELAY_FAILED', 'relay stream ended before an answer'));
              return;
            }
            finish();
            try {
              controller?.close();
            } catch {
              return;
            }
            return;
          }
          if (type === FrameType.StreamAbort) {
            const reason = jsonOf(payload);
            failWith(relayError('RELAY_FAILED', isRecord(reason) && typeof reason.reason === 'string' ? `relay stream aborted: ${reason.reason.slice(0, 200)}` : 'relay stream aborted'));
          }
        },
      });
      signal?.addEventListener('abort', onAbort, { once: true });
      send(jsonFrame(FrameType.HttpRequest, id, { method: prepared.method, path: target.pathname, query: target.search.replace(/^\?/, ''), headers, hasBody: body !== undefined }));
      if (body) for (const part of slices(body)) send(encodeFrame(FrameType.HttpBody, id, part));
      send(encodeFrame(FrameType.StreamEnd, id));
    });
  };

  return {
    ready,
    get state() {
      return state;
    },
    get active() {
      return streams.size;
    },
    get closeCode() {
      return closeCode;
    },
    fetch: request,
    close: () => fail(1000, 'relay connection closed'),
  };
};
