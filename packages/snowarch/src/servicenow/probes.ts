// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-07-S03 — one library that proves an instance's credentials, and never locks an account out.
 *
 * Three callers need the same answer: the wizard while it is being set up, `instance test`
 * afterwards, and the ARC-08 doctor later. If each asked in its own way they would disagree about
 * the same instance on the same day, and the user would believe the last one they ran.
 *
 * The rule that shapes every function here: ONE HTTP REQUEST PER PROBE, EVER. The client is
 * constructed with `maxRetries: 0` even though it already excludes authentication failures from
 * its retry policy, because "excluded today" is a property of code somebody may reasonably change
 * and "no retries configured" is a property of this call. A retried 401 is an account three
 * attempts closer to a lockout, on an instance whose lockout policy we do not know.
 *
 * Nothing here writes. Every probe is a `GET` with `sysparm_limit=1`, and the one that is not a
 * GET — the ROPC token request — asks for a token and discards it.
 */
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { createRequire } from 'node:module';
import { delimiter, dirname, join } from 'node:path';

import { remedyFor } from '../errors/codes.js';
import { FLAG_NAMES, type FlagName } from '../utils/permissions.js';
import { npmSpelling } from '../utils/shell.js';
import { envValue } from '../utils/env-name.js';
import { classifyNetworkError } from './net-errors.js';
import { readRelease } from './release.js';

/**
 * The sentence every review screen prints ONCE, above the probe lines.
 *
 * A probe proves the account can READ the table family a flag unlocks. It does not prove a write
 * will be allowed: ServiceNow evaluates write ACLs per call, per record, and a probe that implied
 * otherwise would be the wizard promising something the instance has not agreed to.
 */
export const HONESTY_NOTE =
  'Probes confirm the account can reach each table family; write ACLs are still evaluated per call.';

export type ProbeStatus = 'ok' | 'auth failed' | 'role missing' | 'unreachable' | 'error'
  | 'not licensed' | 'not installed' | 'not known' | 'skipped';

export interface AuthProbe {
  status: ProbeStatus;
  code?: string;
  httpStatus?: number;
  roles?: string[];
  hint?: string;
  detail?: string;
}

export interface CapabilityProbe {
  flag: FlagName;
  status: ProbeStatus;
  detail: string;
}

export interface LastProbe {
  at: string;
  auth: ProbeStatus;
  write: ProbeStatus;
  scripting: ProbeStatus;
  cmdb: ProbeStatus;
  atf: ProbeStatus;
  nowAssist: ProbeStatus;
  fluent: ProbeStatus;
  /** ARC-09-C297 — the build that the instance runs, `null` when it was asked for and not read. Absent after a refused sign-in, and in a record of 2.2.7 and earlier. */
  release?: string | null;
}

/**
 * ARC-07-C6 — THE ORDER AND THE NAMES OF A PROBE RECORD, once, for every renderer.
 *
 * There were two. `probeSummary` (the wizard's Saved line) printed seven fields in the flag order,
 * spelled as the flags are — `auth · write · cmdb_write · scripting · atf · now_assist · fluent`.
 * `probeCell` (the `instance list` table) printed FIVE in a different order with different names —
 * `auth · write · scripting · cmdb · atf` — and silently dropped `nowAssist` and `fluent`. So an
 * instance whose Now Assist probe came back `not licensed` listed as a row of `ok`s, and the two
 * surfaces disagreed about both the vocabulary and the number of facts a probe has.
 *
 * DERIVED FROM `FLAG_NAMES`, not spelled again: a seventh capability added to the flags appears in
 * both renderers or in neither, and cannot appear under two names. `auth` leads because it is not a
 * capability — it is the question the other six presuppose, and a reader scanning a row wants the
 * answer to "did it log in" before the answer to "may it write".
 */
export const PROBE_FIELD_OF: Readonly<Record<FlagName, keyof Omit<LastProbe, 'at' | 'auth' | 'release'>>> =
  Object.freeze({
    WRITE_ENABLED: 'write',
    CMDB_WRITE_ENABLED: 'cmdb',
    SCRIPTING_ENABLED: 'scripting',
    ATF_ENABLED: 'atf',
    NOW_ASSIST_ENABLED: 'nowAssist',
    FLUENT_ENABLED: 'fluent',
  });

