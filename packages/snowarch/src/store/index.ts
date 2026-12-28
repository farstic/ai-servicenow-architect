// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * Reading and writing the store. The server only ever reads; the wizard (ARC-07) and the
 * doctor's `--fix` (ARC-08) are the writers, through `saveStore` here.
 */
import {
  chmodSync, closeSync, existsSync, fsyncSync, openSync, readFileSync,
  rmSync, statSync, writeFileSync,
} from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { isProductFolder, makePrivateDir, realAclTools, type AclTools, type EnsureResult, type Exposure } from './acl.js';
import { parseStore, STORE_VERSION, type Store, type StoreError } from './schema.js';
import { errnoName, maskPath, pathToGiveBack, realStorePath, shellRemedy, standsAt } from './paths.js';
import { cliSpelling } from '../cli/tty.js';
import { IN_USE, parseJson, renameOver, TRIES, waitAfter } from '../utils/files.js';

export * from './paths.js';
export * from './icloud.js';
export * from './schema.js';

const isWindows = process.platform === 'win32';

/**
 * POSIX mode check.
 *
 * THE FILE is what holds the password, so any group or world bit on it is a refusal.
 *
 * THE DIRECTORY is a different risk, and the first version of this got it wrong: it
 * refused on any `0o077` directory bit, which rejects a 0600 store sitting in an ordinary
 * 0755 folder — and `/tmp`, which is 1777, and is the path the story's own criterion 1
 * uses. A 0600 file is unreadable whatever its directory. What a directory bit actually
 * buys an attacker is group/world WRITE: the ability to replace the file or plant a
 * symlink in its place. So:
 *
 *   - group/world WRITE on the directory, without the sticky bit → REFUSE. Sticky (1777,
 *     as on /tmp) means only the owner can unlink or rename another user's entry, which
 *     removes exactly that attack.
 *   - any other group/world bit on the directory → WARN and load. Worth telling someone
 *     about; not worth refusing a correctly protected file over.
 *
 * Every path in the message is masked at construction: `maskPath` for the prose, and
 * `shellRemedy` for the `Run:` clause so the remedy is pasteable AND carries no absolute
 * path — checkout-relative inside the checkout, `~` under HOME, as given elsewhere.
 * Masking a whole sentence afterwards misses every occurrence but the first, which is how
 * the raw home directory used to reach the log; and masking only to `~` left an absolute
 * path whenever the checkout was not under HOME.
 *
 * Skipped entirely on Windows, where permissions are ACL-inherited and the POSIX mode bits
 * Node reports are synthetic (01 §13).
 */
export function checkFileModes(path: string): { error?: StoreError; warning?: string } {
  if (isWindows || !existsSync(path)) return {};

  const fileMode = statSync(path).mode & 0o777;
  const dir = dirname(path);
  const dirStat = existsSync(dir) ? statSync(dir) : null;
  const dirMode = dirStat ? dirStat.mode & 0o777 : 0;
  const sticky = dirStat ? (dirStat.mode & 0o1000) !== 0 : false;

  const oct = (m: number) => m.toString(8).padStart(4, '0');
  const shown = maskPath(path);

  if ((fileMode & 0o077) !== 0) {
    return { error: { code: 'STORE_PERMISSIONS_TOO_OPEN',
      message: `Refusing to load ${shown}: file mode ${oct(fileMode)} is group/world-readable. `
        + shellRemedy('chmod 600', path) } };
  }

  const dirWritable = (dirMode & 0o022) !== 0;
  if (dirWritable && !sticky) {
    return { error: { code: 'STORE_PERMISSIONS_TOO_OPEN',
      message: `Refusing to load ${shown}: directory mode ${oct(dirMode)} is group/world-writable `
        + `without the sticky bit, so the file can be replaced. ${shellRemedy('chmod 700', dir)}` } };
  }

  if ((dirMode & 0o077) !== 0) {
    return { warning: `store directory ${maskPath(dir)} is mode ${oct(dirMode)}`
      + `${sticky ? ' (sticky)' : ''}; the file itself is ${oct(fileMode)}. `
      + `Consider — ${shellRemedy('chmod 700', dir).replace(/^Run(, from the checkout)?: /, (m) => (m.includes('checkout') ? 'from the checkout: ' : ''))}` };
  }

  return {};
}

