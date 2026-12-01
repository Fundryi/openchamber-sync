import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { request } from './login.mjs';

function encodeLink(payload) {
  const params = new URLSearchParams({ v: '2', p: Buffer.from(JSON.stringify(payload)).toString('base64url') });
  return `openchamber://connect?${params}`;
}

export async function createPairing(origin, cookie, serverUrl = origin, { pinOrigin = false } = {}) {
  const result = await request(origin, '/api/client-auth/pairing/sessions', {
    method: 'POST', cookie,
    data: { label: 'scratch', allowedClientKinds: ['mobile', 'desktop'], serverUrl, includeRelay: false, includeDirect: true },
  });
  assert.equal(result.status, 201, 'Create scratch pairing');
  const { pairing, server } = result.body;
  const candidates = pinOrigin ? server.candidates.filter(({ url }) => url === serverUrl) : server.candidates;
  assert.ok(candidates.length, 'Scratch pairing offers the intended origin');
  const payload = {
    v: 2, pairingId: pairing.id, secret: pairing.secret, label: server.label,
    fingerprint: pairing.fingerprint, expiresAt: pairing.expiresAt, candidates,
  };
  return { link: encodeLink(payload), payload };
}

export function relayOnlyLink(payload) {
  const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return encodeLink({
    ...payload,
    candidates: [{
      type: 'relay', priority: 30, relayUrl: 'wss://relay.example', serverId: 'scratch-relay.example',
      hostEncPubJwk: publicKey.export({ format: 'jwk' }),
    }],
  });
}

export async function redeemPairing(origin, payload) {
  const result = await request(origin, '/api/client-auth/pairing/redeem', {
    method: 'POST',
    data: { pairingId: payload.pairingId, secret: payload.secret, clientLabel: 'scratch', clientKind: 'desktop' },
  });
  assert.equal(result.status, 200, 'Redeem scratch pairing');
  assert.ok(result.body?.clientToken && result.body?.client?.id, 'Incomplete scratch pairing response');
  return result.body;
}
