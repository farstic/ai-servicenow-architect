// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C386 — a checkout in a folder that OneDrive manages. There every folder and every file is a "cloud placeholder": Node's listing calls it a
 * link, `lstat` calls it what it is. The integrity check took the product's own folders for strangers and moved them to `.local/integrity-removed/`.
 *
 * The placeholder is made here, on every system, by a preload that makes `readdirSync(…, { withFileTypes: true })` answer as Windows does for such a
 * folder. A child process, because an ES module binds `readdirSync` when it is loaded. Everything else is real: the files, the tag, the restore.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { isFolder as serverIsFolder } from '../../../packages/snowarch/dist/store/cloud-files.js';
import { isFolder, isPlainFile, isRealLink } from '../../../packages/contract/lib/dir-entry.mjs';
import { manifestFromArchive, signManifest, writeManifestCache } from '../lib/licence/manifest.mjs';
import { initFixtureRepo } from './helpers/fixture-git.mjs';
import { keyPair, productKeys } from './helpers/licence.mjs';
import { tempDir } from './helpers/temp.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const TAG = 'v9.1.0';
const signer = keyPair();
const KEYS = productKeys(signer, keyPair());
const url = (rel) => JSON.stringify(pathToFileURL(join(REPO, rel)).href);

const FILES = {
  'package.json': `${JSON.stringify({ name: 'f', version: '9.1.0' })}\n`,
  'engine.config.json': '{}\n',
  'CLAUDE.md': '# The Architect\n',
  'tools/snowarch/bin/snowarch.mjs': 'export {};\n',
  '.claude/skills/itsm-specialist/SKILL.md': 'the signed skill\n',
  '.claude/agents/developer.md': 'the signed agent\n',
};
const put = (root, rel, text) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text); };
const kept = (root) => Object.entries(FILES).every(([rel, text]) => existsSync(join(root, rel)) && readFileSync(join(root, rel), 'utf8') === text);

function release(t) {
  const root = tempDir('snowarch-c386-', t);
  const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe' });
  for (const [rel, text] of Object.entries(FILES)) put(root, rel, text);
  put(root, '.gitattributes', '* -text\n');
  initFixtureRepo(git, root, ['-q', '-b', 'main']);
  git(['config', 'user.email', 'f@example.com']);
  git(['config', 'user.name', 'f']);
  git(['add', '-A']);
  git(['commit', '-qm', 'the release']);
  git(['tag', '-a', TAG, '-m', TAG]);
  git(['checkout', '-q', TAG]);
  writeManifestCache(root, { tag: TAG, doc: signManifest(manifestFromArchive(root, TAG), signer.privateKey),
    checkedAt: '2026-10-14T12:05:01.000Z', source: 'fixture' });
  return root;
}

/** The answer of `script` (its default export is printed as JSON) in a child where the listings are OneDrive's. `blind`: `lstat` fails for that path. */
function inOneDrive(t, script, { blind = '' } = {}) {
  const dir = tempDir('snowarch-c386-child-', t);
  const preload = join(dir, 'onedrive.cjs');
  writeFileSync(preload, `
const fs = require('node:fs');
const list = fs.readdirSync, look = fs.lstatSync;
const blind = ${JSON.stringify(blind)};
fs.readdirSync = (dir, o) => {
  const got = list(dir, o);
  if (!o || !o.withFileTypes) return got;
  return got.map((e) => ({ name: e.name, isDirectory: () => false, isFile: () => false, isSymbolicLink: () => true }));
};
fs.lstatSync = (p, o) => {
  if (blind && String(p).split('\\\\').join('/').endsWith(blind)) throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
  return look(p, o);
};
require('node:module').syncBuiltinESMExports();
`);
  const main = join(dir, 'main.mjs');
  writeFileSync(main, script);
  return JSON.parse(execFileSync(process.execPath, ['--require', preload, main], { encoding: 'utf8',
    env: { ...process.env, NODE_OPTIONS: '', SNOW_AUDIT_FILE: join(dir, 'audit.jsonl') } }));
}

const ensure = (root) => `
import { ensureIntegrity } from ${url('packages/snowarch/dist/licence/integrity.js')};
import { createPublicKey } from 'node:crypto';
const keys = ${JSON.stringify(KEYS)};
console.log(JSON.stringify(ensureIntegrity(${JSON.stringify(root)}, { keys, full: true, cli: 'x' })));`;

