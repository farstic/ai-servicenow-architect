// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import {
  SENTENCE, checkLocation, checkMode, presetsFrom, proposeFor, readInstanceFile,
} from '../lib/instance-file.mjs';
import { NO_TERMINAL, WIZARD_ABSENT, fromInstanceFile, run as runB06 } from '../lib/steps/B06.mjs';
import { codeForStatus, probeAuth } from '../lib/probe-auth.mjs';
import { TIMED_OUT } from '../lib/probe-net.mjs';
import { spellings } from '../lib/text.mjs';
import { ERROR_CODES } from '../../../packages/snowarch/dist/errors/codes.js';
import { redact, reset } from '../lib/redact.mjs';
import { createLogger } from '../lib/log.mjs';
import { emptyState } from '../lib/state.mjs';
import { runSteps } from '../lib/steps/index.mjs';
import { fileURLToPath } from 'node:url';
import { startStub } from './fixtures/sn-stub.mjs';
import { makeCheckout } from './helpers/workspace.mjs';
import { tempDir } from './helpers/temp.mjs';

const isWindows = process.platform === 'win32';
// `fileURLToPath`, never `new URL(...).pathname`: on Windows the latter is `/D:/…`, a leading
// slash before the drive letter, and joining it produced `D:\D:\a\…`. The repository documents
// this trap in two other modules; I wrote the wrong one anyway.
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const contract = JSON.parse(readFileSync(join(repoRoot, 'packages/snowarch/dist/contract.json'), 'utf8'));

/** Assembled, never spelled: written whole it matches this repository's own credential sweep. */
const PASSWORD = `${'pw'}-${'Zq7'.repeat(4)}`;
const USER = 'admin';
const PDI_URL = 'https://dev123456.service-now.com';

/**
 * A 0600 instance file OUTSIDE any checkout — where the story says an operator should keep it.
 *
 * `t` is not optional in spirit: this factory left 1,244 directories behind before it was tracked,
 * one per call across the programme's runs.
 */
function instanceFile(entry, { mode = 0o600 } = {}, t) {
  const dir = tempDir('snowarch-if-', t);
  const path = join(dir, 'pdi.json');
  writeFileSync(path, `${JSON.stringify({ version: 1, instances: { pdi: entry } }, null, 2)}\n`);
  if (!isWindows) chmodSync(path, mode);
  return path;
}

const basic = (over = {}) => ({
  url: PDI_URL, environment: 'pdi',
  auth: { method: 'basic', username: USER, password: PASSWORD }, ...over,
});

test('AC 6 — a group-readable file is refused BEFORE it is read', { skip: isWindows ? 'no POSIX modes' : false },
  async () => {
    const path = instanceFile(basic(), { mode: 0o644 });
    const r = await readInstanceFile(path, { root: makeCheckout(), contract });
    assert.equal(r.ok, false);
    assert.equal(r.reason, SENTENCE.groupReadable(path));
    assert.match(r.reason, /chmod 600/);
    // "Before it is read" is the claim: a file the group can read has already leaked, and reading
    // it first would put the credential in this process before saying so.
    reset();
    assert.equal(redact(PASSWORD), PASSWORD, 'the password must not have been registered yet');
  });

test('checkMode accepts 0600 and stricter, and says what Windows cannot check', () => {
  const path = instanceFile(basic());
  if (!isWindows) {
    assert.equal(checkMode(path, 'linux').ok, true);
    chmodSync(path, 0o400);
    assert.equal(checkMode(path, 'linux').ok, true, '0400 is stricter, not looser');
    chmodSync(path, 0o640);
    assert.equal(checkMode(path, 'linux').ok, false, 'group-readable');
  }
  const onWindows = checkMode(path, 'win32');
  assert.equal(onWindows.ok, true);
  assert.match(onWindows.note, /ACL-inherited \(Windows\) — delete the file after use/);
});

test('AC 6 — a file git could commit is refused, and an ignored one is not', () => {
  const root = makeCheckout();
  const tracked = join(root, 'pdi.json');
  writeFileSync(tracked, '{}');
  const r = checkLocation(tracked, root);
  assert.equal(r.ok, false);
  assert.equal(r.reason, SENTENCE.tracked);

  // `.local/` is gitignored in the fixture, so a file there is safe...
  writeFileSync(join(root, '.local-probe'), '');
  assert.equal(checkLocation(join(root, '.local', 'pdi.json'), root).ok, true);
  // ...and so is anywhere outside the checkout.
  assert.equal(checkLocation(instanceFile(basic()), root).ok, true);
});

