// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
// ARC-08-S08 — the SessionStart banner: what it prints, how fast, and what it never does.
//
// Two shapes of case, deliberately. The SUBPROCESS ones spawn the hook exactly as Claude Code
// does, because three of its promises are process-level — exit 0, nothing on stderr, and a budget
// measured with Node's own start-up included — and none of those can be observed in-process. The
// IN-PROCESS ones inject the doctor runner, because a watchdog case must hang on purpose and a
// failure case must throw on purpose, and neither is something to arrange by breaking a checkout.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spellings } from '../../tools/snowarch/lib/text.mjs';
import { POSIX } from '../../tools/snowarch/lib/launcher-spelling.mjs';

/** ARC-07-C31 — BANNER's members take the spelling now; the hook renders for the process. */
const SPELL = spellings();

import { banner, hookOutput, MAX_AGE_MS, UPGRADE_MAX_AGE_MS, WATCHDOG_MS } from '../../tools/snowarch/hooks/session-start.mjs';
import { BANNER } from '../../tools/snowarch/lib/text.mjs';
import { cachePath, inputsPath } from '../../tools/snowarch/lib/doctor-cache.mjs';
import { doctorCommand } from '../../tools/snowarch/lib/doctor/index.mjs';
import { greenTree, linkInstall, readJson, REAL_ROOT, writeJson } from '../doctor/helpers/tree.mjs';
import { bannerLines, bannerText } from '../../tools/snowarch/tests/helpers/banner.mjs';
import { tempDir } from '../../tools/snowarch/tests/helpers/temp.mjs';

/**
 * The hook INSIDE the fixture, never the repository's own.
 *
 * It resolves the root from its own file location — deliberately, so that a session whose
 * `CLAUDE_PROJECT_DIR` points elsewhere still describes the checkout it lives in. Which means a
 * test that spawned the repository's copy would be testing the repository, and did: every
 * subprocess case here first reported "this checkout has not been bootstrapped" about THIS repo.
 */
const hookIn = (root) => join(root, 'tools/snowarch/hooks/session-start.mjs');
const STDIN = '{"hook_event_name":"SessionStart","source":"startup"}';

// Assembled, never spelled: a test file that writes a credential out becomes a hit in the sweep
// that reads this very file.
const FIXTURE_USER = ['someone', '@', 'corp.example.com'].join('');
const FIXTURE_PASS = ['hunter', '2', 'hunter', '2'].join('');

/** Every invocation's stdout, for the one grep AC 8 asks for. */
const seen = [];

