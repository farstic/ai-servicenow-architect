// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * Store schema migrations — explicit, versioned, backed up, and never near a credential.
 *
 * ARC-09-S06. The old server (`src/cli/config-store.ts`) migrated per-instance fields silently on
 * every load and swallowed a parse error by returning an empty config, which is two bad ideas
 * wearing one coat: a user whose file was mistyped was told they had no instances, and a user who
 * pulled a new version had their credential file rewritten by a process they never started. This
 * module is the replacement, and its shape is a reaction to both:
 *
 *   **Nothing migrates on load.** The server reads the version, and if it is not this build's it
 *   refuses to start configured — with `STORE_SCHEMA_OUTDATED` and the command to run. Migrating
 *   is a thing a person asks for.
 *
 *   **A parse error is a hard error.** `STORE_UNREADABLE`, with the path, and the file is left
 *   exactly as it was. "Return empty" is how a store with one typo becomes a store with nothing.
 *
 *   **A backup before every write**, 0600, byte-identical to the input, named for the moment it
 *   was taken. Restoring is `store restore`, not a rescue operation, and it keeps what it replaces
 *   the same way (ARC-09-C323).
 *
 *   **Credential values are never touched.** Not by policy — by a test that deep-compares the
 *   `auth` subtree of every instance before and after, over a deep-frozen input, on every
 *   migration in the registry. A migration that touches `auth` fails the suite; it cannot ship.
 *
 * The registry is EMPTY at 2.0.0 and `CURRENT_SCHEMA_VERSION` is 1. That is deliberate: the
 * framework exists before the first migration so that whoever changes the schema is forced
 * through it — the contiguity test refuses a `MIGRATIONS` array that does not end exactly at
 * `CURRENT_SCHEMA_VERSION`, so a bumped constant with no migration is a failing build.
 */
import { closeSync, fsyncSync, openSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { realAclTools, type AclTools } from '../acl.js';
import { FLAG_NAMES, STORE_VERSION, type Store, type StoreError } from '../schema.js';
import { errnoName, maskPath, namedByLink, pathToGiveBack, realStorePath, standsAt } from '../paths.js';
import { saveStore, stillThere, StoreFileLeft, StoreNotWritten, takeAway, type StoreAclOutcome } from '../index.js';
import { IN_USE, parseJson } from '../../utils/files.js';
import type { StoreRefusalReason } from '../refusal.js';

/**
 * The version this build reads and writes.
 *
 * ONE constant, defined in `schema.ts` where the shape it describes lives, and re-exported under
 * the name the migration framework thinks in. Two constants would be the classic version of this
 * bug: the schema accepts 1, the migrator believes the target is 2, and a store that satisfies
 * neither is written by a program that believes it succeeded.
 */
export const CURRENT_SCHEMA_VERSION = STORE_VERSION;

/** A store as it was at some version — shapeless here on purpose; only `version` is load-bearing. */
export type VersionedStore = { version: number } & Record<string, unknown>;

export interface Migration {
  from: number;
  to: number;
  /** One line, shown by `store migrate` BEFORE it runs. A user approves what they can read. */
  describe: string;
  /** Pure: the input is deep-frozen, and the output is a new object. */
  up(store: Readonly<VersionedStore>): VersionedStore;
}

/**
 * The shipped registry. Empty at v1 — see the header.
 *
 * The test seam is the `migrations` PARAMETER of `migrateStore`, not a `registerMigrationForTest`
 * hook — story amendment. A registry a test can append to is a registry a production path can
 * append to, and the hook would have to exist in the shipped build to be callable from one. A
 * parameter defaulting to the shipped list gives a test its 1→2 fixture with no shipped mutable
 * state at all, and `checkRegistry()` is applied to whatever list is passed, so the fixture is
 * held to the same contiguity and purity rules as the real thing.
 */
export const MIGRATIONS: Migration[] = [];

/** The oldest store that has ever existed. Asserted of the SHIPPED chain, not of every chain. */
export const SHIPPED_CHAIN_STARTS_AT = 1;

export class StoreMigrationError extends Error {
  code: StoreError['code'] | 'STORE_SCHEMA_OUTDATED' | 'STORE_SCHEMA_NEWER';
  /**
   * ARC-09-C316 — the error is about the STORE FILE (it could not be read, is not JSON, has a version no build writes, is from a newer or an
   * older release) and not about the migration chain or about a backup that is being restored. Only then does the command say what to do for
   * that class on a second line: advice about moving the store aside would be wrong for a chain that is broken.
   */
  ofStore: boolean;
  /** Why a STORE_UNREADABLE store could not be used, as the loader says it: not JSON, or a read that failed (with `errno`). */
  reason?: StoreRefusalReason;
  errno?: string;

  constructor(code: StoreMigrationError['code'], message: string,
    about: { ofStore?: boolean; reason?: StoreRefusalReason; errno?: string } = {}) {
    super(message);
    this.name = 'StoreMigrationError';
    this.code = code;
    this.ofStore = about.ofStore === true;
    if (about.reason !== undefined) this.reason = about.reason;
    if (about.errno !== undefined) this.errno = about.errno;
  }
}

/**
 * Something could not be WRITTEN: the copy that comes before a migration or a restore, or the store after it (ARC-09-C323). The message is the
 * command's to print as it is: it holds the system's code and no more of the system's sentence, which carries the path, unmasked.
 */
export class StoreWriteError extends Error {
  /** What to do, in the words of the save that failed (`StoreNotWritten`); absent when what failed was not the save. */
  readonly advice?: (platform: NodeJS.Platform) => string;
  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = 'StoreWriteError';
    if (cause instanceof StoreNotWritten) this.advice = (platform) => cause.advice(platform);
  }
}

