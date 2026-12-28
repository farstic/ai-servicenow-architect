// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * What is said when the store is there and does not load (ARC-09-C307, ARC-09-C316), from code that cannot import the store.
 *
 * A command that will not go on over such a store prints two lines. The FIRST is the loader's own sentence and its code. The SECOND says what to
 * do for THAT class, and this module is where its words are, for the commands (`storeRefusalLine2`) and for the installer (`storeRefusalWords`):
 *
 *   a file that is not JSON         restore a backup if one is listed (`store migrate`, `store restore` and an installer run with `--instance-file` write them), else move the file aside and add the instances again
 *   a file this account cannot read  give this account read access; a backup is not the fix, and Windows is told no POSIX command
 *   a link to a place that is gone   connect the drive or repair the link; nobody is told to start an empty store in its place (ARC-09-C323)
 *   a read that failed otherwise     look at what is at the path (a folder): a chmod there would do harm
 *   a wrong shape                    correct the field the first line names, restore a backup if one is listed, or move the file aside
 *   a mode that is too open          the chmod, which the first line holds
 *   a schema from a newer release    upgrade
 *   a schema from an older release   store migrate, which keeps a backup
 *
 * STORE_UNREADABLE is two problems with two remedies, and the loader says which in a field of its error (`reason`, and `errno` for a failed read),
 * so nothing here matches a sentence. A caller that does not say gets the remedy this code has always had for a file that is not JSON.
 *
 * B06, the bootstrap's instance step, starts the instance wizard or reads an instance file, and both write the store. A store that is there
 * and does not load used to read as "no default instance" to it, and the wizard's save replaced the file. The step asks the server's own
 * loader now, and this is where it finds its words, for two reasons that are the reasons `label.ts` gives:
 *
 *   NO ZOD. `index.ts` validates through a schema, and the schema package only exists after B04's `npm ci`. The step also answers in a
 *   design-only checkout that has a store (a schema from the future is a warning there), where nothing was installed, so the words come from
 *   a module that imports nothing at all, and a test pins that.
 *
 *   THE NAMES ARE THE PACKAGE'S. The engine's tools may not hold an error code's name as a literal (`tests/contract/no-literals.test.mjs`):
 *   a name typed into a tool is a second list, and drifts. The step takes the code from here, and the sentences about it.
 *
 * The sentences carry no content of the file and no absolute path: the step's answer is written to `.local/logs`.
 */

/**
 * The store's code for a schema from a release ahead of this one. The step reads the version out of the file itself (it has no schema to ask)
 * and says it in its own words, but the name of the error is the package's to give.
 */
export const NEWER_STORE_CODE = 'STORE_SCHEMA_NEWER';

/**
 * Why a store could not be used, where its code alone does not say (ARC-09-C316): STORE_UNREADABLE is a text that is not JSON (`not-json`) or a
 * file that could not be read (`cannot-read`, with the system's error code); `no-migration` is `store migrate` meeting a store older than the
 * build with no migration for it (a chain with a gap: no shipped build has one).
 */
export type StoreRefusalReason = 'not-json' | 'cannot-read' | 'no-migration';

/** What a caller of `storeRefusalWords` knows of the error beside its code: all optional, and all of it carried by the loader's error. */
export interface StoreRefusalDetail {
  reason?: StoreRefusalReason | undefined;
  /** The system's error code of a failed read (`EACCES`). */
  errno?: string | undefined;
  /** `process.platform`, or what a test says it is: Windows is told no POSIX command. */
  platform?: string | undefined;
  /** What to run when it is repaired, as a clause. The installer's step when absent; the doctor names itself. */
  again?: string | undefined;
  /** Claude Code started the command (`CLAUDECODE`): with its sandbox on, a rule that keeps the store from Claude keeps it from the command too (ARC-09-C372). */
  inClaude?: boolean | undefined;
}

/** The part of an error that decides the second line. */
export interface StoreRefusalInput {
  code: string;
  reason?: StoreRefusalReason | undefined;
  errno?: string | undefined;
}

/**
 * A command's own word for "it did not do what it was for", which its second line begins with: `Nothing saved` (it would have saved), `Nothing imported`,
 * `Nothing listed` for `list`, which never changes anything, and `Nothing changed` for `test`, `store migrate` and `store restore`.
 */
