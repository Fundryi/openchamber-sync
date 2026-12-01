import { createHash } from 'node:crypto';

import { CATALOG } from '../shared/catalog.ts';
import { keysOf, unitsOf } from '../shared/types.ts';
import type { CatalogEntry, Json, UnitId, UnitValue } from '../shared/types.ts';
import builtin from './builtin-themes.json' with { type: 'json' };
import type { Target } from './reader.ts';

export interface Availability { supported: boolean; blocked?: string; unknown?: string }
export interface AvailabilityDeps { fetch?: typeof fetch; now?: () => number }

type Kind = 'model' | 'provider' | 'agent';
type RemoteRef = { kind: Kind; id: string; variant?: string; bareProvider?: string };
type Ref = RemoteRef | { kind: 'theme'; id: string };
type Verdict = { missing: string } | { unknown: string } | undefined;
export type ModelEntry = { id: string; modelID: string; providerID: string; variants: string[]; enabled: boolean };
export type ModelSlot = { providerID?: string; id?: string; modelID?: string; entry?: ModelEntry };
export type ModelLookup = { state: 'found'; entry: ModelEntry } | { state: 'absent' } | { state: 'unprovable' };
export type RemoteCatalog =
  | { ok: true; models: ModelSlot[]; ids: Set<string>; malformed: number }
  | { ok: false; reason: string };
type ThemeList = { ok: true; ids: Set<string>; malformed: number } | { ok: false; reason: string };

const CACHE_MS = 60_000;
const CALL_TIMEOUT_MS = 10_000;
const MODEL_TYPES = ['chat', 'image'];
const AUTO_MODEL = { provider: 'openchamber', model: 'auto' };
const BARE_MODEL_PROVIDER: Readonly<Record<string, string>> = { zenModel: 'zen' };
const THEME_ALIASES: Record<string, string> = { 'app-light': 'flexoki-light', 'app-dark': 'flexoki-dark' };
const BUILTIN_THEMES: ReadonlySet<string> = new Set(builtin.ids);
const UNITS: ReadonlySet<string> = new Set(unitsOf(CATALOG));

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const field = (value: unknown, key: string): unknown => (value !== null && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined);
const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const routeOf = (kind: Kind | 'config/themes'): string => `GET /api/${kind}`;

const modelEntryOf = (entry: unknown): ModelEntry | undefined => {
  if (!isRecord(entry)) return undefined;
  const { id, modelID, providerID, variants, enabled } = entry;
  if (!nonEmpty(id) || !nonEmpty(modelID) || !nonEmpty(providerID) || !Array.isArray(variants) || typeof enabled !== 'boolean') return undefined;
  const variantIds = variants.map((variant) => field(variant, 'id'));
  if (!variantIds.every(nonEmpty)) return undefined;
  return { id, modelID, providerID, variants: variantIds, enabled };
};

const modelSlotOf = (raw: unknown): ModelSlot => {
  const text = (key: string): string | undefined => {
    const value = field(raw, key);
    return nonEmpty(value) ? value : undefined;
  };
  const entry = modelEntryOf(raw);
  const slot: ModelSlot = { providerID: text('providerID'), id: text('id'), modelID: text('modelID') };
  if (entry !== undefined) slot.entry = entry;
  return slot;
};

export const parseRemoteCatalog = (kind: Kind, body: unknown, name = 'that machine'): RemoteCatalog => {
  if (!isRecord(body) || !nonEmpty(field(body.location, 'directory')) || !Array.isArray(body.data)) {
    return { ok: false, reason: `${routeOf(kind)} on ${name} returned an unexpected shape` };
  }
  const models: ModelSlot[] = [];
  const ids = new Set<string>();
  let malformed = 0;
  for (const entry of body.data) {
    if (kind === 'model') {
      const slot = modelSlotOf(entry);
      if (slot.entry === undefined) malformed += 1;
      models.push(slot);
      continue;
    }
    const id = field(entry, 'id');
    if (isRecord(entry) && nonEmpty(id)) ids.add(id);
    else malformed += 1;
  }
  return { ok: true, models, ids, malformed };
};

export const findModel = (models: readonly ModelSlot[], provider: string, model: string): ModelLookup => {
  const own = models.filter((slot) => slot.providerID === provider);
  const exact = own.find((slot) => slot.id === model);
  if (exact !== undefined) return exact.entry === undefined ? { state: 'unprovable' } : { state: 'found', entry: exact.entry };
  const fallback = own.find((slot) => slot.entry?.modelID === model)?.entry;
  if (fallback !== undefined) return { state: 'found', entry: fallback };
  const tainted = models.some((slot) => slot.entry === undefined && (slot.providerID === provider || slot.providerID === undefined));
  return tainted ? { state: 'unprovable' } : { state: 'absent' };
};

