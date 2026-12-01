import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { finished } from 'node:stream/promises';
import { run } from 'node:test';
import { spec } from 'node:test/reporters';

const files = readdirSync('test').filter((name) => name.endsWith('.test.ts')).sort().map((name) => resolve('test', name));
if (files.length === 0) {
  console.error('No test files in test/.');
  process.exit(1);
}

const reported = new Set<string>();
const count = (event: { name: string; file?: string }) => {
  if (event.file && resolve(event.name) !== resolve(event.file)) reported.add(resolve(event.file));
};
const stream = run({ files });
stream.on('test:pass', count);
stream.on('test:fail', (event) => {
  process.exitCode = 1;
  count(event);
});
const output = stream.compose(spec);
output.pipe(process.stdout);
await finished(output);

const missing = files.filter((file) => !reported.has(file));
if (missing.length > 0) {
  console.error(`Node reported ${files.length - missing.length} of ${files.length} test files. Not reported: ${missing.join(', ')}`);
  process.exitCode = 1;
}