export type StoreRefusalNothing = 'Nothing saved' | 'Nothing imported' | 'Nothing changed' | 'Nothing listed';

export interface StoreRefusalOptions {
  /** The store as a message shows it (masked: never an absolute path under a home folder). */
  shown: string;
  nothing: StoreRefusalNothing;
  /** The launcher as this platform spells it. */
  cli: string;
  /** `process.platform`, or what a test says it is. */
  platform: string;
  /** Where to run the chmod, as a clause: `from the checkout run chmod 600 .local/instances.json`. */
  chmod: string;
  /** As in `StoreRefusalDetail`. */
  inClaude?: boolean | undefined;
}

export interface StoreRefusalWords {
  /** The store's own error, as the step names it. */
  code: string;
  /** What is wrong with the file, to follow its name: `cannot be read as JSON` (not JSON, or a code this does not know), `cannot be read` (a read that failed: permissions, a folder at the path). */
  what: string;
  /** What to do, in the step's own style (a clause, no full stop). */
  remedy: string;
}

/** The errors of a failed read that are about permissions: the only ones a chmod or an access grant can answer. */
const PERMISSION_ERRNOS: ReadonlySet<string> = new Set(['EACCES', 'EPERM']);

type Kind = 'not-json' | 'permission' | 'link-to-nowhere' | 'other-read' | 'invalid' | 'too-open' | 'newer' | 'outdated' | 'no-migration' | 'unknown';

function kindOf(code: string, reason: StoreRefusalReason | undefined, errno: string | undefined): Kind {
  switch (code) {
    case 'STORE_UNREADABLE':
      // A read that failed with no errno carried (a caller that predates the field) is told the permissions remedy: it is what a failed read nearly always is.
      if (reason === 'cannot-read') {
        if (errno === undefined || PERMISSION_ERRNOS.has(errno)) return 'permission';
        // A path with nothing at it is "not found" before anybody reads it (`standsAt`), so a read that ends in ENOENT is a link that leads nowhere.
        return errno === 'ENOENT' ? 'link-to-nowhere' : 'other-read';
      }
      return 'not-json';
    case 'STORE_SCHEMA_INVALID': return 'invalid';
    case 'STORE_PERMISSIONS_TOO_OPEN': return 'too-open';
    case NEWER_STORE_CODE: return 'newer';
    case 'STORE_SCHEMA_OUTDATED': return reason === 'no-migration' ? 'no-migration' : 'outdated';
    default: return 'unknown';
  }
}

/** Said by both, after the "it, or" that each begins with: the link is the store's own, or that of a folder such as `.local`. */
const LINK_TO_NOWHERE = 'a folder on the way to it, is a link to a place that is not there now: connect the drive or repair the link';

/**
 * The SECOND line a command prints when it refuses a store that is there and does not load: its own word (`Nothing saved`), what happened to the
 * file, and what to do for this class. `error` is the loader's, and `o.chmod` is the caller's own rendering of where to run the command (it knows
 * the path: this module imports nothing).
 */
export function storeRefusalLine2(error: StoreRefusalInput, o: StoreRefusalOptions): string {
  const { shown, nothing, cli, platform, chmod } = o;
  const kept = `${shown} may hold saved passwords, so it was left as it is.`;
  const restore = `restore a backup if ${cli} store backups lists one (${cli} store restore with its file name)`;
  const addAgain = `add the instances again with ${cli} instance add`;
  switch (kindOf(error.code, error.reason, error.errno)) {
    case 'not-json':
      return `${nothing}: ${kept} If ${cli} store backups lists a backup, run ${cli} store restore with its file name `
        + `(${cli} store migrate, store restore and an installer run with --instance-file write them, so there may be none). If it lists none, move the file aside, which starts an empty store, and ${addAgain}.`;
    case 'permission':
      if (o.inClaude) {
        return `${nothing}: ${kept} Claude Code started this command, and its sandbox may keep the file closed: run the command in your own terminal. `
          + 'If it is refused there too, that message says what to do.';
      }
      return platform === 'win32'
        ? `${nothing}: ${kept} This account cannot read it: give this account read access to the file, or ask the account that owns it or an administrator to do so. A backup is not the fix.`
        : `${nothing}: ${kept} This account cannot read it: ${chmod} as the account that owns the file; `
          + 'if another account owns it, ask that account or an administrator to change the owner or the mode. A backup is not the fix.';
    case 'link-to-nowhere':
      return `${nothing}: ${kept} It, or ${LINK_TO_NOWHERE}, then run this again.`;
    case 'other-read':
      return `${nothing}: ${kept} The system could not read it (${error.errno}), so it is not a permissions problem: `
        + `look at what is at that path, move it aside, which starts an empty store, and ${addAgain}.`;
    case 'invalid':
      return `${nothing}: ${kept} The first line names the field that is wrong: correct it in the file yourself, in an editor and not through Claude, or ${restore}, or move the file aside and ${addAgain}.`;
    case 'no-migration':
      return `${nothing}: ${kept} This build has no migration for it: ${restore}, or move the file aside and ${addAgain}.`;
    case 'too-open':
      return `${nothing}: the store was left as it is. Run that command, then run this again.`;
    case 'newer':
      return `${nothing}: the store was left as it is. Run ${cli} upgrade, then run this again.`;
    case 'outdated':
      return `${nothing}: the store was left as it is. Run ${cli} store migrate, which keeps a backup, then run this again.`;
    default:
      return `${nothing}: the store was left as it is.`;
  }
}

