// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C323 — `store restore` keeps what it replaces, refuses a file that is no store, and works when the store is gone.
 *
 * THE DEFECT. The command wrote the named file over the store and kept nothing: a wrong pick cost every saved instance and its password, which
 * is the loss that ARC-09-C307 closed for the writers. It took any JSON for a store (a `package.json` too). And when `instances.json` had been
 * deleted, which is the moment the backups are for, both `store backups` and `store restore` ended with "run instance add first".
 *
 * What is held here:
 *   - the bytes that stood there are copied beside the store before it is replaced, 0600 from the first byte, never over another backup, and
 *     locked on Windows before the bytes are in the file; `store migrate` makes its backup with the same function;
 *   - a copy that cannot be made leaves the store as it is;
 *   - a file whose `version` is not a positive integer is refused before anything is copied, asked or replaced;
 *   - with nothing at the place, the backups beside both places are listed, and a backup goes back beside itself;
 *   - what `store backups` prints is what `store restore` takes, and nobody is told to delete the backups of a store that is gone;
 *   - a store that is a link stays a link, and no password comes to lie beside it.
 *
 * Every secret here is assembled, never spelled.
 */
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync,
  writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { EXIT_FAILED, EXIT_OK } from '../../src/cli/instance.js';
import { NOTHING_CHANGED, runStoreBackups, runStoreMigrate, runStoreRestore, storeHelp, type StoreIo } from '../../src/cli/store-command.js';
import { cliSpelling } from '../../src/cli/tty.js';
import { realAclTools, type AclTools } from '../../src/store/acl.js';
import { globalStorePath, loadStore, maskPath, pathToGiveBack, projectStorePath } from '../../src/store/index.js';
import * as migrations from '../../src/store/migrations/index.js';
import { IS_ROOT, IS_WINDOWS, SECRET_LIKE, STORED_PASSWORD, validStore } from '../helpers/broken-stores.js';
import { refusalWords } from '../helpers/refusal-words.js';
import { removeTempDir, trackTempDir } from '../helpers/server-child.js';

const CLI = cliSpelling();
const KEYS = ['HOME', 'USERPROFILE', 'APPDATA', 'XDG_CONFIG_HOME', 'CLAUDE_PROJECT_DIR', 'SNOW_STORE'] as const;
const AT = new Date('2026-12-24T18:00:00.000Z');
const NAME = 'instances.json.bak-20261224T180000Z';

/** The function with the options this row gives it: taken from the module as a whole, so that a build without them fails on what it does, not on a type. */
type Restore = (storePath: string, backupPath: string, options?: { now?: () => Date; acl?: AclTools; dryRun?: boolean }) =>
{ version: number; kept?: string; keptOpen?: string };
const restore = migrations.restoreBackup as unknown as Restore;

let saved: Record<string, string | undefined>;
let base: string;
let store: string;
let undo: Array<() => void>;
let out: string[];
let errs: string[];
let asked: string[];
let answers: string[];

beforeEach(() => {
  saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
  base = trackTempDir(mkdtempSync(join(tmpdir(), 'snowarch-restore-')));
  const home = join(base, 'home');
  mkdirSync(home, { recursive: true });
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.APPDATA = join(home, 'AppData', 'Roaming');
  process.env.CLAUDE_PROJECT_DIR = join(base, 'checkout');
  store = projectStorePath();
  mkdirSync(dirname(store), { recursive: true, mode: 0o700 });
  undo = [];
  out = [];
  errs = [];
  asked = [];
  answers = [];
});

afterEach(() => {
  for (const f of undo) f();
  for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  removeTempDir(base);
});

const io = (over: Partial<StoreIo> & { acl?: AclTools } = {}): StoreIo => ({
  write: (t) => { out.push(t); }, error: (t) => { errs.push(t); }, ask: async (p) => { asked.push(p); return answers.shift() ?? ''; }, ...over,
});
const said = (): string => out.join('');
const complained = (): string => errs.join('');

/** The text of a store that loads, with one saved instance of this name. */
const storeText = (label: string, version: unknown = 1): string => {
  const v = validStore() as { instances: Record<string, unknown> };
  return `${JSON.stringify({ ...v, version, defaultInstance: label, instances: { [label]: v.instances.keep } }, null, 2)}\n`;
};
const put = (path: string, text: string, mode = 0o600): string => {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, text, { mode });
  if (!IS_WINDOWS) chmodSync(path, mode);
  return path;
};
const folder = (): string[] => readdirSync(dirname(store)).sort();
const copies = (path = store): string[] => readdirSync(dirname(path)).filter((f) => f.startsWith('instances.json.bak-')).sort();
/** The names that `store backups` printed: the last column, as it stands there. */
const listed = (): string[] => said().split('\n').map((l) => /^\S+Z {2,}\d+ B {2}(.+)$/.exec(l)?.[1]).filter((n): n is string => n !== undefined);
/** How a backup in the checkout is named: from the checkout, where `<checkout>` would be no path that a shell can take. */
const here = (path: string): string => `.local/${basename(path)}`;
const modeOf = (path: string): number => statSync(path).mode & 0o777;

