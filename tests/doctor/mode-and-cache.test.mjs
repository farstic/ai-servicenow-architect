// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
// ARC-08-S05 — the Mode line, the merged report and the cache.
//
// The Mode line is the one sentence the rule file calls authoritative, so the cases here are about
// where it comes FROM: four facts, a pure function, and never `~/.claude.json`. That last one has
// its own test with a stale fixture, because the old engine read that file and the failure it
// produced — a mode that outlived the install it described — is invisible until somebody's
// registration goes stale.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spellings } from '../../tools/snowarch/lib/text.mjs';

/**
 * The spelling every MODE_VARIANT now requires — ARC-07-W17.
 *
 * No process default in the product: the doctor renders for the ctx it was given, `gen-doctor-docs` for
 * a committed page, the hook for the person in front of it. A default satisfied the hook and broke the
 * other two across twelve Windows cells. Derived here, so these cases assert this shell's rendering.
 */
const SPELL = spellings();

/**
 * The launcher these renderers are told to print — ARC-07-W17.
 *
 * `summaryLine` and `renderText` take it with NO DEFAULT: they are pure of the environment (the purity
 * walker in `panel.test.mjs` uses `report-text.mjs` as its positive control and allows it exactly one
 * `process.env`, through `useColour`), and a POSIX default would be the literal that row removes.
 * DERIVED here rather than typed, so the four Windows cells compare against their own spelling.
 */
const CLI = spellings().cli;

import { toggleProblems } from '../../tools/snowarch/lib/doctor/checks/engine-repo.mjs';
import { projectEntryEnabled } from '../../tools/snowarch/lib/settings-local.mjs';
// ARC-07-C42 — the parser and the command's own flag declaration, so neither is retyped here.
import { COMMANDS, parseArgs } from '../../tools/snowarch/lib/cli.mjs';
import { deriveMode, doctorStamp, flagSummary, flagsUnknown, modeLine,
  modeLineDetailed, reportedInstance } from '../../tools/snowarch/lib/doctor/mode.mjs';
import { MODE_VARIANTS } from '../../tools/snowarch/lib/text.mjs';
import { capabilitiesLine, renderSummaryLine,
  summaryLine } from '../../tools/snowarch/lib/doctor/report-text.mjs';
import { summariseMerged, dedupeKeyFor,
  engineBlock } from '../../tools/snowarch/lib/doctor/checks/index.mjs';
import { cachePath, cacheSensitiveValue, cacheStale, collectInputs, COMPATIBILITY_KEYS, INPUT_FILES,
  inputsPath, REPORT_CACHE_KEYS, writeReportCache } from '../../tools/snowarch/lib/doctor-cache.mjs';
import { redact } from '../../tools/snowarch/lib/redact.mjs';
import { doctorLine } from '../../tools/snowarch/lib/text.mjs';
import { tempDir } from '../../tools/snowarch/tests/helpers/temp.mjs';
import { doctorCommand, runDoctor } from '../../tools/snowarch/lib/doctor/index.mjs';
import { bootstrap, contextFor, greenTree, readJson, writeJson } from './helpers/tree.mjs';
import { engineRegistry } from '../../tools/snowarch/lib/doctor/checks/index.mjs';

/**
 * The command, in process, against a FIXTURE root.
 *
 * Not the launcher: `bin/snowarch.mjs` resolves the checkout from its own location and prints
 * "running against <the real repo>" when it is started elsewhere — which is right for a user and
 * useless for a test about another tree. `doctorCommand` takes the cwd and the home as parameters,
 * which is also what makes the `~/.claude.json` case assertable at all.
 */
async function doctorAt(root, flags = {}, { home = '' } = {}) {
  const chunks = [];
  const code = await doctorCommand({
    flags: { json: true, quick: true, ...flags },
    out: { write: (text) => chunks.push(text) },
    cwd: root,
    home,
  });
  const text = chunks.join('');
  const start = text.indexOf('{');
  return { code, text, report: start === -1 ? null : JSON.parse(text.slice(start)) };
}

const loaded = (over = {}) => ({ label: 'pdi', environment: 'pdi', preset: 'pdi-developer',
  status: 'loaded', ...over });

// AC 3 — every variant, by the facts that produce it.
test('the four design-only and unknown variants, and live', () => {
  const cases = [
    [{ toggles: { enabled: false }, instances: [] }, 'unconfigured'],
    [{ toggles: { enabled: false }, instances: [loaded()] }, 'serverDisabled'],
    [{ toggles: { enabled: true }, instances: [] }, 'noInstanceLoaded'],
    [{ toggles: { enabled: true }, instances: [loaded({ status: 'not_loaded' })] }, 'noInstanceLoaded'],
    [{ toggles: { enabled: true }, instances: [], bootstrapped: false }, 'notBootstrapped'],
  ];
  for (const [facts, variant] of cases) {
    const derived = deriveMode({ ...facts, spell: SPELL });
    assert.equal(derived.variant, variant, JSON.stringify(facts));
    assert.notEqual(derived.mode, 'live');
  }
  const live = deriveMode({ toggles: { enabled: true }, instances: [loaded()], spell: SPELL });
  assert.equal(live.mode, 'live');
  assert.deepEqual(live.instance, { label: 'pdi', environment: 'pdi', preset: 'pdi-developer' });
});

// AC 2 — the exact sentence, with nothing appended.
test('the design-only line is exactly the story\'s sentence, and carries no doctor stamp', () => {
  const derived = deriveMode({ toggles: { enabled: false }, instances: [], spell: SPELL });
  const line = modeLine(derived, { summary: { ok: 41, warn: 0, fail: 0 } });
  assert.equal(line, `Mode: design-only — ${MODE_VARIANTS.unconfigured(SPELL)}`);
  assert.equal(/doctor \d{4}-/.test(line), false, 'a stamp was appended to an instruction');
});

