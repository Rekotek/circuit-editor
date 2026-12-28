// Writes the example cards (npm run examples): examples/*.json — files the «Импорт» button of
// «Мои схемы» accepts — and migrations/0002_examples.sql, the same documents as starting data.
// src/examples/examples.test.ts fails when these files are stale.
import { mkdirSync, writeFileSync } from 'node:fs';
import { exampleFiles } from '../src/examples/files.ts';

mkdirSync('examples', { recursive: true });
for (const f of exampleFiles()) {
  writeFileSync(f.path, f.content);
  console.log(f.path, f.content.length);
}
