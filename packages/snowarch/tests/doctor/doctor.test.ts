// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import {
  chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHECK_IDS } from '../../src/doctor/types.js';
import { pollutingAncestors } from '../../src/doctor/checks.js';
import { cliSpelling } from '../../src/cli/tty.js';
import { trackTempDir } from '../helpers/server-child.js';
import { licensedEnv } from '../../../../tools/snowarch/tests/helpers/licence-hook/index.mjs';

/**
 * ARC-07-C31 slice 3 — DERIVED, and named for the package that prints it.
 *
 * These assertions are in the SERVER's own suite, against sentences slice 3 made derive, and this is
 * the THIRD test tree — the one my sweep of `tests/` and `tools/snowarch/tests/` did not look at, and
 * the one C35's audit did not either. Seventeen POSIX literals here were green on a mac and red on
 * every Windows cell.
 */
const SERVER_CLI = cliSpelling();

/**
 * The doctor as a user runs it: the built CLI, in a child process, against a fixture store.
 *
 * Driven through `dist/cli/index.js` rather than by calling `runServerDoctor` in-process,
 * because half of what these criteria assert is the *process* behaviour — exit codes, what
 * lands on stdout when `--json` is passed, and SV-05/SV-06 spawning a real server. An
 * in-process test would assert the report object and none of that.
 */
const run = promisify(execFile);
const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = resolve(HERE, '../../dist/cli/index.js');
const isWindows = process.platform === 'win32';

const FIXTURE_USER = 'fixture.user';
const FIXTURE_PASS = 'Fixture-Secret-1';

let home: string;

const instance = (over: Record<string, unknown> = {}) => ({
  url: 'https://dev12345.service-now.com',
  environment: 'pdi',
  auth: { method: 'basic', username: FIXTURE_USER, password: FIXTURE_PASS },
  preset: 'pdi-developer',
  toolPackage: 'full',
  maxRecords: 100,
  prodWriteAck: false,
  ...over,
});

function writeStore(instances: Record<string, unknown> = { pdi: instance() }, mode = 0o600): string {
  const dir = join(home, '.local');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const p = join(dir, 'instances.json');
  writeFileSync(p, JSON.stringify({
    version: 1, defaultInstance: Object.keys(instances)[0], instances,
  }, null, 2), { mode });
  chmodSync(p, mode);
  return p;
}

interface DoctorRun { code: number; stdout: string; stderr: string }

async function doctorAt(
  cli: string,
  args: string[] = ['--no-network'],
  extraEnv: Record<string, string> = {},
): Promise<DoctorRun> {
  const base = { ...process.env, HOME: home, APPDATA: home, CLAUDE_PROJECT_DIR: home,
    SNOW_LOG_LEVEL: 'error', ...extraEnv } as Record<string, string>;
  for (const k of ['SNOW_STORE', 'SERVICENOW_INSTANCE_URL', 'SERVICENOW_BASIC_USERNAME',
    'SERVICENOW_BASIC_PASSWORD', 'SNOW_ENV_FILE']) delete base[k];
  // ARC-11-C6: the doctor's server checks spawn the server with this environment, and the server refuses every
  // tool without a licence it trusts: the test-only hook, and a licence at CLAUDE_PROJECT_DIR.
  const env = licensedEnv(base);
  try {
    const { stdout, stderr } = await run(process.execPath, [cli, 'doctor', ...args],
      { encoding: 'utf8', env, timeout: 90_000, maxBuffer: 10 * 1024 * 1024 });
    return { code: 0, stdout, stderr };
  } catch (e) {
    const err = e as { code?: number; stdout?: string; stderr?: string };
    return { code: err.code ?? -1, stdout: err.stdout ?? '', stderr: err.stderr ?? '' };
  }
}

const doctor = (args?: string[], extraEnv?: Record<string, string>): Promise<DoctorRun> =>
  doctorAt(CLI, args, extraEnv);

const parse = (r: DoctorRun) => JSON.parse(r.stdout) as {
  mode: string;
  checks: Array<{ id: string; status: string; detail: string; remedy?: string }>;
  summary: { ok: number; warn: number; fail: number; skip: number };
  instances: Array<{ label: string; preset: string; environment: string }>;
};
const check = (r: DoctorRun, id: string) => parse(r).checks.find((c) => c.id === id)!;

