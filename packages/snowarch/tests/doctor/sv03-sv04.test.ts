// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, chmodSync, readFileSync, symlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { runServerDoctor } from '../../src/doctor/index.js';
import { ALL_CHECKS } from '../../src/doctor/checks.js';
import { stubProbesFor } from '../../src/doctor/types.js';
import { instanceManager } from '../../src/servicenow/instances.js';
import { makeProbes, describeProbes, statusOf } from '../../src/doctor/probes-binding.js';
import { logger } from '../../src/utils/logging.js';
import { checkFluent, npmRoot, ROPC_ERROR_TABLE } from '../../src/servicenow/probes.js';
import { FLAG_NAMES } from '../../src/utils/permissions.js';
import { remedyFor } from '../../src/errors/codes.js';
import { trackTempDir } from '../helpers/server-child.js';
import { npmThat } from '../helpers/made-up-npm.js';

/**
 * ARC-08-S04 — SV-03's new branches and SV-04's probe binding, in process.
 *
 * `tests/doctor/doctor.test.ts` drives the CLI because half of what IT asserts is process
 * behaviour. These cases assert the RULES, so they call the runner directly: a flag matrix
 * expressed as sixteen child processes is sixteen chances for a fixture to be the thing under
 * test. Nothing here reaches a network or spawns `npm`; every seam is injected.
 */
const FIXTURE_USER = 'fixture.user';
const FIXTURE_PASS = 'Fixture-Secret-1';

let home: string;

const entry = (over: Record<string, unknown> = {}) => ({
  url: 'https://dev12345.service-now.com',
  environment: 'pdi',
  auth: { method: 'basic', username: FIXTURE_USER, password: FIXTURE_PASS },
  preset: 'pdi-developer',
  toolPackage: 'full',
  maxRecords: 100,
  prodWriteAck: false,
  ...over,
});

const allFlags = (value: string) => Object.fromEntries(FLAG_NAMES.map((f) => [f, value]));

function writeStore(instances: Record<string, unknown>): string {
  const dir = join(home, '.local');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const p = join(dir, 'instances.json');
  writeFileSync(p, `${JSON.stringify({ version: 1,
    defaultInstance: Object.keys(instances)[0], instances }, null, 2)}\n`, { mode: 0o600 });
  chmodSync(p, 0o600);
  return p;
}

/**
 * The runner, with the environment pointed at the fixture and no SDK spawn.
 *
 * `SNOW_STORE` is set EXPLICITLY rather than relying on the project-path rule, and the
 * `SERVICENOW_*` variables are removed: `tests/setup.ts` sets `SERVICENOW_INSTANCE_URL` for every
 * suite, which makes the manager build an environment instance called `default` — and a case about
 * a store entry that silently asserted an env instance would pass for the wrong reason. It did:
 * three of these read `ok` from a fixture nobody was looking at.
 */