/** The version a store says it has, or null when it says none that a store can have: a positive whole number. */
function versionIn(raw: unknown): number | null {
  const version = (raw as { version?: unknown } | null)?.version;
  return typeof version === 'number' && Number.isInteger(version) && version >= 1 ? version : null;
}

/**
 * The registry's own rules, checked as a function so the test and any future loader ask the same
 * question rather than two similar ones.
 *
 * Contiguity is what makes "apply each in order" safe: with a gap, a v1 store meets the 3→4
 * migration with v1 data. The chain must be single steps, in order, ending exactly at the version
 * this build writes.
 *
 * Where it STARTS is not checked here: `migrateStore` already refuses a store the chain cannot
 * take (`STORE_SCHEMA_OUTDATED`, naming the version), which is the same fact discovered against
 * the actual file rather than asserted in the abstract. `SHIPPED_CHAIN_STARTS_AT` is the separate
 * claim about the shipped registry — v1 is the oldest store that has ever existed — and the
 * registry test is where it belongs.
 */
export function checkRegistry(migrations: readonly Migration[] = MIGRATIONS,
  current = CURRENT_SCHEMA_VERSION): string[] {
  const problems: string[] = [];
  if (migrations.length === 0) {
    if (current !== 1) problems.push(`no migrations, but CURRENT_SCHEMA_VERSION is ${current}`);
    return problems;
  }
  for (const [i, m] of migrations.entries()) {
    if (m.to !== m.from + 1) problems.push(`migration ${i} is ${m.from}→${m.to}, not a single step`);
    if (i > 0 && m.from !== migrations[i - 1]!.to) {
      problems.push(`migration ${i} starts at ${m.from}, but ${i - 1} ended at ${migrations[i - 1]!.to}`);
    }
    if (!m.describe.trim()) problems.push(`migration ${i} (${m.from}→${m.to}) has no description`);
  }
  const last = migrations[migrations.length - 1]!.to;
  if (last !== current) problems.push(`the chain ends at ${last}, but CURRENT_SCHEMA_VERSION is ${current}`);
  return problems;
}

/** Deep-freeze, so a migration that mutates its input throws in a test rather than passing. */
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v);
  }
  return value;
}

/**
 * The credential invariant, as a comparison rather than a promise.
 *
 * Every instance's `auth` subtree — method, username, password, client id and secret — must be
 * deep-equal before and after. Compared by serialisation because that is what "the same bytes end
 * up in the file" means, and the VALUES never appear in the failure message: a test that printed
 * the diff would print the password it was protecting.
 */
