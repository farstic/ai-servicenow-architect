// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
// ARC-08-S06 — `--fix`: the whitelist, the plan, the refusals and the safety rails.
//
// The rails are asserted as PROPERTIES, not promised in prose: a grep proves the module cannot
// reach `.mcp.json`, `.claude/settings.json` or the home directory, and a sha proves
// `~/.claude.json` is byte-identical after a run that listed stale entries in it. Everything else
// here is the flow — propose, review, apply, re-run — against a fixture that has really drifted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync,
  realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';

import { applyPlan, buildPlan, FIXERS, fixesBlock, KINDS, logFix,
  renderPlan, TARGETS } from '../../tools/snowarch/lib/doctor/fix.mjs';
import { doctorCommand, runDoctor } from '../../tools/snowarch/lib/doctor/index.mjs';
import { engineRegistry } from '../../tools/snowarch/lib/doctor/checks/index.mjs';
import { cachePath, inputsPath } from '../../tools/snowarch/lib/doctor-cache.mjs';
import { syncCorpus } from '../../tools/snowarch/lib/docs/sync.mjs';
import { buildUpstream, git, makeWorkspace } from '../helpers/docs-fixture.mjs';
import { tempDir } from '../../tools/snowarch/tests/helpers/temp.mjs';
import { contextFor, greenTree, linkInstall, readJson, REAL_ROOT,
  writeJson } from './helpers/tree.mjs';

import { spellings } from '../../tools/snowarch/lib/text.mjs';

/**
 * The launcher these expectations hold — ARC-07-W17.
 *
 * DERIVED, never typed. The doctor's remedies read the spelling from the definitions now, so a POSIX
 * literal here passes on a mac and fails all three Windows cells the moment the renderer is fixed —
 * which is exactly what happened on the head before this one, and on #299 and #308 before that. The
 * rule: an assertion holding a launcher must derive it in the SAME commit as the product change.
 *
 * `env: {}` is not passed, deliberately: with no fixture the mirror rule applies — the case asserts
 * whatever THIS shell renders, which is POSIX on a mac and `.\snowarch.cmd` on the Windows runner.
 */
const SPELLED_CLI = spellings().cli;
const SPELLED_BOOTSTRAP = spellings().bootstrap;

const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');

/** The doctor, in process, against a fixture — the launcher pins to its own checkout. */
async function doctorAt(root, flags = {}, over = {}) {
  const chunks = [];
  const errs = [];
  const code = await doctorCommand({
    // NOT `quick`. These tests were fast because they ran the quick subset, and ARC-09-C8 moved
    // the whole server section out of it — so F4, which repairs what SV-03 finds, stopped being
    // proposed and five cases went red. Production never had this problem: `--fix` does not imply
    // `--quick` (`lib/doctor/index.mjs` reads the flag, it does not set it), so a user running
    // `./snowarch doctor --fix` always saw the full set. The fixture was the thing taking the
    // shortcut, and it is the fixture that changes.
    flags: { 'no-network': true, ...flags },
    out: { write: (t) => chunks.push(t) },
    err: { write: (t) => errs.push(t) },
    cwd: root,
    input: { isTTY: false },
    ...over,
  });
  // Every mutation asserted by its precondition. A doctor run that could not write its cache is
  // not a failed run and says so only on stderr, so a fixture that ignores stderr reports the
  // CONSEQUENCE ("expected F4 to be proposed") and hides the CAUSE. That is exactly how ARC-09-C9
  // reached CI: the three red cases named a falsy value, and the reason — the cache write being
  // refused because E-00's remedy quotes the install URL — was on a stream nobody read. The
  // command's surface for it is this line plus the `--json` field; it has no return value to
  // check, so the line is what gets checked, and the reason is what gets printed.
  const note = errs.join('').split('\n').find((l) => l.startsWith('doctor: cache not written')) ?? null;
  assert.equal(note, null, note ?? undefined);
  return { code, text: chunks.join(''), err: errs.join('') };
}

/**
 * A checkout that has drifted four ways — the story's composite fixture.
 *
 * (a) a store entry stating four of the six flags, (b) a settings.local.json with no toggle while
 * the recorded mode is live, (c) a `.local/` with the wrong mode, and (d) an edited `.mcp.json`.
 * Built by MUTATING the green tree, so what each case proves is the mutation rather than a fixture
 * somebody wrote to match the assertion.
 */
function driftedTree(t) {
  const root = linkInstall(greenTree(t, { mode: 'live' }));
  const config = readJson(root, 'engine.config.json');

  // (a) four flags of six.
  const contract = JSON.parse(readFileSync(
    join(REAL_ROOT, 'packages/snowarch/dist/contract.json'), 'utf8'));
  const flagNames = contract.flags.map((f) => f.name);
  const stated = Object.fromEntries(flagNames.slice(0, 4).map((f) => [f, 'false']));
  // 0600, as the wizard writes it: a store the server refuses to LOAD produces no instance, and
  // this fixture is about the flags inside one.
  writeStore(root, {
    version: 1,
    defaultInstance: 'pdi',
    instances: {
      pdi: {
        url: 'https://dev12345.service-now.com',
        environment: 'pdi',
        auth: { method: 'basic', username: 'someone@corp.example.com',
          password: ['hunter', '2', 'hunter', '2'].join('') },
        preset: 'custom',
        flags: stated,
        toolPackage: 'full',
        maxRecords: 100,
        prodWriteAck: false,
      },
    },
  });

  // (b) the toggle the recorded live mode needs.
  writeJson(root, '.claude/settings.local.json', {});

  // (d) an edited `.mcp.json` — the one file `--fix` must refuse.
  const mcp = readJson(root, '.mcp.json');
  mcp.mcpServers[config.mcp.serverKey].env = { ...mcp.mcpServers[config.mcp.serverKey].env,
    EDITED_BY_HAND: '${EDITED:-1}' };
  writeJson(root, '.mcp.json', mcp);

  return { root, flagNames, absent: flagNames.slice(4) };
}