/**
 * ARC-09-C376 — a word about the file that `SNOW_ENV_FILE` names when others can read it, or null. It holds the same password as the store, but it is a
 * warning and no refusal: without its variables the session would stand on the store's instance and nothing would say so, and a secret mounted into
 * a container often has the mode 0644.
 */
export function envFileWarning(path: string | undefined): string | null {
  if (isWindows || !path || !existsSync(path)) return null;
  const mode = statSync(path).mode & 0o777;
  return (mode & 0o077) === 0 ? null
    : `the file that SNOW_ENV_FILE names has the mode ${mode.toString(8).padStart(4, '0')}, so other accounts on this computer may read the password in it. `
      + shellRemedy('chmod 600', path);
}

/** STORE_UNREADABLE for a store that is somewhere and could not be read: the path, masked, and the system's code. */
const cannotRead = (path: string, errno: string): { error: StoreError } => (
  { error: { code: 'STORE_UNREADABLE', message: `${maskPath(path)} cannot be read (${errno})`, reason: 'cannot-read', errno } });

export function loadStore(path: string): { store: Store; warning?: string } | { error: StoreError } {
  // Not found is only a path with nothing at it. A link that points nowhere and a folder that may not be searched are a store that cannot be
  // seen, and "not found" sent the reader to make a new one (ARC-09-C323; the writers' rule since ARC-09-C307).
  const at = standsAt(path);
  if (at.state === 'missing') {
    return { error: { code: 'STORE_NOT_FOUND', message: `store not found: ${maskPath(path)}` } };
  }
  if (at.state === 'unreachable') return cannotRead(path, at.errno);
  const modes = checkFileModes(path);
  if (modes.error) return { error: modes.error };

  // TWO TRIES, and CONTENT-FREE MESSAGES (ARC-09-C307, the architect's ruling of 2026-11-22). This file holds passwords. V8's own parse message
  // quotes the first characters of the text it could not parse, and the errno message carries the absolute path, unmasked: either one, printed,
  // is a secret or an account name in a terminal, a log or a ticket. So the message says which of the two failed and no more, in the words
  // `store migrate` already uses: `<path> is not valid JSON`, and `<path> cannot be read (EACCES)`.
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (e) {
    return cannotRead(path, errnoName(e));
  }
  let raw: unknown;
  try {
    raw = parseJson(text);
  } catch {
    return { error: { code: 'STORE_UNREADABLE', message: `${maskPath(path)} is not valid JSON`, reason: 'not-json' } };
  }
  const parsed = parseStore(raw);
  if ('error' in parsed) {
    return { error: { ...parsed.error, message: `${maskPath(path)}: ${parsed.error.message}` } };
  }
  // The stored flags are returned AS WRITTEN, not completed.
  //
  // ARC-04-S02 completed them here ("absent means false, normalise once"), which was true
  // for gating and wrong for everything else: it destroys the difference between a store
  // that OMITS `flags` and one that declares all six as "false". ARC-04-S03 needs that
  // difference — a preset instance with no flags key must not be reported as disagreeing
  // with its own preset. Completion now happens at the point of use, in `expandPreset`,
  // which is where "absent means false" is actually the question being asked.
  return modes.warning ? { store: parsed.store, warning: modes.warning } : parsed;
}

