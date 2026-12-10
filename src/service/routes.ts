import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { CategoryId } from '../shared/types.ts';
import { MAX_APPLY_ITEMS } from './apply.ts';
import type { ApplyItem } from './apply.ts';
import type { Control } from './control.ts';
import { CATEGORY_IDS, ROW_BY_ID } from './differences.ts';
import { MAX_MACHINE_TEXT, machineText } from './names.ts';
import { PEER_PATHS } from './peer.ts';
import type { Peer } from './peer.ts';
import { MACHINE_ID } from './store.ts';

const PANEL_MAX_CHARS = 64_000;
const APPLY_MAX_CHARS = 200_000;
const MAX_LINK_CHARS = 16_384;
const PEER_MAX_CHARS = 64_000;
const HASH = /^[0-9a-f]{64}$/;
const FAILED = 'The sync service failed. Its log has the details.';

export class RequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

type Route = { limit: number; handle: (body: unknown) => unknown };

const invalid = (message: string) => new RequestError(400, 'invalid', message);
const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

const objectBody = (body: unknown): Record<string, unknown> => {
  if (!isObject(body)) throw invalid('The request body must be a JSON object.');
  return body;
};

const machineId = (body: Record<string, unknown>, key: string): string => {
  const value = body[key];
  if (typeof value !== 'string' || !MACHINE_ID.test(value)) throw invalid(`${key} must be a machine id.`);
  return value;
};

const rowId = (body: Record<string, unknown>, key: string): string => {
  const value = body[key];
  if (typeof value !== 'string' || !ROW_BY_ID.has(value)) throw invalid(`${key} must be a setting row id.`);
  return value;
};

const flag = (body: Record<string, unknown>, key: string): boolean => {
  const value = body[key];
  if (typeof value !== 'boolean') throw invalid(`${key} must be true or false.`);
  return value;
};

const name = (value: unknown): string => {
  const checked = machineText(value, false);
  if (checked === undefined) throw invalid(`name must be 1 to ${MAX_MACHINE_TEXT} characters without line breaks, tabs, direction marks or other control characters.`);
  return checked;
};

const parseItems = (body: Record<string, unknown>): ApplyItem[] => {
  const { items } = body;
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_APPLY_ITEMS) throw invalid(`items must list 1 to ${MAX_APPLY_ITEMS} settings.`);
  const seen = new Set<string>();
  return items.map((item: unknown, index) => {
    if (!isObject(item)) throw invalid(`items[${index}] must be an object.`);
    if (item.mode !== undefined && item.mode !== 'reset' && item.mode !== 'force') throw invalid(`items[${index}].mode must be reset, force or left out.`);
    const parsed = { rowId: rowId(item, 'rowId'), from: machineId(item, 'from'), to: machineId(item, 'to'), fromHash: item.fromHash, toHash: item.toHash, ...(item.mode === undefined ? {} : { mode: item.mode }) };
    if (typeof parsed.fromHash !== 'string' || !HASH.test(parsed.fromHash)) throw invalid(`items[${index}].fromHash must be the hash the screen showed.`);
    if (typeof parsed.toHash !== 'string' || !HASH.test(parsed.toHash)) throw invalid(`items[${index}].toHash must be the hash the screen showed.`);
    const key = `${parsed.rowId}|${parsed.to}`;
    if (seen.has(key)) throw invalid(`items[${index}] names a setting and machine twice.`);
    seen.add(key);
    return parsed as ApplyItem;
  });
};

const readBody = (req: IncomingMessage, maxChars: number): Promise<unknown> => new Promise((resolve, reject) => {
  const chunks: Buffer[] = [];
  let bytes = 0;
  let tooLarge = false;
  req.on('data', (chunk: Buffer) => {
    bytes += chunk.length;
    if (bytes > maxChars * 4) tooLarge = true;
    if (!tooLarge) chunks.push(chunk);
  });
  req.on('end', () => {
    const text = Buffer.concat(chunks).toString('utf8');
    if (tooLarge || text.length > maxChars) {
      reject(new RequestError(413, 'tooLarge', `The request is larger than ${maxChars} characters.`));
      return;
    }
    if (text.trim() === '') {
      resolve({});
      return;
    }
    try {
      resolve(JSON.parse(text));
    } catch {
      reject(new RequestError(400, 'invalidJson', 'The request body is not JSON.'));
    }
  });
  req.on('error', reject);
});

const send = (res: ServerResponse, status: number, body: unknown): void => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};

const extensionId = (body: Record<string, unknown>): string => {
  const { extensionId: id } = body;
  if (typeof id !== 'string' || !/^[\w.@-]{1,120}$/.test(id)) throw invalid('extensionId must name an extension.');
  return id;
};

const connectionKey = (body: Record<string, unknown>): string => {
  const { key } = body;
  if (typeof key !== 'string' || key.length === 0 || key.length > 128) throw invalid('key must name a connection from Remote Instances.');
  return key;
};

export const ROUTE_MS = 15_000;
export const STILL_WORKING = 'Settings Sync is still working on an earlier step. Try again in a moment.';