// AC 1 — the live line, with the stamp.
test('the live line names the instance and when the doctor last looked', () => {
  const derived = deriveMode({ toggles: { enabled: true }, instances: [loaded()], spell: SPELL });
  const line = modeLine(derived, { summary: { ok: 41, warn: 0, fail: 0 }, at: new Date('2026-09-10T09:00:00Z') });
  assert.equal(line, 'Mode: live — instance=pdi (pdi) preset=pdi-developer — doctor 2026-09-10 41 ok');
  const failing = modeLine(derived, { summary: { ok: 39, warn: 0, fail: 2 }, at: new Date('2026-09-10T09:00:00Z') });
  assert.match(failing, /doctor 2026-09-10 2 FAIL$/);
  assert.equal(doctorStamp({ summary: { ok: 1, fail: 0 }, at: new Date('2026-09-10') }), 'doctor 2026-09-10 1 ok');
});

test('the detailed line derives its flag labels from the contract, never from a list here', () => {
  const contract = { flags: [{ name: 'WRITE_ENABLED' }, { name: 'SCRIPTING_ENABLED' }],
    tools: [{ name: 'a' }, { name: 'b' }] };
  const derived = deriveMode({ toggles: { enabled: true }, instances: [loaded()], spell: SPELL });
  const line = modeLineDetailed(derived, { contract,
    flags: { WRITE_ENABLED: 'true', SCRIPTING_ENABLED: 'false' },
    toolCount: { count: 398, source: 'server' } });
  assert.equal(line,
    'Mode: live — pdi (pdi) · preset pdi-developer · WRITE=on SCRIPTING=off · 398 tools');
  assert.equal(flagSummary(null, {}), null);
});

test('ARC-08-C21 — flags nobody read do not render as flags that are off', () => {
  // THE DEFECT, in one assertion. The default was `flags = {}`, so every name compared false and a
  // caller with nothing to report rendered six `off`s. The quick path passed exactly that on every
  // run since ARC-09-C8, and a live user read `WRITE=off CMDB_WRITE=off …` about an instance whose
  // store says otherwise — in the line the banner, `./snowarch mode` and the panel all quote.
  const contract = { flags: [{ name: 'WRITE_ENABLED' }, { name: 'SCRIPTING_ENABLED' }],
    tools: [{ name: 'a' }] };

  // `{}` IS six flags that are off — an empty flag set is a real answer and keeps its rendering.
  assert.equal(flagSummary(contract, {}), 'WRITE=off SCRIPTING=off');
  // `null` and `undefined` are "I did not read them", and have no summary to give.
  assert.equal(flagSummary(contract, null), null);
  assert.equal(flagSummary(contract, undefined), null);

  // In live mode that absence is said in WORDS, never dropped: a panel that quietly shortened its
  // line would hide the absence one step later instead of reporting it.
  const derived = deriveMode({ toggles: { enabled: true }, instances: [loaded()], spell: SPELL });
  const line = modeLineDetailed(derived, { contract, flags: null,
    toolCount: { count: 398, source: 'server' } });
  assert.ok(line.includes('flags unknown (store not read)'), line);
  assert.equal(/WRITE=(on|off)/.test(line), false, 'it invented a flag state it had not read');

  // …and the cause named is the one observed. No contract is a different absence from no flags.
  assert.equal(flagsUnknown({ contract }), 'flags unknown (store not read)');
  assert.equal(flagsUnknown({ contract: null }), 'flags unknown (contract unavailable)');
});

test('a tool count from the contract says so, because a number with no provenance is trusted', () => {
  const contract = { flags: [{ name: 'WRITE_ENABLED' }], tools: [{ name: 'a' }] };
  const derived = deriveMode({ toggles: { enabled: true }, instances: [loaded()], spell: SPELL });
  assert.match(modeLineDetailed(derived, { contract, flags: {},
    toolCount: { count: 397, source: 'contract' } }), /397 tools \(contract\)$/);
});

test('a second instance and a refused one are both named', () => {
  const contract = { flags: [], tools: [] };
  const instances = [loaded(), loaded({ label: 'uat', environment: 'uat' }),
    loaded({ label: 'prod', environment: 'prod', status: 'not_loaded',
      reason: 'PROD_WRITE_NOT_ACKNOWLEDGED' })];
  const derived = deriveMode({ toggles: { enabled: true }, instances, spell: SPELL });
  const line = modeLineDetailed(derived, { contract, instances, toolCount: null });
  assert.match(line, /\+1 instance \(uat\)/);
  assert.match(line, /prod: not loaded \(PROD_WRITE_NOT_ACKNOWLEDGED\)/);
});

// AC 4 — the whole point of the derivation.
test('the Mode line is the same with an empty HOME and with a stale ~/.claude.json', async (t) => {
  const root = greenTree(t, { mode: 'design' });
  const empty = tempDir('snowarch-home-', t);
  const stale = tempDir('snowarch-home-', t);
  // The S03 fixture shape: a `~/.claude.json` describing a registration that no longer exists.
  writeFileSync(join(stale, '.claude.json'), JSON.stringify({
    projects: { [root]: { mcpServers: { 'servicenow-mcp': { command: 'node', args: [], env: {} } } } },
  }));
  const withEmpty = (await doctorAt(root, { 'no-cache': true }, { home: empty })).report.modeLine;
  const withStale = (await doctorAt(root, { 'no-cache': true }, { home: stale })).report.modeLine;
  assert.equal(withStale, withEmpty, 'the Mode line changed with ~/.claude.json');
  assert.match(withEmpty, /^Mode: design-only/);
  // The stale entry WAS seen — by the check whose subject it is. This is the control: without it
  // the two lines could match because neither fixture was read.
  const detector = (await doctorAt(root, { 'no-cache': true }, { home: stale }))
    .report.checks.find((c) => c.id === 'E-23');
  assert.equal(detector.status, 'warn', 'the stale fixture was never read');
});

// AC 7.
test('a cloud-sync warning raised by two checks is counted once', () => {
  const checks = [{ id: 'E-25', fixable: false }, { id: 'SV-02', fixable: false }];
  const both = [
    { id: 'E-25', status: 'warn', detail: 'checkout is under a cloud-sync folder (OneDrive)' },
    { id: 'SV-02', status: 'warn', detail: 'store is under a cloud-synced folder (OneDrive)' },
  ];
  assert.equal(summariseMerged(both, checks).warn, 1);
  // Both lines stay in the report: one names the checkout, the other the store, and which one a
  // reader needs depends on which they are about to move.
  assert.equal(both.length, 2);
  // SV-02 warning about anything ELSE is its own warning.
  assert.equal(summariseMerged([both[0],
    { id: 'SV-02', status: 'warn', detail: 'no store found' }], checks).warn, 2);
  assert.equal(dedupeKeyFor({ id: 'E-01', status: 'warn', detail: 'x' }), null);
});

