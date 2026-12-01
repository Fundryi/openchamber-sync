import { mountBanner, mountEmpty, mountSpinner } from '@openchamber/sdk/ui';
import { renderAdd } from './add.ts';
import { leaveAdd } from './draft.ts';
import { applyBatches, createClient } from './client.ts';
import type { Request } from './client.ts';
import { STYLE, add, box, createScope, h } from './dom.ts';
import { chooseFocus } from './focus.ts';
import type { FocusKey } from './focus.ts';
import { renderHistory } from './history.ts';
import { renderMachine } from './machine.ts';
import { applyNotices, uniqueItems } from './model.ts';
import type { ApplyReport } from './model.ts';
import { renderManaged } from './managed.ts';
import { renderOverview } from './overview.ts';
import { currentTab, initTabs, renderFile } from './tabs.ts';
import type { TabMemory } from './tabs.ts';
import type { App, ApplyItem, ApplyResult, Said, Screen, State } from './types.ts';

const POLL_MS = 5000;
const NOTICES_SHOWN = 3;
const NOTICES_KEPT = 12;
const NARROW = '(max-width: 520px)';
const GUIDED: ReadonlySet<string> = new Set(['parent-offline', 'no-parent', 'one-machine']);
const FOCUSABLE = 'button, input, textarea, select, a[href], [tabindex]';

interface Notice extends Said { id: number; fromApply: boolean }
interface FocusMark extends FocusKey { node: HTMLElement }