export const themeIdOf = (raw: unknown): string | undefined => {
  if (!raw || typeof raw !== 'object') return undefined;
  const metadata = field(raw, 'metadata');
  const colors = field(raw, 'colors');
  if (!metadata || typeof metadata !== 'object' || !colors || typeof colors !== 'object') return undefined;
  const id = field(metadata, 'id');
  const variant = field(metadata, 'variant');
  if (!nonEmpty(id) || !nonEmpty(field(metadata, 'name')) || (variant !== 'light' && variant !== 'dark')) return undefined;
  const primary = field(colors, 'primary');
  const surface = field(colors, 'surface');
  const interactive = field(colors, 'interactive');
  const status = field(colors, 'status');
  const syntax = field(colors, 'syntax');
  const syntaxBase = syntax && typeof syntax === 'object' ? field(syntax, 'base') : undefined;
  if (!primary || !surface || !interactive || !status || !syntaxBase) return undefined;
  const required = [
    field(primary, 'base'),
    ...['background', 'foreground', 'muted', 'mutedForeground', 'elevated'].map((key) => field(surface, key)),
    field(interactive, 'border'),
    ...['error', 'warning', 'success', 'info'].map((key) => field(status, key)),
    ...['keyword', 'string', 'number', 'function', 'variable', 'type', 'comment', 'operator'].map((key) => field(syntaxBase, key)),
  ];
  return required.every(nonEmpty) ? id.trim() : undefined;
};

const variantKeyOf = (entry: CatalogEntry, keys: readonly string[]): string | undefined =>
  entry.group === undefined ? undefined : keys.find((key) => key.endsWith('Variant') && CATALOG[key]?.group === entry.group);

const refsOf = (value: Record<string, Json>, entries: readonly CatalogEntry[]): Ref[] => {
  const keys = Object.keys(value);
  const refs: Ref[] = [];
  for (const entry of entries) {
    const current = value[entry.key];
    if (entry.requires === 'provider' && Array.isArray(current)) {
      for (const id of current) if (typeof id === 'string') refs.push({ kind: 'provider', id });
      continue;
    }
    if (entry.requires === undefined || typeof current !== 'string') continue;
    if (entry.requires !== 'model') {
      refs.push({ kind: entry.requires, id: current });
      continue;
    }
    const ref: RemoteRef = { kind: 'model', id: current };
    const variantKey = variantKeyOf(entry, keys);
    const variant = variantKey === undefined ? undefined : value[variantKey];
    if (typeof variant === 'string') ref.variant = variant;
    const bareProvider = BARE_MODEL_PROVIDER[entry.key];
    if (bareProvider !== undefined) ref.bareProvider = bareProvider;
    refs.push(ref);
  }
  return refs;
};

const resolveModel = (ref: RemoteRef): { provider: string; model: string } | undefined => {
  const value = ref.id.trim();
  const separator = value.indexOf('/');
  if (separator < 0) return value && ref.bareProvider ? { provider: ref.bareProvider, model: value } : undefined;
  const provider = value.slice(0, separator).trim();
  const model = value.slice(separator + 1).trim();
  return provider && model ? { provider, model } : undefined;
};

export const parseThemeList = (body: unknown, name = 'that machine'): ThemeList => {
  const themes = field(body, 'themes');
  if (!isRecord(body) || !Array.isArray(themes)) return { ok: false, reason: `${routeOf('config/themes')} on ${name} returned an unexpected shape` };
  const ids = new Set<string>();
  let malformed = 0;
  for (const theme of themes) {
    const id = themeIdOf(theme);
    if (id === undefined) malformed += 1;
    else ids.add(id);
  }
  return { ok: true, ids, malformed };
};