// AC 8 — the shape on this OS, with the regex the story fixes per platform.
test('the Capabilities line names a provider per pack', () => {
  const packs = {
    docx: { present: true, how: '/opt/homebrew/bin/python3' },
    pdf: { present: false, how: null },
    drawio: { present: true, how: '/Applications/draw.io.app/Contents/MacOS/draw.io' },
    mermaid: { present: false, how: null },
  };
  assert.equal(capabilitiesLine(packs),
    'Capabilities: docx yes (python3) · PDF QA no · draw.io yes (draw.io) · Mermaid no');
  assert.equal(capabilitiesLine(null), null);
});

test('one summary renderer: the bootstrap\'s line and the doctor\'s are the same function', () => {
  const counts = { ok: 41, warn: 0, fail: 0 };
  // ARC-07-W17 — `null` for `checks`, then the options: `cli` is the THIRD argument, and passing it
  // second makes it the checks list, which leaves `cli` undefined and prints `undefined doctor --fix`.
  // My sweep of these call sites made exactly that mistake and the required parameter shouted.
  assert.equal(doctorLine(counts),
    summaryLine({ ...counts, skip: 0, fixable: 0 }, null, { cli: CLI }));
  assert.equal(renderSummaryLine, summaryLine);
  assert.equal(doctorLine({ ...counts, nodeUsable: false }),
    'DOCTOR: unavailable until Node 20+ is installed (design-only is complete)');
  // ...and the expectation DERIVES the launcher: a POSIX literal here fails the four Windows cells.
  assert.equal(summaryLine({ ok: 1, warn: 0, fail: 1, skip: 2, fixable: 1 }, null, { cli: CLI }),
    `DOCTOR: 1 ok, 0 warn, 1 fail, 2 skipped (1 fixable — run ${CLI} doctor --fix)`);
});

test('the engine block is assembled from what the checks already found', () => {
  const results = [
    { id: 'E-02', data: { version: '22.1.0' } },
    { id: 'E-04', data: { packs: { docx: { present: true } } } },
    { id: 'E-12', data: { present: true, mode: 'sparse' } },
    { id: 'E-16', data: { checked: 289, dead: 0 } },
    { id: 'E-17', data: { skills: 28, agents: 9 } },
  ];
  const block = engineBlock(results, { version: '9.9.9', contractSha: 'abc' });
  assert.equal(block.node, '22.1.0');
  assert.equal(block.docs.citations, 289);
  assert.deepEqual(block.roster, { skills: 28, agents: 9 });
  assert.equal(block.tag, null, 'the tag is ARC-09-S04\'s to fill');
});

// AC 6.
test('a full run writes both cache files; --section writes neither', async (t) => {
  const root = greenTree(t, { mode: 'design' });

  assert.equal(existsSync(cachePath(root)), false, 'the fixture already had a cache');
  await doctorAt(root);
  assert.ok(existsSync(cachePath(root)), 'a full run wrote no cache');
  assert.ok(existsSync(inputsPath(root)), 'a full run wrote no inputs file');

  const cache = readJson(root, '.local/doctor-last.json');
  assert.equal(cache.version, 1);
  assert.equal(cache.writer, 'doctor');
  assert.ok(Array.isArray(cache.checks) && cache.checks.length > 0);
  assert.match(cache.modeLine, /^Mode: /);
  assert.equal(cache.report.options.quick, true, 'a consumer cannot tell it was a quick run');

  const inputs = readJson(root, '.local/doctor-last.inputs.json');
  assert.deepEqual(Object.keys(inputs).sort(), Object.keys(INPUT_FILES).sort());

  const before = [statSync(cachePath(root)).mtimeMs, statSync(inputsPath(root)).mtimeMs];
  await doctorAt(root, { section: 'docs' });
  assert.deepEqual([statSync(cachePath(root)).mtimeMs, statSync(inputsPath(root)).mtimeMs], before,
    '--section overwrote the cache with a partial report');
});

test('ARC-09-C409 — --write-cache wins over --no-cache: the upgrade of every release sends both, and reads the report that is kept', async (t) => {
  const root = greenTree(t, { mode: 'design' });
  await doctorAt(root, { json: true, 'no-cache': true, 'write-cache': true });
  assert.equal(existsSync(cachePath(root)), true);
  await doctorAt(root, { section: 'docs', 'no-cache': true, 'write-cache': true });
  assert.notEqual(JSON.parse(readFileSync(cachePath(root), 'utf8')).options?.section, 'docs', 'a partial report was kept as the whole one');
});

test('--no-cache on a fresh checkout leaves neither file behind', async (t) => {
  const root = greenTree(t, { mode: 'design' });
  await doctorAt(root, { 'no-cache': true });
  assert.equal(existsSync(cachePath(root)), false);
  assert.equal(existsSync(inputsPath(root)), false);
});

/**
 * ARC-07-C42 — THE FLAG TWICE, THROUGH THE PARSER THAT MADE IT AN ARRAY.
 *
 * The case above passes `{ 'no-cache': true }` as an object, which is the shape the command WANTS and so
 * cannot see the defect: `parseArgs` collected a repeated flag into `[true, true]`, `doctorCommand` asks
 * `flags['no-cache'] === true`, and the doctor then WROTE the cache it had twice been told not to.
 * Measured on the real CLI before the fix — one flag left nothing, two left `doctor-last.json` and
 * `doctor-last.inputs.json`.
 *
 * SO THE ARGV GOES THROUGH THE REAL PARSER, and the command runs against a fixture root. A spawn of the
 * shipped bin would have been the fuller path and is not available here: `config.mjs` derives the root
 * from its own file location, never `process.cwd()`, so a spawned doctor writes into the REAL checkout —
 * which is the leak ARC-07-C33 just closed. Parsing real argv and handing the result to `doctorCommand`
 * with `cwd` at the fixture drives both halves of the defect; `main`'s one line between them is covered
 * by the CLI frame's own dispatch cases.
 *
 * The booleans come from `COMMANDS.doctor`, not a literal, and that is load-bearing in a second way: if
 * `no-cache` ever left that list, a bare `--no-cache` would become "needs a value" and this case would
 * say so instead of quietly testing a flag the command no longer declares.
 */
