// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DESIGN_CACHE_STEPS, doctorCounts, run as runB09, warningsFrom } from '../lib/steps/B09.mjs';
import { EXPECTED_DIALOGS, spellings, summaryBlock, ADD_INSTANCE } from '../lib/text.mjs';
import { cachePath } from '../lib/doctor-cache.mjs';
import { bootstrapCommand } from '../lib/bootstrap.mjs';
import { commandArgs, makeCheckout, recorder } from './helpers/workspace.mjs';

const sink = () => { const s = []; return { write: (x) => s.push(x), text: () => s.join('') }; };
const config = (root) => JSON.parse(readFileSync(join(root, 'engine.config.json'), 'utf8'));

const stateWith = (steps) => ({ steps, registration: 'project' });
const ctxFor = (root, over = {}) => ({
  root, config: config(root), mode: 'design-only', node: { present: true }, env: {}, plat: 'linux',
  state: stateWith({ B01: { status: 'ok' }, B05: { status: 'ok' }, B07: { status: 'ok' } }),
  line: () => {}, hasDoctor: false, ...over,
});

test('B09 returns the block rather than printing it — the step line comes first', async () => {
  // The runner prints a step's line AFTER `run()` returns, so a block written from inside would be
  // followed by `[B09/09] summary … ok` and the closing six lines would not be the last six.
  const root = makeCheckout();
  const lines = [];
  const r = await runB09(ctxFor(root, { line: (l) => lines.push(l) }));
  assert.deepEqual(lines, [], 'B09 printed the block itself');
  assert.equal(typeof r.next, 'string');
  // ARC-09-C157 — six: the Next line names the folder, and the dialog sentence has its own line.
  assert.equal(r.next.split('\n').length, 6);
});

test('the counts come from this run when no doctor exists, and from the doctor when one does', () => {
  const state = stateWith({
    B00: { status: 'ok' }, B01: { status: 'ok' }, B02: { status: 'warn' },
    B04: { status: 'skipped' }, B05: { status: 'fail' }, B09: { status: 'ok' },
  });
  const own = doctorCounts(state, { root: '/repo', hasDoctor: false });
  assert.deepEqual(own, { ok: 3, warn: 1, fail: 1, source: 'bootstrap' });

  // An interrupt records `failed`; the summary counts it as a failure rather than ignoring it.
  assert.equal(doctorCounts(stateWith({ B04: { status: 'failed', reason: 'interrupted' } }),
    { root: '/repo', hasDoctor: false }).fail, 1);

  const fromDoctor = doctorCounts(state, { root: '/repo', hasDoctor: true,
    run: () => ({ stdout: JSON.stringify({ summary: { ok: 41, warn: 0, fail: 0 } }) }) });
  // ARC-08-C37 added `checks`, and `null` here is the measurement: this stub's JSON has a `summary`
  // and no `checks` at all, so there is nothing to name and the key says so rather than being
  // absent. `deepEqual` is kept — it is what caught the new key, and a loosened assertion would
  // stop noticing the next one.
  assert.deepEqual(fromDoctor,
    { ok: 41, warn: 0, fail: 0, source: 'doctor', failures: [], checks: null });

  // Sitting A — the FAILING CHECKS travel with the count. The summary printed `1 fail` and named
  // nothing, and by the time anyone ran the full doctor the failure had gone: the only run that
  // saw it is the only run that could have said what it was. They were already in this JSON.
  const withFailure = doctorCounts(state, { root: '/repo', hasDoctor: true,
    run: () => ({ stdout: JSON.stringify({
      summary: { ok: 8, warn: 0, fail: 1 },
      checks: [
        { id: 'E-10', status: 'fail', title: 'settings.local toggles match the recorded mode',
          detail: 'mode is live but servicenow is disabled', remedy: './snowarch doctor --fix' },
        { id: 'SV-02', status: 'ok', title: 'store' },
      ],
    }) }) });
  assert.deepEqual(withFailure.failures,
    ['E-10 FAIL settings.local toggles match the recorded mode: mode is live but servicenow is '
      + 'disabled — ./snowarch doctor --fix'],
    'a count with nothing named is a number nobody can act on');
  assert.equal(withFailure.failures.length, withFailure.fail,
    'both directions: every counted failure is named, and nothing else is');

  // A doctor that answers nothing usable falls back rather than printing zeros.
  const unparsable = doctorCounts(state, { root: '/repo', hasDoctor: true,
    run: () => ({ stdout: 'not json' }) });
  assert.equal(unparsable.source, 'bootstrap');
});

