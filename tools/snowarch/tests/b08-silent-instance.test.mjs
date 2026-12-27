// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C322 — the last step of an installation and an instance that does not answer.
 *
 * "FAIL B08: timed out after 15 s", with no remedy, was how an install ended when a developer instance had been asleep, although everything was installed.
 * And the step signed in to that instance again and again: twice from the doctor, once more for `instance test`, each time on the user's account.
 *
 * The whole step runs here, through the runner that turns it into an exit code: the real doctor over the real server checks, with a stand-in for what the
 * server package says of the instance it asked, and with a stand-in for the package's command line. Both write down every sign-in.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRegistry } from '../lib/doctor/registry.mjs';
import { runDoctor } from '../lib/doctor/index.mjs';
import { SERVER_CHECK_IDS, serverChecks } from '../lib/doctor/checks/server.mjs';
import { runSteps, stepById } from '../lib/steps/index.mjs';
import { emptyState } from '../lib/state.mjs';
import { productDir } from '../lib/spawn-env.mjs';
import { spellings } from '../lib/text.mjs';
import { makeCheckout } from './helpers/workspace.mjs';
import { tempDir } from './helpers/temp.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
// The step writes the last result into the store in use. With no store in a case's own checkout that is the per-user one, so this file has a home of its own.
const home = tempDir('snowarch-b08-home-');
for (const name of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'XDG_CONFIG_HOME']) process.env[name] = home;

const spell = spellings();
const NEVER = /did not answer in time/;
const NO_ANSWER = 'WARN B08: "pdi" did not answer in time. The installation is complete.';
const OR_PROXY = 'or the proxy did not connect';
/** The Developer Site wakes it, not the instance's own address (`markdown/application-development/accessing_your_pdi.md`). */
const WAKES = 'wakes when you sign in at developer.servicenow.com';
const ADVICE = `If it is a developer instance, it ${WAKES}. Then open it in your browser and sign in, wait for its home page, and run ${spell.cli} instance test pdi.`;
const NOT_STARTED = 'FAIL B08: the server did not finish starting within 165 s on this computer.';

/** What the server package says of the instance it asked: the shapes are held in `packages/snowarch/tests/doctor/silent-instance.test.ts`. */
const said = (label, status, auth, code, over = {}) => ({
  status, detail: `${label}: auth ${auth}`, ...(code ? { code } : {}),
  data: { label, auth, capabilities: {}, lastProbe: { at: '2026-12-24T18:00:00.000Z', auth, write: 'skipped', scripting: 'skipped', cmdb: 'skipped',
    atf: 'skipped', nowAssist: 'skipped', fluent: 'skipped' } }, ...over,
});
const silent = (label) => said(label, 'warn', 'unreachable', 'CONNECTION_TIMEOUT');

/** The step in a checkout of its own. `serverDoctor` replaces the server package's part altogether. */
async function step(t, { labels, probe, serverDoctor = null, store = null }) {
  const root = makeCheckout({}, t);
  mkdirSync(join(root, 'packages/snowarch/dist/cli'), { recursive: true });
  writeFileSync(join(root, 'packages/snowarch/dist/cli/index.js'), '// placeholder\n');
  copyFileSync(join(repoRoot, 'packages/snowarch/dist/contract.json'), join(root, 'packages/snowarch/dist/contract.json'));
  if (store) {
    mkdirSync(join(productDir(root), '.local'), { recursive: true, mode: 0o700 });
    writeFileSync(join(productDir(root), '.local', 'instances.json'), JSON.stringify(store), { mode: 0o600 });
  }
  const signIns = [];
  const lines = [];
  const runServerDoctor = serverDoctor ?? (async (options) => {
    signIns.push(`doctor: ${probe.data.label}`);
    if (probe.data.auth === 'unreachable') options.onWaiting?.(probe.data.label);
    return {
      product: 'snowarch', version: '2.0.0-test', mode: 'configured', summary: {},
      instances: labels.map((label) => ({ label, environment: 'pdi', preset: 'read-only', status: 'loaded' })),
      checks: SERVER_CHECK_IDS.map((id) => ({ id, title: `t-${id}`, fixable: false,
        ...(id === 'SV-04' ? probe : { status: 'ok', detail: 'fine', data: id === 'SV-05' ? { toolCount: 5, initializeMs: 100 } : {} }) })),
    };
  });
  const registry = createRegistry(serverChecks().map((check) => ({ ...check,
    run: (ctx) => check.run(Object.assign(ctx, {
      serverAvailability: { state: 'ready', entry: join(root, 'x'), packageDir: 'packages/snowarch' },
      importServer: async () => ({ runServerDoctor }),
      licence: { state: 'ok' },
    })) })));
  const config = JSON.parse(readFileSync(join(root, 'engine.config.json'), 'utf8'));
  config.mcp.packageDir = join(repoRoot, 'packages', 'snowarch');

  const result = await runSteps({
    root, steps: [stepById('B08')], save: () => {}, hash: () => 'the inputs', onLine: (line) => lines.push(line),
    state: emptyState({ engineVersion: '2.0.0-test', node: process.versions.node }),
    ctx: {
      root, config, env: process.env, platform: process.platform, mode: 'live', licence: { state: 'ok' }, log: { debug: () => {} },
      runDoctor: (options) => runDoctor({ ...options, registry }),
      runCli: (_node, [, ...words]) => {
        if (words.includes('--help')) return { stdout: 'Usage: instance list|test', stderr: '' };
        if (words[1] === 'list') return { stdout: JSON.stringify({ instances: labels.map((label) => ({ label })) }), stderr: '' };
        signIns.push(`instance test: ${words[2]}`);
        return { stdout: '{"auth":"ok"}', stderr: '' };
      },
    },
  });
  return { root, code: result.code, status: result.state.steps.B08.status, lines, text: lines.join('\n'), signIns };
}

