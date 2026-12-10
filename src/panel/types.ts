import type { CategoryId, UnitValue } from '../shared/types.ts';
import type { AccountsTab, ExtensionsTab, HarnessTab, TabId, ToolId } from '../shared/tabs.ts';
import type { Client, Result } from './client.ts';

export type View = 'all' | 'computer' | 'desktop' | 'web' | 'mobile';
export type MainWindow = 'desktop' | 'web';
export type DiffState = 'differs' | 'keepDifferent' | 'notFollowed' | 'blocked' | 'didNotStick';
export type ApplyOutcome = 'applied' | 'stale' | 'blocked' | 'failed' | 'offline';

export interface Machine { id: string; name: string; online: boolean; error?: string; isParent: boolean; lastReadAt?: number; source: 'app' | 'link'; thisMachine: boolean; copy: Copy; copyVersion?: string; managedBy?: string; deviceLabel?: string; mainWindow?: MainWindow; plainHttp?: boolean; reach?: 'direct' | 'relay' | 'offline' }
export interface Received { at: number; rowId: string; from: string }
export type Signal = 'seen' | 'notSeen' | 'unknown' | 'reload';
export type Copy = 'ready' | 'missing' | 'outdated' | 'managedElsewhere' | 'unknown';
export interface AppConnection { key: string; name: string; added: boolean }
export type Fix = 'reset' | 'force';
export interface Difference { machineId: string; state: DiffState; reason?: string; since: number; changedOn: 'parent' | 'machine' | 'unknown'; fix?: Fix }
export interface SlotValue { value: UnitValue | null; hash: string }
export interface RowValue extends SlotValue { slots?: Record<MainWindow, SlotValue> }
export interface Row {
  id: string;
  group?: string;
  category: CategoryId;
  keys: string[];
  view: View;
  reloadOnly: boolean;
  values: Record<string, RowValue>;
  differences: Difference[];
}
export interface HistoryEntry {
  at: number;
  text: string;
  kind?: 'applied' | 'didNotStick' | 'parent' | 'follow' | 'keepDifferent' | 'machineAdded' | 'machineRemoved' | 'machineRenamed';
  rowId?: string;
  from?: string;
  to?: string;
  category?: CategoryId;
  on?: boolean;
}
export interface Follow { categories: Partial<Record<CategoryId, boolean>>; keepDifferent: string[] }
export interface State {
  machines: Machine[];
  parentId?: string;
  categories: { id: CategoryId; label: string; defaultOn: boolean }[];
  follow: Record<string, Follow>;
  rows: Row[];
  counts: { differences: number; new: number };
  lastSeenAt: number;
  history: HistoryEntry[];
  notices: { id: string; tone: 'info' | 'warning' | 'error'; text: string }[];
  appConnections: AppConnection[];
  hiddenConnections: { key: string; name: string }[];
  managedBy?: string;
  received: Received[];
  separateWindows: boolean;
}

export type Screen = { kind: 'overview' } | { kind: 'add' } | { kind: 'machine'; id: string } | { kind: 'history' } | { kind: 'file'; file: ToolId; label: string; machine: string };
export type PanelTab = 'settings' | TabId;
export type TabData = ExtensionsTab | AccountsTab | HarnessTab;
export interface Said { tone: 'info' | 'success' | 'warning' | 'error'; title: string; body?: string }

export interface App {
  client: Client;
  state: () => State;
  now: () => number;
  narrow: () => boolean;
  act: (work: () => Promise<Result<State>>, failed: string, done?: Said) => Promise<boolean>;
  apply: (items: readonly ApplyItem[]) => Promise<void>;
  say: (notice: Said) => void;
  go: (screen: Screen) => void;
  redraw: () => void;
}

export interface ApplyItem { rowId: string; from: string; to: string; fromHash: string; toHash: string; mode?: Fix }
export interface ApplyResult { rowId: string; to: string; result: ApplyOutcome; text?: string; signal?: Signal }
