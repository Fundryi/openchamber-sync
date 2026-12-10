import assert from 'node:assert/strict';
import { test } from 'node:test';
import { APPLY_MAX_BYTES, APPLY_MAX_ITEMS, applyBatches, createClient, tabOf } from '../src/panel/client.ts';
import type { Request } from '../src/panel/client.ts';
import { applyNotices, applyTo, bundleFix, fixItem, cardOrder, columns, copyText, splitSlots, valueAt, windowsOf, bundleApply, bundleTake, bundlesOf, diffOf, historyText, linesOf, machineBundles, parentDefault, takeFrom, targets, uniqueItems, visibleBundles } from '../src/panel/model.ts';
import { draft, leaveAdd, takeLink } from '../src/panel/draft.ts';
import { chooseFocus } from '../src/panel/focus.ts';
import { connectionLine, FORCE_CONFIRM, RESET_LABEL, machineProblem, statusWord, PLAIN_HTTP_NOTE, plainText, rowsName, viewNote, viewsLabel } from '../src/panel/words.ts';
import type { ApplyItem, Difference, Row, State } from '../src/panel/types.ts';

const hash = (letter: string): string => letter.repeat(64);
const difference = (machineId: string, state: Difference['state'], since = 10): Difference => ({ machineId, state, since, changedOn: 'parent' });
const row = (over: Partial<Row> & Pick<Row, 'id'>): Row => ({ category: 'look', keys: [over.id.split('@')[0]!], view: 'all', reloadOnly: false, values: {}, differences: [], ...over });

const fake = (): State => ({
  machines: [
    { id: 'server', name: 'Server', online: true, isParent: true, source: 'app', thisMachine: false, copy: 'ready' },
    { id: 'pc', name: 'Office PC', online: true, isParent: false, source: 'app', thisMachine: true, copy: 'ready' },
    { id: 'laptop', name: 'Laptop', online: true, isParent: false, source: 'link', thisMachine: false, copy: 'ready' },
    { id: 'away', name: 'Tablet', online: false, isParent: false, error: 'not reachable', source: 'link', thisMachine: false, copy: 'ready' },
  ],
  appConnections: [],
  hiddenConnections: [],
  received: [],
  separateWindows: false,
  parentId: 'server',
  categories: [{ id: 'theme', label: 'Theme', defaultOn: true }, { id: 'look', label: 'Look', defaultOn: true }, { id: 'personal', label: 'Personal text', defaultOn: false }],
  follow: {},
  rows: [
    row({ id: 'uiFont', values: { server: { value: { uiFont: 'inter' }, hash: hash('a') }, pc: { value: { uiFont: 'inter' }, hash: hash('a') }, laptop: { value: { uiFont: 'inter' }, hash: hash('a') } } }),
    row({
      id: 'fontSize@desktop',
      view: 'desktop',
      values: { server: { value: { fontSize: 110 }, hash: hash('b') }, pc: { value: { fontSize: 100 }, hash: hash('c') }, laptop: { value: null, hash: hash('d') } },
      differences: [difference('pc', 'differs', 50), difference('laptop', 'didNotStick')],
    }),
    row({
      id: 'theme@mobile',
      category: 'theme',
      view: 'mobile',
      keys: ['useSystemTheme', 'lightThemeId', 'darkThemeId', 'themeId'],
      values: {
        server: { value: { useSystemTheme: false, lightThemeId: 'flexoki-light', darkThemeId: 'midnight', themeId: 'midnight' }, hash: hash('e') },
        pc: { value: { useSystemTheme: false, lightThemeId: 'flexoki-light', darkThemeId: 'github-dark', themeId: 'github-dark' }, hash: hash('f') },
        laptop: { value: { useSystemTheme: false, lightThemeId: 'flexoki-light', darkThemeId: 'midnight', themeId: 'midnight' }, hash: hash('e') },
      },
      differences: [{ ...difference('pc', 'blocked'), reason: 'theme "midnight" is not installed there' }],
    }),
    row({
      id: 'cornerRadius',
      values: { server: { value: null, hash: hash('0') }, pc: { value: { cornerRadius: 12 }, hash: hash('1') }, laptop: { value: { cornerRadius: 8 }, hash: hash('2') } },
      differences: [{ ...difference('pc', 'blocked'), reason: 'cornerRadius uses the default on the parent. Version 1 cannot reset a setting to its default.' }, difference('laptop', 'keepDifferent')],
    }),
    ...(['desktop', 'web', 'mobile'] as const).map((view, index) => row({
      id: `padding@${view}`,
      group: 'padding@desktop+web+mobile',
      view,
      values: { server: { value: { padding: 120 }, hash: hash(`${index + 5}`) }, pc: { value: { padding: 100 }, hash: hash(`${index + 7}`) }, laptop: { value: { padding: 120 }, hash: hash(`${index + 5}`) } },
      differences: [difference('pc', 'differs')],
    })),
    row({ id: 'globalBehaviorPrompt', category: 'personal', values: { server: { value: { globalBehaviorPrompt: 'short' }, hash: hash('3') }, pc: { value: null, hash: hash('4') } }, differences: [difference('pc', 'notFollowed')] }),
  ],
  counts: { differences: 5, new: 1 },
  lastSeenAt: 20,
  history: [],
  notices: [],
});

