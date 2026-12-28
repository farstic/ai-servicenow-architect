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
import { copyFileSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { upgradeCommand } from '../lib/commands/upgrade.mjs';
import { checkoutRefusal, checkoutTrouble, whyUnanswered } from '../lib/git.mjs';
import { engineDocsChecks } from '../lib/doctor/checks/engine-docs.mjs';
import { isUnmodified } from '../lib/doctor/checks/engine-repo.mjs';
import { checkLocation } from '../lib/instance-file.mjs';
import { applyToggles } from '../lib/settings-local.mjs';
import { checkRoot, makeExec } from '../lib/steps/B00.mjs';
import { committedFilesUnchanged } from '../lib/steps/B01.mjs';
import { run as runB02 } from '../lib/steps/B02.mjs';
import { initFixtureRepo } from './helpers/fixture-git.mjs';
import { runById } from '../../../tests/doctor/helpers/tree.mjs';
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
  assert.match(checkoutTrouble(said, 'x', { platform: 'linux' }).remedy, /^run: git config --global --add safe\.directory 'C:\/Users\/Ana M\/AI-Arch' /);
  assert.match(checkoutTrouble(said, 'x', { platform: 'win32' }).remedy, /^run: git config --global --add safe\.directory "C:\/Users\/Ana M\/AI-Arch" /, 'cmd takes single quotes for a part of the path');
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
  // Only exit code 1 of `git diff` is "it differs"; a damaged repository answers with 128, and in git's own words.
  writeFileSync(join(root, '.mcp.json'), '{"edited":true}\n');
  assert.match(run({}).stdout, /FAIL B01: \.mcp\.json or \.claude\/settings\.json differs from the committed version/);
  writeFileSync(join(root, '.git', 'index'), 'not an index');
  const damaged = run({});
  assert.match(damaged.stdout, /FAIL B01: git cannot work in this folder/);
  assert.match(damaged.stderr, /index/, 'git\'s own words are gone');
});