export const createHandler = (options: { token: string; control: Control; peer: Peer; log: (message: string) => void; routeMs?: number }) => {
  const { control, peer, log } = options;
  const routeMs = options.routeMs ?? ROUTE_MS;
  const bounded = (work: unknown): unknown => (work instanceof Promise ? new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve({ ok: false, code: 'busy', text: STILL_WORKING }), routeMs);
    timer.unref?.();
    work.then((value) => {
      clearTimeout(timer);
      resolve(value);
    }, (error: unknown) => {
      clearTimeout(timer);
      reject(error);
    });
  }) : work);
  const expected = Buffer.from(`Bearer ${options.token}`);

  const authorized = (header: string | undefined): boolean => {
    if (typeof header !== 'string') return false;
    const given = Buffer.from(header);
    return given.length === expected.length && timingSafeEqual(given, expected);
  };

  const panel = (handle: (body: Record<string, unknown>) => unknown, limit = PANEL_MAX_CHARS): Route => ({ limit, handle: (body) => bounded(handle(objectBody(body))) });

  const routes: Record<string, Route> = {
    'GET /health': { limit: 0, handle: () => ({ ok: true }) },
    'GET /state': { limit: 0, handle: () => control.state() },
    'POST /machines/add': panel((body) => {
      const { link } = body;
      if (typeof link !== 'string' || link.trim() === '' || link.length > MAX_LINK_CHARS) throw invalid(`link must be a device link of at most ${MAX_LINK_CHARS} characters.`);
      const given = body.name === undefined || body.name === null || (typeof body.name === 'string' && body.name.trim() === '') ? undefined : name(body.name);
      return control.add({ link, ...(given === undefined ? {} : { name: given }) });
    }),
    'POST /machines/add-app': panel((body) => control.addApp(connectionKey(body))),
    'POST /machines/show': panel((body) => control.show(connectionKey(body))),
    'POST /machines/remove': panel((body) => control.remove(machineId(body, 'id'))),
    'POST /machines/rename': panel((body) => control.rename(machineId(body, 'id'), name(body.name))),
    'POST /parent': panel((body) => control.setParent(machineId(body, 'id'))),
    'POST /follow': panel((body) => {
      const { category } = body;
      if (typeof category !== 'string' || !CATEGORY_IDS.includes(category as CategoryId)) throw invalid('category is not a known category.');
      return control.follow({ machineId: machineId(body, 'machineId'), category: category as CategoryId, on: flag(body, 'on') });
    }),
    'POST /keep-different': panel((body) => control.keepDifferent({ machineId: machineId(body, 'machineId'), rowId: rowId(body, 'rowId'), on: flag(body, 'on') })),
    'POST /apply': panel((body) => control.apply(parseItems(body)), APPLY_MAX_CHARS),
    'POST /refresh': panel(() => control.refresh()),
    'POST /seen': panel(() => control.seen()),
    'POST /separate-windows': panel((body) => control.setSeparate(flag(body, 'on'))),
    'POST /machines/install': panel((body) => control.install(machineId(body, 'id'))),
    'POST /machines/take-over': panel((body) => control.takeOver(machineId(body, 'id'))),
    'POST /manage-here': panel(() => control.manageHere()),
    'GET /tabs/extensions': { limit: 0, handle: () => bounded(control.tabs.extensions()) },
    'GET /tabs/accounts': { limit: 0, handle: () => bounded(control.tabs.accounts()) },
    'GET /tabs/harness': { limit: 0, handle: () => bounded(control.tabs.harness()) },
    'POST /tabs/harness/diff': panel((body) => {
      const { file } = body;
      if (file !== 'claude' && file !== 'codex' && file !== 'opencode') throw invalid('file must be claude, codex or opencode.');
      return control.tabs.diff(machineId(body, 'machineId'), file);
    }),
    'POST /extensions/copy': panel((body) => control.tabs.copy(extensionId(body), machineId(body, 'from'), machineId(body, 'to'))),
    'POST /extensions/update': panel((body) => control.tabs.update(extensionId(body), machineId(body, 'to'))),
    [`POST ${PEER_PATHS.hello}`]: { limit: PEER_MAX_CHARS, handle: () => peer.hello() },
    [`POST ${PEER_PATHS.claim}`]: { limit: PEER_MAX_CHARS, handle: (body) => peer.claim(body) },
    [`POST ${PEER_PATHS.read}`]: { limit: PEER_MAX_CHARS, handle: (body) => peer.read(body) },
    [`POST ${PEER_PATHS.write}`]: { limit: PEER_MAX_CHARS, handle: (body) => peer.write(body) },
    [`POST ${PEER_PATHS.release}`]: { limit: PEER_MAX_CHARS, handle: (body) => peer.release(body) },
    [`POST ${PEER_PATHS.tab}`]: { limit: PEER_MAX_CHARS, handle: (body) => peer.tab(body) },
    [`POST ${PEER_PATHS.file}`]: { limit: PEER_MAX_CHARS, handle: (body) => peer.file(body) },
    [`POST ${PEER_PATHS.pack}`]: { limit: PEER_MAX_CHARS, handle: (body) => peer.pack(body) },
  };

  const failure = (error: unknown): [number, Record<string, unknown>] => {
    if (error instanceof RequestError) return [error.status, { ok: false, code: error.code, text: error.message }];
    log(`request failed: ${error instanceof Error ? error.message : String(error)}`);
    return [500, { ok: false, code: 'failed', text: FAILED }];
  };

  return (req: IncomingMessage, res: ServerResponse): void => {
    if (!authorized(req.headers.authorization)) {
      send(res, 401, { error: 'unauthorized' });
      return;
    }
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const route = routes[`${req.method ?? ''} ${url.pathname}`];
    if (!route) {
      send(res, 404, { error: 'notFound' });
      return;
    }
    (async () => route.handle(req.method === 'POST' ? await readBody(req, route.limit) : undefined))().then(
      (result) => send(res, 200, result),
      (error: unknown) => {
        const [status, body] = failure(error);
        send(res, status, body);
      },
    );
  };
};