const runDoctor = async (opts: Parameters<typeof runServerDoctor>[0] = {}) => {
  const saved = { ...process.env };
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.APPDATA = home;
  process.env.CLAUDE_PROJECT_DIR = home;
  process.env.SNOW_STORE = join(home, '.local', 'instances.json');
  for (const k of ['SERVICENOW_INSTANCE_URL', 'SERVICENOW_BASIC_USERNAME',
    'SERVICENOW_BASIC_PASSWORD', 'SERVICENOW_OAUTH_USERNAME', 'SERVICENOW_OAUTH_PASSWORD',
    'SNOW_ENV_FILE']) delete process.env[k];
  try {
    return await runServerDoctor({ noNetwork: true, cwd: home,
      fluent: () => ({ installed: false }), ...opts });
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
};

/**
 * ONE check, against the fixture — not the whole runner.
 *
 * SV-05 and SV-06 spawn a real server, which costs ten seconds a run; a flag-matrix case that
 * paid for that twice hit the suite timeout, and it was paying for a handshake nobody was
 * asserting. The rules under test are SV-03's, so SV-03 is what runs.
 */
const runCheck = async (id: string, opts: { ctx?: object; env?: Record<string, string>; fluent?: () => { installed: boolean; where?: string; version?: string } } = {}) => {
  const saved = { ...process.env };
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.APPDATA = home;
  process.env.CLAUDE_PROJECT_DIR = home;
  process.env.SNOW_STORE = join(home, '.local', 'instances.json');
  for (const k of ['SERVICENOW_INSTANCE_URL', 'SERVICENOW_BASIC_USERNAME',
    'SERVICENOW_BASIC_PASSWORD', 'SERVICENOW_OAUTH_USERNAME', 'SERVICENOW_OAUTH_PASSWORD',
    'SNOW_ENV_FILE']) delete process.env[k];
  Object.assign(process.env, opts.env);
  try {
    instanceManager.reload();
    return await ALL_CHECKS.find((c) => c.id === id)!.run({
      noNetwork: true, cwd: home,
      // ARC-07-C38 — the ctx carries the shell now, and these helpers PIN it: what they assert is
      // the check's verdict, not its spelling, so a bare process read would make a verdict case
      // quietly platform-dependent. `tests/doctor/win32-remedies.test.ts` is where the spelling is
      // driven, and it pins the other direction.
      platform: 'linux' as NodeJS.Platform, env: {},
      probes: stubProbesFor({ platform: 'linux', env: {} }),
      fluent: opts.fluent ?? (() => ({ installed: false })),
      ...opts.ctx,
    });
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
};

beforeEach(() => { home = trackTempDir(mkdtempSync(join(tmpdir(), 'snowarch-sv-'))); });
afterEach(() => { rmSync(home, { recursive: true, force: true }); });

describe('SV-02 — a store that does not load says what to do for its own case (ARC-09-C316)', () => {
  const doctorAgain = /run \S*snowarch(?:\.cmd)? doctor again/;
  const sv02 = async (write: (path: string) => void) => {
    write(writeStore({ pdi: entry() }));
    // On Windows the mode that Node reports is made up (0666), and a check that is told `linux` stops at it: there the real platform is asked, with
    // permissions that are in order.
    const result = await runCheck('SV-02', process.platform === 'win32'
      ? { ctx: { platform: 'win32', acl: { platform: 'win32', read: () => ({ ok: true, exposure: { who: [], read: false } }) } } } : {});
    expect(result.status).toBe('fail');
    expect(result.remedy).not.toContain('correct the store file');
    return result;
  };

  it('one that a newer release wrote: upgrade', async () => {
    const { detail, remedy } = await sv02((p) => writeFileSync(p, JSON.stringify({ version: 99, instances: {} }), { mode: 0o600 }));
    expect(detail).toContain('STORE_SCHEMA_NEWER');
    expect(remedy).toMatch(/^run \S*snowarch(?:\.cmd)? upgrade, then run/);
    expect(remedy).toMatch(doctorAgain);
  });

  it('one that is not JSON: a backup, if there is one', async () => {
    const { detail, remedy } = await sv02((p) => writeFileSync(p, '{ "version": 1, ', { mode: 0o600 }));
    expect(detail).toContain('STORE_UNREADABLE');
    expect(remedy).toContain('store backups lists a backup');
    expect(remedy).toMatch(doctorAgain);
    expect(remedy, 'the words of the installer').not.toContain('mode live');
  });

  it.skipIf(process.platform === 'win32')('a link to a drive that is not connected: connect it, and never an empty store', async () => {
    const { remedy } = await sv02((p) => { rmSync(p); symlinkSync(join(home, 'not-connected', 'instances.json'), p); });
    expect(remedy).toContain('connect the drive or repair the link');
    expect(remedy).toMatch(doctorAgain);
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('one that this account may not read: access, named as a path the reader can paste', async () => {
    const { remedy } = await sv02((p) => chmodSync(p, 0o000));
    expect(remedy).toContain(`chmod 600 ${join('.local', 'instances.json')} (from the checkout)`);
    expect(remedy).toMatch(doctorAgain);
  });
});

describe('SV-03 — the flag matrix', () => {
  // AC 4, first half.
  it('names the flags that are not stated, and marks itself fixable', async () => {
    const stated = FLAG_NAMES.slice(0, 4);
    const absent = FLAG_NAMES.slice(4);
    expect(absent.length).toBe(2);          // the precondition this case is about
    // `custom`, deliberately: with a named preset the loader ALSO reports PRESET_FLAGS_MISMATCH,
    // and this case is about a flag nobody stated rather than one that disagrees with a preset.
    writeStore({ pdi: entry({ preset: 'custom',
      flags: Object.fromEntries(stated.map((f) => [f, 'false'])) }) });

    const sv03 = await runCheck('SV-03');
    expect(sv03.status).toBe('warn');
    expect(sv03.detail).toContain('FLAGS_INCOMPLETE');
    for (const flag of absent) expect(sv03.detail).toContain(flag);
    expect(sv03.fixable).toBe(true);
    expect(sv03.data?.fix).toMatchObject({ kind: 'flags-incomplete', label: 'pdi' });
  });

  // AC 4, second half.
  it('warns about a dependent flag with write off, and never offers to fix it', async () => {
    const scripting = FLAG_NAMES.find((f) => f.startsWith('SCRIPTING'))!;
    const write = FLAG_NAMES.find((f) => f.startsWith('WRITE'))!;
    writeStore({ pdi: entry({ preset: 'custom',
      flags: { ...allFlags('false'), [scripting]: 'true' } }) });

    const sv03 = await runCheck('SV-03');
    expect(sv03.status).toBe('warn');
    expect(sv03.detail).toContain('FLAG_DEPENDENCY_VIOLATION');
    expect(sv03.detail).toContain(scripting);
    expect(sv03.detail).toContain(write);
    expect(sv03.remedy).toMatch(/^set every flag explicitly: \S*snowarch instance set-preset <label> <preset>$/);
    // Which of the two the user meant is not in the file, so this is never repaired.
    expect(sv03.data?.fixes ?? []).not.toContainEqual(
      expect.objectContaining({ kind: 'flag-dependency' }));
  });

  it('ARC-09-C381 — ATF and NOW_ASSIST with write off are no contradiction: the server starts what they start', async () => {
    const on = FLAG_NAMES.filter((f) => /^(ATF|NOW_ASSIST)/.test(f));
    expect(on).toHaveLength(2);
    writeStore({ pdi: entry({ preset: 'custom', flags: { ...allFlags('false'), ...Object.fromEntries(on.map((f) => [f, 'true'])) } }) });
    const sv03 = await runCheck('SV-03');
    expect(sv03.detail).not.toContain('FLAG_DEPENDENCY_VIOLATION');
    expect(sv03.status).toBe('ok');
  });

  // AC 4, third part.
  it('fails a production entry whose write preset was never acknowledged, with the label', async () => {
    writeStore({ prod: entry({ environment: 'prod', preset: 'full',
      flags: allFlags('true'), prodWriteAck: false }) });
    const sv03 = await runCheck('SV-03');
    expect(sv03.status).toBe('fail');
    expect(sv03.remedy).toContain('--ack-prod');
    expect(sv03.remedy).toContain('prod');
  });

  // AC 5.
  it('ARC-09-C376 — an instance from variables that did not load: the reason, and the variable to correct', async () => {
    writeStore({});
    for (const [more, word] of [[{ SN_INSTANCE_ACME_URL: 'http://acme.service-now.com' }, 'is not https'],
      [{ SN_INSTANCE_ACME_URL: 'https://acme.service-now.com', SN_INSTANCE_ACME_ENVIRONMENT: 'production', WRITE_ENABLED: 'true' }, 'SN_INSTANCE_ACME_PROD_WRITE_ACK=true']] as const) {
      const r = await runCheck('SV-03', { env: more });
      expect(r.status).toBe('fail');
      expect(r.detail).toContain(word);
      expect(r.remedy).toContain('correct the variable');
      expect(`${r.detail} ${r.remedy}`).not.toMatch(/instance list|set-preset/);
    }
  });

  it('warns when the SDK is not resolvable and the entry says it is used', async () => {
    const fluent = FLAG_NAMES.find((f) => f.startsWith('FLUENT'))!;
    const write = FLAG_NAMES.find((f) => f.startsWith('WRITE'))!;
    writeStore({ pdi: entry({ preset: 'custom',
      flags: { ...allFlags('false'), [write]: 'true', [fluent]: 'true' } }) });

    const missing = await runCheck('SV-03', { fluent: () => ({ installed: false }) });
    expect(missing.status).toBe('warn');
    expect(missing.detail).toContain('FLUENT_NOT_INSTALLED');
    // ARC-09-C311: this looks in the checkout and at what is installed for the user. A build takes the project's own SDK first, so the line says that too.
    expect(missing.detail).toContain('the ServiceNow SDK is not installed for your user; a project that has its own can still be built');
    expect(remedyFor('FLUENT_NOT_INSTALLED')?.command).toContain('@servicenow/sdk');
    // The remedy is the one of this warning: rewriting the flags, all of which are stated, would leave it.
    expect(missing.remedy).toBe('install it for your user: npm i -g @servicenow/sdk');

    // B08-03: AC 5's second clause is "with the SDK present it is ok and prints its VERSION", and
    // the check printed only the location until the acceptance pass. Both now — the version is what
    // a support conversation asks for, the location answers which of two installs is in use.
    const present = await runCheck('SV-03', {
      fluent: () => ({ installed: true, where: join(home, 'sdk'), version: '9.9.9' }),
    });
    expect(present.detail).toContain('SDK present');
    expect(present.detail).toMatch(/9\.9\.9/);
    expect(present.status).toBe('ok');

    // A version the probe could not read is not a failure: the SDK is still installed, and a doctor
    // that crashed on a malformed dependency would be worse than one that says less.
    const noVersion = await runCheck('SV-03', {
      fluent: () => ({ installed: true, where: join(home, 'sdk') }),
    });
    expect(noVersion.status).toBe('ok');
    expect(noVersion.detail).toContain('SDK present');
    expect(noVersion.detail).not.toMatch(/9\.9\.9/);
    expect(present.detail).not.toContain('FLUENT_NOT_INSTALLED');
  });

  it('ARC-09-C330 — an npm that does not answer in time: it is not known, and not "not installed"', async () => {
    const write = FLAG_NAMES.find((f) => f.startsWith('WRITE'))!;
    const fluent = FLAG_NAMES.find((f) => f.startsWith('FLUENT'))!;
    writeStore({ pdi: entry({ preset: 'custom', flags: { ...allFlags('false'), [write]: 'true', [fluent]: 'true' } }) });
    const env = { PATH: npmThat('sleeps', join(home, 'slow')), PATHEXT: '.CMD' };
    const sv03 = await runCheck('SV-03', {
      fluent: () => checkFluent({ from: pathToFileURL(join(home, 'consumer.js')).href, runNpm: () => npmRoot(300, { env }) }),
    });
    expect(sv03.detail).toContain('FLUENT_NOT_INSTALLED — FLUENT_ENABLED is on; npm did not say within 0.3 seconds where its global programs are, '
      + 'so it is not known whether the ServiceNow SDK is installed. Run the doctor once more');
    expect(sv03.detail).not.toContain('is not installed for your user');
    expect(sv03.status).toBe('warn');
    expect(sv03.remedy).toMatch(/^run \S*snowarch doctor once more$/);
  });

  it('two warnings of two kinds have both remedies', async () => {
    const write = FLAG_NAMES.find((f) => f.startsWith('WRITE'))!;
    const fluent = FLAG_NAMES.find((f) => f.startsWith('FLUENT'))!;
    writeStore({ pdi: entry({ preset: 'custom', flags: { [write]: 'true', [fluent]: 'true' } }) });
    const both = (await runCheck('SV-03')).remedy;
    expect(both).toContain('set every flag explicitly');
    expect(both).toContain('npm i -g @servicenow/sdk');
  });

  it('does not ask about the SDK when the entry does not use it', async () => {
    let asked = 0;
    writeStore({ pdi: entry({ preset: 'custom', flags: allFlags('false') }) });
    await runCheck('SV-03', { fluent: () => { asked += 1; return { installed: false }; } });
    expect(asked).toBe(0);
  });
});

describe('SV-04 — the probe binding', () => {
  const probeResult = (over: Record<string, unknown> = {}) => ({
    at: '2026-09-10T00:00:00.000Z',
    auth: { status: 'ok' as const },
    capabilities: FLAG_NAMES.map((flag) => ({ flag, status: 'ok' as const, detail: 'ok' })),
    ...over,
  });

  it('renders one line of statuses and nothing else', () => {
    const line = describeProbes(probeResult() as never);
    expect(line.startsWith('auth ok')).toBe(true);
    expect(line).toContain('write ok');
    expect(line).not.toContain('_ENABLED');
    expect(line).not.toContain(FIXTURE_USER);
  });

  it('is a fail on a refused login and a warn on one that could not be attempted', () => {
    expect(statusOf(probeResult({ auth: { status: 'auth failed' } }) as never)).toBe('fail');
    expect(statusOf(probeResult({ auth: { status: 'unreachable' } }) as never)).toBe('warn');
    expect(statusOf(probeResult() as never)).toBe('ok');
  });

  // AC 6.
  it('forwards a ROPC code so the remedy is the registry\'s, and carries no second one', async () => {
    const row = ROPC_ERROR_TABLE.find((r) => r.code === 'OAUTH_ROPC_DISABLED')!;
    const probes = makeProbes({
      readEntry: () => entry({ auth: { method: 'oauth_ropc', username: FIXTURE_USER,
        password: FIXTURE_PASS, clientId: 'id', clientSecret: 'secret' } }) as never,
      makeClient: () => ({}) as never,
      probe: (async () => probeResult({
        auth: { status: row.status, code: row.code, hint: row.hint },
        capabilities: FLAG_NAMES.map((flag) => ({ flag, status: 'skipped', detail: 'auth failed' })),
      })) as never,
    });
    const r = await probes.runAll('pdi');
    expect(r.code).toBe('OAUTH_ROPC_DISABLED');
    expect(r.remedy).toBeUndefined();
    expect(remedyFor('OAUTH_ROPC_DISABLED')?.remedy).toBeTruthy();
    expect(r.detail).not.toContain(FIXTURE_PASS);
  });

  /*
   * ARC-07-C44 — the owner's 2.0.7 upgrade run printed seven `[INFO] Querying ServiceNow table: …`
   * lines into their terminal during `doctor`, and again during B08 verify. The probe drives the
   * ordinary query path, whose logger sits at INFO by default; the doctor's output is the report.
   *
   * The assertion runs the REAL binding with a probe that logs the way the real query path does, so
   * it fails if the binding stops pinning the level — and it checks the level is RESTORED, because a
   * pin that leaks would silence the server for the rest of the process.
   */
  it('runs the probe quiet, and gives the level back afterwards', async () => {
    const lines: string[] = [];
    const real = console.error;
    console.error = (...a: unknown[]) => { lines.push(a.join(' ')); };
    try {
      const probes = makeProbes({
        readEntry: () => entry({ auth: { method: 'basic', username: FIXTURE_USER,
          password: FIXTURE_PASS } }) as never,
        makeClient: () => ({}) as never,
        probe: (async () => {
          logger.info('Querying ServiceNow table: sys_user');
          logger.warn('Request failed, retrying in 1ms (attempt 1/1)');
          return probeResult();
        }) as never,
      });
      const r = await probes.runAll('pdi');
      expect(r.status).toBe('ok');
      expect(lines).toEqual([]);
      // Restored: the same call outside the probe still logs.
      logger.info('Querying ServiceNow table: after');
      expect(lines.some((l) => l.includes('after'))).toBe(true);
    } finally {
      console.error = real;
    }
  });

  it('says there is nothing to probe when the store has no such entry', async () => {
    const probes = makeProbes({ readEntry: () => undefined });
    const r = await probes.runAll('missing');
    expect(r.status).toBe('skip');
    expect(r.detail).toContain('nothing to probe');
  });

  // AC 8, without a network: the doctor reads the store and never writes it.
  it('leaves the store byte-identical after a probe run', async () => {
    const path = writeStore({ pdi: entry({ preset: 'custom', flags: allFlags('false') }) });
    const before = createHash('sha256').update(readFileSync(path)).digest('hex');
    const probes = makeProbes({
      readEntry: () => entry({ flags: allFlags('false') }) as never,
      makeClient: () => ({}) as never,
      probe: (async () => probeResult()) as never,
    });
    const r = await probes.runAll('pdi');
    expect(r.status).toBe('ok');
    expect(createHash('sha256').update(readFileSync(path)).digest('hex')).toBe(before);
  });
});

describe('the report ARC-07-S09 reads', () => {
  // The four fields `--resume` branches on, with the username masked at the source.
  it('lists each instance with a masked username', async () => {
    writeStore({ pdi: entry({ preset: 'custom', flags: allFlags('false'),
      auth: { method: 'basic', username: 'someone@corp.example.com', password: FIXTURE_PASS } }) });
    const report = await runDoctor();
    expect(report.instances).toHaveLength(1);
    const [first] = report.instances;
    expect(first).toMatchObject({ label: 'pdi', environment: 'pdi', preset: 'custom' });
    expect(first?.username).toBe('s***@corp.example.com');
    expect(JSON.stringify(report)).not.toContain(FIXTURE_PASS);
  });

  // ARC-09-C309: the entry the server is on is marked, so that the engine's Mode line names it and not the first of the list. `report-instances.test.ts` holds
  // `doctorInstances()`; this holds that the report carries it, through the real run.
  it('marks the instance the server started on as active, and only that one, when the default is not the first', async () => {
    const p = writeStore({ alpha: entry({ preset: 'custom', flags: allFlags('false') }), beta: entry({ preset: 'custom', flags: allFlags('false') }) });
    writeFileSync(p, `${JSON.stringify({ ...JSON.parse(readFileSync(p, 'utf8')), defaultInstance: 'beta' }, null, 2)}\n`, { mode: 0o600 });
    const report = await runDoctor();
    expect(report.instances.map((i) => [i.label, i.active])).toEqual([['alpha', false], ['beta', true]]);
  });
});