export function authUnchanged(before: VersionedStore, after: VersionedStore): string[] {
  const problems: string[] = [];
  const instancesOf = (s: VersionedStore) =>
    (s.instances ?? {}) as Record<string, { auth?: unknown } | undefined>;
  const a = instancesOf(before);
  const b = instancesOf(after);
  for (const label of Object.keys(a)) {
    if (!(label in b)) { problems.push(`instance "${label}" was removed by a migration`); continue; }
    const one = JSON.stringify(a[label]?.auth ?? null);
    const two = JSON.stringify(b[label]?.auth ?? null);
    // The LENGTHS and the fact, never the content.
    if (one !== two) problems.push(`instance "${label}": the auth subtree changed (${one.length} → ${two.length} bytes)`);
  }
  return problems;
}

/** `instances.json.bak-20261001T101500Z` — named after the file it is a copy of, sorts chronologically, and says what it is. */
export function backupName(at: Date, file = 'instances.json'): string {
  return `${basename(file)}.bak-${at.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}`;
}

/** A copy of the store beside it. `open` is why its permissions could not be restricted (Windows only), and absent when they were. */
interface StoreCopy { path: string; open?: string }

/**
 * Keep the store's bytes beside it, before something replaces them (ARC-09-C323): the one way a backup is made, for a migration and a restore.
 *
 * PRIVATE BEFORE THE PASSWORDS ARE IN IT. The file is made with `wx` and mode 0600, so nobody can read it at any moment; on Windows, where a
 * new file takes its folder's permissions, it is locked to the account while it is still empty.
 *
 * NEVER OVER ANOTHER BACKUP. The name counts seconds, so a second copy in one second would have written over the first: `wx` says that the
 * name is taken, and the next one is tried (`-2`, `-3`).
 *
 * The bytes are the caller's, the ones it has read and judged, not a second reading of the file.
 */
function keepCopy(storePath: string, bytes: Buffer, now: () => Date, acl: AclTools): StoreCopy {
  const refused = (e: unknown, left = ''): StoreWriteError =>
    new StoreWriteError(`a copy of the store could not be written beside it (${errnoName(e)}), so nothing was changed${left}`);
  let first: string;
  try {
    // Beside the file itself when the store is a link: a copy beside the link would bring the passwords to the disk they are kept away from.
    const file = realStorePath(storePath);
    first = join(dirname(file), backupName(now(), file));
  } catch (e) {
    throw refused(e);
  }
  for (let n = 1; ; n += 1) {
    const path = n === 1 ? first : `${first}-${n}`;
    let fd: number;
    try {
      fd = openSync(path, 'wx', 0o600);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw refused(e);
    }
    let open: string | undefined;
    try {
      if (acl.platform === 'win32') {
        const locked = acl.lock(path, { dir: false });
        if (!locked.ok) open = locked.reason;
      }
      writeFileSync(fd, bytes);
      fsyncSync(fd);
    } catch (e) {
      // This call made the file, and it does not hold the whole of the store: a rescue copy that is cut off is worse than none.
      closeSync(fd);
      throw refused(e, takeAway(path) ? '' : `. ${stillThere(path)}`);
    }
    closeSync(fd);
    return { path, ...(open === undefined ? {} : { open }) };
  }
}

const holds = (path: string, bytes: Buffer): boolean => { try { return readFileSync(path).equals(bytes); } catch { return false; } };

/**
 * Write the store after its copy was made. `was` is what stood there, or null.
 *
 * A write that fails looks at the store before it speaks (ARC-09-C323). Nearly always nothing was replaced: then the copy that this run made says what the
 * store says, so it goes again, and no try leaves one more set of the passwords. Else, or when nobody can tell, the copy stays and is named.
 */
function replaceStore(path: string, store: unknown, acl: AclTools, was: Buffer | null, copy: StoreCopy | null): StoreAclOutcome {
  try {
    return saveStore(path, store as Store, { acl }).acl;
  } catch (e) {
    const code = errnoName(e);
    const failed = `the store could not be written (${code})`;
    const left = e instanceof StoreFileLeft ? `. ${e.left}` : '';
    const held = acl.platform === 'win32' && IN_USE.has(code) ? ': most likely another program has it open. Close that program, then run this again' : '';
    if (was !== null && holds(path, was) && (copy === null || takeAway(copy.path))) {
      throw new StoreWriteError(`${failed} and is as it was${held}${left}`, e);
    }
    throw new StoreWriteError(`${failed}${was === null ? held : ''}${copy ? `; the store that was there is kept as ${pathToGiveBack(copy.path)}` : ''}${left}`, e);
  }
}

