// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { modeCommand, NOT_BOOTSTRAPPED, userScopeRefusal, USER_SCOPE_REFUSAL } from '../lib/mode.mjs';
import { recordedInstance } from '../lib/state.mjs';
import { LIVE_YES_WITHOUT_FILE } from '../lib/bootstrap.mjs';
import { EXIT_OK, EXIT_PREREQ, EXIT_USAGE } from '../lib/exit.mjs';
import { emptyState, saveState } from '../lib/state.mjs';
import { MODE_VARIANTS, modeLine, registrationLine } from '../lib/text.mjs';
import { makeCheckout, recorder } from './helpers/workspace.mjs';
import { spellings } from '../lib/text.mjs';

/**
 * ARC-06-S12 — `snowarch mode`, the reporting form and every refusal.
 *
 * The refusals are the interesting half. Each one exists because the alternative is worse than an
 * error message: registering a server for every project on the machine without being asked (user
 * scope), a live switch that will sit waiting for a password nobody can type (`--yes` with no
 * instance file), or a mode switch on a checkout that was never installed.
 */
const withState = (root, patch = {}) => {
  mkdirSync(join(root, '.local'), { recursive: true });
  const state = { ...emptyState({ engineVersion: '0.0.0-test' }), mode: 'design-only', ...patch };
  saveState(root, state);
  return state;
};

const run = async (root, positional = [], flags = {}) => {
  const log = recorder();
  const code = await modeCommand({ root, positional, flags, log, env: {}, cwd: root });
  return { code, log, text: log.lines.join('\n') };
};

test('a checkout that was never bootstrapped is a prerequisite failure, not a mode', async () => {
  const root = makeCheckout();
  const r = await run(root);
  assert.equal(r.code, EXIT_PREREQ);
  assert.match(r.text, /has not been bootstrapped/);
  // ARC-07-C31 — CALLED, and derived from the process, because `modeCommand` renders for the
  // terminal in front of it. A bare `NOT_BOOTSTRAPPED` would now be a function, and
  // `includes(<function>)` would compare against its SOURCE — which is the defect the required
  // argument exists to make impossible to write by accident.
  assert.equal(r.text.includes(NOT_BOOTSTRAPPED(spellings())), true);
});

test('mode prints the S09 Mode line and the registration kind — one definition each', async () => {
  const root = makeCheckout();
  withState(root);
  const r = await run(root);
  assert.equal(r.code, EXIT_OK);
  // Asserted against the FUNCTIONS, not against a copy of their output: the banner, /snowarch
  // status and the launchers print the same two lines, and a literal here would be a fifth
  // opinion about what they say.
  assert.equal(r.log.lines[0], modeLine({ mode: 'design-only' }));
  assert.equal(r.log.lines[1], registrationLine('project'));
});

test('...and names the instance when the store has one and the mode is live', async () => {
  const root = makeCheckout();
  withState(root, { mode: 'live',
    steps: { B08: { status: 'ok',
      data: { instance: { label: 'dev1', environment: 'dev', preset: 'read-only' } } } } });
  writeFileSync(join(root, '.local', 'instances.json'), '{"defaultInstance":"dev1"}\n');
  const r = await run(root);
  assert.match(r.log.lines[0], /^Mode: live — instance=dev1 \(dev\) preset=read-only$/);
});

const entryOf = (environment, preset, over = {}) => ({ url: 'https://dev12345.service-now.com', environment, preset, ...over });
const saveInstances = (root, defaultInstance, instances) =>
  writeFileSync(join(root, '.local', 'instances.json'), `${JSON.stringify({ version: 1, defaultInstance, instances })}\n`);

test('ARC-09-C309 — ...the one a new session starts on, by the store, and not the one that the install recorded', async () => {
  const root = makeCheckout();
  withState(root, { mode: 'live',
    steps: { B06: { status: 'ok', data: { instance: { label: 'alpha', environment: 'pdi', preset: 'full' } } } } });
  const line = async () => (await run(root)).log.lines[0];
  const alpha = entryOf('pdi', 'full');
  const beta = entryOf('dev', 'read-only');
  saveInstances(root, 'alpha', { alpha, beta });
  assert.equal(await line(), 'Mode: live — instance=alpha (pdi) preset=full');
  // `instance set-default beta`, then alpha removed, then only the preset changed: B06 runs for none of the three.
  saveInstances(root, 'beta', { alpha, beta });
  assert.equal(await line(), 'Mode: live — instance=beta (dev) preset=read-only');
  saveInstances(root, 'beta', { beta });
  assert.equal(await line(), 'Mode: live — instance=beta (dev) preset=read-only');
  saveInstances(root, 'alpha', { alpha: entryOf('pdi', 'read-only') });
  assert.equal(await line(), 'Mode: live — instance=alpha (pdi) preset=read-only');
  // A default that does not load is not where a session starts.
  saveInstances(root, 'live1', { live1: entryOf('prod', 'full', { prodWriteAck: false }), beta });
  assert.equal(await line(), 'Mode: live — instance=beta (dev) preset=read-only');
});