const rowOf = (state: State, id: string): Row => state.rows.find((entry) => entry.id === id)!;
const bundleOf = (state: State, key: string) => bundlesOf(state.rows).find((bundle) => bundle.key === key)!;

test('an apply item carries the row id and both hashes of the row as shown, and only where a copy is possible', () => {
  const state = fake();
  const font = rowOf(state, 'fontSize@desktop');
  assert.deepEqual(applyTo(state, font, diffOf(font, 'pc')!), { rowId: 'fontSize@desktop', from: 'server', to: 'pc', fromHash: hash('b'), toHash: hash('c') });
  assert.deepEqual(takeFrom(state, font, diffOf(font, 'pc')!), { rowId: 'fontSize@desktop', from: 'pc', to: 'server', fromHash: hash('c'), toHash: hash('b') });
  assert.deepEqual(targets(state, bundleOf(state, 'fontSize@desktop')).map((item) => item.to), ['pc', 'laptop']);
  assert.equal(takeFrom(state, font, diffOf(font, 'laptop')!), undefined);

  const theme = rowOf(state, 'theme@mobile');
  assert.equal(applyTo(state, theme, diffOf(theme, 'pc')!), undefined);
  assert.equal(takeFrom(state, theme, diffOf(theme, 'pc')!)?.to, 'server');

  const radius = rowOf(state, 'cornerRadius');
  assert.equal(applyTo(state, radius, diffOf(radius, 'pc')!), undefined);
  assert.equal(takeFrom(state, radius, diffOf(radius, 'pc')!)?.fromHash, hash('1'));
  assert.deepEqual(targets(state, bundleOf(state, 'cornerRadius')), []);
  assert.equal(parentDefault(state, radius, 'pc'), 'The parent uses the default here. A default cannot be copied.');
  assert.equal(parentDefault(state, theme, 'pc'), undefined);
  assert.equal(takeFrom(state, radius, diffOf(radius, 'laptop')!), undefined);

  assert.deepEqual(targets({ ...state, parentId: undefined }, bundleOf(state, 'fontSize@desktop')), []);
});

test('the default list holds only rows that need a decision, new ones first, and a group shows only the keys that differ', () => {
  const state = fake();
  assert.deepEqual(visibleBundles(state, false).map((entry) => entry.key), ['theme@mobile', 'fontSize@desktop', 'cornerRadius', 'padding@desktop+web+mobile']);
  assert.equal(visibleBundles(state, true).length, state.rows.length - 2);
  assert.deepEqual(machineBundles(state, 'laptop').decide.map((entry) => entry.key), ['fontSize@desktop']);
  assert.deepEqual(machineBundles(state, 'laptop').quiet.map((entry) => entry.key), ['cornerRadius']);
  assert.deepEqual(linesOf(rowOf(state, 'theme@mobile')), { group: true, lines: [{ key: 'darkThemeId', label: 'Dark theme' }] });
  assert.deepEqual(linesOf(rowOf(state, 'uiFont')), { group: false, lines: [{ key: 'uiFont', label: 'UI font' }] });
});

