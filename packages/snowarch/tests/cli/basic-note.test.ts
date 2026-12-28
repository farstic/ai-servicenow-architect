// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { afterEach, describe, expect, it } from 'vitest';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { authFailedReason, authFailedRetry, EXIT_FAILED, EXIT_OK, MAX_ATTEMPTS, NOTHING_SAVED, runAdd, runSetCredentials, runTest, type AddIo, type ManageDeps }
  from '../../src/cli/instance.js';
import { makeProbes } from '../../src/doctor/probes-binding.js';
import { ERROR_CODES, type ErrorCode } from '../../src/errors/codes.js';
import { probeAll, ROLE_MISSING_HINT, type TokenResult } from '../../src/servicenow/probes.js';
import type { StoreInstance } from '../../src/store/schema.js';
import { fakeRest } from '../helpers/fake-rest.js';
import { trackTempDir } from '../helpers/server-child.js';

/**
 * ARC-09-C313 — the password is right and is still refused.
 *
 * Where an instance enforces ServiceNow's Basic authentication restriction, a Basic sign-in of an account that is not allowed is blocked, whatever its password
 * (vendor/ServiceNowDocs/markdown/platform-security/authentication/basic-auth-restriction.md). The product answered with "wrong, expired, or the account is
 * locked", up to three times, and then named a page that the documentation does not have. Two users of 2.2.6 stopped there.
 *
 * What is held here, for the wizard, `set-credentials` and `instance test`:
 *   - a refused BASIC sign-in gets the registry's note, once a run, before the reader is asked again;
 *   - the documentation names no status for such a refusal, so a 403 on the FIRST request gets a second sentence after the role hint;
 *   - an OAuth sign-in gets neither, and a missing role on a LATER request gets neither: there the sign-in was accepted;
 *   - nothing asks the instance once more than before, and `--json` keeps its shape.
 *
 * Every secret is assembled, never spelled.
 */
const WAY_OUT = 'open All › Basic Auth Restriction › Properties and set "Maintain current login" for the account (this needs the security_admin role), '
  + 'or connect with OAuth instead.';
const NOTE = 'If the same user name and password work in the browser, do not type them again. The instance may block Basic authentication for this account. '
  + `Ask its administrator to ${WAY_OUT}`;
const NOTE_403 = `Or the instance blocks Basic authentication for this account: ask its administrator to ${WAY_OUT}`;
/** Any trace of the note, in either form. */
const TRACE = /Basic Auth Restriction|Basic authentication/;

const URL_PDI = 'https://dev12345.service-now.com';
const USERNAME = 'svc.snowarch';
const PASSWORD = ['pw', '-', 'first'].join('');
const OTHER_PASSWORD = ['pw', '-', 'second'].join('');
const CLIENT_SECRET = ['cs', '-', 'fixture'].join('');

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const storeIn = (instances?: Record<string, unknown>): string => {
  const dir = trackTempDir(mkdtempSync(join(tmpdir(), 'basic-note-')));
  dirs.push(dir);
  const path = join(dir, 'instances.json');
  if (instances) {
    writeFileSync(path, `${JSON.stringify({ version: 1, defaultInstance: 'pdi', instances }, null, 2)}\n`, { mode: 0o600 });
    chmodSync(path, 0o600);
  }
  return path;
};

const BASIC = { method: 'basic', username: USERNAME, password: PASSWORD } as const;
const OAUTH = { method: 'oauth_ropc', username: USERNAME, password: PASSWORD, clientId: 'cid', clientSecret: CLIENT_SECRET } as const;
const entry = (auth: StoreInstance['auth']): Record<string, unknown> => ({
  url: URL_PDI, environment: 'pdi', auth, preset: 'read-only',
  flags: { WRITE_ENABLED: 'false', CMDB_WRITE_ENABLED: 'false', SCRIPTING_ENABLED: 'false', ATF_ENABLED: 'false', NOW_ASSIST_ENABLED: 'false', FLUENT_ENABLED: 'false' },
  toolPackage: 'full', maxRecords: 100, prodWriteAck: false,
});