/**
 * What a writer starts from (ARC-09-C307):
 *
 *   new      nothing is at the path, so a new store is the right start; the write makes the folder if it must
 *   loaded   the store, as the loader reads it
 *   refused  something IS at the path and it did not load, with the loader's own error; a writer says so and stops
 *
 * THE DEFECT THIS NAMES. `instance add`, `instance add --replace`, the 1.x import and the installer each called `loadStore` and took ANY error
 * for "there is no store yet": a file with a typo in it, a file at the wrong mode, a file a newer build wrote, a file the account could not
 * read. They built a store of one instance and saved it over the file, with no backup: every saved instance and its password, gone. The loader
 * answers an error for a reader's sake, and a reader should stop; a writer that goes on destroys what the reader could not see.
 *
 * Only a path that is NOT THERE is nothing (`standsAt`): a link that points nowhere, a folder that cannot be searched, a path that runs through a
 * file are all somebody's store that cannot be seen, and the loader refuses them.
 *
 * The one writer that replaces a store that did not load is `store restore`: the user names the backup and answers Proceed?, and what stood there
 * is kept beside it (ARC-09-C323).
 */
export type StoreForWrite =
  | { state: 'new'; store: Store }
  | { state: 'loaded'; store: Store; warning?: string }
  | { state: 'refused'; error: StoreError };

export function openStoreForWrite(path: string): StoreForWrite {
  if (standsAt(path).state === 'missing') return { state: 'new', store: { version: STORE_VERSION, instances: {} } as Store };
  const loaded = loadStore(path);
  if ('store' in loaded) return { state: 'loaded', store: loaded.store, ...(loaded.warning ? { warning: loaded.warning } : {}) };
  return { state: 'refused', error: loaded.error };
}

/**
 * Atomic write: temp file in the same directory, fsync, rename over the target.
 *
 * Same directory because rename is only atomic within a filesystem. fsync before rename
 * because a rename can land before the data does, leaving a valid name over a truncated
 * file after a crash. `renameSync` replaces an existing file on Windows too — the
 * windows-latest cell in tests/store/atomic.test.ts is what proves that here rather than
 * on the documentation's word.
 */
/** Keys a caller may never patch through `updateInstance`. Credentials are set, not edited. */
export const CREDENTIAL_KEYS = Object.freeze(['auth', 'password', 'clientSecret', 'clientId']);

/**
 * ARC-07-C31 slice 3 — RENDERED INTO CHAT, AND STILL THE OPERATOR'S OWN SHELL.
 *
 * This sentence leaves as a `ServiceNowError` and reaches the MCP client, which is Claude, which
 * renders it into a conversation rather than into a terminal. That invites the conclusion that no
 * shell is involved and the spelling does not matter. It is the wrong conclusion: the operator reads
 * it and types it on the machine THIS SERVER IS RUNNING ON, so `cliSpelling()` is the right source.
 */
/** One caller, `line 144` below, so a default is within the rule and named. */
export class CredentialPatchRefused extends Error {
  constructor(key: string, cli: string = cliSpelling()) {
    super(`updateInstance refuses a patch containing "${key}" — credentials are written by `
      + `${cli} instance set-credentials, never by a patch`);
    this.name = 'CredentialPatchRefused';
  }
}

/**
 * Change ONE entry's non-credential fields, atomically.
 *
 * Added by ARC-08-S06 for the doctor's `--fix`, which writes the flags a store entry never stated
 * — and which must be unable to touch anything else. That is enforced here rather than promised by
 * the caller: a patch naming `auth`, `password`, `clientSecret` or `clientId` is REFUSED, at any
 * depth, so the whole class of "the fixer had a bug and rewrote a credential" cannot happen through
 * this door. Credentials are written by `instance set-credentials`, which probes before it saves.
 *
 * The write is `saveStore`'s: same temp-file-then-rename, same 0600, same everything the wizard
 * gets. A second writer with its own idea of atomicity is how a store ends up half-written.
 */