export interface ProbeField {
  /** How it is written for a reader: the flag's own name, lower-cased. `auth` is its own. */
  label: string;
  /** The key in the stored record. */
  key: keyof Omit<LastProbe, 'at' | 'release'>;
  /** The flag that turns the capability on — `null` for `auth`, which no flag gates. */
  flag: FlagName | null;
}

/**
 * WHAT A PROBE RESULT IS CALLED, in one place — ARC-07-W16.
 *
 * THREE SURFACES RENDER THE SAME MEASUREMENT: the permissions screen's annotation, the wizard's Saved
 * line, and `instance list`'s probe column. The screen said `@servicenow/sdk not on PATH`, the other
 * two said `not installed`, and a user who saw two of them saw two findings where there was one.
 *
 * ARC-07-C6 already noticed half of this — it made the ORDER and the NAMES come from `PROBE_FIELDS`
 * for exactly this reason — and left the VALUES formatted separately in each place. Putting the words
 * here finishes that row's argument: `probeFieldText` is now the one renderer, and C6's assertion that
 * the Saved line equals the list cell holds by construction rather than by two functions agreeing.
 *
 * `ok`, `skipped` and an unknown status pass through as themselves; there is nothing to translate.
 */
export const statusWords = (status: string | undefined): string => {
  switch (status) {
    case 'role missing': return 'role missing';
    case 'not licensed': return 'no licence detected';
    case 'not installed': return 'ServiceNow SDK not installed';
    case 'not known': return 'npm gave no answer';
    case undefined: return 'not run';
    default: return String(status);
  }
};

/**
 * One probe field, as every surface prints it — `auth: ok`, `fluent: ServiceNow SDK not installed`.
 *
 * The colon arrived with the words: the values are phrases now, and `atf no licence detected` without
 * one reads as a sentence fragment rather than a field and its value.
 */
export const probeFieldText = (label: string, status: string | undefined): string =>
  `${label}: ${statusWords(status)}`;

export const PROBE_FIELDS: readonly ProbeField[] = Object.freeze([
  { label: 'auth', key: 'auth', flag: null } as ProbeField,
  ...FLAG_NAMES.map((flag): ProbeField => ({
    label: flag.replace(/_ENABLED$/, '').toLowerCase(),
    key: PROBE_FIELD_OF[flag],
    flag,
  })),
]);

/** What a probe needs of a client. `ServiceNowClient` satisfies it; a fake can too. */
export interface ProbeClient {
  queryRecords(params: { table: string; query?: string; fields?: string; limit?: number }):
  Promise<{ count: number; records: unknown[] }>;
}

/** The 403 hint, spelled once: the account is real, the role is not. */
export const ROLE_MISSING_HINT =
  'The credentials are valid but the account cannot read sys_user over REST. On a PDI use the '
  + 'admin account; elsewhere ask for a role that grants sys_user read (itil or admin).';

export const ROLES_UNREADABLE_HINT = 'could not read roles';

/**
 * ARC-09-C313 — the registry's note for a refused BASIC sign-in, or nothing.
 *
 * `auth failed` and `role missing` of an auth probe are both the answer to its FIRST request, so the sign-in itself was refused. A role that a later request
 * misses is a capability's status, never this one. OAuth gets no note: the restriction is on Basic authentication.
 */
export function basicNoteFor(auth: AuthProbe, method: 'basic' | 'oauth_ropc'): string | undefined {
  if (method !== 'basic' || auth.code === undefined) return undefined;
  return auth.status === 'auth failed' || auth.status === 'role missing' ? remedyFor(auth.code)?.basicNote : undefined;
}

/**
 * ServiceNow's OAuth error bodies, as DATA.
 *
 * RFC 6749 §5.2 names these; what a given instance actually returns is CAPTURED, not assumed —
 * ARC-07-S11 records the real texts from a PDI with the hardening property toggled and fills
 * `tests/fixtures/oauth-ropc-errors.json`. Until then this table is the RFC's names, and anything
 * unrecognised falls through to `auth failed` with the raw value in `detail` rather than being
 * guessed at.
 */
