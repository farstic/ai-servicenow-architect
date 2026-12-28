// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
// ARC-09-C389 — an old Node.js is told what is missing, and is not shown a stack trace.
//
// `tools/snowarch/lib/steps/B00.mjs` imports `statfsSync`, which Node.js has since 18.15 and 19.6, and every command loads that file: on an
// older one each command ended in "does not provide an export named 'statfsSync'" before its first line. The entry asks the version first and
// loads the rest after it. The old Node.js is played by a module that is loaded before the entry and lowers the number.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { tempDir } from '../tools/snowarch/tests/helpers/temp.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ENTRY = 'tools/snowarch/bin/snowarch.mjs';
const source = readFileSync(join(root, ENTRY), 'utf8');
const remedies = JSON.parse(readFileSync(join(root, 'tools/snowarch/lib/remedies.json'), 'utf8'));
const floor = Number(JSON.parse(readFileSync(join(root, 'engine.config.json'), 'utf8')).floors.node.split('.')[0]);

/** The entry under a Node.js that says it is `version`. */
function under(t, version) {
  const play = join(tempDir('old-node-', t), 'play.mjs');
  writeFileSync(play, `Object.defineProperty(process.versions, 'node', { value: '${version}' });\n`);
  return spawnSync(process.execPath, ['--import', pathToFileURL(play).href, join(root, ENTRY), '--help'], { cwd: root, encoding: 'utf8' });
}

test('ARC-09-C389 — a Node.js below the floor is told the version, the place and the way to get one, with exit 3', (t) => {
  const old = under(t, '18.12.1');
  assert.equal(old.status, 3, old.stdout + old.stderr);
  assert.equal(old.stdout, '', 'nothing of the CLI ran');
  assert.ok(old.stderr.startsWith(`snowarch: Node.js ${floor}+ is required; this window finds 18.12.1 at ${process.execPath}.\n`), old.stderr);
  assert.ok(old.stderr.includes(remedies.node[process.platform] ?? remedies.node.default), old.stderr);
  assert.doesNotMatch(old.stderr, /^\s+at /m, 'a stack trace');
  // The floor itself passes.
  const at = under(t, `${floor}.0.0`);
  assert.equal(at.status, 0, at.stderr);
  assert.match(at.stdout, /usage/i);
});

test('ARC-09-C389 — the entry loads nothing of the product before it has asked, and asks for the floor of engine.config.json', () => {
  const statics = [...source.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]);
  assert.deepEqual(statics, ['node:fs', 'node:os'], 'a static import is loaded before the version is asked');
  assert.match(source, new RegExp(`^const NODE_FLOOR = ${floor};`, 'm'));
});
