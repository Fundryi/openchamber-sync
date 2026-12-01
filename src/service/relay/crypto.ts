export interface EcKey { kty: 'EC'; crv: 'P-256'; x: string; y: string }
export interface RelayInfo { relayUrl: string; serverId: string; hostEncPubJwk: EcKey }
export interface Channel { seal(plain: Uint8Array): Promise<Uint8Array>; open(frame: Uint8Array): Promise<Uint8Array> }
export interface Handshake { hello: string; finish(): Promise<Channel> }

export const PROTOCOL_VERSION = 1;
const HKDF_INFO = 'openchamber-relay-v1';
const FRAME_VERSION = 1;
const IV_BYTES = 12;
const HEADER_BYTES = 1 + IV_BYTES;
const TAG_BYTES = 16;
const NONCE_BYTES = 16;
export const MAX_PLAINTEXT_BYTES = 64 * 1024;
const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;
const SERVER_ID = /^[A-Za-z0-9_-]{1,128}$/;

const subtle = (): SubtleCrypto => globalThis.crypto.subtle;
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

export const ecKeyOf = (value: unknown): EcKey | undefined => {
  if (!isRecord(value) || value.kty !== 'EC' || value.crv !== 'P-256') return undefined;
  const x = text(value.x);
  const y = text(value.y);
  return x && y ? { kty: 'EC', crv: 'P-256', x, y } : undefined;
};

export const relayInfoOf = (value: unknown): RelayInfo | undefined => {
  if (!isRecord(value)) return undefined;
  const serverId = text(value.serverId);
  const hostEncPubJwk = ecKeyOf(value.hostEncPubJwk);
  let relayUrl: string;
  try {
    const url = new URL(text(value.relayUrl));
    if ((url.protocol !== 'wss:' && url.protocol !== 'ws:') || url.username || url.password) return undefined;
    url.hash = '';
    relayUrl = url.toString();
  } catch {
    return undefined;
  }
  return SERVER_ID.test(serverId) && hostEncPubJwk ? { relayUrl, serverId, hostEncPubJwk } : undefined;
};

const randomBytes = (length: number): Uint8Array<ArrayBuffer> => globalThis.crypto.getRandomValues(new Uint8Array(length));

const directionKeys = async (own: CryptoKey, host: CryptoKey, nonce: Uint8Array<ArrayBuffer>): Promise<{ up: CryptoKey; down: CryptoKey }> => {
  const shared = await subtle().deriveBits({ name: 'ECDH', public: host }, own, 256);
  const hkdf = await subtle().importKey('raw', shared, 'HKDF', false, ['deriveBits']);
  const material = new Uint8Array(await subtle().deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: nonce, info: new TextEncoder().encode(HKDF_INFO) }, hkdf, 512));
  const aes = (bytes: Uint8Array<ArrayBuffer>) => subtle().importKey('raw', bytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  return { up: await aes(material.slice(0, 32)), down: await aes(material.slice(32)) };
};

const sealer = (key: CryptoKey): Channel['seal'] => {
  const prefix = randomBytes(4);
  let counter = 0n;
  return async (plain) => {
    if (plain.length > MAX_PLAINTEXT_BYTES) throw new Error('relay frame too large');
    counter += 1n;
    const iv = new Uint8Array(IV_BYTES);
    iv.set(prefix, 0);
    new DataView(iv.buffer).setBigUint64(4, counter);
    const sealed = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, key, new Uint8Array(plain)));
    const frame = new Uint8Array(HEADER_BYTES + sealed.length);
    frame[0] = FRAME_VERSION;
    frame.set(iv, 1);
    frame.set(sealed, HEADER_BYTES);
    return frame;
  };
};

const opener = (key: CryptoKey): Channel['open'] => {
  let last = 0n;
  return async (frame) => {
    if (frame.length < HEADER_BYTES + TAG_BYTES || frame[0] !== FRAME_VERSION) throw new Error('relay frame unreadable');
    const iv = frame.slice(1, HEADER_BYTES);
    const counter = new DataView(iv.buffer).getBigUint64(4);
    if (counter !== last + 1n) throw new Error('relay frame out of order');
    let plain: ArrayBuffer;
    try {
      plain = await subtle().decrypt({ name: 'AES-GCM', iv }, key, frame.slice(HEADER_BYTES));
    } catch {
      throw new Error('relay frame failed to decrypt');
    }
    last = counter;
    return new Uint8Array(plain);
  };
};

export const startHandshake = async (hostKey: EcKey, flowControl: boolean): Promise<Handshake> => {
  const host = await subtle().importKey('jwk', { ...hostKey, ext: true }, ECDH, true, []);
  const own = await subtle().generateKey(ECDH, true, ['deriveBits']) as CryptoKeyPair;
  const exported = await subtle().exportKey('jwk', own.publicKey);
  const nonce = randomBytes(NONCE_BYTES);
  const hello = JSON.stringify({
    t: 'hello',
    v: PROTOCOL_VERSION,
    clientPubJwk: { kty: exported.kty, crv: exported.crv, x: exported.x, y: exported.y },
    nonce: Buffer.from(nonce).toString('base64url'),
    ...(flowControl ? { flowControl: true } : {}),
  });
  return {
    hello,
    async finish() {
      const keys = await directionKeys(own.privateKey, host, nonce);
      return { seal: sealer(keys.up), open: opener(keys.down) };
    },
  };
};

export const readyOf = (raw: string): { batch: boolean; flowControl: boolean } | undefined => {
  try {
    const message: unknown = JSON.parse(raw);
    if (!isRecord(message) || message.t !== 'ready' || message.v !== PROTOCOL_VERSION) return undefined;
    return { batch: message.batch === true, flowControl: message.flowControl === true };
  } catch {
    return undefined;
  }
};

export const retireOf = (raw: string): { code: number; reason: string } | undefined => {
  try {
    const message: unknown = JSON.parse(raw);
    if (!isRecord(message) || message.type !== 'relay-retire' || !Number.isInteger(message.code)) return undefined;
    return { code: message.code as number, reason: typeof message.reason === 'string' ? message.reason : '' };
  } catch {
    return undefined;
  }
};
