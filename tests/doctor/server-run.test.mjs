// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C322 — the one run behind the server checks: started once, waited for as long as it may take, and ended by a last stop of its own.
 *
 * The answer was remembered only when it was there. A run of 16 s made SV-00 give up after 15, SV-01 then started a second one beside it with a second
 * sign-in on the user's account, and an install against a slow instance ended in "FAIL B08: timed out after 15 s" with no remedy.
 *
 * The clock is a fake one (`node:test`'s), so sixteen seconds and three minutes cost nothing. What the last stop is made of is measured in
 * `packages/snowarch/tests/doctor/silent-instance.test.ts`, beside the code that waits.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { loadContract } from '../../packages/contract/lib/contract.mjs';
import { doctorCommand } from '../../tools/snowarch/lib/doctor/index.mjs';
import * as registry from '../../tools/snowarch/lib/doctor/registry.mjs';
import * as runner from '../../tools/snowarch/lib/doctor/runner.mjs';
import * as server from '../../tools/snowarch/lib/doctor/checks/server.mjs';
import { spellings } from '../../tools/snowarch/lib/text.mjs';
import { contextFor, greenTree, REAL_ROOT } from './helpers/tree.mjs';

const report = () => ({
  product: 'snowarch', version: '2.0.0-test', mode: 'configured', instances: [],
  checks: server.SERVER_CHECK_IDS.map((id) => ({ id, title: `t-${id}`, status: 'ok', detail: `${id} answered`, fixable: false })),
  summary: { ok: server.SERVER_CHECK_IDS.length, warn: 0, fail: 0, skip: 0 },
});

/** The server section against a stand-in for the server's doctor, with a licence in force. */
const context = (t, runServerDoctor, over = {}) => contextFor(greenTree(t), {
  serverAvailability: { state: 'ready', entry: join(REAL_ROOT, 'x'), packageDir: 'packages/snowarch' },
  importServer: async () => ({ runServerDoctor }),
  licence: { state: 'ok' },
  ...over,
});

/** `ms` of the fake clock, second by second, each with the promises it settles. */
async function pass(t, ms) {
  for (let left = ms; left > 0; left -= 1_000) {
    t.mock.timers.tick(1_000);
    await new Promise((next) => { setImmediate(next); });
  }
}

test('a run of 16 s is started once, signs in once, and every server check reads it', async (t) => {
  let signIns = 0;
  const ctx = context(t, async () => {
    signIns += 1;
    await new Promise((done) => { setTimeout(done, 16_000); });
    return report();
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const run = runner.runChecks(server.serverChecks(), ctx);
  await pass(t, 200_000);
  const { results } = await run;

  assert.equal(signIns, 1, `the server's doctor ran ${signIns} times for one report`);
  assert.deepEqual(results.filter((r) => r.status !== 'ok').map((r) => `${r.id}: ${r.detail}`), []);
});

test('a run that never ends is one FAIL, and the other server checks say why they were not made', async (t) => {
  let started = 0;
  const ctx = context(t, () => { started += 1; return new Promise(() => {}); });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const run = runner.runChecks(server.serverChecks(), ctx);
  await pass(t, 200_000);
  const { results } = await run;

  assert.equal(started, 1);
  assert.deepEqual(results.filter((r) => r.status === 'fail').map((r) => ({ id: r.id, detail: r.detail, remedy: r.remedy })), [
    { id: 'SV-05', detail: 'the server did not finish starting within 165 s on this computer', remedy: `run ${spellings().cli} doctor again` },
  ]);
  const rest = results.filter((r) => r.id !== 'SV-05');
  assert.equal(rest.length, server.SERVER_CHECK_IDS.length - 1);
  assert.deepEqual([...new Set(rest.map((r) => `${r.status}: ${r.detail}`))], ['skip: the server checks did not finish (see SV-05)']);
  // As when no server check ran: the Mode line then names the instance from the store, and does not say that there is none.
  assert.equal(ctx._server, undefined);
});

test('the run ends by its own stop before the runner gives up on the check that waits for it, and only the server checks wait so long', () => {
  for (const check of server.serverChecks()) {
    assert.equal(runner.timeoutFor(check), server.SERVER_BUDGET_MS, check.id);
  }
  assert.ok(server.SERVER_BUDGET_MS > server.SERVER_STOP_MS);
  assert.equal(runner.timeoutFor({ id: 'E-99' }), 15_000);
  assert.equal(runner.timeoutFor({ id: 'E-99', network: true }), 25_000);
});

test('a check may name the time it needs, in whole milliseconds and nothing else', () => {
  const check = { id: 'E-99', title: 'the case', section: 'engine', severity: 'warn', quick: true, network: false, spawns: false, fixable: false,
    run: () => ({ status: 'ok', detail: 'fine', data: {} }) };
  assert.doesNotThrow(() => registry.defineCheck(check));
  assert.doesNotThrow(() => registry.defineCheck({ ...check, budgetMs: 30_000 }));
  for (const budgetMs of [0, -1, 1.5, '30000', null]) assert.throws(() => registry.defineCheck({ ...check, budgetMs }), /budgetMs/, String(budgetMs));
});

test('the environment that names the folder is set for the run and given back after it', async (t) => {
  const seen = [];
  const before = { project: process.env.CLAUDE_PROJECT_DIR, store: process.env.SNOW_STORE };
  t.after(() => {
    for (const [name, value] of [['CLAUDE_PROJECT_DIR', before.project], ['SNOW_STORE', before.store]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  });
  process.env.CLAUDE_PROJECT_DIR = '/somewhere/else';
  process.env.SNOW_STORE = '/somewhere/else/instances.json';
  const ctx = context(t, async () => { seen.push(process.env.CLAUDE_PROJECT_DIR, process.env.SNOW_STORE); throw new Error('the server fell over'); });
  await server.serverReport(ctx);
  assert.deepEqual(seen, [ctx.root, undefined]);
  assert.deepEqual([process.env.CLAUDE_PROJECT_DIR, process.env.SNOW_STORE], ['/somewhere/else', '/somewhere/else/instances.json']);
});

test('the doctor says that it is waiting on stderr, and stdout stays the report alone', async () => {
  const stream = () => ({ text: '', write(chunk) { this.text += chunk; } });
  const waits = registry.createRegistry([{ id: 'SV-04', title: 'the case', section: 'server', severity: 'warn', quick: false, network: false, spawns: false,
    fixable: false, run: (ctx) => { ctx.onWaiting('pdi'); return { status: 'ok', detail: 'fine', data: {} }; } }]);
  for (const json of [true, false]) {
    const [out, err] = [stream(), stream()];
    const code = await doctorCommand({ flags: { 'no-cache': true, ...(json ? { json: true } : {}) }, out, err, cwd: REAL_ROOT, registry: waits });
    assert.equal(code, 0, out.text);
    assert.equal(err.text, 'Still waiting for "pdi" to answer (a developer instance that was asleep needs a minute or two).\n');
    assert.doesNotMatch(out.text, /Still waiting/);
    if (json) assert.doesNotThrow(() => JSON.parse(out.text));
  }
});

test('the sentence for a refused or silent instance names the instance, and no other sentence gets a label for an address', () => {
  const contract = loadContract({ root: REAL_ROOT, verifyPin: false });
  const spell = spellings();
  const remedy = (code, label = 'pdi') => runner.applyContractRemedy({ id: 'SV-04', status: 'warn', detail: 'x', code, data: { label } }, contract, spell).remedy;

  for (const code of ['CONNECTION_REFUSED', 'CONNECTION_TIMEOUT', 'INSTANCE_SENT_WEB_PAGE']) {
    assert.match(remedy(code) ?? '', /`pdi`/, code);
    assert.doesNotMatch(remedy(code), /<host>/, code);
    // The registry's own words stay: they are in a rule that every session loads.
    const entry = contract.errorCodes.find((e) => e.code === code);
    assert.match(entry.remedy, /`<host>`/, code);
  }
  // Here the address is what is wrong, so the label would be a false statement.
  assert.match(remedy('DNS_FAILURE'), /`<host>`/);
  // Of all sentences only these three take the label: the others have another open place beside it, or the host is a part of an address in them.
  assert.deepEqual(contract.errorCodes.filter((e) => /`a label`/.test(remedy(e.code, 'a label') ?? '')).map((e) => e.code).sort(),
    ['CONNECTION_REFUSED', 'CONNECTION_TIMEOUT', 'INSTANCE_SENT_WEB_PAGE']);
  // A label is the user's own text: `$&` in one is not a pattern.
  assert.match(remedy('CONNECTION_TIMEOUT', 'a$&b'), /`a\$&b`/);
});
