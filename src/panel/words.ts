import { CATALOG, GROUPS } from '../shared/catalog.ts';
import type { CategoryId, Json } from '../shared/types.ts';
import type { DiffState, Machine, MainWindow, Row, View } from './types.ts';

const INLINE_MAX = 60;

const WORDS: Record<string, string> = { ui: 'UI', stt: 'dictation', json: 'JSON', vim: 'Vim', git: 'Git', opencode: 'OpenCode' };
const DROPPED_LAST: ReadonlySet<string> = new Set(['enabled', 'preference', 'id']);

const KEY_LABELS: Record<string, string> = {
  smallModelUseDefault: 'Use the default model',
  smallModelOverride: 'Small model',
  walkthroughModelOverride: 'Walkthrough model',
  monoFont: 'Code font',
  customMonoFont: 'Custom code font',
  sttCorrectTranscript: 'Correct the dictation transcript',
  mobileReturnKeySends: 'Return key sends on the phone',
};

const GROUP_LABELS: Record<string, string> = {
  theme: 'Theme',
  chatRender: 'Chat and activity rendering',
  sessionCost: 'Session cost alert thresholds',
  defaultModel: 'Default model',
  chatsDefaultModel: 'Default model for chats',
  smallModel: 'Small model',
  walkthroughModel: 'Walkthrough model',
  fallbackModel: 'Fallback model',
  workStatusOrder: 'Work Status section order',
  workStatusHidden: 'Work Status hidden sections',
};

const VIEW_LABELS: Record<View, string> = { all: 'All views', computer: 'Desktop app and browser', desktop: 'Desktop app', web: 'Browser', mobile: 'Phone' };
export const VIEW_ORDER: readonly View[] = ['all', 'computer', 'desktop', 'web', 'mobile'];

export const CATEGORY_NOTES: Record<CategoryId, string> = {
  theme: 'Light and dark theme, per view',
  look: 'Fonts, sizes, spacing, language',
  sidebar: 'Grouping, sections, sort order',
  chat: 'Reasoning, rendering, wrapping',
  files: 'Diffs, editor, file tree, terminal',
  composer: 'Sending, drafts, goals, cost alerts, dictation',
  notifications: 'What notifies you and how',
  models: 'Favorites, hidden models, usage display',
  defaultModels: 'Default, small, fallback and walkthrough models',
  personal: 'Prompts, templates and shortcuts',
  layoutLists: 'Sidebar pages and Work Status layout. Often different per machine.',
  machine: 'Agent tools, message search and session cleanup of the whole machine',
};

export const MACHINE_LABEL = 'This machine\'s OpenChamber';
export const MACHINE_NOTE = 'Applies to the whole machine, every window.';
export const isMachineRow = (id: string): boolean => CATALOG[id.split('@')[0] ?? id]?.scope === 'instance';

export const STATE_BADGES: Record<DiffState, { label: string; tone: 'primary' | 'neutral' | 'error' | 'warning' }> = {
  differs: { label: 'Differs', tone: 'primary' },
  keepDifferent: { label: 'Kept different', tone: 'neutral' },
  notFollowed: { label: 'Not followed', tone: 'neutral' },
  blocked: { label: 'Blocked', tone: 'error' },
  didNotStick: { label: 'Did not stick', tone: 'warning' },
};

export const WHERE_DEVICES = 'Settings → Remote Instances';
export const WHERE_LINK = `${WHERE_DEVICES} → Add a device`;
export const FROM_REMOTE_LINE = 'Machines come from Settings → Remote Instances. Add a machine there and it shows up here.';
export const STOP_CONFIRM = (name: string): string => `${name} stays in Settings → Remote Instances. You can sync it again any time.`;

export const PLAIN_HTTP_NOTE = 'Plain HTTP connection: anyone who can watch this network can read it. Use HTTPS if you don\'t trust the network.';

export const connectionLine = ({ name, source, thisMachine, deviceLabel }: Pick<Machine, 'name' | 'source' | 'thisMachine' | 'deviceLabel'>): string => {
  if (thisMachine) return 'This is the machine you\'re using. No connection needed.';
  const how = source === 'app' ? 'Uses your desktop app\'s connection (Settings → Remote Instances).' : 'Uses a device link.';
  return deviceLabel ? `${how} On ${name} it is the device '${deviceLabel}'.` : how;
};

