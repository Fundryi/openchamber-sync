import { readFileSync } from 'node:fs';
import { CATALOG, NEVER_SYNC } from '../src/shared/catalog.ts';

const registryPath = 'node_modules/@openchamber/web/build/server/lib/settings/settings-registry.json';
const { version } = JSON.parse(readFileSync('node_modules/@openchamber/web/package.json', 'utf8')) as { version: string };
const registry = JSON.parse(readFileSync(registryPath, 'utf8')) as { fields: Record<string, { scope: string; perSurface?: boolean; owner?: string; secret?: boolean; computed?: boolean; derived?: boolean }> };
const FORBIDDEN_NAME = /path|dir|director|url|tunnel|project|bookmark|port|host|token|install|binary|shell|password/i;

const problems: string[] = [];
for (const entry of Object.values(CATALOG)) {
  const field = registry.fields[entry.key];
  if (!field) problems.push(`${entry.key}: not in the registry`);
  else if (field.scope !== (entry.scope ?? 'profile')) problems.push(`${entry.key}: scope is ${field.scope}, catalog says ${entry.scope ?? 'profile'}`);
  else if (entry.scope === 'instance' && (field.owner !== undefined || field.secret || field.computed || field.derived || FORBIDDEN_NAME.test(entry.key))) problems.push(`${entry.key}: not a portable machine setting`);
  else if ((field.perSurface === true) !== entry.perSurface) problems.push(`${entry.key}: registry perSurface is ${field.perSurface === true}, catalog says ${entry.perSurface}`);
}
for (const [key, field] of Object.entries(registry.fields)) {
  if (field.scope === 'profile' && !Object.hasOwn(CATALOG, key) && !NEVER_SYNC.includes(key)) problems.push(`${key}: profile key in neither CATALOG nor NEVER_SYNC`);
}
for (const key of NEVER_SYNC) {
  if (!registry.fields[key]) problems.push(`${key}: in NEVER_SYNC but not in the registry`);
}

if (problems.length > 0) {
  console.error(`Catalog does not match @openchamber/web ${version}:\n${problems.join('\n')}`);
  process.exit(1);
}
console.log(`Catalog matches @openchamber/web ${version}: ${Object.keys(CATALOG).length} synced, ${NEVER_SYNC.length} never.`);