/** The store, written the way the product writes it. */
function writeStore(root, store) {
  mkdirSync(join(root, '.local'), { recursive: true, mode: 0o700 });
  const p = join(root, '.local', 'instances.json');
  writeFileSync(p, `${JSON.stringify(store, null, 2)}\n`, { mode: 0o600 });
  if (process.platform !== 'win32') chmodSync(p, 0o600);
  return p;
}

test('every kind the whitelist knows has a fixer and a target, and nothing else does', () => {
  assert.deepEqual([...new Set(FIXERS.map((f) => f.kind))].sort(), [...KINDS].sort());
  for (const kind of KINDS) assert.ok(TARGETS[kind], `${kind} has no target`);
  // The ids are the story's seven, ARC-11-C141's F8, which runs before the cache is cleared, ARC-09-C272's F9, which locks the store's
  // folder on Windows and sits beside F5, the POSIX repair of the same thing, and ARC-09-C263's F10, the names index, which runs
  // after the corpus and F8 and before the cache; F2/F6 legitimately cover two kinds each.
  assert.deepEqual([...new Set(FIXERS.map((f) => f.id))], ['F1', 'F2', 'F3', 'F4', 'F5', 'F9', 'F6', 'F8', 'F10', 'F7']);
});

test('every fixable result carries a kind the whitelist knows', async (t) => {
  const { root } = driftedTree(t);
  const { report } = await runDoctor({ root, config: contextFor(root).config,
    registry: engineRegistry(), quick: true, noNetwork: true, writeCache: false });
  const fixable = report.checks.filter((c) => c.fixable && ['fail', 'warn'].includes(c.status));
  assert.ok(fixable.length > 0, 'the drifted fixture produced no fixable finding');
  for (const check of fixable) {
    const kind = check.data?.fix?.kind;
    assert.ok(kind, `${check.id} is fixable and names no kind`);
    assert.ok(KINDS.includes(kind), `${check.id} names "${kind}", which no fixer knows`);
  }
});

// AC 1.
test('the composite fixture: F4, F6 apply, .mcp.json is REFUSED with its own command', async (t) => {
  const { root, absent } = driftedTree(t);
  const before = readJson(root, '.local/instances.json');
  assert.equal(Object.keys(before.instances.pdi.flags).length, 4, 'the fixture is not drifted');

  const { text } = await doctorAt(root, { fix: true, yes: true, json: false });
  assert.match(text, /^FIX PLAN \(\d+ actions?\)/m);
  assert.match(text, /F4 {2}SV-03/);
  assert.match(text, /F6 {2}E-10/);
  assert.match(text, /REFUSED \(\d+\)/);
  assert.match(text, /E-07.*run: git checkout -- \.mcp\.json/);
  assert.match(text, /F4 {2}applied/);
  assert.match(text, /F6 {2}applied/);
  // F2 is not asserted here: a runner without the docs submodule has no corpus to re-sparse, and
  // this case is about the flags, the toggles and the refusal. F2 has its own test.

  // The repairs really happened, and the re-run says so.
  const after = readJson(root, '.local/instances.json');
  assert.equal(Object.keys(after.instances.pdi.flags).length, 6);
  for (const flag of absent) assert.equal(after.instances.pdi.flags[flag], 'false');
  const settings = readJson(root, '.claude/settings.local.json');
  assert.deepEqual(settings.enabledMcpjsonServers, [readJson(root, 'engine.config.json').mcp.serverKey]);
});

// AC 3 — the credentials, untouched.
test('F4 writes flags and leaves every credential field byte-identical', async (t) => {
  const { root } = driftedTree(t);
  const before = readJson(root, '.local/instances.json').instances.pdi.auth;
  const beforeSha = createHash('sha256').update(JSON.stringify(before)).digest('hex');

  await doctorAt(root, { fix: true, yes: true });

  const after = readJson(root, '.local/instances.json').instances.pdi.auth;
  assert.equal(createHash('sha256').update(JSON.stringify(after)).digest('hex'), beforeSha);
  if (process.platform !== 'win32') {
    assert.equal(statSync(join(root, '.local/instances.json')).mode & 0o777, 0o600);
  }
});

// AC 2 — idempotence, by mtime.
test('a second run is all noop and moves no mtime', async (t) => {
  const { root } = driftedTree(t);
  await doctorAt(root, { fix: true, yes: true });

  const watched = ['.local/instances.json', '.claude/settings.local.json'];
  const before = watched.map((rel) => statSync(join(root, rel)).mtimeMs);
  const { text } = await doctorAt(root, { fix: true, yes: true });

  assert.deepEqual(watched.map((rel) => statSync(join(root, rel)).mtimeMs), before,
    'a repeated fix rewrote a file it had already repaired');
  assert.equal(/F4 {2}applied/.test(text), false, 'F4 applied twice');
  assert.equal(/F6 {2}applied/.test(text), false, 'F6 applied twice');
});

// AC 4 — the prompt.
test('without --yes the plan is printed and nothing is applied until Enter', async (t) => {
  const { root } = driftedTree(t);
  const before = readJson(root, '.local/instances.json');

  const declined = await doctorAt(root, { fix: true }, { ask: async () => 'n' });
  assert.match(declined.text, /FIX PLAN/);
  assert.match(declined.text, /nothing applied\./);
  assert.equal(declined.code, 0, 'declining is not a failure');
  assert.deepEqual(readJson(root, '.local/instances.json'), before);

  const accepted = await doctorAt(root, { fix: true }, { ask: async () => '' });
  assert.match(accepted.text, /F4 {2}applied/);
  assert.equal(Object.keys(readJson(root, '.local/instances.json').instances.pdi.flags).length, 6);
});

