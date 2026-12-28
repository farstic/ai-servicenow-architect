// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C398 — every `snowarch` command that the product prints exists.
 *
 * The doctor's SV-03 sent the reader to `instance set-url`, which no release ever had; the user guide's page said so, and nothing in the tree was red. The
 * sources are read as text: a command is what follows the launcher's spelling (`${cli}`, `${SPELL.cli}`, `${cliSpelling()}`, `<cli>`), and it is held against
 * the tables from which the product itself takes its commands and prints its help. `tests/user-guide-html.test.mjs` does the same for the page.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { COMMANDS } from '../tools/snowarch/lib/cli.mjs';
import { SUB_COMMANDS, STORE_SUB_COMMANDS } from '../packages/snowarch/dist/cli/help-tables.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const usageOf = (verb) => { const u = COMMANDS[verb].usage; return typeof u === 'function' ? u({ platform: 'linux', env: {} }) : String(u); };

/** The commands with a second word of their own, and which words those are. After any other command the next word is prose. */
const SUBS = {
  instance: ['add', ...Object.keys(SUB_COMMANDS)], store: Object.keys(STORE_SUB_COMMANDS), mode: ['live', 'design'],
  docs: ['sync', 'verify', 'status', 'lookup'], licence: [...usageOf('licence').matchAll(/^ {2}([a-z][a-z-]*)\b/gm)].map((m) => m[1]),
};
/** Text after a launcher that is a sentence and no command: the file, and the words. */
const PROSE = [['packages/snowarch/src/errors/codes.ts', 'and in'], ['*', 'docs family']];

const PRINTED = /(?:\$\{[^{}]*\bcli(?:\(\))?\}|\$\{cli(?:Spelling|Of)\([^)]*\)\}|<cli>) ([a-z][a-z-]*)(?: ([a-z][a-z-]*))?/g;

/** The commands in `text` that the product does not have. */
export function unknownCommands(text) {
  return [...text.matchAll(PRINTED)].filter(([, verb, sub]) => !(verb === 'help' || Object.hasOwn(COMMANDS, verb)) || (sub && SUBS[verb] && !SUBS[verb].includes(sub)))
    .map(([, verb, sub]) => [verb, sub].filter(Boolean).join(' '));
}

const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : /\.(?:mjs|ts|json)$/.test(name) ? [path] : [];
});

test('ARC-09-C398 — every snowarch command that the product prints is one that it has', () => {
  const found = []; let seen = 0;
  for (const file of ['packages/snowarch/src', 'packages/contract/gen', 'tools/snowarch/lib', 'tools/snowarch/hooks'].flatMap((d) => walk(join(root, d)))) {
    const text = readFileSync(file, 'utf8');
    seen += [...text.matchAll(PRINTED)].length;
    const rel = relative(root, file).split('\\').join('/');
    for (const command of unknownCommands(text)) if (!PROSE.some(([f, words]) => (f === '*' || f === rel) && words === command)) found.push(`${rel}: ${command}`);
  }
  assert.ok(seen > 150, `only ${seen} printed commands were read: the reader no longer sees them`);
  assert.deepEqual(found, []);
});

test('ARC-09-C398 — the reader sees a command that is not there, in each spelling', () => {
  assert.deepEqual(unknownCommands('`${cli} instance set-url x`, `${SPELL.cli} store erase`, `${cliSpelling()} fly`, "<cli> mode dead"'), ['instance set-url', 'store erase', 'fly', 'mode dead']);
  assert.deepEqual(unknownCommands('`run ${cli} doctor again`, `${cli} instance add <label>`, `${cliSpelling(platform, env)} mode live`'), []);
});

test('ARC-09-C408 — every place of the troubleshooting page that the product names is there', () => {
  const page = readFileSync(join(root, 'docs', 'TROUBLESHOOTING.md'), 'utf8');
  const places = new Set([...[...page.matchAll(/^#{2,3} (.+)$/gm)].map((m) => m[1]), ...[...page.matchAll(/^\*\*([^*]+?)\.?\*\*/gm)].map((m) => m[1])].map((s) => s.toLowerCase()));
  const missing = []; let seen = 0;
  for (const file of [...['packages/snowarch/src', 'packages/contract/gen', 'tools/snowarch/lib', 'tools/snowarch/hooks'].flatMap((d) => walk(join(root, d))), join(root, 'bootstrap.sh'), join(root, 'bootstrap.ps1')]) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/TROUBLESHOOTING\.md(?:#([\w-]+)| \\?"([^"\\]+)\\?")/g)) {
      seen += 1;
      if (!places.has((m[1] ?? m[2]).toLowerCase())) missing.push(`${relative(root, file).split('\\').join('/')}: ${m[1] ?? m[2]}`);
    }
  }
  assert.ok(seen >= 8, `only ${seen} places were read`);
  assert.deepEqual(missing, []);
});
