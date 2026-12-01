export const FrameType = {
  HttpRequest: 1,
  HttpBody: 2,
  HttpResponse: 3,
  StreamEnd: 4,
  StreamAbort: 5,
  Ping: 11,
  Pong: 12,
  DeliveryAck: 13,
} as const;

const HEADER_BYTES = 5;
const MORE = 0x80;
export const MAX_PAYLOAD_BYTES = 64 * 1024 - HEADER_BYTES - 5;

export interface Frame { type: number; stream: number; payload: Uint8Array; more: boolean }

export const encodeFrame = (type: number, stream: number, payload: Uint8Array = new Uint8Array(0)): Uint8Array => {
  if (payload.length > MAX_PAYLOAD_BYTES) throw new Error('relay payload too large');
  const frame = new Uint8Array(HEADER_BYTES + payload.length);
  frame[0] = type;
  new DataView(frame.buffer).setUint32(1, stream);
  frame.set(payload, HEADER_BYTES);
  return frame;
};

export const decodeFrame = (bytes: Uint8Array): Frame => {
  if (bytes.length < HEADER_BYTES) throw new Error('relay frame too short');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { type: bytes[0]! & ~MORE, more: (bytes[0]! & MORE) !== 0, stream: view.getUint32(1), payload: bytes.slice(HEADER_BYTES) };
};

export const jsonFrame = (type: number, stream: number, value: unknown): Uint8Array => encodeFrame(type, stream, new TextEncoder().encode(JSON.stringify(value)));

export const jsonOf = (payload: Uint8Array): unknown => {
  try {
    return JSON.parse(new TextDecoder().decode(payload));
  } catch {
    return undefined;
  }
};

export const ackFrame = (received: number): Uint8Array => {
  const payload = new Uint8Array(8);
  new DataView(payload.buffer).setBigUint64(0, BigInt(received));
  return encodeFrame(FrameType.DeliveryAck, 0, payload);
};

export const slices = (bytes: Uint8Array): Uint8Array[] => {
  if (bytes.length === 0) return [new Uint8Array(0)];
  const parts: Uint8Array[] = [];
  for (let at = 0; at < bytes.length; at += MAX_PAYLOAD_BYTES) parts.push(bytes.slice(at, at + MAX_PAYLOAD_BYTES));
  return parts;
};