// ── the copy ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe('ARC-09-C323 — store restore keeps the store that it replaces', () => {
  it('the bytes that stood there are beside the store, 0600; the screen says so before the question, and names the file after it', async () => {
    const was = storeText('first');
    put(store, was);
    const file = put(join(base, 'mine', 'instances.json.copy'), storeText('second'));
    answers = ['y'];
    expect(await runStoreRestore([file], io())).toBe(EXIT_OK);

    expect(loadStore(store)).toMatchObject({ store: { defaultInstance: 'second' } });
    const [copy] = copies();
    expect(copies()).toHaveLength(1);
    expect(copy).toMatch(/^instances\.json\.bak-\d{8}T\d{6}Z$/);
    const kept = join(dirname(store), copy!);
    expect(readFileSync(kept, 'utf8')).toBe(was);
    if (!IS_WINDOWS) expect(modeOf(kept)).toBe(0o600);

    const text = said();
    const size = Buffer.byteLength(storeText('second'));
    expect(text).toContain(`Restore ${pathToGiveBack(file)} (${size} B) over ${maskPath(store)}.\n  the current store is kept beside it, as instances.json.bak-<time>\n`);
    expect(text).toContain(`store: the store that was there is kept as ${here(kept)}; it holds its passwords, delete it when you no longer need it\n`);
    expect(text).not.toMatch(/REPLACED|take a copy first/);
    expect(asked).toHaveLength(1);
    expect(text).not.toContain(STORED_PASSWORD);
  });

  it('the copy is listed, and restoring it brings the first store back', async () => {
    const was = storeText('first');
    put(store, was);
    const file = put(join(base, 'mine', 'instances.json.copy'), storeText('second'));
    expect(await runStoreRestore([file, '--yes'], io())).toBe(EXIT_OK);
    expect(runStoreBackups(io())).toBe(EXIT_OK);
    const kept = join(dirname(store), copies()[0]!);
    expect(listed()).toEqual([here(kept)]);
    expect(await runStoreRestore([kept, '--yes'], io())).toBe(EXIT_OK);
    expect(JSON.parse(readFileSync(store, 'utf8'))).toEqual(JSON.parse(was));
    expect(copies()).toHaveLength(2);
  });

  it('a store that does not load is kept too, byte for byte: that is what people restore over', async () => {
    const damaged = `${SECRET_LIKE} { "version": 1, "instances": { "keep": { "auth": { "password": "`;
    put(store, damaged);
    const file = put(join(base, 'mine', 'instances.json.copy'), storeText('second'));
    expect(await runStoreRestore([file, '--yes'], io())).toBe(EXIT_OK);
    expect(readFileSync(join(dirname(store), copies()[0]!), 'utf8')).toBe(damaged);
    expect(said() + complained()).not.toContain(SECRET_LIKE);
  });

  it.skipIf(IS_WINDOWS)('a store that others could read is kept in a copy that they cannot (skipped on Windows: modes are ACL-inherited)', async () => {
    put(store, storeText('first'), 0o644);
    const file = put(join(base, 'mine', 'instances.json.copy'), storeText('second'));
    expect(await runStoreRestore([file, '--yes'], io())).toBe(EXIT_OK);
    expect(modeOf(join(dirname(store), copies()[0]!))).toBe(0o600);
  });

  it('two restores in one second leave two copies, and a third a third: a name that is taken is never written over', () => {
    const texts = ['first', 'second', 'third', 'fourth'].map((l) => storeText(l));
    put(store, texts[0]!);
    for (const t of texts.slice(1)) restore(store, put(join(base, 'mine', 'copy.json'), t), { now: () => AT });
    expect(copies()).toEqual([NAME, `${NAME}-2`, `${NAME}-3`]);
    const labelIn = (f: string): string => JSON.parse(readFileSync(join(dirname(store), f), 'utf8')).defaultInstance;
    expect([NAME, `${NAME}-2`, `${NAME}-3`].map(labelIn)).toEqual(['first', 'second', 'third']);
  });

  it('store migrate takes its backup the same way: one that has its name already is left as it is', () => {
    put(store, storeText('first'));
    const earlier = put(join(dirname(store), NAME), 'an earlier backup\n');
    const chain = [{ from: 1, to: 2, describe: 'nothing', up: (s: Readonly<migrations.VersionedStore>) => ({ ...s }) }];
    const r = migrations.migrateStore(store, { migrations: chain, current: 2, now: () => AT, cli: CLI });
    expect(readFileSync(earlier, 'utf8')).toBe('an earlier backup\n');
    expect(r.backup).toBe(join(dirname(store), `${NAME}-2`));
    expect(readFileSync(r.backup!, 'utf8')).toBe(storeText('first'));
    if (!IS_WINDOWS) expect(modeOf(r.backup!)).toBe(0o600);
  });

  it('n and an answer that never came to a question leave no copy and the store as it was', async () => {
    const was = storeText('first');
    put(store, was);
    const file = put(join(base, 'mine', 'instances.json.copy'), storeText('second'));
    answers = ['n'];
    expect(await runStoreRestore([file], io())).toBe(EXIT_OK);
    expect(said()).toContain(NOTHING_CHANGED);
    expect(folder()).toEqual(['instances.json']);
    expect(readFileSync(store, 'utf8')).toBe(was);
  });
});

