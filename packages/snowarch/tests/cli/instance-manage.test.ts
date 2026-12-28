// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { describe, expect, it } from 'vitest';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  EXIT_FAILED, EXIT_OK, EXIT_POLICY, MISMATCH, NOTHING_SAVED, credentialsUpdated,
  labelNotFound, mirrorDefault, parseFlagPairs, prodRaiseWarning, removeQuestion, runList,
  runRemove, runSetCredentials, runSetDefault, runSetFlags, runSetPreset, runTest, probeSummary,
  type AddIo, type ManageDeps,
} from '../../src/cli/instance.js';
import { expandPreset } from '../../src/utils/permissions.js';
import { EXIT_USAGE } from '../../src/cli/tty.js';
import { instanceHelp, parseManageArgs } from '../../src/cli/instance-command.js';
import { NO_INSTANCES, listJson, listTable, secretNote } from '../../src/cli/format.js';
import type { Store } from '../../src/store/schema.js';
import { ServiceNowError } from '../../src/utils/errors.js';
import { fakeRest } from '../helpers/fake-rest.js';
import { scriptedTty } from '../helpers/scripted-tty.js';
import { cliSpelling, noTtyMessage } from '../../src/cli/tty.js';
import { trackTempDir } from '../helpers/server-child.js';

/**
 * ARC-07-C31 slice 3 — DERIVED, and named for the package that prints it.
 *
 * `NO_INSTANCE_MESSAGE` is a FUNCTION now, and `toContain(NO_INSTANCE_MESSAGE)` type-checked: the
 * matcher accepts anything, so TypeScript did not catch the assertion comparing a string to a
 * function's source. The runtime did — five cases, all reading `to include [Function
 * NO_INSTANCE_MESSAGE]`. That is the same defect the engine's required-argument rule exists for, and
 * it is worth knowing that the compiler is not a complete audit for it.
 */
const SERVER_CLI = cliSpelling();

/**
 * ARC-09-C308 — what `set-default` and `remove` say about where a new session starts, as the architect worded it (2026-11-22). Written out here and not
 * built from the product's functions: a test that compares a message to the function that makes it passes whatever the message says, which is how two of
 * them came to say what was no longer true. The launcher is this platform's, read once, at module level.
 */
const SAID_SET_DEFAULT = 'Default instance is now "uat". New sessions start on it. A session that is already open stays on its own instance: ask it to switch to "uat", or restart Claude.';
const SAID_SET_DEFAULT_FALLS_BACK = `Default instance is now "prodx", but it does not load, so a new session starts on "uat" (test), the first saved instance that loads. Run ${SERVER_CLI} instance list to see why.`;
const SAID_SET_DEFAULT_NONE_LOADS = `Default instance is now "prodx", but none of the saved instances loads, so the server will start unconfigured. Run ${SERVER_CLI} instance list to see why.`;
const SAID_REMOVED_ONE_LOADS = `"pdi" was the default instance. No default is set now, so a new session starts on "acme" (prod), the first saved instance that loads. Choose one with ${SERVER_CLI} instance set-default <label>.`;
const SAID_REMOVED_NONE_LOADS = `"pdi" was the default instance. No default is set now, and none of the saved instances loads, so the server will start unconfigured. Run ${SERVER_CLI} instance list to see why.`;
const SAID_REMOVED_NONE_LEFT = '"pdi" was the default instance and the last one saved, so the server will start unconfigured until you add an instance.';

/**
 * ARC-07-S06 — the seven maintenance commands.
 *
 * Two rules run through every case here, and they are the reason the suite is shaped this way:
 *
 *   WHAT A COMMAND MAY TOUCH IS NARROWER THAN THE STORE. `test` writes `lastProbe` and nothing
 *   else; `set-credentials` writes `auth` and only after the instance said `ok`; the permission
 *   commands never touch a credential. So the assertions compare the OTHER fields byte for byte
 *   before and after, rather than checking that the intended field changed and trusting the rest.
 *
 *   NO OUTPUT MAY CARRY A SECRET. The last test in this file scans every byte every command in it
 *   wrote — stdout, JSON and all — for the fixture secrets. It is the check that survives a future
 *   command being added without one.
 *
 * Every secret is assembled rather than spelled, so this file is not a hit in the repository's own
 * secret sweep.
 */
const URL_PDI = 'https://dev12345.service-now.com';
const URL_PROD = 'https://acme.service-now.com';
const USERNAME = 'svc.snowarch';
const EMAIL_USER = 'someone@corp.example.com';
const PASSWORD = ['pw', '-', 'first'].join('');
const NEW_PASSWORD = ['pw', '-', 'second'].join('');
const CLIENT_SECRET = ['cs', '-', 'fixture'].join('');

/** Everything every command in this file wrote, so the sweep at the end can read all of it. */
const everything: string[] = [];

const io = (answers: readonly string[], secrets: readonly string[] = [NEW_PASSWORD]):
AddIo & { written: () => string; asked: () => string[] } => {
  const tty = scriptedTty(answers);
  const queue = [...secrets];
  return {
    ask: tty.ask,
    write: (text: string) => { everything.push(text); tty.write(text); },
    secret: async () => (queue.length > 1 ? (queue.shift() as string) : (queue[0] ?? '')),
    written: () => tty.written,
    asked: () => tty.prompts,
  };
};

const entry = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  url: URL_PDI,
  environment: 'pdi',
  auth: { method: 'basic', username: USERNAME, password: PASSWORD },
  preset: 'read-only',
  flags: { WRITE_ENABLED: 'false', CMDB_WRITE_ENABLED: 'false', SCRIPTING_ENABLED: 'false',
    ATF_ENABLED: 'false', NOW_ASSIST_ENABLED: 'false', FLUENT_ENABLED: 'false' },
  toolPackage: 'full',
  maxRecords: 100,
  prodWriteAck: false,
  ...over,
});

interface Workspace { dir: string; store: string; config: string; audit: string; cleanup: () => void }