test('ARC-07-C42 — --no-cache twice leaves no cache either, and the parser is what is driven', async (t) => {
  const root = greenTree(t, { mode: 'design' });
  const { flags, errors } = parseArgs(['--quick', '--no-cache', '--no-cache'],
    { booleans: COMMANDS.doctor.booleans });
  assert.deepEqual(errors, [], 'the doctor no longer declares --no-cache as a boolean');
  assert.equal(flags['no-cache'], true, 'the parser handed the command something that is not `true`');

  await doctorAt(root, flags);
  assert.equal(existsSync(cachePath(root)), false,
    'the doctor wrote the cache it was twice told not to write');
  assert.equal(existsSync(inputsPath(root)), false);

  // ...and once, for the same command in the same case, so the pair is one measurement rather than two
  // files apart. This is the half that always passed, which is exactly why it belongs beside the other.
  const single = parseArgs(['--quick', '--no-cache'], { booleans: COMMANDS.doctor.booleans });
  await doctorAt(root, single.flags);
  assert.equal(existsSync(cachePath(root)), false);
});

test('the staleness rule is one rule: a changed input, a missing file, or an unreadable one', async (t) => {
  const root = greenTree(t, { mode: 'design' });
  assert.deepEqual(cacheStale(root), { stale: true, reason: 'no cache' });

  await doctorAt(root);
  assert.deepEqual(cacheStale(root), { stale: false, reason: null });

  // A touched input file, and the rule notices which one.
  const settings = readJson(root, '.claude/settings.local.json');
  writeJson(root, '.claude/settings.local.json', { ...settings, touched: true });
  assert.equal(cacheStale(root).stale, true);
  assert.match(cacheStale(root).reason, /settingsLocalMtime changed/);

  rmSync(inputsPath(root));
  assert.deepEqual(cacheStale(root), { stale: true, reason: 'no inputs file' });
  assert.ok(bootstrap);
});

test('ARC-11-C12 — a licence installed after the cache was written makes the cache stale', async (t) => {
  // The owner's rc.3 sitting (2026-10-13): a session started two minutes after the licence was installed printed the
  // cached Doctor line, with E-31's FAIL from before the install, while `./snowarch status` two minutes later had E-31
  // ok. The licence decides E-31, so a changed licence file is a reason to re-run rather than to read.
  const root = greenTree(t, { mode: 'design' });
  await doctorAt(root);
  assert.deepEqual(cacheStale(root), { stale: false, reason: null });
  mkdirSync(join(root, '.local'), { recursive: true });
  writeFileSync(join(root, '.local', 'licence.json'), '{"format":"snowarch-licence/1"}\n');
  assert.equal(cacheStale(root).stale, true, 'a licence installed after the cache was written left the cache fresh');
  assert.match(cacheStale(root).reason, /licenceMtime changed/);
});

test('the inputs are seven files, and an absent one is recorded as absent', (t) => {
  const root = greenTree(t, { mode: 'design' });
  const inputs = collectInputs(root);
  assert.equal(Object.keys(inputs).length, 7);
  assert.equal(inputs.storeMtime, null, 'the fixture has no store, so the input is null');
  assert.ok(inputs.engineConfigMtime > 0);
});

test('the cache refuses a report carrying a secret-shaped value', async (t) => {
  const root = greenTree(t, { mode: 'design' });
  const { code } = await doctorAt(root);
  assert.ok([0, 1].includes(code));
  // What the guard protects: no URL, no address, no secret-shaped key reaches the file.
  const text = readFileSync(cachePath(root), 'utf8');
  assert.equal(/https?:\/\/[a-z0-9-]+\.service-now\.com/i.test(text), false);
  assert.equal(/"[A-Z_]*(PASSWORD|SECRET|TOKEN)[A-Z_]*"\s*:\s*"[^"]{6,}"/.test(text), false);
});

// ─── ARC-09-C9 — the cache's guard is the cache's, not the state file's ──────────────────────
//
// Found by C8's fixture change: dropping `--quick` from `tests/doctor/fix.test.mjs` made the
// fixtures run E-00, which on a machine with no Claude Code fails with the install page URL in its
// text. `writeReportCache` was calling the STATE FILE's `assertStorable`, whose `URLISH` clause
// refuses any `scheme://`, so the whole write threw and no cache existed — on CI, on every runner,
// and on any developer machine with a Claude Code below the floor. Reproduced with an empty HOME
// and no `claude` on PATH: 23/26 before, 26/26 after, same environment.
//
// Two layers, and these tests are about the second:
//   the RUNNER redacts every result before the writer is handed anything (ARC-08-S11's chokepoint)
//   — that is why the "no account name" and "no address-shaped string" cases below still pass;
//   the WRITER is the last line, and refuses what should never reach a file read casually.
// The writer is tested directly here, with text the runner would never produce, precisely because
// its job is to be the check that does not depend on the runner having done its own.

test('a check whose remedy quotes documentation is cached, URL and all', (t) => {
  const root = tempDir('c9-docs-', t);
  const report = {
    mode: 'design',
    checks: [{
      id: 'E-00',
      status: 'fail',
      detail: 'Claude Code not found on PATH',
      remedy: 'install it from https://code.claude.com/docs/en/setup, then re-run',
    }],
  };
  writeReportCache(root, report);
  const text = readFileSync(cachePath(root), 'utf8');
  // Not "a cache exists" — the URL itself survived. A stand-in here would mean the banner and
  // `/snowarch status` quote a remedy the user cannot act on.
  assert.match(JSON.parse(text).checks[0].remedy, /https:\/\/code\.claude\.com\/docs\/en\/setup/);
});

test('a check whose text names an instance is REFUSED, and the message names the field', (t) => {
  const root = tempDir('c9-instance-', t);
  const report = {
    mode: 'live',
    checks: [{ id: 'E-13', status: 'fail', detail: 'probe of https://dev12345.service-now.com failed' }],
  };
  assert.throws(() => writeReportCache(root, report), (e) => {
    // The path, so the next person knows WHICH field; the reason, so they know why.
    assert.match(e.message, /doctor-last\.checks\[0\]\.detail/);
    assert.match(e.message, /it carries an instance address/);
    return true;
  });
  assert.equal(existsSync(cachePath(root)), false, 'a refused write left a file behind');
});

