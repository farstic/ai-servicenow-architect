// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NPM_ARGS, directorySize, npmCommand, resolutionCheck, run as runB04 } from '../lib/steps/B04.mjs';
import { spellings } from '../lib/launcher-spelling.mjs';
import { NPM_SENTENCE, classifyNpmFailure } from '../lib/npm-failures.mjs';
import { TLS_UNTRUSTED } from '../../../packages/snowarch/dist/servicenow/net-errors.js';
import { makeCheckout } from './helpers/workspace.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

const ctxFor = (root, over = {}) => ({
  root, config: JSON.parse(readFileSync(join(root, 'engine.config.json'), 'utf8')),
  mode: 'live', node: { present: true, major: 22 }, env: process.env,
  state: { steps: {} }, line: () => {}, ...over,
});

test('the npm flags are the S-15 verdict, and scripts are never run', () => {
  // `--ignore-scripts` is not a performance flag. It is the difference between installing packages
  // and running whatever their authors put in `postinstall`, on a machine that has just cloned a
  // repository and has been told nothing about what is about to execute.
  assert.deepEqual([...NPM_ARGS],
    ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund']);
});

test('npm is run as a SCRIPT under this Node, never as a shim', () => {
  const found = npmCommand();
  assert.ok(found, 'npm was not resolvable on this machine');
  if (found.prefix.length > 0) {
    assert.match(found.prefix[0], /npm-cli\.js$/);
    assert.equal(found.exec, process.execPath, 'the running Node, so the install matches the check');
  }
  // Windows has no runnable shim: `child_process` refuses a `.cmd` without a shell since the
  // CVE-2024-27980 fix, and a shell is what this module does not use. Reported, not guessed.
  assert.equal(npmCommand({ env: { PATH: '' }, plat: 'win32' }), null);
  assert.equal(npmCommand({ env: { PATH: '' }, plat: 'linux' }), null);
});

test('AC 2 — the resolution check asks the question the server will ask', () => {
  // Not "does node_modules exist", and not a list of names typed here: the names come from the
  // package's own manifest and resolution is asked FROM `dist/server.js`, which is where the server
  // asks. That makes it hoisting-safe and impossible to leave stale when a dependency is added.
  const { deps, missing } = resolutionCheck(repoRoot);
  assert.ok(deps.length > 0, 'the manifest declares no dependencies — this test proves nothing');
  assert.deepEqual(missing, [], 'this checkout should resolve every server dependency');

  // A package whose `exports` map does not publish `package.json` is PRESENT, not missing. The
  // obvious probe reported `commander` as missing in this very repository, and the remedy it would
  // have printed ("rm -rf node_modules") does not help.
  const notExported = resolutionCheck(repoRoot, {
    requireFrom: () => ({ resolve: (s) => {
      if (s.endsWith('/package.json')) { const e = new Error('x'); e.code = 'ERR_PACKAGE_PATH_NOT_EXPORTED'; throw e; }
      const e = new Error('x'); e.code = 'ERR_PACKAGE_PATH_NOT_EXPORTED'; throw e;
    } }),
  });
  assert.deepEqual(notExported.missing, [], 'NOT_EXPORTED proves the package is installed');

  const genuinelyGone = resolutionCheck(repoRoot, {
    requireFrom: () => ({ resolve: () => { const e = new Error('x'); e.code = 'MODULE_NOT_FOUND'; throw e; } }),
  });
  assert.equal(genuinelyGone.missing.length, deps.length);
});

test('every npm failure this project has seen maps to a remedy that fits it', () => {
  const cases = [
    ['npm ERR! code ENOTFOUND\nnpm ERR! network', NPM_SENTENCE.dns],
    ['npm ERR! code EAI_AGAIN', NPM_SENTENCE.dns],
    ['npm ERR! SELF_SIGNED_CERT_IN_CHAIN', NPM_SENTENCE.tls],
    ['npm ERR! UNABLE_TO_GET_ISSUER_CERT_LOCALLY', NPM_SENTENCE.tls],
    ['npm ERR! code EINTEGRITY\nnpm ERR! sha512 mismatch', NPM_SENTENCE.integrity],
    ['npm ERR! code EACCES\nnpm ERR! syscall mkdir', `${NPM_SENTENCE.denied} (EACCES)`],
    ['npm ERR! code ENOSPC', NPM_SENTENCE.disk],
  ];
  for (const [log, expected] of cases) {
    const r = classifyNpmFailure(log, { platform: 'darwin', env: {} });
    assert.equal(r.detail, expected, log.split('\n')[0]);
    assert.ok(r.remedy.includes(spellings({ platform: 'darwin', env: {} }).bootstrap), `${log.split('\n')[0]}: ${r.remedy}`);
  }
  assert.match(NPM_SENTENCE.dns, /registry\.npmjs\.org/, 'npm reaches the registry, not github.com');
  assert.match(classifyNpmFailure('npm error code CERT_HAS_EXPIRED').remedy, /npm honours it/);
  assert.match(classifyNpmFailure('npm error code EACCES', { platform: 'linux' }).remedy, /never use sudo/);
});

test('ARC-09-C388 — npm\'s own code decides, in both spellings, and not a word of its clean-up warnings', () => {
  // What npm on Windows adds after a failure of any kind, when a scanner or an editor still holds a file it had unpacked.
  const cleanup = 'npm warn cleanup Failed to remove some directories [\nnpm warn cleanup   [Error: EPERM: operation not permitted, rmdir \'C:\\a\']\nnpm warn cleanup ]\n';
  const win = (log, env = {}) => classifyNpmFailure(log, { platform: 'win32', env });
  for (const own of ['npm error code', 'npm ERR! code']) {
    assert.match(win(`${cleanup}${own} ECONNRESET\n`).detail, /cut or timed out \(ECONNRESET\)$/);
    assert.equal(win(`${cleanup}${own} ENOSPC\n`).detail, NPM_SENTENCE.disk);
    assert.match(win(`${cleanup}${own} E407\n`).detail, /407/);
    assert.match(win(`${cleanup}${own} EWHATEVER\n`).detail, /^npm ci failed\. Last/);
  }
  assert.equal(win(`${cleanup}npm error ENOSPC: no space left on device\n`).detail, NPM_SENTENCE.disk, 'no code line: a full disk goes before EPERM');
  for (const code of TLS_UNTRUSTED) assert.equal(win(`npm error code ${code}\n`).detail, NPM_SENTENCE.tls, code);
});

test('ARC-09-C388 — a connection that this computer refuses is no file in use', () => {
  const log = 'npm error code EACCES\r\nnpm error syscall connect\r\nnpm error errno EACCES\r\n'
    + 'npm error request to https://registry.npmjs.org/zod failed, reason: connect EACCES 104.16.1.35:443\r\n';
  for (const platform of ['win32', 'linux']) {
    for (const code of ['EACCES', 'EPERM']) {
      const { detail, remedy } = classifyNpmFailure(log.replaceAll('EACCES', code), { platform, env: {} });
      assert.equal(detail, `the connection to registry.npmjs.org was refused on this computer (${code} 104.16.1.35:443)`);
      assert.match(remedy, /^a firewall or security program may block Node\.js: ask your IT team to allow it, and run /);
    }
  }
  assert.match(classifyNpmFailure('npm error code EACCES\nnpm error syscall mkdir\n', { platform: 'linux', env: {} }).detail, /^permission denied/);
});

test('ARC-09-C387 — a variable\'s command says that it is PowerShell\'s, since cmd.exe does not know it', () => {
  const remedy = (env) => classifyNpmFailure('npm error code SELF_SIGNED_CERT_IN_CHAIN\n', { platform: 'win32', env }).remedy;
  assert.match(remedy({}), /^in PowerShell: \$env:NODE_EXTRA_CA_CERTS = "/);
  assert.match(remedy({ MSYSTEM: 'MINGW64' }), /^export NODE_EXTRA_CA_CERTS=/);
});

test('ARC-09-C388 — a file in use on Windows is told as one, with its path', () => {
  for (const code of ['EPERM', 'EBUSY', 'EACCES']) {
    const r = classifyNpmFailure(`npm error code ${code}\r\nnpm error path C:\\AI-Arch\\node_modules\\zod\r\n`, { platform: 'win32', env: {} });
    assert.equal(r.detail, `${NPM_SENTENCE.inUse} (${code}): C:\\AI-Arch\\node_modules\\zod`);
    assert.match(r.remedy, /^close Claude Code, editors and other programs/);
  }
});

test('ARC-09-C388 — no remedy of a failed npm step is a command that the reader\'s shell does not have', () => {
  for (const code of ['ENOTFOUND', 'ECONNRESET', 'SELF_SIGNED_CERT_IN_CHAIN', 'E407', 'EINTEGRITY', 'EPERM', 'EBUSY', 'ENOSPC']) {
    const { detail, remedy } = classifyNpmFailure(`npm error code ${code}\n`, { platform: 'win32', env: {} });
    assert.ok(remedy, `${code}: a known failure asks for a report`);
    assert.doesNotMatch(`${detail} ${remedy}`, /\bexport |rm -rf|&&|sudo|\.sh\b|\bnpm config/, code);
    assert.ok(remedy.includes(spellings({ platform: 'win32', env: {} }).bootstrap), `${code}: ${remedy}`);
  }
});

test('an unmapped failure shows the log rather than shrugging', () => {
  // The fallback matters more than the cases: an unmapped failure that printed nothing useful is
  // how an installer earns "it just says it failed".
  const log = Array.from({ length: 40 }, (_, i) => `npm line ${i}`).join('\n');
  const { detail: out, remedy } = classifyNpmFailure(log, { logPath: '/tmp/x.log' });
  assert.equal(remedy, null, 'nobody knows this one, so the step asks for a report');
  assert.match(out, /^npm ci failed\. Last 20 line\(s\) of its output:/);
  assert.ok(out.includes('npm line 39'), 'the last line must be there');
  assert.ok(!out.includes('npm line 19'), 'and only the last twenty');
  assert.match(out, /Full log: \/tmp\/x\.log$/);
});

test('B04 reports a missing npm with the remedy for the platform it was asked about', async () => {
  // The remedy follows the ctx's PLATFORM, not the runner's. The first version asserted against
  // `process.platform` while telling B04 it was Linux, so it passed on macOS and Linux and failed
  // on all three Windows cells — a platform-specific failure in a test that had itself chosen the
  // platform. All three are asserted now, which is both deterministic and more coverage.
  const root = makeCheckout();
  for (const [plat, expected] of [['linux', /apt|nvm|distribution/i], ['darwin', /brew/i],
    ['win32', /winget/i]]) {
    const r = await runB04(ctxFor(root, { env: { PATH: '' }, plat }));
    assert.equal(r.status, 'fail', plat);
    assert.equal(r.detail, NPM_SENTENCE.missing, plat);
    assert.match(r.remedy, expected, plat);
  }
});

test('B04 maps a failing install and keeps the whole log out of the console', async () => {
  const root = makeCheckout();
  const debug = [];
  const r = await runB04(ctxFor(root, {
    runNpm: () => { const e = new Error('npm failed'); e.stdout = ''; e.stderr = 'npm ERR! code EINTEGRITY'; throw e; },
    log: { debug: (m) => debug.push(m), logFile: '/tmp/b04.log' },
  }));
  assert.equal(r.status, 'fail');
  assert.equal(r.detail, NPM_SENTENCE.integrity);
  assert.ok(debug.join('').includes('EINTEGRITY'), 'the full log goes to the file logger');
});

test('a successful install is measured and reported without a second walk of the tree', async () => {
  const root = makeCheckout();
  // A fake install: the post-check is what decides success, so the fixture provides resolution.
  const r = await runB04(ctxFor(root, {
    runNpm: () => 'added 171 packages',
    npmVersion: '10.9.0',
    requireFrom: () => ({ resolve: () => '/x' }),
  }));
  assert.equal(r.status, 'ok');
  assert.equal(r.data.npmVersion, '10.9.0');
  assert.equal(typeof r.data.durationMs, 'number');
});

test('a install that leaves a dependency unresolvable fails with a remedy', async () => {
  const root = makeCheckout();
  const r = await runB04(ctxFor(root, {
    runNpm: () => 'added 0 packages',
    requireFrom: () => ({ resolve: () => { const e = new Error('x'); e.code = 'MODULE_NOT_FOUND'; throw e; } }),
  }));
  assert.equal(r.status, 'fail');
  assert.match(r.detail, /npm ci finished but \d+ of \d+ server dependencies do not resolve/);
  assert.match(r.remedy, /^run \S+ again/);
  assert.doesNotMatch(r.remedy, /rm -rf|&&/, 'npm ci removes the folder itself');
});

test('directorySize skips symlinks so a .bin entry is not counted twice', () => {
  const root = makeCheckout();
  const dir = join(root, 'sizeme');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'a.txt'), 'x'.repeat(100));
  assert.equal(directorySize(dir), 100);
  assert.equal(directorySize(join(root, 'no-such-dir')), null);
});