const minute = (at: number | undefined): number => Math.floor((at ?? 0) / 60_000);
const typing = (): boolean => {
  const active = document.activeElement;
  return active instanceof HTMLTextAreaElement || (active instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit'].includes(active.type));
};
const nameOf = (node: HTMLElement): string => (node.getAttribute('aria-label') ?? (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement ? node.labels?.[0]?.textContent ?? node.name : node.textContent) ?? '').trim();

export const startApp = (root: HTMLElement, request: Request, memory?: TabMemory): void => {
  add(document.head, h('style', undefined, STYLE));
  const client = createClient(request);
  const topRoot = box(root, 'ss-top');
  const warnRoot = box(root, 'ss-stack');
  const screenRoot = box(root, 'ss-screen');
  const topScope = createScope();
  const screenScope = createScope();
  const narrow = window.matchMedia(NARROW);

  let state: State | undefined;
  let failure: string | undefined;
  let screen: Screen = { kind: 'overview' };
  let busy = false;
  let loading = false;
  let version = 0;
  let notices: Notice[] = [];
  let noticeId = 0;
  let topSig = '';
  let screenSig = '';
  let focus: FocusMark | undefined;

  const post = (text: Said, fromApply = false): void => {
    notices = [{ ...text, id: ++noticeId, fromApply }, ...notices].slice(0, NOTICES_KEPT);
  };

  const adopt = (next: State): void => {
    state = next;
    failure = undefined;
    version += 1;
  };

  const reread = async (): Promise<void> => {
    const fresh = await client.state();
    if (fresh.ok) adopt(fresh.value);
  };

  const act: App['act'] = async (work, failed, done) => {
    if (busy) return false;
    busy = true;
    render();
    const answer = await work();
    if (answer.ok) {
      adopt(answer.value);
      if (done) post(done);
    } else {
      await reread();
      post({ tone: 'error', title: failed, body: answer.lost ? `${answer.message} What you see now is the current state.` : answer.message });
    }
    busy = false;
    render(true);
    return answer.ok;
  };

  const apply: App['apply'] = async (items) => {
    const before = state;
    if (busy || !before || items.length === 0) return;
    busy = true;
    notices = notices.filter((notice) => !notice.fromApply);
    render();
    const sent: ApplyItem[] = [];
    const results: ApplyResult[] = [];
    const unknown: ApplyItem[] = [];
    const unsent: ApplyItem[] = [];
    let message: string | undefined;
    for (const batch of applyBatches(uniqueItems(items))) {
      if (message !== undefined) {
        unsent.push(...batch);
        continue;
      }
      const answer = await client.apply(batch);
      if (answer.ok) {
        sent.push(...batch);
        results.push(...answer.value.results);
        adopt(answer.value.state);
      } else {
        message = answer.message;
        (answer.lost ? unknown : unsent).push(...batch);
      }
    }
    if (message !== undefined) await reread();
    const report: ApplyReport = { sent, results, unknown, unsent, ...(message !== undefined ? { failure: message } : {}) };
    for (const text of applyNotices(report, before).reverse()) post(text, true);
    busy = false;
    render(true);
  };

  const app: App = {
    client,
    state: () => state as State,
    now: () => Date.now(),
    narrow: () => narrow.matches,
    act,
    apply,
    say: (notice) => {
      post(notice);
      render();
    },
    go: (next) => {
      if (next.kind !== 'add') leaveAdd();
      screen = next;
      render(true);
      document.body.scrollTop = 0;
      document.documentElement.scrollTop = 0;
    },
    redraw: () => render(true),
  };

  const load = async (timed = false): Promise<void> => {
    if (busy || loading || document.hidden || (timed && typing())) return;
    loading = true;
    const seen = version;
    const answer = await client.state();
    loading = false;
    if (busy || seen !== version || (timed && typing())) return;
    if (answer.ok) adopt(answer.value);
    else failure = answer.message;
    render();
  };

  const renderTop = (): void => {
    const sig = JSON.stringify([state?.notices, state?.managedBy, notices.slice(0, NOTICES_SHOWN), notices.length, failure, state !== undefined]);
    if (sig === topSig) return;
    topSig = sig;
    topScope.dispose();
    topRoot.replaceChildren();
    warnRoot.replaceChildren();
    if (!state) return;
    for (const shown of notices.slice(0, NOTICES_SHOWN)) {
      const slot = box(topRoot);
      slot.dataset.focus = `notice|${shown.id}`;
      topScope.hold(mountBanner(slot, {
        tone: shown.tone,
        title: shown.title,
        ...(shown.body ? { body: shown.body } : {}),
        action: {
          label: 'OK',
          onClick: () => {
            notices = notices.filter((kept) => kept.id !== shown.id);
            render();
          },
        },
      }));
    }
    if (notices.length > NOTICES_SHOWN) box(topRoot, 'ss-note', `${notices.length - NOTICES_SHOWN} more below. Press OK to see the next one.`);
    if (failure) topScope.hold(mountBanner(warnRoot, { tone: 'error', title: 'Settings Sync does not answer', body: failure }));
    if (!state.managedBy) for (const notice of state.notices) if (!GUIDED.has(notice.id)) topScope.hold(mountBanner(warnRoot, { tone: notice.tone, title: notice.text }));
  };

  const current = (shown: State): Screen => {
    if (shown.machines.length === 0 && shown.appConnections.length === 0) return { kind: 'add' };
    if (screen.kind === 'add' && shown.appConnections.length > 0) return { kind: 'overview' };
    if (screen.kind === 'machine' && !shown.machines.some((machine) => machine.id === (screen as { id: string }).id)) return { kind: 'overview' };
    return screen;
  };

  const renderScreen = (force: boolean): void => {
    const shown = state ? current(state) : undefined;
    const quiet = state ? { ...state, received: state.managedBy ? state.received.map((entry) => ({ ...entry, at: minute(entry.at) })) : undefined, notices: undefined, machines: state.machines.map((machine) => ({ ...machine, lastReadAt: shown?.kind === 'machine' ? minute(machine.lastReadAt) : 0 })), history: shown?.kind === 'history' ? state.history : undefined } : undefined;
    const sig = JSON.stringify(quiet ? [shown, currentTab(), narrow.matches, quiet, shown?.kind === 'overview' ? 0 : minute(Date.now())] : ['boot', failure]);
    screenRoot.inert = busy;
    if (!force && sig === screenSig) return;
    screenSig = sig;
    const sideways = screenRoot.querySelector('.ss-scroll')?.scrollLeft ?? 0;
    screenScope.dispose();
    screenRoot.replaceChildren();
    if (!state || !shown) {
      if (failure) screenScope.hold(mountEmpty(screenRoot, { title: 'Settings Sync is not available', body: failure, action: { label: 'Try again', onClick: () => void load() } }));
      else screenScope.hold(mountSpinner(box(screenRoot, 'ss-center'), { label: 'Loading' }));
      return;
    }
    const machine = shown.kind === 'machine' ? state.machines.find((entry) => entry.id === shown.id) : undefined;
    if (state.managedBy) renderManaged(screenRoot, screenScope, state, state.managedBy, app);
    else if (shown.kind === 'add') renderAdd(screenRoot, screenScope, state, app);
    else if (machine) renderMachine(screenRoot, screenScope, state, machine, app);
    else if (shown.kind === 'history') renderHistory(screenRoot, screenScope, state, app);
    else if (shown.kind === 'file') renderFile(screenRoot, screenScope, state, shown, app);
    else renderOverview(screenRoot, screenScope, state, app);
    const scroller = screenRoot.querySelector('.ss-scroll');
    if (scroller) scroller.scrollLeft = sideways;
  };

  const ownerOf = (node: HTMLElement): string => node.closest<HTMLElement>('[data-focus]')?.dataset.focus ?? '';

  const markOf = (node: HTMLElement): FocusMark => ({ node, owner: ownerOf(node), name: nameOf(node) });

  const refocus = (mark: FocusMark): HTMLElement | undefined => chooseFocus(mark, [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].map((node) => ({
    item: node,
    owner: ownerOf(node),
    name: nameOf(node),
    disabled: (node instanceof HTMLButtonElement && node.disabled) || node.closest('[inert]') !== null,
  })));

  function render(force = false): void {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body && root.contains(active)) focus = markOf(active);
    else if (focus?.node.isConnected && !focus.node.closest('[inert]')) focus = undefined;
    renderTop();
    renderScreen(force);
    if (busy || !focus || focus.node.isConnected) return;
    const next = refocus(focus);
    next?.focus({ preventScroll: true });
    focus = next ? markOf(next) : undefined;
  }

  initTabs(memory, () => render(true));
  render();
  void load();
  setInterval(() => void load(true), POLL_MS);
  narrow.addEventListener('change', () => render(true));
  document.addEventListener('visibilitychange', () => void load());
};