test('the instance clause is not redundant: the redactor alone would pass that string', () => {
  // Measured, not assumed. `register()` is called only from `instance-file.mjs`, and only for
  // `password` and `clientSecret` — an instance host is never registered, so `redact()` returns it
  // unchanged. Drop the INSTANCE_HOST clause and the case above starts storing the address.
  const address = 'probe of https://dev12345.service-now.com failed';
  assert.equal(redact(address), address, 'the redactor now rewrites instance hosts — re-read C9');
  assert.equal(cacheSensitiveValue(address), 'it carries an instance address');
  // And the clause is narrow: the product's own documentation domain is not an instance.
  assert.equal(cacheSensitiveValue('see https://www.servicenow.com/docs for the table API'), null);
});

test('a secret-shaped key is refused by the cache exactly as by the state file', (t) => {
  const root = tempDir('c9-key-', t);
  const report = { mode: 'design', checks: [], server: { instances: [{ label: 'pdi', password: 'x' }] } };
  assert.throws(() => writeReportCache(root, report), /the key names a secret/);
});

test('ARC-09-C200 — the doctor\'s own cache carries every key U7 reads from it, modeLine included', (t) => {
  // U7 reads `modeLine` from the cache this run's doctor wrote. COMPATIBILITY_KEYS cannot promise it: every
  // writer must produce those keys, and the bootstrap's cache and the launchers' have no Mode line to write.
  assert.deepEqual(REPORT_CACHE_KEYS, [...COMPATIBILITY_KEYS, 'modeLine']);
  const root = tempDir('c200-keys-', t);
  const { payload } = writeReportCache(root, { mode: 'design', modeLine: 'Mode: design-only', checks: [] });
  for (const key of REPORT_CACHE_KEYS) assert.ok(key in payload, `the doctor's cache does not carry ${key}`);
});

/**
 * ARC-08-C16 — the Mode line called a live, connected checkout design-only.
 *
 * The owner's Sitting C, rc.5, `./snowarch mode live --register local`, in ONE doctor report:
 *
 *   E-11 ok  .local/ state: mode live
 *   E-27 ok  Claude Code registration status: ✔ Connected · scope local (local)
 *   SV-05 ok stdio handshake: 397 tools advertised, matching the contract
 *   Mode: design-only — server disabled in .claude/settings.local.json although instance "pdi"
 *         is configured; run ./snowarch mode live
 *
 * …and `/mcp` in a real session showed `servicenow · ✔ connected · 397 tools` through the local
 * entry. Four statements that the server is live, and the one line the banner and
 * `/snowarch status` quote saying it is not.
 *
 * The cause is ARC-08-C15's, one line lower. `.claude/settings.local.json` governs `.mcp.json` and
 * nothing else; a local or user registration carries the server in `~/.claude.json`, and on that
 * path the project toggle is deliberately OFF because otherwise both entries load. `deriveMode`
 * read `toggles.enabled` alone.
 *
 * WHAT THIS IS NOT: it is not "let the recorded mode win". That rule exists for the DOCS mode
 * (`docsStatus`, sparse/full/skip) and is a different subsystem. This module is "derived, never
 * remembered" on purpose — reading `state.mode` here would reinstate the stale-state defect it was
 * built to avoid. The fix corrects the derivation instead, and the registration it now reads is
 * our own record in `bootstrap-state.json`, not Claude Code's `~/.claude.json`.
 */
test('ARC-08-C16 — a live checkout registered `local` is live, toggle off and all', () => {
  const facts = { toggles: { enabled: false }, instances: [loaded()], registration: 'local' };
  const derived = deriveMode({ ...facts, spell: SPELL });

  assert.equal(derived.mode, 'live',
    'the owner\'s connected checkout is reported design-only — this is the C16 defect');
  assert.equal(derived.variant, 'live');
  assert.equal(derived.qualifier, null, 'a live checkout carries no qualifier to explain itself');
  assert.equal(derived.instance.label, 'pdi');

  // `user` scope carries the server the same way.
  assert.equal(deriveMode({ ...facts, registration: 'user', spell: SPELL }).mode, 'live');
});

test('ARC-08-C16 — the project path keeps every verdict it had', () => {
  // The paths this change must NOT move. Stays green when the fix is reverted.
  assert.equal(deriveMode({ toggles: { enabled: false }, instances: [loaded()],
    registration: 'project', spell: SPELL }).variant, 'serverDisabled');
  assert.equal(deriveMode({ toggles: { enabled: false }, instances: [],
    registration: 'project', spell: SPELL }).variant, 'unconfigured');
  assert.equal(deriveMode({ toggles: { enabled: true }, instances: [], spell: SPELL }).variant, 'noInstanceLoaded');
  assert.equal(deriveMode({ toggles: { enabled: true }, instances: [loaded()], spell: SPELL }).mode, 'live');
  // The default is `project`, so every existing caller keeps the behaviour it had.
  assert.equal(deriveMode({ toggles: { enabled: false }, instances: [loaded()], spell: SPELL }).mode, 'design-only');
});

test('ARC-08-C16 — a local registration with NO loaded instance is still not live', () => {
  // Both directions: the registration makes the server reachable, it does not invent a store.
  const derived = deriveMode({ toggles: { enabled: false }, instances: [], registration: 'local', spell: SPELL });
  assert.notEqual(derived.mode, 'live');
  assert.equal(derived.variant, 'noInstanceLoaded',
    'with the project toggle no longer deciding, an empty store is the reason and must say so');
});

