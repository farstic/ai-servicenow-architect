// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C323 — a place that cannot be looked at is not a place with nothing at it.
 *
 * THE DEFECT. The store is looked for in two places, the checkout's and the global one, and the first that is there is taken. "There" was
 * `existsSync`, which answers no for two different things: nothing is at the path, and the system would not say (a link that points nowhere, a
 * folder this account may not search). So a checkout whose own store could not be reached took the GLOBAL store, without a word: the session
 * loaded another instance than the one the checkout was set up for. And with no global store, `instance list` and `instance test` said that
 * there was no instance, about a store that was there. ARC-09-C307 gave the writers the right question; this gives it to the lookup, so that
 * everybody who asks for "the store" gets the same answer.
 *
 * What is held here, through the lookup and never through an injected path:
 *   - the CHECKOUT'S place, when it cannot be reached, is chosen and refused by the loader (STORE_UNREADABLE and the second line of
 *     ARC-09-C316); the global store never steps in for it;
 *   - the GLOBAL place, when it cannot be reached and the checkout has no store, is not chosen, as before: on such a machine `instance add`
 *     goes on making the checkout's store. The note says `cannot be read (EACCES)` where it said `missing`.
 *
 * Windows: the two links are made as junctions, which need no privilege, so those cases run there as well; a folder without search permission
 * cannot be made with a mode there, nor under root anywhere, and is skipped with the reason in its name.
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { EXIT_FAILED, EXIT_OK, EXIT_USAGE, runAdd, runList, runSetDefault, runTest, type AddIo, type ManageDeps } from '../../src/cli/instance.js';
import { runStoreMigrate, type StoreIo } from '../../src/cli/store-command.js';
import { cliSpelling } from '../../src/cli/tty.js';
import { ALL_CHECKS } from '../../src/doctor/checks.js';
import { stubProbesFor, type CheckContext } from '../../src/doctor/types.js';
import { instanceManager } from '../../src/servicenow/instances.js';
import type { AclTools } from '../../src/store/acl.js';
import { globalStorePath, loadStore, maskPath, projectStorePath, resolveStorePath } from '../../src/store/index.js';
import * as paths from '../../src/store/paths.js';
import { storeCandidates, unconfiguredRefusal } from '../../src/tools/status.js';
import { IS_ROOT, IS_WINDOWS, STORED_PASSWORD, validStore } from '../helpers/broken-stores.js';
import { fakeRest } from '../helpers/fake-rest.js';
import { refusalWords, type Nothing } from '../helpers/refusal-words.js';
import { scriptedTty } from '../helpers/scripted-tty.js';
import { removeTempDir, trackTempDir } from '../helpers/server-child.js';

const CLI = cliSpelling();
const KEYS = ['HOME', 'USERPROFILE', 'APPDATA', 'XDG_CONFIG_HOME', 'CLAUDE_PROJECT_DIR', 'SNOW_STORE', 'SERVICENOW_INSTANCE_URL'] as const;

/** `standsAt`, taken from the module as a whole, so that a build without it fails on the question and not on the import. */
type Standing = { state: 'there' } | { state: 'missing' } | { state: 'unreachable'; errno: string };
const standsAt = (path: string): Standing => (paths as unknown as { standsAt: (p: string) => Standing }).standsAt(path);

let saved: Record<string, string | undefined>;
let base: string;
let checkout: string;
let undo: Array<() => void>;

beforeEach(() => {
  saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
  base = trackTempDir(mkdtempSync(join(tmpdir(), 'snowarch-place-')));
  checkout = join(base, 'checkout');
  const home = join(base, 'home');
  mkdirSync(checkout, { recursive: true });
  mkdirSync(home, { recursive: true });
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.APPDATA = join(home, 'AppData', 'Roaming');
  process.env.CLAUDE_PROJECT_DIR = checkout;
  undo = [];
});

afterEach(() => {
  for (const f of undo) f();                                   // a folder without search permission cannot be removed as it is
  for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  instanceManager.reload();
  removeTempDir(base);
});