export const createAvailability = (deps: AvailabilityDeps = {}) => {
  const doFetch = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  const cache = new Map<string, { at: number; value: Promise<unknown> }>();

  const cached = <T>(key: string, load: () => Promise<T>): Promise<T> => {
    const at = now();
    const hit = cache.get(key);
    if (hit && at - hit.at < CACHE_MS) return hit.value as Promise<T>;
    for (const [stale, entry] of cache) if (at - entry.at >= CACHE_MS) cache.delete(stale);
    const value = load();
    cache.set(key, { at, value });
    return value;
  };

  const getJson = async (target: Target, route: string, search: string): Promise<{ ok: true; body: unknown } | { ok: false; reason: string }> => {
    let response: Response;
    try {
      response = await doFetch(`${target.url.replace(/\/+$/, '')}${route.slice(4)}${search}`, {
        headers: { Accept: 'application/json', Authorization: `Bearer ${target.bearer}` },
        redirect: 'manual',
        signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      });
    } catch {
      return { ok: false, reason: `${route} on ${target.name} could not be reached` };
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return { ok: false, reason: `${route} on ${target.name} answered ${response.status}` };
    }
    try {
      return { ok: true, body: await response.json() };
    } catch {
      return { ok: false, reason: `${route} on ${target.name} did not return JSON` };
    }
  };

  const keyOf = (target: Target, what: string): string => `${target.id}\n${target.url}\n${createHash('sha256').update(target.bearer).digest('hex')}\n${what}`;

  const catalog = (target: Target, kind: Kind): Promise<RemoteCatalog> => cached(keyOf(target, kind), async () => {
    const query = new URLSearchParams();
    if (kind === 'model') for (const type of MODEL_TYPES) query.append('types', type);
    const answer = await getJson(target, routeOf(kind), query.size > 0 ? `?${query.toString()}` : '');
    return answer.ok ? parseRemoteCatalog(kind, answer.body, target.name) : answer;
  });

  const themes = (target: Target): Promise<ThemeList> => cached(keyOf(target, 'themes'), async () => {
    const answer = await getJson(target, routeOf('config/themes'), '');
    return answer.ok ? parseThemeList(answer.body, target.name) : answer;
  });

  const checkTheme = async (id: string, target: Target): Promise<Verdict> => {
    if (BUILTIN_THEMES.has(THEME_ALIASES[id] ?? id)) return undefined;
    const list = await themes(target);
    if (!list.ok) return { unknown: `cannot check theme "${id}": ${list.reason}` };
    if (list.ids.has(id)) return undefined;
    if (list.malformed > 0) return { unknown: `cannot check theme "${id}": the theme list from ${target.name} has malformed entries` };
    return { missing: `theme "${id}" is not installed on ${target.name}` };
  };

  const checkRemote = async (ref: RemoteRef, target: Target): Promise<Verdict> => {
    const model = ref.kind === 'model' ? resolveModel(ref) : undefined;
    if (ref.kind === 'model' && model === undefined) return { unknown: `cannot check model "${ref.id}": it names no provider` };
    if (model !== undefined && model.provider === AUTO_MODEL.provider && model.model === AUTO_MODEL.model) return undefined;
    const name = model === undefined ? ref.id : `${model.provider}/${model.model}`;
    const listing = await catalog(target, ref.kind);
    if (!listing.ok) return { unknown: `cannot check ${ref.kind} "${name}": ${listing.reason}` };
    const unprovable: Verdict = { unknown: `cannot check ${ref.kind} "${name}": the list from ${target.name} has malformed entries` };
    if (model === undefined) {
      if (listing.ids.has(ref.id)) return undefined;
      return listing.malformed > 0 ? unprovable : { missing: `${ref.kind} "${name}" is not available on ${target.name}` };
    }
    const lookup = findModel(listing.models, model.provider, model.model);
    if (lookup.state === 'unprovable') return unprovable;
    if (lookup.state === 'absent') return { missing: `model "${name}" is not available on ${target.name}` };
    const { entry } = lookup;
    if (!entry.enabled) return { missing: `model "${name}" is turned off on ${target.name}` };
    if (ref.variant !== undefined && entry.variants.length > 0 && !entry.variants.includes(ref.variant)) {
      return { missing: `variant "${ref.variant}" of model "${name}" is not available on ${target.name}` };
    }
    return undefined;
  };

  const check = async (unit: UnitId, value: UnitValue, target: Target): Promise<Availability> => {
    if (!UNITS.has(unit)) return { supported: false };
    const allowed = keysOf(unit);
    const entries: CatalogEntry[] = [];
    for (const key of Object.keys(value)) {
      const entry = allowed.includes(key) ? CATALOG[key] : undefined;
      if (entry === undefined) return { supported: false };
      entries.push(entry);
    }
    const refs = refsOf(value, entries);
    const verdicts = await Promise.all(refs.map((ref) => (ref.kind === 'theme' ? checkTheme(ref.id, target) : checkRemote(ref, target))));
    const missing = [...new Set(verdicts.flatMap((verdict) => (verdict && 'missing' in verdict ? [verdict.missing] : [])))];
    if (missing.length > 0) return { supported: true, blocked: missing.join('; ') };
    const unknown = [...new Set(verdicts.flatMap((verdict) => (verdict && 'unknown' in verdict ? [verdict.unknown] : [])))];
    return unknown.length > 0 ? { supported: true, unknown: unknown.join('; ') } : { supported: true };
  };

  const forget = (machineId: string): void => {
    for (const key of cache.keys()) if (key.startsWith(`${machineId}\n`)) cache.delete(key);
  };

  return { check, forget };
};

export type AvailabilityChecker = ReturnType<typeof createAvailability>;
