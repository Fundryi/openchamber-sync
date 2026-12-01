import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { createDownstreamScheduler, DOWNSTREAM_CHUNK_BYTES } from '../node_modules/@openchamber/web/build/server/lib/relay/downstream-scheduler.js';
import { createHostHandshake, exportPublicKeyJwk, generateEcdhKeyPair } from '../node_modules/@openchamber/web/build/server/lib/relay/e2ee.js';
import { decodeDeliveryAck, decodeTunnelFrame, TunnelFrameType } from '../node_modules/@openchamber/web/build/server/lib/relay/tunnel-codec.js';
import { createTunnelHost } from '../node_modules/@openchamber/web/build/server/lib/relay/tunnel-host.js';
import { redeemPairing } from '../src/service/pairing.ts';
import { ecKeyOf } from '../src/service/relay/crypto.ts';
import type { RelayInfo } from '../src/service/relay/crypto.ts';
import { createRelays, RELAY_CONNECTING, RELAY_UNAVAILABLE } from '../src/service/relay/relays.ts';
import { openTunnel } from '../src/service/relay/tunnel.ts';
import type { Tunnel, WireSocket } from '../src/service/relay/tunnel.ts';

const BIG = 300 * 1024;

const loopback = async (t: TestContext): Promise<{ port: number; seen: { path: string; auth?: string; body: number }[] }> => {
  const seen: { path: string; auth?: string; body: number }[] = [];
  const server = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const body = Buffer.concat(chunks);
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      seen.push({ path: url.pathname + url.search, body: body.length, ...(request.headers.authorization ? { auth: request.headers.authorization } : {}) });
      if (url.pathname === '/health') {
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ status: 'ok', serverId: 'host-1' }));
      } else if (url.pathname === '/api/echo') {
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ length: body.length, sha: createHash('sha256').update(body).digest('hex'), type: request.headers['content-type'], query: url.search }));
      } else if (url.pathname === '/api/slow') {
        return;
      } else if (url.pathname === '/api/big') {
        response.writeHead(200, { 'content-type': 'application/octet-stream' }).end(Buffer.alloc(BIG, 7));
      } else if (url.pathname === '/api/openchamber/events') {
        response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        response.write('data: {"type":"first"}\n\n');
        const timer = setTimeout(() => response.end('data: {"type":"second"}\n\n'), 300);
        response.on('close', () => clearTimeout(timer));
      } else {
        response.writeHead(404).end();
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  }));
  return { port: (server.address() as AddressInfo).port, seen };
};