// ── the copy cannot be made ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe('ARC-09-C323 — a store that cannot be kept is not replaced', () => {
  it.skipIf(IS_WINDOWS || IS_ROOT)('a folder that cannot be written: exit 1, the system\'s code, nothing changed, and no absolute path (skipped on Windows and as root)', async () => {
    const was = storeText('first');
    put(store, was);
    const file = put(join(base, 'mine', 'instances.json.copy'), storeText('second'));
    chmodSync(dirname(store), 0o500);
    undo.push(() => chmodSync(dirname(store), 0o700));
    expect(await runStoreRestore([file, '--yes'], io())).toBe(EXIT_FAILED);
    expect(complained()).toBe('store restore: a copy of the store could not be written beside it (EACCES), so nothing was changed\n');
    expect(readFileSync(store, 'utf8')).toBe(was);
    expect(folder()).toEqual(['instances.json']);
    expect(said()).not.toContain('restored');
  });

  it.skipIf(IS_WINDOWS || IS_ROOT)('store migrate says the same, where it printed the system\'s sentence with the whole path (skipped on Windows and as root)', async () => {
    const was = storeText('first');
    put(store, was);
    chmodSync(dirname(store), 0o500);
    undo.push(() => chmodSync(dirname(store), 0o700));
    const chain = { migrations: [{ from: 1, to: 2, describe: 'nothing', up: (s: Readonly<migrations.VersionedStore>) => ({ ...s }) }], current: 2 };
    expect(await runStoreMigrate(['--yes'], io(), chain)).toBe(EXIT_FAILED);
    expect(complained()).toBe('store migrate: a copy of the store could not be written beside it (EACCES), so nothing was changed\n');
    expect(readFileSync(store, 'utf8')).toBe(was);
  });

  it.skipIf(IS_WINDOWS || IS_ROOT)('a store this account cannot read: refused before the question, in the words for its class (skipped on Windows and as root)', async () => {
    put(store, storeText('first'), 0o000);
    undo.push(() => chmodSync(store, 0o600));
    const file = put(join(base, 'mine', 'instances.json.copy'), storeText('second'));
    expect(await runStoreRestore([file], io())).toBe(EXIT_FAILED);
    expect(asked).toEqual([]);
    const w = refusalWords(CLI, maskPath(store), 'from the checkout run chmod 600 .local/instances.json');
    expect(complained()).toBe(`STORE_UNREADABLE — ${maskPath(store)} cannot be read (EACCES)\n${w.cannotRead('Nothing changed')}\n`);
    expect(folder()).toEqual(['instances.json']);
  });

  it('a link that points nowhere at the store\'s place: refused before the question, and the link is as it was', async () => {
    symlinkSync(join(base, 'gone', 'instances.json'), store, 'junction');
    const file = put(join(base, 'mine', 'instances.json.copy'), storeText('second'));
    expect(await runStoreRestore([file], io())).toBe(EXIT_FAILED);
    expect(asked).toEqual([]);
    const w = refusalWords(CLI, maskPath(store), 'no chmod for this class');
    expect(complained()).toBe(`STORE_UNREADABLE — ${maskPath(store)} cannot be read (ENOENT)\n${w.linkToNowhere('Nothing changed')}\n`);
    expect(folder()).toEqual(['instances.json']);
    expect(existsSync(store)).toBe(false);
  });
});

// ── a file that is no store ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe('ARC-09-C323 — a file that is no store is refused before anything is copied, asked or replaced', () => {
  const cases: ReadonlyArray<{ name: string; text: string }> = [
    { name: 'a package.json', text: `${JSON.stringify({ name: 'x', version: '9.9.9' })}\n` },
    { name: 'no version at all', text: '{"instances":{}}\n' },
    { name: 'version 0', text: storeText('second', 0) },
    { name: 'a version that is not whole', text: storeText('second', 1.5) },
    { name: 'a list', text: '[]\n' },
    { name: 'null', text: 'null\n' },
    { name: 'a string that is a secret', text: `${JSON.stringify(SECRET_LIKE)}\n` },
    { name: 'a version that is a secret', text: storeText('second', SECRET_LIKE) },
  ];
  for (const c of cases) {
    it(`${c.name}: STORE_SCHEMA_INVALID, one line, and nothing of what it held`, async () => {
      const was = storeText('first');
      put(store, was);
      const file = put(join(base, 'mine', 'x.json'), c.text);
      expect(await runStoreRestore([file], io())).toBe(EXIT_FAILED);
      expect(asked).toEqual([]);
      expect(complained()).toBe(`STORE_SCHEMA_INVALID: ${maskPath(file)}: version must be a positive integer, so this is no store and cannot be restored\n`);
      expect(said()).toBe('');
      expect(folder()).toEqual(['instances.json']);
      expect(readFileSync(store, 'utf8')).toBe(was);
    });
  }

  it('a file that is not JSON: its own code and line, asked nothing, no copy', async () => {
    const was = storeText('first');
    put(store, was);
    const file = put(join(base, 'mine', 'x.json'), `${SECRET_LIKE} {`);
    expect(await runStoreRestore([file], io())).toBe(EXIT_FAILED);
    expect(asked).toEqual([]);
    expect(complained()).toBe(`STORE_UNREADABLE: ${maskPath(file)} is not valid JSON — it cannot be restored\n`);
    expect(folder()).toEqual(['instances.json']);
  });

  it.skipIf(IS_WINDOWS || IS_ROOT)('a file this account cannot read is not called "not valid JSON" (skipped on Windows and as root)', async () => {
    put(store, storeText('first'));
    const file = put(join(base, 'mine', 'x.json'), storeText('second'), 0o000);
    expect(await runStoreRestore([file], io())).toBe(EXIT_FAILED);
    expect(complained()).toBe(`STORE_UNREADABLE: ${maskPath(file)} cannot be read (EACCES) — it cannot be restored\n`);
    expect(folder()).toEqual(['instances.json']);
  });

  it('a file that is not there leaves no copy', async () => {
    put(store, storeText('first'));
    expect(await runStoreRestore([join(base, 'nope'), '--yes'], io())).toBe(EXIT_FAILED);
    expect(complained()).toContain('is not there');
    expect(folder()).toEqual(['instances.json']);
  });

  it('a newer and an older schema are accepted, as they were: that is a rescue', async () => {
    put(store, storeText('first'));
    const file = put(join(base, 'mine', 'x.json'), storeText('second', 7));
    expect(await runStoreRestore([file, '--yes'], io())).toBe(EXIT_OK);
    expect(said()).toContain('restored schema v7');
    expect(copies()).toHaveLength(1);
  });
});

