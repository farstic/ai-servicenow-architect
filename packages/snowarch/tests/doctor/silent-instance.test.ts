// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C322 — an instance that does not answer, as SV-04 sees it, and how long the server checks may wait.
 *
 * The install's last step ended in "FAIL B08: timed out after 15 s" when a developer instance had been asleep. The engine gave each check 15 s; the server
 * package needs longer than that for a start and one unanswered request, and an instance that is silent is a warning, not a broken installation. Two things
 * are held here, against the real client with the network and the programs replaced:
 *
 *   - what SV-04 says of an instance: silence is `CONNECTION_TIMEOUT`, a web page is `INSTANCE_SENT_WEB_PAGE`, and nothing else is either;
 *   - what the engine's last stop is made of: each part of `SERVER_PARTS_MS` is measured, not repeated.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { HANDSHAKE_TIMEOUT_MS, svInstances, svProbes, svStore } from '../../src/doctor/checks.js';
import { makeProbes } from '../../src/doctor/probes-binding.js';
import type { CheckContext, CheckResult } from '../../src/doctor/types.js';
import { ServiceNowClient } from '../../src/servicenow/client.js';
import { instanceManager } from '../../src/servicenow/instances.js';
import type { ServiceNowConfig } from '../../src/servicenow/types.js';
import { createAclTools, SYSTEM_SID } from '../../src/store/acl.js';
import { instanceSchema } from '../../src/store/schema.js';
import { FLAG_NAMES } from '../../src/utils/permissions.js';
import { trackTempDir } from '../helpers/server-child.js';

interface Program { file: string; args: string[]; timeout: number | undefined }
const net = vi.hoisted(() => ({
  calls: [] as string[],
  answer: (() => new Promise(() => {})) as (url: string, signal?: AbortSignal | null) => Promise<unknown>,
}));
const programs = vi.hoisted(() => ({ calls: [] as Program[], run: (() => ({ status: 1 })) as (p: Program) => Record<string, unknown> }));

// The one HTTP seam. A request ends with its answer, or when the client gives up on it: what `fetch` does with a signal.
vi.mock('../../src/servicenow/http.js', () => ({
  snFetch: (url: string | URL, init: RequestInit = {}) => new Promise((resolve, reject) => {
    net.calls.push(String(url));
    init.signal?.addEventListener('abort', () => reject(init.signal!.reason));
    net.answer(String(url), init.signal).then(resolve, reject);
  }),
  resetHttpDispatcher: () => {},
  proxyConfigured: () => false,
}));
vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  spawnSync: (file: string, args: string[] = [], options: { timeout?: number } = {}) => {
    const program = { file, args, timeout: options.timeout };
    programs.calls.push(program);
    return programs.run(program);
  },
}));

const USER_SID = 'S-1-5-21-1111111111-2222222222-3333333333-1001';
const ok = (body: unknown) => ({ ok: true, status: 200, statusText: 'OK', headers: new Headers(), text: async () => JSON.stringify(body), json: async () => body });
const refused = (status: number, message: string) => ({
  ok: false, status, statusText: message, headers: new Headers(), text: async () => JSON.stringify({ error: { message } }),
});
/** A page for a browser with the status of a success, as an instance that is asleep sends one (intelligent-experiences/troubleshoot-arc.md). */
const PAGE = '<!DOCTYPE html>\n<html><head><title>Instance</title></head><body>Your instance is currently offline</body></html>';
const page = () => ({
  ok: true, status: 200, statusText: 'OK', headers: new Headers({ 'content-type': 'text/html;charset=UTF-8' }),
  text: async () => PAGE, json: async () => JSON.parse(PAGE),
});
/** Headers at once, and a body that never comes: reading it ends when the client gives up. */
const stalled = (signal?: AbortSignal | null) => {
  const body = () => new Promise<never>((_, reject) => { signal?.addEventListener('abort', () => reject(signal.reason)); });
  return { ok: true, status: 200, statusText: 'OK', headers: new Headers(), text: body, json: body };
};
/** What `fetch` throws: a `TypeError` with the system's reason one level down. */
const unreachable = (code: string) => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(`${code} the host`), { code }) });
const records = (url: string) => ok(url.includes('oauth_token.do') ? { access_token: 'a-token', expires_in: 1800 } : { result: [{ sys_id: '0'.repeat(32) }] });