export interface MigrateResult {
  migrated: boolean;
  from: number;
  to: number;
  backup?: string;
  /** Windows only: why the backup's permissions could not be restricted; absent when they were. */
  backupOpen?: string;
  /** What the write did to the store's own permissions (`saveStore`); absent when nothing was written. */
  acl?: StoreAclOutcome;
  /** The `describe` line of each migration that ran, or would run under `--dry-run`. */
  steps: string[];
  dryRun?: boolean;
}

/** The bytes of the store that stands at this path, or the loader's error for one that cannot be read. */
function readStore(path: string): Buffer {
  try {
    return readFileSync(path);
  } catch (e) {
    throw new StoreMigrationError('STORE_UNREADABLE', `${maskPath(path)} cannot be read (${errnoName(e)})`,
      { ofStore: true, reason: 'cannot-read', errno: errnoName(e) });
  }
}

/**
 * Migrate a store file, or say why not.
 *
 * The order is the whole design: read, parse, decide, BACK UP, apply, write. Nothing is written
 * before the decision, and nothing is applied before the backup exists — so every failure mode
 * leaves either the original file or the original file plus a copy of itself.
 */
/**
 * ARC-07-C31 slice 3 — `cli` REQUIRED: TWO product callers (`cli/store-command.ts:101` and `:135`),
 * and the rule this row settled is a count rather than a judgement. Both of them sit inside a command
 * that has already resolved the spelling, so requiring it makes them pass what they know instead of
 * letting this function read the process behind them.
 */
export function migrateStore(path: string, {
  backup = true, dryRun = false, migrations = MIGRATIONS, current = CURRENT_SCHEMA_VERSION,
  now = () => new Date(), acl = realAclTools(), cli,
}: {
  backup?: boolean; dryRun?: boolean; migrations?: readonly Migration[];
  current?: number; now?: () => Date; acl?: AclTools; cli: string;
  // NO `= {}` DEFAULT FOR THE BAG ANY MORE, and the type checker is right to insist: with `cli`
  // required, `migrateStore(path)` would be a call with no spelling at all. Every caller passes a
  // bag now, which is one more place the process cannot leak in behind a caller that knows better.
}): MigrateResult {
  const shown = maskPath(path);
  if (standsAt(path).state === 'missing') {
    throw new StoreMigrationError('STORE_NOT_FOUND', `store not found: ${shown}`);
  }

  // ARC-09-C316 — a store this account cannot read goes through the loader's error: its code, the loader's sentence (`<path> cannot be read (EACCES)`)
  // and its errno, which the command's second line is chosen by. This read used to be outside the `try`, and a failed one printed the system's own
  // sentence, `EACCES: EACCES: permission denied, open '<absolute path>'`, with the account's folder in it and no remedy.
  const bytes = readStore(path);
  const text = bytes.toString('utf8');
  let raw: unknown;
  try {
    raw = parseJson(text);
  } catch {
    // The parse error's own message is not repeated: it names an offset, which sends a reader
    // into a credential file with an editor. The remedy is a backup, and `store backups` lists them.
    throw new StoreMigrationError('STORE_UNREADABLE',
      `${shown} is not valid JSON — restore a backup (${cli} store backups)`, { ofStore: true, reason: 'not-json' });
  }
  const from = versionIn(raw);
  if (from === null) {
    throw new StoreMigrationError('STORE_SCHEMA_INVALID',
      `${shown}: version must be a positive integer, not ${JSON.stringify((raw as { version?: unknown } | null)?.version)}`, { ofStore: true });
  }

  if (from === current) return { migrated: false, from, to: current, steps: [] };
  if (from > current) {
    throw new StoreMigrationError('STORE_SCHEMA_NEWER',
      `store schema ${from} is newer than this server supports (${current}) — run ${cli} upgrade, `
      + `or restore a backup (${cli} store backups)`, { ofStore: true });
  }

  const pending = migrations.filter((m) => m.from >= from);
  const problems = checkRegistry(migrations, current);
  if (problems.length > 0) {
    throw new StoreMigrationError('STORE_SCHEMA_INVALID',
      `the migration registry is not usable: ${problems.join('; ')}`);
  }
  if (pending.length === 0 || pending[0]!.from !== from) {
    throw new StoreMigrationError('STORE_SCHEMA_OUTDATED',
      `${shown} is schema ${from}, and this build has no migration from it to ${current}`, { ofStore: true, reason: 'no-migration' });
  }

  const steps = pending.map((m) => `${m.from}→${m.to} ${m.describe}`);
  if (dryRun) return { migrated: false, from, to: current, steps, dryRun: true };

  // The input's BYTES — not a re-serialisation of the parsed object, which would silently reformat
  // (and quietly "fix") the very file kept for rescue.
  const copy = backup ? keepCopy(path, bytes, now, acl) : null;

  const before = deepFreeze(parseJson(text) as VersionedStore);
  let state: VersionedStore = before;
  for (const m of pending) {
    state = { ...m.up(deepFreeze(state)), version: m.to };
  }

  const changed = authUnchanged(before, state);
  if (changed.length > 0) {
    // The backup is already on disk and the store is untouched, so this refusal costs a file and
    // nothing else. Refusing AFTER applying and BEFORE writing is the only order in which a
    // migration's actual output can be judged.
    throw new StoreMigrationError('STORE_SCHEMA_INVALID',
      `a migration changed credential data and was refused: ${changed.join('; ')}`);
  }

  const written = replaceStore(path, state, acl, bytes, copy);
  return { migrated: true, from, to: current, steps, acl: written,
    ...(copy ? { backup: copy.path, ...(copy.open === undefined ? {} : { backupOpen: copy.open }) } : {}) };
}