test('a group of views is one row whose actions carry every view with its own row id and hashes', () => {
  const state = fake();
  const padding = bundleOf(state, 'padding@desktop+web+mobile');
  assert.deepEqual(padding.rows.map((entry) => entry.id), ['padding@desktop', 'padding@web', 'padding@mobile']);
  assert.equal(rowsName(padding.rows), 'Padding (All views)');
  assert.equal(viewsLabel(['web', 'desktop']), 'Desktop app and browser');
  assert.equal(viewsLabel(['mobile', 'web']), 'Browser and phone');
  assert.equal(viewsLabel(['desktop', 'mobile']), 'Desktop app and phone');
  assert.equal(viewsLabel(['mobile']), 'Phone');
  assert.equal(viewsLabel(['all']), 'All views');
  assert.equal(viewNote(['web']), 'Browser only: the desktop app and phone keep their own value.');
  assert.equal(viewNote(['mobile', 'desktop']), 'Desktop app and phone: the browser keeps its own value.');
  assert.equal(viewNote(['desktop', 'web', 'mobile']), 'All views');
  assert.equal(viewNote(['all']), 'All views');
  assert.equal(viewNote(['computer'], false), 'Desktop app and browser windows. Phones have their own row.');
  assert.equal(viewNote(['mobile'], false), 'Phone windows only.');
  assert.equal(viewNote(['mobile'], true), 'Phone only: the desktop app and browser keep their own value.');
  assert.equal(viewNote(['computer', 'mobile'], false), 'All views');
  const slotted = (desktop: number, web: number): Row => row({ id: 'fontSize@computer', view: 'computer', values: { pc: { value: { fontSize: desktop }, hash: hash('z'), slots: { desktop: { value: { fontSize: desktop }, hash: hash(String(desktop % 10)) }, web: { value: { fontSize: web }, hash: hash(String(web % 10)) } } } } });
  assert.equal(splitSlots(slotted(100, 100), 'pc'), false);
  assert.equal(splitSlots(slotted(100, 105), 'pc'), true);
  assert.equal(valueAt(slotted(100, 105), 'pc', 'fontSize', 'web'), 105);
  assert.equal(valueAt(slotted(100, 105), 'pc', 'fontSize'), 100);
  assert.deepEqual(bundleApply(state, padding, 'pc'), [
    { rowId: 'padding@desktop', from: 'server', to: 'pc', fromHash: hash('5'), toHash: hash('7') },
    { rowId: 'padding@web', from: 'server', to: 'pc', fromHash: hash('6'), toHash: hash('8') },
    { rowId: 'padding@mobile', from: 'server', to: 'pc', fromHash: hash('7'), toHash: hash('9') },
  ]);
  assert.deepEqual(bundleTake(state, padding, 'pc').map((item) => [item.rowId, item.from, item.to, item.fromHash]), [['padding@desktop', 'pc', 'server', hash('7')], ['padding@web', 'pc', 'server', hash('8')], ['padding@mobile', 'pc', 'server', hash('9')]]);
  assert.deepEqual(bundleApply(state, padding, 'laptop'), []);
  assert.equal(targets(state, padding).length, 3);

  const results = bundleApply(state, padding, 'pc').map((item) => ({ rowId: item.rowId, to: item.to, result: 'applied' as const, signal: 'seen' as const }));
  assert.deepEqual(applyNotices({ sent: bundleApply(state, padding, 'pc'), results, unknown: [], unsent: [] }, state), [{ tone: 'success', title: 'Copied to Office PC (all windows). Open windows there updated.', body: 'Padding (All views).' }]);
  const split = applyNotices({ sent: bundleApply(state, padding, 'pc'), results: [results[0]!, results[1]!, { rowId: 'padding@mobile', to: 'pc', result: 'stale' }], unknown: [], unsent: [] }, state);
  assert.deepEqual(split.map((notice) => notice.title), ['Changed meanwhile, not copied', 'Copied to Office PC (desktop app and browser). Open windows there updated.']);
  assert.equal(split[1]!.body, 'Padding (Desktop app and browser).');
  assert.match(split[0]!.body ?? '', /^Padding \(Phone\) → Office PC\./);
});

test('this machine comes first, then the parent, and every copy arrow points from the source to the target on screen', () => {
  const state = fake();
  assert.deepEqual(columns(state).map((machine) => machine.id), ['pc', 'server', 'laptop', 'away']);
  const table = columns(state).map((machine) => machine.id);
  assert.deepEqual(copyText(state, table, 'server', 'pc'), { label: 'Copy Office PC ← Server', name: 'Copy Server → Office PC' });
  assert.deepEqual(copyText(state, table, 'pc', 'server'), { label: 'Copy Office PC → Server', name: 'Copy Office PC → Server' });
  assert.deepEqual(copyText(state, table, 'server', 'laptop', 'Copy again'), { label: 'Copy again Server → Laptop', name: 'Copy again Server → Laptop' });
  assert.deepEqual(copyText(state, table, 'laptop', 'server'), { label: 'Copy Server ← Laptop', name: 'Copy Laptop → Server' });
  assert.deepEqual(cardOrder(state, 'pc'), ['pc', 'server']);
  assert.deepEqual(cardOrder(state, 'laptop'), ['laptop', 'server']);
  const pcParent = { ...state, parentId: 'pc' };
  assert.deepEqual(columns(pcParent).map((machine) => machine.id), ['pc', 'server', 'laptop', 'away']);
  assert.deepEqual(cardOrder(pcParent, 'laptop'), ['pc', 'laptop']);
  assert.deepEqual(copyText(pcParent, cardOrder(pcParent, 'laptop'), 'pc', 'laptop'), { label: 'Copy Office PC → Laptop', name: 'Copy Office PC → Laptop' });
  assert.deepEqual(copyText(pcParent, cardOrder(pcParent, 'laptop'), 'laptop', 'pc'), { label: 'Copy Office PC ← Laptop', name: 'Copy Laptop → Office PC' });
});