// ── the store is gone ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe('ARC-09-C323 — the rescue works when the store is gone', () => {
  const mine = (): string => put(join(dirname(store), 'instances.json.bak-20261001T000000Z'), storeText('mine'));
  const everybody = (): string => put(join(dirname(globalStorePath()), 'instances.json.bak-20261002T000000Z'), storeText('everybody'));

  it('store backups lists what lies beside the checkout\'s place and beside the global one, and says that no store stands there', () => {
    const a = mine();
    const b = everybody();
    expect(runStoreBackups(io())).toBe(EXIT_OK);
    expect(listed().sort()).toEqual([here(a), pathToGiveBack(b)].sort());
    expect(said()).toContain(`\n2 backups — no store that can be read stands beside them; ${CLI} store restore with a file name puts one back\n`);
    expect(said(), 'the last copies of a store that is gone are not something to delete').not.toContain('delete the ones');
  });

  it('the checkout\'s store is gone and a global one stands, each with a backup: still nobody is told to delete, and the line says beside how many no store stands', () => {
    mine();
    everybody();
    put(globalStorePath(), storeText('elsewhere'));
    expect(runStoreBackups(io())).toBe(EXIT_OK);
    expect(listed()).toHaveLength(2);
    expect(said()).toContain(`\n2 backups — no store that can be read stands beside 1 of them; ${CLI} store restore with a file name puts one back\n`);
    expect(said()).not.toContain('delete the ones');
  });

  it('a store that is there and does not load is no better than none: its backups are the way back', () => {
    for (const damaged of [`${SECRET_LIKE} {`, '{"version":1,"instances":[]}\n']) {
      out = [];
      put(store, damaged);
      mine();
      expect(runStoreBackups(io())).toBe(EXIT_OK);
      expect(said()).toContain('\n1 backup — no store that can be read stands beside it;');
      expect(said() + complained()).not.toContain(SECRET_LIKE);
    }
  });

  it.skipIf(IS_WINDOWS)('a store that is whole and only at the wrong mode is a store: the sentence of before (skipped on Windows: modes are ACL-inherited)', () => {
    put(store, storeText('first'), 0o644);
    mine();
    expect(runStoreBackups(io())).toBe(EXIT_OK);
    expect(said()).toContain('\n1 backup — never pruned automatically; delete the ones you no longer want\n');
  });

  it.skipIf(IS_WINDOWS)('...but one at the wrong mode that is damaged as well is none: the loader looks at the mode and stops there (skipped on Windows)', () => {
    for (const damaged of [`${SECRET_LIKE} {`, '{"version":1,"instances":[]}\n']) {
      out = [];
      put(store, damaged, 0o644);
      mine();
      expect(runStoreBackups(io())).toBe(EXIT_OK);
      expect(said()).toContain('\n1 backup — no store that can be read stands beside it;');
      expect(said() + complained()).not.toContain(SECRET_LIKE);
    }
  });

  it('the checkout\'s .local is a link to the folder of the global store: a copy there is one copy, and its bare name is enough', async () => {
    rmSync(dirname(store), { recursive: true });
    const b = everybody();
    symlinkSync(dirname(b), dirname(store), 'junction');
    expect(runStoreBackups(io())).toBe(EXIT_OK);
    expect(listed()).toEqual([here(b)]);
    expect(said()).toContain('\n1 backup — ');
    expect(await runStoreRestore([basename(b), '--yes'], io())).toBe(EXIT_OK);
    expect(complained()).toBe('');
    expect(loadStore(globalStorePath())).toMatchObject({ store: { defaultInstance: 'everybody' } });
  });

  it('store restore takes every name that store backups prints, just as it is printed, and the bare file name', async () => {
    const a = mine();
    const b = everybody();
    expect(runStoreBackups(io())).toBe(EXIT_OK);
    const names = [...listed(), basename(a), basename(b)];
    expect(names).toHaveLength(4);
    for (const name of names) {
      out = [];
      answers = ['n'];
      expect(await runStoreRestore([name], io()), name).toBe(EXIT_OK);
      expect(said(), name).toContain(`to ${maskPath(name.includes('20261001') ? store : globalStorePath())}.\n`);
      expect(said(), name).toContain(NOTHING_CHANGED);
    }
    expect(complained()).toBe('');
  });

  it('a bare file name that lies beside both places: refused, and both are named as the list names them', async () => {
    const a = mine();
    const b = put(join(dirname(globalStorePath()), basename(a)), storeText('everybody'));
    expect(await runStoreRestore([basename(a), '--yes'], io())).toBe(EXIT_FAILED);
    expect(complained()).toBe(`store restore: ${basename(a)} lies in more than one place, so name the one you mean: ${here(a)} or ${pathToGiveBack(b)}\n`);
    expect(existsSync(store)).toBe(false);
    expect(existsSync(globalStorePath())).toBe(false);
  });

  it('a backup beside the checkout\'s place goes back to that place; the screen names it and says that nothing stands there; no copy is made', async () => {
    const file = mine();
    everybody();
    answers = ['y'];
    expect(await runStoreRestore([file], io())).toBe(EXIT_OK);
    expect(said()).toContain(`(${Buffer.byteLength(storeText('mine'))} B) to ${maskPath(store)}.\n  no store stands there now\n`);
    expect(said()).not.toContain('is kept');
    expect(loadStore(store)).toMatchObject({ store: { defaultInstance: 'mine' } });
    if (!IS_WINDOWS) expect(modeOf(store)).toBe(0o600);
    expect(copies()).toEqual(['instances.json.bak-20261001T000000Z']);
    expect(existsSync(globalStorePath())).toBe(false);
  });

  it('a backup beside the global place goes back to that place', async () => {
    mine();
    expect(await runStoreRestore([everybody(), '--yes'], io())).toBe(EXIT_OK);
    expect(said()).toContain(`to ${maskPath(globalStorePath())}.\n`);
    expect(loadStore(globalStorePath())).toMatchObject({ store: { defaultInstance: 'everybody' } });
    expect(existsSync(store)).toBe(false);
  });

  it('a file from anywhere else goes to the checkout\'s place, where instance add makes a store', async () => {
    const file = put(join(base, 'mine', 'instances.json.copy'), storeText('second'));
    expect(await runStoreRestore([file, '--yes'], io())).toBe(EXIT_OK);
    expect(loadStore(store)).toMatchObject({ store: { defaultInstance: 'second' } });
  });

  it('and when the checkout has no .local yet, the folder is made', async () => {
    rmSync(dirname(store), { recursive: true });
    const file = put(join(base, 'mine', 'instances.json.copy'), storeText('second'));
    expect(await runStoreRestore([file, '--yes'], io())).toBe(EXIT_OK);
    expect(loadStore(store)).toMatchObject({ store: { defaultInstance: 'second' } });
    if (!IS_WINDOWS) expect(modeOf(dirname(store))).toBe(0o700);
  });

  it('the checkout\'s store is gone and a global one stands: its backup is listed, and goes back beside itself, never over the global store', async () => {
    const file = mine();
    const other = storeText('elsewhere');
    put(globalStorePath(), other);
    expect(runStoreBackups(io())).toBe(EXIT_OK);
    expect(listed()).toEqual([here(file)]);
    expect(await runStoreRestore([file, '--yes'], io())).toBe(EXIT_OK);
    expect(loadStore(store)).toMatchObject({ store: { defaultInstance: 'mine' } });
    expect(readFileSync(globalStorePath(), 'utf8')).toBe(other);
    expect(copies(globalStorePath())).toEqual([]);
  });

  it('the checkout\'s store stands and the file lies beside the empty global place: over the store in use, as before, which is kept', async () => {
    const was = storeText('here');
    put(store, was);
    const file = everybody();
    expect(await runStoreRestore([file, '--yes'], io())).toBe(EXIT_OK);
    expect(said()).toContain(`over ${maskPath(store)}.\n`);
    expect(loadStore(store)).toMatchObject({ store: { defaultInstance: 'everybody' } });
    expect(readFileSync(join(dirname(store), copies()[0]!), 'utf8')).toBe(was);
    expect(existsSync(globalStorePath())).toBe(false);
  });

  it('SNOW_STORE names a file that is gone: its folder\'s backups are listed, and the file goes to the place it names', async () => {
    const named = join(base, 'named', 'instances.json');
    const file = put(join(base, 'named', 'instances.json.bak-20261003T000000Z'), storeText('named'));
    mine();
    process.env.SNOW_STORE = named;
    expect(runStoreBackups(io())).toBe(EXIT_OK);
    expect(said()).toContain(pathToGiveBack(file));
    expect(said()).not.toContain('20261001T000000Z');
    expect(said()).toContain('1 backup — no store that can be read stands beside it;');
    expect(await runStoreRestore([file, '--yes'], io())).toBe(EXIT_OK);
    expect(loadStore(named)).toMatchObject({ store: { defaultInstance: 'named' } });
    expect(existsSync(store)).toBe(false);
  });

  it('n: nothing is made', async () => {
    answers = ['n'];
    expect(await runStoreRestore([mine()], io())).toBe(EXIT_OK);
    expect(said()).toContain(NOTHING_CHANGED);
    expect(existsSync(store)).toBe(false);
  });

  it('no store and no backup anywhere: store backups and store migrate answer as they did', async () => {
    expect(runStoreBackups(io())).toBe(EXIT_FAILED);
    expect(complained()).toBe(`store: no store found — run ${CLI} instance add <label> first\n`);
    errs = [];
    expect(await runStoreMigrate(['--yes'], io())).toBe(EXIT_FAILED);
    expect(complained()).toBe(`store: no store found — run ${CLI} instance add <label> first\n`);
  });

  it.skipIf(IS_WINDOWS || IS_ROOT)('a folder that cannot be read does not hide the backups of the other one (skipped on Windows and as root)', () => {
    const a = mine();
    everybody();
    const closed = dirname(globalStorePath());
    chmodSync(closed, 0o000);
    undo.push(() => chmodSync(closed, 0o700));
    expect(runStoreBackups(io())).toBe(EXIT_OK);
    expect(listed()).toEqual([here(a)]);
    expect(complained()).toBe(`store: ${maskPath(closed)} cannot be read (EACCES), so its backups are not listed\n`);
  });

  it('a link that points nowhere at the store\'s place: the backups beside it are still listed, and are not something to delete', () => {
    const a = mine();
    symlinkSync(join(base, 'gone', 'instances.json'), store, 'junction');
    expect(runStoreBackups(io())).toBe(EXIT_OK);
    expect(listed()).toEqual([here(a)]);
    expect(said()).not.toContain('delete the ones');
    expect(complained(), 'there may be more, where the link leads').toMatch(/gone cannot be read \(ENOENT\), so its backups are not listed\n$/);
  });

  it('a .local that is itself a link to nowhere: the list says that it could not look, not that there are no backups', () => {
    rmSync(dirname(store), { recursive: true });
    symlinkSync(join(base, 'not-mounted'), dirname(store), 'junction');
    expect(runStoreBackups(io())).toBe(EXIT_FAILED);
    expect(complained()).toBe(`store: ${maskPath(dirname(store))} cannot be read (ENOENT), so its backups are not listed\n`);
    expect(said()).toBe('');
  });
});