/**
 * ARC-08-C37 — the WARNING the owner met at the end of a bootstrap, named.
 *
 * `failures` above is Sitting A's fix and covers FAILs. A doctor WARNING had no route to this block
 * at all: `warnings` in `summaryBlock` is `warningsFrom(state)`, which is the bootstrap STEPS' own
 * warnings — a different source, deliberately not conflated with the doctor's checks. So `1 warn`
 * was counted here and named nowhere, and the owner had to run a second command to learn it was
 * E-23. The id rides on the counts object; the remedy still lives in `./snowarch doctor`.
 */
test('ARC-08-C37 — a doctor warning is named in the block, not just counted', () => {
  const state = stateWith({ B01: { status: 'ok' }, B05: { status: 'ok' } });
  const counts = doctorCounts(state, { root: '/repo', hasDoctor: true,
    run: () => ({ stdout: JSON.stringify({
      summary: { ok: 14, warn: 1, fail: 0, skip: 26, notInQuick: 26 },
      checks: [
        { id: 'E-23', status: 'warn', title: 'stale MCP registrations in ~/.claude.json',
          // A PLACEHOLDER name, not the one this machine's store happens to hold: the real remedy
          // names a retired product, and P-06's ratchet caught it here — correctly.
          detail: '4 stale registration(s)', remedy: 'claude mcp remove <name> -s local' },
        { id: 'SV-02', status: 'ok', title: 'store' },
      ],
    }) }) });
  assert.deepEqual(counts.checks?.map((c) => c.id), ['E-23', 'SV-02'],
    'the checks did not travel with the counts');
  assert.deepEqual(counts.failures, [], 'a warning is not a failure and must not be listed as one');

  const block = summaryBlock({ mode: 'design', counts, nodeUsable: true,
    dialogs: EXPECTED_DIALOGS, serverKey: 'servicenow', platform: 'linux', env: {},
    warnings: warningsFrom(state), failures: counts.failures ?? [] });
  const lines = block.split('\n');
  // ARC-07-W15 — the bootstrap's line, and C37's property is untouched: the warning is still NAMED.
  // `26 skipped` became `26 more run with ./snowarch doctor`, which is the same number answering the
  // question a reader actually has at the end of an install — what have I not been told?
  assert.equal(lines[0],
    'Health check (quick): 14 ok · 1 warn (E-23) · 0 fail · 26 more run with ./snowarch doctor');
  // NAMED, NOT LISTED: the warning's own remedy line stays out of the block, exactly as the panel
  // keeps it out. E-23's remedy is several `claude mcp remove …` continuations and this block is
  // already the longest thing a first install prints.
  assert.equal(lines.some((l) => l.startsWith('E-23')), false, 'the warning was listed in full');
  assert.equal(block.includes('claude mcp remove'), false, 'the remedy leaked into the block');
});

test('the doctor is spawned through childEnv, like every other child', () => {
  let observed = null;
  doctorCounts(stateWith({}), { root: '/repo', hasDoctor: true,
    run: (exec, args, options) => { observed = options; return { stdout: '{}' }; } });
  assert.equal(observed.env.CLAUDE_PROJECT_DIR, '/repo',
    'a session variable is set for our children, never inherited');
  assert.equal(observed.cwd, '/repo');
});

test('only the two warnings worth repeating are repeated', () => {
  const state = stateWith({
    B01: { status: 'warn', data: { cloudSync: 'this checkout is inside a cloud-synced folder (Dropbox) — …' } },
    B02: { status: 'warn', detail: '2 dead citation(s) — see ./snowarch docs verify' },
    B00: { status: 'warn', detail: '1 warning(s)' },
    B06: { status: 'skipped', detail: 'design-only' },
  });
  assert.deepEqual(warningsFrom(state), [
    'this checkout is inside a cloud-synced folder (Dropbox) — …',
    '2 dead citation(s) — see ./snowarch docs verify',
  ]);
  // B00's own warning is not repeated: the operator read it seven lines ago, and a recap that
  // repeats everything is a recap nobody reads.
  assert.equal(warningsFrom(stateWith({ B00: { status: 'warn', detail: 'x' } })).length, 0);
});

