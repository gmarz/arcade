// Runs the server tests and every game's tests (games/*/tests/*.js).
'use strict';

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const suites = [path.join(__dirname, 'server.test.js')];
for (const game of fs.readdirSync(path.join(root, 'games'))) {
  const dir = path.join(root, 'games', game, 'tests');
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir).sort()) if (f.endsWith('.js')) suites.push(path.join(dir, f));
}

let failures = 0;
for (const file of suites) {
  console.log(`\n=== ${path.relative(root, file)} ===`);
  const r = spawnSync(process.execPath, [file], { stdio: 'inherit' });
  if (r.status !== 0) failures++;
}
console.log(`\n${suites.length - failures}/${suites.length} test suites passed`);
process.exit(failures ? 1 : 0);