/** A terminal that keeps what was asked and what was written in ONE text, in order: where the note stands is what these tests are about. */
const screen = (answers: readonly string[], secrets: readonly string[] = [PASSWORD], stdin?: string): AddIo & { text: () => string } => {
  const left = [...answers];
  const queue = [...secrets];
  const out: string[] = [];
  async function* lines(): AsyncGenerator<Buffer> { yield Buffer.from(stdin ?? '', 'utf8'); }
  return {
    ask: async (prompt: string) => { out.push(prompt); const answer = left.length > 0 ? (left.shift() as string) : null; out.push(`${answer ?? ''}\n`); return answer; },
    write: (text: string) => { out.push(text); },
    secret: async () => (queue.length > 1 ? (queue.shift() as string) : (queue[0] ?? '')),
    ...(stdin === undefined ? {} : {
      io: { stdin: lines() as unknown as NodeJS.ReadStream, stdout: { write: () => true } as unknown as NodeJS.WriteStream },
    }),
    text: () => out.join(''),
  };
};

/** `sys_user`, the first request, answers in turn; every other table answers 200 unless `later` says otherwise. */
const instance = (first: readonly number[], later: Record<string, { status: number }> = {}) => {
  const queue = [...first];
  const calls: number[] = [];
  return {
    calls,
    make: () => {
      const status = queue.length > 1 ? (queue.shift() as number) : (queue[0] ?? 200);
      calls.push(status);
      return fakeRest({
        sys_user: { status },
        sys_user_has_role: { status: 200, records: [{ 'role.name': 'admin' }] },
        sys_update_set: { status: 200 }, sys_script_include: { status: 200 }, cmdb_ci: { status: 200 }, sys_atf_test: { status: 200 },
        sys_properties: { status: 200, records: [{ sys_id: 'x' }] },
        ...later,
      });
    },
  };
};

const reachable = async () => ({ ok: true as const, status: 200, latencyMs: 1 });
const deps = (storePath: string, make: () => unknown, token?: TokenResult): ManageDeps => ({
  storePath,
  configPath: `${storePath}.config`,
  makeClient: make as unknown as ManageDeps['makeClient'],
  reachability: reachable as unknown as ManageDeps['reachability'],
  env: {},
  now: () => '2026-12-24T18:00:00.000Z',
  // The real probe, with the instance's answer to the token request in place of the network.
  ...(token ? { probe: ((client: never, options: object) => probeAll(client, { ...options, tokenProbe: async () => token })) as ManageDeps['probe'] } : {}),
});

const count = (text: string, part: string): number => text.split(part).length - 1;
const noteOf = (code: string): string | undefined => (ERROR_CODES as readonly ErrorCode[]).find((e) => e.code === code)?.basicNote;
const add = { label: 'pdi', url: URL_PDI, environment: 'pdi', auth: 'basic' as const, preset: 'pdi-developer' };

describe('ARC-09-C313 — the registry has the note, for the two codes a refused first request can end in', () => {
  it('word for word, and on no other code', () => {
    const noted = (ERROR_CODES as readonly ErrorCode[]).filter((e) => e.basicNote !== undefined).map((e) => [e.code, e.basicNote]);
    expect(noted).toEqual([['AUTHENTICATION_FAILED', NOTE], ['INSUFFICIENT_PRIVILEGES', NOTE_403]]);
  });

  it('beside the meaning and the remedy, never inside them, and it never proposes the decision that takes the browser sign-in away', () => {
    for (const code of ['AUTHENTICATION_FAILED', 'INSUFFICIENT_PRIVILEGES']) {
      const e = (ERROR_CODES as readonly ErrorCode[]).find((c) => c.code === code) as ErrorCode;
      expect(`${e.meaning} ${e.remedy}`, code).not.toMatch(TRACE);
      expect(noteOf(code), code).toBeDefined();
      expect(noteOf(code), code).not.toMatch(/web service access only|Convert/i);
    }
  });
});