// ARC-09-C321. The plan ended without a question, and a terminal that only waits looks like a program that hangs.
const QUESTION = 'Apply this plan? Enter = yes · n = no';
const times = (text) => text.split(QUESTION).length - 1;

/**
 * The doctor at a terminal whose person types `n`: what stood on the screen, and what stood there when the line was read (null: nobody read one). No `ask`
 * of the test's own, so the reader is the one that the product makes. With `toFile` the output of the command goes to a file and only its errors to the screen;
 * with `allToFile` its errors go to that file as well.
 */
async function atTerminal(root, flags, { toFile = false, allToFile = false } = {}) {
  const screen = [];
  const file = [];
  let whenRead = null;
  const input = Object.assign(new Readable({ read() { whenRead ??= screen.join(''); this.push('n\n'); this.push(null); } }), { isTTY: true });
  const shown = { isTTY: true, write: (x) => screen.push(x) };
  const kept = { write: (x) => file.push(x) };
  await doctorAt(root, flags, { input, err: allToFile ? kept : shown, out: toFile || allToFile ? kept : shown });
  return { screen: screen.join(''), file: file.join(''), whenRead };
}

for (const toFile of [false, true]) {
  test(`ARC-09-C321 — at a terminal the plan ends with the question, before the answer is read${toFile ? ', also when the output goes to a file' : ''}`, async (t) => {
    const { root } = driftedTree(t);
    const before = readJson(root, '.local/instances.json');
    const r = await atTerminal(root, { fix: true }, { toFile });
    assert.ok(r.whenRead?.trimEnd().endsWith(QUESTION), `on the screen when the answer was read:\n${r.whenRead}`);
    assert.match(r.whenRead, /FIX PLAN \([1-9]\d* actions?\)/);
    assert.equal(times(r.screen), 1, 'asked more than once');
    assert.match(r.screen, /nothing applied\./, 'n is a no');
    assert.equal(r.file, '', 'the file is for the report, and a declined plan has none');
    assert.deepEqual(readJson(root, '.local/instances.json'), before);
  });
}

const NOT_ASKED = /^nothing applied\. .*--yes/m;

test('ARC-09-C321 — nobody is asked when the question itself would stand in a file', async (t) => {
  const { root } = driftedTree(t);
  const before = readJson(root, '.local/instances.json');
  const r = await atTerminal(root, { fix: true }, { allToFile: true });
  assert.equal(r.whenRead, null, 'it waited for the answer to a question that nobody saw');
  assert.deepEqual([r.screen, times(r.file)], ['', 0]);
  assert.match(r.file, /FIX PLAN \([1-9]\d* actions?\)/);
  assert.match(r.file, NOT_ASKED, 'the file says how the plan is applied');
  const object = await atTerminal(root, { fix: true, json: true }, { allToFile: true });
  assert.equal(object.whenRead, null, 'under --json the question goes to stderr, and that is the file too');
  assert.deepEqual(readJson(root, '.local/instances.json'), before);
});

test('ARC-09-C321 — nobody is asked where nobody can answer, or where there is nothing to answer', async (t) => {
  const { root } = driftedTree(t);
  const without = await doctorAt(root, { fix: true });
  assert.equal(times(without.text), 0, 'without a terminal');
  assert.match(without.text, NOT_ASKED, 'and it says how the plan is applied');
  const yes = await atTerminal(root, { fix: true, yes: true });
  assert.deepEqual([times(yes.screen), yes.whenRead], [0, null], 'with --yes, at a terminal that would say no');
  assert.match(yes.screen, /F4 {2}applied/);
  let asked = 0;
  // One section, the one that was repaired: a runner without the documentation has F2 in every whole plan.
  const repaired = await doctorAt(root, { fix: true, section: 'server' }, { ask: async () => { asked += 1; return 'n'; } });
  assert.match(repaired.text, /FIX PLAN \(0 actions\)/);
  assert.deepEqual([times(repaired.text), asked], [0, 0], 'with nothing to repair');
});

test('ARC-09-C321 — under --json the question goes where the plan goes, and stdout stays one object', async (t) => {
  const { root } = driftedTree(t);
  const r = await doctorAt(root, { fix: true, json: true }, { ask: async () => 'n' });
  JSON.parse(r.text);
  assert.equal(times(r.err), 1);
});

test('a closed stdin is not a yes', async (t) => {
  const { root } = driftedTree(t);
  const before = readJson(root, '.local/instances.json');
  const r = await doctorAt(root, { fix: true }, { ask: async () => null });
  assert.match(r.text, /nothing applied\./);
  assert.deepEqual(readJson(root, '.local/instances.json'), before);
});

test('a non-TTY without --yes prints the plan and stops', async (t) => {
  const { root } = driftedTree(t);
  const before = readJson(root, '.local/instances.json');
  const r = await doctorAt(root, { fix: true });        // input.isTTY false, no ask injected
  assert.match(r.text, /FIX PLAN/);
  assert.match(r.text, /nothing applied\./);
  assert.equal(r.code, 0);
  assert.deepEqual(readJson(root, '.local/instances.json'), before);
});

// AC 5 — the file this command must never write.
test('~/.claude.json is byte-identical after a fix that listed its stale entries', async (t) => {
  const { root } = driftedTree(t);
  const home = tempDir('snowarch-home-', t);
  const stale = { projects: { [root]: { mcpServers: {
    'servicenow-mcp': { command: 'node', args: [], env: {} } } } } };
  writeFileSync(join(home, '.claude.json'), `${JSON.stringify(stale, null, 2)}\n`);
  const before = sha(join(home, '.claude.json'));

  const { text } = await doctorAt(root, { fix: true, yes: true }, { home });
  assert.equal(sha(join(home, '.claude.json')), before, '--fix wrote ~/.claude.json');
  assert.match(text, /E-23.*run: claude mcp remove servicenow-mcp -s local/);
});

