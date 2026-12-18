// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C316 — EVERY REFUSAL OF A STORE SAYS WHAT TO DO FOR THAT CLASS, IN EVERY COMMAND.
 *
 * ARC-09-C307 made the commands that write a store refuse one that is there and does not load. Its second line told the two kinds of
 * unreadable file the same thing ("restore a backup") and the schema errors nothing. Here each command is held to the words for its class
 * (`helpers/refusal-words.ts`, written out, the architect's of 2026-12-19), through the families that speak:
 *
 *   `instance add` and `import --from-legacy`    exit 1, "Nothing saved" / "Nothing imported"     (the C307 route)
 *   `list`, `test`, `set-credentials`, `set-preset`, `set-flags`, `set-default`, `remove`    exit 2, which has never changed
 *   `store migrate`, with `--yes` and `--dry-run`    exit 1; its first lines are its own, and an unreadable file now goes through the loader's error
 *
 * Every run is also held to what a refusal has always promised: the file is byte-identical, at the same mode, in a folder that holds nothing
 * new, and nothing it held is in what was said. The installer's family (B06) is held to the same in `tools/snowarch/tests/b06-unreadable-store.test.mjs`.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXIT_FAILED, EXIT_USAGE, runAdd, runList, runRemove, runSetCredentials, runSetDefault, runSetFlags, runSetPreset, runTest,
  type AddIo, type ManageDeps, type ManageOptions,
} from '../../src/cli/instance.js';
import { runImport } from '../../src/cli/import-legacy.js';
import { runStoreMigrate, type StoreIo } from '../../src/cli/store-command.js';
import { cliSpelling } from '../../src/cli/tty.js';
import { loadStore, maskPath } from '../../src/store/index.js';
import type { AclTools } from '../../src/store/acl.js';
import { scriptedTty } from '../helpers/scripted-tty.js';
import { removeTempDir, trackTempDir } from '../helpers/server-child.js';
import { PLANTS, SECRET_LIKE, STORED_PASSWORD, canPlant, look, plant, release, type Plant } from '../helpers/broken-stores.js';
import { refusalWords, type Nothing } from '../helpers/refusal-words.js';

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = resolve(here, '../fixtures/legacy-instances.json');
const CLI = cliSpelling();
/** Where a person is told to run the chmod for the store of this suite: CLAUDE_PROJECT_DIR is the checkout, the store is `.local/instances.json` in it. */
const CHMOD = 'from the checkout run chmod 600 .local/instances.json';
const URL_PDI = 'https://dev12345.service-now.com';
const rx = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const REAL = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, CLAUDE_PROJECT_DIR: process.env.CLAUDE_PROJECT_DIR, SNOW_STORE: process.env.SNOW_STORE };
let base: string;
let home: string;
let checkout: string;
let store: string;
let legacy: string;

beforeEach(() => {
  base = trackTempDir(mkdtempSync(join(tmpdir(), 'store-refusal-remedies-')));
  home = join(base, 'home');
  checkout = join(base, 'checkout');
  mkdirSync(join(home, '.config', 'servicenow-mcp'), { recursive: true });
  mkdirSync(join(checkout, '.local'), { recursive: true, mode: 0o700 });
  store = join(checkout, '.local', 'instances.json');
  legacy = join(home, '.config', 'servicenow-mcp', 'instances.json');
  copyFileSync(FIXTURE, legacy);
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.CLAUDE_PROJECT_DIR = checkout;
  delete process.env.SNOW_STORE;
});