describe('ARC-09-C313 — the wizard', () => {
  it('a refused Basic sign-in: the note once, under the first refusal and above the choice, and the last line names the pages that exist', async () => {
    const refused = instance([401, 401, 401]);
    const io = screen([USERNAME, '1', '1'], [PASSWORD, OTHER_PASSWORD, PASSWORD]);
    const result = await runAdd({ ...add }, io, deps(storeIn(), refused.make));
    const text = io.text();

    expect(result.exitCode).toBe(EXIT_FAILED);
    expect(count(text, NOTE), text).toBe(1);
    const at = [authFailedRetry(2), NOTE, '[1] password', authFailedRetry(3), `after ${MAX_ATTEMPTS} attempts`].map((part) => text.indexOf(part));
    expect(at, text).toEqual([...at].sort((a, b) => a - b));
    expect(at.every((i) => i >= 0), text).toBe(true);

    const last = text.slice(text.indexOf(`after ${MAX_ATTEMPTS} attempts`));
    expect(last).toContain('All › User Administration › Users');
    expect(last).toContain('All › Basic Auth Restriction › Properties');
    expect(text).not.toContain('System Security');
    // Not one sign-in more than the three attempts.
    expect(refused.calls).toHaveLength(MAX_ATTEMPTS);
  });

  it('a refused OAuth sign-in: no note, and the last line does not name the Basic page', async () => {
    const refused = instance([200]);
    const io = screen([USERNAME, 'cid', '1', 'cid', '1', 'cid'], [PASSWORD, CLIENT_SECRET]);
    const result = await runAdd({ ...add, auth: 'oauth_ropc' }, io, deps(storeIn(), refused.make, { ok: false, error: 'invalid_grant', httpStatus: 401 }));
    const text = io.text();

    expect(result.exitCode).toBe(EXIT_FAILED);
    expect(text).toContain(`after ${MAX_ATTEMPTS} attempts`);
    expect(text).toContain('All › User Administration › Users');
    expect(text).not.toMatch(TRACE);
  });

  it('a run that cannot ask gets it once, between the reason and "Nothing saved."', async () => {
    const refused = instance([401]);
    const io = screen([], [], `${PASSWORD}\n`);
    const result = await runAdd({ ...add, username: USERNAME, passwordStdin: true, yes: true }, io, deps(storeIn(), refused.make));

    expect(result.exitCode).toBe(EXIT_FAILED);
    expect(io.text()).toContain(`AUTHENTICATION_FAILED — ${authFailedReason()}\n${NOTE}\n${NOTHING_SAVED}\n`);
    expect(count(io.text(), NOTE)).toBe(1);
    expect(refused.calls).toHaveLength(1);
  });

  it('403 on the first request: the second sentence follows the role hint, once, also when a second account is refused in the same way', async () => {
    const refused = instance([403, 403]);
    const io = screen([USERNAME, 'y', 'other.user', 'n'], [PASSWORD, OTHER_PASSWORD]);
    const result = await runAdd({ ...add }, io, deps(storeIn(), refused.make));
    const text = io.text();

    expect(result.exitCode).toBe(EXIT_FAILED);
    expect(text).toContain(`${ROLE_MISSING_HINT} ${NOTE_403}\nTry a different account? [y/N] `);
    expect(count(text, ROLE_MISSING_HINT)).toBe(2);
    expect(count(text, NOTE_403), text).toBe(1);
    expect(text).not.toContain(NOTE);
    expect(refused.calls).toHaveLength(2);
  });

  it('two wrong passwords and then the right one of an account without the role: the last answer is told, not three refusals', async () => {
    const last = instance([401, 401, 403]);
    const io = screen([USERNAME, '1', '1'], [OTHER_PASSWORD, OTHER_PASSWORD, PASSWORD]);
    const result = await runAdd({ ...add }, io, deps(storeIn(), last.make));

    expect(result.exitCode).toBe(EXIT_FAILED);
    expect(io.text()).toContain(`${ROLE_MISSING_HINT} ${NOTE_403}\n${NOTHING_SAVED}\n`);
    expect(io.text(), 'the third password was right').not.toContain(`after ${MAX_ATTEMPTS} attempts`);
    expect(result.message).toBe(NOTHING_SAVED);
    expect(last.calls).toHaveLength(MAX_ATTEMPTS);
  });

  it('...and in a run that cannot ask', async () => {
    const io = screen([], [], `${PASSWORD}\n`);
    await runAdd({ ...add, username: USERNAME, passwordStdin: true, yes: true }, io, deps(storeIn(), instance([403]).make));
    expect(io.text()).toContain(`${ROLE_MISSING_HINT} ${NOTE_403}\n${NOTHING_SAVED}\n`);
  });

  it('a missing role on a LATER request is no refused sign-in: no note, and the instance is saved', async () => {
    const io = screen([''], [PASSWORD]);
    const later = instance([200], { sys_user_has_role: { status: 403 }, sys_update_set: { status: 403 } });
    const result = await runAdd({ ...add, username: USERNAME, makeDefault: true }, io, deps(storeIn(), later.make));
    expect(result.exitCode, io.text()).toBe(EXIT_OK);
    expect(io.text()).toContain('role missing');
    expect(io.text()).not.toMatch(TRACE);
  });

  it('a run that changes from OAuth to Basic gets the note when Basic is refused, and not before', async () => {
    const io = screen([USERNAME, 'cid', 'y', USERNAME, '3'], [PASSWORD, CLIENT_SECRET, PASSWORD]);
    await runAdd({ ...add, auth: 'oauth_ropc' }, io, deps(storeIn(), instance([401]).make, { ok: false, error: 'invalid_client', httpStatus: 401 }));
    const text = io.text();
    const change = text.indexOf('Switch to basic authentication?');
    expect(change, text).toBeGreaterThan(0);
    expect(text.slice(0, change)).not.toMatch(TRACE);
    expect(count(text.slice(change), NOTE), text).toBe(1);
  });
});

