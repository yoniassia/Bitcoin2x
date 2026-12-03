// Lets `node --test explorer/test/` work on every supported Node version.
// Node 22+ treats a directory argument as a module path and runs this index.js, so it
// loads every *.test.js here. Node 20 scans the directory itself and runs each test file
// (and this one as a plain file), so in that case this file does nothing.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const entry = process.argv[1] ? path.resolve(process.argv[1]) : '';

if (entry === here) {
  for (const f of fs.readdirSync(here).filter((n) => n.endsWith('.test.js')).sort()) {
    await import(pathToFileURL(path.join(here, f)).href);
  }
}
