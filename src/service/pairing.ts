export type TransportCode = 'BadLink' | 'RelayOnly' | 'RedeemFailed' | 'Unreachable' | 'Stopped';

export class TransportError extends Error {
  readonly code: TransportCode;

  constructor(code: TransportCode, message: string) {
    super(message);
    this.name = 'TransportError';
    this.code = code;
  }
}

export interface PairingCandidate { url: string; kind: 'direct' | 'relay' }
export interface PairingLink { candidates: PairingCandidate[]; pairingId: string; secret: string; serverId?: string }
export interface RedeemOptions { fetch?: typeof fetch; label?: string; timeoutMs?: number; signal?: AbortSignal }

const MAX_LINK_CHARS = 16_384;
const REDEEM_TIMEOUT_MS = 6_000;
const DEFAULT_PRIORITY = 100;
const CLIENT_LABEL = 'Settings Sync';

const badLink = (why: string) => new TransportError('BadLink', `This is not a usable OpenChamber pairing link: ${why}.`);
export const NOT_A_LINK = 'This is not a device link. On that machine, open Settings → Remote Instances → Add a device and copy the link it shows.';
export const INCOMPLETE_LINK = 'This link is incomplete. On that machine, press Copy again and paste the whole link.';

const stripNoise = (value: string): string => value.replace(/[\s\p{Cc}\p{Cf}]+/gu, '');
const trimNoise = (value: string): string => value.replace(/^[\s\p{Cc}\p{Cf}]+|[\s\p{Cc}\p{Cf}]+$/gu, '');

const normalizeUrl = (value: unknown, protocols: string[]): string | undefined => {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  try {
    const parsed = new URL(value.trim());
    if (!protocols.includes(parsed.protocol)) return undefined;
    parsed.hash = '';
    return parsed.toString().replace(/\/+$/g, '');
  } catch {
    return undefined;
  }
};

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const isEcKey = (value: unknown): boolean => {
  if (!value || typeof value !== 'object') return false;
  const key = value as Record<string, unknown>;
  return key.kty === 'EC' && key.crv === 'P-256' && text(key.x) !== '' && text(key.y) !== '';
};

export const parsePairingLink = (link: string): PairingLink => {
  const trimmed = trimNoise(String(link));
  if (!trimmed || trimmed.length > MAX_LINK_CHARS) throw badLink('empty or too long');
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new TransportError('BadLink', NOT_A_LINK);
  }
  if (url.protocol !== 'openchamber:' || url.hostname !== 'connect') throw new TransportError('BadLink', NOT_A_LINK);
  if (url.searchParams.get('v') !== '2') throw badLink('wrong format or version');
  const encoded = stripNoise(url.searchParams.get('p') ?? '');
  if (!encoded || encoded.length > MAX_LINK_CHARS) throw new TransportError('BadLink', INCOMPLETE_LINK);
  const decoded = Buffer.from(encoded, 'base64url').toString('utf8');
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(decoded) as Record<string, unknown>;
  } catch {
    throw new TransportError('BadLink', decoded.trimStart().startsWith('{') ? INCOMPLETE_LINK : NOT_A_LINK);
  }
  if (!payload || typeof payload !== 'object' || payload.v !== 2) throw badLink('wrong payload version');
  const pairingId = text(payload.pairingId);
  const secret = text(payload.secret);
  if (!pairingId || !secret) throw badLink('no pairing id or secret');
  const expiresAt = text(payload.expiresAt);
  if (expiresAt) {
    const at = Date.parse(expiresAt);
    if (!Number.isFinite(at) || at <= Date.now()) throw badLink('it has expired');
  }
  const ranked: (PairingCandidate & { priority: number; serverId?: string })[] = [];
  for (const raw of Array.isArray(payload.candidates) ? payload.candidates : []) {
    if (!raw || typeof raw !== 'object') continue;
    const candidate = raw as Record<string, unknown>;
    const priority = typeof candidate.priority === 'number' && Number.isFinite(candidate.priority) ? candidate.priority : DEFAULT_PRIORITY;
    if (candidate.type === 'lan' || candidate.type === 'tunnel') {
      const url = normalizeUrl(candidate.url, ['http:', 'https:']);
      if (url) ranked.push({ url, kind: 'direct', priority });
    } else if (candidate.type === 'relay') {
      const url = normalizeUrl(candidate.relayUrl, ['ws:', 'wss:']);
      const serverId = text(candidate.serverId);
      if (url && serverId && isEcKey(candidate.hostEncPubJwk)) ranked.push({ url, kind: 'relay', priority, serverId });
    }
  }
  if (ranked.length === 0) throw badLink('no address to reach the server');
  ranked.sort((a, b) => a.priority - b.priority);
  const serverId = ranked.find((candidate) => candidate.serverId)?.serverId;
  return { candidates: ranked.map(({ url, kind }) => ({ url, kind })), pairingId, secret, ...(serverId ? { serverId } : {}) };
};

export const redeemPairing = async (link: string, options: RedeemOptions = {}): Promise<{ url: string; bearer: string; deviceId: string }> => {
  const parsed = parsePairingLink(link);
  const direct = parsed.candidates.filter((candidate) => candidate.kind === 'direct');
  if (direct.length === 0) throw new TransportError('RelayOnly', 'This pairing link only offers the OpenChamber relay. Settings Sync needs a direct address (home network or VPN); create the link where one is available.');
  const doFetch = options.fetch ?? fetch;
  const label = options.label ?? CLIENT_LABEL;
  const tried: string[] = [];
  const stopped = () => new TransportError('Stopped', 'Pairing was stopped because the sync service is stopping.');
  for (const { url } of direct) {
    if (options.signal?.aborted) throw stopped();
    const timeout = AbortSignal.timeout(options.timeoutMs ?? REDEEM_TIMEOUT_MS);
    try {
      const response = await doFetch(`${url}/api/client-auth/pairing/redeem`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ pairingId: parsed.pairingId, secret: parsed.secret, clientLabel: label, clientKind: 'desktop', deviceName: label }),
        redirect: 'manual',
        signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
      });
      const body = (await response.json().catch(() => undefined)) as { clientToken?: unknown; client?: { id?: unknown } } | undefined;
      const bearer = text(body?.clientToken);
      const deviceId = text(body?.client?.id);
      if (options.signal?.aborted) throw stopped();
      if (response.ok && bearer && deviceId) return { url, bearer, deviceId };
      tried.push(`${new URL(url).origin}: HTTP ${response.status}`);
    } catch (error) {
      if (options.signal?.aborted) throw error instanceof TransportError ? error : stopped();
      tried.push(`${new URL(url).origin}: no answer`);
    }
  }
  if (tried.every((entry) => entry.endsWith(': no answer'))) throw new TransportError('Unreachable', `No address in the pairing link answered (${tried.join('; ')}). Check that the machine is on and reachable from here.`);
  throw new TransportError('RedeemFailed', `No address in the pairing link accepted it (${tried.join('; ')}). The link may be used or expired.`);
};