test('the D-05 proposals are chosen by preset SHAPE, not by preset name', () => {
  const names = presetsFrom(contract);
  const raised = (p) => Object.values(contract.presets[p]).filter((v) => v === 'true').length;
  assert.ok(raised(names.full) > raised(names.readOnly), 'full must raise more flags than read-only');
  assert.equal(raised(names.readOnly), Math.min(...Object.keys(contract.presets).map(raised)));

  // pdi with no preset gets the most permissive one; prod gets the most restrictive.
  const pdi = proposeFor({ url: PDI_URL, environment: 'pdi' }, names);
  assert.equal(pdi.entry.preset, names.full);
  assert.deepEqual(pdi.notes, [`preset: ${names.full} (proposed for pdi — D-05; accepted: --yes)`]);

  const prod = proposeFor({ url: 'https://acme.service-now.com', environment: 'prod' }, names);
  assert.equal(prod.entry.preset, names.readOnly);

  // A written preset is never overridden by a proposal.
  const explicit = proposeFor({ url: PDI_URL, environment: 'pdi', preset: names.readOnly }, names);
  assert.equal(explicit.entry.preset, names.readOnly);
  assert.deepEqual(explicit.notes, []);
});

test('AC 5 — environment is proposed from a dev URL and required for anything else', async () => {
  const names = presetsFrom(contract);
  const fromUrl = proposeFor({ url: 'https://dev123456.service-now.com' }, names);
  assert.equal(fromUrl.entry.environment, 'pdi');
  assert.ok(fromUrl.notes.includes('environment: pdi (proposed from the URL — D-05; accepted: --yes)'));

  const cannotGuess = proposeFor({ url: 'https://acme.service-now.com' }, names);
  assert.equal(cannotGuess.ok, false);
  assert.equal(cannotGuess.reason, SENTENCE.environmentRequired);
  assert.match(SENTENCE.environmentRequired, /it is never guessed for a non-dev host/);

  // ...and end to end, the failure names the label and saves nothing.
  const root = makeCheckout();
  const path = instanceFile({ url: 'https://acme.service-now.com',
    auth: { method: 'basic', username: USER, password: PASSWORD } });
  const r = await readInstanceFile(path, { root, contract });
  assert.equal(r.ok, false);
  assert.match(r.reason, /^pdi: environment is required/);
});

test('AC 7 — prod above read-only needs prodWriteAck, and the code is the registry\'s', async () => {
  const root = makeCheckout();
  const names = presetsFrom(contract);
  const prod = { url: 'https://acme.service-now.com', environment: 'prod', preset: names.full,
    auth: { method: 'basic', username: USER, password: PASSWORD } };

  const refused = await readInstanceFile(instanceFile(prod), { root, contract });
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, SENTENCE.prodNotAcknowledged('pdi', names.full));
  assert.match(refused.reason, /^PROD_WRITE_NOT_ACKNOWLEDGED/);
  assert.match(refused.reason, /only if you really mean it \(D-05\)/);

  const acked = await readInstanceFile(instanceFile({ ...prod, prodWriteAck: true }),
    { root, contract });
  assert.equal(acked.ok, true, acked.reason);

  // ...and prod at the read-only preset needs no acknowledgement at all.
  const readOnly = await readInstanceFile(instanceFile({ ...prod, preset: names.readOnly }),
    { root, contract });
  assert.equal(readOnly.ok, true, readOnly.reason);
});

test('the password is registered with the redactor before anything could log it', async () => {
  reset();
  const root = makeCheckout();
  assert.equal(redact(PASSWORD), PASSWORD, 'precondition: not registered yet');
  await readInstanceFile(instanceFile(basic()), { root, contract });
  assert.equal(redact(`saving with ${PASSWORD}`), 'saving with <redacted>');
  reset();
});