test('ARC-09-C393 — on Windows the path stands in double quotes: cmd.exe does not know git\'s single ones', () => {
  const said = (quoted) => `fatal: detected dubious ownership in repository at 'x'\n\n\tgit config --global --add safe.directory ${quoted}\n`;
  const command = (quoted, platform) => /^run: (.+?) {3}\(/.exec(checkoutTrouble(said(quoted), 'x', { platform }).remedy)[1];
  const add = 'git config --global --add safe.directory';
  for (const [quoted, shown] of [
    ["'C:/Users/Ana M/AI-Arch'", '"C:/Users/Ana M/AI-Arch"'],
    ["'C:/Users/Иван/AI-Arch'", '"C:/Users/Иван/AI-Arch"'],
    ["'%(prefix)///server/share/AI-Arch'", '"%(prefix)///server/share/AI-Arch"'],
    ["'C:/Users/O'\\''Neil/AI'\\!'x'", '"C:/Users/O\'Neil/AI!x"'],
    ['C:/work/AI-Arch', 'C:/work/AI-Arch'],
    ["'C:/a $b/AI-Arch'", "'C:/a $b/AI-Arch'"],            // PowerShell would read a variable inside double quotes
  ]) {
    assert.equal(command(quoted, 'win32'), `${add} ${shown}`);
    assert.equal(command(quoted, 'darwin'), `${add} ${quoted}`);
  }
});

test('ARC-09-C393 — a drive that records no owner is told as that, and not to clone on it again', () => {
  const said = "fatal: detected dubious ownership in repository at 'E:/AI-Arch'\n'E:/AI-Arch' is on a file system that does not record ownership\n"
    + 'To add an exception for this directory, call:\n\n\tgit config --global --add safe.directory E:/AI-Arch\n';
  const r = checkoutTrouble(said, 'E:\\AI-Arch', { platform: 'win32' });
  assert.equal(r.kind, 'owner');
  assert.equal(r.detail, 'git does not trust E:\\AI-Arch: this drive records no owner of a folder');
  assert.equal(r.remedy, 'run: git config --global --add safe.directory E:/AI-Arch   (or clone the repository into your user folder)');
});

test('ARC-09-C393 — the documentation is a repository of its own: both lines at once, and its own when only it is refused', async (t) => {
  const root = checkout(t);
  const docs = join(root, 'vendor', 'ServiceNowDocs');
  mkdirSync(docs, { recursive: true });
  initFixtureRepo((args) => execFileSync('git', args, { cwd: docs, stdio: 'pipe' }), docs, ['-q', '-b', 'main']);
  distrusted(t);
  const lines = checkRoot({ root, cwd: root, exec: makeExec(), plat: process.platform }).remedy.match(/git config --global --add safe\.directory \S+/g);
  assert.equal(lines?.length, 2, String(lines));
  assert.match(lines[1], /vendor\/ServiceNowDocs/);

  // The first line was run, the second was not: git works in the folder, and the step of the documentation says what is missing.
  writeFileSync(process.env.GIT_CONFIG_GLOBAL, `[safe]\n\tdirectory =\n\tdirectory = ${realpathSync.native(root).replace(/\\/g, '/')}\n`);
  assert.equal(checkoutRefusal(root), null, 'the control: git trusts the folder now');
  mkdirSync(join(root, 'vendor'), { recursive: true });
  writeFileSync(join(root, 'vendor', 'docs-areas.txt'), 'markdown/a\n');
  const config = { docs: { upstream: 'file:///nowhere', pin: 'a'.repeat(40), family: 'x', areasFile: 'vendor/docs-areas.txt' } };
  const r = await runB02({ root, config, docs: 'full', platform: process.platform, env: process.env, line: () => {} });
  assert.equal(r.status, 'fail');
  assert.match(r.detail, /^git does not trust .*ServiceNowDocs: /);
  assert.match(r.remedy, /^run: git config --global --add safe\.directory .*vendor\/ServiceNowDocs/);
  const pin = await runById(engineDocsChecks(), 'E-13', { root, env: process.env, platform: process.platform, config,
    docsStatus: () => ({ present: true, head: null, pin: 'a'.repeat(40), headMatchesPin: false }) });
  assert.equal(pin.status, 'fail');
  assert.match(pin.detail, /^git does not trust /);
  assert.match(pin.remedy, /safe\.directory .*vendor\/ServiceNowDocs/);
});

test('ARC-09-C393 — git refuses the documentation that this run has just cloned, as on a drive without owners: the same command, not a report', async (t) => {
  const root = checkout(t);
  const upstream = realpathSync.native(checkout(t));      // git compares the path it is given, and the temp folder of a Mac is a link
  execFileSync('git', ['branch', '-f', 'x'], { cwd: upstream, stdio: 'pipe' });
  mkdirSync(join(root, 'vendor'), { recursive: true });
  writeFileSync(join(root, 'vendor', 'docs-areas.txt'), 'markdown/a\n');
  distrusted(t);
  const trusted = [root, upstream, join(upstream, '.git')].map((p) => `\tdirectory = ${realpathSync.native(p).replace(/\\/g, '/')}\n`).join('');
  writeFileSync(process.env.GIT_CONFIG_GLOBAL, `[safe]\n\tdirectory =\n${trusted}`);
  const config = { docs: { upstream: pathToFileURL(upstream).href, pin: 'a'.repeat(40), family: 'x', areasFile: 'vendor/docs-areas.txt' } };
  const r = await runB02({ root, config, docs: 'full', platform: process.platform, env: process.env, line: () => {} });
  assert.equal(r.status, 'fail');
  assert.match(r.detail, /^git does not trust .*ServiceNowDocs: /, r.detail);
  assert.match(r.remedy ?? '', /safe\.directory .*vendor\/ServiceNowDocs/);
});

test('ARC-09-C393 — "no clone" is read from the disk, and git is asked in English: it translates its messages', (t) => {
  const zip = tempDir('snowarch-c393-de-', t);
  assert.equal(checkoutTrouble('fatal: Kein Git-Repository (oder irgendeines der Elternverzeichnisse): .git', zip).kind, 'no-clone');
  // Each of the four askers: what git is given, seen by a git that prints its own language.
  const root = checkout(t);
  const seen = [];
  const exec = makeExec({ exec: (file, args, options) => { seen.push(options.env?.LC_ALL); return execFileSync(file, args, options); } });
  checkRoot({ root, cwd: root, exec, plat: process.platform });
  assert.deepEqual(seen, ['C']);
});

test('ARC-09-C393 — only "it differs" is told as a difference: a damaged repository is git\'s own words', (t) => {
  const root = checkout(t);
  writeFileSync(join(root, '.git', 'index'), 'not an index');
  const exec = makeExec();
  assert.equal(isUnmodified((args) => exec('git', ['-C', root, ...args]), '.mcp.json'), null);
  assert.equal(committedFilesUnchanged(root, FILES).trouble?.kind, 'other');
});

test('ARC-09-C393 — the upgrade says why git gave no answer, and speaks of no checkout only where there is none', async (t) => {
  assert.match(whyUnanswered({ code: 'ENOENT' }), /^git was not found/);
  assert.match(whyUnanswered({ code: 'ETIMEDOUT' }, 20_000), /^git gave no answer in 20 s/);
  assert.equal(whyUnanswered({ status: 128, stderr: 'fatal: index file corrupt\n' }), 'git could not say what was changed here: fatal: index file corrupt');
  const root = checkout(t);
  copyFileSync(join(REPO, 'engine.config.json'), join(root, 'engine.config.json'));
  writeFileSync(join(root, '.git', 'index'), 'not an index');
  const lines = [];
  const log = { step: () => {}, ok: () => {}, warn: () => {}, fail: (l) => lines.push(l) };
  assert.notEqual(await upgradeCommand({ flags: { check: true }, log, root, env: process.env, cwd: root }), 0);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^upgrade: git could not say what was changed here: \S/);
});