test('ARC-09-C309 — with nothing to start on the line names no instance and says why; a store that cannot be read leaves the record', async () => {
  const root = makeCheckout();
  withState(root, { mode: 'live',
    steps: { B06: { status: 'ok', data: { instance: { label: 'alpha', environment: 'pdi', preset: 'full' } } } } });
  const line = async () => (await run(root)).log.lines[0];
  saveInstances(root, 'live1', { live1: entryOf('prod', 'full', { prodWriteAck: false }) });
  assert.equal(await line(), modeLine({ mode: 'design-only', qualifier: MODE_VARIANTS.noSavedInstanceLoads(spellings({ env: {} })) }));
  saveInstances(root, 'alpha', {});
  assert.equal(await line(), modeLine({ mode: 'design-only', qualifier: MODE_VARIANTS.noInstanceLoaded(spellings({ env: {} })) }));
  rmSync(join(root, '.local', 'instances.json'));   // moved aside, as the doctor's remedy may have said
  // The user's own folder is a place of the store too: here it is one that this test made.
  const saved = { XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, APPDATA: process.env.APPDATA };
  const own = join(root, 'own'); process.env.XDG_CONFIG_HOME = own; process.env.APPDATA = own;
  try {
    assert.equal(await line(), modeLine({ mode: 'design-only', qualifier: MODE_VARIANTS.unconfigured(spellings({ env: {} })) }));
    mkdirSync(join(own, 'snowarch'), { recursive: true });
    // With a store there the server starts on ITS default, which can be a client's instance: the record of this folder has no say.
    writeFileSync(join(own, 'snowarch', 'instances.json'), JSON.stringify({ version: 1, defaultInstance: 'acme', instances: { acme: { environment: 'test', preset: 'read-only' } } }));
    assert.equal(await line(), 'Mode: live — instance=acme (test) preset=read-only');
    if (process.platform !== 'win32') {
      symlinkSync(join(root, 'a drive that is not there', 'instances.json'), join(root, '.local', 'instances.json'));
      assert.equal(await line(), 'Mode: live — instance=alpha (pdi) preset=full', 'a store on a drive that is not connected was called absent');
      rmSync(join(root, '.local', 'instances.json'));
    }
  } finally {
    for (const [name, value] of Object.entries(saved)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
  }
  writeFileSync(join(root, '.local', 'instances.json'), '{ "version": 1, ');
  assert.equal(await line(), 'Mode: live — instance=alpha (pdi) preset=full');
});

test('each registration kind prints its consequence, not just its name', async () => {
  const root = makeCheckout();
  for (const [kind, expected] of [
    ['project', 'registration: project (.mcp.json)'],
    ['local', 'registration: local (~/.claude.json, this checkout only)'],
    ['user', 'registration: user (~/.claude.json, every project — not recommended)'],
  ]) {
    withState(root, { registration: kind });
    const r = await run(root);
    assert.equal(r.log.lines[1], expected, kind);
  }
});

test('--json carries both lines and the label, and nothing else', async () => {
  const root = makeCheckout();
  withState(root, { registration: 'local' });
  writeFileSync(join(root, '.local', 'instances.json'), '{"defaultInstance":"dev1"}\n');
  const r = await run(root, [], { json: true });
  const payload = JSON.parse(r.log.lines[0]);
  assert.deepEqual(Object.keys(payload).sort(),
    ['defaultInstance', 'mode', 'modeLine', 'registration', 'registrationLine']);
  assert.equal(payload.registration, 'local');
  assert.equal(payload.defaultInstance, 'dev1');
  // The label is the ONLY thing from the store that appears. A URL or a username here would end up
  // in whatever pipeline reads this object.
  assert.equal(JSON.stringify(payload).includes('http'), false);
});

test('--register user is refused without the acknowledgement, in the story\'s words', async () => {
  const root = makeCheckout();
  withState(root);
  const r = await run(root, ['live'], { register: 'user' });
  assert.equal(r.code, EXIT_USAGE);
  assert.equal(r.text.includes(USER_SCOPE_REFUSAL), true);
  assert.match(r.text, /every project on this machine/);
  assert.match(r.text, /prefer --register local/);
});

test('...and the sentence names the configured server key, not a literal', () => {
  // A checkout that renamed the server in engine.config.json must not be told about "servicenow".
  assert.match(userScopeRefusal('acme_now'), /"acme_now" server to every project/);
  assert.equal(userScopeRefusal('acme_now').includes('servicenow'), false);
});

test('an unknown scope and an unknown target are usage errors that name what is allowed', async () => {
  const root = makeCheckout();
  withState(root);
  const scope = await run(root, ['live'], { register: 'global' });
  assert.equal(scope.code, EXIT_USAGE);
  assert.match(scope.text, /--register must be project, local, user/);
  const target = await run(root, ['sideways']);
  assert.equal(target.code, EXIT_USAGE);
  assert.match(target.text, /mode takes live or design/);
});

test('criterion 7 — mode live --yes with no store and no --instance-file is S03\'s sentence', async () => {
  const root = makeCheckout();
  withState(root);
  const r = await run(root, ['live'], { yes: true });
  assert.equal(r.code, EXIT_USAGE);
  // Imported from bootstrap.mjs, not retyped: one reason, one phrasing, whichever command hits it.
  assert.equal(r.text.includes(LIVE_YES_WITHOUT_FILE), true);
});

test('...and the same command WITH a store is allowed to proceed past that check', async () => {
  // Otherwise the test above would pass for a `mode live --yes` that refuses unconditionally.
  const root = makeCheckout();
  withState(root);
  writeFileSync(join(root, '.local', 'instances.json'), '{"defaultInstance":"dev1"}\n');
  const log = recorder();
  const code = await modeCommand({ root, positional: ['live'], flags: { yes: true }, log,
    env: {}, cwd: root,
    // Stopped at the preflight on purpose: this asserts which check refused, not a whole run.
    registry: [{ id: 'B00', title: 'preflight', needsNode: false, runsWhen: () => true,
      cacheable: false, inputs: () => [], run: async () => ({ status: 'fail', detail: 'stub' }) }],
  });
  assert.notEqual(code, EXIT_USAGE);
  assert.equal(log.lines.join('\n').includes(LIVE_YES_WITHOUT_FILE), false);
});

test('a missing --instance-file is refused before anything runs', async () => {
  const root = makeCheckout();
  withState(root);
  const r = await run(root, ['live'], { 'instance-file': join(root, 'nope.json') });
  assert.equal(r.code, EXIT_USAGE);
  assert.match(r.text, /does not exist/);
});

/**
 * ARC-06-C15 — `./snowarch mode` reported two fields nothing ever wrote.
 *
 * The owner's Sitting C, rc.5, on a live checkout whose store holds environment `pdi` and preset
 * `custom` — and whose full doctor reads both fine at SV-03:
 *
 *   Mode: live — instance=pdi (unknown) preset=unknown
 *
 * Not an unlucky run. `report()` built `{ environment: state.instance?.environment ?? 'unknown',
 * preset: state.instance?.preset ?? 'unknown' }` and rendered
 * `state.steps?.B08?.data?.instance ?? instance`. **Nothing in the tree assigned `state.instance`,
 * and no step ever set `data.instance`** — B08 collects labels, B06's data carried `saved` and
 * `defaultInstance` only. Both fallbacks fired on every live checkout, so those two fields could
 * not print anything else. B09's `instanceFrom` read the same two places and returned `null` for
 * the same reason.
 *
 * B06 now records what the wizard saved, through `readDefaultSummary` — a sibling of
 * `readDefaultLabel` rather than a widening of it, because that one's shape is pinned by a test
 * whose message reads "exactly one key, so nothing else can ride along".
 */
test('ARC-06-C15 — mode reports the environment and preset the install recorded', () => {
  const state = { mode: 'live', steps: { B06: { data: { saved: 1, defaultInstance: 'pdi',
    instance: { label: 'pdi', environment: 'pdi', preset: 'custom' } } } } };

  assert.deepEqual(recordedInstance(state), { label: 'pdi', environment: 'pdi', preset: 'custom' });

  const line = modeLine({ mode: state.mode, instance: recordedInstance(state) });
  assert.match(line, /instance=pdi \(pdi\) preset=custom/);
  assert.doesNotMatch(line, /unknown/, 'the owner\'s line again — this is the C15 defect');
});

test('ARC-06-C15 — the old sources are proven empty, not merely unread', () => {
  // NON-VACUITY, and the part that makes this a defect rather than a miss: a state carrying
  // everything the OLD code knew how to read still yields nothing, because nothing wrote it.
  assert.equal(recordedInstance({ mode: 'live', steps: { B08: { data: { saved: 1 } } } }), null);
  assert.equal(recordedInstance({ mode: 'live', steps: {} }), null);
  assert.equal(recordedInstance({}), null);
  assert.equal(recordedInstance(null), null);

  // And a half-written record degrades to `unknown` rather than throwing or inventing.
  const partial = { steps: { B06: { data: { instance: { label: 'pdi' } } } } };
  assert.deepEqual(recordedInstance(partial), { label: 'pdi', environment: null, preset: null });
});

test('ARC-06-C15 — B09 and mode resolve through the same function', () => {
  // The two readers each had their own expression for this fact and both were wrong the same way.
  // One resolver now, so a third reader cannot invent a fourth path.
  const state = { mode: 'live', steps: { B06: { data: {
    instance: { label: 'dev', environment: 'sub-prod', preset: 'full' } } } } };
  const viaB08 = { mode: 'live', steps: { B08: { data: {
    instance: { label: 'dev', environment: 'sub-prod', preset: 'full' } } } } };

  // B06 is preferred, B08 still honoured — an older state file keeps working.
  assert.deepEqual(recordedInstance(state), recordedInstance(viaB08));
  assert.equal(recordedInstance(state).preset, 'full');
});