const hostSide = async (port: number) => {
  const keys = await generateEcdhKeyPair();
  const info: RelayInfo = { relayUrl: 'wss://relay.example/connect', serverId: 'host-1', hostEncPubJwk: ecKeyOf(await exportPublicKeyJwk(keys.publicKey))! };
  const stats = { urls: [] as string[], acks: 0, flowControl: false, closed: 0 };
  const socket = (url: string): WireSocket => {
    stats.urls.push(url);
    const handshake = createHostHandshake(keys.privateKey);
    let channel: { encryptor: { encrypt(bytes: Uint8Array): Promise<Uint8Array> }; decryptor: { decrypt(bytes: Uint8Array): Promise<Uint8Array> } } | undefined;
    let tunnel: ReturnType<typeof createTunnelHost> | undefined;
    let scheduler: ReturnType<typeof createDownstreamScheduler> | undefined;
    let inbound: Promise<void> = Promise.resolve();
    let outbound: Promise<void> = Promise.resolve();
    const deliver = (data: unknown): void => {
      setImmediate(() => wire.onmessage?.({ data }));
    };
    const sendEncrypted = (plain: Uint8Array): Promise<void> => {
      outbound = outbound.then(async () => {
        const sealed = await channel!.encryptor.encrypt(plain);
        deliver(sealed.buffer.slice(sealed.byteOffset, sealed.byteOffset + sealed.byteLength));
      });
      return outbound;
    };
    const receive = async (data: string | Uint8Array): Promise<void> => {
      if (typeof data === 'string') {
        const action = await handshake.handleText(data);
        if (action.type === 'send-text') deliver(action.text);
        if (action.type !== 'established') return;
        channel = action.channel;
        stats.flowControl = action.flowControl === true;
        assert.equal(action.batch, false);
        const flow = createDownstreamScheduler({ sendBatch: (frames: Uint8Array[]) => sendEncrypted(frames[0]!), maxBatchFrames: 1, onError: () => assert.fail('downstream queue failed') });
        scheduler = action.flowControl ? flow : undefined;
        tunnel = createTunnelHost({
          connectionId: 'conn_test',
          getLocalPort: () => port,
          getBufferedAmount: () => 0,
          ...(scheduler ? { responseChunkBytes: DOWNSTREAM_CHUNK_BYTES, cancelPendingFrames: (id: number) => scheduler?.cancel(id) } : {}),
          sendFrame: (frame: Uint8Array) => (scheduler ? scheduler.send(frame) : sendEncrypted(frame)),
        });
        deliver(action.replyText);
        return;
      }
      const plain = await channel!.decryptor.decrypt(data);
      const frame = decodeTunnelFrame(plain);
      if (frame.frameType === TunnelFrameType.DeliveryAck) {
        stats.acks += 1;
        scheduler!.acknowledge(decodeDeliveryAck(frame.payload));
        return;
      }
      void tunnel!.handleFrame(plain);
    };
    const wire: WireSocket = {
      binaryType: 'blob',
      onopen: null,
      onmessage: null,
      onclose: null,
      onerror: null,
      send(data) {
        const copy = typeof data === 'string' ? data : new Uint8Array(data);
        inbound = inbound.then(() => receive(copy)).catch((error: unknown) => assert.fail(String(error)));
      },
      close() {
        stats.closed += 1;
        tunnel?.close();
        setImmediate(() => wire.onclose?.({ code: 1000 }));
      },
    };
    setImmediate(() => wire.onopen?.({}));
    return wire;
  };
  return { info, socket, stats };
};

test('the relay client works with the host side OpenChamber ships: handshake, a request with a body, a large and a streamed answer', async (t) => {
  const { port, seen } = await loopback(t);
  const host = await hostSide(port);
  const tunnel = openTunnel(host.info, { appVersion: '9.9.9', socket: host.socket });
  t.after(() => tunnel.close());
  await tunnel.ready;
  assert.equal(tunnel.state, 'open');
  assert.equal(host.stats.flowControl, true);
  const dialed = new URL(host.stats.urls[0]!);
  assert.deepEqual([dialed.pathname, dialed.searchParams.get('role'), dialed.searchParams.get('serverId'), dialed.searchParams.get('appId'), dialed.searchParams.get('appVersion'), dialed.searchParams.get('v')], ['/connect', 'client', 'host-1', 'openchamber-sync', '9.9.9', '1']);

  const health = await tunnel.fetch('/health', { headers: { Accept: 'application/json' } });
  assert.deepEqual(await health.json(), { status: 'ok', serverId: 'host-1' });

  const payload = Buffer.alloc(150 * 1024);
  for (let index = 0; index < payload.length; index += 1) payload[index] = index % 251;
  const echoed = await tunnel.fetch('/api/echo?x=1', { method: 'POST', headers: { Authorization: 'Bearer token-1', 'Content-Type': 'application/octet-stream' }, body: payload });
  assert.equal(echoed.status, 200);
  assert.deepEqual(await echoed.json(), { length: payload.length, sha: createHash('sha256').update(payload).digest('hex'), type: 'application/octet-stream', query: '?x=1' });
  assert.ok(seen.some((entry) => entry.path === '/api/echo?x=1' && entry.auth === 'Bearer token-1' && entry.body === payload.length));

  const big = await tunnel.fetch('/api/big');
  const bytes = new Uint8Array(await big.arrayBuffer());
  assert.equal(bytes.length, BIG);
  assert.ok(bytes.every((value) => value === 7));
  assert.ok(host.stats.acks > 0);

  const events = await tunnel.fetch('/api/openchamber/events', { headers: { Accept: 'text/event-stream' } });
  const reader = events.body!.getReader();
  const started = Date.now();
  const first = await reader.read();
  assert.match(new TextDecoder().decode(first.value), /first/);
  assert.ok(Date.now() - started < 250);
  let rest = '';
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    rest += new TextDecoder().decode(next.value);
  }
  assert.match(rest, /second/);
  assert.equal(tunnel.active, 0);

  const missing = await tunnel.fetch('/somewhere-else');
  assert.equal(missing.status, 403);

  const aborted = new AbortController();
  const pending = tunnel.fetch('/api/openchamber/events', { signal: aborted.signal });
  const open = await pending;
  aborted.abort();
  await assert.rejects(open.text());
  assert.equal(tunnel.active, 0);
});