export const ROPC_ERROR_TABLE: ReadonlyArray<{
  error: string;
  status: ProbeStatus;
  code?: string;
  hint?: string;
}> = Object.freeze([
  {
    error: 'unsupported_grant_type',
    status: 'auth failed',
    code: 'OAUTH_ROPC_DISABLED',
    hint: 'This instance has disabled the OAuth password grant (system property '
      + 'glide.oauth.inbound.ropc.grant_type.disabled = true — Security Center hardening). Use '
      + 'basic authentication, or ask the instance admin; the client-credentials grant is on the '
      + 'roadmap.',
  },
  {
    error: 'invalid_client',
    status: 'auth failed',
    code: 'OAUTH_CLIENT_INVALID',
    hint: 'Client ID or client secret rejected; the user password was not checked.',
  },
  { error: 'invalid_grant', status: 'auth failed' },
  { error: 'access_denied', status: 'auth failed' },
]);

/** The token response this probe understands. Nothing is stored from it. */
export interface TokenResult { ok: boolean; error?: string; httpStatus?: number }

/**
 * Prove the credentials. One request; on 401, never a second.
 *
 * The 403 path is its own status rather than a failure: on a hardened instance the login is
 * correct and the REST ACL is not, and telling that user their password is wrong sends them to
 * change a password that works.
 */
export async function probeAuth(client: ProbeClient, {
  username,
  authMethod = 'basic',
  tokenProbe,
  env = process.env,
}: {
  username?: string;
  authMethod?: 'basic' | 'oauth_ropc';
  tokenProbe?: () => Promise<TokenResult>;
  env?: NodeJS.ProcessEnv;
} = {}): Promise<AuthProbe> {
  if (authMethod === 'oauth_ropc') {
    if (!tokenProbe) return { status: 'error', detail: 'no token probe supplied' };
    let token: TokenResult;
    try {
      token = await tokenProbe();
    } catch (err) {
      return unreachable(err, env);
    }
    if (!token.ok) {
      const row = ROPC_ERROR_TABLE.find((r) => r.error === token.error);
      return row
        ? { status: row.status, ...(row.code ? { code: row.code } : {}), ...(row.hint ? { hint: row.hint } : {}),
          ...(token.httpStatus ? { httpStatus: token.httpStatus } : {}) }
        // Unrecognised: the raw value, said plainly, rather than a guess dressed as a diagnosis.
        : { status: 'auth failed', code: 'AUTHENTICATION_FAILED',
          detail: token.error ?? 'the token request failed with no error field' };
    }
  }

  try {
    await client.queryRecords({ table: 'sys_user', fields: 'sys_id', limit: 1 });
  } catch (err) {
    return fromClientError(err, env);
  }

  // Best effort, and after the login is already proven: a 403 here means the roles cannot be
  // read, not that the account is unusable — the review screen simply annotates less.
  if (!username) return { status: 'ok' };
  try {
    const result = await client.queryRecords({
      table: 'sys_user_has_role',
      query: `user.user_name=${username}`,
      fields: 'role.name',
      limit: 200,
    });
    const roles = result.records
      .map((r) => (r as Record<string, unknown>)['role.name'])
      .filter((r): r is string => typeof r === 'string' && r !== '');
    return { status: 'ok', roles };
  } catch {
    return { status: 'ok', hint: ROLES_UNREADABLE_HINT };
  }
}

/** The table each flag's probe reads, and what "ok" means for it. Keyed by `FLAG_NAMES`. */
export const CAPABILITY_TABLE: Readonly<Record<FlagName, {
  table?: string;
  query?: string;
  /** True when a 200 with zero rows is NOT ok — the rows are the evidence. */
  needsRows?: boolean;
  local?: 'fluent';
  emptyStatus?: ProbeStatus;
  emptyDetail?: string;
}>> = Object.freeze({
  WRITE_ENABLED: { table: 'sys_update_set' },
  SCRIPTING_ENABLED: { table: 'sys_script_include' },
  CMDB_WRITE_ENABLED: { table: 'cmdb_ci' },
  ATF_ENABLED: { table: 'sys_atf_test' },
  NOW_ASSIST_ENABLED: {
    table: 'sys_properties',
    query: 'nameSTARTSWITHsn_generative_ai',
    needsRows: true,
    emptyStatus: 'not licensed',
    // "properties found", never "Now Assist works": a plugin can be installed without a licence,
    // and the tools themselves report the licence error. Recorded as a limitation in S10.
    emptyDetail: 'no Now Assist properties found — plugin absent or not licensed',
  },
  FLUENT_ENABLED: { local: 'fluent' },
});

