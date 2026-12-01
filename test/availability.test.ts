import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createAvailability } from '../src/service/availability.ts';
import type { Target } from '../src/service/reader.ts';

const SECRET_BEARER = 'bearer-must-not-leak';
const linked: Target = { id: '00000000000000a1', name: 'Server', url: 'http://server.test', bearer: SECRET_BEARER };

const payloads: Record<string, unknown[]> = {
  model: [
    { id: 'big-pickle', modelID: 'big-pickle', providerID: 'opencode', variants: [], enabled: true },
    { id: 'gpt-y', modelID: 'gpt-y-2025', providerID: 'openai', variants: [], enabled: false },
    { id: 'gpt-y-2025', modelID: 'gpt-y-next', providerID: 'openai', variants: [], enabled: true },
    { id: 'zen-nano', modelID: 'nano', providerID: 'zen', variants: [], enabled: true },
    { id: 'gpt-x', modelID: 'gpt-x', providerID: 'openai', variants: [{ id: 'low' }, { id: 'high' }], enabled: true },
    { id: 'gpt-off', modelID: 'gpt-off', providerID: 'openai', variants: [], enabled: false },
  ],
  provider: [{ id: 'opencode' }, { id: 'openai' }],
  agent: [{ id: 'build', name: 'Build' }, { id: 'plan', name: 'Plan' }],
};

const fakeFetch = (calls: string[], failing: string[] = []): typeof fetch => async (input) => {
  const url = new URL(String(input));
  calls.push(url.pathname + url.search);
  const kind = url.pathname.split('/').pop()!;
  if (failing.includes(kind)) return new Response('nope', { status: 503 });
  return Response.json({ location: { directory: '/x' }, data: payloads[kind] });
};

const theme = (id: string) => ({
  metadata: { id, name: 'Mine', variant: 'dark' },
  colors: {
    primary: { base: '#111111' },
    surface: { background: '#000', foreground: '#fff', muted: '#222', mutedForeground: '#aaa', elevated: '#333' },
    interactive: { border: '#444' },
    status: { error: '#f00', warning: '#ff0', success: '#0f0', info: '#00f' },
    syntax: { base: { keyword: '#1', string: '#2', number: '#3', function: '#4', variable: '#5', type: '#6', comment: '#7', operator: '#8' } },
  },
});

test('default-model group: missing or turned-off items block, variants checked only when listed, failed calls stay unknown', async () => {
  const calls: string[] = [];
  const { check } = createAvailability({ fetch: fakeFetch(calls) });

  assert.deepEqual(await check('defaultModel', { defaultModel: 'openai/gpt-x', defaultVariant: 'high', defaultAgent: 'build' }, linked), { supported: true });
  assert.deepEqual(await check('defaultModel', { defaultModel: 'opencode/big-pickle', defaultVariant: 'max' }, linked), { supported: true });
  assert.deepEqual(await check('defaultModel', { defaultModel: 'openai/gpt-x', defaultVariant: 'max', defaultAgent: 'Build' }, linked), {
    supported: true,
    blocked: 'variant "max" of model "openai/gpt-x" is not available on Server; agent "Build" is not available on Server',
  });
  assert.deepEqual(await check('accountSwitchProviders', { accountSwitchProviders: ['openai', 'anthropic'] }, linked), {
    supported: true,
    blocked: 'provider "anthropic" is not available on Server',
  });
  assert.deepEqual(await check('smallModel', { smallModelUseDefault: false, smallModelOverride: 'openai/gpt-off' }, linked), {
    supported: true,
    blocked: 'model "openai/gpt-off" is turned off on Server',
  });
  assert.deepEqual(await check('fallbackModel', { fallbackModel: 'big-pickle' }, linked), { supported: true, unknown: 'cannot check model "big-pickle": it names no provider' });
  assert.equal(calls.filter((call) => call.startsWith('/api/model')).length, 1);
  assert.ok(calls.includes('/api/model?types=chat&types=image'));

  const failing = createAvailability({ fetch: fakeFetch([], ['agent']) });
  assert.deepEqual(await failing.check('defaultModel', { defaultModel: 'openai/gpt-x', defaultAgent: 'build' }, linked), {
    supported: true,
    unknown: 'cannot check agent "build": GET /api/agent on Server answered 503',
  });
  assert.deepEqual(await failing.check('defaultModel', { defaultModel: 'openai/none', defaultAgent: 'build' }, linked), {
    supported: true,
    blocked: 'model "openai/none" is not available on Server',
  });
});