beforeEach(() => { home = trackTempDir(mkdtempSync(join(tmpdir(), 'snowarch-doctor-'))); });
afterEach(() => { rmSync(home, { recursive: true, force: true }); });

describe('criterion 1 - a valid store', () => {
  it('reports every check id, SV-04 skipped, no failures, and the store preset', async () => {
    writeStore();
    const r = await doctor(['--no-network', '--json']);
    const report = parse(r);

    expect(report.checks.map((c) => c.id)).toEqual([...CHECK_IDS]);
    expect(check(r, 'SV-04').status).toBe('skip');
    expect(check(r, 'SV-04').detail).toContain('--no-network');
    expect(report.summary.fail).toBe(0);
    expect(report.instances[0]!.preset).toBe('pdi-developer');
    expect(report.mode).toBe('configured');
    expect(r.code).toBe(0);
  }, 120_000);

  it('SV-05 compares against the contract and SV-06 against the store', async () => {
    writeStore();
    const r = await doctor(['--no-network', '--json']);
    expect(check(r, 'SV-05').status).toBe('ok');
    expect(check(r, 'SV-05').detail).toMatch(/\d+ tools advertised, matching the contract/);
    expect(check(r, 'SV-06').status).toBe('ok');
    expect(check(r, 'SV-06').detail).toContain('pdi-developer');
  }, 120_000);

  it('the human rendering carries a summary line and the remedies', async () => {
    writeStore();
    const r = await doctor(['--no-network']);
    expect(r.stdout).toMatch(/^SV-00 ok/m);
    expect(r.stdout).toMatch(/SERVER DOCTOR: \d+ ok, \d+ warn, \d+ fail, \d+ skip \(mode: configured\)/);
  }, 120_000);
});

describe('SV-09 — the store schema (ARC-09-S06)', () => {
  it('a current store is ok, and says which version that is', async () => {
    writeStore();
    const r = await doctor(['--no-network', '--json']);
    expect(check(r, 'SV-09').status).toBe('ok');
    expect(check(r, 'SV-09').detail).toMatch(/store schema v\d+ \(current\)/);
  }, 120_000);

  it('a store from the PAST fails with the migrate command, and is NOT auto-fixable', async () => {
    const p = writeStore();
    const raw = JSON.parse(readFileSync(p, 'utf8')) as { version: number };
    writeFileSync(p, JSON.stringify({ ...raw, version: 0 }, null, 2), { mode: 0o600 });

    const r = await doctor(['--no-network', '--json']);
    const sv09 = check(r, 'SV-09') as { status: string; detail: string; command?: string;
      fixable?: boolean };
    expect(sv09.status).toBe('fail');
    expect(sv09.detail).toMatch(/store schema v0 < server v\d+/);
    // The command is what `--fix` reports under REFUSED, and `fixable: false` is what keeps the
    // whitelist away from the credential file. Both, because either alone would let the other move.
    expect(sv09.command).toBe(`${SERVER_CLI} store migrate`);
    expect(sv09.fixable).toBe(false);
  }, 120_000);

  it('a store from the FUTURE fails pointing at upgrade, not migrate', async () => {
    const p = writeStore();
    const raw = JSON.parse(readFileSync(p, 'utf8')) as { version: number };
    writeFileSync(p, JSON.stringify({ ...raw, version: raw.version + 3 }, null, 2), { mode: 0o600 });

    const r = await doctor(['--no-network', '--json']);
    const sv09 = check(r, 'SV-09') as { status: string; detail: string; command?: string };
    expect(sv09.status).toBe('fail');
    expect(sv09.detail).toMatch(/> server v\d+/);
    expect(sv09.command).toBe(`${SERVER_CLI} upgrade`);
  }, 120_000);

  it('no store means nothing to check — a skip, not a failure', async () => {
    const r = await doctor(['--no-network', '--json']);
    expect(check(r, 'SV-09').status).toBe('skip');
  }, 120_000);
});