// AC 8's first half — the rail, as a grep.
test('fix.mjs cannot reach the three files it must never write', () => {
  const source = readFileSync(join(REAL_ROOT, 'tools/snowarch/lib/doctor/fix.mjs'), 'utf8');
  const code = source.split('\n')
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .join('\n');
  for (const forbidden of ['homedir', 'USERPROFILE', '.mcp.json', 'engine.config.json']) {
    assert.equal(code.includes(forbidden), false, `fix.mjs names ${forbidden}`);
  }
  // `settings.json` without `.local` — the committed file. `settings.local.json` is F6's subject
  // and is allowed, so the check is for the committed name specifically.
  assert.equal(/settings\.json/.test(code.replace(/settings\.local\.json/g, '')), false);
});

// AC 7 — the maintainer's bump is never applied.
test('a pin that differs from the gitlink is REFUSED, and no submodule update runs', async () => {
  let ran = 0;
  const plan = buildPlan({ checks: [
    { id: 'E-13', status: 'fail', fixable: false,
      detail: 'engine.config.json pin abc ≠ committed gitlink def',
      command: 'node scripts/docs-bump.mjs --to def', data: { fix: null } },
  ] });
  assert.equal(plan.actions.length, 0, 'a maintainer bump was planned as a repair');
  assert.equal(plan.refused[0].command, 'node scripts/docs-bump.mjs --to def');
  assert.match(renderPlan(plan), /docs-bump\.mjs --to def/);

  // And the fixer itself refuses when handed that shape, without spawning anything.
  const applied = await applyPlan(
    { actions: [{ id: 'F3', check: 'E-13', kind: 'head-off-pin', title: 't', target: 'x',
      detail: 'd', fix: { pinMovedByMaintainer: true } }] },
    { root: '/nowhere' }, { run: () => { ran += 1; return { ok: true }; } });
  assert.equal(applied[0].result, 'refused');
  assert.equal(ran, 0, 'git submodule update ran for a maintainer bump');
});

// AC 6 — the Windows arm, asserted by naming the platform.
test('F5 is a reported noop on Windows and never runs chmod', async () => {
  const applied = await applyPlan(
    { actions: [{ id: 'F5', check: 'SV-02', kind: 'store-mode', title: 't', target: '.local/',
      detail: 'd', fix: { path: '.local', to: '700' } }] },
    { root: '/nowhere', platform: 'win32' });
  assert.equal(applied[0].result, 'noop');
  assert.match(applied[0].detail, /file modes: ACL-inherited/);
});

test('a fixer that throws is one failed entry, and the rest still run', async () => {
  const actions = [
    { id: 'F5', check: 'SV-02', kind: 'store-mode', title: 'a', target: '.local/', detail: 'd', fix: {} },
    { id: 'F7', check: null, kind: 'cache-stale', title: 'b', target: 'c', detail: 'd', fix: {} },
  ];
  const applied = await applyPlan({ actions }, { root: join(REAL_ROOT, 'no-such-tree'),
    platform: 'linux' });
  assert.equal(applied.length, 2);
  assert.equal(applied[1].result, 'noop', 'the second fixer did not run');
});

test('the fixes block says what was proposed, what happened and where', async (t) => {
  const { root } = driftedTree(t);
  const chunks = [];
  await doctorCommand({ flags: { fix: true, yes: true, quick: true, json: true },
    out: { write: (x) => chunks.push(x) }, cwd: root, input: { isTTY: false } });
  const text = chunks.join('');
  const report = JSON.parse(text.slice(text.indexOf('{')));
  assert.ok(Array.isArray(report.fixes) && report.fixes.length > 0);
  for (const fix of report.fixes) {
    assert.ok(/^F[1-7]$/.test(fix.id), `${fix.id} is not a whitelist id`);
    assert.ok(KINDS.includes(fix.kind));
    assert.ok(['applied', 'noop', 'refused', 'failed'].includes(fix.result), fix.result);
    assert.ok('target' in fix && 'action' in fix);
  }
  assert.deepEqual(fixesBlock([]), []);
});

