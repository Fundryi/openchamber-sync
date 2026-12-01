import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const scratch = fileURLToPath(new URL('../../spike/scratch-e2e/', import.meta.url));

export async function request(origin, path, { method = 'GET', cookie, bearer, data, timeout = 22_000 } = {}) {
  const headers = { Accept: 'application/json', Origin: origin };
  if (cookie) headers.Cookie = cookie;
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  if (data !== undefined) headers['Content-Type'] = 'application/json';
  try {
    const response = await fetch(new URL(path, origin), {
      method, headers, body: data === undefined ? undefined : JSON.stringify(data),
      redirect: 'manual', signal: AbortSignal.timeout(timeout),
    });
    const text = await response.text();
    let body;
    try { body = JSON.parse(text); } catch { body = undefined; }
    return { status: response.status, body, headers: response.headers };
  } catch (error) {
    throw new Error(`${method} ${path} on scratch port ${new URL(origin).port}: ${error.message}`, { cause: error });
  }
}

export async function login(origin, runName = '', instance) {
  assert.ok(!runName || /^run-[a-f0-9]{8}$/.test(runName));
  assert.ok(['p', 'q', 'h'].includes(instance), 'Unknown scratch instance');
  const password = (await readFile(join(scratch, runName, instance, 'password.txt'), 'utf8')).trim();
  const response = await request(origin, '/auth/session', { method: 'POST', data: { password } });
  assert.equal(response.status, 200, 'Scratch UI login');
  assert.equal(response.body?.authenticated, true);
  const cookies = response.headers.getSetCookie()
    .map((value) => value.split(';', 1)[0])
    .filter((value) => /^oc_ui_session(?:_[^=]+)?=/.test(value));
  assert.ok(cookies.length, 'Scratch UI cookie missing');
  return cookies.join('; ');
}
