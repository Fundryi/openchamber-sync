export type TabId = 'extensions' | 'accounts' | 'harness';
export type ToolId = 'claude' | 'codex' | 'opencode';
export type Compare = 'parent' | 'same' | 'different' | 'missing' | 'extra' | 'noParent';
export type MachineTab = { state: 'ready'; at: number } | { state: 'loading' } | { state: 'unavailable'; text: string };

export interface ExtensionInfo {
  id: string;
  name: string;
  version?: string;
  enabled: boolean;
  source: 'git' | 'zip' | 'folder';
  gitUrl?: string;
  ref?: string;
  requested: string[];
  granted: string[];
}
export type ExtensionCell = null | { present: false } | (ExtensionInfo & { present: true; approved: boolean; compare: 'parent' | 'same' | 'older' | 'newer' | 'different' | 'noParent' });
export type ExtensionAction =
  | { kind: 'copy'; from: string; to: string; approvals: string[]; text: string }
  | { kind: 'update'; to: string; text: string }
  | { kind: 'refused'; from: string; to: string; text: string };
export interface ExtensionRow { id: string; name: string; self: boolean; perMachine: Record<string, ExtensionCell>; actions: Record<string, ExtensionAction> }
export interface ExtensionsTab { ok: true; parentId?: string; machines: Record<string, MachineTab>; extensions: ExtensionRow[] }

export type CompareCell = null | { present: false; compare: Compare } | { present: true; text: string; compare: Compare; models?: { missing: string[]; extra: string[] } };
export interface CompareRow { key: string; label: string; file?: ToolId; perMachine: Record<string, CompareCell> }
export type AccountSectionId = 'codeHosts' | 'gitIdentities' | 'trackers' | 'providers' | 'agents' | 'mcp';
export interface AccountsTab { ok: true; parentId?: string; machines: Record<string, MachineTab>; sections: { id: AccountSectionId; label: string; rows: CompareRow[] }[] }

export type ToolSectionId = 'settings' | 'plugins' | 'mcp' | 'instructions';
export interface ToolBlock { id: ToolId; label: string; perMachine: Record<string, null | { installed: boolean }>; sections: { id: ToolSectionId; label: string; rows: CompareRow[] }[] }
export interface HarnessTab { ok: true; parentId?: string; machines: Record<string, MachineTab>; tools: ToolBlock[] }

export type DiffLine = { kind: 'same' | 'removed' | 'added'; text: string };
export interface FileSide { machineId: string; text: string | null; tooLarge: boolean }
export type HarnessDiff = { ok: true; file: ToolId; parent: FileSide; machine: FileSide; lines: DiffLine[]; truncated: boolean } | { ok: false; code: string; text: string };

export type TabAnswer = { ok: true; text: string } | { ok: false; code: string; text: string };

export const MAX_INSTRUCTION_BYTES = 200 * 1024;