test('the fix log records paths and outcomes, never values', (t) => {
  const root = greenTree(t, { mode: 'design' });
  const file = logFix(root, [{ id: 'F4', check: 'SV-03', kind: 'flags-incomplete',
    target: '.local/instances.json', result: 'applied', detail: 'FLUENT_ENABLED = "false"' }]);
  assert.ok(file && existsSync(file));
  const text = readFileSync(file, 'utf8');
  assert.match(text, /F4 SV-03 flags-incomplete \.local\/instances\.json → applied/);
  assert.equal(/password|secret|https?:\/\//i.test(text), false);
});

test('ARC-09-C397 — the log of --fix shortens the home folder in the words of a failed repair', (t) => {
  const file = logFix(greenTree(t, { mode: 'design' }), [{ id: 'F1', check: 'E-03', kind: 'deps-missing', target: 'node_modules', result: 'failed',
    detail: `npm could not write ${join(homedir(), 'AI-Arch', 'node_modules')}` }]);
  assert.ok(!readFileSync(file, 'utf8').includes(homedir()));
  assert.ok(readFileSync(file, 'utf8').includes(`could not write ${join('~', 'AI-Arch', 'node_modules')}`));
});

test('F7 clears the cache the re-run then rewrites', async (t) => {
  const root = greenTree(t, { mode: 'design' });
  await doctorAt(root, {});                              // writes a cache
  assert.ok(existsSync(cachePath(root)));
  rmSync(inputsPath(root));                              // make it stale by the one rule
  await doctorAt(root, { fix: true, yes: true });
  assert.ok(existsSync(cachePath(root)), 'the re-run did not rewrite the cache');
  assert.ok(existsSync(inputsPath(root)));
  assert.ok(mkdirSync);
});

/**
 * F2 through an INJECTED step runner.
 *
 * The real one clones a 35,000-file submodule; what this story owns is which MODE it asks for —
 * the recorded one, with `skip` rewritten to the default and SAID — so that is what is asserted. ARC-09-C244: the
 * default is the whole corpus.
 */
test('F2 syncs with the recorded docs mode, and rewrites "skip" to the whole corpus out loud', async () => {
  const asked = [];
  const run = async (ctx) => { asked.push(ctx.docs); return { status: 'ok', detail: 'synced' }; };
  const action = { id: 'F2', check: 'E-15', kind: 'sparse-mismatch', title: 't',
    target: 'vendor/ServiceNowDocs', detail: 'd', fix: {} };

  const sparse = await applyPlan({ actions: [action] },
    { root: '/nowhere', docsMode: 'sparse', config: {} }, { run });
  assert.equal(sparse[0].result, 'applied');
  assert.deepEqual(asked, ['sparse']);

  const full = await applyPlan({ actions: [action] },
    { root: '/nowhere', docsMode: 'full', config: {} }, { run });
  assert.equal(full[0].result, 'applied');
  assert.deepEqual(asked, ['sparse', 'full']);

  const skipped = await applyPlan({ actions: [action] },
    { root: '/nowhere', docsMode: 'skip', config: {} }, { run });
  assert.deepEqual(asked, ['sparse', 'full', 'full'], 'a "skip" mode was passed through');
  assert.match(skipped[0].detail, /recorded mode was "skip" — synced as "full"/);
});

// ARC-09-C263 (M8) — F10, the grounding names index, through the same policy module docs sync and B02 use.
test('ARC-09-C263 — F10 builds the names index for the recorded pin, forced, and reports the builder\'s own reason when it cannot', async () => {
  const PIN40 = 'c'.repeat(40);
  const asked = [];
  const built = (o) => { asked.push(o); return { built: true, error: null, line: '[docs] names index … 1.0 s · 5 names · 2 pages · coverage full' }; };
  const action = { id: 'F10', check: 'E-33', kind: 'names-index', title: 't', target: '.local/corpus-names/', detail: 'd', fix: {} };
  const ctx = { root: '/nowhere', config: { docs: { pin: PIN40 } } };
  const done = await applyPlan({ actions: [action] }, ctx, { run: built });
  assert.equal(done[0].result, 'applied');
  assert.equal(done[0].detail, 'names index … 1.0 s · 5 names · 2 pages · coverage full');
  assert.equal(asked[0].force, true, 'the doctor asked: rebuild even if one is held');
  assert.equal(asked[0].pin, PIN40);
  assert.match(asked[0].corpus.replace(/\\/g, '/'), /\/nowhere\/vendor\/ServiceNowDocs$/);
  const failed = await applyPlan({ actions: [action] }, ctx, { run: () => ({ built: false, error: 'disk full' }) });
  assert.equal(failed[0].result, 'failed');
  assert.equal(failed[0].detail, 'disk full');
});

test('ARC-09-C263 — an E-33 warning plans F10, with the index folder as its target', () => {
  const report = { checks: [{ id: 'E-33', status: 'warn', fixable: true, detail: 'not built', data: { fix: { kind: 'names-index' } } }] };
  const plan = buildPlan(report);
  assert.equal(plan.actions.length, 1);
  assert.equal(plan.actions[0].id, 'F10');
  assert.equal(plan.actions[0].target, '.local/corpus-names/');
});

test('F1 is design-only\'s noop and live\'s repair', async () => {
  let ran = 0;
  const run = async () => { ran += 1; return { status: 'ok', detail: 'installed' }; };
  const action = { id: 'F1', check: 'SV-01', kind: 'deps-missing', title: 't', target: 'node_modules/',
    detail: 'd', fix: {} };

  const design = await applyPlan({ actions: [action] }, { root: '/nowhere', mode: 'design' }, { run });
  assert.equal(design[0].result, 'noop');
  assert.equal(ran, 0, 'a design-only install had its dependencies installed');

  const live = await applyPlan({ actions: [action] }, { root: '/nowhere', mode: 'live' }, { run });
  assert.equal(live[0].result, 'applied');
  assert.equal(ran, 1);
});

test('F5 restores a too-open store, and is a noop the second time', async (t) => {
  if (process.platform === 'win32') return;
  const root = greenTree(t, { mode: 'design' });
  const p = join(root, '.local', 'instances.json');
  writeFileSync(p, '{}\n');
  chmodSync(p, 0o644);
  const action = { id: 'F5', check: 'SV-02', kind: 'store-mode', title: 't', target: '.local/',
    detail: 'd', fix: { path: '.local/instances.json', to: '600' } };

  const first = await applyPlan({ actions: [action] }, { root, platform: 'linux' });
  assert.equal(first[0].result, 'applied');
  assert.equal(statSync(p).mode & 0o777, 0o600);

  const second = await applyPlan({ actions: [action] }, { root, platform: 'linux' });
  assert.equal(second[0].result, 'noop');
});

test('ARC-09-C403 — F5 takes the path as SV-02 gives it, whole, and changes nothing outside the state folder and the store of the user', async (t) => {
  if (process.platform === 'win32') return;
  const root = greenTree(t, { mode: 'design' });
  const p = join(root, '.local', 'instances.json');
  writeFileSync(p, '{}\n');
  chmodSync(p, 0o644);
  const f5 = (path, to = '600') => applyPlan({ actions: [{ id: 'F5', check: 'SV-02', kind: 'store-mode', title: 't', target: '.local/', detail: 'd', fix: { path, to } }] }, { root, platform: 'linux' });
  assert.equal((await f5(p))[0].result, 'applied');
  assert.equal(statSync(p).mode & 0o777, 0o600, 'the password file that everybody can read stayed as it was');

  const elsewhere = join(tempDir('snowarch-f5-', t), 'a file of somebody');
  writeFileSync(elsewhere, 'x');
  chmodSync(elsewhere, 0o644);
  assert.equal((await f5(elsewhere))[0].result, 'refused');
  assert.equal((await f5(join(root, '.local', '..', 'package.json')))[0].result, 'refused');
  assert.equal(statSync(elsewhere).mode & 0o777, 0o644);
});

/** SV-02 and F5 through the whole command: the report writes the home folder as `~`, and the repair is handed that path. */
for (const where of ['the checkout', 'the user']) {
  test(`ARC-09-C403 — doctor --fix closes an open password file of ${where} when it lies in the home folder`, async (t) => {
    if (process.platform === 'win32') return;
    const root = realpathSync(driftedTree(t).root);          // as the launcher finds it: a path that is no link
    const home = realpathSync(where === 'the user' ? tempDir('snowarch-f5-home-', t) : dirname(root));
    let store = join(root, '.local', 'instances.json');
    if (where === 'the user') {
      const dir = join(home, '.config', 'snowarch');
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      renameSync(store, join(dir, 'instances.json'));
      store = join(dir, 'instances.json');
    }
    const before = { HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };
    t.after(() => { for (const [k, v] of Object.entries(before)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
    process.env.HOME = home;
    delete process.env.XDG_CONFIG_HOME;
    chmodSync(store, 0o644);
    const { text } = await doctorAt(root, { fix: true, yes: true }, { home });
    assert.match(text, /F5\s+applied/, text);
    assert.equal(statSync(store).mode & 0o777, 0o600, text);
    const second = JSON.parse((await doctorAt(root, { json: true }, { home })).text);
    assert.notEqual(second.checks.find((c) => c.id === 'SV-02').status, 'fail');
  });
}

/**
 * The cache and a CONFIGURED store — the case that had never met each other.
 *
 * `server.instances[].username` is masked and still an address SHAPE, which the write-time guard
 * refuses on sight. Without stripping it, every live install would have had no cache at all and
 * the banner no verdict to show; with it, the guard keeps its no-exceptions rule.
 */
test('a configured store still gets a cache, and the cache holds no account name', async (t) => {
  const { root } = driftedTree(t);
  await doctorAt(root, { fix: true, yes: true });
  assert.ok(existsSync(cachePath(root)), 'a configured install wrote no cache');

  const text = readFileSync(cachePath(root), 'utf8');
  assert.equal(/@corp\.example\.com/.test(text), false, 'a masked account name reached the cache');
  const cache = JSON.parse(text);
  assert.ok(cache.server.instances.length > 0, 'the cache lost the instances themselves');
  for (const instance of cache.server.instances) {
    assert.equal('username' in instance, false);
    assert.ok(instance.label && instance.preset);
  }
});

/**
 * F2 against the REAL `B02.run` — the case the injected runner could not fail.
 *
 * The first version of this suite drove F2 through an injected `run`, so it proved the mode
 * arithmetic and nothing about the step's actual contract: B02 reads `ctx.config` and MUTATES
 * `ctx.state.docs`, and F2 passed neither. Every real run died with `Cannot set properties of
 * undefined (setting 'docs')` — a defect a review on a fresh clone found and this file could not.
 *
 * The git seam is the ARC-03 fixture's local upstream, so nothing here reaches a network.
 */
test('F2 runs the real B02, syncs the corpus, and records the mode it synced', async (t) => {
  const scratch = tempDir('snowarch-f2-', t);
  const upstream = buildUpstream(scratch);
  const w = makeWorkspace({ scratch, pin: upstream.pin, upstreamUrl: pathToFileURL(upstream.bare).href });
  writeFileSync(join(w.root, 'engine.config.json'), `${JSON.stringify({
    docs: { family: 'australia', pin: upstream.pin, areasFile: 'vendor/docs-areas.txt',
      upstream: pathToFileURL(upstream.bare).href },
    mcp: { serverKey: 'servicenow', packageDir: 'packages/snowarch' },
    floors: { node: '20.0.0', claudeCode: '2.1.214', git: '2.34.1' },
  }, null, 2)}\n`);
  const config = JSON.parse(readFileSync(join(w.root, 'engine.config.json'), 'utf8'));

  // The recorded mode is `skip` — the case the story says must be rewritten AND said.
  mkdirSync(join(w.root, '.local'), { recursive: true, mode: 0o700 });
  writeFileSync(join(w.root, '.local', 'bootstrap-state.json'), `${JSON.stringify({
    version: 1, product: 'snowarch', engineVersion: '0.0.0-test', mode: 'design',
    docs: { mode: 'skip', pin: null }, node: { present: true, version: '22.0.0' },
    writer: 'node', platform: process.platform, registration: 'project',
    registrationReason: 'default', hooksDisabledByBootstrap: false,
    startedAt: '2026-09-10T00:00:00.000Z', updatedAt: '2026-09-10T00:00:00.000Z', steps: {},
  }, null, 2)}\n`, { mode: 0o600 });

  assert.equal(existsSync(join(w.root, 'vendor/ServiceNowDocs/markdown')), false,
    'precondition: the fixture has no corpus');

  const action = { id: 'F2', check: 'E-12', kind: 'corpus-missing', title: 't',
    target: 'vendor/ServiceNowDocs', detail: 'd', fix: {} };
  const [applied] = await applyPlan({ actions: [action] },
    { root: w.root, config, docsMode: 'skip', mode: 'design', platform: process.platform });

  assert.equal(applied.result, 'applied', applied.detail);
  assert.match(applied.detail, /recorded mode was "skip" — synced as "full"/);
  assert.ok(existsSync(join(w.root, 'vendor/ServiceNowDocs/markdown')), 'no corpus after F2');

  // The rewrite is in the STORE, not only on the screen: the next run must not offer it again.
  const state = JSON.parse(readFileSync(join(w.root, '.local', 'bootstrap-state.json'), 'utf8'));
  assert.equal(state.docs.mode, 'full', 'the recorded docs mode was not updated');
  assert.equal(state.docs.optIn, undefined, 'the whole corpus carries no opt-in marker');
  assert.equal(state.docs.pin, upstream.pin);
});

test('F2 reports a sync that could not complete, and never crashes', async (t) => {
  const scratch = tempDir('snowarch-f2-', t);
  const upstream = buildUpstream(scratch);
  const w = makeWorkspace({ scratch, pin: upstream.pin, upstreamUrl: pathToFileURL(upstream.bare).href });
  // An upstream that is not there: the fetch fails, and the fixer's job is to say so.
  writeFileSync(join(w.root, 'engine.config.json'), `${JSON.stringify({
    docs: { family: 'australia', pin: upstream.pin, areasFile: 'vendor/docs-areas.txt',
      upstream: pathToFileURL(join(scratch, 'no-such-upstream.git')).href },
    mcp: { serverKey: 'servicenow', packageDir: 'packages/snowarch' },
    floors: { node: '20.0.0', claudeCode: '2.1.214', git: '2.34.1' },
  }, null, 2)}\n`);
  const config = JSON.parse(readFileSync(join(w.root, 'engine.config.json'), 'utf8'));

  const action = { id: 'F2', check: 'E-12', kind: 'corpus-missing', title: 't',
    target: 'vendor/ServiceNowDocs', detail: 'd', fix: {} };
  const [applied] = await applyPlan({ actions: [action] },
    { root: w.root, config, docsMode: 'sparse', mode: 'design', platform: process.platform });

  assert.equal(applied.result, 'failed');
  assert.ok(applied.detail && applied.detail.length > 0, 'a failure with no reason');
  assert.equal(/Cannot set properties|undefined/.test(applied.detail), false,
    `the step crashed rather than failing: ${applied.detail}`);
});

/**
 * F3 against the REAL sync — ARC-09-C75, the case an injected runner could not fail.
 *
 * The one F3 case injected `run`, so it proved the refusal and nothing about the repair — and the
 * repair called `sync.syncDocs`, which `sync.mjs` never exported: every real `--fix` on a
 * head-off-pin failed with `(run ?? sync.syncDocs) is not a function`. The corpus is the ARC-03
 * fixture's, synced from a local upstream into its own workspace, so the real repair runs against
 * nothing a developer owns — which, after ARC-09-C74, is a thing this file has to say.
 */
test('F3 runs the real sync and puts a corpus whose HEAD moved back on the pin', async (t) => {
  const scratch = tempDir('snowarch-f3-', t);
  const upstream = buildUpstream(scratch);
  const w = makeWorkspace({ scratch, pin: upstream.pin, upstreamUrl: pathToFileURL(upstream.bare).href });
  syncCorpus({ ...w, log: () => {} });
  const corpus = join(w.root, 'vendor', 'ServiceNowDocs');
  const head = () => git(['rev-parse', 'HEAD'], corpus).trim();
  assert.equal(head(), upstream.pin, 'precondition: the synced corpus is at the pin');

  // The working tree moves off the pin: a local commit, the plainest way a HEAD leaves it.
  git(['-c', 'user.email=f@example.invalid', '-c', 'user.name=f',
    'commit', '--allow-empty', '-qm', 'off the pin'], corpus);
  assert.notEqual(head(), upstream.pin, 'precondition: HEAD is off the pin');

  const action = { id: 'F3', check: 'E-13', kind: 'head-off-pin', title: 't',
    target: 'vendor/ServiceNowDocs', detail: 'd', fix: {} };
  const [applied] = await applyPlan({ actions: [action] },
    { root: w.root, config: w.config, docsMode: 'sparse', mode: 'design', platform: process.platform });

  assert.equal(applied.result, 'applied', applied.detail);
  assert.equal(head(), upstream.pin, 'F3 said applied and HEAD is still off the pin');
});

// The contract `--json` has with a script.
test('--fix --json puts one object on stdout and the plan on stderr', async (t) => {
  const { root } = driftedTree(t);
  const stdout = [];
  const stderr = [];
  const code = await doctorCommand({
    // Not `quick`, for the reason `doctorAt` above gives: the server section left that subset
    // in ARC-09-C8, and F4 repairs what SV-03 finds.
    flags: { fix: true, yes: true, json: true },
    out: { write: (x) => stdout.push(x) },
    err: { write: (x) => stderr.push(x) },
    cwd: root,
    input: { isTTY: false },
  });
  assert.ok([0, 1].includes(code));

  // The assertion that would have caught it: parse the WHOLE of stdout, not a slice from `{`.
  const report = JSON.parse(stdout.join(''));
  assert.ok(Array.isArray(report.fixes) && report.fixes.length > 0);
  assert.equal(/FIX PLAN|REFUSED/.test(stdout.join('')), false, 'the plan reached stdout');

  const narration = stderr.join('');
  assert.match(narration, /FIX PLAN \(\d+ actions?\)/);
  assert.match(narration, /F4 {2}applied/);
});

// The line the reviewer asked to be held by a test rather than by observation.
test('a cache written for a configured store carries no address-shaped string', async (t) => {
  const { root } = driftedTree(t);
  await doctorAt(root, {});                       // a --quick run, cache written
  assert.ok(existsSync(cachePath(root)));
  const text = readFileSync(cachePath(root), 'utf8');
  // The instance IS in there — this is not a test that passes because nothing was cached.
  const cache = JSON.parse(text);
  assert.ok(cache.server.instances.some((i) => i.label === 'pdi'), 'the cache lost the instance');
  assert.equal(/[A-Za-z0-9*][A-Za-z0-9.*-]*@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(text), false,
    'an address-shaped string survived in the cache');
  assert.equal(/https?:\/\/[a-z0-9-]+\.service-now\.com/i.test(text), false);
});

// ARC-09-S06, AC 4 — the whitelist stays away from the credential file.
test('an outdated store schema is REFUSED with its command, never repaired', () => {
  // A SV-09 result as the server module produces one: failed, carrying a command, and explicitly
  // not fixable. What must come out is a REFUSED line — not an action, and not silence.
  const report = { checks: [
    { id: 'SV-09', status: 'fail', fixable: false, command: `${SPELLED_CLI} store migrate`,
      detail: 'store schema v1 < server v2' },
  ] };
  const plan = buildPlan(report);

  assert.deepEqual(plan.actions, [], 'nothing about a store schema may be applied');
  assert.deepEqual(plan.refused, [{ check: 'SV-09', detail: 'store schema v1 < server v2',
    command: `${SPELLED_CLI} store migrate` }]);

  const text = renderPlan(plan);
  assert.match(text, /REFUSED \(1\)/);
  // ARC-07-W17, rule 2 — DERIVED AND ESCAPED, from the same source the fixture above used. The plan
  // echoes the command it was given, so a POSIX regex here contradicted this case's own fixture: green
  // on a mac, red under pwsh, and about nothing.
  assert.match(text,
    new RegExp(`SV-09.*run: ${SPELLED_CLI.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} store migrate`));
  // And the whitelist has no fixer that could ever touch it: the kinds are a closed set, and
  // "store-schema" is deliberately not one of them.
  assert.equal(KINDS.includes('store-schema'), false);
});

/**
 * What a fixture must never change: the live corpus's top level, and its sparse cone to the byte.
 *
 * `null` where there is nothing to compare. A checkout with no submodule — every CI `test` cell —
 * has an empty mount point and no cone, and a fixer that cloned into it would change `entries`.
 */
const LIVE_CORPUS = join(REAL_ROOT, 'vendor', 'ServiceNowDocs');
function liveCorpus() {
  if (!existsSync(LIVE_CORPUS)) return { entries: null, cone: null };
  const entries = readdirSync(LIVE_CORPUS).length;
  // Its own `.git` (a gitfile, once absorbed), or this is the empty mount point — and git asked
  // there would answer for the superproject.
  if (!existsSync(join(LIVE_CORPUS, '.git'))) return { entries, cone: null };
  const gitDir = execFileSync('git', ['-C', LIVE_CORPUS, 'rev-parse', '--absolute-git-dir'],
    { encoding: 'utf8' }).trim();
  const cone = join(gitDir, 'info', 'sparse-checkout');
  return { entries, cone: existsSync(cone) ? sha(cone) : null };
}

// ARC-09-C2 and ARC-09-C74 — the fixtures leave the LIVE corpus alone.
//
// This suite reached `REAL_ROOT/vendor/ServiceNowDocs` twice. C2: `linkInstall` linked the empty
// submodule mount point a checkout without content carries, and F2 — whose whole job is to repair
// a missing corpus — cloned 305 MB into it from the real upstream; on a CI cell that built the
// corpus while the rest of the suite ran. The guard C2 got refused only that shape and kept
// linking a corpus that was really there, and its control counted top-level entries around
// BUILDING a fixture — so C74 went unseen: whenever the areas file was ahead of the cone, right
// after an area is added, a `--fix` case here ran `sparse-checkout set` through the link and
// rewrote the developer's own cone. A fixture now gets no corpus at all, and this case holds that
// by its EFFECT rather than its shape: it runs `--fix` with a reason to sync, then compares.
test('a --fix run leaves the live corpus byte-identical, cone included, and no fixture holds a path into it', async (t) => {
  const before = liveCorpus();
  const { root } = driftedTree(t);

  // The probe has to be able to fire. A fixture whose areas match the live cone gives a fixer
  // nothing to do even with a path into the live corpus — which is how C74 stayed invisible on a
  // complete checkout. An area the cone lacks, written into the FIXTURE's areas file only, gives F2
  // a reason to sync: through a link it rewrites the live cone; without one there is nothing of the
  // developer's to reach.
  appendFileSync(join(root, 'vendor', 'docs-areas.txt'), 'markdown/zz-fixture-only-area\n');
  await doctorAt(root, { fix: true, yes: true });

  assert.deepEqual(liveCorpus(), before,
    `a --fix fixture changed the live corpus — restore it with: ${SPELLED_CLI} docs sync`);

  const held = join(root, 'vendor', 'ServiceNowDocs');
  assert.equal(existsSync(held) && existsSync(LIVE_CORPUS)
    && realpathSync(held) === realpathSync(LIVE_CORPUS), false,
  'a fixture holds a path into the live corpus — a fixer would write through it');

  // And whatever the fixture's config says, it cannot reach the real upstream: a sync that should
  // not be running fails in milliseconds instead of cloning the internet into a temp directory.
  const upstream = readJson(root, 'engine.config.json').docs.upstream;
  assert.equal(/^https?:|github\.com/.test(upstream), false,
    `a fixture may not carry a network upstream: ${upstream}`);
});