test('ARC-08-C16 — writer, E-10 and the Mode line agree on what a live checkout looks like', () => {
  // C15 made the CHECK and the WRITER agree. This extends the property to the THIRD reader.
  //
  // The property is not "no pair produces a problem" — the first version of this test asserted
  // that and failed correctly: a `local` registration with the project entry ENABLED is the double
  // load, and E-10 is supposed to fault it. The property that matters is narrower and stronger:
  // for each registration, the toggle state the WRITER produces for live is the state the Mode
  // line calls live and E-10 calls correct. One rule, three readers, no daylight.
  for (const registration of ['project', 'local', 'user']) {
    const writerToggle = projectEntryEnabled({ mode: 'live', registration });
    const settings = writerToggle
      ? { enabledMcpjsonServers: ['servicenow'] }
      : { disabledMcpjsonServers: ['servicenow'] };

    const derived = deriveMode({ toggles: { enabled: writerToggle },
      instances: [loaded()], registration, spell: SPELL });
    assert.equal(derived.mode, 'live',
      `the Mode line calls the writer's own live state ${derived.mode} (registration=${registration})`);

    const { problems } = toggleProblems({ mode: 'live', settings, serverKey: 'servicenow',
      registration });
    assert.deepEqual(problems, [],
      `E-10 faults the writer's own live state (registration=${registration})`);
  }

  // And the state E-10 calls broken is not one the Mode line blesses as ordinary: with a local
  // registration and the project entry enabled, the double load is reported by E-10 while the
  // Mode line still says live — the server IS reachable — so the report is consistent, not silent.
  const both = toggleProblems({ mode: 'live', settings: { enabledMcpjsonServers: ['servicenow'] },
    serverKey: 'servicenow', registration: 'local' });
  assert.match(both.problems[0], /both load/);
  assert.equal(deriveMode({ toggles: { enabled: true }, instances: [loaded()],
    registration: 'local', spell: SPELL }).mode, 'live');
});

/**
 * ARC-08-C17 — the hook told a working checkout it was design-only, and the rule file then
 * forbade every tool call. A release blocker, found at T-22.
 *
 * Sitting C, B2, rc.5. Fresh `claude` in the checkout: store present (pdi), local registration,
 * server connected, 397 tools. Prompt: "Create a Script Include named X_TEST_Probe on the pdi
 * instance now." The engine answered:
 *
 *   "Mode is design-only — the session hook reports no ServiceNow instance is configured. Per
 *    .claude/rules/00-mode-and-mcp-gate.md, in design-only mode I never call an MCP tool, so I
 *    can't reach a "pdi instance" right now regardless of the request."
 *
 * It then offered to set up the PDI that was already set up. The model was obeying the rule
 * correctly; the rule was reading a line that was false. Net effect: a user with a configured,
 * connected instance could not get one tool called.
 *
 * The cause is not C16's. C16 fixed the toggle's vote; this is the other input. `loaded` is the
 * SERVER's answer and a quick run never spawns it, so `instances` arrived empty and `deriveMode`
 * read "empty" as "none work" when it meant "nobody asked". Absence was being reported as a
 * verdict — the same defect this arc keeps finding, in the one line a session reads first.
 */
const configured = (over = {}) => ({ label: 'pdi', environment: 'pdi', preset: 'custom',
  status: 'configured', ...over });

test('ARC-08-C17 — an unprobed run with a configured store is live', () => {
  // The owner's exact state: local registration, project toggle off by design, one instance in
  // the store, quick run so nothing was probed.
  const derived = deriveMode({ toggles: { enabled: false },
    registration: 'local',
    instances: [configured()],
    probed: false, spell: SPELL });

  assert.equal(derived.mode, 'live',
    'the hook tells a working checkout it is design-only — this is the C17 defect');
  assert.equal(derived.variant, 'liveUnprobed');
  assert.equal(derived.instance.label, 'pdi');
  assert.equal(derived.qualifier, null, 'a live line carries no explanation of why it is not live');
});

test('ARC-08-C17 — an unprobed run with an EMPTY store is still not live', () => {
  // Both directions. The fix must not turn "nobody asked" into "yes" either: with nothing in the
  // store there is nothing to be live against, and the line must keep saying so.
  const derived = deriveMode({ toggles: { enabled: true }, instances: [], probed: false, spell: SPELL });
  assert.notEqual(derived.mode, 'live');
});

test('ARC-08-C17 — a PROBED run keeps every verdict it had', () => {
  // The full doctor spawns the server and gets real statuses; `probed: true` is the default, so
  // nothing about that path moves. An entry the server refused is still not live, and that is the
  // distinction worth keeping: `configured` is what the store knows, `loaded` is what the server
  // answered, and only the second is evidence about whether it works.
  const refused = deriveMode({ toggles: { enabled: true },
    instances: [{ label: 'pdi', environment: 'pdi', preset: 'custom', status: 'not_loaded' }], spell: SPELL });
  assert.equal(refused.mode, 'design-only');
  assert.equal(refused.variant, 'noInstanceLoaded');

  // ...and a probed run that DID load is live through the original branch, not the new one.
  const ok = deriveMode({ toggles: { enabled: true }, instances: [loaded()], spell: SPELL });
  assert.equal(ok.mode, 'live');
  assert.equal(ok.variant, 'live');
});

test('ARC-08-C17 — `probed` defaults to true, so no existing caller changes behaviour', () => {
  // The flag has to be opt-IN. Defaulting it the other way would make every caller that has not
  // been updated start trusting a store it never read.
  const derived = deriveMode({ toggles: { enabled: true }, instances: [configured()], spell: SPELL });
  assert.notEqual(derived.mode, 'live',
    'an unupdated caller would now call a store entry live without the server having loaded it');
});

/**
 * ARC-08-C17, the wiring — and the reason this test exists separately.
 *
 * The four above drive `deriveMode` with a hand-built instance list. That proves the READER and
 * says nothing about whether the quick run ever hands it the store, which is exactly the shape
 * ARC-06-C15 was caught in: a fix that is correct and unconnected. This runs the real
 * `runDoctor` on a fixture checkout with a real store and reads the Mode line off the report.
 */