describe('ARC-09-C313 — set-credentials', () => {
  it('a refused Basic sign-in: the note once, before the question, and the stored credentials stay', async () => {
    const path = storeIn({ pdi: entry(BASIC) });
    const before = readFileSync(path, 'utf8');
    const refused = instance([401]);
    const io = screen(['', 'y', '', 'y', ''], [OTHER_PASSWORD]);

    expect(await runSetCredentials({ label: 'pdi' }, io, deps(path, refused.make))).toBe(EXIT_FAILED);
    const text = io.text();
    expect(count(text, NOTE), text).toBe(1);
    expect(text.indexOf(NOTE)).toBeLessThan(text.indexOf(authFailedRetry(2)));
    expect(text.slice(text.indexOf(`after ${MAX_ATTEMPTS} attempts`))).toContain('All › Basic Auth Restriction › Properties');
    expect(text).not.toContain('System Security');
    expect(refused.calls).toHaveLength(MAX_ATTEMPTS);
    expect(readFileSync(path, 'utf8')).toBe(before);
  });

  it('a refused OAuth sign-in: no note', async () => {
    const io = screen(['', 'cid', 'n'], [OTHER_PASSWORD, CLIENT_SECRET]);
    const token = { ok: false, error: 'invalid_grant', httpStatus: 401 };
    expect(await runSetCredentials({ label: 'pdi' }, io, deps(storeIn({ pdi: entry(OAUTH) }), instance([200]).make, token))).toBe(EXIT_FAILED);
    expect(io.text()).toContain(authFailedReason());
    expect(io.text()).not.toMatch(TRACE);
  });

  it('403 on the first request: the hint and the second sentence, and not "the instance rejected the credentials"', async () => {
    const refused = instance([403, 403]);
    const io = screen(['', 'y', 'other.user', 'n'], [OTHER_PASSWORD]);
    expect(await runSetCredentials({ label: 'pdi' }, io, deps(storeIn({ pdi: entry(BASIC) }), refused.make))).toBe(EXIT_FAILED);
    const text = io.text();
    expect(text).toContain(`${ROLE_MISSING_HINT} ${NOTE_403}\nTry a different account? [y/N] `);
    expect(count(text, NOTE_403), text).toBe(1);
    expect(text, 'the role is missing, the password is not wrong').not.toContain(authFailedReason());
    expect(refused.calls).toHaveLength(2);
  });

  it('two wrong passwords and then the right one of an account without the role: the last answer is told, not three refusals', async () => {
    const path = storeIn({ pdi: entry(BASIC) });
    const before = readFileSync(path, 'utf8');
    const last = instance([401, 401, 403]);
    const io = screen(['', 'y', '', 'y', ''], [OTHER_PASSWORD]);

    expect(await runSetCredentials({ label: 'pdi' }, io, deps(path, last.make))).toBe(EXIT_FAILED);
    expect(io.text().endsWith(`${ROLE_MISSING_HINT} ${NOTE_403}\n${NOTHING_SAVED}\n`), io.text()).toBe(true);
    expect(io.text(), 'the third password was right').not.toContain(`after ${MAX_ATTEMPTS} attempts`);
    expect(last.calls).toHaveLength(MAX_ATTEMPTS);
    expect(readFileSync(path, 'utf8')).toBe(before);
  });

  it('a run that cannot ask gets the note once', async () => {
    const io = screen([''], [], `${OTHER_PASSWORD}\n`);
    expect(await runSetCredentials({ label: 'pdi', passwordStdin: true }, io, deps(storeIn({ pdi: entry(BASIC) }), instance([401]).make))).toBe(EXIT_FAILED);
    expect(io.text()).toContain(`AUTHENTICATION_FAILED — ${authFailedReason()}\n${NOTE}\n${NOTHING_SAVED}\n`);
  });
});