test('relay requests wait only a short time for a first connect, answer as connecting, and announce when the tunnel is ready', async () => {
  let resolveReady = (): void => {};
  let state: Tunnel['state'] = 'connecting';
  const opened: RelayInfo[] = [];
  const tunnel: Tunnel = {
    ready: new Promise<void>((resolve) => {
      resolveReady = () => {
        state = 'open';
        resolve();
      };
    }),
    get state() {
      return state;
    },
    active: 0,
    closeCode: undefined,
    fetch: async (path) => Response.json({ path }),
    close: () => {
      state = 'closed';
    },
  };
  const direct: string[] = [];
  const relays = createRelays({ appVersion: '1', readyMs: 50, open: (info) => (opened.push(info), tunnel), fetch: async (input) => (direct.push(String(input)), Response.json({ direct: true })) });
  let announced = 0;
  relays.onReady(() => {
    announced += 1;
  });
  const info: RelayInfo = { relayUrl: 'wss://relay.example/', serverId: 'abc', hostEncPubJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' } };
  const url = relays.urlFor(info);
  assert.ok(relays.isRelayUrl(url) && !relays.isRelayUrl('http://192.0.2.1:3000'));
  assert.deepEqual(await (await relays.fetch('http://192.0.2.1:3000/health')).json(), { direct: true });
  const started = Date.now();
  await assert.rejects(relays.fetch(`${url}/health`), (error: { code?: string }) => error.code === RELAY_CONNECTING);
  assert.ok(Date.now() - started < 1_000);
  await assert.rejects(relays.fetch(`${url}/health`, { signal: AbortSignal.timeout(10) }), (error: { code?: string }) => error.code === RELAY_CONNECTING);
  assert.equal(opened.length, 1);
  resolveReady();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(announced, 1);
  assert.deepEqual(await (await relays.fetch(`${url}/api/x?y=1`)).json(), { path: '/api/x?y=1' });
  assert.deepEqual(direct, ['http://192.0.2.1:3000/health']);
  relays.close();
  assert.equal(tunnel.state, 'closed');
});

test('a device link that only offers the relay is redeemed through the relay and keeps the relay details', async () => {
  const relay = { type: 'relay', priority: 30, relayUrl: 'wss://relay.example', serverId: 'host-1', hostEncPubJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' } };
  const link = `openchamber://connect?v=2&p=${Buffer.from(JSON.stringify({ v: 2, pairingId: 'pair-1', secret: 'secret-1', candidates: [relay] })).toString('base64url')}`;
  const asked: string[] = [];
  const warmed: string[] = [];
  const redeemed = await redeemPairing(link, {
    relayUrlFor: (info) => `https://r-${info.serverId}.relay.invalid`,
    warm: (info) => warmed.push(info.serverId),
    fetch: async (input, init) => {
      asked.push(String(input));
      assert.deepEqual(JSON.parse(String(init?.body)), { pairingId: 'pair-1', secret: 'secret-1', clientLabel: 'Settings Sync', clientKind: 'desktop', deviceName: 'Settings Sync' });
      return Response.json({ clientToken: 'token-1', client: { id: 'device-1' } });
    },
  });
  assert.deepEqual(asked, ['https://r-host-1.relay.invalid/api/client-auth/pairing/redeem']);
  assert.deepEqual(warmed, ['host-1']);
  assert.deepEqual(redeemed, { url: 'https://r-host-1.relay.invalid', relay: { relayUrl: 'wss://relay.example/', serverId: 'host-1', hostEncPubJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' } }, bearer: 'token-1', deviceId: 'device-1' });
  await assert.rejects(redeemPairing(link, { fetch: async () => Response.json({}) }), { code: 'RelayOnly' });
});

test('a request that times out through the relay closes that connection, and the next request opens a fresh one at once', async (t) => {
  const { port } = await loopback(t);
  const host = await hostSide(port);
  const opened: Tunnel[] = [];
  const relays = createRelays({ appVersion: '1', open: (info) => {
    const tunnel = openTunnel(info, { appVersion: '1', socket: host.socket });
    opened.push(tunnel);
    return tunnel;
  } });
  t.after(() => relays.close());
  const url = relays.urlFor(host.info);
  assert.equal((await relays.fetch(`${url}/health`)).status, 200);
  await assert.rejects(relays.fetch(`${url}/api/slow`, { signal: AbortSignal.timeout(200) }), { name: 'TimeoutError' });
  assert.equal(opened[0]!.state, 'closed');
  const again = await relays.fetch(`${url}/health`, { signal: AbortSignal.timeout(2_000) });
  assert.equal(again.status, 200);
  assert.equal(opened.length, 2);
  assert.equal(opened[1]!.state, 'open');
  const stopped = new AbortController();
  const pending = relays.fetch(`${url}/api/slow`, { signal: stopped.signal });
  await new Promise((resolve) => setTimeout(resolve, 100));
  stopped.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(opened[1]!.state, 'open');
});

test('a relay connect to a host that is not there resolves to unavailable: closed by the relay at once, or no answer within the connect limit', async () => {
  const info: RelayInfo = { relayUrl: 'wss://relay.example/', serverId: 'gone', hostEncPubJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' } };
  const silent = (code?: number) => (): WireSocket => {
    const wire: WireSocket = { binaryType: 'blob', onopen: null, onmessage: null, onclose: null, onerror: null, send() {}, close() {} };
    setImmediate(() => wire.onopen?.({}));
    if (code !== undefined) setTimeout(() => wire.onclose?.({ code }), 20);
    return wire;
  };
  const hostKeys = await (await import('../node_modules/@openchamber/web/build/server/lib/relay/e2ee.js')).generateEcdhKeyPair();
  const realKey = ecKeyOf(await (await import('../node_modules/@openchamber/web/build/server/lib/relay/e2ee.js')).exportPublicKeyJwk(hostKeys.publicKey))!;
  for (const [label, socket, connectMs] of [['closed with 4008', silent(4008), 5_000], ['no answer', silent(), 200]] as const) {
    const heard: string[] = [];
    const opened: Tunnel[] = [];
    const relays = createRelays({ appVersion: '1', readyMs: 50, connectMs, open: (entry) => {
      const tunnel = openTunnel(entry, { appVersion: '1', socket, helloMs: connectMs });
      opened.push(tunnel);
      return tunnel;
    } });
    relays.onReady((url) => heard.push(url));
    const url = relays.urlFor({ ...info, hostEncPubJwk: realKey });
    const first = await relays.fetch(`${url}/health`).catch((error: { code?: string }) => error.code);
    assert.ok(first === RELAY_CONNECTING || first === RELAY_UNAVAILABLE, label);
    for (let tries = 0; tries < 40 && opened[0]!.state !== 'closed'; tries += 1) await new Promise((resolve) => setTimeout(resolve, 25));
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(heard, first === RELAY_CONNECTING ? [url] : [], label);
    assert.equal(first, label === 'no answer' ? RELAY_CONNECTING : RELAY_UNAVAILABLE, label);
    const started = Date.now();
    assert.equal(await relays.fetch(`${url}/health`).catch((error: { code?: string }) => error.code), RELAY_UNAVAILABLE, label);
    assert.ok(Date.now() - started < 40, label);
    assert.equal(opened.length, 2, label);
    relays.close();
  }
});