test('units and keys outside the catalog are not supported', async () => {
  const { check } = createAvailability({ fetch: fakeFetch([]) });
  assert.deepEqual(await check('futureKey', { futureKey: 1 }, linked), { supported: false });
  assert.deepEqual(await check('defaultModel', { defaultModel: 'a/b', futureVariant: 'x' }, linked), { supported: false });
});


test('review 1: transport and parse failures give fixed messages without server text, url or bearer', async () => {
  const echo: typeof fetch = async (_input, init) => new Response(`echo ${JSON.stringify(init?.headers)} http://server.test`, { status: 200 });
  const echoError: typeof fetch = async (_input, init) => new Response(`echo ${JSON.stringify(init?.headers)}`, { status: 500 });
  const thrower: typeof fetch = async (input, init) => { throw new Error(`failed ${String(input)} ${JSON.stringify(init?.headers)}`); };
  const results = [];
  for (const doFetch of [echo, echoError, thrower]) {
    results.push(await createAvailability({ fetch: doFetch }).check('defaultModel', { defaultModel: 'openai/gpt-x', defaultAgent: 'build' }, linked));
  }
  assert.deepEqual(results.map((result) => result.unknown), [
    'cannot check model "openai/gpt-x": GET /api/model on Server did not return JSON; cannot check agent "build": GET /api/agent on Server did not return JSON',
    'cannot check model "openai/gpt-x": GET /api/model on Server answered 500; cannot check agent "build": GET /api/agent on Server answered 500',
    'cannot check model "openai/gpt-x": GET /api/model on Server could not be reached; cannot check agent "build": GET /api/agent on Server could not be reached',
  ]);
  for (const result of results) assert.ok(!JSON.stringify(result).includes(SECRET_BEARER) && !JSON.stringify(result).includes('server.test'));
});

test('review 2: Auto is always available; models match by id first, then modelID', async () => {
  const calls: string[] = [];
  const { check } = createAvailability({ fetch: fakeFetch(calls) });
  assert.deepEqual(await check('defaultModel', { defaultModel: 'openchamber/auto' }, linked), { supported: true });
  assert.deepEqual(await check('chatsDefaultModel', { chatsDefaultModel: 'openchamber/auto', chatsDefaultAgent: 'plan' }, linked), { supported: true });
  assert.deepEqual(await check('fallbackModel', { fallbackModel: 'openai/gpt-y-2025' }, linked), { supported: true });
  assert.deepEqual(await check('fallbackModel', { fallbackModel: 'openai/gpt-y-next' }, linked), { supported: true });
  assert.deepEqual(await check('fallbackModel', { fallbackModel: 'openai/gpt-y' }, linked), { supported: true, blocked: 'model "openai/gpt-y" is turned off on Server' });
});

test('review 3: a bare zenModel resolves to the zen provider; the qualified form still works', async () => {
  const { check } = createAvailability({ fetch: fakeFetch([]) });
  assert.deepEqual(await check('zenModel', { zenModel: 'nano' }, linked), { supported: true });
  assert.deepEqual(await check('zenModel', { zenModel: 'zen/zen-nano' }, linked), { supported: true });
  assert.deepEqual(await check('zenModel', { zenModel: 'opencode/big-pickle' }, linked), { supported: true });
  assert.deepEqual(await check('zenModel', { zenModel: 'big-pickle' }, linked), { supported: true, blocked: 'model "zen/big-pickle" is not available on Server' });
});