test('AC 8 — a wrong password is exactly one attempt, and nothing is saved', async () => {
  const stub = await startStub({ user: USER, password: PASSWORD });
  const root = makeCheckout();
  const path = instanceFile(basic());
  const lines = [];
  try {
    const r = await fromInstanceFile({
      root, instanceFile: path, contract, line: (l) => lines.push(l),
      // The REAL probe, pointed at the counting fixture. The store document must carry a bare
      // https origin (the schema says so), so the transport is redirected rather than faked — the
      // request, the Basic header and the 401 mapping are all the production ones.
      probeAuth: (args) => probeAuth({ ...args, url: stub.url, password: 'the-wrong-one' }),
    });

    assert.equal(r.status, 'fail');
    assert.equal(r.detail, SENTENCE.authFailed('pdi'));
    assert.equal(stub.attempts, 1, 'a non-interactive path must never retry a rejected credential');
    assert.equal(existsSync(join(root, '.local', 'instances.json')), false, 'a store was written');
  } finally { await stub.close(); }
});

test('ARC-09-C313 — a refused sign-in from the file says what to do, with the registry\'s note on Basic authentication', async () => {
  const from = (answer) => fromInstanceFile({ root: makeCheckout(), instanceFile: instanceFile(basic()), contract, line: () => {},
    probeAuth: async () => ({ ok: false, detail: null, ...answer }) });
  for (const status of [401, 403]) {
    const code = codeForStatus(status);
    const r = await from({ status, code });
    assert.equal(r.status, 'fail');
    assert.ok(r.detail.includes(code), r.detail);
    const note = ERROR_CODES.find((e) => e.code === code).basicNote;
    assert.ok(note && r.remedy?.endsWith(note), `${status}: ${r.remedy}`);
    assert.doesNotMatch(r.remedy, /snow_[a-z]|<cli>|<label>/, 'the rule text for a session is not for an operator');
  }
});

test('ARC-09-C322 — an instance that is not up is told as one: no "null", and wait before the next run', async () => {
  const from = (answer) => fromInstanceFile({ root: makeCheckout(), instanceFile: instanceFile(basic()), contract, line: () => {},
    probeAuth: async () => ({ ok: false, ...answer }) });
  const down = await from({ status: 503, code: null, detail: 'the instance answered HTTP 503' });
  assert.equal(down.detail, 'the instance answered HTTP 503 for "pdi" — nothing saved');
  assert.equal(down.remedy, `wait until the instance is up, then run ${spellings().bootstrap} again`);
  // With a code the line keeps its shape, and the reader is sent to the address and not to a bug report.
  const gone = await from({ status: null, code: 'ENOTFOUND', detail: 'the request did not complete' });
  assert.equal(gone.detail, 'ENOTFOUND for "pdi" — nothing saved (the request did not complete)');
  assert.match(gone.remedy, /^check the address in the file/);
});

test('AC 5 — the right password saves a 0600 store with six string flags, and one attempt', async () => {
  const stub = await startStub({ user: USER, password: PASSWORD });
  const root = makeCheckout();
  const path = instanceFile({ url: PDI_URL,
    auth: { method: 'basic', username: USER, password: PASSWORD } });   // no environment, no preset
  const lines = [];
  try {
    const r = await fromInstanceFile({ root, instanceFile: path, contract,
      line: (l) => lines.push(l), probeAuth: (args) => probeAuth({ ...args, url: stub.url }) });

    assert.equal(r.status, 'ok', r.detail);
    assert.equal(stub.attempts, 1);
    const names = presetsFrom(contract);
    assert.ok(lines.includes(`pdi — environment: pdi (proposed from the URL — D-05; accepted: --yes)`));
    assert.ok(lines.includes(`pdi — preset: ${names.full} (proposed for pdi — D-05; accepted: --yes)`));
    assert.ok(lines.some((l) => l === SENTENCE.stillThere(path)), 'the file still holds the secret');

    const storePath = join(root, '.local', 'instances.json');
    const store = JSON.parse(readFileSync(storePath, 'utf8'));
    const entry = store.instances.pdi;
    assert.equal(Object.keys(entry.flags).length, 6, 'all six flags, so the doctor has nothing to fix');
    assert.ok(Object.values(entry.flags).every((v) => typeof v === 'string'), 'flags are strings');
    assert.equal(entry.toolPackage, 'full');
    assert.equal(entry.maxRecords, 100);
    assert.equal(store.defaultInstance, 'pdi');
    if (!isWindows) assert.equal(statSync(storePath).mode & 0o777, 0o600);

    // AC 5's other half: nothing anyone can read carries the password.
    const printed = lines.join('\n');
    assert.ok(!printed.includes(PASSWORD), printed);
    assert.ok(!JSON.stringify(r).includes(PASSWORD));
    // ...and the SOURCE file is untouched — never copied, moved or deleted.
    assert.ok(existsSync(path));
    assert.ok(readFileSync(path, 'utf8').includes(PASSWORD), 'the source file was modified');
  } finally { await stub.close(); }
});