const basic = { method: 'basic', username: 'fixture.user', password: ['pw', '-', '42'].join('') };
const oauth = { ...basic, method: 'oauth_ropc', clientId: 'a-client', clientSecret: ['cs', '-', '42'].join('') };
const flags = (on: string) => Object.fromEntries(FLAG_NAMES.map((f) => [f, on]));
const entry = (host: string, over: Record<string, unknown> = {}) => ({
  url: `https://${host}.service-now.com`, environment: 'pdi', auth: basic, preset: 'read-only', flags: flags('false'),
  toolPackage: 'full', maxRecords: 100, prodWriteAck: false, ...over,
});

let home: string;
let saved: NodeJS.ProcessEnv;

/** A store of this case, read as the server reads it. */
function configure(instances: Record<string, unknown>, defaultInstance = Object.keys(instances)[0]) {
  mkdirSync(join(home, '.local'), { recursive: true, mode: 0o700 });
  const file = join(home, '.local', 'instances.json');
  writeFileSync(file, JSON.stringify({ version: 1, defaultInstance, instances }), { mode: 0o600 });
  process.env.SNOW_STORE = file;
  instanceManager.reload();
}

const context = (over: Partial<CheckContext> = {}): CheckContext => ({
  noNetwork: false, cwd: home, platform: 'linux', env: {}, probes: makeProbes({ platform: 'linux', env: {} }), ...over,
} as CheckContext);