test('review 4: a malformed envelope or entry that prevents proving absence gives unknown', async () => {
  const serving = (body: unknown): typeof fetch => async () => Response.json(body);
  const valid = payloads.model!;
  const check = (body: unknown, model: string) => createAvailability({ fetch: serving(body) }).check('fallbackModel', { fallbackModel: model }, linked);
  assert.deepEqual(await check({ data: valid }, 'openai/gpt-x'), { supported: true, unknown: 'cannot check model "openai/gpt-x": GET /api/model on Server returned an unexpected shape' });
  assert.deepEqual(await check({ location: { directory: '/x' }, data: {} }, 'openai/gpt-x'), { supported: true, unknown: 'cannot check model "openai/gpt-x": GET /api/model on Server returned an unexpected shape' });
  const withBroken = { location: { directory: '/x' }, data: [...valid, { modelID: 'new', providerID: 'openai', variants: [], enabled: true }] };
  assert.deepEqual(await check(withBroken, 'openai/new'), { supported: true, unknown: 'cannot check model "openai/new": the list from Server has malformed entries' });
  assert.deepEqual(await check(withBroken, 'openai/gpt-x'), { supported: true });
  assert.deepEqual(await check({ location: {}, data: [] }, 'openai/gpt-x'), { supported: true, unknown: 'cannot check model "openai/gpt-x": GET /api/model on Server returned an unexpected shape' });
  assert.deepEqual(await check({ location: { directory: '' }, data: [] }, 'openai/gpt-x'), { supported: true, unknown: 'cannot check model "openai/gpt-x": GET /api/model on Server returned an unexpected shape' });
  const agents = createAvailability({ fetch: serving({ location: { directory: '/x' }, data: [{ id: 'build' }, { name: 'Review' }] }) });
  assert.deepEqual(await agents.check('defaultModel', { defaultAgent: 'review' }, linked), { supported: true, unknown: 'cannot check agent "review": the list from Server has malformed entries' });
});

test('re-review 4: a valid match decides; a malformed row only makes an otherwise absent model unknown', async () => {
  const serving = (data: unknown[]): typeof fetch => async () => Response.json({ location: { directory: '/x' }, data });
  const check = (data: unknown[], model: string, variant?: string) => createAvailability({ fetch: serving(data) })
    .check('fallbackModel', variant === undefined ? { fallbackModel: model } : { fallbackModel: model, fallbackVariant: variant }, linked);
  const unprovable = (model: string) => ({ supported: true, unknown: `cannot check model "${model}": the list from Server has malformed entries` });
  const brokenExact = { id: 'gpt-z', modelID: 'gpt-z', providerID: 'openai', variants: [] };
  const offByModelID = { id: 'gpt-z-old', modelID: 'gpt-z', providerID: 'openai', variants: [], enabled: false };
  const good = { id: 'gpt-x', modelID: 'gpt-x', providerID: 'openai', variants: [{ id: 'low' }], enabled: true };
  const off = { id: 'gpt-off', modelID: 'gpt-off', providerID: 'openai', variants: [], enabled: false };
  const noProvider = { id: 'other', modelID: 'other', variants: [], enabled: true };
  const otherProvider = { id: 'x', providerID: 'anthropic' };

  assert.deepEqual(await check([offByModelID, brokenExact], 'openai/gpt-z'), unprovable('openai/gpt-z'));
  assert.deepEqual(await check([good, brokenExact], 'openai/gpt-x'), { supported: true });
  assert.deepEqual(await check([brokenExact, good], 'openai/gpt-x'), { supported: true });
  assert.deepEqual(await check([{ modelID: 'gpt-x', providerID: 'openai' }, good], 'openai/gpt-x'), { supported: true });
  assert.deepEqual(await check([{ modelID: 'gpt-off', providerID: 'openai' }, off], 'openai/gpt-off'), { supported: true, blocked: 'model "openai/gpt-off" is turned off on Server' });
  assert.deepEqual(await check([off, brokenExact], 'openai/gpt-off'), { supported: true, blocked: 'model "openai/gpt-off" is turned off on Server' });
  assert.deepEqual(await check([good, brokenExact], 'openai/gpt-x', 'max'), { supported: true, blocked: 'variant "max" of model "openai/gpt-x" is not available on Server' });
  assert.deepEqual(await check([good, brokenExact], 'openai/none'), unprovable('openai/none'));
  assert.deepEqual(await check([good, noProvider], 'openai/none'), unprovable('openai/none'));
  assert.deepEqual(await check([off, otherProvider], 'openai/gpt-off'), { supported: true, blocked: 'model "openai/gpt-off" is turned off on Server' });
  assert.deepEqual(await check([good, otherProvider], 'openai/none'), { supported: true, blocked: 'model "openai/none" is not available on Server' });
});

