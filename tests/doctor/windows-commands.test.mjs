// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C398 — a command that the doctor prints runs in the shell in which it is read.
 *
 * Each of these ran in bash and not in Windows PowerShell: a `cd` without quotes to a folder with a space, a line that begins with a path in quotes, `ls -la`,
 * a `node -e` with double quotes inside single ones, and `~` where Explorer reads it. The platform is handed in, so each case runs on every system; the npm of
 * E-03 is asked for real, from a folder with an `&` in its name, which is what cmd.exe cuts at.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { tempDir } from '../../tools/snowarch/tests/helpers/temp.mjs';
import { cloudSyncWarning, localPlace } from '../../tools/snowarch/lib/cloud-sync.mjs';
import { enginePrereqChecks } from '../../tools/snowarch/lib/doctor/checks/engine-prereqs.mjs';
import { engineRepoChecks } from '../../tools/snowarch/lib/doctor/checks/engine-repo.mjs';
import { hostChecks } from '../../tools/snowarch/lib/doctor/checks/host.mjs';
import { legacyChecks } from '../../tools/snowarch/lib/doctor/checks/legacy.mjs';
import { runChecks } from '../../tools/snowarch/lib/doctor/runner.mjs';
import { notAtRoot } from '../../tools/snowarch/lib/doctor/index.mjs';
import { fixtureHome } from './helpers/legacy-home.mjs';
import { contextFor, greenTree, runById } from './helpers/tree.mjs';

const WIN = { platform: 'win32', env: {} };
const GIT_BASH = { platform: 'win32', env: { MSYSTEM: 'MINGW64' } };
const MAC = { platform: 'darwin', env: {} };

test('the folder to go to stands in quotes, in both places that print one', async (t) => {
  const spaced = 'C:\\Users\\Ivan Petrov\\AI-Arch';
  assert.ok(notAtRoot(spaced, 'STATUS').endsWith(` — run: cd "${spaced}"`));
  const other = tempDir('another checkout ', t);
  const root = greenTree(t);
  const asked = (name, args) => ({ found: true, ok: true, stdout: args.includes('--show-toplevel') ? `${other}\n` : '', stderr: '' });
  const remedies = [];
  for (const check of engineRepoChecks().filter((c) => c.id === 'E-05')) {
    remedies.push((await check.run({ ...MAC, root, config: {}, exec: asked, git: asked })).remedy);
  }
  assert.deepEqual(remedies, [`cd "${other}"`]);
});

test('ARC-09-C398 — the line of E-05 runs as it is printed, after the report has written the home folder in short', { skip: process.platform === 'win32' ? 'bash and zsh are the subject' : false }, async (t) => {
  const home = tempDir('home of ', t);
  const other = join(home, 'dev', 'an outer checkout');
  mkdirSync(other, { recursive: true });
  const root = greenTree(t);
  const asked = (name, args) => ({ found: true, ok: true, stdout: args.includes('--show-toplevel') ? `${other}\n` : '', stderr: '' });
  const report = await runChecks(engineRepoChecks().filter((c) => c.id === 'E-05'), { ...MAC, root, home, config: {}, exec: asked, git: asked }, { home });
  const { remedy } = report.results[0];
  assert.ok(!remedy.includes(home), 'the home folder is in the report');
  for (const shell of ['bash', 'zsh']) {
    const r = spawnSync(shell, ['-c', `${remedy} && pwd -P`], { encoding: 'utf8', env: { ...process.env, HOME: home } });
    if (r.error) continue;                                        // Ubuntu's image has no zsh
    assert.equal(r.stdout.trim(), realpathSync(other), `${shell}: ${remedy}: ${r.stderr}`);
  }
});

