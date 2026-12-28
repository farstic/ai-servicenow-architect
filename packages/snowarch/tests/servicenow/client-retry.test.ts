// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  reject, resetFetchMock, respond, snFetchMockModule, type SnFetchState,
} from '../helpers/fetch-mock.js';

/**
 * The HTTP seam, not `global.fetch`. ARC-04-S11 routed every request through
 * `src/servicenow/http.ts` for proxy support, so a stub on the global sits unused while a real
 * request goes out — a test that quietly stops testing rather than failing. This suite did
 * exactly that and then hung for five seconds on a real connection attempt.
 *
 * `vi.mock` must be written here, in the test file: it is hoisted within its own file, and
 * calling it from inside a helper registers it after the module under test has already loaded.
 */
const http = vi.hoisted<SnFetchState>(() => ({ calls: [], queue: [] }));
vi.mock('../../src/servicenow/http.js', async () => snFetchMockModule(http));

function setEnv() {
  process.env.SERVICENOW_INSTANCE_URL = 'https://dummy.service-now.com';
  process.env.SERVICENOW_AUTH_METHOD = 'basic';
  process.env.SERVICENOW_BASIC_USERNAME = 'd';
  process.env.SERVICENOW_BASIC_PASSWORD = 'd';
  process.env.LOG_LEVEL = 'error';
  // A proxy of the computer that runs this changes the codes: silence and a refused connection are the proxy's then.
  for (const name of Object.keys(process.env)) if (/^https?_proxy$/i.test(name)) delete process.env[name];
}

describe('ServiceNowClient.request — 429 rate-limit handling', () => {
  beforeEach(() => { setEnv(); resetFetchMock(http); });
  afterEach(() => vi.restoreAllMocks());

  it('retries on HTTP 429 honoring Retry-After, then succeeds', async () => {
    setEnv();
    const { instanceManager } = await import('../../src/servicenow/instances.js');
    const client = instanceManager.getClient();

    respond(http, {
      ok: false, status: 429, statusText: 'Too Many Requests',
      headers: { get: (h: string) => (h.toLowerCase() === 'retry-after' ? '0' : null) },
      text: async () => JSON.stringify({ error: { message: 'rate limited' } }),
    });
    respond(http, {
      ok: true, status: 200,
      headers: { get: () => null },
      text: async () => JSON.stringify({ result: [{ sys_id: 'x', number: 'INC1' }] }),
    });

    const r = await client.queryRecords({ table: 'incident', limit: 1 });

    expect(http.calls).toHaveLength(2);   // retried once after the 429
    expect(r.records?.length).toBe(1);    // and ultimately succeeded
  });
});

/**
 * ARC-09-C93 gave `queryRecords` a `retries` option so an advisory lookup could fail fast. It is a
 * field of `QueryRecordsParams`, and `snow_core_records_query` hands the caller's arguments to
 * `queryRecords` as they come — so a caller can pass it, and no schema stops them. The option may
 * only ever LOWER the client's own policy: a value that raised it would turn "retry 3 times with
 * backoff" into a number the caller picks.
 */
describe('QueryRecordsParams.retries - can lower the retry policy, never raise it', () => {
  beforeEach(() => { setEnv(); resetFetchMock(http); });
  afterEach(() => vi.restoreAllMocks());

  const unavailable = () => ({
    ok: false, status: 503, statusText: 'Service Unavailable', headers: { get: () => null },
    text: async () => JSON.stringify({ error: { message: 'down' } }),
  });

  async function clientWith(maxRetries: number) {
    const { ServiceNowClient } = await import('../../src/servicenow/client.js');
    return new ServiceNowClient({
      instanceUrl: 'https://dummy.service-now.com', authMethod: 'basic',
      basic: { username: 'd', password: 'd' }, maxRetries, retryDelayMs: 0,
    } as never);
  }

  it('a value above the policy is held to the policy', async () => {
    respond(http, unavailable());
    const client = await clientWith(2);
    await expect(client.queryRecords({ table: 'incident', limit: 1, retries: 99 })).rejects.toBeTruthy();
    expect(http.calls).toHaveLength(3);                       // 1 attempt + the policy's 2 retries, not 100
  });

  it('0 means one attempt and no more', async () => {
    respond(http, unavailable());
    const client = await clientWith(2);
    await expect(client.queryRecords({ table: 'incident', limit: 1, retries: 0 })).rejects.toBeTruthy();
    expect(http.calls).toHaveLength(1);
  });

  it.each([[-1], [1.5], [Number.NaN], ['3'], [Number.POSITIVE_INFINITY]])(
    'a value that is not a count (%j) is ignored: the policy stands', async (bad) => {
      respond(http, unavailable());
      const client = await clientWith(2);
      await expect(client.queryRecords({ table: 'incident', limit: 1, retries: bad as never })).rejects.toBeTruthy();
      expect(http.calls).toHaveLength(3);
    });
});