// ── a store that is a link ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Somebody keeps the store on an encrypted volume and links `.local/instances.json` to it. Every write used to put its own file over the LINK: the
// passwords stood on the local disk from then on, and the file on the volume stayed as it was, without a word.
describe.skipIf(IS_WINDOWS)('ARC-09-C323 — a store that is a link stays a link (skipped on Windows: a link to a file needs a privilege there)', () => {
  const was = storeText('first');
  let real: string;
  beforeEach(() => {
    mkdirSync(join(base, 'volume'), { mode: 0o700 });
    real = put(join(realpathSync(join(base, 'volume')), 'instances.json'), was);
    symlinkSync(real, store);
  });
  const stillALink = (): void => {
    expect(lstatSync(store).isSymbolicLink()).toBe(true);
    expect(readlinkSync(store)).toBe(real);
    expect(folder(), 'something with a password lies beside the link').toEqual(['instances.json']);
    expect(modeOf(real)).toBe(0o600);
  };

  it('store restore replaces the file that the link leads to, keeps the copy beside that file, and names it so that it can be given back', async () => {
    const file = put(join(base, 'mine', 'instances.json.copy'), storeText('second'));
    expect(await runStoreRestore([file, '--yes'], io())).toBe(EXIT_OK);
    stillALink();
    expect(JSON.parse(readFileSync(real, 'utf8')).defaultInstance).toBe('second');
    expect(copies(real)).toHaveLength(1);
    const kept = join(dirname(real), copies(real)[0]!);
    expect(readFileSync(kept, 'utf8')).toBe(was);
    expect(said()).toContain(`is kept as ${kept};`);

    out = [];
    expect(runStoreBackups(io())).toBe(EXIT_OK);
    expect(listed()).toEqual([kept]);
    expect(await runStoreRestore([listed()[0]!, '--yes'], io())).toBe(EXIT_OK);
    stillALink();
    expect(JSON.parse(readFileSync(real, 'utf8')).defaultInstance).toBe('first');
  });

  it('a backup that an earlier version left beside the link is still listed', () => {
    const old = put(join(dirname(store), 'instances.json.bak-20261001T000000Z'), storeText('mine'));
    expect(runStoreBackups(io())).toBe(EXIT_OK);
    expect(listed()).toEqual([here(old)]);
  });

  it('store migrate: the plan names the folder of the file, and the backup is there', async () => {
    const chain = { migrations: [{ from: 1, to: 2, describe: 'nothing', up: (s: Readonly<migrations.VersionedStore>) => ({ ...s }) }], current: 2 };
    expect(await runStoreMigrate(['--yes'], io(), chain)).toBe(EXIT_OK);
    stillALink();
    expect(JSON.parse(readFileSync(real, 'utf8')).version).toBe(2);
    expect(copies(real)).toHaveLength(1);
    expect(said()).toContain(`  backup: ${real}.bak-<timestamp> (0600)\n`);
    expect(said()).toContain(`(backup ${join(dirname(real), copies(real)[0]!)})\n`);
  });
});