/**
 * The words for one of the store's errors, for the installer and for the doctor's SV-02. `cli` is the launcher as this platform spells it and `file` the store as the step
 * shows it (`.local/instances.json`, relative: an absolute path names the account). A code this does not know is spoken of as a file that cannot
 * be read. Each remedy ends in how to run the step again, and has no full stop.
 */
export function storeRefusalWords(code: string, cli: string, file: string, detail: StoreRefusalDetail = {}): StoreRefusalWords {
  const again = detail.again ?? `run ${cli} mode live again`;
  const restore = `restore a backup if ${cli} store backups lists one (${cli} store restore with its file name)`;
  const notJson = `if ${cli} store backups lists a backup, run ${cli} store restore with its file name (${cli} store migrate, store restore and an installer run with --instance-file write them, so there may be none) and ${again}; `
    + `if it lists none, move the file aside, which starts an empty store, and ${again}`;
  switch (kindOf(code, detail.reason, detail.errno)) {
    case 'permission':
      if (detail.inClaude) {
        return { code: 'STORE_UNREADABLE', what: 'cannot be read',
          remedy: 'run it in your own terminal: Claude Code started it, and its sandbox may keep the file closed' };
      }
      return { code: 'STORE_UNREADABLE', what: 'cannot be read', remedy: detail.platform === 'win32'
        ? `give this account read access to the file, or ask the account that owns it or an administrator to do so, then ${again}; a backup is not the fix`
        : `give this account read access: run chmod 600 ${file} (from the checkout) as the account that owns the file, or ask that account or an administrator `
          + `to change the owner or the mode, then ${again}; a backup is not the fix` };
    case 'link-to-nowhere':
      return { code: 'STORE_UNREADABLE', what: 'cannot be read', remedy: `it, or ${LINK_TO_NOWHERE}, then ${again}` };
    case 'other-read':
      return { code: 'STORE_UNREADABLE', what: 'cannot be read', remedy: `the system could not read it (${detail.errno}), so it is not a permissions problem: `
        + `look at what is at that path, move it aside, which starts an empty store, and ${again}` };
    case 'invalid':
      return { code: 'STORE_SCHEMA_INVALID', what: 'is not a store this release understands',
        remedy: `run ${cli} instance list, which names the field that is wrong, then correct it in the file yourself, in an editor and not through Claude, or ${restore}, or move the file aside, and ${again}` };
    case 'too-open':
      return { code: 'STORE_PERMISSIONS_TOO_OPEN', what: 'can be read by other accounts', remedy: `run chmod 600 ${file} (from the checkout), then ${again}` };
    case 'newer':
      return { code: NEWER_STORE_CODE, what: 'was written by a newer release than this one', remedy: `run ${cli} upgrade, then ${again}` };
    case 'outdated':
    case 'no-migration':
      return { code: 'STORE_SCHEMA_OUTDATED', what: 'was written by an older release than this one', remedy: `run ${cli} store migrate, which keeps a backup, then ${again}` };
    default:
      // `not-json`, and a code this does not know: spoken of as a file that cannot be read, with the remedy this code has always had
      return { code: 'STORE_UNREADABLE', what: 'cannot be read as JSON', remedy: notJson };
  }
}