/** What npm said: where its global programs are; nothing, when it is not on PATH; or `silent`, a clause that says how it failed to say it. */
export type NpmAnswer = string | null | { silent: string };

/**
 * `notKnown` is the third answer beside installed and not installed (ARC-09-C330): npm is there and did not say where to look. It is the
 * sentence that the tool, the doctor and the wizard's probe print.
 */
export interface FluentCheck { installed: boolean; where?: string; version?: string; notKnown?: string }

/**
 * The SDK's version, from the `package.json` the resolver already found.
 *
 * ARC-08-S04 AC 5 says SV-03 "prints its version", and the check printed the LOCATION instead —
 * found in the acceptance pass (plan item B08-01..03, B08-03). The version is the more useful half
 * of the two in a pasted report ("which SDK do you have" is answerable; "where is it" rarely is),
 * so the check prints both now.
 *
 * Never throws. This whole probe is a hint: an unreadable or versionless `package.json` means the
 * SDK is still installed, and a doctor check that crashed on a malformed dependency would be worse
 * than one that says less.
 */
function sdkVersion(packageJson: string, read = readFileSync): string | undefined {
  try {
    const v = (JSON.parse(read(packageJson, 'utf8') as string) as { version?: unknown }).version;
    return typeof v === 'string' && v.length > 0 ? v : undefined;
  } catch { return undefined; }
}

/**
 * Is `@servicenow/sdk` on this machine — in the checkout, or installed globally?
 *
 * The global lookup spawns `npm root -g`, and on Windows `npm` is a `.cmd`: since Node 20.12
 * `child_process` refuses to spawn one without a shell, so the executable is LOCATED on PATH
 * first and a `.cmd` is run through `cmd /c`. Bare `spawn('npm')` looked like it worked
 * everywhere right up until it did not, on the one platform nobody develops on.
 *
 * The spawn is injected, so CI never runs the real `npm root -g` — which would be a network-shaped
 * dependency in a unit test and slow on every cell.
 *
 * In the checkout the FOLDERS are looked in, where Node itself would look, and the package is not resolved (ARC-09-C311): the
 * real one lists what may be imported from it, its package.json is not in the list, and to resolve that file therefore says
 * "not found" about a package that is there.
 *
 * Not in the root of the drive (ARC-09-C378): Node looks there too, on Windows every account may make `C:\node_modules`, and what is found is a
 * program that the tools start as the user.
 */
export function checkFluent({
  from = import.meta.url,
  runNpm = npmRoot,
  exists = existsSync,
}: Partial<{
  from: string;
  runNpm: () => NpmAnswer;
  exists: (p: string) => boolean;
}> = {}): FluentCheck {
  const inside = (root: string): string => join(root, '@servicenow', 'sdk', 'package.json');
  const inRoot = (dir: string): boolean => dirname(dirname(dir)) === dirname(dir);
  let found = (createRequire(from).resolve.paths('@servicenow/sdk') ?? []).filter((dir) => !inRoot(dir)).map(inside).find((p) => exists(p));
  if (!found) {
    const root = runNpm();
    if (root !== null && typeof root === 'object') {
      return { installed: false, notKnown: `${root.silent}, so it is not known whether the ServiceNow SDK is installed` };
    }
    if (root && exists(inside(root))) found = inside(root);
  }
  return found ? { installed: true, where: found, version: sdkVersion(found) } : { installed: false };
}