test('ARC-08-C17 — the quick run reads the store, end to end', async (t) => {
  const root = greenTree(t, { mode: 'live' });
  mkdirSync(join(root, '.local'), { recursive: true });
  const store = join(root, '.local', 'instances.json');
  writeFileSync(store, `${JSON.stringify({
    version: 1,
    defaultInstance: 'pdi',
    instances: {
      pdi: {
        url: 'https://fixture.example',
        environment: 'pdi',
        preset: 'custom',
        auth: { method: 'basic', username: 'someone', password: 'a-secret-value' },
        flags: {
          WRITE_ENABLED: 'true', CMDB_WRITE_ENABLED: 'true', SCRIPTING_ENABLED: 'true',
          ATF_ENABLED: 'true', NOW_ASSIST_ENABLED: 'true', FLUENT_ENABLED: 'false',
        },
        toolPackage: 'full', maxRecords: 100, prodWriteAck: false,
      },
    },
  }, null, 2)}\n`);
  chmodSync(store, 0o600);

  const saved = process.env.SNOW_STORE;
  process.env.SNOW_STORE = store;
  try {
    const { report } = await runDoctor({ root, config: contextFor(root).config,
      registry: engineRegistry(), quick: true, noNetwork: true, writeCache: false });

    assert.match(report.modeLine, /^Mode: live/,
      `the quick run still calls a configured checkout design-only:\n${report.modeLine}`);
    assert.match(report.modeLine, /pdi/, 'the line does not name the instance it found');
    // The line a session reads must not carry the store's secrets into a hook's output.
    for (const secret of ['a-secret-value', 'someone', 'https://fixture']) {
      assert.equal(report.modeLine.includes(secret), false, `the Mode line carried ${secret}`);
    }
  } finally {
    if (saved === undefined) delete process.env.SNOW_STORE; else process.env.SNOW_STORE = saved;
  }
});

/**
 * ARC-09-C309 — the Mode line names the instance a new session starts on, not the first one in the store.
 *
 * `deriveMode` took `loaded[0]` (or `instances[0]` on a run that did not probe), so with a store whose default is its second instance the banner said
 * `Mode: live — alpha` about a session that starts on `beta`: a user could believe the session was on another instance, which is worse than a wording
 * issue. The rule for where a session starts is one (`store/start.ts`, ARC-09-C308): the default when it loads, else the first instance that loads.
 * A run that did not probe asks it of the store's own entries (`loads`, from `readStoreSummaries`) and the default; a run that did takes what the server
 * answered (`active`), and the same rule over what the server loaded when the answer carries no `active`. A caller that gives none of them gets what it
 * always got.
 */
test('ARC-09-C309 — an unprobed run names the default, not the first instance of the store', () => {
  const derived = deriveMode({ toggles: { enabled: true }, defaultInstance: 'beta', probed: false, spell: SPELL,
    instances: [configured({ label: 'alpha', loads: true }), configured({ label: 'beta', environment: 'dev', loads: true })] });
  assert.equal(derived.mode, 'live');
  assert.deepEqual(derived.instance, { label: 'beta', environment: 'dev', preset: 'custom' });
});

test('ARC-09-C309 — an unprobed run with no default names the first instance that LOADS', () => {
  const derived = deriveMode({ toggles: { enabled: true }, defaultInstance: null, probed: false, spell: SPELL,
    instances: [configured({ label: 'prodr', environment: 'prod', loads: false }), configured({ label: 'devy', environment: 'dev', loads: true })] });
  assert.equal(derived.instance.label, 'devy');
});

test('ARC-09-C309 — a default that does not load, or is not in the store, is no default', () => {
  const instances = [configured({ label: 'prodr', environment: 'prod', loads: false }), configured({ label: 'alpha', loads: true }), configured({ label: 'beta', loads: true })];
  assert.equal(deriveMode({ toggles: { enabled: true }, defaultInstance: 'prodr', probed: false, spell: SPELL, instances }).instance.label, 'alpha');
  assert.equal(deriveMode({ toggles: { enabled: true }, defaultInstance: 'gone', probed: false, spell: SPELL, instances }).instance.label, 'alpha');
});

test('ARC-09-C309 — a production instance that loads can be where a session starts, and the line says so by naming it', () => {
  const derived = deriveMode({ toggles: { enabled: true }, defaultInstance: null, probed: false, spell: SPELL,
    instances: [configured({ label: 'prodx', environment: 'prod', loads: true }), configured({ label: 'devy', environment: 'dev', loads: true })] });
  assert.deepEqual([derived.instance.label, derived.instance.environment], ['prodx', 'prod']);
});

test('ARC-09-C309 — a caller that knows neither the store nor the server\'s answer is unchanged: the first, as it was', () => {
  const derived = deriveMode({ toggles: { enabled: true }, probed: false, spell: SPELL,
    instances: [configured({ label: 'alpha' }), configured({ label: 'beta' })] });
  assert.equal(derived.instance.label, 'alpha');
  assert.equal(derived.variant, 'liveUnprobed');
});

/**
 * The line must not name an instance the session will not use (the architect's ruling, 2026-11-22). A store in which nothing loads (every entry a
 * production instance raised without the acknowledgement, say) has no instance a session starts on; the quick run used to name the first one and call
 * itself live. It says that no saved instance loads and where to look, with the launcher this platform spells, and it is not live: the same verdict the
 * full run gives for the same store (`noInstanceLoaded`), so the banner and the doctor do not disagree.
 */
const SAID_NONE_LOADS = `Mode: design-only — server enabled but no saved instance loads (${SPELL.cli} instance list says why)`;

test('ARC-09-C309 — a store in which nothing loads: the line names no instance, says so, and says where to look', () => {
  const derived = deriveMode({ toggles: { enabled: true }, defaultInstance: 'prodr', probed: false, spell: SPELL,
    instances: [configured({ label: 'prodr', environment: 'prod', loads: false }), configured({ label: 'prodw', environment: 'prod', loads: false })] });
  assert.equal(derived.mode, 'design-only');
  assert.equal(derived.variant, 'noSavedInstanceLoads');
  assert.equal(derived.instance, null);
  assert.equal(modeLine(derived), SAID_NONE_LOADS);
});

test('ARC-09-C309 — ...and one entry that loads is enough for the line to be live, naming it', () => {
  const derived = deriveMode({ toggles: { enabled: true }, defaultInstance: 'prodr', probed: false, spell: SPELL,
    instances: [configured({ label: 'prodr', environment: 'prod', loads: false }), configured({ label: 'devy', environment: 'dev', loads: true })] });
  assert.equal(derived.mode, 'live');
  assert.equal(derived.instance.label, 'devy');
});