/**
 * ARC-09-C99 - a 403 is a decision, not a fault.
 *
 * The client's retry loop rethrew 401, 400 and 404 at once and retried everything else, so a 403
 * (`INSUFFICIENT_PRIVILEGES`) cost the caller 1 s + 2 s + 4 s of backoff and four requests to be told
 * the same thing four times. The platform answers a request that breaks an access rule with a 403
 * (vendor/ServiceNowDocs/markdown/application-development/c_RuntimeAccessToAppTables.md: "a 403
 * Forbidden HTTP error"); asking again does not change a role. The corpus documents no 403 that clears
 * by itself, so none is retried here. What IS retried is unchanged and pinned below: 429, 5xx and a
 * request that did not reach the instance.
 */
describe('ARC-09-C99 - which statuses the client retries', () => {
  beforeEach(() => { setEnv(); resetFetchMock(http); });
  afterEach(() => vi.restoreAllMocks());

  const status = (code: number, text = 'x') => ({
    ok: false, status: code, statusText: text, headers: { get: () => null },
    text: async () => JSON.stringify({ error: { message: `HTTP ${code}` } }),
  });

  async function clientWith(maxRetries: number) {
    const { ServiceNowClient } = await import('../../src/servicenow/client.js');
    return new ServiceNowClient({
      instanceUrl: 'https://dummy.service-now.com', authMethod: 'basic',
      basic: { username: 'd', password: 'd' }, maxRetries, retryDelayMs: 0,
    } as never);
  }

  it('a 403 is ONE request and surfaces as INSUFFICIENT_PRIVILEGES, with the status kept', async () => {
    respond(http, status(403, 'Forbidden'));
    const client = await clientWith(3);
    const err = await client.queryRecords({ table: 'incident', limit: 1 }).catch((e) => e);
    expect(err).toMatchObject({ code: 'INSUFFICIENT_PRIVILEGES', details: { status: 403 } });
    expect(http.calls).toHaveLength(1);                       // not 1 + 3
  });

  it('...whatever the verb: a refused write is not sent a second time', async () => {
    const client = await clientWith(3);
    respond(http, status(403, 'Forbidden'));
    await expect(client.createRecord('incident', { short_description: 'x' })).rejects.toMatchObject({ code: 'INSUFFICIENT_PRIVILEGES' });
    expect(http.calls).toHaveLength(1);

    resetFetchMock(http); respond(http, status(403, 'Forbidden'));
    await expect(client.updateRecord('incident', 'a'.repeat(32), { state: '2' })).rejects.toMatchObject({ code: 'INSUFFICIENT_PRIVILEGES' });
    expect(http.calls).toHaveLength(1);
  });

  it('a refused delete is still classified as an ACL refusal, from one request', async () => {
    respond(http, status(403, 'Forbidden'));
    const client = await clientWith(3);
    await expect(client.deleteRecord('incident', 'a'.repeat(32))).rejects.toMatchObject({ code: 'DELETE_ACL_DENIED' });
    expect(http.calls).toHaveLength(1);
  });

  it('a 403 costs no backoff: a client whose delay is a minute answers at once', async () => {
    const { ServiceNowClient } = await import('../../src/servicenow/client.js');
    const client = new ServiceNowClient({
      instanceUrl: 'https://dummy.service-now.com', authMethod: 'basic',
      basic: { username: 'd', password: 'd' }, maxRetries: 3, retryDelayMs: 60_000,
    } as never);
    respond(http, status(403, 'Forbidden'));
    const started = Date.now();
    await expect(client.queryRecords({ table: 'incident', limit: 1 })).rejects.toMatchObject({ code: 'INSUFFICIENT_PRIVILEGES' });
    expect(Date.now() - started).toBeLessThan(2_000);
  }, 5_000);                                                  // a regression waits 60 s: fail in 5, not 30

  // The controls: the change is one status, and these must not move with it.
  it.each([
    [401, 'AUTHENTICATION_FAILED', 1],
    [400, 'INVALID_REQUEST', 1],
    [404, 'NOT_FOUND', 1],
    [429, 'RATE_LIMITED', 4],
    [503, 'RATE_LIMITED', 4],
    [500, 'REQUEST_FAILED', 4],
    [502, 'REQUEST_FAILED', 4],
  ])('a %i is %s and takes %i request(s) under a policy of 3 retries', async (code, expected, calls) => {
    respond(http, status(code));
    const client = await clientWith(3);
    await expect(client.queryRecords({ table: 'incident', limit: 1 })).rejects.toMatchObject({ code: expected });
    expect(http.calls).toHaveLength(calls);
  });

  it('a request that never reached the instance is still retried', async () => {
    reject(http, Object.assign(new Error('fetch failed'), { cause: Object.assign(new Error('connect ECONNRESET'), { code: 'ECONNRESET' }) }));
    respond(http, { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ result: [{ sys_id: 'x' }] }) });
    const client = await clientWith(3);
    const r = await client.queryRecords({ table: 'incident', limit: 1 });
    expect(r.records).toHaveLength(1);
    expect(http.calls).toHaveLength(2);
  });
});

