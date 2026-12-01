import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

type BuildResult = { success: boolean; logs: { message: string }[]; outputs: { size: number; text(): Promise<string> }[] };
type Bundler = { build(options: { entrypoints: string[]; format: 'esm' | 'iife'; target: 'node' | 'browser'; minify: boolean }): Promise<BuildResult> };

const targets: Record<string, { entry: string; out: string; node: boolean }> = {
  service: { entry: 'src/service/main.ts', out: 'service/main.js', node: true },
  panel: { entry: 'src/panel/main.ts', out: 'panel/main.js', node: false },
};

const bun = (globalThis as { Bun?: Bundler }).Bun;
if (!bun) {
  console.error('Run this script with Bun: bun run scripts/build.ts service panel');
  process.exit(1);
}

const names = process.argv.slice(2);
if (names.length === 0 || names.some((name) => !targets[name])) {
  console.error(`Usage: bun run scripts/build.ts ${Object.keys(targets).join(' | ')} ...`);
  process.exit(1);
}

await import('./check-catalog.ts');

for (const name of names) {
  const target = targets[name]!;
  const result = await bun.build({
    entrypoints: [resolve(target.entry)],
    format: target.node ? 'esm' : 'iife',
    target: target.node ? 'node' : 'browser',
    minify: !target.node,
  });
  const artifact = result.outputs[0];
  if (!result.success || !artifact) {
    console.error(result.logs.map((log) => log.message).join('\n') || `Build failed: ${target.entry}`);
    process.exit(1);
  }
  await mkdir(dirname(resolve(target.out)), { recursive: true });
  await writeFile(resolve(target.out), await artifact.text());
  console.log(`${target.out}  ${(artifact.size / 1024).toFixed(1)} KB`);
}