afterEach(() => {
  release(store);
  for (const [key, value] of Object.entries(REAL)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  removeTempDir(base);
});

// ── the harness: a terminal that records, and lock tools that count ─────────────────────────────────────────────────────────────────────────
const io = (): AddIo & { written: () => string; asked: () => string[] } => {
  const tty = scriptedTty([]);
  return { ask: tty.ask, write: (text: string) => { tty.write(text); }, secret: async () => 'pw-never-asked-0001', written: () => tty.written, asked: () => tty.prompts };
};

/** Lock tools that record every call: a refused run must make none, on Windows as anywhere. */
const spyAcl = (platform: NodeJS.Platform) => {
  const calls: string[] = [];
  const acl: AclTools = {
    platform,
    userSid: () => { calls.push('sid'); return 'S-1-5-21-1-2-3-1001'; },
    read: (p) => { calls.push(`read ${p}`); return { ok: true, exposure: { who: [], read: false } }; },
    lock: (p, { dir }) => { calls.push(`lock ${dir ? 'dir' : 'file'} ${p}`); return { ok: true }; },
    ensurePrivate: (p, { dir }) => { calls.push(`ensure ${dir ? 'dir' : 'file'} ${p}`); return { state: 'private' }; },
  };
  return { calls, acl };
};

interface Ran { exit: number; out: string; aclCalls: string[] }

interface Family {
  name: string;
  /** The command's own word for "it did not do what it was for". */
  nothing: Nothing;
  /** What the command exits with when it refuses; it has not changed. */
  exit: number;
  /** Which planted stores this command refuses (`store migrate` reads the version and nothing else, so it goes on over a store of this build's own version). */
  refuses: (p: Plant) => boolean;
  /** The command's FIRST line over this plant, as a pattern: the loader's sentence, which is not changed (except where `store migrate` had no sentence for it). */
  line1: (p: Plant, shown: string) => string;
  run: (platform?: NodeJS.Platform) => Promise<Ran>;
}

/** The loader's first line, which `instance add`, the import and the manage commands all print as `<code> — <message>`. */
function loaderLine1(p: Plant, shown: string): string {
  switch (p.code) {
    case 'STORE_UNREADABLE': return `STORE_UNREADABLE — ${rx(shown)} ${p.reason === 'cannot-read' ? 'cannot be read \\(EACCES\\)' : 'is not valid JSON'}`;
    case 'STORE_SCHEMA_INVALID': return `STORE_SCHEMA_INVALID — ${rx(shown)}: .+`;
    case 'STORE_PERMISSIONS_TOO_OPEN': return `STORE_PERMISSIONS_TOO_OPEN — Refusing to load ${rx(shown)}: file mode 0644 is group/world-readable\\. Run(, from the checkout)?: chmod 600 .+`;
    case 'STORE_SCHEMA_NEWER': return `STORE_SCHEMA_NEWER — ${rx(shown)}: store schema 99 is newer than this server supports \\(1\\) — run ${rx(CLI)} upgrade, or restore a backup \\(${rx(CLI)} store backups\\)`;
    case 'STORE_SCHEMA_OUTDATED': return `STORE_SCHEMA_OUTDATED — ${rx(shown)}: store schema 0 is older than this server \\(1\\) — run ${rx(CLI)} store migrate`;
  }
}

const manageDeps = (platform?: NodeJS.Platform): { deps: ManageDeps; acl: ReturnType<typeof spyAcl> } => {
  const acl = spyAcl(platform ?? 'win32');
  return { acl, deps: { storePath: store, env: {}, acl: acl.acl, now: () => '2026-12-19T08:00:00.000Z', ...(platform ? { platform } : {}) } as ManageDeps };
};

const manage = (name: string, nothing: Nothing, fn: (o: ManageOptions, i: AddIo, d: ManageDeps) => number | Promise<number>, options: ManageOptions): Family => ({
  name, nothing, exit: EXIT_USAGE, refuses: () => true, line1: loaderLine1,
  run: async (platform) => {
    const t = io();
    const m = manageDeps(platform);
    const exit = await fn(options, t, m.deps);
    return { exit, out: t.written(), aclCalls: m.acl.calls };
  },
});

/** The store as `store migrate` meets it: it reads the version and nothing else, so it has first lines of its own. */
const migrateRefuses = (p: Plant): boolean => p.code === 'STORE_UNREADABLE' || p.code === 'STORE_SCHEMA_NEWER' || p.code === 'STORE_SCHEMA_OUTDATED';
const migrate = (argv: readonly string[]): Family => ({
  name: `store migrate ${argv.join(' ')}`, nothing: 'Nothing changed', exit: EXIT_FAILED, refuses: migrateRefuses,
  line1: (p, shown) => {
    switch (p.code) {
      // an unreadable file goes through the loader's error now (it printed the system's own sentence, with the absolute path)
      case 'STORE_UNREADABLE': return p.reason === 'cannot-read'
        ? `STORE_UNREADABLE — ${rx(shown)} cannot be read \\(EACCES\\)`
        : `STORE_UNREADABLE: ${rx(shown)} is not valid JSON — restore a backup \\(${rx(CLI)} store backups\\)`;
      case 'STORE_SCHEMA_NEWER': return `STORE_SCHEMA_NEWER: store schema 99 is newer than this server supports \\(1\\) — run ${rx(CLI)} upgrade, or restore a backup \\(${rx(CLI)} store backups\\)`;
      // version 0 is not a version a store can have: `store migrate` cannot migrate it, and its answer is INVALID, whatever the loader says
      case 'STORE_SCHEMA_OUTDATED': return `STORE_SCHEMA_INVALID: ${rx(shown)}: version must be a positive integer, not 0`;
      default: throw new Error(`store migrate does not refuse ${p.name}`);
    }
  },
  run: async (platform) => {
    const out: string[] = [];
    const errs: string[] = [];
    const sio = { write: (t: string) => { out.push(t); }, error: (t: string) => { errs.push(t); }, ask: async () => '', ...(platform ? { platform, env: {} } : {}) } as StoreIo;
    const exit = await runStoreMigrate(argv, sio);
    return { exit, out: errs.join('') + out.join(''), aclCalls: [] };
  },
});

const addOptions = { label: 'pdi', url: URL_PDI, environment: 'pdi', auth: 'basic' as const, username: 'svc.snowarch', preset: 'pdi-developer', yes: true };

const FAMILIES: Family[] = [
  { name: 'instance add', nothing: 'Nothing saved', exit: EXIT_FAILED, refuses: () => true, line1: loaderLine1,
    run: async (platform) => {
      const t = io();
      const m = manageDeps(platform);
      const r = await runAdd({ ...addOptions }, t, { ...m.deps, reachability: async () => { throw new Error('probed a refused store'); } } as ManageDeps);
      return { exit: r.exitCode, out: t.written(), aclCalls: m.acl.calls };
    } },
  { name: 'instance import --from-legacy', nothing: 'Nothing imported', exit: EXIT_FAILED, refuses: () => true, line1: loaderLine1,
    run: async (platform) => {
      const t = io();
      const m = manageDeps(platform);
      const r = await runImport({ path: legacy, yes: true }, t, { ...m.deps, home } as ManageDeps & { home: string });
      return { exit: r.exitCode, out: t.written(), aclCalls: m.acl.calls };
    } },
  manage('instance list', 'Nothing changed', runList, {}),
  manage('instance test', 'Nothing changed', runTest, { label: 'keep' }),
  manage('instance set-credentials', 'Nothing saved', runSetCredentials, { label: 'keep', username: 'new.user' }),
  manage('instance set-preset', 'Nothing saved', runSetPreset, { label: 'keep', preset: 'pdi-developer' }),
  manage('instance set-flags', 'Nothing saved', runSetFlags, { label: 'keep', pairs: ['WRITE=on'] }),
  manage('instance set-default', 'Nothing saved', runSetDefault, { label: 'keep' }),
  manage('instance remove', 'Nothing saved', runRemove, { label: 'keep', yes: true }),
  migrate(['--yes']),
  migrate(['--dry-run']),
];

/** What the second line is for this class on this platform: the architect's words, by name. */
function line2For(p: Plant, f: Family, shown: string, platform?: NodeJS.Platform): string {
  const w = refusalWords(CLI, shown, CHMOD);
  switch (p.code) {
    case 'STORE_UNREADABLE':
      if (p.reason === 'cannot-read') return platform === 'win32' ? w.cannotReadWindows(f.nothing) : w.cannotRead(f.nothing);
      return w.notJson(f.nothing);
    // `store migrate` cannot migrate a version 0, and says INVALID, with the words of INVALID (the loop of "run store migrate" ends at a remedy)
    case 'STORE_SCHEMA_OUTDATED': return f.name.startsWith('store migrate') ? w.invalid(f.nothing) : w.outdated(f.nothing);
    case 'STORE_SCHEMA_INVALID': return w.invalid(f.nothing);
    case 'STORE_PERMISSIONS_TOO_OPEN': return w.tooOpen(f.nothing);
    case 'STORE_SCHEMA_NEWER': return w.newer(f.nothing);
  }
}

/** The one place a refusal is judged: line 1 is the loader's, line 2 is the very next line and is the words for the class, and the file is as it was. */
function expectRefusal(f: Family, p: Plant, ran: Ran, platform?: NodeJS.Platform): void {
  const shown = maskPath(store);
  expect(ran.exit, `${f.name} over ${p.name}: the exit code is the command's own and has not changed`).toBe(f.exit);
  const lines = ran.out.split('\n');
  const at = lines.findIndex((l) => new RegExp(`^${f.line1(p, shown)}$`).test(l));
  expect(at, `${f.name} over ${p.name}: line 1 is not in: ${ran.out}`).toBeGreaterThanOrEqual(0);
  expect(lines[at + 1], `${f.name} over ${p.name}: line 2 is the line right after line 1`).toBe(line2For(p, f, shown, platform));
  // Nothing the file held is in what was said: not the stored password, not what the unparseable file began with, not the temp root.
  expect(ran.out).not.toContain(STORED_PASSWORD);
  expect(ran.out).not.toContain(SECRET_LIKE);
  expect(ran.out).not.toContain(base);
}

const skipReason = (p: Plant): string => `${p.name}${p.posixOnly ? ' (skipped on Windows: modes are ACL-inherited)' : ''}${p.notRoot ? ' (skipped as root)' : ''}`;

// ── each family, each planted class: line 1 as it was, line 2 by name, the file as it was ────────────────────────────────────────────────────
for (const f of FAMILIES) {
  describe(`ARC-09-C316 — ${f.name}, over a store that is there and does not load`, () => {
    for (const p of PLANTS.slice(0, 6).filter((x) => f.refuses(x))) {
      it.skipIf(!canPlant(p))(`${skipReason(p)}: ${p.code}, and its second line is the one for this class`, async () => {
        const was = plant(store, p);
        const ran = await f.run();
        expectRefusal(f, p, ran);
        expect(look(store)).toEqual(was);                       // byte for byte, at the same mode, in a folder that holds nothing new
      });
    }
  });
}

describe('ARC-09-C316 — the classes that carry content of the file say the second line too, and quote none of it', () => {
  for (const f of FAMILIES.filter((x) => x.name === 'instance add' || x.name === 'instance list' || x.name === 'instance remove')) {
    for (const p of PLANTS.slice(6).filter((x) => canPlant(x))) {
      it(`${f.name} over ${p.name}`, async () => {
        const was = plant(store, p);
        const ran = await f.run();
        expectRefusal(f, p, ran);
        expect(look(store)).toEqual(was);
      });
    }
  }
});

// ── Windows: an unreadable store is told no POSIX command ───────────────────────────────────────────────────────────────────────────────────
// A platform stub in the style of the ACL spy of ARC-09-C307: the run says it is Windows (`deps.platform`, and a lock tool that says so), over a
// store that is really unreadable, and its second line is held to the Windows words, with no `chmod` anywhere in what was said. The Windows cells
// of CI run the same file on a real Windows, where the folder plant below is a read that really fails there.
describe('ARC-09-C316 — on Windows an unreadable store is told to give this account read access, and no command that is not Windows\'s', () => {
  const unreadable = PLANTS.find((x) => x.reason === 'cannot-read')!;
  for (const f of FAMILIES.filter((x) => x.refuses(unreadable))) {
    it.skipIf(!canPlant(unreadable))(`${f.name}: the Windows words, no chmod, nothing touched (skipped on Windows itself: a mode 000 file cannot be made there)`, async () => {
      const was = plant(store, unreadable);
      const ran = await f.run('win32');
      expectRefusal(f, unreadable, ran, 'win32');
      expect(ran.out).not.toMatch(/chmod|chown|\bsudo\b/);
      expect(ran.aclCalls, 'a refusal makes no lock call, whatever the platform says it is').toEqual([]);
      expect(look(store)).toEqual(was);
    });
  }
});

// ── a read that fails for a reason that is not permissions: a chmod would do harm, so none is printed ──────────────────────────────────────────
// A folder where the store should be (a bind mount of a file that was not there makes one). It can be made on every platform, so the Windows
// cells run it for real. The class is told by the errno the loader carries, not by the sentence.
describe('ARC-09-C316 — a folder at the path of the store is not a permissions problem, and is not told to chmod', () => {
  for (const f of FAMILIES.filter((x) => x.name === 'instance add' || x.name === 'instance list' || x.name === 'store migrate --yes')) {
    for (const platform of [undefined, 'win32' as const]) {
      it(`${f.name}${platform ? ` (as ${platform})` : ''}: line 2 says the system could not read it, names the errno, and the folder is as it was`, async () => {
        mkdirSync(store, { mode: 0o700 });
        if (process.platform !== 'win32') chmodSync(store, 0o700);
        const loaded = loadStore(store);
        const errno = 'error' in loaded ? loaded.error.errno : undefined;
        expect(errno, 'the loader names the errno of the failed read').toMatch(/^E[A-Z]+$/);
        const entries = readdirSync(dirname(store)).sort();
        const mode = statSync(store).mode & 0o777;
        const ran = await f.run(platform);
        // the launcher is spelled for the platform the run says it is: `.\\snowarch.cmd` for a Windows run with no Git Bash, taken from the product's own spelling
        const w = refusalWords(platform ? cliSpelling(platform, {}) : CLI, maskPath(store), CHMOD);
        const permission = errno === 'EACCES' || errno === 'EPERM';
        const expected = permission ? (platform === 'win32' ? w.cannotReadWindows(f.nothing) : w.cannotRead(f.nothing)) : w.cannotReadOther(f.nothing, errno as string);
        expect(ran.out.split('\n')).toContain(expected);
        if (!permission) expect(ran.out).not.toMatch(/chmod|chown|\bsudo\b/);
        expect(statSync(store).isDirectory()).toBe(true);
        expect(readdirSync(dirname(store)).sort()).toEqual(entries);
        expect(statSync(store).mode & 0o777).toBe(mode);
      });
    }
  }
});

// ── THE RULE, WITH A NAME ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe('ARC-09-C316 — no path that refuses a store prints line 1 alone', () => {
  it('every command, over every planted class it refuses: a second line right after the first, with an instruction in it, and more than "left as it is"', async () => {
    let refusals = 0;
    for (const f of FAMILIES) {
      for (const p of PLANTS.filter((x) => canPlant(x) && f.refuses(x))) {
        plant(store, p);
        const ran = await f.run();
        const lines = ran.out.split('\n').filter((l) => l.trim() !== '');
        const label = `${f.name} over ${p.name}`;
        expect(ran.exit, label).toBe(f.exit);
        expect(lines.length, `${label} printed one line only: ${ran.out}`).toBeGreaterThanOrEqual(2);
        expect(lines[1]!.startsWith(`${f.nothing}: `), label).toBe(true);
        expect(lines[1], label).not.toBe(`${f.nothing}: the store was left as it is.`);
        expect(lines[1], label).toMatch(/\b(Run|run|restore|move|give|correct|look)\b/);
        refusals += 1;
        release(store);
      }
    }
    // the rule judged something: a family that refused nothing would pass it
    expect(refusals).toBeGreaterThan(FAMILIES.length * 5);
  });
});