test('an instance that did not answer: a warning that says what to do, exit 0, and one sign-in', async (t) => {
  const r = await step(t, { labels: ['pdi'], probe: silent('pdi') });
  assert.equal(r.code, 0, r.text);
  assert.equal(r.status, 'warn');
  assert.ok(r.lines.includes(`${NO_ANSWER} ${ADVICE}`), r.text);
  assert.ok(r.lines.includes('Still waiting for "pdi" to answer (a developer instance that was asleep needs a minute or two).'), r.text);
  assert.doesNotMatch(r.text, /FAIL|Remedy/);
  assert.deepEqual(r.signIns, ['doctor: pdi']);
});

test('a web page in place of an answer, and silence behind a proxy: the same advice, and the proxy is named', async (t) => {
  for (const [code, line] of [['INSTANCE_SENT_WEB_PAGE', NO_ANSWER], ['PROXY_UNREACHABLE', NO_ANSWER.replace('in time.', `in time, ${OR_PROXY}.`)]]) {
    const r = await step(t, { labels: ['pdi'], probe: said('pdi', 'warn', 'unreachable', code) });
    assert.deepEqual([r.code, r.status], [0, 'warn'], `${code}: ${r.text}`);
    assert.ok(r.lines.includes(`${line} ${ADVICE}`), `${code}: ${r.text}`);
    assert.doesNotMatch(r.text, /FAIL|Remedy/, code);
    assert.deepEqual(r.signIns, ['doctor: pdi'], code);
  }
});

test('no remedy reaches the reader with a place in it that nobody filled, or that points at a message which is not there', async (t) => {
  const pointer = `Remedy: run ${spell.cli} instance test pdi: it says what is wrong and what to do.`;
  for (const code of ['DNS_FAILURE', 'TLS_CA_UNTRUSTED', 'NETWORK_ERROR']) {
    const r = await step(t, { labels: ['pdi'], probe: said('pdi', 'warn', 'unreachable', code) });
    assert.ok(r.lines.includes(pointer), `${code}: ${r.text}`);
    assert.doesNotMatch(r.text, /<[^<>]+>/, code);
  }
  const refused = await step(t, { labels: ['pdi'], probe: said('pdi', 'fail', 'auth failed', 'AUTHENTICATION_FAILED') });
  assert.match(refused.text, /^Remedy: .*instance test pdi and, if it fails, .* instance set-credentials pdi\b/m);
  assert.doesNotMatch(refused.text, /<[^<>]+>/);
});

test('two instances: the one that did not answer is not asked again, the other one is asked once', async (t) => {
  const r = await step(t, { labels: ['work', 'pdi'], probe: silent('pdi') });
  assert.equal(r.code, 0, r.text);
  assert.deepEqual(r.signIns, ['doctor: pdi', 'instance test: work']);
});

test('instances that answer are tested as before, and the step ends ok', async (t) => {
  const r = await step(t, { labels: ['work', 'pdi'], probe: said('pdi', 'ok', 'ok') });
  assert.deepEqual([r.code, r.status], [0, 'ok'], r.text);
  assert.doesNotMatch(r.text, /WARN|Still waiting/);
  assert.deepEqual(r.signIns, ['doctor: pdi', 'instance test: work', 'instance test: pdi']);
});

test('every other warning is printed in its own words, and none of them says that the instance did not answer in time', async (t) => {
  const cases = [
    ['a missing role', said('pdi', 'warn', 'role missing', 'INSUFFICIENT_PRIVILEGES'), /^Remedy: The credentials are valid but the account lacks a role/m, 2],
    ['an HTTP error', said('pdi', 'warn', 'error', 'REQUEST_FAILED'), /^Remedy: ./m, 2],
    ['a refused connection', said('pdi', 'warn', 'unreachable', 'CONNECTION_REFUSED'), /^Remedy: `pdi` refused the connection/m, 1],
    ['a name that does not resolve', said('pdi', 'warn', 'unreachable', 'DNS_FAILURE'), /^Remedy: run .* instance test pdi/m, 1],
    ['one capability that failed', said('pdi', 'warn', 'ok', null, { detail: 'pdi: auth ok · atf unreachable' }), null, 2],
  ];
  for (const [what, probe, remedy, signIns] of cases) {
    const r = await step(t, { labels: ['pdi'], probe });
    assert.deepEqual([r.code, r.status], [0, 'warn'], `${what}: ${r.text}`);
    assert.ok(r.lines.includes(`WARN B08: ${probe.detail}`), `${what}: ${r.text}`);
    if (remedy) assert.match(r.text, remedy, what); else assert.doesNotMatch(r.text, /Remedy/, what);
    assert.doesNotMatch(r.text, NEVER, what);
    assert.equal(r.signIns.length, signIns, `${what}: ${r.signIns.join(', ')}`);
  }
});

