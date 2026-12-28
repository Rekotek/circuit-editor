// Writes the generated symbol definitions to src/catalog/symbols/ (npm run symbols).
// The JSON files are the source of truth for the app; this script only saves drawing them by hand.
// A file whose content does not change is left alone.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSymbol } from '../src/model/symbol.ts';
import { loadTestFonts } from '../src/test-support/fonts.ts';
import { chipSymbols } from './symbols/chips.ts';
import { moduleSymbols } from './symbols/modules.ts';
import { simpleSymbols } from './symbols/simple.ts';
import { unitSymbols } from './symbols/units.ts';

const dir = 'src/catalog/symbols';
const face = loadTestFonts().regular;
const all = [
  ...simpleSymbols(),
  ...chipSymbols(face),
  ...moduleSymbols(face),
  ...unitSymbols(face),
];
const written: string[] = [];
for (const sym of all) {
  parseSymbol(sym);
  const file = join(dir, `${sym.id}.json`);
  const before = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as unknown) : null;
  if (JSON.stringify(before) === JSON.stringify(sym)) continue;
  writeFileSync(file, `${JSON.stringify(sym, null, 2)}\n`);
  written.push(file);
}
if (written.length > 0)
  execFileSync('npx', ['prettier', '--write', ...written], { stdio: 'ignore' });

// The lock remembers the content of every published version. An entry is only ever added: a
// symbol whose content changes must get a new version (src/catalog/versions.test.ts).
const lockFile = 'src/catalog/symbols.lock.json';
const lock = JSON.parse(readFileSync(lockFile, 'utf8')) as Record<string, string>;
let added = 0;
for (const name of readdirSync(dir).sort()) {
  const sym = JSON.parse(readFileSync(join(dir, name), 'utf8')) as { id: string; version: number };
  const key = `${sym.id}@${sym.version}`;
  if (lock[key] !== undefined) continue;
  lock[key] = createHash('sha256').update(JSON.stringify(sym)).digest('hex').slice(0, 16);
  added++;
}
if (added > 0) {
  const sorted = Object.fromEntries(Object.entries(lock).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(lockFile, `${JSON.stringify(sorted, null, 2)}\n`);
  console.log(`symbols.lock.json: ${added} added`);
}
console.log(written.length === 0 ? 'symbols: nothing changed' : written.join('\n'));