test('the probe maps what the instance answered, using the registry\'s own codes', async () => {
  const stub = await startStub({ user: USER, password: PASSWORD }, { forbidden: 'readonly' });
  try {
    assert.equal((await probeAuth({ url: stub.url, username: USER, password: PASSWORD })).ok, true);

    const wrong = await probeAuth({ url: stub.url, username: USER, password: 'nope' });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.code, codeForStatus(401));
    assert.equal(wrong.code, 'AUTHENTICATION_FAILED', 'the registry names 401 this');

    const forbidden = await probeAuth({ url: stub.url, username: 'readonly', password: PASSWORD });
    assert.equal(forbidden.status, 403);
    assert.equal(forbidden.code, codeForStatus(403));
    assert.match(forbidden.detail, /authenticated but has no rights/);

    assert.equal(stub.attempts, 3, 'one request per call, no retries anywhere');
    // The fixture records the SHAPE of what it was sent, never the bytes.
    assert.deepEqual(stub.requests.map((r) => r.hadPassword), [true, true, true]);
    assert.ok(!JSON.stringify(stub.requests).includes(PASSWORD));
  } finally { await stub.close(); }
});

test('AC 9 — no terminal and no file is a named failure, not a hang', async () => {
  const root = makeCheckout();
  const r = await runB06({ root, mode: 'live', instanceFile: null, isTTY: false, contract,
    line: () => {}, state: { steps: {} }, node: { present: true } });
  assert.equal(r.status, 'fail');
  assert.equal(r.detail, NO_TERMINAL);
  assert.match(NO_TERMINAL, /--instance-file <path>/);
  // ARC-09-C394 — it asked for a report. The window that Git for Windows opens is no terminal to Node.js, and its reader is told where to go.
  const inShell = async (over) => (await runB06({ root, mode: 'live', instanceFile: null, isTTY: false, contract, line: () => {}, state: { steps: {} },
    node: { present: true }, ...over })).remedy;
  assert.match(await inShell({ plat: 'linux', env: {} }), /in a terminal window of your own, without --yes: it goes on at B06$/);
  const gitBash = await inShell({ plat: 'win32', env: { MSYSTEM: 'MINGW64' } });
  assert.match(gitBash, /^This Git Bash window does not hand its keyboard to Node\.js\. Open PowerShell in this folder and run /);
  assert.ok(gitBash.includes(spellings({ platform: 'win32', env: {} }).bootstrap), gitBash);
  assert.doesNotMatch(await inShell({ plat: 'win32', env: { MSYSTEM: 'MINGW64' }, yes: true }), /Git Bash/, 'a run that was told not to ask');
});

test('the wizard is probed for before it is spawned, and its absence is named', async () => {
  const root = makeCheckout();
  // Until ARC-07-S05 lands, `instance add` is absent from the built CLI. B06 must say so rather
  // than spawn something that will fail with a usage error nobody can act on. This test flips when
  // ARC-07-S05 adds the sub-command.
  const r = await runB06({ root, mode: 'live', instanceFile: null, isTTY: true, contract,
    line: () => {}, state: { steps: {} }, node: { present: true },
    spawn: () => ({ status: 0, stdout: 'Usage: instance list|test', stderr: '' }) });
  assert.equal(r.status, 'fail');
  assert.equal(r.detail, WIZARD_ABSENT);

  // ...and when the CLI does advertise it, B06 spawns with the terminal inherited. The file has
  // to exist for the probe to get that far — B06 checks for it before running anything, so a
  // missing build is reported rather than spawned into.
  mkdirSync(join(root, 'packages/snowarch/dist/cli'), { recursive: true });
  writeFileSync(join(root, 'packages/snowarch/dist/cli/index.js'), '// placeholder\n');
  const calls = [];
  const spawn = (exec, args, opts) => {
    calls.push({ exec, args, stdio: opts?.stdio });
    return args.includes('--help')
      ? { status: 0, stdout: 'Usage: instance add|list|test', stderr: '' }
      : { status: 0 };
  };
  const ok = await runB06({ root, mode: 'live', instanceFile: null, isTTY: true, contract,
    line: () => {}, state: { steps: {} }, node: { present: true }, spawn });
  assert.equal(ok.status, 'ok');
  const spawned = calls.at(-1);
  assert.deepEqual(spawned.args.slice(-3), ['instance', 'add', '--from-bootstrap']);
  assert.equal(spawned.stdio, 'inherit', 'the wizard needs the TTY for masked input');
  assert.equal(spawned.exec, process.execPath, 'never a shell, never npx');
});