/**
 * ARC-08-C14 — the one state SV-02 was never asserted in: healthy.
 *
 * The suite pinned SV-02 as `warn` (no store) and `fail` (0644), and nothing pinned it as **ok**. A
 * healthy 0600 store is written fifteen times in this file and the doctor runs over it, so there is
 * incidental exercise — but `summary.fail === 0` is equally true of a check that quietly became
 * `warn` or `skip`, so the state the check EXISTS FOR was the one state a regression could reach
 * without turning anything red.
 *
 * Found from the other side: the architect's own rc-checks harness had been red since rc.2 because a
 * dangling symlink made the doctor crash before it ever reached SV-02 — and the harness reported
 * something else entirely rather than "the doctor never got there". Same defect, two instruments.
 *
 * The fixture here was already the real schema (version 1, an `instances` map, an `auth` object),
 * which is what the harness's was not — so this pins behaviour rather than repairing a fixture.
 */
describe('ARC-08-C14 - a healthy store is asserted, not assumed', () => {
  it.skipIf(isWindows)('SV-02 is exactly ok on a healthy 0600 store', async () => {
    writeStore();
    const r = await doctor(['--no-network', '--json']);

    // EXACTLY 'ok'. Not `not.toBe('fail')`: warn and skip are both "not fail", and both are what a
    // silently-unreached check looks like.
    expect(check(r, 'SV-02').status).toBe('ok');
    expect(check(r, 'SV-02').detail).not.toContain(FIXTURE_PASS);
  }, 120_000);

  it.skipIf(!isWindows)('on Windows a healthy store is exactly ok, from its permissions read for real', async () => {
    // ARC-09-C272 — this was "not a failure, and the ACL note": Windows has no POSIX mode to read, so SV-02 skipped the question and
    // reported the note, which is how a password file every account could read was a healthy store. It reads the DACL now (icacls, on this
    // runner) and a store in the temp folder of the account — the account, SYSTEM and Administrators — is exactly ok, like the POSIX one.
    writeStore();
    const r = await doctor(['--no-network', '--json']);
    expect(check(r, 'SV-02').status).toBe('ok');
    expect(check(r, 'SV-02').detail).toContain('readable only by you');
    expect(check(r, 'SV-02').detail).not.toContain(FIXTURE_PASS);
  }, 120_000);

  it('SV-02 is present in the report in every store state', async () => {
    // The assertion the harness lacked. "The doctor never got there" used to be indistinguishable
    // from "the check passed", because an absent check reads as an absent failure. Each state below
    // is one the suite already exercises; what is new is that the check must be THERE in all of
    // them, named, before anything is said about its status.
    const seen: Array<[string, string]> = [];

    const noStore = await doctor(['--no-network', '--json']);
    expect(check(noStore, 'SV-02')).toBeDefined();
    seen.push(['no store', check(noStore, 'SV-02').status]);

    writeStore();
    const healthy = await doctor(['--no-network', '--json']);
    expect(check(healthy, 'SV-02')).toBeDefined();
    seen.push(['healthy 0600', check(healthy, 'SV-02').status]);

    writeStore({ pdi: instance() }, 0o644);
    const loose = await doctor(['--no-network', '--json']);
    expect(check(loose, 'SV-02')).toBeDefined();
    seen.push(['0644', check(loose, 'SV-02').status]);

    // Both directions: three states, three reports, and SV-02 named in each — so a doctor that
    // stopped emitting it fails here by name rather than by a count that stayed green.
    expect(seen.map(([state]) => state)).toEqual(['no store', 'healthy 0600', '0644']);
    expect(seen.every(([, status]) => typeof status === 'string' && status.length > 0)).toBe(true);
  }, 180_000);
});

describe('criterion 2 - no store at all', () => {
  it('unconfigured mode, SV-02 warn with the setup remedy, SV-05 five tools, exit 0', async () => {
    const r = await doctor(['--no-network', '--json']);
    const report = parse(r);

    expect(report.mode).toBe('unconfigured');
    expect(check(r, 'SV-02').status).toBe('warn');
    expect(check(r, 'SV-02').remedy).toBe('/snowarch setup-instance');
    // Five, not 397: unconfigured mode advertises the core tools deliberately, and comparing
    // against the full contract there would report a 392-name difference for correct behaviour.
    expect(check(r, 'SV-05').status).toBe('ok');
    expect(check(r, 'SV-05').detail).toContain('5 core tools');
    expect(check(r, 'SV-06').status).toBe('skip');
    expect(r.code).toBe(0);
  }, 120_000);
});