/** The only lines that may follow the Mode line. Anything else is the banner inventing prose. */
const isNudge = (line) => [
  BANNER.firstRun(SPELL), BANNER.staleRegistration(SPELL),
].includes(line) || /^A newer release is available \(/.test(line) || /^Doctor: \d+ FAIL /.test(line);

/** ARC-11-C1 — the licence line, which follows the Mode line on every path that prints one. */
const isLicence = (line) => /^Licence: (ok|expiring|expired|revoked|invalid|missing)\b/.test(line ?? '');

/**
 * A run that is slower than the watchdog and still finishes.
 *
 * REF'D on purpose. An unref'd timer does not keep the loop alive, so on a fast runner the loop
 * drained before this settled and node:test reported "Promise resolution is still pending but the
 * event loop has already resolved" — cancelling every case after it. The cost of the ref is that
 * the file waits 300 ms once; the cost of the unref was six unrelated red cells.
 */
const hangs = (ms) => new Promise((resolve) => {
  setTimeout(() => resolve({ report: { modeLine: 'Mode: late' } }), ms);
});

/** The hook as Claude Code runs it: a child, with the event JSON on stdin. */
function runHook(root, { stdin = STDIN, env = {} } = {}) {
  const r = spawnSync(process.execPath, [hookIn(root)], {
    cwd: root, input: stdin, encoding: 'utf8', env: { ...process.env, ...env },
  });
  seen.push(r.stdout ?? '');
  return { ...r, lines: bannerLines(r.stdout ?? '') };
}

/** A checkout with a doctor cache, written by the doctor itself — never hand-rolled. */
async function bootstrapped(t, { store = false } = {}) {
  const root = linkInstall(greenTree(t, { mode: store ? 'live' : 'design' }));
  if (store) {
    writeJson(root, '.local/instances.json', {
      version: 1,
      defaultInstance: 'pdi',
      instances: {
        pdi: {
          url: 'https://dev12345.service-now.com',
          environment: 'pdi',
          auth: { method: 'basic', username: FIXTURE_USER, password: FIXTURE_PASS },
          preset: 'custom',
          flags: {},
          toolPackage: 'full',
          maxRecords: 100,
          prodWriteAck: false,
        },
      },
    });
  }
  await doctorCommand({ flags: { quick: true, 'no-network': true, json: true },
    out: { write: () => {} }, cwd: root, input: { isTTY: false } });
  return root;
}

test('AC 1 — a fresh cache prints one Mode line and nothing but known nudges', async (t) => {
  const root = await bootstrapped(t);
  assert.ok(existsSync(cachePath(root)), 'precondition: the doctor wrote a cache');
  assert.ok(existsSync(inputsPath(root)), 'precondition: and its inputs');

  const r = runHook(root);
  assert.equal(r.status, 0);
  assert.equal(r.stderr, '', 'the hook wrote to stderr');
  // The FIRST line is the Mode line, and every other line is a known nudge. Asserting "exactly
  // one" made this a test about the fixture's health: a runner without the docs submodule has a
  // failing corpus check, and the doctor-FAIL nudge is then correct output.
  assert.match(r.lines[0], /^Mode: /);
  assert.ok(isLicence(r.lines[1]), `the licence line is missing: ${r.lines[1]}`);
  for (const line of r.lines.slice(2)) assert.ok(isNudge(line), `unexpected banner line: ${line}`);

  // No budget here. What the number was standing in for — that the fast path does no work — is
  // asserted as a FACT by the two cases below: the branch returns `cache` without importing the
  // doctor, and the line is still printed with git off PATH. Both stay true on a saturated runner.
});

test('AC 1 — the fast path reads two files and imports no part of the doctor', async (t) => {
  const root = await bootstrapped(t);
  // `--trace-event`-free proof: the doctor's own modules print nothing, so the observable is the
  // TIME. What is asserted here instead is structural — the fast path returns `cache`, which is
  // the branch that never reaches the lazy import.
  const result = await banner({ root, run: () => { throw new Error('the doctor was imported'); } });
  assert.equal(result.path, 'cache');
  assert.match(result.lines[0], /^Mode: /);
  assert.ok(isLicence(result.lines[1]), `the licence line is missing: ${result.lines[1]}`);
  for (const line of result.lines.slice(2)) assert.ok(isNudge(line), `unexpected: ${line}`);
});

/**
 * ARC-09-S04's carry-over, closed here: the fast path SPAWNS NOTHING.
 *
 * S04's first version put `versionInfo()` in the doctor's header, which asks git four questions —
 * and one of them, `git status`, walks 35,000 corpus files. The banner went from 614 ms to 1188 ms
 * on macOS and over budget on Windows before `{ full: false }` cut it to 122 ms. The structural
 * rule that keeps it there: the cache path reads two JSON files and returns, and `versionInfo` is
 * reached only from the doctor, which only the re-run path imports.
 *
 * Proved by taking git AWAY. A PATH with no git is a machine where any spawn of it fails, so a
 * fast path that still prints its Mode line cannot have asked git anything — and a structural
 * assertion (the branch returns `cache`) could not tell the difference between "no spawn" and "a
 * spawn whose answer was ignored".
 */
test('AC 1 — the fast path spawns nothing: it prints from the cache with git off PATH', async (t) => {
  const root = await bootstrapped(t);
  assert.ok(existsSync(cachePath(root)), 'precondition: there is a cache to print from');

  // Rebuilt, never filtered: a filter that missed one entry would test the ordinary path again
  // and pass. `PATHEXT` stays so Windows can still find `node.exe` by the absolute path used.
  const empty = tempDir('snowarch-no-git-', t);
  const r = runHook(root, { env: { PATH: empty, Path: empty } });

  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, '');
  assert.match(r.lines[0], /^Mode: /);
  assert.ok(isLicence(r.lines[1]), `the licence line is missing: ${r.lines[1]}`);
  for (const line of r.lines.slice(2)) assert.ok(isNudge(line), `unexpected banner line: ${line}`);
  // And the line is the CACHE's, not a fallback: a hook that had fallen back would say so.
  assert.equal(r.lines[0], readJson(root, '.local/doctor-last.json').modeLine);
});