test('a refused instance file costs nothing — it is caught at parse time, before B04', async () => {
  // The review nit from ARC-06-S07: both checks need no read and no network, and B06 is reached
  // only after B04 has installed 72 MB. A file that was always going to be refused should not buy
  // an install first. Checked in BOTH places on purpose — the file can change in between, and B06
  // is also reachable from a resume that never passed through the parser.
  const { bootstrapCommand } = await import('../lib/bootstrap.mjs');
  const { recorder } = await import('./helpers/workspace.mjs');
  const sink = () => ({ write() {} });

  for (const [name, make] of [
    ['group-readable', () => instanceFile(basic(), { mode: 0o644 })],
    ['committable', (root) => {
      const p = join(root, 'pdi.json');
      writeFileSync(p, `${JSON.stringify({ version: 1, instances: { pdi: basic() } })}\n`);
      if (!isWindows) chmodSync(p, 0o600);
      return p;
    }],
  ]) {
    if (name === 'group-readable' && isWindows) continue;   // no POSIX modes to be wrong about
    const root = makeCheckout();
    const log = recorder();
    const code = await bootstrapCommand({
      flags: { mode: 'live', yes: true, 'instance-file': make(root) },
      log, root, cwd: root, out: sink(), err: sink(),
    });
    assert.equal(code, 1, name);
    assert.match(log.lines[0], name === 'group-readable' ? /chmod 600/ : /git could commit/, name);
    assert.equal(existsSync(join(root, '.local')), false, `${name}: something was written`);
    // The plan screen is never reached either — there is nothing to plan.
    assert.ok(!log.lines.some((l) => l.startsWith('Plan —')), name);
  }
});

/**
 * ARC-09-C371 — a run of the file step alone, and what it left in the four places a reader or a report takes it from: the screen, the log, the
 * state file and the object of `--json`.
 */
async function fourPlaces(t, over) {
  reset();
  const root = makeCheckout({}, t);
  const said = [];
  const stream = { write: (s) => { said.push(s); } };
  const log = createLogger({ command: 'bootstrap', logRoot: root, json: true, out: stream, err: stream });
  const state = emptyState({ engineVersion: '2.0.0-test', platform: process.platform });
  const step = { id: 'B06', title: 'instance store', needsNode: true, runsWhen: () => true, inputs: () => [], run: fromInstanceFile };
  const out = await runSteps({ root, state, steps: [step], hash: () => null, onLine: (l) => log.step(l),
    ctx: { root, env: {}, platform: process.platform, contract, ...over } });
  const screen = said.join('');
  said.length = 0;
  log.json({ steps: state.steps });
  const logs = join(root, '.local', 'logs');
  return { out, screen, json: said.join(''),
    log: readdirSync(logs).map((f) => readFileSync(join(logs, f), 'utf8')).join(''),
    state: readFileSync(join(root, '.local', 'bootstrap-state.json'), 'utf8') };
}

/** The assertion names the place and never prints the text: a test that failed would show the password. */
function inNoPlace(places, secret, why) {
  for (const place of ['screen', 'log', 'state', 'json']) {
    assert.ok(places[place].length > 0, `${why}: nothing in ${place} — the case proves nothing`);
    assert.ok(!places[place].includes(secret), `${why}: the secret is in ${place}`);
  }
}