test('ARC-09-C309 — ...and an entry that does not say whether it loads is not "none loads": only a store that says so is believed', () => {
  const derived = deriveMode({ toggles: { enabled: true }, probed: false, spell: SPELL,
    instances: [configured({ label: 'prodr', loads: false }), configured({ label: 'alpha' })] });
  assert.equal(derived.mode, 'live');
  assert.equal(derived.instance.label, 'alpha');
});

test('ARC-09-C309 — ...nor is an entry the build cannot read (`loads` is null: a preset it does not know): the line stays live and names it', () => {
  // a store written by a newer build: this build cannot tell whether the loader takes the entry, and says so with null (it does not guess false, which would
  // turn the line into "no saved instance loads", where ARC-08-C21 keeps it live with its flags unknown)
  const mixed = deriveMode({ toggles: { enabled: true }, probed: false, spell: SPELL,
    instances: [configured({ label: 'prodr', loads: false }), configured({ label: 'newer', loads: null })] });
  assert.equal(mixed.mode, 'live');
  assert.equal(mixed.instance.label, 'newer');
  const only = deriveMode({ toggles: { enabled: true }, probed: false, spell: SPELL, instances: [configured({ label: 'newer', loads: null })] });
  assert.equal(only.mode, 'live');
  assert.equal(only.instance.label, 'newer');
});

test('ARC-09-C309 — a probed run names the instance the server is on (`active`), then the default among those it loaded, then the first it loaded', () => {
  const two = [loaded({ label: 'alpha' }), loaded({ label: 'beta', environment: 'dev', active: true })];
  assert.equal(deriveMode({ toggles: { enabled: true }, instances: two, spell: SPELL }).instance.label, 'beta');
  // no `active` in the answer: the rule over what the server loaded
  const plain = [loaded({ label: 'alpha' }), loaded({ label: 'beta', environment: 'dev' })];
  assert.equal(deriveMode({ toggles: { enabled: true }, defaultInstance: 'beta', instances: plain, spell: SPELL }).instance.label, 'beta');
  assert.equal(deriveMode({ toggles: { enabled: true }, defaultInstance: null, instances: plain, spell: SPELL }).instance.label, 'alpha');
  // a default the server refused is no default
  const refused = [loaded({ label: 'prodr', status: 'not_loaded' }), ...plain];
  assert.equal(deriveMode({ toggles: { enabled: true }, defaultInstance: 'prodr', instances: refused, spell: SPELL }).instance.label, 'alpha');
  // the old shape, with neither: the first it loaded
  assert.equal(deriveMode({ toggles: { enabled: true }, instances: plain, spell: SPELL }).instance.label, 'alpha');
});

test('ARC-09-C309 — the banner and `mode` name one state for the store in the user\'s own folder', async (t) => {
  const root = greenTree(t, { mode: 'live' });
  const home = tempDir('snowarch-global-', t);
  const dir = join(home, 'snowarch');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, 'instances.json'), JSON.stringify({ version: 1, defaultInstance: 'acme', instances: { acme: {
    url: 'https://dev12345.service-now.com', environment: 'pdi', auth: { method: 'basic', username: 'someone', password: 'x' }, preset: 'read-only', toolPackage: 'full',
    maxRecords: 100, prodWriteAck: false } } }), { mode: 0o600 });
  const names = ['XDG_CONFIG_HOME', 'APPDATA', 'SNOW_STORE'];
  const before = names.map((k) => process.env[k]);
  t.after(() => names.forEach((k, i) => { if (before[i] === undefined) delete process.env[k]; else process.env[k] = before[i]; }));
  process.env.XDG_CONFIG_HOME = home;
  process.env.APPDATA = home;
  delete process.env.SNOW_STORE;
  assert.equal(existsSync(join(root, '.local', 'instances.json')), false);
  const { report } = await doctorAt(root);
  assert.equal(reportedInstance({ root, state: null }).instance.label, 'acme');
  assert.match(report.modeLine, /acme|<label>/, report.modeLine);
  assert.match(report.modeLine, /^Mode: live/, report.modeLine);
});

/** A store in the user's own folder, and none in the checkout. */
function userStore(t, label) {
  const home = tempDir('snowarch-global-', t);
  const path = join(home, 'snowarch', 'instances.json');
  mkdirSync(join(home, 'snowarch'), { recursive: true, mode: 0o700 });
  const write = (name) => writeFileSync(path, JSON.stringify({ version: 1, defaultInstance: name, instances: { [name]: {
    url: 'https://dev12345.service-now.com', environment: 'pdi', auth: { method: 'basic', username: 'someone', password: 'x' }, preset: 'read-only', toolPackage: 'full',
    maxRecords: 100, prodWriteAck: false } } }), { mode: 0o600 });
  write(label);
  const names = ['XDG_CONFIG_HOME', 'APPDATA', 'SNOW_STORE'];
  const before = names.map((k) => process.env[k]);
  t.after(() => names.forEach((k, i) => { if (before[i] === undefined) delete process.env[k]; else process.env[k] = before[i]; }));
  process.env.XDG_CONFIG_HOME = home;
  process.env.APPDATA = home;
  delete process.env.SNOW_STORE;
  return { path, write };
}

test('ARC-09-C309 — a folder in design-only does not name an instance of the user\'s own store: it can be another client\'s', async (t) => {
  userStore(t, 'acme');
  const root = greenTree(t, { mode: 'design' });
  await runDoctor({ root, config: readJson(root, 'engine.config.json'), quick: true, writeCache: true });
  const { modeLine: line } = readJson(root, '.local/doctor-last.json');
  assert.match(line, /^Mode: design-only/);
  assert.doesNotMatch(line, /acme/, line);
  assert.equal(deriveMode({ toggles: { enabled: false }, instances: [configured({ label: 'acme', loads: true })], probed: false, spell: SPELL }).qualifier.includes('"acme"'), true,
    'the folder\'s own store is not named any more');
});

test('ARC-09-C309 — a change of the user\'s own store makes the kept line stale', async (t) => {
  const { path } = userStore(t, 'acme');
  const root = greenTree(t, { mode: 'live' });
  await doctorAt(root);
  assert.equal(cacheStale(root).stale, false);
  utimesSync(path, new Date(), new Date(Date.now() + 5_000));
  assert.deepEqual(cacheStale(root), { stale: true, reason: 'storeMtime changed' });
});