/**
 * ARC-09-C332 — a change that got no answer is not sent again.
 *
 * The loop repeated every method after a timeout, a broken connection and a 500, 502 or 504. On an instance that needed longer than the limit one create
 * made up to four records, an update wrote the same work note four times, and a delete that had worked ended as "not found". A change is sent again only
 * when it surely was not carried out: the instance put it off (429, 503), or the request never left. In every other case the caller looks first.
 */
describe('ARC-09-C332 — a change that got no answer is not sent again', () => {
  beforeEach(() => { setEnv(); resetFetchMock(http); });
  afterEach(() => vi.restoreAllMocks());

  const CHANGES = ['create', 'update', 'delete', 'batch'] as const;
  const ID = 'a'.repeat(32);
  const LOOK = /Read the record before you send this again: it may have been done\.$/;
  const answered = (status: number) => ({
    ok: false, status, statusText: 'x', headers: { get: () => null }, text: async () => JSON.stringify({ error: { message: `HTTP ${status}` } }),
  });
  const failed = (code: string, more: object = {}) =>
    Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(`${code} the host`), { code, ...more }) });
  const everyAddress = (code: string) => Object.assign(new TypeError('fetch failed'), {
    cause: Object.assign(new AggregateError([1, 2].map((n) => Object.assign(new Error(`connect ${code} ${n}`), { code, syscall: 'connect' }))), { code }),
  });

  /** One request of each kind, by a client that repeats three times, when every attempt meets the same: how many were sent, and how it ended. */
  async function send(kind: 'read' | (typeof CHANGES)[number], meets: unknown) {
    const { ServiceNowClient } = await import('../../src/servicenow/client.js');
    const client = new ServiceNowClient({
      instanceUrl: 'https://dummy.service-now.com', authMethod: 'basic', basic: { username: 'd', password: 'd' }, maxRetries: 3, retryDelayMs: 0,
    });
    resetFetchMock(http);
    if (meets instanceof Error) reject(http, meets); else respond(http, meets);
    const work: Promise<unknown> = {
      read: () => client.queryRecords({ table: 'incident', limit: 1 }),
      create: () => client.createRecord('incident', { short_description: 'x' }),
      update: () => client.updateRecord('incident', ID, { work_notes: 'x' }),
      delete: () => client.deleteRecord('incident', ID),
      batch: () => client.batchRequest([{ id: '1', method: 'POST', url: '/api/now/table/incident', body: { short_description: 'x' } }]),
    }[kind]();
    const error = await work.then(() => null, (e: unknown) => e as { code: string; message: string; mayBeDone?: boolean });
    expect(error, 'it ended as if it had worked').not.toBeNull();
    return { requests: http.calls.length, code: error!.code, message: error!.message, marked: error!.mayBeDone === true };
  }

  const NOT_KNOWN = [
    ['no answer in time', () => Object.assign(new Error('This operation was aborted'), { name: 'AbortError' }), 'CONNECTION_TIMEOUT'],
    ['a connection that broke', () => failed('ECONNRESET', { syscall: 'read' }), 'NETWORK_ERROR'],
    ['an open connection that went silent', () => failed('ETIMEDOUT', { syscall: 'read' }), 'CONNECTION_TIMEOUT'],
    ['an answer that breaks off', () => ({ ...answered(201), ok: true, text: async () => { throw failed('UND_ERR_SOCKET'); } }), 'NETWORK_ERROR'],
    ['a 500', () => answered(500), 'REQUEST_FAILED'],
    ['a 502', () => answered(502), 'REQUEST_FAILED'],
    ['a 504', () => answered(504), 'REQUEST_FAILED'],
  ] as const;
  const NOT_DONE = [
    ['a 429', () => answered(429)],
    ['a 503', () => answered(503)],
    ['a refused connection', () => failed('ECONNREFUSED', { syscall: 'connect' })],
    ['a name that does not resolve', () => failed('ENOTFOUND', { syscall: 'getaddrinfo' })],
    ['no route to the host', () => failed('EHOSTUNREACH', { syscall: 'connect' })],
    ['a certificate that is not trusted', () => failed('SELF_SIGNED_CERT_IN_CHAIN')],
    ['a connection that did not come in time', () => failed('UND_ERR_CONNECT_TIMEOUT')],
    ['a connection that the system gave up on', () => failed('ETIMEDOUT', { syscall: 'connect' })],
    ['the same at every address of the host', () => everyAddress('ETIMEDOUT')],
    ['a proxy that does not open the way', () => Object.assign(new TypeError('fetch failed'), {
      cause: Object.assign(new Error('Proxy response (502) !== 200 when HTTP Tunneling'), { name: 'AbortError', code: 'UND_ERR_ABORTED' }) })],
  ] as const;

  for (const kind of CHANGES) {
    it.each(NOT_KNOWN)(`${kind}: %s is one request`, async (_what, meets) => {
      expect((await send(kind, meets())).requests).toBe(1);
    });

    it.each(NOT_DONE)(`${kind}: %s means that it was not carried out, so it is sent again`, async (_what, meets) => {
      const { requests, message } = await send(kind, meets());
      expect(requests).toBe(4);
      expect(message).not.toMatch(LOOK);
    });

    it.each([405, 409, 413])(`${kind}: a %i is a refusal, one request and nothing to look for`, async (status) => {
      const { requests, message } = await send(kind, answered(status));
      expect(requests).toBe(1);
      expect(message).not.toMatch(LOOK);
    });
  }

  // The sentence is for the reader. The code that would go on, or send the change again, reads the mark.
  it('the error of a change that nobody knows the end of is marked, and no other is', async () => {
    const kinds = ['read', ...CHANGES] as const;
    const marked = async (meets: () => unknown) => {
      const found: string[] = [];
      for (const kind of kinds) if ((await send(kind, meets())).marked) found.push(kind);
      return found;
    };
    for (const [what, meets] of NOT_KNOWN) expect(await marked(meets), what).toEqual([...CHANGES]);
    for (const [what, meets] of NOT_DONE) expect(await marked(meets), what).toEqual([]);
    for (const status of [400, 401, 403, 404, 405, 409, 413]) expect(await marked(() => answered(status)), String(status)).toEqual([]);
  });

  it.each(NOT_KNOWN)('%s: a create, an update and a batch end with their code and say that the record comes first', async (_what, meets, code) => {
    for (const kind of ['create', 'update', 'batch'] as const) {
      const end = await send(kind, meets());
      expect(end.code).toBe(code);
      expect(end.message).toMatch(LOOK);
      expect(end.message).not.toContain('query records');
    }
  });

  // ARC-09-C322 — a delete has codes of its own, chosen by the words of a refusal. "This operation was aborted" is no refusal: it ended as a missing right,
  // so the reader asked for a role while the instance was asleep.
  it.each(NOT_KNOWN.filter(([, , code]) => code !== 'REQUEST_FAILED'))('%s: a delete ends with the same code, not as a refusal', async (_what, meets, code) => {
    const end = await send('delete', meets());
    expect(end.code).toBe(code);
    expect(end.message).toMatch(LOOK);
  });

  it('a delete that never left ends with the code of the network', async () => {
    expect((await send('delete', failed('ECONNREFUSED', { syscall: 'connect' }))).code).toBe('CONNECTION_REFUSED');
  });

  it('a delete that the instance answered with a 502 says it as well', async () => {
    const end = await send('delete', answered(502));
    expect(end.code).toBe('DELETE_FAILED');
    expect(end.message).toMatch(LOOK);
  });

  it.each(NOT_KNOWN)('a read is asked again as before: %s', async (_what, meets, code) => {
    const end = await send('read', meets());
    expect(end).toMatchObject({ requests: 4, code });
    expect(end.message).not.toMatch(LOOK);
  });
});