test('a blocked row with a fix carries its mode and never joins the bulk copy; one without a fix stays blocked', () => {
  const state = fake();
  const corner = rowOf(state, 'cornerRadius');
  const theme = rowOf(state, 'theme@mobile');
  corner.differences = [{ ...corner.differences[0]!, fix: 'reset' }, corner.differences[1]!];
  theme.differences = [{ ...theme.differences[0]!, fix: 'force' }];
  assert.deepEqual(fixItem(state, corner, corner.differences[0]!), { rowId: 'cornerRadius', from: 'server', to: 'pc', fromHash: hash('0'), toHash: hash('1'), mode: 'reset' });
  assert.deepEqual(fixItem(state, theme, theme.differences[0]!), { rowId: 'theme@mobile', from: 'server', to: 'pc', fromHash: hash('e'), toHash: hash('f'), mode: 'force' });
  assert.equal(fixItem(state, corner, { ...corner.differences[0]!, fix: 'force' }), undefined);
  assert.equal(fixItem(state, corner, { ...corner.differences[0]!, fix: undefined }), undefined);
  assert.equal(fixItem(state, corner, corner.differences[1]!), undefined);
  assert.deepEqual(bundleFix(state, bundleOf(state, 'theme@mobile'), 'pc')?.fix, 'force');
  assert.equal(bundleFix(state, bundleOf(state, 'theme@mobile'), 'laptop'), undefined);
  assert.deepEqual(targets(state, bundleOf(state, 'cornerRadius')), []);
  assert.deepEqual(targets(state, bundleOf(state, 'theme@mobile')), []);
  assert.equal(RESET_LABEL('Office PC'), 'Reset Office PC to default');
  const reset = fixItem(state, corner, corner.differences[0]!)!;
  assert.deepEqual(applyNotices({ sent: [reset], results: [{ rowId: 'cornerRadius', to: 'pc', result: 'applied', signal: 'seen' }], unknown: [], unsent: [] }, state), [{ tone: 'success', title: "Reset Corner radius (All views) to OpenChamber's default on Office PC.", body: 'Open windows there updated.' }]);
  const two = [reset, { ...reset, rowId: 'uiFont' }];
  assert.deepEqual(applyNotices({ sent: two, results: two.map((item) => ({ rowId: item.rowId, to: 'pc', result: 'applied' as const, signal: 'notSeen' as const })), unknown: [], unsent: [] }, state), [{ tone: 'warning', title: "Reset 2 settings to OpenChamber's default on Office PC.", body: "Corner radius (All views); UI font (All views). Its open windows didn't get the signal. Reload them there." }]);
  const forced = fixItem(state, theme, theme.differences[0]!)!;
  assert.equal(applyNotices({ sent: [forced], results: [{ rowId: 'theme@mobile', to: 'pc', result: 'applied', signal: 'seen' }], unknown: [], unsent: [] }, state)[0]!.title, 'Copied to Office PC (phone). Open windows there updated.');
  assert.equal(FORCE_CONFIRM('the theme "midnight" is not installed on Office PC.', 'Office PC'), 'The theme "midnight" is not installed on Office PC. Office PC may not be able to use it. Copy it anyway?');
});

test('apply calls stay within 200 items and the byte cap, in order and complete', () => {
  const items: ApplyItem[] = Array.from({ length: 650 }, (_, index) => ({ rowId: `sidebarShowSubagentSessions${index}@desktop`, from: 'm'.repeat(36), to: 'n'.repeat(36), fromHash: hash('a'), toHash: hash('b') }));
  const batches = applyBatches(items);
  assert.deepEqual(batches.flat(), items);
  assert.ok(batches.length > 3);
  for (const batch of batches) {
    assert.ok(batch.length <= APPLY_MAX_ITEMS);
    assert.ok(JSON.stringify({ items: batch }).length <= APPLY_MAX_BYTES);
  }
  assert.deepEqual(applyBatches([]), []);
  assert.deepEqual(uniqueItems([items[0]!, items[1]!, { ...items[0]! }]), [items[0], items[1]]);
});