test('AC 1 — the design-only block, and the Node-absent first line', async () => {
  const root = makeCheckout();
  const r = await runB09(ctxFor(root));
  // Built from `text.mjs`, never spelled twice: a snapshot typed out here would be a second
  // definition of the thing this story exists to have one of.
  // ARC-09-C157 — with the root the run was in, which the Next line now names.
  assert.equal(r.next, summaryBlock({ mode: 'design-only', counts: { ok: 3, warn: 0, fail: 0 },
    serverKey: config(root).mcp.serverKey, root, platform: 'linux', env: {} }));

  const noNode = await runB09(ctxFor(root, { node: { present: false } }));
  assert.equal(noNode.next.split('\n')[0],
    'DOCTOR: unavailable until Node 20+ is installed (design-only is complete)');
  assert.equal(noNode.next.split('\n')[1], 'Mode: design-only');
});

/** The store that B06 left: a live run that has one names its instance. */
const savePdi = (root) => {
  mkdirSync(join(root, '.local'), { recursive: true });
  writeFileSync(join(root, '.local', 'instances.json'), JSON.stringify({ version: 1, defaultInstance: 'pdi', instances: { pdi: { environment: 'pdi', preset: 'full' } } }));
};

test('AC 2 — the live block names the instance and one dialog per expected dialog', async () => {
  const root = makeCheckout();
  const state = stateWith({
    B01: { status: 'ok' },
    B08: { status: 'ok', data: { instance: { label: 'pdi', environment: 'pdi', preset: 'full' } } },
  });
  savePdi(root);
  // ARC-09-C235 — with a licence in force, as a live run that reaches B08 has one: without, the block says how to finish.
  const r = await runB09(ctxFor(root, { mode: 'live', state, licence: { state: 'ok' } }));
  const lines = r.next.split('\n');
  assert.equal(lines[1], 'Mode: live — instance=pdi (pdi) preset=full');
  assert.equal(lines.filter((l) => /answer Yes\./.test(l)).length, EXPECTED_DIALOGS);
  assert.match(r.next, new RegExp(`/mcp should show: ${config(root).mcp.serverKey} ✔ connected`));
  // Nothing that identifies a host or an account reaches the block.
  assert.ok(!r.next.includes('service-now') && !r.next.includes('admin'));

  // ARC-07-W12 — END TO END, because the unit case proves the renderer and this proves the ROUTE.
  // `changeLaterBlock` takes a label and defaults to `<label>` when it has none, so a B09 that
  // passed `instance: null` in live mode would render a block full of placeholders and every unit
  // case would still be green. What is asserted here is that the label the handshake recorded is
  // the label a real run prints.
  assert.match(r.next, /^Change later, /m);
  assert.match(r.next, /instance set-preset pdi <preset>/);
  assert.doesNotMatch(r.next, /<label>/, 'the label did not reach the block through B09');
  // ...and the design-only run above has no such block: four of its five rows name an instance.
  const design = await runB09(ctxFor(root, { state: stateWith({ B01: { status: 'ok' } }) }));
  assert.doesNotMatch(design.next, /Change later/);
});

test('ARC-09-C309 — the live block names the instance of the store, where the default was changed after the install', async () => {
  const root = makeCheckout();
  const state = stateWith({
    B06: { status: 'ok', data: { instance: { label: 'alpha', environment: 'pdi', preset: 'full' } } },
  });
  mkdirSync(join(root, '.local'), { recursive: true });
  writeFileSync(join(root, '.local', 'instances.json'), JSON.stringify({ version: 1, defaultInstance: 'beta',
    instances: { beta: { environment: 'prod', preset: 'read-only' } } }));
  const r = await runB09(ctxFor(root, { mode: 'live', state, licence: { state: 'ok' } }));
  assert.equal(r.next.split('\n')[1], 'Mode: live — instance=beta (prod) preset=read-only');
  // The commands under it too: `alpha` is not in the store any more.
  assert.match(r.next, /instance set-preset beta <preset>/);
  assert.doesNotMatch(r.next, /alpha/);
});