export function updateInstance(path: string, label: string, patch: Record<string, unknown>):
{ store: Store } | { error: StoreError } | { unknownInstance: string } {
  for (const key of Object.keys(patch)) {
    if (CREDENTIAL_KEYS.includes(key)) throw new CredentialPatchRefused(key);
  }
  const loaded = loadStore(path);
  if ('error' in loaded) return loaded;
  const entry = loaded.store.instances?.[label];
  // Not a `StoreError`: that type's codes are about the FILE, and "there is no entry called that"
  // is about the request. Widening the file's error vocabulary for it would put a request-shaped
  // code in front of every reader of a store failure.
  if (!entry) return { unknownInstance: label };
  const next: Store = {
    ...loaded.store,
    instances: { ...loaded.store.instances, [label]: { ...entry, ...patch } as typeof entry },
  };
  saveStore(path, next);
  return { store: next };
}

/**
 * What a save did to the permissions of the store, in the words the callers need (ARC-09-C272). Only Windows has any:
 *
 *   not-windows  nothing to do
 *   created      the folder, or the file in a folder that was there, was made here and locked to the account and SYSTEM
 *   private      a credential was being stored and the file and folder were already readable by no one else; nothing was changed
 *   locked       a credential was being stored into what already existed and was open (to `was`); it is private now — said, not silent
 *   untouched    a routine write into what existed, whose permissions were not the product's to change (or could not be read)
 *   failed       a lock was needed and failed; the store IS written, and the reason is here
 */
export type StoreAclOutcome =
  | { state: 'not-windows' }
  | { state: 'untouched' }
  | { state: 'created' }
  | { state: 'private' }
  | { state: 'locked'; was: Exposure | null }
  | { state: 'failed'; reason: string };

export interface SaveStoreOptions {
  /** The lock tools; the real ones for this process when absent. A test supplies its own. */
  acl?: AclTools;
  /**
   * `created` (the default): lock what this call creates, and keep a file that was private private across the replace.
   * `always`: a credential is being stored — make the file, and the folder when it is the product's own, private whatever they were,
   * and report what that changed.
   */
  lock?: 'created' | 'always';
}
export interface SaveStoreResult { acl: StoreAclOutcome }

const SEVERITY = { untouched: 0, 'not-windows': 0, private: 1, created: 2, locked: 3, failed: 4 } as const;
const worst = (a: StoreAclOutcome, b: StoreAclOutcome): StoreAclOutcome => (SEVERITY[b.state] > SEVERITY[a.state] ? b : a);
const fromEnsure = (e: EnsureResult): StoreAclOutcome => (e.state === 'locked' ? { state: 'locked', was: e.was }
  : e.state === 'failed' ? { state: 'failed', reason: e.reason } : { state: 'private' });

/**
 * Take away a file that may hold the saved passwords, and say whether it is gone (ARC-09-C323). A scanner that looks at a file which was just written
 * refuses it for a moment on Windows, so it is tried again, for a second in all. By hand: `rmSync` has a `retryDelay`, but Node 24 cuts it to whole
 * seconds, and 100 ms is no wait at all (measured).
 */
export function takeAway(file: string): boolean {
  for (let n = 1; ; n += 1) {
    try { rmSync(file, { force: true }); return true; } catch { if (n === TRIES) return false; }
    waitAfter(n);
  }
}

/** What is said of such a file that is still there. */
export const stillThere = (file: string): string => `A file that may hold the saved passwords could not be removed: delete ${pathToGiveBack(file)}`;

/**
 * A save that the system refused (ARC-09-C392). The system's own error, with its absolute path, went through every command to the terminal as a stack trace.
 * `code` is that of what failed first, and `advice` is what is most likely the matter, for the commands: '' where nothing better is known.
 */
export class StoreNotWritten extends Error {
  readonly code: string;
  constructor(cause: unknown, more = '') {
    super(`the store could not be written (${errnoName(cause)})${more}`);
    this.name = 'StoreNotWritten';
    this.code = errnoName(cause);
  }
  /** One sentence for the user. A rename that is refused on Windows for a second and more is another program that has the file open. */
  sentence(platform: NodeJS.Platform): string {
    return platform === 'win32' && IN_USE.has(this.code)
      ? `${this.message}. Most likely another program has it open: a virus scanner, a backup, a program that syncs the folder, or an editor.` : `${this.message}.`;
  }
}