// AC 2.
test('a changed input makes the next invocation re-run and rewrite the cache', async (t) => {
  const root = await bootstrapped(t);
  const before = statSync(cachePath(root)).mtimeMs;

  // Touch `.mcp.json` — one of the six recorded inputs.
  const future = new Date(Date.now() + 2000);
  utimesSync(join(root, '.mcp.json'), future, future);

  const r = runHook(root);
  assert.equal(r.status, 0);
  assert.match(r.lines[0], /^Mode: /);
  assert.notEqual(statSync(cachePath(root)).mtimeMs, before, 'the cache was not rewritten');
  assert.equal(readJson(root, '.local/doctor-last.inputs.json').mcpJsonMtime,
    Math.round(statSync(join(root, '.mcp.json')).mtimeMs), 'the inputs file kept the old mtime');
});

test('a cache older than a day is stale however unchanged the inputs are', async (t) => {
  const root = await bootstrapped(t);
  const cache = readJson(root, '.local/doctor-last.json');
  writeJson(root, '.local/doctor-last.json',
    { ...cache, at: new Date(Date.now() - MAX_AGE_MS - 60_000).toISOString() });

  let ran = 0;
  const result = await banner({ root, run: async () => { ran += 1; return { report: cache.report }; } });
  assert.equal(ran, 1, 'a day-old cache was served from the fast path');
  assert.equal(result.path, 'rerun');
});

// AC 3.
test('with no cache the hook re-runs, and the first-run nudge is printed once', async (t) => {
  const root = await bootstrapped(t);
  rmSync(cachePath(root));
  rmSync(inputsPath(root));

  const first = runHook(root);
  assert.equal(first.status, 0);
  assert.match(first.lines[0], /^Mode: /);
  assert.ok(first.lines.includes(BANNER.firstRun(SPELL)), first.stdout);

  const second = runHook(root);
  assert.equal(second.lines.includes(BANNER.firstRun(SPELL)), false,
    'the first-run nudge was printed on a second session');
});

// AC 4.
test('the upgrade nudge names the tag, and an absent file is no nudge', async (t) => {
  const root = await bootstrapped(t);
  assert.equal(runHook(root).lines.some((l) => /newer release/.test(l)), false,
    'an upgrade nudge with no upgrade-check.json');

  writeJson(root, '.local/upgrade-check.json',
    { behind: true, latestTag: 'v9.1.0', checkedAt: new Date().toISOString() });
  const r = runHook(root);
  assert.ok(r.lines.includes(BANNER.upgrade('v9.1.0', SPELL)), r.stdout);

  writeJson(root, '.local/upgrade-check.json',
    { behind: false, latestTag: 'v9.1.0', checkedAt: new Date().toISOString() });
  assert.equal(runHook(root).lines.some((l) => /newer release/.test(l)), false,
    'a nudge for a checkout that is not behind');
});

test('the stale-registration nudge fires for THIS folder only', async (t) => {
  const root = await bootstrapped(t);
  const cache = readJson(root, '.local/doctor-last.json');

  const withOther = { ...cache.report, stale: { claudeJsonEntries: [
    { scope: 'other', project: '~/old', name: 'x', command: 'claude mcp remove x -s local' }] } };
  writeJson(root, '.local/doctor-last.json', { ...cache, report: withOther });
  const other = await banner({ root });
  assert.equal(other.lines.includes(BANNER.staleRegistration(SPELL)), false,
    'another project\'s leftovers nudged this session');

  const withThis = { ...cache.report, stale: { claudeJsonEntries: [
    { scope: 'this-folder', project: '~/here', name: 'x', command: 'claude mcp remove x -s local' }] } };
  writeJson(root, '.local/doctor-last.json', { ...cache, report: withThis });
  const here = await banner({ root });
  assert.ok(here.lines.includes(BANNER.staleRegistration(SPELL)), here.lines.join('\n'));
});

test('the doctor-FAIL nudge counts the failures the cache recorded', async (t) => {
  const root = await bootstrapped(t);
  const cache = readJson(root, '.local/doctor-last.json');
  writeJson(root, '.local/doctor-last.json',
    { ...cache, summary: { ...cache.summary, fail: 3 } });
  const r = await banner({ root });
  assert.ok(r.lines.includes(BANNER.doctorFail(3, SPELL)), r.lines.join('\n'));
});