/**
 * The files whose copies belong to the store at this path (ARC-09-C323): the one at the path, and the one that a link there leads to, whether that file is
 * still there or not. The folder of the second can hold the stores of several clients, so a copy is known by the name of its file and never by its folder
 * alone.
 */
export function storeFiles(storePath: string): string[] {
  let real: string;
  try { real = realStorePath(storePath); } catch { real = namedByLink(storePath); }
  return [...new Set([storePath, real])];
}

/** The copies of one of these files, `<its name>.bak-*` beside it, newest first. A folder that cannot be looked at throws: nobody knows that it holds none. */
export function listBackups(file: string): { path: string; size: number; at: Date }[] {
  return readdirSync(dirname(file))
    .filter((f) => f.startsWith(`${basename(file)}.bak-`))
    .map((f) => {
      const p = join(dirname(file), f);
      const s = statSync(p);
      return { path: p, size: s.size, at: s.mtime };
    })
    .sort((a, b) => b.at.getTime() - a.at.getTime());
}

export interface RestoreResult {
  version: number;
  /** How many bytes the restored file has. */
  size: number;
  /** Something stood at the store's place, and was replaced (or would be, under `dryRun`). */
  replaces: boolean;
  /** Where what stood there is kept; absent when nothing did. */
  kept?: string;
  /** Windows only: why that copy's permissions could not be restricted; absent when they were. */
  keptOpen?: string;
  /** What the write did to the store's own permissions (`saveStore`); absent under `dryRun`. */
  acl?: StoreAclOutcome;
}

/** Nothing stands where a store at this path is written: a link whose file is gone, in a folder that is there, counts as nothing too. */
const nothingAt = (storePath: string): boolean => { try { return standsAt(realStorePath(storePath)).state === 'missing'; } catch { return false; } };

/**
 * Put a backup back, atomically and 0600, and keep what stood there (ARC-09-C323).
 *
 * The order is the design, as in `migrateStore`: judge the file, read what stands at the place, COPY it, write. The file is judged first, and
 * has to be a store (a `version` that is a positive integer; which one is not asked, because an older or a newer schema is a rescue too), so
 * that a slip costs neither the store nor a stray copy of its passwords. What stands there is copied whatever it is, a store that does not
 * load above all: that is what people restore over. And what cannot be copied is not replaced.
 *
 * `dryRun` does everything but the two writes, so that the command can refuse before it asks.
 */