beforeEach(() => {
  saved = { ...process.env };
  home = trackTempDir(mkdtempSync(join(tmpdir(), 'snowarch-silent-')));
  // `tests/setup.ts` names an instance in the environment, which the manager prefers to a store; and a proxy of this machine would change the codes.
  for (const k of Object.keys(process.env)) if (/^SERVICENOW_|^SN_INSTANCE|^SNOW_|^HTTPS?_PROXY$/i.test(k)) delete process.env[k];
  process.env.CLAUDE_PROJECT_DIR = home;
  net.calls.length = 0;
  net.answer = () => new Promise(() => {});
  programs.calls.length = 0;
  programs.run = () => ({ status: 1, stdout: '', stderr: '' });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => {
  vi.useRealTimers();
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
  rmSync(home, { recursive: true, force: true });
});

/** The answer of `work` within `ms` of the fake clock and the time it took, or `null` when there is none by then. */
async function within<T>(work: Promise<T>, ms: number): Promise<{ value: T; took: number } | null> {
  let done: { value: T; took: number } | null = null;
  let clock = 0;
  void work.then((value) => { done = { value, took: clock }; });
  await vi.advanceTimersByTimeAsync(0);
  while (done === null && clock < ms) {
    clock += 250;
    await vi.advanceTimersByTimeAsync(250);
  }
  return done;
}
const probe = async (over: Partial<CheckContext> = {}): Promise<CheckResult> => {
  const answer = await within(Promise.resolve(svProbes.run(context(over))), 300_000);
  expect(answer, 'SV-04 did not end within five minutes').not.toBeNull();
  return answer!.value;
};

describe('ARC-09-C322 — what SV-04 says of an instance', () => {
  for (const [name, auth] of [['basic', basic], ['OAuth', oauth]] as const) {
    it(`silence is a warning with the code CONNECTION_TIMEOUT, after one request (${name})`, async () => {
      configure({ pdi: entry('dev12345', { auth }) });
      const r = await probe();
      expect({ status: r.status, code: r.code, auth: r.data?.auth }).toEqual({ status: 'warn', code: 'CONNECTION_TIMEOUT', auth: 'unreachable' });
      expect(net.calls).toHaveLength(1);
    });

    it(`headers without a body are silence as well (${name})`, async () => {
      configure({ pdi: entry('dev12345', { auth }) });
      net.answer = async (_url, signal) => stalled(signal);
      const r = await probe();
      expect({ status: r.status, code: r.code, auth: r.data?.auth }).toEqual({ status: 'warn', code: 'CONNECTION_TIMEOUT', auth: 'unreachable' });
    });

    it(`with a proxy, silence may be the proxy's (${name})`, async () => {
      process.env.HTTPS_PROXY = 'http://proxy.example:8080';
      configure({ pdi: entry('dev12345', { auth }) });
      const r = await probe();
      expect({ status: r.status, code: r.code, auth: r.data?.auth }).toEqual({ status: 'warn', code: 'PROXY_UNREACHABLE', auth: 'unreachable' });
    });

    it(`a web page in place of an answer is an instance that is not there yet, after one request (${name})`, async () => {
      configure({ pdi: entry('dev12345', { auth }) });
      net.answer = async () => page();
      const r = await probe();
      expect({ status: r.status, code: r.code, auth: r.data?.auth }).toEqual({ status: 'warn', code: 'INSTANCE_SENT_WEB_PAGE', auth: 'unreachable' });
      expect(net.calls).toHaveLength(1);
    });

    for (const [what, answer, code] of [
      ['a refused connection', () => Promise.reject(unreachable('ECONNREFUSED')), 'CONNECTION_REFUSED'],
      ['a name that does not resolve', () => Promise.reject(unreachable('ENOTFOUND')), 'DNS_FAILURE'],
    ] as const) {
      it(`${what} keeps its own code (${name})`, async () => {
        configure({ pdi: entry('dev12345', { auth }) });
        net.answer = answer;
        const r = await probe();
        expect({ status: r.status, code: r.code, auth: r.data?.auth }).toEqual({ status: 'warn', code, auth: 'unreachable' });
        expect(r.detail).not.toContain('NETWORK_ERROR');
      });
    }
  }

  it('a refused sign-in is a failure, with a password and with OAuth', async () => {
    for (const auth of [basic, oauth]) {
      configure({ pdi: entry('dev12345', { auth }) });
      net.answer = async () => refused(401, 'User Not Authenticated');
      const r = await probe();
      expect({ status: r.status, code: r.code }).toEqual({ status: 'fail', code: 'AUTHENTICATION_FAILED' });
    }
  });

  it('OAuth: only 400, 401 and 403 refuse the sign-in; any other status is a warning with that status', async () => {
    configure({ pdi: entry('dev12345', { auth: oauth }) });
    const seen: Record<number, unknown> = {};
    for (const status of [400, 401, 403, 404, 429, 500, 502, 503]) {
      net.answer = async () => refused(status, `Status ${status}`);
      const r = await probe();
      seen[status] = [r.status, r.code, r.detail];
    }
    const no = ['fail', 'AUTHENTICATION_FAILED', 'pdi: auth auth failed'];
    const other = (status: number, code = 'REQUEST_FAILED') => ['warn', code, `pdi: auth error (the instance answered ${status})`];
    expect(seen).toEqual({
      400: no, 401: no, 403: no, 404: other(404), 429: other(429, 'RATE_LIMITED'), 500: other(500), 502: other(502), 503: other(503, 'RATE_LIMITED'),
    });
  });

  it('an answer without data is an answer: an error with its status, never silence and never the network', async () => {
    for (const auth of [basic, oauth]) {
      for (const body of ['', 'The service is starting']) {
        configure({ pdi: entry('dev12345', { auth }) });
        net.answer = async () => ({ ...ok({}), text: async () => body });
        const r = await probe();
        expect([r.status, r.code, r.detail], `${auth.method}, "${body}"`).toEqual(['warn', 'REQUEST_FAILED', 'pdi: auth error (the instance answered 200 without data)']);
      }
    }
  });

  it('OAuth: an answer that refuses and then holds its body is let go, so that the program can end', async () => {
    configure({ pdi: entry('dev12345', { auth: oauth }) });
    let signal: AbortSignal | null | undefined;
    net.answer = async (_url, given) => { signal = given; return { ...stalled(given), ok: false, status: 503, statusText: 'Service Unavailable' }; };
    expect(await probe()).toMatchObject({ status: 'warn', code: 'RATE_LIMITED' });
    expect(signal?.aborted, 'the open request keeps the process alive').toBe(true);
  });

  it('OAuth: a failure of the network without a name of its own is not a refused sign-in', async () => {
    configure({ pdi: entry('dev12345', { auth: oauth }) });
    net.answer = () => Promise.reject(unreachable('ECONNRESET'));
    expect(await probe()).toMatchObject({ status: 'warn', code: 'NETWORK_ERROR', data: { auth: 'unreachable' } });
  });

  it('a missing role, an HTTP error and one capability that failed are warnings of their own, never silence', async () => {
    configure({ pdi: entry('dev12345') });
    net.answer = async () => refused(403, 'Insufficient rights to query records');
    expect(await probe()).toMatchObject({ status: 'warn', code: 'INSUFFICIENT_PRIVILEGES', data: { auth: 'role missing' } });

    net.answer = async () => refused(500, 'Internal Server Error');
    expect(await probe()).toMatchObject({ status: 'warn', code: 'REQUEST_FAILED', data: { auth: 'error' } });

    // The account answers and its roles too, and one table does not: that is not an instance that does not answer.
    net.answer = (url) => (url.includes('sys_atf_test') ? new Promise(() => {}) : Promise.resolve(records(url)));
    const one = await probe();
    expect(one).toMatchObject({ status: 'warn', data: { auth: 'ok', capabilities: { ATF_ENABLED: 'unreachable' } } });
    expect(one.code).toBeUndefined();
  });

  it('asks the instance that a session starts on, not the first one in the file', async () => {
    configure({ first: entry('dev11111'), second: entry('dev22222') }, 'second');
    net.answer = async (url) => records(url);
    const r = await probe();
    expect(r.data?.label).toBe('second');
    expect(new Set(net.calls.map((u) => new URL(u).host))).toEqual(new Set(['dev22222.service-now.com']));
  });

  it('hands over the result that `instance test` would store', async () => {
    configure({ pdi: entry('dev12345') });
    const r = await probe();
    const lastProbe = r.data?.lastProbe as Record<string, unknown>;
    expect(lastProbe).toMatchObject({ auth: 'unreachable', write: 'skipped', fluent: 'skipped' });
    expect(instanceSchema.safeParse({ ...entry('dev12345'), lastProbe }).success).toBe(true);
  });

  it('says once that it is waiting, after ten seconds, with the label; not of an instance that answers before that', async () => {
    configure({ pdi: entry('dev12345') });
    const said: string[] = [];
    const run = svProbes.run(context({ onWaiting: (label) => { said.push(label); } }));
    await vi.advanceTimersByTimeAsync(9_999);
    expect(said).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(said).toEqual(['pdi']);
    await vi.advanceTimersByTimeAsync(20_000);
    await run;
    expect(said).toEqual(['pdi']);

    net.answer = async (url) => records(url);
    await probe({ onWaiting: (label) => { said.push(label); } });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(said).toEqual(['pdi']);
  });
});

describe('ARC-09-C322 — an ordinary request, which is no probe', () => {
  const client = (over: Partial<ServiceNowConfig> = {}) => new ServiceNowClient({ instanceUrl: 'https://dev12345.service-now.com', authMethod: 'basic',
    basic: { username: basic.username, password: basic.password }, ...over });

  it('a large answer that arrives slowly is not cut off: its limit ends with the headers', async () => {
    const rows = [{ sys_id: '0'.repeat(32), script: 'a long one' }];
    net.answer = async (_url, signal) => ({
      ...ok({}),
      text: () => new Promise((done, reject) => {
        setTimeout(() => done(JSON.stringify({ result: rows })), 45_000);
        signal?.addEventListener('abort', () => reject(signal.reason));
      }),
    });
    const answer = await within(client().queryRecords({ table: 'sys_script', limit: 1 }).then((r) => r.records, (e: Error) => e.message), 300_000);
    expect(answer).toEqual({ value: rows, took: 45_000 });
    expect(net.calls).toHaveLength(1);
  });

  it('silence: a read is asked four times and then says that nothing came in time', async () => {
    const answer = await within(client().queryRecords({ table: 'incident', limit: 1 }).then(() => 'an answer', (e: { code?: string }) => e.code), 300_000);
    expect(answer?.value).toBe('CONNECTION_TIMEOUT');
    expect(net.calls).toHaveLength(4);
  });

  it('no clock runs on after an answer: the program can end', async () => {
    net.answer = async (url) => records(url);
    const signIn = { clientId: oauth.clientId, clientSecret: oauth.clientSecret, username: basic.username, password: basic.password };
    for (const limitBody of [false, true]) {
      await client({ limitBody }).queryRecords({ table: 'incident', limit: 1 });
      await client({ limitBody, authMethod: 'oauth', oauth: signIn }).queryRecords({ table: 'incident', limit: 1 });
      expect(vi.getTimerCount(), limitBody ? 'a probe' : 'an ordinary request').toBe(0);
    }
  });
});

describe('ARC-09-C322 — what the engine\'s last stop is made of', () => {
  // By a computed address: the engine is JavaScript without declarations.
  const engine = async (): Promise<{ SERVER_PARTS_MS: Record<string, number>; SERVER_STOP_MS: number }> =>
    import(new URL('../../../../tools/snowarch/lib/doctor/checks/server.mjs', import.meta.url).href);
  const total = (calls: Program[]) => calls.reduce((sum, p) => sum + (p.timeout ?? Number.POSITIVE_INFINITY), 0);

  it('permissions: the programs that SV-02 starts on Windows, each with its own limit', async () => {
    configure({ pdi: entry('dev12345') });
    delete process.env.SNOW_STORE;
    programs.run = ({ file, args }) => {
      if (file.endsWith('whoami.exe')) return { status: 0, stdout: `"corp\\me","${USER_SID}"\r\n`, stderr: '' };
      writeFileSync(args[2]!, Buffer.from(`store\r\nD:PAI(A;;FA;;;${USER_SID})(A;;FA;;;${SYSTEM_SID})\r\n`, 'utf16le'));
      return { status: 0, stdout: '', stderr: '' };
    };
    const r = await svStore.run(context({ platform: 'win32', acl: createAclTools({ platform: 'win32', tmpdir: home, env: {} }) }));
    expect(r.status, r.detail).toBe('ok');
    const { SERVER_PARTS_MS } = await engine();
    expect(programs.calls.map((p) => p.file.split('\\').pop())).toEqual(['whoami.exe', 'icacls.exe', 'icacls.exe']);
    expect(total(programs.calls)).toBe(SERVER_PARTS_MS.permissions);
  });

  it('npm: asked once by SV-03, however many instances use the SDK, and once by SV-04', async () => {
    const sdk = { preset: 'custom', flags: { ...flags('false'), FLUENT_ENABLED: 'true' } };
    configure({ one: entry('dev11111', sdk), two: entry('dev22222', sdk), three: entry('dev33333', sdk) });
    writeFileSync(join(home, process.platform === 'win32' ? 'npm.cmd' : 'npm'), '');
    process.env.PATH = home;
    if (process.env.Path !== undefined) process.env.Path = home;
    net.answer = async (url) => records(url);
    await svInstances.run(context());
    await probe();
    const { SERVER_PARTS_MS } = await engine();
    expect(programs.calls.filter((p) => p.args.join(' ').endsWith('root -g'))).toHaveLength(2);
    expect(total(programs.calls)).toBe(SERVER_PARTS_MS.npm);
  });

  it('requests: the longest chain, each answered just before the client gives up on it', async () => {
    configure({ pdi: entry('dev12345', { auth: oauth }) });
    net.answer = (url) => new Promise((done) => { setTimeout(() => done(records(url)), 14_999); });
    const answer = await within(Promise.resolve(svProbes.run(context())), 300_000);
    expect(answer?.value.data?.auth).toBe('ok');
    const { SERVER_PARTS_MS } = await engine();
    expect(answer!.took).toBeLessThanOrEqual(SERVER_PARTS_MS.requests!);
    expect(answer!.took).toBeGreaterThan(SERVER_PARTS_MS.requests! - 15_000);
  });

  it('start: the server\'s own limit, and the stop holds all four', async () => {
    const { SERVER_PARTS_MS, SERVER_STOP_MS } = await engine();
    expect(SERVER_PARTS_MS.start).toBe(HANDSHAKE_TIMEOUT_MS);
    expect(Object.keys(SERVER_PARTS_MS)).toEqual(['permissions', 'npm', 'requests', 'start']);
    const sum = Object.values(SERVER_PARTS_MS).reduce((a, b) => a + b, 0);
    expect(SERVER_STOP_MS).toBeGreaterThanOrEqual(sum + 5_000);
    expect(SERVER_STOP_MS).toBeLessThanOrEqual(sum + 30_000);
  });
});