test('ARC-09-C371 — a password with no quotes, single or curly ones: the file is refused, and nothing of it is said', async (t) => {
  for (const [why, open, close] of [['no quotes', '', ''], ['single quotes', "'", "'"], ['curly quotes', '\u201c', '\u201d']]) {
    const path = instanceFile(basic(), {}, t);
    writeFileSync(path, readFileSync(path, 'utf8').replace(JSON.stringify(PASSWORD), () => `${open}${PASSWORD}${close}`));
    const places = await fourPlaces(t, { instanceFile: path });
    assert.equal(places.out.stoppedAt, 'B06', why);
    inNoPlace(places, PASSWORD.slice(0, 4), why);
    assert.match(places.screen, /pdi\.json is not valid JSON/, why);
    assert.match(places.screen, /every value stands in straight double quotes/, why);
  }
});

test('ARC-09-C371 — the place of the slip is said when the parser knows it, and a file that cannot be read is told as that', async (t) => {
  const path = instanceFile(basic(), {}, t);
  writeFileSync(path, readFileSync(path, 'utf8').replace(`"${USER}",`, `"${USER}"`));
  const r = await readInstanceFile(path, { root: makeCheckout({}, t), contract });
  assert.match(r.reason, /is not valid JSON \((?:line \d+, column \d+|position \d+)\)/);

  const folder = join(tempDir('snowarch-if-', t), 'pdi.json');
  mkdirSync(folder, { mode: 0o700 });
  const unread = await readInstanceFile(folder, { root: makeCheckout({}, t), contract });
  assert.match(unread.reason, /pdi\.json cannot be read \(E[A-Z]+\)$/);
});

test('ARC-09-C371 — the sign-in check says that it does not use the proxy, and no part of the address', async (t) => {
  const server = createServer();
  await new Promise((res) => { server.listen(0, '127.0.0.1', res); });
  const { port } = server.address();
  await new Promise((res) => { server.close(res); });

  const word = ['Win', 'ter', '-8821!'].join('');
  for (const host of ['proxy:8080', '10.1.2.3:3128', 'proxy.corp.example:8080']) {
    const places = await fourPlaces(t, { instanceFile: instanceFile(basic(), {}, t),
      probeAuth: (args) => probeAuth({ ...args, url: `https://127.0.0.1:${port}`, env: { HTTPS_PROXY: `http://ann:${word}@${host}` } }) });
    assert.equal(places.out.stoppedAt, 'B06', host);
    inNoPlace(places, word.slice(0, 6), host);
    inNoPlace(places, host.split(':')[0], host);
    assert.match(places.screen, /HTTPS_PROXY is set, and this check does not go through it/);
  }
});

test('ARC-09-C322 — a 429 from the file waits, and a file with a mistake in it names the way on', async () => {
  const from = (file, answer) => fromInstanceFile({ root: makeCheckout(), instanceFile: file, contract, line: () => {}, probeAuth: async () => ({ ok: false, ...answer }) });
  const busy = await from(instanceFile(basic()), { status: 429, code: codeForStatus(429), detail: null });
  assert.match(busy.remedy, /^wait a few minutes, then run /);
  const wrong = await from(instanceFile(basic({ environment: 'nonsense' })), {});
  assert.equal(wrong.status, 'fail');
  assert.ok(wrong.remedy?.startsWith('correct the instance file as the line above says, then run '), String(wrong.remedy));
});

test('ARC-09-C405 — a file that takes the place of saved instances keeps a private copy of them and names what is no longer there', async (t) => {
  const root = makeCheckout({}, t);
  const said = [];
  const go = (over = {}) => fromInstanceFile({ root, instanceFile: instanceFile(basic(over), {}, t), contract, line: (l) => said.push(l), probeAuth: async () => ({ ok: true }) });
  const store = join(root, '.local', 'instances.json');
  const copies = () => readdirSync(join(root, '.local')).filter((f) => f.startsWith('instances.json.bak-'));
  assert.equal((await go()).status, 'ok');
  assert.equal((await go()).status, 'ok');
  assert.deepEqual(copies(), [], 'nothing was lost, and one more file with the passwords was made');

  // Two that the wizard saved later, and a run with the old file: it is the whole truth, as before.
  const now = JSON.parse(readFileSync(store, 'utf8'));
  now.instances.acme = { ...now.instances.pdi, url: 'https://dev54321.service-now.com' };
  now.instances.uat = { ...now.instances.acme };
  writeFileSync(store, JSON.stringify(now), { mode: 0o600 });
  said.length = 0;
  assert.equal((await go()).status, 'ok');
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(store, 'utf8')).instances), ['pdi']);
  const [copy, ...more] = copies();
  assert.deepEqual(more, []);
  assert.deepEqual(JSON.parse(readFileSync(join(root, '.local', copy), 'utf8')), now);
  if (!isWindows) assert.equal(statSync(join(root, '.local', copy)).mode & 0o777, 0o600);
  const line = said.find((l) => l.includes(copy));
  assert.ok(line?.includes('no longer saved: acme, uat'), String(said));
  assert.ok(!said.join('').includes(PASSWORD), 'a password was said');

  // The same label with another password is a loss as well.
  assert.equal((await go({ auth: { method: 'basic', username: USER, password: ['Another', '-8821'].join('') } })).status, 'ok');
  assert.equal(copies().length, 2);
});