/**
 * `npm root -g`. Never throws. An npm that is on PATH and is too slow, fails or prints nothing has not said that anything is missing, so
 * that is an answer of its own. The 5 seconds are for the wizard and the doctor, where the answer is a hint; a tool that needs the SDK
 * waits longer.
 *
 * On Windows Node starts the program that lies behind `npm.cmd`, as the installer does (tools/snowarch/lib/steps/B04.mjs): `cmd /c` drops
 * the quotes of a path that holds a parenthesis or an `&`, so `C:\Program Files (x86)\nodejs` was cut at its first space.
 */
export function npmRoot(timeout = 5_000, {
  env = process.env,
  platform = process.platform,
}: Partial<{ env: NodeJS.ProcessEnv; platform: NodeJS.Platform }> = {}): NpmAnswer {
  const npm = locate('npm', env, platform);
  if (!npm) return null;
  const shim = npm.toLowerCase().endsWith('.cmd');
  const program = join(dirname(npm), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  const [file, ...first] = !shim ? [npm] : existsSync(program) ? [process.execPath, program] : ['cmd', '/c', npm];
  const asked = 'when it was asked where its global programs are';
  let result: Pick<SpawnSyncReturns<string>, 'error' | 'status' | 'signal' | 'stdout'>;
  try {
    result = spawnSync(file!, [...first, 'root', '-g'], { encoding: 'utf8', timeout });
  } catch (error) { result = { error: error as Error, status: null, signal: null, stdout: '' }; }
  if (result.error) {
    const code = (result.error as NodeJS.ErrnoException).code ?? result.error.message;
    return { silent: code === 'ETIMEDOUT' ? `npm did not say within ${timeout / 1000} seconds where its global programs are`
      : `npm could not be started (${code}) ${asked}` };
  }
  if (result.status !== 0) return { silent: `npm ended with ${result.signal ?? `exit ${result.status}`} ${asked}` };
  const out = String(result.stdout ?? '').trim();
  return out === '' ? { silent: `npm printed nothing ${asked}` } : out;
}

/** The absolute path of an executable on PATH, or null. Windows decides by PATHEXT. */
function locate(name: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string | null {
  const path = envValue(env, 'PATH') ?? '';
  const exts = platform === 'win32'
    ? (envValue(env, 'PATHEXT') ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
    : [''];
  for (const dir of path.split(delimiter).filter(Boolean)) {
    for (const ext of exts) {
      const candidate = join(dir, `${name}${ext}`);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

/** One capability. Read-only, one request, and `skipped` is never inferred here. */
export async function probeCapability(client: ProbeClient, flag: FlagName, {
  env = process.env,
  platform = process.platform,
  fluent = checkFluent,
}: Partial<{ env: NodeJS.ProcessEnv; platform: NodeJS.Platform; fluent: typeof checkFluent }> = {}): Promise<CapabilityProbe> {
  const row = CAPABILITY_TABLE[flag];
  if (!row) return { flag, status: 'error', detail: `no probe defined for ${flag}` };

  if (row.local === 'fluent') {
    const found = fluent();
    if (found.notKnown) return { flag, status: 'not known', detail: found.notKnown };
    return found.installed
      ? { flag, status: 'ok', detail: '@servicenow/sdk found' }
      : { flag, status: 'not installed', detail: `@servicenow/sdk not found — ${npmSpelling(platform)} i -g @servicenow/sdk` };
  }

  try {
    const result = await client.queryRecords({
      table: row.table as string,
      ...(row.query ? { query: row.query } : {}),
      fields: 'sys_id',
      limit: 1,
    });
    if (row.needsRows && result.records.length === 0) {
      return { flag, status: row.emptyStatus ?? 'error', detail: row.emptyDetail ?? 'no rows' };
    }
    return { flag, status: 'ok', detail: `${row.table} readable` };
  } catch (err) {
    const mapped = fromClientError(err, env);
    return { flag, status: mapped.status,
      detail: mapped.hint ?? mapped.detail ?? mapped.code ?? 'the request failed' };
  }
}

export interface ProbeAll {
  auth: AuthProbe;
  capabilities: CapabilityProbe[];
  /** ARC-09-C297 — see `LastProbe`. */
  release?: string | null;
}

/**
 * Auth first; capabilities only if it passed.
 *
 * A capability probe against an instance that just refused the login tells you nothing you did not
 * already know and spends five more requests finding it out — on the same account, moments after
 * a failed authentication.
 */
export async function probeAll(client: ProbeClient, {
  username,
  authMethod = 'basic',
  tokenProbe,
  env = process.env,
  fluent = checkFluent,
  now = () => new Date(),
}: Partial<{
  username: string;
  authMethod: 'basic' | 'oauth_ropc';
  tokenProbe: () => Promise<TokenResult>;
  env: NodeJS.ProcessEnv;
  fluent: typeof checkFluent;
  now: () => Date;
}> = {}): Promise<ProbeAll & { at: string }> {
  const auth = await probeAuth(client, {
    ...(username ? { username } : {}), authMethod, ...(tokenProbe ? { tokenProbe } : {}), env,
  });
  if (auth.status !== 'ok') {
    return {
      at: now().toISOString(),
      auth,
      capabilities: FLAG_NAMES.map((flag) => ({
        flag, status: 'skipped' as ProbeStatus, detail: `auth ${auth.status} — not attempted`,
      })),
    };
  }
  // The release is read beside the capabilities, so it adds a request and no time of its own (ARC-09-C297).
  const [release, ...capabilities] = await Promise.all([
    readRelease(client),
    ...FLAG_NAMES.map((flag) => probeCapability(client, flag, { env, fluent })),
  ]);
  return { at: now().toISOString(), auth, capabilities, release };
}

/**
 * The store shape.
 *
 * STATUSES ONLY, and the build that the instance runs. No username, no role list, no hint text — the store is read by the banner, the
 * doctor and `/snowarch status`, and a probe record that carried an account name would put it in
 * every one of them.
 */
export function toLastProbe(result: ProbeAll & { at: string }): LastProbe {
  const status = (flag: FlagName): ProbeStatus =>
    result.capabilities.find((c) => c.flag === flag)?.status ?? 'skipped';
  return {
    at: result.at,
    auth: result.auth.status,
    write: status('WRITE_ENABLED'),
    scripting: status('SCRIPTING_ENABLED'),
    cmdb: status('CMDB_WRITE_ENABLED'),
    atf: status('ATF_ENABLED'),
    nowAssist: status('NOW_ASSIST_ENABLED'),
    fluent: status('FLUENT_ENABLED'),
    ...(result.release === undefined ? {} : { release: result.release }),
  };
}

/** A client error, mapped to a probe status — the client's own code, never re-derived. */
function fromClientError(err: unknown, env: NodeJS.ProcessEnv): AuthProbe {
  const e = err as { code?: string; details?: { status?: number }; cause?: unknown };
  const httpStatus = e?.details?.status;
  if (e?.code === 'AUTHENTICATION_FAILED' || httpStatus === 401) {
    return { status: 'auth failed', code: 'AUTHENTICATION_FAILED', ...(httpStatus ? { httpStatus } : {}) };
  }
  if (e?.code === 'INSUFFICIENT_PRIVILEGES' || httpStatus === 403) {
    return {
      status: 'role missing',
      code: 'INSUFFICIENT_PRIVILEGES',
      ...(httpStatus ? { httpStatus } : {}),
      hint: ROLE_MISSING_HINT,
    };
  }
  if (httpStatus !== undefined) {
    return { status: 'error', ...(e.code ? { code: e.code } : {}), httpStatus,
      detail: `the instance answered ${httpStatus}${httpStatus < 300 ? ' without data' : ''}` };
  }
  return unreachable(err, env);
}

/** A network failure: S02's classification, not a second opinion. */
function unreachable(err: unknown, env: NodeJS.ProcessEnv): AuthProbe {
  const diagnosis = classifyNetworkError(err, env);
  // ARC-09-C322 — the remedy of `NETWORK_ERROR` says that the message carries the cause, and the client's message does: so that is what is handed on.
  const { code, message } = (err ?? {}) as { code?: string; message?: string };
  return { status: 'unreachable', code: diagnosis.code, detail: code === 'NETWORK_ERROR' && message ? message : diagnosis.remedy };
}
