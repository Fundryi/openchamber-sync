import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const webDir = 'node_modules/@openchamber/web';
const assetsDir = join(webDir, 'dist/assets');
const { version } = JSON.parse(readFileSync(join(webDir, 'package.json'), 'utf8')) as { version: string };

const assetFiles = (): string[] => {
  try {
    return readdirSync(assetsDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
};

const fromBundle = (): string[] => {
  const ids = new Set<string>();
  for (const name of assetFiles().filter((file) => file.endsWith('.js'))) {
    for (const match of readFileSync(join(assetsDir, name), 'utf8').matchAll(/\{id:"([\w-]+)",name:"[^"]*",variant:"(?:light|dark)"/g)) {
      ids.add(match[1]!);
    }
  }
  return [...ids].sort();
};

const fromTag = async (): Promise<string[]> => {
  const folder = 'packages/ui/src/lib/theme/themes';
  const response = await fetch(`https://api.github.com/repos/openchamber/openchamber/contents/${folder}?ref=v${version}`);
  if (!response.ok) throw new Error(`No theme list in the bundle and no upstream tag v${version} (${response.status})`);
  const files = (await response.json()) as { name: string; download_url: string }[];
  const ids: string[] = [];
  for (const file of files.filter((entry) => entry.name.endsWith('.json'))) {
    const theme = (await (await fetch(file.download_url)).json()) as { metadata?: { id?: string } };
    if (theme.metadata?.id) ids.push(theme.metadata.id);
  }
  return [...new Set(ids)].sort();
};

let ids = fromBundle();
let source = `@openchamber/web ${version} dist/assets bundle`;
if (ids.length === 0) {
  ids = await fromTag();
  source = `openchamber/openchamber v${version} packages/ui/src/lib/theme/themes`;
}
if (ids.length === 0) {
  console.error('No built-in theme ids found.');
  process.exit(1);
}
mkdirSync('src/service', { recursive: true });
writeFileSync('src/service/builtin-themes.json', `${JSON.stringify({ source, ids }, null, 2)}\n`);
console.log(`builtin themes  ${ids.length}  from ${source}`);