test('apply feedback names every outcome on its own and never reports success for what was not applied', () => {
  const state = fake();
  const item = (rowId: string, to: string): ApplyItem => ({ rowId, from: 'server', to, fromHash: hash('a'), toHash: hash('b') });
  const sent = [item('fontSize@desktop', 'pc'), item('fontSize@desktop', 'laptop'), item('uiFont', 'pc'), item('theme@mobile', 'pc'), item('cornerRadius', 'away'), item('uiFont', 'laptop')];
  const notices = applyNotices({
    sent,
    results: [
      { rowId: 'fontSize@desktop', to: 'pc', result: 'applied', signal: 'seen' },
      { rowId: 'fontSize@desktop', to: 'laptop', result: 'stale' },
      { rowId: 'uiFont', to: 'pc', result: 'failed', text: 'The machine refused the value.' },
      { rowId: 'theme@mobile', to: 'pc', result: 'blocked', text: 'theme "midnight" is not installed there' },
      { rowId: 'cornerRadius', to: 'away', result: 'offline' },
    ],
    unknown: [item('globalBehaviorPrompt', 'pc')],
    unsent: [item('cornerRadius', 'pc')],
    failure: 'Settings Sync did not answer in time.',
  }, state);

  const applied = notices.filter((notice) => notice.tone === 'success');
  assert.equal(applied.length, 1);
  assert.equal(applied[0]!.title, 'Copied to Office PC (desktop app). Open windows there updated.');
  assert.equal(applied[0]!.body, 'Font size (Desktop app).');
  const text = (title: RegExp): string => notices.find((notice) => title.test(notice.title))?.body ?? '';
  assert.match(text(/^Changed meanwhile/), /Font size \(Desktop app\) → Laptop\..*copy again/);
  assert.match(text(/^2 failed/), /UI font \(All views\) → Office PC: The machine refused the value; UI font \(All views\) → Laptop: no answer for this one\./);
  assert.match(text(/^Blocked/), /Theme \(Phone\) → Office PC: theme "midnight" is not installed there\./);
  assert.match(text(/^Machine offline/), /Corner radius \(All views\) → Tablet\./);
  assert.match(text(/^No answer, maybe copied/), /Global behavior prompt \(All views\) → Office PC\. Settings Sync did not answer in time\./);
  assert.match(text(/^Not copied/), /Corner radius \(All views\) → Office PC\./);
  assert.equal(notices.length, 7);
  assert.equal(notices.at(-1), applied[0]);

  const signals = applyNotices({ sent: [...sent.slice(0, 2), item('uiFont', 'pc'), item('padding@web', 'away')], results: [
    { rowId: 'fontSize@desktop', to: 'pc', result: 'applied', signal: 'seen' },
    { rowId: 'uiFont', to: 'pc', result: 'applied', signal: 'seen' },
    { rowId: 'fontSize@desktop', to: 'laptop', result: 'applied', signal: 'notSeen' },
    { rowId: 'padding@web', to: 'away', result: 'applied' },
  ], unknown: [], unsent: [] }, state);
  assert.deepEqual(signals, [
    { tone: 'warning', title: "Laptop (desktop app) has the new value, but its open windows didn't get the signal. Reload them there.", body: 'Font size (Desktop app).' },
    { tone: 'info', title: "Copied to Tablet (browser). Couldn't check its open windows; reload them if the change doesn't show.", body: 'Padding (Browser).' },
    { tone: 'success', title: 'Copied to Office PC (all windows). Open windows there updated.', body: 'Font size (Desktop app); UI font (All views).' },
  ]);
  const computer = applyNotices({ sent: [item('fontSize@computer', 'pc')], results: [{ rowId: 'fontSize@computer', to: 'pc', result: 'applied', signal: 'seen' }], unknown: [], unsent: [] }, state);
  assert.deepEqual(computer, [{ tone: 'success', title: 'Copied to Office PC (desktop app and browser). Open windows there updated.', body: 'Font size (Desktop app and browser).' }]);
  assert.equal(windowsOf(['fontSize@computer', 'fontSize@mobile']), 'all windows');
  assert.equal(windowsOf(['fontSize@mobile']), 'phone');
  assert.ok(!JSON.stringify(signals).includes('Appl'));
});

test('the client reads a refusal at HTTP 200 as a failure with the service text, and an apply answer without results as unknown', async () => {
  const answers: Record<string, { status: number; body: unknown }> = {
    'POST /machines/add': { status: 200, body: { ok: false, code: 'relayOnly', text: 'This link only works through the relay.' } },
    'POST /parent': { status: 200, body: { ok: true, state: fake() } },
    'GET /state': { status: 200, body: fake() },
    'POST /apply': { status: 200, body: { ok: true, state: fake() } },
    'POST /seen': { status: 400, body: { ok: false, code: 'invalid', text: 'Malformed request.' } },
  };
  const calls: string[] = [];
  const request: Request = async ({ method, path, body }) => {
    calls.push(`${method} ${path} ${body ?? ''}`);
    if (path === '/refresh') throw Object.assign(new Error('timeout'), { code: 'HOST_TIMEOUT' });
    const answer = answers[`${method} ${path}`]!;
    return { status: answer.status, body: JSON.stringify(answer.body) };
  };
  const client = createClient(request);

  assert.deepEqual(await client.add('openchamber://connect?v=2&p=x', ''), { ok: false, code: 'relayOnly', message: 'This link only works through the relay.', lost: false });
  assert.equal(calls[0], 'POST /machines/add {"link":"openchamber://connect?v=2&p=x"}');
  const parent = await client.parent('pc');
  assert.equal(parent.ok && parent.value.parentId, 'server');
  const state = await client.state();
  assert.equal(state.ok && state.value.rows.length, 8);
  const missing = fake();
  missing.machines = missing.machines.map((machine) => (machine.id === 'pc' ? { ...machine, copy: 'missing' } : machine));
  answers['GET /state'] = { status: 200, body: missing };
  const without = await client.state();
  assert.ok(without.ok && without.value.rows.every((entry) => !entry.values.pc && entry.differences.every((difference) => difference.machineId !== 'pc')));
  assert.ok(without.ok && without.value.rows.flatMap((entry) => entry.differences).length > 0);
  assert.deepEqual(await client.apply([]), { ok: false, code: 'badAnswer', message: 'Settings Sync answered in an unexpected format. Update the extension, then try again.', lost: true });
  assert.deepEqual(await client.seen(), { ok: false, code: 'invalid', message: 'Settings Sync could not read that request. Update the extension, then try again.', lost: false });
  const refresh = await client.refresh();
  assert.equal(!refresh.ok && refresh.lost, true);
});