/** A store that loads, with one saved instance of this name. */
function write(path: string, label: string): void {
  const v = validStore() as { instances: Record<string, unknown> };
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, `${JSON.stringify({ ...v, defaultInstance: label, instances: { [label]: v.instances.keep } }, null, 2)}\n`, { mode: 0o600 });
}

interface Stop {
  name: string;
  errno: string;
  /** Can this host make it? */
  can: boolean;
  make: (place: string) => void;
  /** The command the second line names, for a place in the checkout; null when the class is not about permissions. */
  chmod: string | null;
}

/** The three ways a place cannot be looked at. The third is the folder's own link: a `.local` that was put on a volume that is not mounted. */
const STOPS: readonly Stop[] = [
  { name: 'a link that points nowhere', errno: 'ENOENT', can: true, chmod: null,
    make: (place) => {
      mkdirSync(dirname(place), { recursive: true, mode: 0o700 });
      symlinkSync(join(base, 'gone', 'instances.json'), place, 'junction');
    } },
  { name: 'a folder that is a link to nowhere', errno: 'ENOENT', can: true, chmod: null,
    make: (place) => {
      mkdirSync(dirname(dirname(place)), { recursive: true, mode: 0o700 });
      symlinkSync(join(base, 'not-mounted'), dirname(place), 'junction');
    } },
  { name: 'a folder without search permission', errno: 'EACCES', can: !IS_WINDOWS && !IS_ROOT, chmod: 'from the checkout run chmod 700 .local',
    make: (place) => {
      write(place, 'behind');
      chmodSync(dirname(place), 0o000);
      undo.push(() => chmodSync(dirname(place), 0o700));
    } },
];
const title = (s: Stop): string => `${s.name}${s.can ? '' : ' (skipped: this host cannot make one)'}`;

// ── the one question ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe('ARC-09-C323 — what stands at a path: there, missing, or a place that cannot be looked at', () => {
  it('there: a file, a link to a file, and a folder where a file should be', () => {
    const file = join(base, 'a.json');
    writeFileSync(file, '{}');
    expect(standsAt(file)).toEqual({ state: 'there' });
    expect(standsAt(checkout)).toEqual({ state: 'there' });
    symlinkSync(checkout, join(base, 'link'), 'junction');
    expect(standsAt(join(base, 'link'))).toEqual({ state: 'there' });
  });

  it('missing: nothing at the path, in a folder that is there and in one that is not', () => {
    expect(standsAt(join(checkout, 'instances.json'))).toEqual({ state: 'missing' });
    expect(standsAt(join(checkout, 'no', 'such', 'instances.json'))).toEqual({ state: 'missing' });
  });

  for (const s of STOPS) {
    it.skipIf(!s.can)(`unreachable, with the system's code: ${title(s)}`, () => {
      s.make(projectStorePath());
      expect(standsAt(projectStorePath())).toEqual({ state: 'unreachable', errno: s.errno });
    });
  }

  it.skipIf(IS_WINDOWS)('unreachable: a path that runs through a file (skipped on Windows: the system says ENOENT for it there)', () => {
    writeFileSync(join(base, 'file'), 'x');
    expect(standsAt(join(base, 'file', 'instances.json'))).toEqual({ state: 'unreachable', errno: 'ENOTDIR' });
  });
});