describe('criterion 3 - a world-readable store', () => {
  it.skipIf(isWindows)('SV-02 fails with a chmod remedy and the process exits 1', async () => {
    // POSIX only. On Windows the check reads the file's ACL instead of a mode (ARC-09-C272), and the case below says what it reports.
    writeStore({ pdi: instance() }, 0o644);
    const r = await doctor(['--no-network', '--json']);

    expect(check(r, 'SV-02').status).toBe('fail');
    expect(check(r, 'SV-02').detail).toContain('0644');
    // The whole line, as a shell runs it in the folder: `chmod 600 <checkout>/…` matched the beginning too, and no shell can run that.
    expect(check(r, 'SV-02').remedy).toBe('chmod 600 .local/instances.json');
    // And the path in the remedy is masked, not absolute: this line gets pasted into tickets.
    expect(check(r, 'SV-02').remedy).not.toContain(home);
    expect(r.code).toBe(1);
  }, 120_000);

  it.skipIf(!isWindows)('on Windows SV-02 reads the ACL, not a mode, and says who can read the store', async () => {
    // The mode passed to writeStore means nothing on Windows. Before ARC-09-C272 the check skipped with an "ACL-inherited" note; it now judges the
    // file, and the answer depends on the folder the machine put the store in, so either verdict is allowed: what is not allowed is a mode, the old
    // note, or a skip.
    writeStore({ pdi: instance() }, 0o644);
    const r = await doctor(['--no-network', '--json']);
    const sv = check(r, 'SV-02');
    expect(sv.status).not.toBe('skip');
    expect(sv.detail).toMatch(/readable only by you|can read it|could not read the permissions/);
    expect(sv.detail).not.toContain('ACL-inherited');
    expect(sv.detail).not.toContain('0644');
  }, 120_000);
});

describe('criterion 4 - a prod instance without acknowledgement', () => {
  it('SV-03 fails naming --ack-prod, and the process exits 1', async () => {
    writeStore({ prod: instance({ environment: 'prod', preset: 'full', prodWriteAck: false }) });
    const r = await doctor(['--no-network', '--json']);

    expect(check(r, 'SV-03').status).toBe('fail');
    expect(check(r, 'SV-03').remedy).toContain('--ack-prod');
    expect(check(r, 'SV-03').remedy).toContain('prod');
    expect(r.code).toBe(1);
  }, 120_000);

  it('and with prodWriteAck true the same store passes', async () => {
    // The control. Without it, the case above would pass against a check that failed every
    // prod instance regardless of acknowledgement.
    writeStore({ prod: instance({ environment: 'prod', preset: 'full', prodWriteAck: true }) });
    const r = await doctor(['--no-network', '--json']);
    expect(check(r, 'SV-03').status).not.toBe('fail');
  }, 120_000);
});

describe('criterion 5 - the contract and the build disagree', () => {
  it('removing one tool from contract.json makes SV-05 fail, naming it', async () => {
    // A COPY of dist/, and one that lives INSIDE the package.
    //
    // Two things were learned getting here. The first version edited `dist/contract.json` in
    // place and restored it in a `finally`, which worked — for this test. It also made
    // `tests/contract.test.ts` fail intermittently in full-suite runs: vitest runs files in
    // parallel workers, so that suite read the contract mid-edit and saw 396 tools. Two red
    // tests in one run out of six, in a file this story never touched. A test that mutates a
    // shared build artefact cannot be isolated by cleaning up afterwards; the window is the
    // problem, not the residue.
    //
    // The second: the copy cannot live in a temp directory. Node resolves `commander` and the
    // MCP SDK by walking UP from the module, so a `dist/` outside the package fails with
    // ERR_MODULE_NOT_FOUND before the doctor runs at all.
    const distCopy = resolve(HERE, '../../.tmp-doctor-dist');
    rmSync(distCopy, { recursive: true, force: true });
    cpSync(resolve(HERE, '../../dist'), distCopy, { recursive: true });

    try {
      const contractPath = join(distCopy, 'contract.json');
      const contract = JSON.parse(readFileSync(contractPath, 'utf8')) as { tools: Array<{ name: string }> };
      const removed = contract.tools[10]!.name;
      contract.tools = contract.tools.filter((t) => t.name !== removed);
      writeFileSync(contractPath, JSON.stringify(contract, null, 2));

      writeStore();
      const r = await doctorAt(join(distCopy, 'cli', 'index.js'), ['--no-network', '--json']);

      expect(check(r, 'SV-05').status).toBe('fail');
      // The NAME, not a count: "1 tool differs" tells nobody which build is stale.
      expect(check(r, 'SV-05').detail).toContain(removed);
      expect(check(r, 'SV-05').detail).toContain('advertised but not in the contract');
      expect(r.code).toBe(1);
    } finally {
      rmSync(distCopy, { recursive: true, force: true });
    }
  }, 180_000);

  it('the real contract is untouched - the same check passes against dist/', async () => {
    // The control, and the proof that the copy above isolated anything.
    writeStore();
    expect(check(await doctor(['--no-network', '--json']), 'SV-05').status).toBe('ok');
  }, 120_000);
});