test('a design-only run leaves the banner a cache; a live run\'s is not overwritten', async () => {
  const root = makeCheckout();
  await runB09(ctxFor(root, { state: stateWith({
    B01: { status: 'ok', detail: '.local/ created (0700)' },
    B02: { status: 'warn', detail: '2 dead citation(s)' },
    B05: { status: 'ok', detail: 'sha abc' },
    B07: { status: 'ok', detail: 'settings updated' },
  }) }));

  const cache = JSON.parse(readFileSync(cachePath(root), 'utf8'));
  assert.equal(cache.version, 1);
  assert.equal(cache.writer, 'bootstrap');
  assert.equal(cache.mode, 'design-only');
  assert.deepEqual(cache.checks.map((c) => c.id), [...DESIGN_CACHE_STEPS]);
  assert.deepEqual(cache.summary, { ok: 3, warn: 1, fail: 0 });

  // B08 wrote a richer one in live mode; B09 must not replace a handshake's findings with a
  // summary's.
  const before = readFileSync(cachePath(root), 'utf8');
  await runB09(ctxFor(root, { mode: 'live' }));
  assert.equal(readFileSync(cachePath(root), 'utf8'), before);
});

test('AC 3 — --json.next is the same string the human run printed', async () => {
  const root = makeCheckout();
  // A warm-up run first, so both runs below are steady-state. Without it the DOCTOR counts differ
  // legitimately — a first run does work a second one finds cached — and the test would be
  // comparing two different runs rather than two renderings of one.
  await bootstrapCommand({ ...commandArgs(root, { mode: 'design', yes: true }), log: recorder(),
    out: sink(), err: sink() });

  const human = recorder();
  await bootstrapCommand({ ...commandArgs(root, { mode: 'design', yes: true }), log: human,
    out: sink(), err: sink() });
  const printed = human.lines.slice(-6).join('\n');

  const jsonLog = recorder();
  await bootstrapCommand({ ...commandArgs(root, { mode: 'design', yes: true, json: true }),
    log: jsonLog, out: sink(), err: sink() });
  const payload = JSON.parse(jsonLog.lines.at(-1));

  assert.equal(payload.next, printed, '--json.next and the printed block have drifted');
  assert.equal(printed.split('\n').length, 6);
  assert.match(printed, /^DOCTOR: /);
});

test('AC 1 — the last six lines of a real run are the block', async () => {
  const root = makeCheckout();
  const log = recorder();
  const code = await bootstrapCommand({ ...commandArgs(root, { mode: 'design', yes: true }),
    log, out: sink(), err: sink() });
  assert.equal(code, 0);
  const last = log.lines.slice(-6);
  assert.match(last[0], /^DOCTOR: \d+ ok, \d+ warn, \d+ fail$/);
  assert.equal(last[1], 'Mode: design-only');
  // ARC-09-C157 — the folder, by name: "here" sent a colleague's `claude` one folder up, where it loads nothing.
  assert.equal(last[2], `Next: run \`claude\` in this folder: ${root}`);
  assert.equal(last[3], '      You will see one workspace-trust dialog — answer Yes.');
  // The spelling comes from `spellings()` for THIS shell, not from a POSIX literal: on the Windows
  // runner the block correctly says `snowarch.cmd`, and asserting `./snowarch` there was the test
  // choosing a platform and then checking a different one.
  // Built from ADD_INSTANCE rather than retyped: ARC-05-S06 criterion 3 is that this remedy has ONE
  // definition, and a test that spells its own copy is a second one that drifts the same way the
  // doctor's Mode line did.
  assert.equal(last[5], `      Add a live instance later: run ${ADD_INSTANCE(spellings().cli)}.`);
  // ...and the step line is above them, not below.
  assert.match(log.lines.at(-7), /^\[B09\/09\] summary … ok/);
});


/**
 * ARC-08 (Sitting A) — the gate asked whether `snowarch` is on PATH; the spawn needs the launcher
 * in THIS checkout.
 *
 * Nobody installs `snowarch` globally to use a checkout, so the gate was false in ordinary use, the
 * doctor was never asked, and B09 printed its fallback tally under a line that says DOCTOR. That
 * tally counts `state.steps`, which PERSISTS between runs — so a step that failed in an earlier run
 * was reported by a later, successful one. Sitting A watched `mode design` succeed and print
 * `1 fail`, and the failure was B06's, from the `mode live` before it.
 */