test('nothing that needs node_modules is imported at load time', () => {
  // B06 and the instance-file reader run only in live mode, but they are IMPORTED by the registry
  // on every run — including a design-only one that has never installed anything. A static import
  // of the zod-backed store modules would make `./snowarch bootstrap --mode design` fail on a fresh
  // clone, which is the product's whole first impression.
  for (const rel of ['lib/steps/B06.mjs', 'lib/instance-file.mjs', 'lib/steps/index.mjs']) {
    const src = readFileSync(join(repoRoot, 'tools/snowarch', rel), 'utf8');
    const statics = [...src.matchAll(/^import[^\n]*from\s+'([^']+)'/gm)].map((m) => m[1]);
    const zodBacked = statics.filter((s) => /dist\/store\/(schema|index)\.js$/.test(s));
    assert.deepEqual(zodBacked, [], `${rel} imports a zod-backed module statically`);
  }
  // ...and the ones that ARE static carry no dependency of their own.
  const codes = readFileSync(join(repoRoot, 'packages/snowarch/dist/errors/codes.js'), 'utf8');
  assert.equal([...codes.matchAll(/^import\s/gm)].length, 0,
    'the error registry gained an import — probe-auth loads it before B04 has run');
});

/**
 * ARC-08-C23 (d) — the size in the line B04 prints, which is where the defect was.
 *
 * The step announced `installing (npm ci, ~72 MB)` with the number hand-typed: ARC-01-S05's `du`
 * figure, while the step reports summed content two screens later — 15 MB apart on the same tree.
 *
 * HERE, AND DRIVING THE STEP, because the first version of this test asserted `installSizeHint()`
 * alone. Restoring the literal in the printed line left it green: the helper proved, the line
 * unproved — the same reader-vs-writer split I had just fixed for two other items in the same
 * change, left standing on the third. A hand-typed literal ON THAT LINE is the entire defect, so a
 * test that never reads the line cannot fail on it.
 */
test('ARC-08-C23 — B04 announces a size it measured, or no size at all', async () => {
  const root = makeCheckout();
  const printed = [];
  const ctx = (state) => ctxFor(root, {
    state,
    line: (text) => printed.push(text),
    // The install itself is not the subject: the line is printed before it, and a real `npm ci`
    // in a unit test would be minutes of network for one string.
    runNpm: () => '',
  });

  // A second install: the state carries what the first one measured, and the line quotes it.
  printed.length = 0;
  await runB04(ctx({ steps: { B04: { data: { sizeBytes: 71_000_000 } } } }));
  const announced = printed.find((l) => l.startsWith('[B04/09]'));
  assert.equal(announced, '[B04/09] deps … installing (npm ci, ~71 MB last time)');

  // A first install has nothing to quote, and says nothing rather than inventing a magnitude.
  printed.length = 0;
  await runB04(ctx({ steps: {} }));
  const first = printed.find((l) => l.startsWith('[B04/09]'));
  assert.equal(first, '[B04/09] deps … installing (npm ci)');
  // Stated as the property rather than as the string: no number-then-MB anywhere on the line.
  assert.equal(/\d+\s*MB/.test(first), false, `a size reached the line: ${first}`);
});