// AC 5.
test('a doctor that throws becomes one honest line, and the session still starts', async (t) => {
  const root = await bootstrapped(t);
  rmSync(cachePath(root));
  rmSync(inputsPath(root));
  await assert.rejects(() => banner({ root, run: async () => { throw new TypeError('boom'); } }),
    /boom/, 'the in-process form rethrows; the CLI wrapper is what turns it into a line');

  // The CLI wrapper's promise, in a child, provoked by a REAL fault rather than a test-only seam:
  // an `engine.config.json` that does not parse makes the re-run branch throw where the config is
  // loaded. What is asserted is the promise — one line, exit 0, nothing on stderr.
  writeFileSync(join(root, 'engine.config.json'), '{ not json');
  const r = runHook(root);
  assert.equal(r.status, 0);
  assert.equal(r.stderr, '');
  assert.equal(r.lines.length, 1, r.stdout);
  // ARC-07-C31, rule 2 — derived and escaped: the wrapper renders for the shell it runs in.
  const esc = SPELL.cli.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  assert.match(r.lines[0],
    new RegExp(`^Mode: unknown — session banner failed \\([A-Za-z]*Error\\); run ${esc} doctor$`));
});

test('a doctor that hangs hits the watchdog, and the old line is marked old', async (t) => {
  const root = await bootstrapped(t);
  const cache = readJson(root, '.local/doctor-last.json');
  // Stale by age, so the fast path does not answer.
  writeJson(root, '.local/doctor-last.json',
    { ...cache, at: new Date(Date.now() - MAX_AGE_MS - 60_000).toISOString() });

  // The hang SETTLES eventually — 400 ms against a 50 ms watchdog. A promise that never resolves
  // leaves node:test with pending work when the file ends, and it cancels every case after it:
  // on CI that took four unrelated tests down with it. The watchdog still wins by 350 ms, which
  // is the whole claim.
  const r = await banner({ root, watchdogMs: 50, run: () => hangs(300) });
  // `path: 'timeout'` IS "the watchdog fired" — the banner reports which branch answered, so the
  // claim is read off the result rather than inferred from how long the call took.
  assert.equal(r.path, 'timeout');
  assert.equal(r.lines[0], `${cache.modeLine}${BANNER.staleSuffix(SPELL)}`);
});

test('a hang with no cache at all still says something true', async (t) => {
  const root = await bootstrapped(t);
  rmSync(cachePath(root));
  rmSync(inputsPath(root));
  const r = await banner({ root, watchdogMs: 50, run: () => hangs(300) });
  assert.equal(r.lines[0], BANNER.timedOut(SPELL));
  assert.ok(WATCHDOG_MS < 10_000, 'the watchdog must fire before the hook timeout');
});

test('a checkout that was never bootstrapped says so, and runs no doctor', async (t) => {
  const root = greenTree(t, { mode: 'design' });
  rmSync(join(root, '.local'), { recursive: true, force: true });
  let ran = 0;
  const r = await banner({ root, run: async () => { ran += 1; return { report: {} }; } });
  assert.equal(ran, 0, 'a doctor ran on a checkout with no state');
  assert.equal(r.path, 'unbootstrapped');
  assert.match(r.lines[0], /^Mode: unknown — this checkout has not been bootstrapped/);
  // ARC-07-W17 — the launcher is the READER'S, not both shells spelled by hand. This sentence used to
  // say `run ./bootstrap.sh (Windows: bootstrap.cmd)`, and the Windows half was BARE — the one spelling
  // PowerShell refuses — in the message whose whole job is to say how to bootstrap.
  assert.ok(r.lines[0].includes(spellings().bootstrap), `the bootstrap spelling is missing: ${r.lines[0]}`);
});

test('ARC-07-W17 — nothing the hook prints is a function body', async (t) => {
  // THE CLASS, CLOSED FOR EVERY VARIANT RATHER THAN THE ONE THAT BIT. Making `MODE_VARIANTS`'
  // members functions (they must be: `text.mjs` sits in the `panel -> text -> report-text -> panel`
  // import cycle, so a module-load `spellings()` throws) left TWO consumers calling them as values —
  // this hook, and `gen-doctor-docs.mjs`. The hook printed
  // `Mode: unknown — () => 'this checkout has not been bootstrapped; run ' + …` as the Mode line, on
  // the one checkout state where a user most needs that sentence; the generator would have written the
  // same into a committed page. Neither was caught by a test that asserted a PREFIX.
  //
  // So this asserts the property over every line of every path, not one sentence: a template that
  // interpolated a function leaves `=>` or `function` in the output, and nothing the hook prints ever
  // legitimately contains either.
  const paths = [];
  for (const [name, prepare] of [
    ['unbootstrapped', (root) => rmSync(join(root, '.local'), { recursive: true, force: true })],
    ['design', () => {}],
  ]) {
    const root = greenTree(t, { mode: 'design' });
    prepare(root);
    const r = await banner({ root, run: async () => ({ report: {} }) });
    paths.push([name, r.lines]);
  }
  for (const [name, lines] of paths) {
    for (const line of lines) {
      assert.doesNotMatch(line, /=>/, `${name}: a function body reached the banner: ${line}`);
      assert.doesNotMatch(line, /\bfunction\b/, `${name}: a function body reached the banner: ${line}`);
    }
  }
});