export const RESET_LABEL = (machine: string): string => `Reset ${machine} to default`;
export const FORCE_CONFIRM = (reason: string, target: string): string => `${capital(reason.trim().replace(/[.\s]+$/, ''))}. ${target} may not be able to use it. Copy it anyway?`;

export const INSTALL_CONFIRM = (name: string): string => `This installs Settings Sync on ${name} and lets it run there.`;
export const NOT_READY = ({ name, copy, managedBy }: Pick<Machine, 'name' | 'copy' | 'managedBy'>): string => (copy === 'managedElsewhere' && managedBy
  ? `${name} is managed from ${managedBy}, so it is not compared here.`
  : `${name} can be compared once Settings Sync runs there. Use the button in the machine list.`);

export const capital = (text: string): string => (text === '' ? text : text[0]!.toUpperCase() + text.slice(1));

export const closed = (text: string): string => (/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

export const keyLabel = (key: string): string => {
  const named = KEY_LABELS[key];
  if (named) return named;
  const words = key.replace(/OpenCode/g, 'Opencode').replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[\s_-]+/).filter(Boolean).map((word) => word.toLowerCase());
  if (words.length > 1 && DROPPED_LAST.has(words.at(-1)!)) words.pop();
  return capital(words.map((word) => WORDS[word] ?? word).join(' '));
};

export const rowLabel = (row: Pick<Row, 'id'>): string => {
  const base = row.id.split('@')[0] ?? row.id;
  return GROUP_LABELS[base] ?? keyLabel(base);
};

export const viewLabel = (view: View): string => VIEW_LABELS[view] ?? VIEW_LABELS.all;

export const viewsLabel = (views: readonly View[]): string => {
  if (views.includes('computer') && views.includes('mobile')) return 'All views';
  const shown = VIEW_ORDER.filter((view) => views.includes(view));
  if (shown.length <= 1) return viewLabel(shown[0] ?? 'all');
  if (shown.length >= 3) return 'All views';
  return `${viewLabel(shown[0]!)} and ${viewLabel(shown[1]!).toLowerCase()}`;
};

const VIEW_NOTES: Record<string, string> = {
  desktop: 'Desktop app only: the browser and phone keep their own value.',
  web: 'Browser only: the desktop app and phone keep their own value.',
  mobile: 'Phone only: the desktop app and browser keep their own value.',
  'desktop+web': 'Desktop app and browser: the phone keeps its own value.',
  'desktop+mobile': 'Desktop app and phone: the browser keeps its own value.',
  'mobile+web': 'Browser and phone: the desktop app keeps its own value.',
};

export const COMPUTER_NOTE = 'Desktop app and browser windows. Phones have their own row.';
export const PHONE_NOTE = 'Phone windows only.';

export const viewNote = (views: readonly View[], separate = true): string => {
  if (views.includes('computer')) return views.includes('mobile') ? 'All views' : COMPUTER_NOTE;
  if (!separate && views.length === 1 && views[0] === 'mobile') return PHONE_NOTE;
  const shown = VIEW_ORDER.filter((view) => view !== 'all' && views.includes(view));
  return VIEW_NOTES[[...shown].sort().join('+')] ?? 'All views';
};

export const copyLabel = (from: string, to: string): string => `Copy ${from} → ${to}`;
export const NOW_LABEL = (machine: string): string => `${machine} now`;
export const PARENT_LABEL = (parent: string, window?: MainWindow): string => `${parent} (parent${window ? `, ${WINDOW_NAMES[window]}` : ''})`;
export const WINDOW_NAMES: Record<MainWindow, string> = { desktop: 'desktop app', web: 'browser' };
export const SLOT_NOW = (machine: string, window: MainWindow): string => `${machine} ${WINDOW_NAMES[window]} now`;

export const rowName = (row: Pick<Row, 'id' | 'view'>): string => `${rowLabel(row)} (${viewLabel(row.view)})`;

export const rowsName = (rows: readonly Pick<Row, 'id' | 'view'>[]): string => `${rowLabel(rows[0]!)} (${viewsLabel(rows.map((row) => row.view))})`;