test('history sentences use setting labels and machine names, never raw keys', () => {
  const state = fake();
  const at = 1;
  assert.equal(historyText({ at, text: 'applied fontSize@desktop', kind: 'applied', rowId: 'fontSize@desktop', from: 'server', to: 'pc' }, state), 'Copied Font size (Desktop app) from Server to Office PC');
  assert.equal(historyText({ at, text: 'applied fontSize@desktop', kind: 'applied', rowId: 'fontSize@desktop', from: 'server', to: 'gone' }, state), 'Copied Font size (Desktop app) from Server to a removed machine');
  assert.equal(historyText({ at, text: 'uiFont kept', kind: 'keepDifferent', rowId: 'uiFont', to: 'laptop', on: true }, state), 'UI font (All views) is kept different on Laptop');
  assert.equal(historyText({ at, text: 'uiFont', kind: 'keepDifferent', rowId: 'uiFont', to: 'laptop', on: false }, state), 'UI font (All views) follows the parent again on Laptop');
  assert.equal(historyText({ at, text: 'look off', kind: 'follow', category: 'look', on: false, to: 'pc' }, state), 'Office PC no longer follows the parent in Look');
  assert.equal(historyText({ at, text: 'theme@mobile reverted', kind: 'didNotStick', rowId: 'theme@mobile', to: 'pc' }, state), 'Theme (Phone) did not stick on Office PC');
  assert.equal(historyText({ at, text: 'parent', kind: 'parent', to: 'server' }, state), 'Server is the parent');
  assert.equal(historyText({ at, text: 'Removed Old laptop', kind: 'machineRemoved', to: 'gone' }, state), 'Removed Old laptop');
  assert.equal(historyText({ at, text: 'applied fontSize', kind: 'applied', to: 'pc' }, state), 'A setting was changed');
  assert.equal(historyText({ at, text: 'Added Laptop' }, state), 'Added Laptop');
  assert.equal(connectionLine({ name: 'Server', source: 'app', thisMachine: false, deviceLabel: 'Desktop app' }), "Uses your desktop app's connection (Settings → Remote Instances). On Server it is the device 'Desktop app'.");
  assert.equal(connectionLine({ name: 'Laptop', source: 'link', thisMachine: false }), 'Uses a device link.');
  assert.equal(connectionLine({ name: 'Office PC', source: 'app', thisMachine: true, deviceLabel: 'x' }), "This is the machine you're using. No connection needed.");
  assert.equal(PLAIN_HTTP_NOTE, 'Plain HTTP connection: anyone who can watch this network can read it. Use HTTPS if you don\'t trust the network.');
  assert.equal(historyText({ at, text: 'Installed Settings Sync on Office PC' }, state), 'Installed Settings Sync on Office PC');
});

test('focus after a refresh returns only to the same control in the same row and machine, never to another row', () => {
  const candidates = [
    { item: 'ui-apply', owner: 'uiFont|pc', name: 'Apply', disabled: false },
    { item: 'ui-more', owner: 'uiFont|pc', name: 'More', disabled: false },
    { item: 'font-apply', owner: 'fontSize@desktop+web|pc', name: 'Apply', disabled: false },
    { item: 'toolbar', owner: '', name: 'Show all settings', disabled: false },
  ];
  assert.equal(chooseFocus({ owner: 'locale|pc', name: 'Apply' }, candidates), undefined);
  assert.equal(chooseFocus({ owner: 'uiFont|pc', name: 'Apply' }, candidates), 'ui-apply');
  assert.equal(chooseFocus({ owner: 'uiFont|laptop', name: 'Apply' }, candidates), undefined);
  assert.equal(chooseFocus({ owner: '', name: 'Apply' }, candidates), undefined);
  assert.equal(chooseFocus({ owner: '', name: 'Show all settings' }, candidates), 'toolbar');
  assert.equal(chooseFocus({ owner: 'uiFont|pc', name: 'Apply' }, [...candidates, { item: 'twin', owner: 'uiFont|pc', name: 'Apply', disabled: false }]), undefined);
  assert.equal(chooseFocus({ owner: 'uiFont|pc', name: 'Apply' }, candidates.map((candidate) => ({ ...candidate, disabled: true }))), undefined);
});

test('the device link draft is cleared on every attempt and when leaving the Add screen', () => {
  draft.link = '  openchamber://connect?v=2&p=abc  ';
  draft.name = 'Server';
  assert.equal(takeLink(), 'openchamber://connect?v=2&p=abc');
  assert.equal(draft.link, '');
  assert.equal(draft.name, 'Server');
  draft.link = 'openchamber://connect?v=2&p=def';
  leaveAdd();
  assert.equal(draft.link, '');
});