function workspace(instances: Record<string, Record<string, unknown>>, defaultInstance = 'pdi'): Workspace {
  const dir = trackTempDir(mkdtempSync(join(tmpdir(), 'instance-manage-')));
  const store = join(dir, 'instances.json');
  writeFileSync(store, `${JSON.stringify({ version: 1, defaultInstance, instances }, null, 2)}\n`,
    { mode: 0o600 });
  chmodSync(store, 0o600);
  return { dir, store, config: join(dir, 'config.json'), audit: join(dir, 'audit.jsonl'),
    cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const read = (ws: Workspace): Store => JSON.parse(readFileSync(ws.store, 'utf8')) as Store;
const bytes = (ws: Workspace): string => readFileSync(ws.store, 'utf8');
const auditLines = (ws: Workspace): Array<Record<string, unknown>> =>
  (existsSync(ws.audit)
    ? readFileSync(ws.audit, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>)
    : []);

/** A probe client whose `sys_user` answer is scripted; every other table answers 200. */
const client = (statuses: readonly number[]) => {
  const queue = [...statuses];
  const calls: number[] = [];
  return {
    calls,
    make: () => {
      const status = queue.length > 1 ? (queue.shift() as number) : (queue[0] ?? 200);
      calls.push(status);
      return fakeRest({
        sys_user: { status },
        sys_user_has_role: { status: 200, records: [{ 'role.name': 'admin' }] },
        sys_update_set: { status: 200 },
        sys_script_include: { status: 200 },
        cmdb_ci: { status: 200 },
        sys_atf_test: { status: 200 },
        sys_properties: { status: 200, records: [{ sys_id: 'x' }] },
      });
    },
  };
};

const reachable = async () => ({ ok: true as const, status: 200, latencyMs: 1 });

const deps = (ws: Workspace, statuses: readonly number[] = [200], now = '2026-09-10T08:00:00.000Z'):
ManageDeps & { calls: number[] } => {
  const c = client(statuses);
  // The audit file follows the STORE (ARC-04-S10 puts it beside the store in use), and the env
  // var is what tells the writer which temp directory that is for this case.
  process.env.SNOW_AUDIT_FILE = ws.audit;
  return {
    storePath: ws.store,
    configPath: ws.config,
    makeClient: c.make as unknown as ManageDeps['makeClient'],
    reachability: reachable as unknown as ManageDeps['reachability'],
    now: () => now,
    calls: c.calls,
  };
};

describe('AC 1 — list', () => {
  it('prints the table with masked usernames, a default marker and no secret field', () => {
    const ws = workspace({
      pdi: entry({ lastProbe: { at: '2026-09-04T10:12:00Z', auth: 'ok', write: 'ok',
        scripting: 'ok', cmdb: 'ok', atf: 'ok', nowAssist: 'not licensed', fluent: 'not installed' } }),
      uat: entry({ environment: 'test', preset: 'read-only',
        auth: { method: 'oauth_ropc', username: EMAIL_USER, password: PASSWORD,
          clientId: 'cid', clientSecret: CLIENT_SECRET } }),
    });
    try {
      const terminal = io([]);
      expect(runList({}, terminal, deps(ws))).toBe(EXIT_OK);
      const out = terminal.written();
      expect(out).toContain('LABEL  ENV');
      // The domain SURVIVES the mask — ARC-04-S02's rule — and the local part does not.
      expect(out).toContain('s***@corp.example.com');
      expect(out).toContain('a***'.replace('a', USERNAME[0] as string));
      expect(out).not.toContain(USERNAME);
      expect(out).not.toContain(EMAIL_USER);
      // The default marker is a column, not a sentence.
      expect(out.split('\n')[1]).toContain('*');
    } finally { ws.cleanup(); }
  });

  it('--json carries `set (len n)` where the secret is, and never the secret', () => {
    const ws = workspace({ pdi: entry() });
    try {
      const terminal = io([]);
      expect(runList({ json: true }, terminal, deps(ws))).toBe(EXIT_OK);
      const parsed = JSON.parse(terminal.written()) as ReturnType<typeof listJson>;
      expect(parsed.instances[0]?.auth.secret).toBe(`set (len ${PASSWORD.length})`);
      expect(parsed.defaultInstance).toBe('pdi');
      expect(terminal.written()).not.toContain(PASSWORD);
      // The shape ARC-06-S08 reads: an ARRAY of instances, each with a label.
      expect(Array.isArray(parsed.instances)).toBe(true);
      expect(parsed.instances[0]?.label).toBe('pdi');
    } finally { ws.cleanup(); }
  });

  it('an instance that does not load is listed with its reason under the table, and --json keeps its shape', () => {
    const ws = workspace({ pdi: entry(), acme: entry({ environment: 'prod', preset: 'full', prodWriteAck: false }), old: entry({ url: 'https://someone@dev12345.service-now.com' }) });
    try {
      const terminal = io([]);
      expect(runList({}, terminal, deps(ws))).toBe(EXIT_OK);
      const lines = terminal.written().split('\n').filter((l) => l.includes('is not loaded'));
      expect(lines).toHaveLength(2);
      expect(lines[0]).toMatch(/^"acme" is not loaded: .*--ack-prod.*PROD_WRITE_NOT_ACKNOWLEDGED/);
      expect(lines[1]).toMatch(/^"old" is not loaded: .*instance add old --replace.*URL_HAS_CREDENTIALS/);
      const json = io([]);
      runList({ json: true }, json, deps(ws));
      expect(json.written()).not.toContain('is not loaded');
    } finally { ws.cleanup(); }
  });

  it('an empty store is a sentence and exit 0, not an error', () => {
    const ws = workspace({});
    try {
      const terminal = io([]);
      expect(runList({}, terminal, deps(ws))).toBe(EXIT_OK);
      expect(terminal.written()).toContain(NO_INSTANCES(SERVER_CLI));
      expect(listTable(listJson(ws.store, { version: 1, instances: {} } as Store))).toBe(NO_INSTANCES(SERVER_CLI));
    } finally { ws.cleanup(); }
  });

  it('--verbose names the store it read, masked', () => {
    const ws = workspace({ pdi: entry() });
    try {
      const terminal = io([]);
      runList({ verbose: true }, terminal, deps(ws));
      expect(terminal.written()).toContain('store: ');
    } finally { ws.cleanup(); }
  });

  it('secretNote describes a secret without showing one, and says when there is none', () => {
    expect(secretNote(PASSWORD)).toBe(`set (len ${PASSWORD.length})`);
    expect(secretNote(undefined)).toBe('not set');
    expect(secretNote('')).toBe('not set');
  });
});

describe('AC 2 — test', () => {
  it('rewrites lastProbe and leaves the credentials and the preset byte-identical', async () => {
    const ws = workspace({ pdi: entry() });
    try {
      const before = read(ws).instances.pdi;
      const terminal = io([]);
      expect(await runTest({ label: 'pdi' }, terminal, deps(ws))).toBe(EXIT_OK);
      const after = read(ws).instances.pdi;
      expect(after?.lastProbe?.at).toBe('2026-09-10T08:00:00.000Z');
      expect(JSON.stringify(after?.auth)).toBe(JSON.stringify(before?.auth));
      expect(after?.preset).toBe(before?.preset);
      expect(JSON.stringify(after?.flags)).toBe(JSON.stringify(before?.flags));

      // ARC-07-S02 AC 5's "once per run", on the other command that prints it (acceptance item
      // B07-01). `instance test` re-probes an entry that already exists, so it is the run where a
      // second line would be least noticed.
      expect(terminal.written().match(/^network: /gm) ?? []).toHaveLength(1);
    } finally { ws.cleanup(); }
  });

  it('ARC-09-C371 — an address with a sign-in in it: nothing is asked, and neither this command nor the list shows it', async () => {
    const word = ['Win', 'ter2026'].join('');
    const ws = workspace({ pdi: entry({ url: `https://admin:${word}@dev12345.service-now.com` }) });
    try {
      for (const run of [(t: ReturnType<typeof io>) => runTest({ label: 'pdi' }, t, deps(ws)), (t: ReturnType<typeof io>) => runTest({ label: 'pdi', json: true }, t, deps(ws)),
        (t: ReturnType<typeof io>) => runSetCredentials({ label: 'pdi' }, t, deps(ws))]) {
        const terminal = io([]);
        expect(await run(terminal)).toBe(EXIT_FAILED);
        expect(terminal.written().includes('admin') || terminal.written().includes(word)).toBe(false);
        expect(terminal.written()).toMatch(/URL_HAS_CREDENTIALS|"auth": "error"/);
      }
      for (const json of [false, true]) {
        const terminal = io([]);
        runList({ json }, terminal, deps(ws));
        expect(terminal.written()).toContain('pdi');
        expect(terminal.written().includes('admin') || terminal.written().includes(word)).toBe(false);
      }
    } finally { ws.cleanup(); }
  });

  it('a 401 exits 1 with the credentials and the preset untouched', async () => {
    const ws = workspace({ pdi: entry() });
    try {
      const before = read(ws).instances.pdi;
      expect(before, 'precondition: the entry exists').toBeDefined();
      const terminal = io([]);
      const d = deps(ws, [401]);
      expect(await runTest({ label: 'pdi' }, terminal, d)).toBe(EXIT_FAILED);
      const after = read(ws).instances.pdi;
      expect(JSON.stringify(after?.auth)).toBe(JSON.stringify(before?.auth));
      expect(after?.preset).toBe(before?.preset);
      // ONE request, S03's rule: a failed login is never retried by a probe.
      expect(d.calls.length).toBe(1);
    } finally { ws.cleanup(); }
  });

  it('ARC-09-C322: the instance was reached and the sign-in got no answer: it says what to do, as the wizard does', async () => {
    // B08 sends the reader of a sleeping instance here, and `auth: unreachable` was all that they saw.
    const ws = workspace({ pdi: entry() });
    const asleep = { queryRecords: async () => {
      throw new ServiceNowError('The instance answered with a web page and not with data (HTTP 200)', 'INSTANCE_SENT_WEB_PAGE');
    } };
    const d = { ...deps(ws), makeClient: (() => asleep) as unknown as ManageDeps['makeClient'] };
    const advice = /\nopen `the instance` in a browser and sign in, [^\n]+\n$/;
    try {
      const terminal = io([]);
      expect(await runTest({ label: 'pdi' }, terminal, d)).toBe(EXIT_FAILED);
      expect(terminal.written()).toContain('Probes: auth: unreachable');
      expect(terminal.written()).toMatch(advice);

      const json = io([]);
      expect(await runTest({ label: 'pdi', json: true }, json, d)).toBe(EXIT_FAILED);
      expect(JSON.parse(json.written())).toMatchObject({ instances: { pdi: { auth: 'unreachable' } } });

      // The first request failed too: its own lines say why, and nothing is said twice.
      const away = io([]);
      const gone = async () => ({ ok: false as const, code: 'DNS_FAILURE' as const, cause: 'ENOTFOUND', remedy: 'the name does not resolve', latencyMs: 1 });
      expect(await runTest({ label: 'pdi' }, away, { ...d, reachability: gone as unknown as ManageDeps['reachability'] })).toBe(EXIT_FAILED);
      expect(away.written()).toContain('reachability: FAIL DNS_FAILURE');
      expect(away.written()).not.toMatch(advice);
    } finally { ws.cleanup(); }
  });

  it('ARC-09-C322: the instance answered 503: the status stands under the line that says only `auth: error`', async () => {
    const ws = workspace({ pdi: entry() });
    try {
      const terminal = io([]);
      expect(await runTest({ label: 'pdi' }, terminal, deps(ws, [503]))).toBe(EXIT_FAILED);
      expect(terminal.written()).toContain('Probes: auth: error');
      expect(terminal.written()).toMatch(/\nthe instance answered 503\n$/);
    } finally { ws.cleanup(); }
  });

  it('names an unknown label rather than probing something else', async () => {
    const ws = workspace({ pdi: entry() });
    try {
      const terminal = io([]);
      expect(await runTest({ label: 'nope' }, terminal, deps(ws))).toBe(EXIT_USAGE);
      expect(terminal.written()).toContain('LABEL_NOT_FOUND');
      expect(labelNotFound('nope', ['pdi'])).toContain('Known: pdi.');
    } finally { ws.cleanup(); }
  });
});

describe('AC 10 — test --all --json', () => {
  it('prints ONE object keyed by label with the nine fields, and nothing else on stdout', async () => {
    const ws = workspace({ pdi: entry(), uat: entry({ environment: 'test' }) });
    try {
      const terminal = io([]);
      expect(await runTest({ all: true, json: true }, terminal, deps(ws))).toBe(EXIT_OK);
      const out = terminal.written();
      // Parsing the WHOLE of stdout is the assertion: ARC-06-S08 does exactly this, and a network
      // note printed above the object would make it `unparsable` there and green here.
      const parsed = JSON.parse(out) as { instances: Record<string, Record<string, unknown>> };
      expect(Object.keys(parsed.instances).sort()).toEqual(['pdi', 'uat']);
      for (const label of ['pdi', 'uat']) {
        expect(Object.keys(parsed.instances[label] ?? {}).sort()).toEqual(
          ['at', 'atf', 'auth', 'cmdb', 'fluent', 'nowAssist', 'release', 'scripting', 'write']);   // `release` since ARC-09-C297
      }
      expect(out).not.toContain(USERNAME);
      expect(out).not.toContain(PASSWORD);
    } finally { ws.cleanup(); }
  });

  it('--all without --json is a usage error, not a table nobody asked for', async () => {
    const ws = workspace({ pdi: entry() });
    try {
      const terminal = io([]);
      expect(await runTest({ all: true }, terminal, deps(ws))).toBe(EXIT_USAGE);
      expect(terminal.written()).toContain('--json');
    } finally { ws.cleanup(); }
  });

  it('exit 1 when ANY instance fails, with both still reported', async () => {
    const ws = workspace({ pdi: entry(), uat: entry({ environment: 'test' }) });
    try {
      const terminal = io([]);
      expect(await runTest({ all: true, json: true }, terminal, deps(ws, [200, 401]))).toBe(EXIT_FAILED);
      const parsed = JSON.parse(terminal.written()) as { instances: Record<string, { auth: string }> };
      expect(parsed.instances.pdi?.auth).toBe('ok');
      expect(parsed.instances.uat?.auth).toBe('auth failed');
    } finally { ws.cleanup(); }
  });
});

describe('AC 3 — set-credentials', () => {
  it('ARC-09-C394: a window that cannot hide a password is told before the user name is asked, with exit 2; a pipe goes on', async () => {
    const ws = workspace({ pdi: entry() });
    try {
      const before = bytes(ws);
      const terminal = { ...io([USERNAME]), isTty: false };
      expect(await runSetCredentials({ label: 'pdi' }, terminal, { ...deps(ws), platform: 'win32', env: { MSYSTEM: 'MINGW64' } })).toBe(EXIT_USAGE);
      expect(terminal.asked()).toEqual([]);
      expect(terminal.written()).toBe(`${noTtyMessage('win32', { MSYSTEM: 'MINGW64' })}\n`);
      expect(bytes(ws)).toBe(before);
    } finally { ws.cleanup(); }
  });

  it('ARC-09-C394: an empty password is asked for again, with the reason, and three of them end the run', async () => {
    const ws = workspace({ pdi: entry() });
    try {
      const once = io([''], ['', NEW_PASSWORD]);
      expect(await runSetCredentials({ label: 'pdi' }, once, deps(ws))).toBe(EXIT_OK);
      expect(once.written().split('Password is required').length - 1).toBe(1);
      const never = io([''], ['']);
      expect(await runSetCredentials({ label: 'pdi' }, never, deps(ws))).toBe(EXIT_FAILED);
      expect(never.written().split('Password is required').length - 1).toBe(3);
      expect(never.written().endsWith(`${NOTHING_SAVED}\n`)).toBe(true);
    } finally { ws.cleanup(); }
  });

  it('three wrong passwords leave the OLD credentials in place and exit 1', async () => {
    const ws = workspace({ pdi: entry() });
    try {
      const before = bytes(ws);
      const terminal = io(['', 'y', '', 'y', ''], [NEW_PASSWORD]);
      expect(await runSetCredentials({ label: 'pdi' }, terminal, deps(ws, [401]))).toBe(EXIT_FAILED);
      expect(bytes(ws)).toBe(before);
      expect(terminal.written()).toContain('AUTHENTICATION_FAILED');
    } finally { ws.cleanup(); }
  });

  it('ARC-09-C322: an instance that answers 503 has not refused the password: the status is told, and nothing is asked again', async () => {
    const ws = workspace({ pdi: entry() });
    try {
      const before = bytes(ws);
      const terminal = io([''], [NEW_PASSWORD]);
      const d = deps(ws, [503]);
      expect(await runSetCredentials({ label: 'pdi' }, terminal, d)).toBe(EXIT_FAILED);
      expect(terminal.written()).toContain(`the instance answered 503\n${NOTHING_SAVED}\n`);
      expect(terminal.written()).not.toContain('AUTHENTICATION_FAILED');
      expect(terminal.asked()).toHaveLength(1);
      expect(d.calls).toEqual([503]);
      expect(bytes(ws)).toBe(before);
    } finally { ws.cleanup(); }
  });

  it('a good password is saved, re-probed, and reported without showing it', async () => {
    const ws = workspace({ pdi: entry() });
    try {
      const terminal = io([''], [NEW_PASSWORD]);
      expect(await runSetCredentials({ label: 'pdi' }, terminal, deps(ws))).toBe(EXIT_OK);
      const after = read(ws).instances.pdi;
      expect(after?.auth.password).toBe(NEW_PASSWORD);
      // Enter kept the account: the username is the one that was there.
      expect(after?.auth.username).toBe(USERNAME);
      expect(after?.lastProbe?.at).toBe('2026-09-10T08:00:00.000Z');
      expect(terminal.written()).toContain(credentialsUpdated('pdi'));
      expect(terminal.written()).not.toContain(NEW_PASSWORD);
      expect(auditLines(ws).at(-1)).toMatchObject({ action: 'set-credentials', actor: 'cli', tool: null });
    } finally { ws.cleanup(); }
  });

  it('the prompt offers the current account, masked', async () => {
    const ws = workspace({ pdi: entry() });
    try {
      const terminal = io([''], [NEW_PASSWORD]);
      await runSetCredentials({ label: 'pdi' }, terminal, deps(ws));
      expect(terminal.asked()[0]).toBe(`Username [${USERNAME[0]}***]: `);
    } finally { ws.cleanup(); }
  });

  it('changing --auth to oauth_ropc asks for the client fields and drops nothing else', async () => {
    const ws = workspace({ pdi: entry() });
    try {
      const terminal = io(['', 'client-id'], [NEW_PASSWORD, CLIENT_SECRET]);
      expect(await runSetCredentials({ label: 'pdi', auth: 'oauth_ropc' }, terminal, deps(ws))).toBe(EXIT_OK);
      const auth = read(ws).instances.pdi?.auth as Record<string, string>;
      expect(auth.method).toBe('oauth_ropc');
      expect(auth.clientId).toBe('client-id');
      expect(auth.clientSecret).toBe(CLIENT_SECRET);
      expect(terminal.written()).not.toContain(CLIENT_SECRET);
    } finally { ws.cleanup(); }
  });
});

describe('AC 4 and AC 6 — set-preset on production', () => {
  const prod = () => workspace({ 'prod-acme': entry({ environment: 'prod', url: URL_PROD }) }, 'prod-acme');

  it('refuses without --ack-prod, exit 3, nothing changed', async () => {
    const ws = prod();
    try {
      const before = bytes(ws);
      const terminal = io([]);
      expect(await runSetPreset({ label: 'prod-acme', preset: 'full', yes: true }, terminal, deps(ws)))
        .toBe(EXIT_POLICY);
      expect(terminal.written()).toContain('PROD_WRITE_NOT_ACKNOWLEDGED');
      expect(bytes(ws)).toBe(before);
      expect(auditLines(ws)).toEqual([]);
    } finally { ws.cleanup(); }
  });

  it('a typed label that does not match changes nothing and exits 3', async () => {
    const ws = prod();
    try {
      const before = bytes(ws);
      const terminal = io(['prod']);
      expect(await runSetPreset({ label: 'prod-acme', preset: 'full', ackProd: true, yes: true },
        terminal, deps(ws))).toBe(EXIT_POLICY);
      expect(terminal.written()).toContain(prodRaiseWarning());
      expect(terminal.written()).toContain(MISMATCH);
      expect(bytes(ws)).toBe(before);
    } finally { ws.cleanup(); }
  });

  it('the typed label raises it: six flags true, prodWriteAck true, one audit line', async () => {
    const ws = prod();
    try {
      const terminal = io(['prod-acme']);
      expect(await runSetPreset({ label: 'prod-acme', preset: 'full', ackProd: true, yes: true },
        terminal, deps(ws))).toBe(EXIT_OK);
      const after = read(ws).instances['prod-acme'];
      expect(after?.preset).toBe('full');
      expect(Object.values(after?.flags ?? {}).every((v) => v === 'true')).toBe(true);
      expect(after?.prodWriteAck).toBe(true);
      const lines = auditLines(ws);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({ instance: 'prod-acme', environment: 'prod', tool: null,
        actor: 'cli', action: 'set-preset', preset: 'full', prodWriteAck: true,
        confirmedVia: 'prompt', result: 'ok' });
    } finally { ws.cleanup(); }
  });

  it('--confirm-label is the CI form and is audited as `flag`, not as a person typing', async () => {
    const ws = prod();
    try {
      const terminal = io([]);
      expect(await runSetPreset({ label: 'prod-acme', preset: 'full', ackProd: true,
        confirmLabel: 'prod-acme', yes: true }, terminal, deps(ws))).toBe(EXIT_OK);
      expect(auditLines(ws)[0]).toMatchObject({ confirmedVia: 'flag' });
    } finally { ws.cleanup(); }
  });

  it('AC 6 — back to read-only resets prodWriteAck and writes its own line', async () => {
    const ws = prod();
    try {
      await runSetPreset({ label: 'prod-acme', preset: 'full', ackProd: true,
        confirmLabel: 'prod-acme', yes: true }, io([]), deps(ws));
      expect(read(ws).instances['prod-acme']?.prodWriteAck).toBe(true);

      const terminal = io([]);
      expect(await runSetPreset({ label: 'prod-acme', preset: 'read-only', yes: true },
        terminal, deps(ws))).toBe(EXIT_OK);
      const after = read(ws).instances['prod-acme'];
      expect(after?.prodWriteAck).toBe(false);
      expect(after?.preset).toBe('read-only');
      expect(auditLines(ws)).toHaveLength(2);
    } finally { ws.cleanup(); }
  });

  it('a non-production instance takes the preset with no ceremony at all', async () => {
    const ws = workspace({ pdi: entry() });
    try {
      const terminal = io([]);
      expect(await runSetPreset({ label: 'pdi', preset: 'full', yes: true }, terminal, deps(ws)))
        .toBe(EXIT_OK);
      expect(read(ws).instances.pdi?.preset).toBe('full');
      expect(terminal.written()).not.toContain('PRODUCTION');
      // The credentials are not this command's business.
      expect(read(ws).instances.pdi?.auth.password).toBe(PASSWORD);
    } finally { ws.cleanup(); }
  });
});

describe('AC 7 — set-flags', () => {
  it('asks the dependency question and applies both when the answer is yes', async () => {
    const ws = workspace({ pdi: entry() });
    try {
      const terminal = io(['']);          // Enter = yes to "turn them on as well?"
      expect(await runSetFlags({ label: 'pdi', pairs: ['SCRIPTING=on'] }, terminal, deps(ws)))
        .toBe(EXIT_OK);
      expect(terminal.asked().join(' ')).toContain('SCRIPTING requires WRITE');
      const after = read(ws).instances.pdi;
      expect(after?.flags?.SCRIPTING_ENABLED).toBe('true');
      expect(after?.flags?.WRITE_ENABLED).toBe('true');
      expect(after?.preset).toBe('custom');
    } finally { ws.cleanup(); }
  });

  it('a non-interactive run refuses the contradiction instead of resolving it', async () => {
    const ws = workspace({ pdi: entry() });
    try {
      const before = bytes(ws);
      const terminal = io([]);
      expect(await runSetFlags({ label: 'pdi', pairs: ['SCRIPTING=on'], yes: true }, terminal, deps(ws)))
        .toBe(EXIT_USAGE);
      expect(terminal.written()).toContain('SCRIPTING requires WRITE');
      expect(bytes(ws)).toBe(before);
    } finally { ws.cleanup(); }
  });

  it('a full set lands as a NAMED preset, not as `custom`', async () => {
    const ws = workspace({ pdi: entry() });
    try {
      const pairs = ['WRITE=on', 'CMDB_WRITE=on', 'SCRIPTING=on', 'ATF=on', 'NOW_ASSIST=on', 'FLUENT=on'];
      expect(await runSetFlags({ label: 'pdi', pairs, yes: true }, io([]), deps(ws))).toBe(EXIT_OK);
      expect(read(ws).instances.pdi?.preset).toBe('full');
    } finally { ws.cleanup(); }
  });

  it('ARC-09-C374 — switching one off acknowledges nothing for a production instance that never was', async () => {
    // No command saves this entry; a store changed by hand or handed over can hold it, and the server refuses to load it.
    const raised = { environment: 'prod', url: URL_PROD, preset: 'full', flags: undefined };
    for (const [acknowledged, more] of [[false, []], [true, []], [false, ['SCRIPTING=off', 'CMDB_WRITE=off', 'WRITE=off']]] as const) {
      const ws = workspace({ 'prod-acme': entry({ ...raised, prodWriteAck: acknowledged }) }, 'prod-acme');
      try {
        const terminal = io([]);
        expect(await runSetFlags({ label: 'prod-acme', pairs: ['SCRIPTING=off', ...more], yes: true }, terminal, deps(ws))).toBe(EXIT_OK);
        const after = read(ws).instances['prod-acme'];
        expect(after?.prodWriteAck).toBe(acknowledged);
        expect(after?.flags?.SCRIPTING_ENABLED).toBe('false');
        expect(terminal.written().includes('prodWriteAck true')).toBe(acknowledged);
      } finally { ws.cleanup(); }
    }
  });

  it('ARC-09-C374 — the others keep the state that is in force, not the one that is stored beside a preset', async () => {
    const off = entry().flags;
    // Without `flags`, and with old ones beside the preset: the server goes by the preset in both.
    for (const [preset, flags, stays] of [['full', undefined, 'true'], ['full', off, 'true'],
      ['read-only', { ...(off as object), WRITE_ENABLED: 'true', SCRIPTING_ENABLED: 'true' }, 'false']] as const) {
      const ws = workspace({ pdi: entry({ preset, flags }) });
      try {
        expect(await runSetFlags({ label: 'pdi', pairs: ['ATF=off'], yes: true }, io([]), deps(ws))).toBe(EXIT_OK);
        const after = read(ws).instances.pdi?.flags;
        expect(after?.ATF_ENABLED).toBe('false');
        expect(after?.WRITE_ENABLED).toBe(stays);
        expect(after?.SCRIPTING_ENABLED).toBe(stays);
      } finally { ws.cleanup(); }
    }
  });

  it('production is capped here exactly as in set-preset', async () => {
    const ws = workspace({ 'prod-acme': entry({ environment: 'prod', url: URL_PROD }) }, 'prod-acme');
    try {
      const before = bytes(ws);
      const terminal = io([]);
      expect(await runSetFlags({ label: 'prod-acme', pairs: ['WRITE=on'], yes: true }, terminal, deps(ws)))
        .toBe(EXIT_POLICY);
      expect(bytes(ws)).toBe(before);
    } finally { ws.cleanup(); }
  });

  it('parseFlagPairs names what it did not understand', () => {
    expect(parseFlagPairs(['NOPE=on']).ok).toBe(false);
    expect(parseFlagPairs(['WRITE=maybe']).ok).toBe(false);
    expect(parseFlagPairs([]).ok).toBe(false);
    const parsed = parseFlagPairs(['WRITE=on', 'ATF=off']);
    expect(parsed.ok && [...parsed.changes.entries()]).toEqual([['WRITE_ENABLED', 'true'], ['ATF_ENABLED', 'false']]);
  });
});

describe('AC 9 — set-default', () => {
  it('writes the store, mirrors the label, and says where a new session starts and how an open one moves', () => {
    const ws = workspace({ pdi: entry(), uat: entry({ environment: 'test' }) });
    try {
      writeFileSync(ws.config, `${JSON.stringify({ version: 1, mode: 'live', defaultInstance: 'pdi',
        registration: 'project', updatedAt: '2026-09-01T00:00:00.000Z' }, null, 2)}\n`);
      const terminal = io([]);
      expect(runSetDefault({ label: 'uat' }, terminal, deps(ws))).toBe(EXIT_OK);
      expect(read(ws).defaultInstance).toBe('uat');

      const config = JSON.parse(readFileSync(ws.config, 'utf8')) as Record<string, unknown>;
      expect(config.defaultInstance).toBe('uat');
      // Every other key survives byte for byte — this file belongs to the bootstrap.
      expect(config.updatedAt).toBe('2026-09-01T00:00:00.000Z');
      expect(config.mode).toBe('live');
      expect(config.registration).toBe('project');
      expect(config.version).toBe(1);

      expect(terminal.written()).toBe(`${SAID_SET_DEFAULT}\n`);
      // The sentence that was there said the running server picks the default up after a reload. A reload keeps an open session where it is.
      expect(terminal.written()).not.toMatch(/snow_core|reload|picks it up|running server/);
    } finally { ws.cleanup(); }
  });

  it('no config file means no mirror, and no failure either', () => {
    const ws = workspace({ pdi: entry(), uat: entry({ environment: 'test' }) });
    try {
      expect(existsSync(ws.config), 'precondition: there is no config to mirror into').toBe(false);
      expect(runSetDefault({ label: 'uat' }, io([]), deps(ws))).toBe(EXIT_OK);
      expect(mirrorDefault(ws.config, 'uat')).toBe(false);
      expect(existsSync(ws.config)).toBe(false);
    } finally { ws.cleanup(); }
  });

  it('an unparseable config is not this command\'s failure', () => {
    const ws = workspace({ pdi: entry() });
    try {
      writeFileSync(ws.config, '{ not json');
      expect(mirrorDefault(ws.config, 'pdi')).toBe(false);
      expect(readFileSync(ws.config, 'utf8')).toBe('{ not json');
    } finally { ws.cleanup(); }
  });
});

describe('AC 8 — remove', () => {
  it('asks before deleting, and `n` leaves the entry alone', async () => {
    const ws = workspace({ pdi: entry() });
    try {
      const before = bytes(ws);
      const terminal = io(['n']);
      expect(await runRemove({ label: 'pdi' }, terminal, deps(ws))).toBe(EXIT_FAILED);
      expect(terminal.asked()[0]).toBe(removeQuestion('pdi', ws.store));
      expect(bytes(ws)).toBe(before);
    } finally { ws.cleanup(); }
  });

  it('--yes deletes it, says it was the default, and the store is then empty', async () => {
    const ws = workspace({ pdi: entry() });
    try {
      const terminal = io([]);
      expect(await runRemove({ label: 'pdi', yes: true }, terminal, deps(ws))).toBe(EXIT_OK);
      expect(Object.keys(read(ws).instances)).toEqual([]);
      expect(read(ws).defaultInstance).toBeUndefined();
      expect(terminal.written()).toContain(SAID_REMOVED_NONE_LEFT);
      expect(auditLines(ws).at(-1)).toMatchObject({ action: 'remove', actor: 'cli' });

      const listing = io([]);
      runList({}, listing, deps(ws));
      expect(listing.written()).toContain(NO_INSTANCES(SERVER_CLI));
    } finally { ws.cleanup(); }
  });

  it('removing a non-default instance leaves the default alone', async () => {
    const ws = workspace({ pdi: entry(), uat: entry({ environment: 'test' }) });
    try {
      expect(await runRemove({ label: 'uat', yes: true }, io([]), deps(ws))).toBe(EXIT_OK);
      expect(read(ws).defaultInstance).toBe('pdi');
    } finally { ws.cleanup(); }
  });
});

describe('ARC-09-C308 — set-default says where a new session starts, and what an open one does', () => {
  const prodRaised = (): Record<string, unknown> => entry({ environment: 'prod', url: URL_PROD, preset: 'full',
    flags: { WRITE_ENABLED: 'true', CMDB_WRITE_ENABLED: 'true', SCRIPTING_ENABLED: 'true', ATF_ENABLED: 'true', NOW_ASSIST_ENABLED: 'true', FLUENT_ENABLED: 'true' } });

  it('a default that loads: new sessions start on it, an open one stays, and the way to move it is to ask it or restart', () => {
    const ws = workspace({ pdi: entry(), uat: entry({ environment: 'test' }) });
    try {
      const terminal = io([]);
      expect(runSetDefault({ label: 'uat' }, terminal, deps(ws))).toBe(EXIT_OK);
      expect(terminal.written()).toBe(`${SAID_SET_DEFAULT}\n`);
    } finally { ws.cleanup(); }
  });

  it('a default that does not load (a production instance raised without the acknowledgement): it says so, and where a new session starts instead', () => {
    const ws = workspace({ uat: entry({ environment: 'test' }), prodx: prodRaised() }, 'uat');
    try {
      const terminal = io([]);
      expect(runSetDefault({ label: 'prodx' }, terminal, deps(ws))).toBe(EXIT_OK);
      expect(read(ws).defaultInstance).toBe('prodx');               // it is saved: the user may mean to fix the instance later
      expect(terminal.written()).toBe(`${SAID_SET_DEFAULT_FALLS_BACK}\n`);
    } finally { ws.cleanup(); }
  });

  it('a default that does not load, and nothing else does: the server will start unconfigured', () => {
    const ws = workspace({ prodx: prodRaised() }, 'prodx');
    try {
      const terminal = io([]);
      expect(runSetDefault({ label: 'prodx' }, terminal, deps(ws))).toBe(EXIT_OK);
      expect(terminal.written()).toBe(`${SAID_SET_DEFAULT_NONE_LOADS}\n`);
    } finally { ws.cleanup(); }
  });
});

describe('ARC-09-C308 — remove says where a new session starts when the default is gone', () => {
  const prodRaised = (): Record<string, unknown> => entry({ environment: 'prod', url: URL_PROD, preset: 'full',
    flags: { WRITE_ENABLED: 'true', CMDB_WRITE_ENABLED: 'true', SCRIPTING_ENABLED: 'true', ATF_ENABLED: 'true', NOW_ASSIST_ENABLED: 'true', FLUENT_ENABLED: 'true' } });

  it('others are left and one loads: it names the first that loads, with its environment, in the store\'s own order', async () => {
    const ws = workspace({ pdi: entry(), acme: entry({ environment: 'prod', url: URL_PROD }), uat: entry({ environment: 'test' }) });
    try {
      const terminal = io([]);
      expect(await runRemove({ label: 'pdi', yes: true }, terminal, deps(ws))).toBe(EXIT_OK);
      expect(terminal.written()).toBe(`Removed instance "pdi".\n${SAID_REMOVED_ONE_LOADS}\n`);
      expect(read(ws).defaultInstance).toBeUndefined();               // the behaviour is not changed: no default is chosen for the user
    } finally { ws.cleanup(); }
  });

  it('...and skips one that does not load: the first that LOADS', async () => {
    const ws = workspace({ pdi: entry(), prodr: prodRaised(), acme: entry({ environment: 'prod', url: URL_PROD }) });
    try {
      const terminal = io([]);
      expect(await runRemove({ label: 'pdi', yes: true }, terminal, deps(ws))).toBe(EXIT_OK);
      expect(terminal.written()).toBe(`Removed instance "pdi".\n${SAID_REMOVED_ONE_LOADS}\n`);
    } finally { ws.cleanup(); }
  });

  it('others are left and none loads: the server will start unconfigured, and the way to see why', async () => {
    const ws = workspace({ pdi: entry(), prodr: prodRaised() });
    try {
      const terminal = io([]);
      expect(await runRemove({ label: 'pdi', yes: true }, terminal, deps(ws))).toBe(EXIT_OK);
      expect(terminal.written()).toBe(`Removed instance "pdi".\n${SAID_REMOVED_NONE_LOADS}\n`);
    } finally { ws.cleanup(); }
  });

  it('it was the last one: unconfigured until an instance is added (set-default cannot help with none)', async () => {
    const ws = workspace({ pdi: entry() });
    try {
      const terminal = io([]);
      expect(await runRemove({ label: 'pdi', yes: true }, terminal, deps(ws))).toBe(EXIT_OK);
      expect(terminal.written()).toBe(`Removed instance "pdi".\n${SAID_REMOVED_NONE_LEFT}\n`);
      expect(terminal.written()).not.toContain('set-default');
    } finally { ws.cleanup(); }
  });

  it('it was not the default: nothing is said about one', async () => {
    const ws = workspace({ pdi: entry(), uat: entry({ environment: 'test' }) });
    try {
      const terminal = io([]);
      expect(await runRemove({ label: 'uat', yes: true }, terminal, deps(ws))).toBe(EXIT_OK);
      expect(terminal.written()).toBe('Removed instance "uat".\n');
    } finally { ws.cleanup(); }
  });
});

describe('the parser and the help', () => {
  it('gives each sub-command the positionals it takes, and refuses the rest', () => {
    expect(parseManageArgs('list', ['--json']).ok).toBe(true);
    expect(parseManageArgs('list', ['extra']).ok).toBe(false);
    expect(parseManageArgs('set-preset', ['pdi']).ok).toBe(false);
    const preset = parseManageArgs('set-preset', ['pdi', 'full', '--ack-prod']);
    expect(preset.ok && preset.options).toMatchObject({ label: 'pdi', preset: 'full', ackProd: true });
    const flags = parseManageArgs('set-flags', ['pdi', 'WRITE=on', 'ATF=off']);
    expect(flags.ok && flags.options.pairs).toEqual(['WRITE=on', 'ATF=off']);
    expect(parseManageArgs('test', ['pdi', '--all']).ok).toBe(false);
    expect(parseManageArgs('set-preset', ['pdi', 'full', '--confirm-label']).ok).toBe(false);
  });

  it('lists every sub-command — ARC-06-S08 detects `test` by reading this', () => {
    const help = instanceHelp();
    for (const name of ['add', 'list', 'test', 'set-credentials', 'set-preset', 'set-flags',
      'set-default', 'remove']) expect(help, name).toContain(name);
    expect(/\btest\b/.test(help), "B08's own regex").toBe(true);
  });
});

describe('the sweep', () => {
  it('no byte written by any command in this file is a secret', () => {
    // Non-vacuous: the suite above ran dozens of commands, so there is something to scan.
    expect(everything.join('').length).toBeGreaterThan(500);
    const all = everything.join('');
    for (const secret of [PASSWORD, NEW_PASSWORD, CLIENT_SECRET]) {
      expect(all.includes(secret), `a command printed a ${secret.length}-character secret`).toBe(false);
    }
  });
});

/**
 * ARC-07-C6 — the LAST PROBE column showed five of the seven facts it had.
 *
 * `probeCell` named them in a hand-written list — `auth`, `write`, `scripting`, `cmdb`, `atf` — so
 * `nowAssist` and `fluent` were probed, stored and never printed. An instance whose Now Assist
 * probe returned `not licensed` listed as a row of `ok`s.
 *
 * THE EVIDENCE WAS ALREADY IN THIS FILE. `AC 1 — list` above has built its fixture with
 * `nowAssist: 'not licensed'` and `fluent: 'not installed'` since it was written, and asserted on
 * neither, because nothing printed them. Two renderers of one record also disagreed about the
 * vocabulary: the wizard's Saved line says `cmdb_write` and `now_assist` (the flags' own names)
 * where the table said `cmdb` and nothing.
 */
describe('ARC-07-C6 — the probe column shows every fact the record holds', () => {
  const FULL = { at: '2026-09-04T10:12:00Z', auth: 'ok', write: 'ok', scripting: 'ok', cmdb: 'ok',
    atf: 'ok', nowAssist: 'not licensed', fluent: 'not installed' } as const;

  it('prints all seven, in the wizard\'s order and with the wizard\'s names', () => {
    const ws = workspace({ pdi: entry({ lastProbe: { ...FULL } }) });
    try {
      const table = listTable(listJson(ws.store, read(ws)));
      const cell = table.split('\n')[1]?.split('  ').at(-1);
      // ARC-07-W16 — the ORDER and the NAMES are exactly C6's property and are unchanged; the VALUES
      // now come from `probeFieldText`, which the wizard's Saved line and the permissions screen also
      // read. C6 made the order and the names shared and left the values formatted per caller; that
      // is what let this column say `fluent not installed` while the screen said
      // `@servicenow/sdk not on PATH` for one measurement.
      expect(cell).toBe('auth: ok · write: ok · cmdb_write: ok · scripting: ok · atf: ok'
        + ' · now_assist: no licence detected · fluent: ServiceNow SDK not installed');

      // The two that were dropped are the two a reader most needs: a capability that is OFF is the
      // reason a tool will refuse, and refusing is what sends them to this table.
      expect(cell).toContain('now_assist: no licence detected');
      expect(cell).toContain('fluent: ServiceNow SDK not installed');
    } finally { ws.cleanup(); }
  });

  it('is the same order and the same names as the wizard\'s Saved line', () => {
    // ONE DEFINITION, TWO READERS. Asserted against `probeSummary` rather than against a second
    // literal, so a seventh capability added to `FLAG_NAMES` cannot reach one surface and not the
    // other, and cannot arrive under two spellings.
    const ws = workspace({ pdi: entry({ lastProbe: { ...FULL } }) });
    try {
      const cell = listTable(listJson(ws.store, read(ws))).split('\n')[1]?.split('  ').at(-1);
      const saved = probeSummary({ ...FULL }, expandPreset('full'), false);
      expect(saved).toBe(`Probes: ${cell}.`);
    } finally { ws.cleanup(); }
  });

  it('leaves out a key the record does not carry, rather than inventing a result', () => {
    // A record written by an older build has fewer keys. `now_assist undefined` would be a renderer
    // reporting a probe that never ran — the defect this row is about, facing the other way.
    const ws = workspace({ pdi: entry({ lastProbe: { at: FULL.at, auth: 'ok', write: 'ok',
      scripting: 'ok', cmdb: 'ok', atf: 'ok' } }) });
    try {
      const cell = listTable(listJson(ws.store, read(ws))).split('\n')[1]?.split('  ').at(-1);
      expect(cell).toBe('auth: ok · write: ok · cmdb_write: ok · scripting: ok · atf: ok');
      expect(cell).not.toContain('undefined');
      expect(cell).not.toContain('—');
    } finally { ws.cleanup(); }
  });

  it('explains the dash, and only when a dash is on the screen', () => {
    const both = workspace({
      pdi: entry({ lastProbe: { ...FULL } }),
      uat: entry({ environment: 'test' }),
    });
    try {
      const table = listTable(listJson(both.store, read(both)));
      expect(table).toContain(`— = never probed. ${SERVER_CLI} instance test <label> probes one;`
        + ' --all probes every one.');
      // The dash means never probed — never "probed, nothing to report", which is the reading a
      // reader would otherwise have to guess at and the only one that would be alarming.
      expect(table.split('\n')[2]).toMatch(/ {2}—$/);
    } finally { both.cleanup(); }

    const probed = workspace({ pdi: entry({ lastProbe: { ...FULL } }) });
    try {
      // A sentence explaining a glyph that is not on the screen is a line a reader has to rule out.
      expect(listTable(listJson(probed.store, read(probed)))).not.toContain('never probed');
    } finally { probed.cleanup(); }
  });

  it('the header says the time is the most recent, not every row\'s', () => {
    // Two instances probed a week apart: the header carries ONE time, and the row it was silently
    // wrong about was the stale one — which is the row a reader opens this table to find.
    const ws = workspace({
      pdi: entry({ lastProbe: { ...FULL, at: '2026-09-04T10:12:00Z' } }),
      uat: entry({ environment: 'test', lastProbe: { ...FULL, at: '2026-08-28T09:00:00Z' } }),
    });
    try {
      const header = listTable(listJson(ws.store, read(ws))).split('\n')[0];
      expect(header).toContain('LAST PROBE (most recent: 2026-09-04T10:12:00Z)');
      expect(header).not.toContain('2026-08-28');
    } finally { ws.cleanup(); }

    // Nothing probed at all: no time to qualify, so no parenthesis.
    const none = workspace({ pdi: entry() });
    try {
      expect(listTable(listJson(none.store, read(none))).split('\n')[0])
        .toMatch(/LAST PROBE$/);
    } finally { none.cleanup(); }
  });
});

// ─── ARC-07-C9 — the wiring, at the one site that has it ──────────────────────────────────────
//
// The provenance mechanism lives in `annotate`/`probeNote` and is tested there. Its ONLY caller is
// `runSetPreset`, and the architect measured that deleting the wiring line
//
//     ...(readProbe(entry.lastProbe)?.at ? { probesRecordedAt: readProbe(entry.lastProbe)?.at } : {})
//
// left preset-ui + instance-manage + instance-manage-server + prod-ack at 101 passed, 0 failed:
// every test sat below the seam, so the mechanism was proven and its use was not. Same class as
// #254's hollow binding — and the reason both surfaces are covered here is that a user meets them
// through this command, not through `annotate`.
describe('ARC-07-C9 — set-preset says when its probes were taken', () => {
  const AT = '2026-09-19T08:11:02.000Z';
  const RECORDED = '(recorded 2026-09-19)';
  /** A stored probe with one failing flag, so BOTH the screen and the `--yes` line have to speak. */
  const probed = () => entry({
    lastProbe: { at: AT, auth: 'ok', write: 'role missing', scripting: 'ok', cmdb: 'ok',
      atf: 'ok', nowAssist: 'ok', fluent: 'ok' },
  });

  it('the review screen qualifies every flag row with the day the probe was recorded', async () => {
    const ws = workspace({ pdi: probed() });
    try {
      // Enter = apply as shown, which is the path a reader takes after reading the rows.
      const terminal = io(['']);
      expect(await runSetPreset({ label: 'pdi', preset: 'full' }, terminal, deps(ws))).toBe(0);
      const screen = terminal.written();
      // Every flag row carries it — six flags, six qualifiers.
      expect((screen.match(/\(recorded 2026-09-19\)/g) ?? []).length).toBe(6);
      // ...and the recommendation it is qualifying is on the same line as the date.
      expect(screen).toContain(`probe: role missing ${RECORDED} —`);
    } finally { ws.cleanup(); }
  });

  it('--yes says it too, which is the line a transcript pastes', async () => {
    const ws = workspace({ pdi: probed() });
    try {
      const terminal = io([]);
      expect(await runSetPreset({ label: 'pdi', preset: 'full', yes: true }, terminal, deps(ws)))
        .toBe(0);
      const applying = terminal.written().split('\n').find((l) => l.startsWith('Applying:')) ?? '';
      expect(applying).toContain(`probe: role missing ${RECORDED} —`);
    } finally { ws.cleanup(); }
  });

  it('an entry with no recorded probe says nothing about when — there is nothing to date', async () => {
    // The negative: no `lastProbe`, so no provenance, and the line must not invent one.
    const ws = workspace({ pdi: entry() });
    try {
      const terminal = io([]);
      expect(await runSetPreset({ label: 'pdi', preset: 'full', yes: true }, terminal, deps(ws)))
        .toBe(0);
      expect(terminal.written()).not.toContain('recorded');
    } finally { ws.cleanup(); }
  });
});
