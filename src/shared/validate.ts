import { BUILTIN_SIDEBAR_SECTIONS, CATALOG, GROUPS } from './catalog.ts';
import { canonical, isSurface } from './types.ts';
import type { Json, Schema, UnitId, UnitValue } from './types.ts';

export const MAX_UNIT_BYTES = 32 * 1024;

const SESSION_COST_DEFAULTS = { warn: 5, critical: 20 } as const;

const isPlainObject = (value: unknown): value is Record<string, Json> => value !== null && typeof value === 'object' && !Array.isArray(value);

const check = (schema: Schema, value: Json, path: string): string | undefined => {
  switch (schema.type) {
    case 'boolean':
      return typeof value === 'boolean' ? undefined : `${path} must be true or false`;
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) return `${path} must be a number`;
      if (schema.integer && !Number.isInteger(value)) return `${path} must be a whole number`;
      if (schema.min !== undefined && value < schema.min) return schema.min === Number.MIN_VALUE ? `${path} must be above 0` : `${path} is below ${schema.min}`;
      if (schema.max !== undefined && value > schema.max) return `${path} is above ${schema.max}`;
      return undefined;
    case 'string':
      if (typeof value !== 'string') return `${path} must be text`;
      if (schema.enum && !schema.enum.includes(value)) return `${path} is not one of ${schema.enum.join(', ')}`;
      if (schema.nonBlank && value.trim() === '') return `${path} must not be blank`;
      return value.length > schema.maxLength ? `${path} is longer than ${schema.maxLength} characters` : undefined;
    case 'list':
      if (!Array.isArray(value)) return `${path} must be a list`;
      if (value.length > schema.maxItems) return `${path} has more than ${schema.maxItems} items`;
      for (const [index, item] of value.entries()) {
        const reason = check(schema.item, item, `${path}[${index}]`);
        if (reason) return reason;
      }
      return undefined;
    case 'object':
      if (!isPlainObject(value)) return `${path} must be an object`;
      for (const key of Object.keys(value)) {
        if (!Object.hasOwn(schema.fields, key)) return `${path}.${key} is not a known field`;
      }
      for (const [key, field] of Object.entries(schema.fields)) {
        if (!Object.hasOwn(value, key)) {
          if (schema.optional?.includes(key)) continue;
          return `${path}.${key} is missing`;
        }
        const reason = check(field, value[key] as Json, `${path}.${key}`);
        if (reason) return reason;
      }
      return undefined;
    case 'record': {
      if (!isPlainObject(value)) return `${path} must be an object`;
      const keys = Object.keys(value);
      if (keys.length > schema.maxKeys) return `${path} has more than ${schema.maxKeys} entries`;
      for (const key of keys) {
        const reason = check(schema.value, value[key] as Json, `${path}.${key}`);
        if (reason) return reason;
      }
      return undefined;
    }
    case 'tagged': {
      if (!isPlainObject(value)) return `${path} must be an object`;
      const tag = value[schema.tag];
      if (typeof tag !== 'string' || !Object.hasOwn(schema.shapes, tag)) return `${path}.${schema.tag} is not one of ${Object.keys(schema.shapes).join(', ')}`;
      return check(schema.shapes[tag]!, value, path);
    }
  }
};

export const stripToSchema = (schema: Schema, value: Json): Json => {
  switch (schema.type) {
    case 'list':
      return Array.isArray(value) ? value.map((item) => stripToSchema(schema.item, item)) : value;
    case 'record':
      return isPlainObject(value) ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, stripToSchema(schema.value, item)])) : value;
    case 'object':
      return isPlainObject(value) ? Object.fromEntries(Object.keys(schema.fields).filter((key) => Object.hasOwn(value, key)).map((key) => [key, stripToSchema(schema.fields[key]!, value[key] as Json)])) : value;
    case 'tagged': {
      if (!isPlainObject(value)) return value;
      const tag = value[schema.tag];
      return typeof tag === 'string' && Object.hasOwn(schema.shapes, tag) ? stripToSchema(schema.shapes[tag]!, value) : value;
    }
    default:
      return value;
  }
};

export const stripUnit = (value: UnitValue): UnitValue => Object.fromEntries(Object.entries(value).map(([key, item]) => [key, CATALOG[key] ? stripToSchema(CATALOG[key]!.schema, item as Json) : item]));

export const validateUnit = (unit: UnitId, value: UnitValue): { ok: true } | { ok: false; reason: string } => {
  const [base = '', slot, ...rest] = unit.split('@');
  if (rest.length > 0 || (slot !== undefined && !isSurface(slot))) return { ok: false, reason: `${unit} has an unknown slot` };
  const keys = Object.hasOwn(GROUPS, base) ? GROUPS[base] : Object.hasOwn(CATALOG, base) && !CATALOG[base]!.group ? [base] : undefined;
  if (!keys) return { ok: false, reason: `${unit} is not a known unit` };
  if (slot !== undefined && !keys.every((key) => CATALOG[key]?.perSurface)) return { ok: false, reason: `${base} has no ${slot} slot` };
  if (!isPlainObject(value)) return { ok: false, reason: `${unit} value must be an object` };
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) return { ok: false, reason: `${key} is not part of ${unit}` };
    const entry = CATALOG[key];
    if (!entry) return { ok: false, reason: `${key} is not a known key` };
    const reason = check(entry.schema, value[key] as Json, key);
    if (reason) return { ok: false, reason };
  }
  if (base === 'sessionCost') {
    const warn = (value.sessionCostWarnThreshold ?? SESSION_COST_DEFAULTS.warn) as number;
    const critical = (value.sessionCostCriticalThreshold ?? SESSION_COST_DEFAULTS.critical) as number;
    if (warn >= critical) return { ok: false, reason: `sessionCostWarnThreshold (${warn}) must be below sessionCostCriticalThreshold (${critical})` };
  }
  if (Array.isArray(value.sidebarSections)) {
    const seen = new Set<string>();
    for (const [index, section] of value.sidebarSections.entries()) {
      const id = isPlainObject(section) && typeof section.id === 'string' ? section.id.trim() : '';
      if (seen.has(id)) return { ok: false, reason: `sidebarSections[${index}].id ${JSON.stringify(id)} is used twice` };
      if (isPlainObject(section) && section.kind === 'custom' && BUILTIN_SIDEBAR_SECTIONS.includes(id)) return { ok: false, reason: `sidebarSections[${index}].id ${JSON.stringify(id)} is reserved for a built-in section` };
      seen.add(id);
    }
  }
  const bytes = new TextEncoder().encode(canonical(value)).length;
  return bytes > MAX_UNIT_BYTES ? { ok: false, reason: `${unit} is ${bytes} bytes, more than ${MAX_UNIT_BYTES}` } : { ok: true };
};
