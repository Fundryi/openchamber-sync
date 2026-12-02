import { mountButton } from '@openchamber/sdk/ui';

export interface Scope {
  hold: <T extends { dispose: () => void }>(handle: T) => T;
  dispose: () => void;
}

export const createScope = (): Scope => {
  let handles: { dispose: () => void }[] = [];
  return {
    hold: (handle) => {
      handles.push(handle);
      return handle;
    },
    dispose: () => {
      for (const handle of handles) handle.dispose();
      handles = [];
    },
  };
};

export const h = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

export const add = <T extends Node>(parent: Node, child: T): T => parent.appendChild(child);

export const box = (parent: Node, className?: string, text?: string): HTMLDivElement => add(parent, h('div', className, text));

export const heading = (parent: Node, title: string, lead?: string): void => {
  const head = box(parent, 'ss-head');
  add(head, h('h2', 'ss-h', title));
  if (lead) add(head, h('p', 'ss-lead', lead));
};

export const sectionTitle = (parent: Node, text: string): HTMLElement => add(parent, h('h3', 'ss-section', text));

export type NoteTone = 'muted' | 'info' | 'warning' | 'error';

export const note = (parent: Node, tone: NoteTone, text: string): HTMLElement => {
  const node = add(parent, h('p', 'ss-note', text));
  node.dataset.tone = tone;
  return node;
};

export const next = (parent: Node, text: string): HTMLElement => add(parent, h('p', 'ss-next', text));

export const steps = (parent: Node): HTMLOListElement => add(parent, h('ol', 'ss-steps'));

export const step = (list: Node, number: number, text: string): HTMLElement => {
  const row = add(list, h('li', 'ss-step'));
  add(row, h('span', 'ss-step-n', String(number))).setAttribute('aria-hidden', 'true');
  const body = add(row, h('div', 'ss-step-body'));
  add(body, h('p', 'ss-step-text', text));
  return body;
};

export const line = (parent: Node, text: string, className?: string): HTMLElement => {
  const node = box(parent, className ? `ss-line ${className}` : 'ss-line', text);
  node.title = text;
  return node;
};

export const labelled = (parent: Node, label: string, text: string, className?: string): HTMLElement => {
  const node = box(parent, className ? `ss-line ss-lv ${className}` : 'ss-line ss-lv');
  node.title = `${label}: ${text}`;
  add(node, h('span', 'ss-lv-label', `${label}: `));
  add(node, h('span', 'ss-lv-value', text));
  return node;
};

export const BACK_TO_MACHINES = 'Back to all machines';
const SVG = 'http://www.w3.org/2000/svg';

export const back = (parent: Element, label: string, onClick: () => void): HTMLButtonElement => {
  const button = add(box(parent, 'ss-back'), h('button', 'ss-back-btn'));
  button.type = 'button';
  const icon = add(button, document.createElementNS(SVG, 'svg'));
  icon.setAttribute('viewBox', '0 0 16 16');
  icon.setAttribute('aria-hidden', 'true');
  const path = add(icon, document.createElementNS(SVG, 'path'));
  path.setAttribute('d', 'M10 3.5 5.5 8l4.5 4.5');
  add(button, h('span', undefined, label));
  button.addEventListener('click', onClick);
  return button;
};