test('the hook prints with no stdin at all', async (t) => {
  const root = await bootstrapped(t);
  const r = runHook(root, { stdin: '' });
  assert.equal(r.status, 0);
  assert.match(r.lines[0], /^Mode: /);
});

test('ARC-09-C413 — the user and Claude get the same text, on each of the four ways out', async (t) => {
  // Plain lines went to Claude alone, and the user did not see on which instance the session stands. `runHook` reads through `bannerText`, which holds
  // the object: one, on one line, the same text in both fields, in ASCII, below the limit of Claude Code.
  const root = await bootstrapped(t);
  const cached = runHook(root);
  assert.match(cached.lines[0], /^Mode: /);
  rmSync(cachePath(root));
  rmSync(inputsPath(root));
  const fresh = runHook(root);
  assert.equal(fresh.lines[0], cached.lines[0], 'a new run and the cache say two things');
  const { lines, path } = await banner({ root: await (async () => { rmSync(cachePath(root)); rmSync(inputsPath(root)); return root; })(),
    watchdogMs: 50, run: () => hangs(300) });
  assert.equal(path, 'timeout');
  assert.deepEqual(bannerLines(hookOutput(lines)), lines);
  writeFileSync(join(root, 'engine.config.json'), '{ broken');
  rmSync(cachePath(root), { force: true });
  const failed = runHook(root);
  assert.equal(failed.status, 0);
  assert.equal(failed.stderr, '');
  assert.equal(failed.lines.length, 1, failed.stdout);
  assert.doesNotMatch(failed.lines[0], /broken|engine\.config/, 'the message of the error is in the banner');
});

// AC 8 — every invocation this file made, in one grep.
test('nothing the hook printed carries the fixture credentials', async (t) => {
  const root = await bootstrapped(t, { store: true });
  runHook(root);
  assert.ok(seen.length > 6, `only ${seen.length} invocations were captured`);
  const all = seen.map(bannerText).join('\n');
  assert.equal(all.includes(FIXTURE_PASS), false, 'a password reached the banner');
  assert.equal(all.includes(FIXTURE_USER), false, 'a username reached the banner');
  assert.equal(/https?:\/\/[a-z0-9-]+\.service-now\.com/i.test(all), false);
});

test('the nudge strings the hook prints are the ones text.json exports', () => {
  // `POSIX`, NOT `SPELL`, AND THE DISTINCTION IS THIS FILE'S ONLY EXCEPTION — ARC-07-C31, the three
  // Windows cells on 6dfa27e. Every other assertion here reads lines the HOOK printed, and the hook
  // renders for the person in front of it, so `SPELL = spellings()` is the right source for those.
  // This one compares `text.json`, which is GENERATED AND COMMITTED: `exportable()` pins `POSIX` so
  // its bytes are identical on every runner, and comparing it to the process asserted POSIX == POSIX
  // on a mac and `.\snowarch.cmd` == `./snowarch` under pwsh. Rule 3 — a committed surface is POSIX —
  // and rule 1 — derive from the SAME source the product uses. `POSIX` here is imported from the
  // module `exportable()` imports it from, so the two sides cannot drift apart: one object, not two
  // renderings that agree today.
  const text = JSON.parse(readFileSync(join(REAL_ROOT, 'tools/snowarch/lib/text.json'), 'utf8'));
  assert.equal(text.banner.firstRun, BANNER.firstRun(POSIX));
  assert.equal(text.banner.staleRegistration, BANNER.staleRegistration(POSIX));
  assert.equal(text.banner.upgrade, BANNER.upgrade('v9.1.0', POSIX));
  assert.equal(text.banner.doctorFail, BANNER.doctorFail(2, POSIX));
  assert.equal(text.banner.timedOut, BANNER.timedOut(POSIX));

  // ...AND THE PIN IS ASSERTED, not just used, so the defect is catchable on a mac instead of only on
  // the Windows cell. A pin that renders POSIX because the runner is POSIX proves nothing; these four
  // carry a launcher, so a `text.json` written by a Windows runner — or a member that read the
  // process — makes one of them equal the Windows spelling.
  const win = spellings({ platform: 'win32', env: {} });
  for (const [name, rendered] of [
    ['staleRegistration', BANNER.staleRegistration(win)],
    ['upgrade', BANNER.upgrade('v9.1.0', win)],
    ['doctorFail', BANNER.doctorFail(2, win)],
    ['timedOut', BANNER.timedOut(win)],
  ]) {
    assert.notEqual(text.banner[name], rendered,
      `text.json's ${name} is the WINDOWS rendering — it is committed, so it must be POSIX`);
  }

  // `firstRun` is excluded from that loop because it names a slash command and no launcher, and that
  // is asserted rather than assumed — the same reason it takes a spelling it does not use.
  assert.equal(BANNER.firstRun(win), BANNER.firstRun(POSIX),
    'firstRun now renders a launcher, so it belongs in the loop above');
});

