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
 *   was taken. Restoring is `store restore`, not a rescue operation.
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
import { chmodSync, copyFileSync, existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { STORE_VERSION, type Store, type StoreError } from '../schema.js';
import { maskPath } from '../paths.js';
import { errnoName, saveStore } from '../index.js';
import type { StoreRefusalReason } from '../refusal.js';

const isWindows = process.platform === 'win32';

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

/** `instances.json.bak-20261001T101500Z` — sorts chronologically, and says what it is. */
export function backupName(at: Date): string {
  return `instances.json.bak-${at.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}`;
}

export interface MigrateResult {
  migrated: boolean;
  from: number;
  to: number;
  backup?: string;
  /** The `describe` line of each migration that ran, or would run under `--dry-run`. */
  steps: string[];
  dryRun?: boolean;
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
  now = () => new Date(), cli,
}: {
  backup?: boolean; dryRun?: boolean; migrations?: readonly Migration[];
  current?: number; now?: () => Date; cli: string;
  // NO `= {}` DEFAULT FOR THE BAG ANY MORE, and the type checker is right to insist: with `cli`
  // required, `migrateStore(path)` would be a call with no spelling at all. Every caller passes a
  // bag now, which is one more place the process cannot leak in behind a caller that knows better.
}): MigrateResult {
  const shown = maskPath(path);
  if (!existsSync(path)) {
    throw new StoreMigrationError('STORE_NOT_FOUND', `store not found: ${shown}`);
  }

  // ARC-09-C316 — a store this account cannot read goes through the loader's error: its code, the loader's sentence (`<path> cannot be read (EACCES)`)
  // and its errno, which the command's second line is chosen by. This read used to be outside the `try`, and a failed one printed the system's own
  // sentence, `EACCES: EACCES: permission denied, open '<absolute path>'`, with the account's folder in it and no remedy.
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (e) {
    throw new StoreMigrationError('STORE_UNREADABLE', `${shown} cannot be read (${errnoName(e)})`,
      { ofStore: true, reason: 'cannot-read', errno: errnoName(e) });
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    // The parse error's own message is not repeated: it names an offset, which sends a reader
    // into a credential file with an editor. The remedy is a backup, and `store backups` lists them.
    throw new StoreMigrationError('STORE_UNREADABLE',
      `${shown} is not valid JSON — restore a backup (${cli} store backups)`, { ofStore: true, reason: 'not-json' });
  }
  const from = (raw as { version?: unknown } | null)?.version;
  if (typeof from !== 'number' || !Number.isInteger(from) || from < 1) {
    throw new StoreMigrationError('STORE_SCHEMA_INVALID',
      `${shown}: version must be a positive integer, not ${JSON.stringify(from)}`, { ofStore: true });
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

  let backupPath: string | undefined;
  if (backup) {
    backupPath = join(dirname(path), backupName(now()));
    // `copyFileSync`, so the backup is the input's BYTES — not a re-serialisation of the parsed
    // object, which would silently reformat (and quietly "fix") the very file kept for rescue.
    copyFileSync(path, backupPath);
    if (!isWindows) chmodSync(backupPath, 0o600);
  }

  const before = deepFreeze(JSON.parse(text) as VersionedStore);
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

  saveStore(path, state as unknown as Store);
  return { migrated: true, from, to: current, steps, ...(backupPath ? { backup: backupPath } : {}) };
}

/** `instances.json.bak-*` beside the store, newest first. */
export function listBackups(storePath: string): { path: string; size: number; at: Date }[] {
  const dir = dirname(storePath);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.startsWith('instances.json.bak-'))
    .map((f) => {
      const p = join(dir, f);
      const s = statSync(p);
      return { path: p, size: s.size, at: s.mtime };
    })
    .sort((a, b) => b.at.getTime() - a.at.getTime());
}

/**
 * Put a backup back, atomically and 0600.
 *
 * It is PARSED first: a backup that is not a valid store is not a rescue, and discovering that
 * after overwriting the current file would leave a user with two broken copies.
 */
export function restoreBackup(storePath: string, backupPath: string): { version: number } {
  if (!existsSync(backupPath)) {
    throw new StoreMigrationError('STORE_NOT_FOUND', `backup not found: ${maskPath(backupPath)}`);
  }
  let raw: VersionedStore;
  try {
    raw = JSON.parse(readFileSync(backupPath, 'utf8')) as VersionedStore;
  } catch {
    throw new StoreMigrationError('STORE_UNREADABLE',
      `${maskPath(backupPath)} is not valid JSON — it cannot be restored`);
  }
  saveStore(storePath, raw as unknown as Store);
  return { version: typeof raw.version === 'number' ? raw.version : 0 };
}