export function restoreBackup(storePath: string, backupPath: string,
  { dryRun = false, now = () => new Date(), acl = realAclTools() }: { dryRun?: boolean; now?: () => Date; acl?: AclTools } = {}): RestoreResult {
  const shown = maskPath(backupPath);
  if (standsAt(backupPath).state === 'missing') {
    throw new StoreMigrationError('STORE_NOT_FOUND', `backup not found: ${shown}`);
  }
  let bytes: Buffer;
  try {
    bytes = readFileSync(backupPath);
  } catch (e) {
    throw new StoreMigrationError('STORE_UNREADABLE', `${shown} cannot be read (${errnoName(e)}) — it cannot be restored`);
  }
  let raw: unknown;
  try {
    raw = parseJson(bytes.toString('utf8'));
  } catch {
    throw new StoreMigrationError('STORE_UNREADABLE', `${shown} is not valid JSON — it cannot be restored`);
  }
  const version = versionIn(raw);
  if (version === null) {
    throw new StoreMigrationError('STORE_SCHEMA_INVALID', `${shown}: version must be a positive integer, so this is no store and cannot be restored`);
  }

  const current = nothingAt(storePath) ? null : readStore(storePath);
  const result = { version, size: bytes.length, replaces: current !== null };
  if (dryRun) return result;

  const copy = current === null ? null : keepCopy(storePath, current, now, acl);
  const written = replaceStore(storePath, raw, acl, current, copy);
  return { ...result, acl: written, ...(copy ? { kept: copy.path, ...(copy.open === undefined ? {} : { keptOpen: copy.open }) } : {}) };
}

export interface SaveOverResult {
  acl: StoreAclOutcome;
  /** The labels that the new store does not have. */
  gone: string[];
  /** What else of the store the file set back, in words: `the permissions of acme`, `the default instance (it was pdi)`. No copy is kept for it. */
  setBack: string[];
  /** Where the store that stood there is kept; absent when nothing in it was lost. */
  kept?: string;
  keptOpen?: string;
}

/**
 * Save a store over the one that is there (ARC-09-C405), for a writer that has the whole of the new one: `--instance-file`.
 *
 * Every saved instance that the file did not name went with its password, without a word. The new store stays the whole truth; what it takes the place of
 * is kept beside it, as `store restore` keeps it. A run that loses nothing, the same file a second time, makes no copy: each one holds the passwords.
 */
export function saveOver(storePath: string, store: Store, { now = () => new Date(), acl = realAclTools() }: { now?: () => Date; acl?: AclTools } = {}): SaveOverResult {
  const current = nothingAt(storePath) ? null : readStore(storePath);
  // The caller's loader has read this file a moment ago. A slip that came into it since is not said in the parser's words: they quote what stands round it.
  let was: Partial<Store> = {};
  try { if (current !== null) was = parseJson(current.toString('utf8')) as Store; } catch {
    throw new StoreMigrationError('STORE_UNREADABLE', `${maskPath(storePath)} is not valid JSON, so nothing was saved over it`, { ofStore: true, reason: 'not-json' });
  }
  const before = was.instances ?? {};
  const signIn = (entry: Store['instances'][string] | undefined): string => JSON.stringify([entry?.url, entry?.auth]);
  const gone = Object.keys(before).filter((label) => !Object.hasOwn(store.instances, label));
  const lost = gone.length > 0 || Object.keys(before).some((label) => signIn(before[label]) !== signIn(store.instances[label]));
  const rights = (entry: Store['instances'][string]): string => JSON.stringify([entry.preset, entry.prodWriteAck === true, ...FLAG_NAMES.map((f) => entry.flags?.[f] ?? null)]);
  const other = Object.keys(before).filter((label) => store.instances[label] && rights(before[label]!) !== rights(store.instances[label]!));
  const setBack = [...(other.length > 0 ? [`the permissions of ${other.join(', ')}`] : []),
    ...(was.defaultInstance && was.defaultInstance !== store.defaultInstance ? [`the default instance (it was ${was.defaultInstance})`] : [])];
  const copy = current !== null && lost ? keepCopy(storePath, current, now, acl) : null;
  const written = replaceStore(storePath, store, acl, current, copy);
  return { acl: written, gone, setBack, ...(copy ? { kept: copy.path, ...(copy.open === undefined ? {} : { keptOpen: copy.open }) } : {}) };
}