// ARC-09-S07 — the freshness rule, and the one number it depends on.
test('an upgrade check older than a week is silence, not a hedged nudge', async (t) => {
  const root = await bootstrapped(t);
  const days = (n) => new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString();

  writeJson(root, '.local/upgrade-check.json',
    { behind: true, latestTag: 'v9.1.0', checkedAt: days(6) });
  assert.ok(runHook(root).lines.includes(BANNER.upgrade('v9.1.0', SPELL)), 'six days old is still fresh');

  writeJson(root, '.local/upgrade-check.json',
    { behind: true, latestTag: 'v9.1.0', checkedAt: days(8) });
  assert.equal(runHook(root).lines.some((l) => /newer release/.test(l)), false,
    'eight days old must produce NO line — a nudge nobody has rechecked is one a reader learns to skip');

  // A clock that went backwards, which is a real state on a laptop that has just synced time.
  writeJson(root, '.local/upgrade-check.json',
    { behind: true, latestTag: 'v9.1.0', checkedAt: days(-3) });
  assert.equal(runHook(root).lines.some((l) => /newer release/.test(l)), false,
    'a check from the future is not fresh');

  // And a file with no `checkedAt` at all — the shape ARC-08-S08 fixed has three keys, and a
  // writer that omitted one must not pin the nudge on for ever.
  writeJson(root, '.local/upgrade-check.json', { behind: true, latestTag: 'v9.1.0' });
  assert.equal(runHook(root).lines.some((l) => /newer release/.test(l)), false);
});

test('the hook and the library agree on how old a check may be', async () => {
  // The hook inlines the constant on purpose — its budget is 300 ms, and it inlines a constant rather
  // than import a module for one (ARC-09-C199) — so the two are compared here rather than trusted to stay equal.
  const { MAX_AGE_MS: LIB_MAX_AGE } = await import('../../tools/snowarch/lib/upgrade-check.mjs');
  assert.equal(UPGRADE_MAX_AGE_MS, LIB_MAX_AGE);
  assert.equal(UPGRADE_MAX_AGE_MS, 7 * 24 * 60 * 60 * 1000);
});

// ARC-09-C5 — the phase timing is OFF unless asked, and its absence is the tested default.
test('the banner prints no diagnostics unless the flag is set, and then only to stderr', async (t) => {
  const root = await bootstrapped(t);

  const ordinary = runHook(root);
  assert.equal(ordinary.stderr, '', 'an ordinary run wrote to stderr');
  assert.equal(/banner-phases/.test(ordinary.stdout), false, 'a diagnostic reached stdout');

  const measured = runHook(root, { env: { SNOWARCH_BANNER_PHASES: '1' } });
  // STDERR, never stdout: stdout is the banner's, and a diagnostic on it reaches the session.
  assert.match(measured.stderr, /^banner-phases: path=cache total=\d+ ms · /m, measured.stderr);
  assert.match(measured.stderr, /cache-read\+decision \d+ · render \d+/);
  assert.equal(/banner-phases/.test(measured.stdout), false);
  assert.match(measured.lines[0], /^Mode: /, 'the banner itself is unchanged');

  // And any value other than exactly "1" is off: a flag that accepts "0" or "false" as true is a
  // flag somebody will leave on.
  for (const value of ['0', 'false', 'yes', '']) {
    assert.equal(/banner-phases/.test(runHook(root, { env: { SNOWARCH_BANNER_PHASES: value } }).stderr),
      false, `SNOWARCH_BANNER_PHASES=${JSON.stringify(value)} turned it on`);
  }
});