// ── the file behind the link is gone ────────────────────────────────────────────────────────────────────────────────────────────────────────
// That is the moment its copies are for, and they lie beside the file. A link whose file is gone was not followed, so the answer was "no backups", with exit 0,
// and a restore was refused although the folder was there.
describe.skipIf(IS_WINDOWS)('ARC-09-C323 — the file that the store is a link to is gone (skipped on Windows: a link to a file needs a privilege there)', () => {
  const at = (...parts: string[]): string => join(realpathSync(base), ...parts);
  const LINKS: Array<[string, () => void]> = [
    ['a link', () => { symlinkSync(at('volume', 'acme.json'), store); }],
    ['a link to a link', () => {
      mkdirSync(at('middle'));
      symlinkSync(at('volume', 'acme.json'), at('middle', 'link.json'));
      symlinkSync(at('middle', 'link.json'), store);
    }],
    ['a relative link', () => { symlinkSync(join('..', '..', 'volume', 'acme.json'), store); }],
    ['a relative link in a checkout that is reached through a link', () => {
      mkdirSync(at('far', 'down', 'checkout', '.local'), { recursive: true, mode: 0o700 });
      symlinkSync(at('far', 'down', 'checkout'), at('shortcut'));
      process.env.CLAUDE_PROJECT_DIR = at('shortcut');
      symlinkSync(join('..', '..', '..', '..', 'volume', 'acme.json'), projectStorePath());
    }],
  ];

  for (const [how, link] of LINKS) {
    it(`${how}: the copies beside the file are listed, and a restore puts one back where the link leads`, async () => {
      link();
      const copy = put(at('volume', 'acme.json.bak-20261001T000000Z'), storeText('acme'));
      expect(runStoreBackups(io())).toBe(EXIT_OK);
      expect(listed()).toEqual([pathToGiveBack(copy)]);
      expect(said()).toContain('\n1 backup — no store that can be read stands beside it;');

      out = [];
      expect(await runStoreRestore([basename(copy), '--yes'], io())).toBe(EXIT_OK);
      expect(said()).toContain('\n  no store stands there now\n');
      expect(said()).not.toContain('is kept');
      expect(lstatSync(projectStorePath()).isSymbolicLink()).toBe(true);
      expect(readdirSync(at('volume')).sort()).toEqual(['acme.json', basename(copy)]);
      expect(modeOf(at('volume', 'acme.json'))).toBe(0o600);
      expect(loadStore(projectStorePath())).toMatchObject({ store: { defaultInstance: 'acme' } });
    });

    it(`${how}: with the folder away as well, the list says that it could not look, and nothing is written`, async () => {
      link();
      expect(runStoreBackups(io())).toBe(EXIT_FAILED);
      expect(complained()).toBe(`store: ${maskPath(at('volume'))} cannot be read (ENOENT), so its backups are not listed\n`);
      expect(said()).toBe('');

      const file = put(join(base, 'mine', 'x.json'), storeText('new'));
      errs = [];
      expect(await runStoreRestore([file, '--yes'], io())).toBe(EXIT_FAILED);
      expect(complained()).toMatch(/^STORE_UNREADABLE — .* cannot be read \(ENOENT\)\n/);
      expect(lstatSync(projectStorePath()).isSymbolicLink()).toBe(true);
      expect(existsSync(at('volume'))).toBe(false);
    });
  }

  it('the checkout is opened through a link and the store is a link within its own folder: a copy is listed once', () => {
    const real = at('disk', 'checkout', '.local');
    put(join(real, 'client-a.json'), storeText('a'));
    put(join(real, 'client-a.json.bak-20261001T000000Z'), storeText('a'));
    symlinkSync(at('disk'), at('work'));
    process.env.CLAUDE_PROJECT_DIR = at('work', 'checkout');
    symlinkSync('client-a.json', projectStorePath());
    expect(runStoreBackups(io())).toBe(EXIT_OK);
    expect(listed()).toHaveLength(1);
  });

  it('the folder is there and holds no copy: there are none, and that is what the list says', () => {
    mkdirSync(at('volume'));
    symlinkSync(at('volume', 'acme.json'), store);
    expect(runStoreBackups(io())).toBe(EXIT_OK);
    expect(said()).toBe('store: no backups\n');
  });
});