// ── the lookup ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe('ARC-09-C323 — the place lookup never takes the global store for a checkout whose own cannot be reached', () => {
  for (const s of STOPS) {
    it.skipIf(!s.can)(`the checkout's place, a global store present: the checkout's is chosen — ${title(s)}`, () => {
      write(globalStorePath(), 'elsewhere');
      s.make(projectStorePath());
      const r = resolveStorePath();
      expect(r).toMatchObject({ source: 'project', path: projectStorePath() });
      expect(r.candidates).toEqual([
        { path: projectStorePath(), exists: false, unreachable: s.errno },
        { path: globalStorePath(), exists: true },
      ]);
    });

    it.skipIf(!s.can)(`the checkout's place, no global store: chosen as well, so the loader says why — ${title(s)}`, () => {
      s.make(projectStorePath());
      expect(resolveStorePath()).toMatchObject({ source: 'project', path: projectStorePath() });
    });

    it.skipIf(!s.can)(`the global place, no store in the checkout: not chosen, and its candidate says it cannot be read — ${title(s)}`, () => {
      s.make(globalStorePath());
      expect(resolveStorePath()).toEqual({ source: 'none', path: null, candidates: [
        { path: projectStorePath(), exists: false },
        { path: globalStorePath(), exists: false, unreachable: s.errno },
      ] });
    });

    it.skipIf(!s.can)(`the global place, a store in the checkout: the checkout's store — ${title(s)}`, () => {
      write(projectStorePath(), 'here');
      s.make(globalStorePath());
      expect(resolveStorePath()).toMatchObject({ source: 'project', path: projectStorePath() });
    });
  }

  it('the two places when neither is stopped are chosen as they always were', () => {
    expect(resolveStorePath()).toMatchObject({ source: 'none', path: null });
    write(globalStorePath(), 'elsewhere');
    expect(resolveStorePath()).toMatchObject({ source: 'global', path: globalStorePath() });
    write(projectStorePath(), 'here');
    expect(resolveStorePath()).toMatchObject({ source: 'project', path: projectStorePath() });
  });
});

// ── what each command says ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const terminal = (): AddIo & { written: () => string; asked: () => string[] } => {
  const tty = scriptedTty([]);
  return { ask: tty.ask, write: (t: string) => { tty.write(t); }, secret: async () => ['pw', 'new', '4417'].join('-'),
    written: () => tty.written, asked: () => tty.prompts };
};

const quietAcl: AclTools = {
  platform: process.platform, userSid: () => 'S-1-5-21-1-2-3-1001', read: () => ({ ok: true, exposure: { who: [], read: false } }),
  lock: () => ({ ok: true }), ensurePrivate: () => ({ state: 'private' }),
};
/** No `storePath`: the command asks the lookup, which is what is under test. */
const deps = (): ManageDeps => ({ env: {}, acl: quietAcl, now: () => '2026-12-24T18:00:00.000Z' }) as ManageDeps;

/** Line 1 is the loader's, line 2 is the class's (ARC-09-C316), and neither names the store that was not asked for. */
function expectRefusal(out: string, s: Stop, place: string, nothing: Nothing, chmod: string | null = s.chmod): void {
  const shown = maskPath(place);
  const w = refusalWords(CLI, shown, chmod ?? 'no chmod for this class');
  const lines = out.split('\n');
  const at = lines.indexOf(`STORE_UNREADABLE — ${shown} cannot be read (${s.errno})`);
  expect(at, `line 1 is not in: ${out}`).toBeGreaterThanOrEqual(0);
  expect(lines[at + 1]).toBe(chmod === null ? w.linkToNowhere(nothing) : w.cannotRead(nothing));
  expect(out).not.toContain('elsewhere');
  expect(out).not.toContain(STORED_PASSWORD);
  expect(out).not.toContain(base);
}

const check = (id: string) => ALL_CHECKS.find((c) => c.id === id)!;
const ctx = (): CheckContext => ({
  noNetwork: true, cwd: checkout, platform: process.platform, env: {}, probes: stubProbesFor({ platform: process.platform, env: {} }),
  fluent: () => ({ installed: false }), acl: quietAcl,
}) as CheckContext;