/** A save that failed and could not take its own new file away: `left` is the sentence that names it. */
export class StoreFileLeft extends StoreNotWritten {
  readonly left: string;
  constructor(cause: unknown, file: string) {
    super(cause, `. ${stillThere(file)}`);
    this.name = 'StoreFileLeft';
    this.left = stillThere(file);
  }
}

export function saveStore(at: string, store: Store, options: SaveStoreOptions = {}): SaveStoreResult {
  try {
    return writeStore(at, store, options);
  } catch (e) {
    if (e instanceof StoreNotWritten || typeof (e as NodeJS.ErrnoException | null)?.code !== 'string') throw e;
    throw new StoreNotWritten(e);
  }
}

function writeStore(at: string, store: Store, options: SaveStoreOptions): SaveStoreResult {
  const acl = options.acl ?? realAclTools();
  // A store that is a link stays a link: from here on, the path is the file that it leads to (ARC-09-C323).
  const path = realStorePath(at);
  const dir = dirname(path);
  const win = acl.platform === 'win32';
  const fileExisted = existsSync(path);
  // The folder: made as before, and locked when this call made it (the file made in it inherits the lock).
  const made = makePrivateDir(dir, acl);
  let outcome: StoreAclOutcome = win ? { state: 'untouched' } : { state: 'not-windows' };
  if (win && made.created) outcome = made.lock && !made.lock.ok ? { state: 'failed', reason: made.lock.reason } : { state: 'created' };
  // A save REPLACES the file with one made in the folder, so it takes the folder's permissions: a file that was private in an open
  // folder would come out open. Whether it was private is read before the replace, so that the new one can be made private.
  const wasPrivate = win && !made.created && fileExisted && options.lock !== 'always'
    ? (() => { const r = acl.read(path); return r.ok && r.exposure.who.length === 0; })() : false;

  const tmp = join(dir, `.instances.json.tmp-${process.pid}-${randomBytes(6).toString('hex')}`);
  // Made private while it is still EMPTY: it is about to hold every password, and the rename keeps the permissions it has (ARC-09-C323). A routine write
  // into a file that is open leaves it open.
  const lockNew = (): StoreAclOutcome => {
    if (fileExisted && options.lock === 'always') return fromEnsure(acl.ensurePrivate(tmp, { dir: false }));
    if (fileExisted && !wasPrivate) return outcome;
    const l = acl.lock(tmp, { dir: false });
    return l.ok ? { state: fileExisted ? 'private' : 'created' } : { state: 'failed', reason: l.reason };
  };
  const fd = openSync(tmp, 'wx', 0o600);
  try {
    try {
      if (win && !made.created) outcome = worst(outcome, lockNew());
      writeFileSync(fd, `${JSON.stringify(store, null, 2)}\n`);   // all of it: one `writeSync` may take a part of the bytes and say so in a number
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    // The new file is whole and private, and the old one stands until the rename: a try that is repeated writes nothing again (ARC-09-C392).
    renameOver(tmp, path, acl.platform);
  } catch (e) {
    // It holds every password: whatever failed, a full disk above all, it does not stay behind, or it is named (ARC-09-C323).
    if (!takeAway(tmp)) throw new StoreFileLeft(e, tmp);
    throw e;
  }
  if (!isWindows) chmodSync(path, 0o600);

  // And the folder when a credential is being stored and the folder is ours.
  if (win && !made.created && options.lock === 'always' && isProductFolder(dir)) {
    outcome = worst(outcome, fromEnsure(acl.ensurePrivate(dir, { dir: true })));
  }
  return { acl: outcome };
}