export const viewOf = (id: string): View => VIEW_ORDER.find((known) => known === id.split('@')[1]) ?? 'all';

export const rowNameOf = (id: string): string => rowName({ id, view: viewOf(id) });

export const count = (amount: number, one: string, many = `${one}s`): string => `${amount} ${amount === 1 ? one : many}`;

export interface Described { text: string; full?: string; unset?: boolean }

const isRecord = (value: Json): value is { [k: string]: Json } => value !== null && typeof value === 'object' && !Array.isArray(value);

const modelRef = (value: Json): string | undefined => {
  if (!isRecord(value)) return undefined;
  const { providerID, modelID } = value;
  return typeof providerID === 'string' && typeof modelID === 'string' && Object.keys(value).length === 2 ? `${providerID}/${modelID}` : undefined;
};

const short = (value: Json): string | undefined => {
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return value === '' ? '(empty)' : value.length <= INLINE_MAX && !value.includes('\n') ? value : undefined;
  if (value === null) return '(none)';
  return modelRef(value);
};

export const describe = (value: Json | undefined): Described => {
  if (value === undefined) return { text: 'Default', unset: true };
  const inline = short(value);
  if (inline !== undefined) return { text: inline };
  if (typeof value === 'string') return { text: `${value.slice(0, 40).replace(/\s+/g, ' ')}…`, full: value };
  if (Array.isArray(value)) {
    if (value.length === 0) return { text: '(none)' };
    const parts = value.map(short);
    const joined = parts.every((part) => part !== undefined) ? parts.join(', ') : undefined;
    if (joined !== undefined && joined.length <= INLINE_MAX) return { text: joined };
    return { text: count(value.length, 'item'), full: joined !== undefined ? parts.join('\n') : JSON.stringify(value, null, 2) };
  }
  const entries = Object.keys(value as object).length;
  if (entries === 0) return { text: '(empty)' };
  return { text: count(entries, 'entry', 'entries'), full: JSON.stringify(value, null, 2) };
};

export const ago = (at: number, now: number): string => {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days < 30 ? `${count(days, 'day')} ago` : new Date(at).toLocaleDateString();
};

const TEXT_VIEWS: Record<string, string> = { computer: 'desktop app and browser', desktop: 'desktop app', web: 'browser', mobile: 'phone', vscode: 'VS Code' };
const CODE_LIKE = [/\b[a-z]+[A-Z][A-Za-z0-9]*\b/, /[@[\]{}<>_]/, /\bHTTP\b/i, /\b[A-Z]{2,}(?:_[A-Z]+)+\b/, /[a-z]\.[a-z]/i, /\bstatus \d{3}\b/i];
const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const plainText = (text: string | undefined, fallback: string, names: readonly string[] = []): string => {
  if (text === undefined || text.trim() === '') return fallback;
  const mapped = text.replace(/\b([a-z][A-Za-z0-9]*)(?:@(computer|desktop|web|mobile|vscode))?\b/g, (whole: string, key: string, view: string | undefined) => {
    if ((!Object.hasOwn(CATALOG, key) && !Object.hasOwn(GROUPS, key)) || (view === undefined && !/[A-Z]/.test(key))) return whole;
    return `${rowLabel({ id: key })}${view ? ` (${TEXT_VIEWS[view]})` : ''}`;
  });
  let checked = mapped.replace(/"[^"]*"/g, '""');
  for (const name of names) if (name) checked = checked.replace(new RegExp(escaped(name), 'g'), 'X');
  return CODE_LIKE.some((pattern) => pattern.test(checked)) ? fallback : mapped;
};

export const statusWord = (machine: Pick<Machine, 'online' | 'reach'>): string => (machine.reach === 'relay' ? 'Via relay' : machine.online ? 'Online' : 'Offline');

export const machineProblem = (machine: Pick<Machine, 'name' | 'error'>): string | undefined => {
  if (machine.error === undefined) return undefined;
  if (/\bHTTP\s*\d+/i.test(machine.error)) return `${machine.name} answered with an error. Try again in a moment.`;
  return closed(plainText(machine.error, `${machine.name} cannot be read right now. Try again in a moment.`, [machine.name]));
};
