import { GROUPS } from './catalog.ts';

export type Surface = 'web' | 'desktop' | 'vscode' | 'mobile';
export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
export type UnitId = string;
export type UnitValue = Record<string, Json>;
export type CategoryId = 'theme' | 'look' | 'sidebar' | 'chat' | 'files' | 'composer' | 'notifications' | 'models' | 'defaultModels' | 'personal' | 'layoutLists' | 'machine';
export type Schema =
  | { type: 'boolean' }
  | { type: 'number'; min?: number; max?: number; integer?: boolean }
  | { type: 'string'; enum?: readonly string[]; maxLength: number; nonBlank?: boolean }
  | { type: 'list'; item: Schema; set: boolean; maxItems: number }
  | { type: 'object'; fields: Record<string, Schema>; optional?: readonly string[] }
  | { type: 'record'; value: Schema; maxKeys: number }
  | { type: 'tagged'; tag: string; shapes: Record<string, Schema> };

export interface CatalogEntry {
  key: string;
  category: CategoryId;
  perSurface: boolean;
  schema: Schema;
  group?: string;
  compare?: false;
  reloadOnly?: boolean;
  requires?: 'model' | 'agent' | 'provider' | 'theme';
  companion?: Readonly<Record<string, Json>>;
  clearWith?: '';
  scope?: 'instance';
  defaultOn: boolean;
}

export interface Head { unit: UnitId; rev: number; value: UnitValue; origin: string; at: number }
export type Mode = 'follow' | 'keepLocal';
export type Stage = 'unjoined' | 'awaitingSeed' | 'firstReview' | 'active';
export type InboxStatus = 'pending' | 'notNow' | 'conflict' | 'blocked' | 'unsupported' | 'didNotStick';
export interface InboxEntry { unit: UnitId; rev: number; value: UnitValue; origin: string; status: InboxStatus; reason?: string; unknown?: boolean; localShown: UnitValue }
export interface OutboxEntry { changeId: string; unit: UnitId; value: UnitValue; parentRev: number }
export interface UnitState { head?: Head; base?: { rev: number; value: UnitValue }; mode: Mode; inbox?: InboxEntry; outbox?: OutboxEntry }
export interface RecentApply { unit: UnitId; before: UnitValue; applied: UnitValue; at: number; reapplied: boolean }

export const SURFACES: readonly Surface[] = ['web', 'desktop', 'vscode', 'mobile'];

export const isSurface = (value: unknown): value is Surface => SURFACES.includes(value as Surface);

export const unitsOf = (catalog: Readonly<Record<string, CatalogEntry>>): UnitId[] => {
  const units = new Set<UnitId>();
  for (const entry of Object.values(catalog)) {
    const base = entry.group ?? entry.key;
    units.add(base);
    if (entry.perSurface) for (const surface of SURFACES) units.add(`${base}@${surface}`);
  }
  return [...units];
};

export const keysOf = (unit: UnitId): string[] => {
  const base = unit.split('@')[0] ?? unit;
  return Object.hasOwn(GROUPS, base) ? [...GROUPS[base]!] : [base];
};

export const slotOf = (unit: UnitId): Surface | undefined => {
  const slot = unit.split('@')[1];
  return isSurface(slot) ? slot : undefined;
};

export const canonical = (value: Json): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).filter((key) => value[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key] as Json)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
};

const comparable = (schema: Schema | undefined, value: Json): string => {
  if (schema?.type === 'list' && Array.isArray(value)) {
    const items = value.map((item) => comparable(schema.item, item));
    return `[${(schema.set ? [...new Set(items)].sort() : items).join(',')}]`;
  }
  if (schema?.type === 'record' && value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${comparable(schema.value, value[key] as Json)}`).join(',')}}`;
  }
  return canonical(value);
};

export const unitEquals = (entries: readonly CatalogEntry[], a: UnitValue, b: UnitValue): boolean => {
  const byKey = new Map(entries.map((entry) => [entry.key, entry]));
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const entry = byKey.get(key);
    if (entry?.compare === false) continue;
    const inA = Object.hasOwn(a, key);
    if (inA !== Object.hasOwn(b, key)) return false;
    if (inA && comparable(entry?.schema, a[key] as Json) !== comparable(entry?.schema, b[key] as Json)) return false;
  }
  return true;
};
