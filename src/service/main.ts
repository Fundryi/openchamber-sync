import { randomBytes } from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServiceHost } from '@openchamber/sdk';
import { readAppConnections } from './app-connections.ts';
import { createAvailability } from './availability.ts';
import { createControl } from './control.ts';
import { machineText } from './names.ts';
import { packageZip } from './package-zip.ts';
import { createInventory } from './inventory.ts';
import { createOwnAuth } from './own-auth.ts';
import { createPeer } from './peer.ts';
import { createRelays } from './relay/relays.ts';
import { createHandler } from './routes.ts';
import { cacheSecrets } from './secret-cache.ts';
import { openSecrets } from './secure-file.ts';
import { openStore } from './store.ts';
import manifest from '../../package.json' with { type: 'json' };

const log = (message: string): void => console.error(`openchamber-sync: ${message}`);
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const port = Number(process.env.OPENCHAMBER_SERVICE_PORT);
const token = process.env.OPENCHAMBER_SERVICE_TOKEN ?? '';
const dataDirSetting = process.env.OPENCHAMBER_SERVICE_DATA_DIR ?? '';
if (!Number.isInteger(port) || port < 1 || port > 65535 || !token || !dataDirSetting) {
  log('OPENCHAMBER_SERVICE_PORT, OPENCHAMBER_SERVICE_TOKEN and OPENCHAMBER_SERVICE_DATA_DIR are required');
  process.exit(1);
}

const dataDir = path.resolve(dataDirSetting);
const instanceDir = path.dirname(path.dirname(dataDir));
const packageRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const host = createServiceHost({ env: process.env });
const newId = (): string => randomBytes(8).toString('hex');
const store = await openStore(dataDir);
if (!store.get().controlId) {
  await store.update((draft) => {
    draft.controlId ??= newId();
  });
}
const ownAuth = createOwnAuth({ instanceDir });
const relays = createRelays({ appVersion: manifest.version, fetch: ownAuth.fetch, log });
const inventory = createInventory({ instanceDir, ownFetch: ownAuth.fetch, log });
const peer = createPeer({ instanceDir, dataDir, version: manifest.version, instanceId: () => store.get().controlId ?? '', managesOthers: () => control.managesOthers(), inventory, log });

const control = createControl({
  store,
  secrets: cacheSecrets(await openSecrets(dataDir)),
  availability: createAvailability({ fetch: relays.fetch }),
  relays,
  inventory,
  peer,
  version: manifest.version,
  controlName: machineText(os.hostname().slice(0, 60), false) ?? 'another machine',
  packageZip: () => packageZip(packageRoot),
  gitUrl: manifest.repository.url,
  readConnections: () => readAppConnections(instanceDir),
  needsConfiguration: (message) => host.needsConfiguration(message),
  newId,
  now: Date.now,
  setTimer: (fn, ms) => {
    const timer = setTimeout(fn, ms);
    return () => clearTimeout(timer);
  },
  log,
});

process.on('unhandledRejection', (error) => log(`unexpected failure: ${messageOf(error)}`));

const server = http.createServer(createHandler({ token, control, peer, log }));
server.listen(port, '127.0.0.1');

void control.start().catch((error: unknown) => log(`starting: ${messageOf(error)}`));

let stopping = false;
const shutdown = (): void => {
  if (stopping) return;
  stopping = true;
  control.stop().catch((error: unknown) => log(`stopping: ${messageOf(error)}`)).finally(() => {
    server.close();
    process.exit(0);
  });
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