describe('ARC-09-C313 — instance test', () => {
  const run = async (auth: StoreInstance['auth'], first: number, options: { json?: boolean; later?: Record<string, { status: number }>; token?: TokenResult } = {}) => {
    const io = screen([]);
    const code = await runTest({ label: 'pdi', ...(options.json ? { json: true } : {}) }, io,
      deps(storeIn({ pdi: entry(auth) }), instance([first], options.later).make, options.token));
    return { code, text: io.text() };
  };

  it('Basic: the note after the line that says "auth failed", and the role hint with the second sentence after "role missing"', async () => {
    const refused = await run(BASIC, 401);
    expect(refused.code).toBe(EXIT_FAILED);
    expect(refused.text).toMatch(/Probes: auth: auth failed · [^\n]*\n/);
    expect(refused.text.endsWith(`\n${NOTE}\n`), refused.text).toBe(true);

    const denied = await run(BASIC, 403);
    expect(denied.code).toBe(EXIT_FAILED);
    expect(denied.text).toMatch(/Probes: auth: role missing · [^\n]*\n/);
    expect(denied.text.endsWith(`\n${ROLE_MISSING_HINT} ${NOTE_403}\n`), denied.text).toBe(true);
  });

  it('OAuth, a sign-in that worked, and a role that a later request misses: no note', async () => {
    const token = { ok: false, error: 'invalid_grant', httpStatus: 401 };
    expect((await run(OAUTH, 200, { token })).text).not.toMatch(TRACE);
    expect((await run(OAUTH, 403, { token: { ok: true } })).text).not.toMatch(TRACE);
    expect((await run(BASIC, 200)).text).not.toMatch(TRACE);
    expect((await run(BASIC, 200, { later: { sys_user_has_role: { status: 403 }, sys_script_include: { status: 403 } } })).text).not.toMatch(TRACE);
  });

  it('--json keeps its shape: the statuses, and not a word more', async () => {
    const { code, text } = await run(BASIC, 401, { json: true });
    expect(code).toBe(EXIT_FAILED);
    const printed = JSON.parse(text) as { instances: Record<string, Record<string, unknown>> };
    expect(Object.keys(printed.instances.pdi ?? {}).sort()).toEqual(['at', 'atf', 'auth', 'cmdb', 'fluent', 'nowAssist', 'scripting', 'write']);
    expect(text).not.toMatch(TRACE);
  });
});

describe('ARC-09-C313 — SV-04 says how it signed in, so that the doctor can add the note', () => {
  it.each([['basic', BASIC], ['oauth_ropc', OAUTH]] as const)('%s', async (method, auth) => {
    const probes = makeProbes({ readEntry: () => entry(auth) as unknown as StoreInstance, makeClient: instance([403]).make as never, env: {} });
    const result = await probes.runAll('pdi');
    expect(result.code).toBe('INSUFFICIENT_PRIVILEGES');
    expect(result.data).toMatchObject({ signIn: method });
    // The words are the contract's: the check gives the code and the method, and no remedy of its own.
    expect(result.remedy).toBeUndefined();
  });
});
