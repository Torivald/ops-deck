'use strict';
// Every core module the page uses must be bundled into dist/ops-deck.html (a missing one fails silently at run time).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
test('page destructures only modules that the build wraps', () => {
  const app = fs.readFileSync(path.join(root, 'app/app.js'), 'utf8');
  const build = fs.readFileSync(path.join(root, 'scripts/build.js'), 'utf8');
  const m = /const \{([^}]+)\} = window\.OpsCore;/.exec(app);
  const names = m[1].split(',').map((x) => x.trim()).filter(Boolean).map((x) => x.split(':')[0].trim());
  const special = new Set(['version', 'changelog']); // values the build injects directly, not modules
  for (const n of names) if (!special.has(n)) assert.ok(build.includes(`wrap('${n}',`), 'module not bundled: ' + n);
});