test('service reasons show setting labels or a plain fallback, never a raw key', () => {
  const names = ['Server', 'Office PC'];
  assert.equal(plainText('defaultModel uses the default on the parent. Version 1 cannot reset a setting to its default.', 'x', names), 'Default model uses the default on the parent. Version 1 cannot reset a setting to its default.');
  assert.equal(plainText('useSystemTheme, themeId use the default on Server. Version 1 cannot reset it on Office PC.', 'x', names), 'Use system theme, Theme use the default on Server. Version 1 cannot reset it on Office PC.');
  assert.equal(plainText('theme "my-ThemeX" is not installed on Office PC', 'x', names), 'theme "my-ThemeX" is not installed on Office PC');
  assert.equal(plainText('padding@web did not stick', 'x', names), 'Padding (browser) did not stick');
  assert.equal(plainText('The value on Server cannot be copied: globalBehaviorPrompt is 40000 bytes, more than 32768.', 'it could not be copied', names), 'The value on Server cannot be copied: Global behavior prompt is 40000 bytes, more than 32768.');
  assert.equal(plainText('The value on Server cannot be copied: sidebarSections[2].id "x" is used twice.', 'it could not be copied', names), 'it could not be copied');
  assert.equal(plainText('futureKeyName is not allowed', 'it could not be copied', names), 'it could not be copied');
  assert.equal(plainText(undefined, 'fallback'), 'fallback');

  const state = fake();
  const item: ApplyItem = { rowId: 'uiFont', from: 'server', to: 'pc', fromHash: hash('a'), toHash: hash('a') };
  const notices = applyNotices({ sent: [item], results: [{ rowId: 'uiFont', to: 'pc', result: 'failed', text: 'The value on Server cannot be copied: uiFont[0] is not one of inter.' }], unknown: [], unsent: [] }, state);
  const shown = JSON.stringify(notices);
  assert.ok(!shown.includes('uiFont') && shown.includes('it could not be copied'), shown);
});

test('tab answers keep only well-formed rows, and extension and diff refusals show the service sentence, never a code', async () => {
  const extensions = tabOf('extensions', { ok: true, machines: { pc: { state: 'ready', at: 1 } }, extensions: [{ id: 'x', name: 'X', perMachine: { pc: null } }, { name: 'no id' }, 'junk', { id: 'y', perMachine: 'bad' }] });
  assert.ok(extensions && 'extensions' in extensions);
  assert.deepEqual(extensions.extensions.map((row) => [row.id, row.self, row.actions]), [['x', false, {}]]);
  const harness = tabOf('harness', { ok: true, machines: {}, tools: [{ id: 'claude', sections: [{ id: 'instructions', rows: [{ key: 'file:claude', label: 'CLAUDE.md', file: 'claude', perMachine: {} }, { label: 'no key', perMachine: {} }] }] }] });
  assert.ok(harness && 'tools' in harness);
  assert.deepEqual(harness.tools[0]!.sections[0]!.rows.map((row) => row.key), ['file:claude']);
  assert.equal(harness.tools[0]!.label, 'claude');
  assert.equal(tabOf('accounts', { ok: true, machines: {}, tools: [] }), undefined);

  const answering = (body: unknown): ReturnType<typeof createClient> => createClient(async () => ({ status: 200, body: JSON.stringify(body) }));
  const refused = await answering({ ok: false, code: 'exists', text: 'Excalidraw is already on Server.' }).extension('copy', { extensionId: 'excalidraw', from: 'pc', to: 'server' });
  assert.deepEqual(refused, { ok: false, code: 'exists', message: 'Excalidraw is already on Server.', lost: false });
  const done = await answering({ ok: true, text: 'Installed Excalidraw on Server.' }).extension('copy', { extensionId: 'excalidraw', from: 'pc', to: 'server' });
  assert.deepEqual(done, { ok: true, value: { text: 'Installed Excalidraw on Server.' } });
  const diff = await answering({ ok: true, file: 'claude', parent: { machineId: 'pc', text: 'a', tooLarge: false }, machine: { machineId: 'server', text: null, tooLarge: false }, lines: [{ kind: 'removed', text: 'a' }, { kind: 'weird', text: 'b' }], truncated: false }).harnessDiff('server', 'claude');
  assert.ok(diff.ok);
  assert.deepEqual(diff.value.lines, [{ kind: 'removed', text: 'a' }]);
  assert.equal(diff.value.machine.text, null);
  const noParent = await answering({ ok: false, code: 'noParent', text: 'Choose the parent first.' }).harnessDiff('server', 'claude');
  assert.ok(!noParent.ok && noParent.message === 'Choose the parent first.');
});