// ── several stores in one folder ────────────────────────────────────────────────────────────────────────────────────────────────────────────
// One encrypted volume for the sign-ins of two clients: two checkouts, two files side by side. Every copy there was called `instances.json.bak-…`, so
// each checkout listed the other client's copies as its own, and a restore could put the passwords of one client into the checkout of the other.
describe('ARC-09-C323 — copies of two stores in one folder are not mixed', () => {
  const CLIENTS = ['acme', 'beta'] as const;
  const fileOf = (client: string): string => join(realpathSync(base), 'volume', `${client}.json`);
  /** The two ways to keep a store somewhere else: work in this client's checkout, whose store is a link, or name the file. */
  const WAYS: Array<[string, (client: string) => void]> = [
    ['a link in each checkout', (client) => {
      process.env.CLAUDE_PROJECT_DIR = join(base, client);
      const at = projectStorePath();
      if (existsSync(dirname(at))) return;
      mkdirSync(dirname(at), { recursive: true, mode: 0o700 });
      symlinkSync(fileOf(client), at);
    }],
    ['SNOW_STORE', (client) => { process.env.SNOW_STORE = fileOf(client); }],
  ];

  for (const [way, workFor] of WAYS) {
    // A link to a file needs a privilege on Windows.
    describe.skipIf(IS_WINDOWS && way !== 'SNOW_STORE')(way, () => {
      beforeEach(() => { for (const client of CLIENTS) put(fileOf(client), storeText(client)); });

      it('each client\'s copy carries the name of its file, is listed for that client alone, and has no name for the other', async () => {
        const file = put(join(base, 'mine', 'x.json'), storeText('new'));
        for (const client of CLIENTS) {
          workFor(client);
          expect(await runStoreRestore([file, '--yes'], io())).toBe(EXIT_OK);
        }
        const names: string[] = [];
        for (const client of CLIENTS) {
          workFor(client);
          out = [];
          expect(runStoreBackups(io())).toBe(EXIT_OK);
          expect(listed(), client).toHaveLength(1);
          const name = basename(listed()[0]!);
          expect(name).toMatch(new RegExp(`^${client}\\.json\\.bak-\\d{8}T\\d{6}Z$`));
          expect(JSON.parse(readFileSync(join(dirname(fileOf(client)), name), 'utf8')).defaultInstance).toBe(client);
          names.push(name);
        }
        expect(await runStoreRestore([names[0]!, '--yes'], io()), 'the copy of acme was taken for one of beta').toBe(EXIT_FAILED);
        expect(complained()).toBe(`store restore: ${names[0]} is not there\n`);
      });

      it('store restore and store migrate say the name of the copy before they make it', async () => {
        workFor('acme');
        const real = maskPath(fileOf('acme'));
        const file = put(join(base, 'mine', 'x.json'), storeText('new'));
        answers = ['n'];
        expect(await runStoreRestore([file], io())).toBe(EXIT_OK);
        expect(said()).toContain(`\n  the current store is kept ${way === 'SNOW_STORE' ? 'beside it, as acme.json' : `as ${real}`}.bak-<time>\n`);

        const chain = { migrations: [{ from: 1, to: 2, describe: 'nothing', up: (s: Readonly<migrations.VersionedStore>) => ({ ...s }) }], current: 2 };
        expect(await runStoreMigrate(['--yes'], io(), chain)).toBe(EXIT_OK);
        expect(said()).toContain(`  backup: ${real}.bak-<timestamp> (0600)\n`);
        // The name to give back is written with forward slashes on Windows too, so that it can be pasted into any of its shells (ARC-09-C398).
        expect(said()).toContain(`(backup ${process.platform === 'win32' ? real.replaceAll('\\', '/') : real}.bak-2`);
      });
    });
  }
});

