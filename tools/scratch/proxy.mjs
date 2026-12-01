import { createServer, request } from 'node:http';
import { connect, createServer as createTcpServer } from 'node:net';
import { once } from 'node:events';

export async function startProxy({ host, port, target, tcp = false, intercept, observeRequest, disconnectOnError = false }) {
  const sockets = new Set();
  const track = (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    return socket;
  };
  const forward = (incoming, outgoing) => {
    observeRequest?.(incoming);
    const chunks = [];
    if (intercept) incoming.on('data', (chunk) => chunks.push(chunk));
    const upstream = request(new URL(incoming.url, target), {
      method: incoming.method,
      headers: {
        ...incoming.headers, 'x-forwarded-for': incoming.socket.remoteAddress,
        'x-forwarded-proto': 'http', 'x-forwarded-host': incoming.headers.host,
      },
    }, async (response) => {
      try {
        await intercept?.(incoming, response, Buffer.concat(chunks).toString());
        if (outgoing.destroyed) { response.resume(); return; }
        outgoing.writeHead(response.statusCode, response.headers);
        response.pipe(outgoing);
      } catch {
        upstream.destroy();
        outgoing.destroy();
      }
    });
    upstream.on('error', () => {
      if (disconnectOnError) {
        outgoing.destroy();
        return;
      }
      if (!outgoing.headersSent) outgoing.writeHead(502);
      outgoing.end();
    });
    outgoing.on('close', () => upstream.destroy());
    incoming.pipe(upstream);
  };
  const server = tcp
    ? createTcpServer((socket) => {
      const url = new URL(target);
      const upstream = track(connect(Number(url.port), url.hostname));
      upstream.on('error', () => socket.destroy());
      socket.on('error', () => upstream.destroy());
      socket.on('close', () => upstream.destroy());
      upstream.on('close', () => socket.destroy());
      socket.pipe(upstream).pipe(socket);
    })
    : createServer(forward);
  server.on('connection', track);
  server.listen(port, host);
  await once(server, 'listening');
  return {
    port: server.address().port,
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    },
  };
}