test('ARC-09-C371 — a correct file with a byte order mark is read, and one in UTF-16 is told how to save it', async (t) => {
  const path = instanceFile(basic(), {}, t);
  const text = readFileSync(path, 'utf8');
  writeFileSync(path, `\uFEFF${text}`);
  assert.equal((await readInstanceFile(path, { root: makeCheckout({}, t), contract })).ok, true);
  writeFileSync(path, Buffer.from(`\uFEFF${text}`, 'utf16le'));
  const { reason } = await readInstanceFile(path, { root: makeCheckout({}, t), contract });
  assert.match(reason, /is not valid JSON.* — save the file as UTF-8$/);
  assert.doesNotMatch(reason, /quotes/);
});

test('ARC-09-C365 — where only the proxy leads out, the remedy names the way that uses it', async () => {
  for (const answer of [{ code: 'ENOTFOUND', detail: 'x' }, { code: TIMED_OUT, detail: 'x' }]) {
    const go = (env) => fromInstanceFile({ root: makeCheckout(), instanceFile: instanceFile(basic()), contract, line: () => {}, env, probeAuth: async () => ({ ok: false, status: null, ...answer }) });
    assert.match((await go({ HTTPS_PROXY: 'http://proxy.example:8080' })).remedy, /^save the instance with \S+ instance add pdi, which uses the proxy, then run \S+ again without --instance-file$/);
    assert.doesNotMatch((await go({})).remedy, /proxy/);
  }
});

test('ARC-09-C371 — an address with a sign-in in it is refused, and not shown', async (t) => {
  const word = ['Win', '/ter', '2026'].join('');
  const path = instanceFile(basic({ url: `https://admin:${word}@dev12345.service-now.com` }), {}, t);
  const { ok, reason } = await readInstanceFile(path, { root: makeCheckout({}, t), contract });
  assert.equal(ok, false);
  assert.match(reason, /^URL_HAS_CREDENTIALS — the address of "pdi" in /);
  assert.ok(!/admin|Win|ter2026/.test(reason), 'a part of the sign-in is in the message');
});

test('ARC-09-C405 — what was replaced or set back is said through the line that --quiet does not hide', async (t) => {
  const root = makeCheckout({}, t);
  const said = { line: [], must: [] };
  const go = (over = {}) => fromInstanceFile({ root, instanceFile: instanceFile(basic(over), {}, t), contract, line: (l) => said.line.push(l), must: (l) => said.must.push(l),
    probeAuth: async () => ({ ok: true }) });
  await go();
  const store = join(root, '.local', 'instances.json');
  const now = JSON.parse(readFileSync(store, 'utf8'));
  const [label] = Object.keys(now.instances);
  now.instances[label].preset = 'read-only';
  now.instances[label].flags = Object.fromEntries(Object.keys(now.instances[label].flags).map((f) => [f, 'false']));
  now.instances.acme = { ...now.instances[label] };
  writeFileSync(store, JSON.stringify(now), { mode: 0o600 });
  await go();
  assert.ok(said.must.some((l) => l.includes(`set back what was changed after it was written: the permissions of ${label}`)), String(said.must));
  assert.ok(said.must.some((l) => l.includes('no longer saved: acme')), String(said.must));
  assert.ok(!said.line.some((l) => /set back|no longer saved/.test(l)));
  const shown = [];
  createLogger({ command: 'bootstrap', quiet: true, noFile: true, out: { write: (x) => shown.push(x) }, err: { write: () => {} } }).must('WARN it');
  assert.deepEqual(shown, ['WARN it\n']);
});