export const STYLE = `
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; background: transparent; overflow-x: hidden; overflow-y: auto; }
  #root { display: flex; flex-direction: column; gap: 0.875rem; padding: 0.875rem 1rem 2rem; }
  #root > :empty { display: none; }
  h2, h3, p, ol, pre { margin: 0; }
  [hidden] { display: none !important; }
  .ss-stack { display: flex; flex-direction: column; gap: 0.625rem; }
  .ss-top { position: sticky; top: 0; z-index: 4; display: flex; flex-direction: column; gap: 0.5rem; margin: -0.875rem -1rem 0; padding: 0.625rem 1rem 0.5rem; background: var(--oc-bg); box-shadow: 0 1px 0 color-mix(in srgb, var(--oc-border) 60%, transparent); }
  .ss-screen { display: flex; flex-direction: column; gap: 0.875rem; min-width: 0; }
  .ss-screen[inert] { opacity: 0.6; }
  .ss-page { display: flex; flex-direction: column; gap: 0.875rem; max-width: 34rem; }
  .ss-back { display: flex; justify-content: flex-start; }
  .ss-back-btn { display: inline-flex; align-items: center; gap: 0.375rem; height: 2rem; padding: 0 0.75rem 0 0.5rem; border: 1px solid color-mix(in srgb, var(--oc-primary) 45%, transparent); border-radius: 8px; background: color-mix(in srgb, var(--oc-primary) 12%, transparent); color: var(--oc-primary-text, var(--oc-primary)); font: 600 0.8125rem/1 var(--oc-font, inherit); cursor: pointer; }
  .ss-back-btn:hover { background: color-mix(in srgb, var(--oc-primary) 20%, transparent); }
  .ss-back-btn:focus-visible { outline: 2px solid var(--oc-focus, var(--oc-primary)); outline-offset: 2px; }
  .ss-back-btn svg { width: 1rem; height: 1rem; flex: none; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
  .ss-head { display: flex; flex-direction: column; gap: 0.125rem; }
  .ss-h { font-size: 1rem; font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; }
  .ss-lead { font-size: 0.8125rem; color: var(--oc-muted); }
  .ss-intro { font-size: 0.875rem; }
  .ss-section { margin-top: 0.375rem; font-size: 0.75rem; font-weight: 600; color: var(--oc-muted); }
  .ss-card { display: flex; flex-direction: column; gap: 0.5rem; min-width: 0; padding: 0.625rem 0.875rem 0.75rem; border-radius: var(--oc-radius, 9px); background: color-mix(in srgb, var(--oc-fg) 4%, transparent); }
  .ss-card-head { display: flex; align-items: center; flex-wrap: wrap; gap: 0.375rem 0.5rem; min-width: 0; }
  .ss-card-head > .oc-sdk-check { flex: 1 1 auto; width: auto; min-width: 0; padding: 0; min-height: 1.75rem; align-items: center; }
  .ss-card-head .oc-sdk-check-box { margin-top: 0; }
  .ss-card-head .oc-sdk-check-label, .ss-title { font-size: 0.875rem; font-weight: 600; overflow-wrap: anywhere; }
  .ss-title { flex: 1 1 auto; min-width: 0; }
  .ss-meta { font-size: 0.8125rem; color: var(--oc-muted); margin-top: -0.25rem; }
  .ss-pairs { display: flex; flex-direction: column; gap: 0.125rem; font-size: 0.8125rem; }
  .ss-pairs .ss-key { margin-top: 0.25rem; font-size: 0.75rem; }
  .ss-lv { display: flex; min-width: 0; }
  .ss-lv-label { flex: 0 100 auto; min-width: 2ch; overflow: hidden; text-overflow: ellipsis; white-space: pre; color: var(--oc-muted); font-weight: 400; font-style: normal; }
  .ss-lv-value { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .ss-pairs .ss-lv { white-space: normal; flex-wrap: wrap; }
  .ss-pairs .ss-lv-label, .ss-pairs .ss-lv-value { overflow: visible; white-space: normal; overflow-wrap: anywhere; }
  .ss-key { color: var(--oc-muted); overflow-wrap: anywhere; }
  .ss-line { height: 1.5rem; line-height: 1.5rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ss-pairs .ss-line { height: auto; min-height: 1.5rem; white-space: normal; overflow-wrap: anywhere; }
  .ss-pairs .ss-lv-label { margin-right: 0.25em; }
  .ss-strong { font-weight: 600; }
  .ss-unset { color: var(--oc-muted); font-style: italic; }
  .ss-muted { color: var(--oc-muted); }
  .ss-pre { max-height: 15rem; overflow: auto; padding: 0.5rem 0.625rem; border-radius: 6px; background: color-mix(in srgb, var(--oc-fg) 5%, transparent); font: 0.75rem/1.45 var(--oc-mono, monospace); white-space: pre-wrap; overflow-wrap: anywhere; }
  .ss-note { font-size: 0.8125rem; color: var(--oc-muted); overflow-wrap: anywhere; }
  .ss-note[data-tone="info"] { color: var(--oc-info-text, var(--oc-info)); }
  .ss-note[data-tone="warning"] { color: var(--oc-warning-text, var(--oc-warning)); }
  .ss-note[data-tone="error"] { color: var(--oc-error-text, var(--oc-error)); }
  .ss-next { font-size: 0.8125rem; color: var(--oc-muted); overflow-wrap: anywhere; }
  .ss-next::before { content: "Next: "; font-weight: 600; color: var(--oc-fg); }
  .ss-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; }
  .ss-form { display: flex; flex-direction: column; gap: 0.625rem; }
  .ss-steps { list-style: none; padding: 0; display: flex; flex-direction: column; gap: 0.75rem; }
  .ss-step { display: grid; grid-template-columns: 1.5rem minmax(0, 1fr); gap: 0.625rem; align-items: start; }
  .ss-step-n { display: grid; place-items: center; width: 1.5rem; height: 1.5rem; border-radius: 50%; background: color-mix(in srgb, var(--oc-fg) 9%, transparent); font-size: 0.75rem; font-weight: 600; font-variant-numeric: tabular-nums; }
  .ss-step-body { display: flex; flex-direction: column; gap: 0.5rem; min-width: 0; }
  .ss-step-text { font-size: 0.875rem; line-height: 1.5rem; overflow-wrap: anywhere; }
  .ss-center { display: flex; justify-content: center; padding: 2.5rem 0; }
  .ss-switches .oc-sdk-check { padding: 0.5rem 0; }
  .ss-rows { display: flex; flex-direction: column; }
  .ss-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 0.125rem 0.75rem; padding: 0.5rem 0; border-top: 1px solid color-mix(in srgb, var(--oc-border) 50%, transparent); }
  .ss-row:first-child { border-top: 0; }
  .ss-row-main { display: flex; flex-direction: column; gap: 0.125rem; min-width: 0; }
  .ss-row-title { font-size: 0.8125rem; font-weight: 500; overflow-wrap: anywhere; }
  .ss-row-sub { font-size: 0.75rem; color: var(--oc-muted); overflow-wrap: anywhere; }
  .ss-row-side { font-size: 0.75rem; color: var(--oc-muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
  .ss-dot { display: inline-block; flex: none; width: 0.5rem; height: 0.5rem; border-radius: 50%; background: var(--oc-success); }
  .ss-dot[data-on="false"] { background: color-mix(in srgb, var(--oc-muted) 60%, transparent); }
  .ss-status { display: flex; align-items: center; flex-wrap: wrap; gap: 0.375rem; font-size: 0.75rem; color: var(--oc-muted); }

  .ss-machines { gap: 0.375rem; }
  .ss-table th[data-here], .ss-table td[data-here], .ss-mrow[data-here] { box-shadow: inset 0 0 0 100vmax color-mix(in srgb, var(--oc-success) 10%, transparent); }
  .ss-mrow[data-here] { padding-left: 0.5rem; padding-right: 0.5rem; border-radius: 8px; border-top-color: transparent; }
  .ss-mrow[data-here] + .ss-mrow { border-top-color: transparent; }
  .ss-pairs .ss-lv.ss-here { margin: 0 -0.375rem; padding: 0 0.375rem; border-radius: 6px; background: color-mix(in srgb, var(--oc-success) 12%, transparent); }
  .ss-mlist { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
  .ss-mrow { display: grid; grid-template-columns: minmax(0, 1fr) 11rem auto; align-items: center; gap: 0.25rem 0.75rem; padding: 0.4375rem 0; border-top: 1px solid color-mix(in srgb, var(--oc-border) 50%, transparent); }
  .ss-mrow:first-child { border-top: 0; }
  .ss-mrow-main { display: flex; flex-direction: column; gap: 0.0625rem; min-width: 0; }
  .ss-mrow-title { display: flex; align-items: center; flex-wrap: wrap; gap: 0.375rem; min-width: 0; }
  .ss-mrow-name { font-size: 0.875rem; font-weight: 600; overflow-wrap: anywhere; }
  .ss-mrow-status { font-size: 0.8125rem; }
  .ss-mrow-copy { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: center; gap: 0.375rem 0.625rem; font-size: 0.8125rem; }
  .ss-mrow-copy[data-confirm] { flex-direction: column; align-items: stretch; }
  .ss-mrow-copy[data-stack] { flex-direction: column; align-items: flex-start; gap: 0.125rem; }
  .ss-mrow-problem { color: var(--oc-warning-text, var(--oc-warning)); }
  .ss-mrow-managed { color: var(--oc-muted); }
  .ss-mrow.ss-pickrow { grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: none; }
  .ss-gap { margin-top: 0.75rem; }

  .ss-summary { display: flex; align-items: center; flex-wrap: wrap; gap: 0.375rem 0.625rem; }
  .ss-count { font-size: 1.125rem; font-weight: 600; line-height: 1.3; }
  .ss-count-new { color: var(--oc-info-text, var(--oc-info)); }
  .ss-grow { flex: 1 1 auto; }
  .ss-toolbar { display: flex; align-items: flex-end; flex-wrap: wrap; gap: 0.5rem 0.875rem; }
  .ss-toolbar .oc-sdk-select { flex: 0 1 auto; max-width: 16rem; }
  .ss-toolbar .oc-sdk-check { width: auto; padding: 0; align-items: center; }
  .ss-toolbar .oc-sdk-check-label { font-size: 0.8125rem; }

  .ss-scroll { overflow-x: auto; margin: 0 -1rem; padding: 0 1rem 0.25rem; }
  .ss-table { width: 100%; table-layout: fixed; border-collapse: separate; border-spacing: 0; font-size: 0.8125rem; }
  .ss-table th, .ss-table td { padding: 0.5rem 0.5rem; vertical-align: top; text-align: left; font-weight: 400; border-top: 1px solid color-mix(in srgb, var(--oc-border) 55%, transparent); min-width: 0; }
  .ss-table thead th { border-top: 0; vertical-align: bottom; padding-bottom: 0.625rem; }
  .ss-table th:first-child { position: sticky; left: 0; z-index: 1; background: var(--oc-bg); padding-left: 0; }
  .ss-table .ss-cat th { position: static; padding: 1rem 0 0.25rem; border-top: 0; background: transparent; }
  .ss-table .ss-cat + tr > * { border-top: 0; }
  .ss-cat .oc-sdk-check { width: auto; padding: 0; min-height: 1.5rem; align-items: center; }
  .ss-cat .oc-sdk-check-box { margin-top: 0; }
  .ss-cat .oc-sdk-check-label, .ss-cat-label { font-size: 0.75rem; font-weight: 600; color: var(--oc-muted); }
  .ss-mname { font-weight: 600; font-size: 0.875rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ss-mhead { display: flex; flex-direction: column; align-items: flex-start; gap: 0.25rem; min-width: 0; }
  .ss-mhead > * { max-width: 100%; }
  .ss-name { height: 2.75rem; min-width: 0; }
  .ss-name .oc-sdk-check { padding: 0; min-height: 0; }
  .ss-name .oc-sdk-check-box { margin-top: 0.3125rem; }
  .ss-name .oc-sdk-check-text { flex: 1 1 auto; }
  .ss-name .oc-sdk-check-label, .ss-name-label { display: block; height: 1.5rem; line-height: 1.5rem; font-size: 0.8125rem; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ss-name .oc-sdk-check-desc, .ss-name-sub { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-height: 1.125rem; font-size: 0.75rem; color: var(--oc-muted); overflow: hidden; }
  .ss-table tr[data-tall] .ss-name, .ss-table tr[data-tall] .ss-band { height: 4.25rem; }
  .ss-keys { color: var(--oc-muted); }
  .ss-spacer { visibility: hidden; }
  .ss-name:not([data-check]), .ss-keys, .ss-row-actions { padding-left: 1.5rem; }
  .ss-cat-label { padding-left: 1.5rem; }
  .ss-band { display: flex; flex-direction: column; justify-content: flex-start; height: 2.75rem; overflow: hidden; }
  .ss-band .ss-badges { margin-top: 0.1875rem; }
  .ss-badges { display: flex; flex-wrap: wrap; gap: 0.25rem; margin-top: 0.125rem; }
  .ss-changed { font-size: 0.75rem; line-height: 1.25rem; color: var(--oc-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ss-why { margin-top: 0.25rem; font-size: 0.75rem; line-height: 1.35; overflow-wrap: anywhere; color: var(--oc-muted); }
  .ss-why[data-tone="error"] { color: var(--oc-error-text, var(--oc-error)); }
  .ss-why[data-tone="warning"] { color: var(--oc-warning-text, var(--oc-warning)); }
  .ss-cell-actions { display: flex; flex-wrap: wrap; gap: 0.375rem; margin-top: 0.375rem; }
  .ss-more { display: flex; flex-direction: column; align-items: stretch; gap: 0.375rem; margin-top: 0.375rem; }
  .ss-more .oc-sdk-btn { justify-content: flex-start; white-space: normal; text-align: left; height: auto; min-height: 1.75rem; padding-top: 0.25rem; padding-bottom: 0.25rem; }
  .ss-row-actions { display: flex; flex-wrap: wrap; gap: 0.375rem; margin-top: 0.375rem; }
  .ss-table td[data-kind="same"], .ss-table td[data-kind="offline"] { color: var(--oc-muted); }
  .ss-table td[data-kind="diff"] { background: color-mix(in srgb, var(--oc-primary) 6%, transparent); }
  .ss-table td[data-state="blocked"] { background: color-mix(in srgb, var(--oc-error) 7%, transparent); }
  .ss-table td[data-state="didNotStick"] { background: color-mix(in srgb, var(--oc-warning) 8%, transparent); }
  .ss-table td[data-state="keepDifferent"], .ss-table td[data-state="notFollowed"] { background: transparent; }
  .ss-detail td { border-top: 0; padding-top: 0; }
  .ss-table .ss-none td { padding: 1.25rem 0; color: var(--oc-muted); }
  .ss-fulls { display: grid; grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); gap: 0.5rem 0.75rem; }
  .ss-full-name { font-size: 0.75rem; color: var(--oc-muted); margin-bottom: 0.125rem; }

  .ss-tabs { margin-top: 0.25rem; max-width: 100%; overflow-x: auto; }
  .ss-tabs .oc-sdk-tabs { flex-wrap: nowrap; }
  .ss-tab-content { gap: 0.875rem; }
  .ss-tab-section { display: flex; flex-direction: column; gap: 0.125rem; margin-top: 0.5rem; }
  .ss-tab-section-title { font-size: 0.875rem; font-weight: 600; }
  .ss-tab-empty:empty { display: none; }
  .ss-tool { display: flex; flex-direction: column; gap: 0.5rem; padding-top: 0.75rem; border-top: 1px solid color-mix(in srgb, var(--oc-border) 60%, transparent); }
  .ss-tool:first-of-type { border-top: 0; padding-top: 0; }
  .ss-compare td[data-state="different"], .ss-compare td[data-state="older"] { background: color-mix(in srgb, var(--oc-primary) 6%, transparent); }
  .ss-compare td[data-state="missing"] { background: color-mix(in srgb, var(--oc-warning) 8%, transparent); }
  .ss-compare .ss-name-label { white-space: normal; height: auto; overflow-wrap: anywhere; }
  .ss-compare .ss-name-sub { display: block; }
  .ss-cell-value { line-height: 1.5; overflow-wrap: anywhere; }
  .ss-compare thead .ss-status { margin-top: 0.25rem; }
  .ss-confirm { display: flex; flex-direction: column; gap: 0.5rem; padding: 0.625rem 0.75rem; border-radius: 8px; background: color-mix(in srgb, var(--oc-info) 8%, transparent); }
  .ss-page-wide { max-width: none; }
  .ss-diff { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); border: 1px solid color-mix(in srgb, var(--oc-border) 70%, transparent); border-radius: 8px; overflow: hidden; font: 0.75rem/1.5 var(--oc-mono, monospace); }
  .ss-diff-one { grid-template-columns: minmax(0, 1fr); }
  .ss-diff-head { padding: 0.375rem 0.625rem; font: 600 0.75rem/1.4 var(--oc-font, sans-serif); color: var(--oc-muted); background: color-mix(in srgb, var(--oc-fg) 4%, transparent); }
  .ss-diff-line { min-height: 1.5em; padding: 0 0.625rem; white-space: pre-wrap; overflow-wrap: anywhere; }
  .ss-diff-line[data-kind="removed"] { background: color-mix(in srgb, var(--oc-error) 12%, transparent); box-shadow: inset 3px 0 0 var(--oc-error); }
  .ss-diff-line[data-kind="added"] { background: color-mix(in srgb, var(--oc-success) 14%, transparent); box-shadow: inset 3px 0 0 var(--oc-success); }
  .ss-diff-line[data-kind="empty"] { background: color-mix(in srgb, var(--oc-fg) 3%, transparent); }
  .ss-diff-line[data-hidden] { color: var(--oc-muted); font-style: italic; }
  .ss-diff-gap { grid-column: 1 / -1; padding: 0.125rem 0.625rem; color: var(--oc-muted); background: color-mix(in srgb, var(--oc-fg) 4%, transparent); font: 0.75rem/1.5 var(--oc-font, sans-serif); }

  .ss-bulk { position: sticky; bottom: 0.75rem; z-index: 2; display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; padding: 0.5rem 0.625rem 0.5rem 0.875rem; border-radius: 12px; background: var(--oc-elevated); color: var(--oc-elevated-fg); box-shadow: 0 0 0 1px var(--oc-sdk-float-edge, rgb(0 0 0 / 0.14)), 0 8px 20px -4px rgb(0 0 0 / 0.25); }
  .ss-bulk-count { flex: 1 1 auto; font-size: 0.8125rem; font-weight: 600; }

  @media (min-width: 521px) {
    #root { padding: 1.25rem 2rem 2.5rem; }
    .ss-top { margin: -1.25rem -2rem 0; padding: 0.75rem 2rem 0.625rem; }
    .ss-scroll { margin: 0 -2rem; padding: 0 2rem 0.25rem; }
    .ss-table { max-width: calc(16rem + var(--ss-cols, 3) * 20rem); }
    .ss-machines, .ss-summary { max-width: 52rem; }
    .ss-note, .ss-next, .ss-intro { max-width: 72ch; }
    .ss-bulk { max-width: calc(16rem + var(--ss-cols, 3) * 20rem); }
  }

  @media (max-width: 520px) {
    #root { padding: 0.75rem 0.75rem 2rem; }
    .ss-top { margin: -0.75rem -0.75rem 0; padding: 0.5rem 0.75rem; }
    .ss-actions { display: grid; grid-template-columns: 1fr 1fr; }
    .ss-actions > .oc-sdk-btn { width: 100%; height: 2.875rem; white-space: normal; }
    .ss-actions > :only-child, .ss-actions > :first-child:nth-last-child(3) { grid-column: 1 / -1; }
    .ss-bulk { display: grid; grid-template-columns: 1fr 1fr; bottom: 0.5rem; }
    .ss-bulk-count { grid-column: 1 / -1; }
    .ss-bulk > .oc-sdk-btn { width: 100%; height: 2.75rem; }
    .ss-row { grid-template-columns: minmax(0, 1fr); }
    .ss-back-btn { height: 2.75rem; padding: 0 1rem 0 0.75rem; }
    .ss-mrow { grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "main action" "status action" "copy copy"; }
    .ss-mrow-main { grid-area: main; }
    .ss-mrow-status { grid-area: status; }
    .ss-mrow-action { grid-area: action; }
    .ss-mrow-action > .oc-sdk-btn { height: 2.75rem; }
    .ss-mrow-copy { grid-area: copy; }
    .ss-mrow-copy .oc-sdk-btn { height: 2.75rem; }
    .ss-mrow-copy > .oc-sdk-btn { width: 100%; }
    .ss-mrow.ss-pickrow { grid-template-areas: "main action"; }
    .ss-card-head > .oc-sdk-check { min-height: 2.75rem; }
    .ss-toolbar { align-items: stretch; }
    .ss-toolbar .oc-sdk-select { flex: 1 1 100%; max-width: none; }
    .ss-toolbar .oc-sdk-trigger { align-self: stretch; width: 100%; height: 2.75rem; }
    .ss-toolbar > .oc-sdk-btn { flex: 1 1 0; height: 2.75rem; }
    .ss-toolbar .oc-sdk-check { flex: 1 1 100%; min-height: 2.75rem; }
    .ss-pick { display: grid; grid-template-columns: minmax(0, 1fr); align-items: end; gap: 0.5rem; }
    .ss-pick .oc-sdk-trigger { align-self: stretch; width: 100%; height: 2.75rem; }
  }
`;