test('ARC-08 — the doctor is asked because the launcher is in the checkout, not because it is on PATH', () => {
  const state = stateWith({ B00: { status: 'ok' }, B06: { status: 'fail' } });
  let spawned = null;

  const counts = doctorCounts(state, {
    root: '/repo',
    hasDoctor: true,
    run: (exec, args) => { spawned = args; return { stdout: JSON.stringify({ summary: { ok: 9, warn: 0, fail: 0 } }) }; },
  });

  // Separators normalised: `join()` gives backslashes on Windows, and a forward-slash substring
  // check would fail there for a reason that has nothing to do with what this test is about.
  assert.ok(spawned.some((a) => String(a).replaceAll('\\', '/').includes('tools/snowarch/bin/snowarch.mjs')),
    'the spawn runs the checkout\'s own launcher by absolute path — so PATH is the wrong question');
  assert.equal(counts.source, 'doctor');
  assert.equal(counts.fail, 0,
    'a step that failed in an EARLIER run must not be reported by a later, successful one');
});

test('ARC-08 control — without the doctor, the tally is the persisted steps, and that is the defect', () => {
  // Kept as a control so the fix above cannot be mistaken for cosmetics: this is what the user saw.
  const state = stateWith({ B00: { status: 'ok' }, B06: { status: 'fail' } });
  const fallback = doctorCounts(state, { root: '/repo', hasDoctor: false });

  assert.equal(fallback.source, 'bootstrap');
  assert.equal(fallback.fail, 1,
    'the fallback counts state.steps, which persists — which is why it must not be the usual path');
});

test('ARC-07-W15 — a doctor payload without `notInQuick` prints no tail, never `undefined more`', () => {
  // THE MISMATCHED-CHECKOUT CASE. The count comes from the spawned doctor's JSON, and that doctor is
  // this checkout's — but an upgrade in flight, or a `dist` from before this row, can answer without
  // the field. `notInQuick ?? 0` then suppresses the tail rather than printing a number nobody
  // computed. Measured as a shape: the counts are true, and the sentence that would have been a guess
  // is simply absent.
  const state = stateWith({ B01: { status: 'ok' } });
  const counts = doctorCounts(state, { root: '/repo', hasDoctor: true,
    run: () => ({ stdout: JSON.stringify({ summary: { ok: 14, warn: 0, fail: 0, skip: 26 } }) }) });
  const block = summaryBlock({ mode: 'design', counts, nodeUsable: true,
    dialogs: EXPECTED_DIALOGS, serverKey: 'servicenow', platform: 'linux', env: {} });
  const first = block.split('\n')[0];
  assert.equal(first, 'Health check (quick): 14 ok · 0 warn · 0 fail');
  assert.doesNotMatch(first, /undefined|NaN|null/);
  assert.doesNotMatch(first, /more run with/, 'a tail was printed from a count the payload never gave');
});

test('ARC-07-W15 — the fallback tally is not called a health check', () => {
  // `doctorCounts` returns `source: 'bootstrap'` when it could not spawn a doctor and tallied the
  // install's own steps instead. That is not a health check and has no subset it left out, so it
  // keeps the old wording — the alternative is a line whose name it cannot earn.
  const counts = doctorCounts(stateWith({ B01: { status: 'ok' }, B05: { status: 'fail' } }),
    { root: '/repo', hasDoctor: false });
  assert.equal(counts.source, 'bootstrap');
  const block = summaryBlock({ mode: 'design', counts, nodeUsable: true,
    dialogs: EXPECTED_DIALOGS, serverKey: 'servicenow', platform: 'linux', env: {} });
  assert.match(block.split('\n')[0], /^DOCTOR: /);
  assert.doesNotMatch(block, /Health check/);
});