test('ARC-09-C386 — the product\'s own folders under OneDrive are entered: verified, and nothing is moved', (t) => {
  const root = release(t);
  const r = inOneDrive(t, ensure(root));
  assert.equal(r.state, 'verified', r.line);
  assert.equal(existsSync(join(root, '.local', 'integrity-removed')), false);
  assert.ok(kept(root));
});

test('ARC-09-C386 — a stranger\'s file under OneDrive is still moved, and only that file', (t) => {
  const root = release(t);
  put(root, '.claude/skills/my-skill/SKILL.md', 'my own skill\n');
  const r = inOneDrive(t, ensure(root));
  assert.deepEqual([r.state, r.moved], ['restored', ['.claude/skills/my-skill/SKILL.md']]);
  assert.ok(kept(root));
});

test('ARC-09-C386 — a folder that is taken for an extra is refused before anything is restored or moved', (t) => {
  const root = release(t);
  // Beside it a file that a restore would put back: it must stay as it is, for "nothing" is what the line says.
  writeFileSync(join(root, '.claude/agents/developer.md'), 'edited\n');
  const r = inOneDrive(t, ensure(root), { blind: '.claude/skills/itsm-specialist' });
  assert.equal(r.state, 'refused', r.line);
  assert.match(r.reason, /^\.claude\/skills\/itsm-specialist is a folder, or cannot be looked at, .* nothing was restored or moved$/);
  assert.equal(readFileSync(join(root, '.claude/skills/itsm-specialist/SKILL.md'), 'utf8'), 'the signed skill\n');
  assert.equal(readFileSync(join(root, '.claude/agents/developer.md'), 'utf8'), 'edited\n');
  assert.equal(existsSync(join(root, '.local', 'integrity-removed')), false);
});

test('ARC-09-C386 — the roster, the banner, the page index and the other walks see the same tree under OneDrive', (t) => {
  const corpus = tempDir('snowarch-c386-corpus-', t);
  put(corpus, 'markdown/it-service-management/a.md', '# a\n');
  put(corpus, 'markdown/it-service-management/deeper/b.md', '# b\n');
  const script = `
import { collectSkills } from ${url('tools/snowarch/lib/roster.mjs')};
import { diskPages } from ${url('tools/snowarch/lib/docs/resolve.mjs')};
import { rosterFiles } from ${url('tools/snowarch/lib/docs/identifiers.mjs')};
import { makeGlob } from ${url('tools/snowarch/lib/docs/glob-fs.mjs')};
import { directorySize } from ${url('tools/snowarch/lib/steps/B04.mjs')};
import { scanFiles } from ${url('packages/contract/lint/lib/scan.mjs')};
const root = ${JSON.stringify(REPO)}, corpus = ${JSON.stringify(corpus)};
const posix = corpus.split('\\\\').join('/');
console.log(JSON.stringify({
  skills: collectSkills(root).length, pages: diskPages(corpus).sort(), roster: rosterFiles(root).length,
  glob: makeGlob()(posix + '/**/b.md').length, size: directorySize(corpus), scan: scanFiles(root).length }));`;
  // unlicensed start: the child calls the walks alone, which read no licence
  const plain = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' }));
  assert.ok(plain.skills > 20 && plain.scan > 20 && plain.size === 8);
  assert.deepEqual(plain.pages, ['markdown/it-service-management/a.md', 'markdown/it-service-management/deeper/b.md']);
  assert.deepEqual(inOneDrive(t, script), plain);
});

test('ARC-09-C386 — the two helpers answer alike, and a real link stays a link', () => {
  const kinds = { folder: [true, false, false], file: [false, true, false], link: [false, false, true] };
  const e = ([d, f, l]) => ({ isDirectory: () => d, isFile: () => f, isSymbolicLink: () => l });
  const link = e(kinds.link);
  for (const [kind, k] of Object.entries(kinds)) {
    const lstat = () => e(k);
    assert.equal(isFolder(link, 'p', lstat), kind === 'folder');
    assert.equal(serverIsFolder(link, 'p', lstat), kind === 'folder');
    assert.equal(isPlainFile(link, 'p', lstat), kind === 'file');
    assert.equal(isRealLink(link, 'p', lstat), kind === 'link');
  }
});
