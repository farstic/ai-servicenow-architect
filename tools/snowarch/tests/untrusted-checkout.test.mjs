// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C393 — a checkout that git does not trust, or that is no clone, is told as what it is. The product took every failure of git for "you edited
 * .mcp.json", and its remedy failed for the same reason.
 *
 * `GIT_TEST_ASSUME_DIFFERENT_OWNER=1` is git's own switch for a folder of another account: a real git refuses a real repository here, on every system.
 * It still reads `safe.directory`, and GitHub's machines allow every folder there (`*`). An empty entry clears what stood before it, so the cases bring a
 * user file of their own that has both, and hold on a machine with and without that setting.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { checkoutRefusal, checkoutTrouble } from '../lib/git.mjs';
import { isUnmodified } from '../lib/doctor/checks/engine-repo.mjs';
import { checkLocation } from '../lib/instance-file.mjs';
import { applyToggles } from '../lib/settings-local.mjs';
import { checkRoot, makeExec } from '../lib/steps/B00.mjs';
import { committedFilesUnchanged } from '../lib/steps/B01.mjs';
import { initFixtureRepo } from './helpers/fixture-git.mjs';
import { tempDir } from './helpers/temp.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const FILES = ['.mcp.json', '.claude/settings.json'];

function checkout(t) {
  const root = tempDir('snowarch-c393-', t);
  const git = (args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  mkdirSync(join(root, '.claude'));
  for (const f of FILES) writeFileSync(join(root, f), '{}\n');
  writeFileSync(join(root, '.gitignore'), '.claude/settings.local.json\n.local/\n');
  initFixtureRepo(git, root, ['-q', '-b', 'main']);
  git(['config', 'user.email', 'f@example.com']);
  git(['config', 'user.name', 'f']);
  git(['add', '-A']);
  git(['commit', '-qm', 'one']);
  return root;
}

/** The environment in which git takes every folder for somebody else's. */
function distrust(t) {
  const file = join(tempDir('snowarch-c393-git-', t), 'gitconfig');
  writeFileSync(file, '[safe]\n\tdirectory = *\n\tdirectory =\n');
  return { GIT_TEST_ASSUME_DIFFERENT_OWNER: '1', GIT_CONFIG_GLOBAL: file };
}

/** The same for this process, until the test ends. */
function distrusted(t) {
  for (const [name, value] of Object.entries(distrust(t))) {
    const was = process.env[name];
    process.env[name] = value;
    t.after(() => { if (was === undefined) delete process.env[name]; else process.env[name] = was; });
  }
}

test('ARC-09-C393 — a folder git does not trust: the preflight says so, with the command that git gives', (t) => {
  const root = checkout(t);
  assert.equal(checkRoot({ root, cwd: root, exec: makeExec(), plat: process.platform }).status, 'ok', 'the control: git trusts it');
  distrusted(t);
  const r = checkRoot({ root, cwd: root, exec: makeExec(), plat: process.platform });
  assert.equal(r.status, 'fail');
  assert.match(r.detail, /^git does not trust .*: the folder belongs to another account$/);
  assert.match(r.remedy, /^run: git config --global --add safe\.directory \S/);
});

test('ARC-09-C393 — nobody is told that files were edited, or that .gitignore lacks a line', (t) => {
  const root = checkout(t);
  assert.deepEqual(committedFilesUnchanged(root, FILES), { clean: true, files: [] });
  assert.deepEqual(checkLocation(join(root, '.local', 'pdi.json'), root), { ok: true });
  distrusted(t);
  assert.equal(committedFilesUnchanged(root, FILES).trouble?.kind, 'owner');
  const exec = makeExec();
  assert.equal(isUnmodified((args) => exec('git', ['-C', root, ...args]), '.mcp.json'), null);
  assert.match(checkLocation(join(root, '.local', 'pdi.json'), root).reason, /safe\.directory/);
  const toggled = applyToggles({ root, mode: 'design', nodePresent: true, serverKey: 'servicenow' });
  assert.equal(toggled.ok, false);
  assert.match(toggled.reason, /safe\.directory/);
});

test('ARC-09-C393 — an edited file is still an edited file, and a file that git does not ignore is still refused', (t) => {
  const root = checkout(t);
  writeFileSync(join(root, '.mcp.json'), '{"edited":true}\n');
  assert.deepEqual(committedFilesUnchanged(root, FILES), { clean: false, files: ['.mcp.json'] });
  const exec = makeExec();
  assert.equal(isUnmodified((args) => exec('git', ['-C', root, ...args]), '.mcp.json'), false);
  assert.doesNotMatch(checkLocation(join(root, 'pdi.json'), root).reason, /safe\.directory|clone/);
});

test('ARC-09-C393 — a folder out of a ZIP is told as no clone', (t) => {
  const root = tempDir('snowarch-c393-zip-', t);
  const refusal = checkoutRefusal(root);
  assert.equal(refusal.kind, 'no-clone');
  assert.match(refusal.remedy, /^clone the repository/);
  assert.equal(checkRoot({ root, cwd: root, exec: makeExec(), plat: process.platform }).status, 'fail');
});

test('ARC-09-C393 — the path of the remedy is git\'s own; without its line, one with forward slashes, which git compares', () => {
  const said = "fatal: detected dubious ownership in repository at 'C:/Users/Ana M/AI-Arch'\n'C:/Users/Ana M/AI-Arch' is owned by:\n\tX\nTo add an exception for this directory, call:\n\n"
    + "\tgit config --global --add safe.directory 'C:/Users/Ana M/AI-Arch'\n";
  assert.match(checkoutTrouble(said, 'x').remedy, /^run: git config --global --add safe\.directory 'C:\/Users\/Ana M\/AI-Arch' /);
  assert.match(checkoutTrouble('fatal: detected dubious ownership in repository', 'C:\\a b').remedy, /safe\.directory "C:\/a b"/);
});

test('ARC-09-C393 — bootstrap.sh without Node says the same instead of "differs"', {
  skip: process.platform === 'win32' ? 'the POSIX launcher; the Windows one is asked in the windows-launcher job' : false,
}, (t) => {
  const root = checkout(t);
  copyFileSync(join(REPO, 'bootstrap.sh'), join(root, 'bootstrap.sh'));
  writeFileSync(join(root, 'engine.config.json'), '{\n  "git": "2.25.0",\n  "node": "20.0.0",\n  "upstream": "file:///nowhere"\n}\n');
  const run = (env) => spawnSync('bash', ['bootstrap.sh', '--mode', 'design', '--yes', '--docs', 'skip', '--skip-claude-check'],
    { cwd: root, encoding: 'utf8', env: { PATH: '/usr/bin:/bin', HOME: root, TERM: 'dumb', ...env } });
  const r = run(distrust(t));
  const said = r.stdout + r.stderr;
  assert.equal(r.status, 1, said);
  assert.match(r.stderr, /safe\.directory/, 'git\'s own words are gone');
  assert.match(said, /FAIL B01: git cannot work in this folder/);
  assert.doesNotMatch(said, /differs from the committed version/);
  assert.match(run({}).stdout, /B01.*workspace/, 'the control: a folder git trusts passes B01');
});