describe('criterion 6 - no credential in the JSON output', () => {
  it('neither the fixture password nor the clear username appears', async () => {
    writeStore();
    const r = await doctor(['--no-network', '--json']);

    expect(r.stdout).not.toContain(FIXTURE_PASS);
    expect(r.stdout).not.toContain(FIXTURE_USER);
    expect(r.stdout).not.toMatch(/Basic\s+[A-Za-z0-9+/=]{8,}/);
    // Not vacuous: the report must actually describe the instance.
    expect(parse(r).instances[0]!.label).toBe('pdi');
    expect(r.stdout.length).toBeGreaterThan(500);
  }, 120_000);

  it('and no absolute path from the fixture HOME leaks either', async () => {
    writeStore();
    const r = await doctor(['--no-network', '--json']);
    expect(r.stdout).not.toContain(home);
  }, 120_000);
});

describe('SV-07 and SV-08', () => {
  // ── ARC-08 (Sitting A) — the home directory is not an ancestor project ──────────────────────
  //
  // Measured on Claude Code 2.1.258, on the sitting checkout (home redacted):
  //
  //   Loading skills from: managed=…, user=~/.claude/skills, project=[<checkout>/.claude/skills]
  //
  // `project=[…]` names only the checkout. SV-08 counted the USER scope as an ancestor project and
  // told the owner to move his checkout out from under his own home — a remedy nobody can follow.
  // NOT named `home`: the file-level fixture is called that, and a local `const home` SHADOWS it —
  // so `afterEach` removed the outer directory and left these behind. That is exactly how the first
  // version of these two tests leaked into TMPDIR. The `finally` is what removes them.
  it('SV-08 does not report the home directory, even when ~/.claude/skills exists', () => {
    const fakeHome = trackTempDir(mkdtempSync(join(tmpdir(), 'sv08-home-')));
    try {
      mkdirSync(join(fakeHome, '.claude', 'skills'), { recursive: true });   // the user scope
      const checkout = join(fakeHome, 'work', 'checkout');
      mkdirSync(join(checkout, '.claude', 'skills'), { recursive: true });

      // The check filters the checkout's own directory (it is expected); the finding is what is ABOVE it.
      const above = pollutingAncestors(checkout, fakeHome).filter((p) => p !== checkout);
      expect(above).toEqual([]);
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });

  it('ARC-09-C397 — SV-08 knows the home on Windows when the folder was typed in another case', () => {
    const fakeHome = trackTempDir(mkdtempSync(join(tmpdir(), 'sv08-home-')));
    try {
      mkdirSync(join(fakeHome, '.claude', 'skills'), { recursive: true });
      const checkout = join(fakeHome, 'checkout');
      expect(pollutingAncestors(checkout, fakeHome.toUpperCase(), 'win32')).toEqual([]);
      expect(pollutingAncestors(checkout, fakeHome.toUpperCase(), 'linux'), 'two folders elsewhere').toContain(fakeHome);
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });

  it('SV-08 still reports a REAL ancestor project between the checkout and the home', () => {
    // Both directions: the case S-13 actually measured must keep warning, and must name the
    // ancestor it found — otherwise the exclusion above has silenced the check instead of correcting it.
    const fakeHome = trackTempDir(mkdtempSync(join(tmpdir(), 'sv08-home-')));
    try {
      mkdirSync(join(fakeHome, '.claude', 'skills'), { recursive: true });
      const ancestor = join(fakeHome, 'projects');
      mkdirSync(join(ancestor, '.claude', 'skills'), { recursive: true });
      const checkout = join(ancestor, 'checkout');
      mkdirSync(join(checkout, '.claude', 'skills'), { recursive: true });

      const above = pollutingAncestors(checkout, fakeHome).filter((p) => p !== checkout);
      expect(above).toContain(ancestor);
      expect(above).not.toContain(fakeHome);
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });

  it('SV-07 warns when the audit trail is switched off', async () => {
    writeStore();
    const r = await doctor(['--no-network', '--json'], { SNOW_AUDIT_FILE: 'off' });
    expect(check(r, 'SV-07').status).toBe('warn');
    expect(check(r, 'SV-07').detail).toContain('§2.1');
  }, 120_000);

  it('SV-08 is a warning, never a failure, and names the remedy', async () => {
    // The checkout still works with ancestor skill directories — the roster is just larger than
    // this repository defines. A failure here would block a working installation.
    writeStore();
    const r = await doctor(['--no-network', '--json']);
    const sv08 = check(r, 'SV-08');
    expect(['ok', 'warn']).toContain(sv08.status);
    if (sv08.status === 'warn') expect(sv08.remedy).toContain('/skills');
  }, 120_000);
});

describe('the criterion-5 copy leaves no residue', () => {
  it('.tmp-doctor-dist is gone, and the working tree is clean', () => {
    // ARC-04-S13 commits `dist/`, so a stray copy beside it would show up in `git status` and
    // in any size or file-count check over the package. The `finally` removes it; this asserts
    // that it did, because "cleaned up in a finally" is a claim, not a guarantee — a killed run
    // skips it, which is why the path is also gitignored.
    expect(existsSync(resolve(HERE, '../../.tmp-doctor-dist'))).toBe(false);

    // The git half is a bonus, and it does not get to fail this test on its own. `git status`
    // throws while another process holds `.git/index.lock` — a concurrent `git add` in the same
    // checkout is enough — and a test that shells out to git can then go red for a reason that
    // has nothing to do with its subject. The filesystem check above is the actual claim.
    let status: string;
    try {
      status = execFileSync('git', ['status', '--porcelain', '--', resolve(HERE, '../..')],
        { encoding: 'utf8', cwd: resolve(HERE, '../../../..'), stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      return;
    }
    expect(status.split('\n').filter((l) => l.includes('.tmp-doctor-dist'))).toEqual([]);
  });
});

describe('no module derives a path from a file URL pathname', () => {
  it('nothing uses `new URL(import.meta.url).pathname`', () => {
    // A cross-platform guard for a Windows-only defect. `distDir()` used that form, so on every
    // Windows cell the pathname was `/C:/…` — a leading slash before the drive letter, which is
    // not a filesystem path. `dist/contract.json` was never found: SV-05 skipped and SV-01
    // failed, and the doctor reported a broken installation on a perfectly good one. It passed
    // on macOS and Linux, which is exactly why the guard scans the source instead of relying on
    // the platform that has the bug being in the matrix.
    const src = resolve(HERE, '../../src');
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
      .flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name))
        : (e.name.endsWith('.ts') ? [join(dir, e.name)] : [])));

    const offenders = walk(src)
      .filter((f) => /new URL\([^)]*import\.meta\.url[^)]*\)\s*\.pathname/.test(readFileSync(f, 'utf8')))
      .map((f) => f.slice(src.length + 1).split(sep).join('/'));

    expect(offenders, 'use fileURLToPath(import.meta.url) instead').toEqual([]);
  });
});

describe('criterion 7 - importable through the exports map', () => {
  it('the doctor module resolves as @farstic/snowarch/doctor', async () => {
    const pkg = JSON.parse(readFileSync(resolve(HERE, '../../package.json'), 'utf8')) as {
      exports: Record<string, string>;
    };
    expect(pkg.exports['./doctor']).toBe('./dist/doctor/index.js');

    // And the target really exports what ARC-08 imports — a map entry pointing at a module
    // without `runServerDoctor` would satisfy the assertion above and fail at the hand-off.
    const mod = await import(resolve(HERE, '../../dist/doctor/index.js')) as Record<string, unknown>;
    expect(typeof mod.runServerDoctor).toBe('function');
    expect(typeof mod.exitCodeFor).toBe('function');
    expect(typeof mod.formatReport).toBe('function');
    expect(mod.CHECK_IDS).toEqual([...CHECK_IDS]);
  });
});