// ── Windows ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe('ARC-09-C323 — on Windows the copy is private before the passwords are in it', () => {
  const spy = (lock: (path: string) => ReturnType<AclTools['lock']>): { acl: AclTools; calls: string[] } => {
    const calls: string[] = [];
    return { calls, acl: {
      platform: 'win32', userSid: () => 'S-1-5-21-1-2-3-1001', read: () => ({ ok: true, exposure: { who: ['BUILTIN\\Users'], read: true } }),
      lock: (path, { dir }) => { calls.push(`${dir ? 'dir' : 'file'} ${path} ${dir ? '' : readFileSync(path).length}`.trim()); return lock(path); },
      ensurePrivate: () => ({ state: 'private' }),
    } };
  };

  it('store restore locks the copy, as a file, while it is still empty', () => {
    put(store, storeText('first'));
    const { acl, calls } = spy(() => ({ ok: true }));
    const r = restore(store, put(join(base, 'mine', 'x.json'), storeText('second')), { now: () => AT, acl });
    const copy = join(dirname(store), NAME);
    expect(calls[0]).toBe(`file ${copy} 0`);
    expect(r.kept).toBe(copy);
    expect(r.keptOpen).toBeUndefined();
    expect(readFileSync(copy, 'utf8')).toBe(storeText('first'));
  });

  it('a lock that failed is no reason to stop, and is said', async () => {
    put(store, storeText('first'));
    const { acl } = spy(() => ({ ok: false, reason: 'icacls: access is denied' }));
    const file = put(join(base, 'mine', 'x.json'), storeText('second'));
    expect(await runStoreRestore([file, '--yes'], io({ acl }))).toBe(EXIT_OK);
    expect(said()).toContain('store: its permissions could not be restricted (icacls: access is denied), so other accounts on this computer may be able to read it\n');
    expect(copies()).toHaveLength(1);
  });

  it('a store that is made where none stood, and could not be locked, is said as well, in the words of instance add', async () => {
    const { acl } = spy(() => ({ ok: false, reason: 'icacls: access is denied' }));
    const file = put(join(base, 'mine', 'x.json'), storeText('second'));
    expect(await runStoreRestore([file, '--yes'], io({ acl, platform: 'win32', env: {} }))).toBe(EXIT_OK);
    expect(loadStore(store)).toMatchObject({ store: { defaultInstance: 'second' } });
    const text = said().replace(/\s+/g, ' ');
    expect(text).toContain('Its permissions could not be restricted (icacls: access is denied), so other accounts on this computer may be able to read it. The store is saved.');
    expect(text).toContain(`${cliSpelling('win32', {})} doctor --fix tries again`);
  });

  it.skipIf(!IS_WINDOWS)('and with the real tools nobody else can read it (Windows only)', () => {
    put(store, storeText('first'));
    const r = restore(store, put(join(base, 'mine', 'x.json'), storeText('second')));
    expect(realAclTools().read(r.kept!)).toMatchObject({ ok: true, exposure: { who: [] } });
  });
});

it('ARC-09-C323 — the help says that a migration and a restore write a backup first', () => {
  expect(storeHelp()).toContain('A migration and a restore write a 0600 backup first');
});