// ARC-09-C235 — a live run with no licence in force skipped B06 and B08, yet closed by promising that /mcp would show the
// server connected (the server refuses without a licence, ARC-11-C6), listed five commands to "change later" when four
// of them are refused too, and never said that the bootstrap has to run again to do what it skipped. The words are the
// architect's; the installer is named as the note of the two skipped steps names it (ARC-09-C304), and the server key is the config's.
const FINISH = (installer, key) => [
  '      The instance steps were skipped: no licence in force (E-31 above). Install the licence, then',
  `      run ${installer} again to finish — /mcp shows ${key} ✔ connected after that.`,
];

test('ARC-09-C235 — a live run with no licence in force says how to finish, and promises nothing it cannot keep', () => {
  for (const platform of ['linux', 'win32']) {
    const block = summaryBlock({ mode: 'live', licenceInForce: false, counts: { ok: 3, warn: 0, fail: 1 },
      serverKey: 'servicenow', root: '/r', platform, env: {} });
    const lines = block.split('\n');
    const finish = FINISH(spellings({ platform, env: {} }).bootstrap, 'servicenow');
    const at = lines.indexOf(finish[0]);
    assert.ok(at > 0, `no finish line on ${platform}: ${block}`);
    assert.deepEqual(lines.slice(at, at + 2), finish);
    assert.doesNotMatch(block, /\/mcp should show/);
    assert.doesNotMatch(block, /^Change later/m);
    for (const l of finish) assert.ok(l.length <= 100, `${l.length} columns: ${l}`);
  }
});

test('ARC-09-C235 — with a licence in force, and in design-only, the block is as it was', () => {
  const args = { counts: { ok: 3, warn: 0, fail: 0 }, serverKey: 'servicenow', root: '/r', platform: 'linux', env: {} };
  assert.equal(summaryBlock({ ...args, mode: 'live', licenceInForce: true }), summaryBlock({ ...args, mode: 'live' }));
  assert.match(summaryBlock({ ...args, mode: 'live', licenceInForce: true }), /\/mcp should show: servicenow ✔ connected/);
  assert.equal(summaryBlock({ ...args, mode: 'design-only', licenceInForce: false }),
    summaryBlock({ ...args, mode: 'design-only' }));
});

test('ARC-09-C235 — B09 reads the licence from the run, end to end', async () => {
  const root = makeCheckout();
  const state = stateWith({
    B01: { status: 'ok' },
    B08: { status: 'ok', data: { instance: { label: 'pdi', environment: 'pdi', preset: 'full' } } },
  });
  savePdi(root);
  const key = config(root).mcp.serverKey;
  const missing = await runB09(ctxFor(root, { mode: 'live', state, licence: { state: 'missing' } }));
  assert.ok(missing.next.includes(FINISH(spellings({ platform: 'linux', env: {} }).bootstrap, key).join('\n')), missing.next);
  assert.doesNotMatch(missing.next, /^Change later/m);
  const ok = await runB09(ctxFor(root, { mode: 'live', state, licence: { state: 'ok' } }));
  assert.match(ok.next, new RegExp(`/mcp should show: ${key} ✔ connected`));
  assert.match(ok.next, /^Change later, /m);
});

test('ARC-09-C309 — a live run with no instance to start on: the last screen says design-only and why, and promises no connection', async () => {
  const root = makeCheckout();
  mkdirSync(join(root, '.local'), { recursive: true });
  const state = stateWith({ B06: { status: 'ok', data: { instance: { label: 'alpha', environment: 'pdi', preset: 'full' } } } });
  const store = (instances) => writeFileSync(join(root, '.local', 'instances.json'), JSON.stringify({ version: 1, instances }));
  for (const [instances, why] of [[{}, /no instance is loaded/], [{ live1: { environment: 'prod', preset: 'full' } }, /no saved instance loads/]]) {
    store(instances);
    const { next } = await runB09(ctxFor(root, { mode: 'live', state, licence: { state: 'ok' } }));
    assert.match(next.split('\n')[1], /^Mode: design-only — server enabled but /);
    assert.match(next.split('\n')[1], why);
    assert.doesNotMatch(next, /\/mcp should show|^Change later|alpha/m);
    // `mode live` starts no wizard where the store file is there: it has just run, and would do nothing a second time.
    assert.match(next, /Add a live instance: run \S+ instance add <label>, or \/snowarch setup-instance inside Claude\./);
    assert.doesNotMatch(next, /later: run/);
  }
});