test('a refused sign-in is a failure as before, and nothing signs in again after it', async (t) => {
  const probe = said('pdi', 'fail', 'auth failed', 'AUTHENTICATION_FAILED');
  const r = await step(t, { labels: ['pdi'], probe });
  assert.notEqual(r.code, 0);
  assert.ok(r.lines.includes(`FAIL B08: ${probe.detail}`), r.text);
  assert.deepEqual(r.signIns, ['doctor: pdi']);
});

test('a server that never finishes starting: one failure with the time it was given, a remedy that resumes, and no sign-in', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const run = step(t, { labels: ['pdi'], serverDoctor: () => new Promise(() => {}) });
  let ended = false;
  void run.finally(() => { ended = true; });
  for (let second = 0; second < 300 && !ended; second += 1) {
    t.mock.timers.tick(1_000);
    await new Promise((next) => { setImmediate(next); });
  }
  const r = await run;
  assert.notEqual(r.code, 0);
  assert.ok(r.lines.includes(NOT_STARTED), r.text);
  assert.ok(r.lines.includes(`Remedy: Run ${spell.bootstrap} again; it continues at B08.`), r.text);
  assert.deepEqual(r.signIns, []);
});

test('the last result of the silent instance is stored, and nothing else of the store changes', async (t) => {
  const flags = { WRITE_ENABLED: 'false', CMDB_WRITE_ENABLED: 'false', SCRIPTING_ENABLED: 'false', ATF_ENABLED: 'false', NOW_ASSIST_ENABLED: 'false',
    FLUENT_ENABLED: 'false' };
  const entry = (host) => ({ url: `https://${host}.service-now.com`, environment: 'pdi',
    auth: { method: 'basic', username: 'fixture.user', password: ['pw', '42'].join('-') }, preset: 'read-only', flags, toolPackage: 'full', maxRecords: 100,
    prodWriteAck: false });
  const store = { version: 1, defaultInstance: 'pdi', instances: { work: entry('dev11111'), pdi: entry('dev22222') } };
  const probe = silent('pdi');
  const r = await step(t, { labels: ['work', 'pdi'], probe, store });
  assert.equal(r.code, 0, r.text);
  const after = JSON.parse(readFileSync(join(productDir(r.root), '.local', 'instances.json'), 'utf8'));
  assert.deepEqual(after.instances.pdi.lastProbe, probe.data.lastProbe);
  delete after.instances.pdi.lastProbe;
  assert.deepEqual(after, store);
});

test('the install guides and their pages explain both messages, under the one that 2.2.6 and 2.2.7 print', () => {
  const read = (rel) => readFileSync(join(repoRoot, rel), 'utf8');
  for (const [md, page] of [['docs/INSTALL-WINDOWS.md', 'docs/AI-Architect-Windows-Install-Guide.html'],
    ['docs/INSTALL-MACOS.md', 'docs/AI-Architect-macOS-Install-Guide.html']]) {
    const lines = read(md).split(/\r?\n/);
    const old = lines.findIndex((line) => line.startsWith('| `FAIL B08: timed out after 15 s`'));
    assert.ok(old > 0, `${md} lost the message of the versions that are in use`);
    assert.ok(lines[old + 1].startsWith(`| \`${NO_ANSWER}\` |`), `${md}: ${lines[old + 1]}`);
    assert.ok(lines[old + 1].includes(OR_PROXY), `${md} does not say what the message means behind a proxy`);
    assert.ok(lines[old + 1].includes(WAKES), `${md} does not say what wakes a developer instance`);
    assert.ok(lines[old + 2].startsWith(`| \`${NOT_STARTED}\` |`), `${md}: ${lines[old + 2]}`);
    const html = read(page);
    assert.equal(html.split(OR_PROXY).length - 1, 1, `${page} does not say what the message means behind a proxy`);
    assert.equal(html.split(WAKES).length - 1, 1, `${page} does not say what wakes a developer instance`);
    const [, block] = /"step-6": \[([^\]]*)\]/.exec(html);
    const ids = JSON.parse(`[${block}]`);
    assert.deepEqual(ids.slice(ids.indexOf('b08-timeout'), ids.indexOf('b08-timeout') + 3), ['b08-timeout', 'b08-no-answer', 'b08-start'], page);
  }
});