test('host and machine failures read as plain sentences, without error codes or HTTP statuses', async () => {
  const thrown = (code: string, message: string): Request => async () => {
    throw Object.assign(new Error(message), { code });
  };
  for (const [code, message] of [['HOST_REJECTED', 'not-found'], ['SOMETHING_NEW', 'ECONNRESET 502'], ['', 'boom']] as const) {
    const answer = await createClient(thrown(code, message)).state();
    assert.ok(!answer.ok);
    assert.equal(answer.message, 'The settings service did not answer. Try again in a moment.');
  }
  const refusal = await createClient(async () => ({ status: 200, body: JSON.stringify({ ok: false, code: 'weird', text: 'HTTP 500 from backendThing' }) })).refresh();
  assert.ok(!refusal.ok && !/HTTP|500|backendThing/.test(refusal.message), !refusal.ok ? refusal.message : '');
  const refusing = (code: string): ReturnType<typeof createClient> => createClient(async () => ({ status: 200, body: JSON.stringify({ ok: false, code, text: `${code} for host-7f3a` }) }));
  for (const code of ['unknownConnection', 'unreachable', 'unauthorized', 'alreadyAdded', 'identityMismatch']) {
    const added = await refusing(code).addApp('host-7f3a', 'Server');
    assert.ok(!added.ok && added.message.startsWith('Server ') && !added.message.includes(code) && !added.message.includes('host-7f3a'), !added.ok ? added.message : '');
  }
  const renamed = await refusing('notRenamable').rename('m1', 'New name');
  assert.ok(!renamed.ok);
  assert.equal(renamed.message, 'Name and connection come from Settings → Remote Instances.');
  for (const code of ['thisMachine', 'unknownMachine', 'unreachable', 'unauthorized', 'identityMismatch', 'uploadRefused', 'notGranted', 'installFailed', 'managedElsewhere', 'claimRefused', 'otherExtension']) {
    for (const call of ['install', 'takeOver'] as const) {
      const answer = await refusing(code)[call]('host-7f3a', 'Server');
      assert.ok(!answer.ok && answer.message.includes('Server') && !answer.message.includes(code) && !answer.message.includes('host-7f3a'), !answer.ok ? answer.message : '');
    }
  }
  const removed = await refusing('thisMachine').remove('m1');
  assert.ok(!removed.ok);
  assert.equal(removed.message, 'This is the machine you\'re using. It is always in the list.');
  assert.equal(machineProblem({ name: 'Server', error: 'Server answered HTTP 500.' }), 'Server answered with an error. Try again in a moment.');
  assert.equal(machineProblem({ name: 'Server', error: 'Cannot reach Server.' }), 'Cannot reach Server.');
  assert.equal(machineProblem({ name: 'Server', error: 'socketError E_FAIL' }), 'Server cannot be read right now. Try again in a moment.');
  assert.equal(machineProblem({ name: 'Server' }), undefined);
});

test('machines come from Remote Instances: the client reads hidden machines and brings one back through the show route', async () => {
  const sent: { path: string; body?: string }[] = [];
  const state = { ...fake(), appConnections: [{ key: 'srv', name: 'Server', added: true }], hiddenConnections: [{ key: 'hp', name: 'WORK-LAPTOP' }, { key: 7 }] };
  const request: Request = async (call) => {
    sent.push({ path: call.path, ...(call.body === undefined ? {} : { body: call.body }) });
    return { status: 200, body: JSON.stringify({ ok: true, state }) };
  };
  const client = createClient(request);
  const read = await client.state();
  assert.ok(read.ok);
  assert.deepEqual(read.value.hiddenConnections, [{ key: 'hp', name: 'WORK-LAPTOP' }]);
  assert.ok((await client.show('hp', 'WORK-LAPTOP')).ok);
  assert.deepEqual(sent.at(-1), { path: '/machines/show', body: JSON.stringify({ key: 'hp' }) });
});

test('a machine reached through the relay reads Via relay without a warning; Offline only when neither route answers', async () => {
  assert.deepEqual([statusWord({ online: true, reach: 'direct' }), statusWord({ online: true, reach: 'relay' }), statusWord({ online: false, reach: 'relay' }), statusWord({ online: false, reach: 'offline' }), statusWord({ online: false })], ['Online', 'Via relay', 'Via relay', 'Offline', 'Offline']);
  const state = { ...fake(), machines: [{ id: 'm', name: 'Mac', online: true, isParent: false, source: 'app', thisMachine: false, copy: 'ready', reach: 'relay' }, { id: 'n', name: 'NAS', online: false, isParent: false, source: 'app', thisMachine: false, copy: 'ready', reach: 'relayOnly' }] };
  const read = await createClient(async () => ({ status: 200, body: JSON.stringify(state) })).state();
  assert.ok(read.ok);
  assert.deepEqual(read.value.machines.map((machine) => machine.reach), ['relay', 'offline']);
});

test('a copy of machine settings says it is saved and that open windows show it after a reload, next to the usual signal line for other rows', () => {
  const state = { machines: [{ id: 'srv', name: 'Server' }], rows: [] } as unknown as Parameters<typeof applyNotices>[1];
  const sent: ApplyItem[] = [{ rowId: 'agentWebToolEnabled', from: 'pc', to: 'srv', fromHash: hash('a'), toHash: hash('b') }, { rowId: 'locale', from: 'pc', to: 'srv', fromHash: hash('a'), toHash: hash('b') }];
  const notices = applyNotices({ sent, results: [{ rowId: 'agentWebToolEnabled', to: 'srv', result: 'applied', signal: 'reload' }, { rowId: 'locale', to: 'srv', result: 'applied', signal: 'notSeen' }], unknown: [], unsent: [] }, state);
  assert.deepEqual(notices.map((notice) => [notice.tone, notice.title]), [
    ['warning', 'Server (all windows) has the new value, but its open windows didn\'t get the signal. Reload them there.'],
    ['info', 'Saved on Server. Open windows there show it after a reload.'],
  ]);
});