for (const s of STOPS) {
  describe.skipIf(!s.can)(`ARC-09-C323 — the checkout's store cannot be reached and a global store stands: ${title(s)}`, () => {
    let globalWas: string;
    beforeEach(() => {
      write(globalStorePath(), 'elsewhere');
      globalWas = readFileSync(globalStorePath(), 'utf8');
      s.make(projectStorePath());
    });

    it('the loader: STORE_UNREADABLE with the system\'s code, never "not found"', () => {
      expect(loadStore(projectStorePath())).toEqual({ error: { code: 'STORE_UNREADABLE',
        message: `${maskPath(projectStorePath())} cannot be read (${s.errno})`, reason: 'cannot-read', errno: s.errno } });
    });

    it('the server\'s start: no instance is loaded, the error names this checkout\'s store, and the other instance is not there', () => {
      const r = instanceManager.reload();
      expect(r.source).toBe('project');
      expect(r.loaded).toEqual([]);
      expect(r.configErrors.map((e) => e.code)).toEqual(['STORE_UNREADABLE']);
      expect(r.configErrors[0]!.message).toBe(`${maskPath(projectStorePath())} cannot be read (${s.errno})`);
      expect(instanceManager.listNames()).not.toContain('elsewhere');
    });

    it('a session: every other tool refuses with this error, never with "no instance is configured", and says where the way out is told', () => {
      expect(unconfiguredRefusal(instanceManager.reload())).toEqual({ code: 'STORE_UNREADABLE',
        message: `${maskPath(projectStorePath())} cannot be read (${s.errno}) — run ${CLI} instance list in a terminal: it says what to do. When that is repaired, call snow_core_capabilities_read.` });
    });

    it('instance list', () => {
      const t = terminal();
      expect(runList({}, t, deps())).toBe(EXIT_USAGE);
      expectRefusal(t.written(), s, projectStorePath(), 'Nothing listed');
    });

    it('instance test', async () => {
      const t = terminal();
      expect(await runTest({ label: 'elsewhere' }, t, deps())).toBe(EXIT_USAGE);
      expectRefusal(t.written(), s, projectStorePath(), 'Nothing changed');
    });

    it('instance set-default: refused, and the global store is not written', async () => {
      const t = terminal();
      expect(await runSetDefault({ label: 'elsewhere' }, t, deps())).toBe(EXIT_USAGE);
      expectRefusal(t.written(), s, projectStorePath(), 'Nothing saved');
      expect(readFileSync(globalStorePath(), 'utf8')).toBe(globalWas);
    });

    it('instance add: refused before anything is asked, and the global store is not written', async () => {
      const t = terminal();
      const r = await runAdd({ label: 'pdi', url: 'https://dev12345.service-now.com', environment: 'pdi', auth: 'basic', username: 'svc.snowarch',
        preset: 'pdi-developer', yes: true }, t, deps());
      expect(r).toMatchObject({ saved: false, exitCode: EXIT_FAILED });
      expect(t.asked()).toEqual([]);
      expectRefusal(t.written(), s, projectStorePath(), 'Nothing saved');
      expect(readFileSync(globalStorePath(), 'utf8')).toBe(globalWas);
    });

    it('store migrate: refused, and the global store is not the one it speaks of', async () => {
      const errs: string[] = [];
      const io: StoreIo = { write: () => {}, error: (t) => { errs.push(t); }, ask: async () => '' };
      expect(await runStoreMigrate(['--yes'], io)).toBe(EXIT_FAILED);
      expectRefusal(errs.join(''), s, projectStorePath(), 'Nothing changed');
    });

    it('the status tool: the checkout\'s place says it cannot be read, and the global one that it is there', () => {
      expect(storeCandidates()).toEqual([
        { source: 'env', path: null, exists: false },
        { source: 'project', path: maskPath(projectStorePath()), exists: false, unreachable: s.errno },
        { source: 'global', path: maskPath(globalStorePath()), exists: true },
      ]);
    });

    it('the doctor: SV-02 fails and names the checkout\'s store, SV-09 has nothing to say of its own', async () => {
      instanceManager.reload();
      const store = await check('SV-02').run(ctx());
      expect(store.status).toBe('fail');
      expect(store.detail).toContain(`source project, ${maskPath(projectStorePath())}`);
      expect(store.detail).toContain(`STORE_UNREADABLE: ${maskPath(projectStorePath())} cannot be read (${s.errno})`);
      expect(store.detail).not.toContain(maskPath(globalStorePath()));
      expect(await check('SV-09').run(ctx())).toMatchObject({ status: 'skip', detail: 'the store is not readable — see SV-02' });
    });
  });

  describe.skipIf(!s.can)(`ARC-09-C323 — the global place cannot be reached and the checkout has no store: ${title(s)}`, () => {
    beforeEach(() => { s.make(globalStorePath()); });

    it('the server\'s start: no store, and the note says of each place what it is', () => {
      const r = instanceManager.reload();
      expect(r).toMatchObject({ source: 'none', path: null, loaded: [], configErrors: [] });
      expect(r.notes).toEqual([
        `store: none (${maskPath(projectStorePath())} missing; ${maskPath(globalStorePath())} cannot be read (${s.errno}))`]);
    });

    it('instance list: no instance, exit 0, as on any checkout without a store', () => {
      const t = terminal();
      expect(runList({}, t, deps())).toBe(EXIT_OK);
      expect(t.written()).not.toContain('STORE_');
    });

    it('instance test: the label is not there, as on any checkout without a store', async () => {
      const t = terminal();
      expect(await runTest({ label: 'pdi' }, t, deps())).toBe(EXIT_USAGE);
      expect(t.written()).not.toContain('STORE_');
    });

    it('instance list --global names that place, which was asked for: refused, with the words for its class', () => {
      const t = terminal();
      expect(runList({ global: true }, t, deps())).toBe(EXIT_USAGE);
      expectRefusal(t.written(), s, globalStorePath(), 'Nothing listed', s.chmod === null ? null : 'run chmod 700 ~/.config/snowarch');
    });

    it('instance add goes on making the checkout\'s store', async () => {
      const t = terminal();
      const makeClient = () => fakeRest({
        sys_user: { status: 200 }, sys_user_has_role: { status: 200, records: [{ 'role.name': 'admin' }] }, sys_update_set: { status: 200 },
        sys_script_include: { status: 200 }, cmdb_ci: { status: 200 }, sys_atf_test: { status: 200 },
        sys_properties: { status: 200, records: [{ sys_id: 'x' }] },
      });
      const r = await runAdd({ label: 'pdi', url: 'https://dev12345.service-now.com', environment: 'pdi', auth: 'basic', username: 'svc.snowarch',
        preset: 'pdi-developer', yes: true }, t,
      { ...deps(), makeClient: makeClient as unknown as ManageDeps['makeClient'], reachability: async () => ({ ok: true as const, status: 200, latencyMs: 1 }) } as ManageDeps);
      expect(r, t.written()).toMatchObject({ saved: true, exitCode: EXIT_OK });
      expect(existsSync(projectStorePath())).toBe(true);
      expect(loadStore(projectStorePath())).toMatchObject({ store: { defaultInstance: 'pdi' } });
    });

    it('the status tool: the global place says it cannot be read', () => {
      expect(storeCandidates()).toEqual([
        { source: 'env', path: null, exists: false },
        { source: 'project', path: maskPath(projectStorePath()), exists: false },
        { source: 'global', path: maskPath(globalStorePath()), exists: false, unreachable: s.errno },
      ]);
    });

    it('the doctor: no store found, as before', async () => {
      instanceManager.reload();
      expect(await check('SV-02').run(ctx())).toMatchObject({ status: 'warn', detail: 'no store found — the server starts unconfigured' });
      expect(await check('SV-09').run(ctx())).toMatchObject({ status: 'skip', detail: 'no store to check' });
    });
  });
}

describe('ARC-09-C323 — SNOW_STORE names a place, and nothing steps in for it', () => {
  for (const s of STOPS) {
    it.skipIf(!s.can)(`a place that cannot be reached: chosen, refused, and the other two are still named by the status tool — ${title(s)}`, () => {
      write(projectStorePath(), 'here');
      write(globalStorePath(), 'elsewhere');
      const named = join(base, 'named', 'store', 'instances.json');
      s.make(named);
      process.env.SNOW_STORE = named;
      const r = instanceManager.reload();
      expect(r).toMatchObject({ source: 'env', loaded: [] });
      expect(r.configErrors.map((e) => e.code)).toEqual(['STORE_UNREADABLE']);
      expect(storeCandidates()).toEqual([
        { source: 'env', path: maskPath(named), exists: false, unreachable: s.errno },
        { source: 'project', path: maskPath(projectStorePath()), exists: true },
        { source: 'global', path: maskPath(globalStorePath()), exists: true },
      ]);
    });
  }
});