test('ARC-09-C398 — the line of E-05 in Git Bash and PowerShell of Windows: $HOME too, whatever git and Windows make of the path', async (t) => {
  const home = 'C:\\Users\\Ana M';
  for (const [top, line] of [['C:/Users/Ana M/dev/outer', 'cd "$HOME/dev/outer"'], ['c:/users/ana m/dev', 'cd "$HOME/dev"'], ['D:/work', 'cd "D:/work"']]) {
    const asked = () => ({ found: true, ok: true, stdout: `${top}\n`, stderr: '' });
    const { results } = await runChecks(engineRepoChecks().filter((c) => c.id === 'E-05'),
      { ...MAC, platform: 'win32', root: greenTree(t), home, config: {}, exec: asked, git: asked }, { home });
    assert.equal(results[0].remedy, line);
  }
});

test('E-03: the npm to try is named and not quoted, on Windows as npm.cmd in every shell', async (t) => {
  const root = greenTree(t);
  const bin = 'C:\\Program Files\\nodejs\\npm.cmd';
  const exec = () => ({ found: true, ok: false, stdout: '', stderr: 'no answer', bin });
  for (const [where, npm] of [[WIN, 'npm.cmd'], [GIT_BASH, 'npm.cmd'], [MAC, 'npm']]) {
    const { remedy } = await runById(enginePrereqChecks(), 'E-03', { ...where, root, exec, mode: 'live' });
    assert.ok(remedy.startsWith(`run ${npm} --version in a terminal (it is ${bin}) — `), remedy);
  }
});

test('E-03 asks npm as the installer does, so an & in the folder of Node.js does not break a healthy npm', async (t) => {
  const root = greenTree(t);
  const dir = join(tempDir('node-', t), 'R&D (x86)');
  mkdirSync(join(dir, 'node_modules', 'npm', 'bin'), { recursive: true });
  writeFileSync(join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js'), "process.stdout.write('11.20.0\\n');\n");
  // The starter beside it fails: a check that went through it would say so.
  writeFileSync(join(dir, 'npm'), '#!/bin/sh\nexit 7\n');
  chmodSync(join(dir, 'npm'), 0o755);
  writeFileSync(join(dir, 'npm.cmd'), '@exit /b 7\r\n');
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PATH')), PATH: dir };
  const r = await runById(enginePrereqChecks(), 'E-03', { platform: process.platform, env, root, mode: 'live' });
  assert.deepEqual([r.status, r.detail], ['ok', '11.20.0'], r.remedy);
});

test('E-23: the copies are listed with a command of the shell in front of the reader', async (t) => {
  const root = greenTree(t);
  const home = fixtureHome(t, { root });
  const said = async (where) => (await runById(legacyChecks(), 'E-23', contextFor(root, { home, ...where }))).remedy ?? '';
  assert.match(await said(WIN), /\(Get-ChildItem \$HOME\\\.claude\.json\.bak-\* \)/);
  assert.doesNotMatch(await said(WIN), /ls -la/);
  assert.match(await said(GIT_BASH), /\(ls -la ~\/\.claude\.json\.bak-\* \)/);
  assert.match(await said(MAC), /\(ls -la ~\/\.claude\.json\.bak-\* \)/);
});

test('a synced folder: the place to move to is one that Explorer knows, and no number of our own papers is in the sentence', async () => {
  assert.equal(localPlace('win32'), '%USERPROFILE%\\AI-Arch');
  assert.equal(localPlace('darwin'), '~/work/');
  for (const [platform, root] of [['win32', 'C:\\Users\\me\\OneDrive\\repo'], ['darwin', '/Users/me/Dropbox/repo']]) {
    const said = cloudSyncWarning(root, { env: {}, platform });
    assert.ok(said.endsWith(`prefer a local path such as ${localPlace(platform)}`), said);
    const { remedy } = await runById(hostChecks(), 'E-25', { root, platform, env: {}, config: {} });
    assert.equal(remedy, `move the checkout to a local path such as ${localPlace(platform)}`);
    assert.doesNotMatch(said + remedy, /D-04/);
  }
});