test('a malformed modelID match does not mask a later valid modelID match', async () => {
  const { check } = createAvailability({
    fetch: async () => Response.json({
      location: { directory: '/x' },
      data: [
        { modelID: 'gpt-x', providerID: 'openai', variants: [], enabled: true },
        { id: 'gpt-x-current', modelID: 'gpt-x', providerID: 'openai', variants: [], enabled: true },
      ],
    }),
  });
  assert.deepEqual(await check('fallbackModel', { fallbackModel: 'openai/gpt-x' }, linked), { supported: true });
});

test('themes: built-in ids and aliases pass, custom ids come from the target\'s theme list, and a bad list stays unknown', async () => {
  const calls: string[] = [];
  const serving = (body: unknown, status = 200): typeof fetch => async (input) => {
    calls.push(new URL(String(input)).pathname);
    return Response.json(body, { status });
  };
  const half = theme('half');
  delete (half.colors.status as Record<string, string>).info;
  const { check } = createAvailability({ fetch: serving({ themes: [theme('imported-vscode-abc')] }) });
  assert.deepEqual(await check('theme@web', { darkThemeId: 'imported-vscode-abc', lightThemeId: 'app-light', useSystemTheme: true }, linked), { supported: true });
  assert.deepEqual(await check('theme', { darkThemeId: 'half', lightThemeId: 'catppuccin-light' }, linked), { supported: true, blocked: 'theme "half" is not installed on Server' });
  assert.deepEqual(calls, ['/api/config/themes']);
  const broken = createAvailability({ fetch: serving({ themes: [half] }) });
  assert.deepEqual(await broken.check('theme', { darkThemeId: 'gone' }, linked), { supported: true, unknown: 'cannot check theme "gone": the theme list from Server has malformed entries' });
  const down = createAvailability({ fetch: serving({}, 503) });
  assert.deepEqual(await down.check('theme', { darkThemeId: 'gone' }, linked), { supported: true, unknown: 'cannot check theme "gone": GET /api/config/themes on Server answered 503' });
});

test('lists are cached per machine and saved access, and forget drops one machine\'s lists', async () => {
  const seen: string[] = [];
  const perBearer: typeof fetch = async (_input, init) => {
    const bearer = JSON.stringify(init?.headers).includes('"Bearer A"') ? 'A' : 'B';
    seen.push(bearer);
    const data = bearer === 'A' ? payloads.model : payloads.model!.filter((entry) => (entry as { id: string }).id !== 'gpt-x');
    return Response.json({ location: { directory: '/x' }, data });
  };
  const { check, forget } = createAvailability({ fetch: perBearer, now: () => 0 });
  const a: Target = { ...linked, bearer: 'A' };
  const b: Target = { ...linked, bearer: 'B' };
  const other: Target = { ...linked, id: '00000000000000b2', name: 'Laptop', bearer: 'A' };
  assert.deepEqual(await check('fallbackModel', { fallbackModel: 'openai/gpt-x' }, a), { supported: true });
  assert.deepEqual(await check('fallbackModel', { fallbackModel: 'openai/gpt-x' }, b), { supported: true, blocked: 'model "openai/gpt-x" is not available on Server' });
  assert.deepEqual(await check('fallbackModel', { fallbackModel: 'openai/gpt-x' }, a), { supported: true });
  assert.deepEqual(await check('fallbackModel', { fallbackModel: 'openai/gpt-x' }, other), { supported: true });
  forget(a.id);
  assert.deepEqual(await check('fallbackModel', { fallbackModel: 'openai/gpt-x' }, a), { supported: true });
  assert.deepEqual(await check('fallbackModel', { fallbackModel: 'openai/gpt-x' }, other), { supported: true });
  assert.deepEqual(seen, ['A', 'B', 'A', 'A']);
});
