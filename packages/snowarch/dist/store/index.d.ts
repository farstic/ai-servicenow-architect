import { type AclTools, type Exposure } from './acl.js';
import { type Store, type StoreError } from './schema.js';
import { takeAway } from '../utils/take-away.js';
export * from './paths.js';
export * from './icloud.js';
export * from './schema.js';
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
export declare function checkFileModes(path: string): {
    error?: StoreError;
    warning?: string;
};
/**
 * ARC-09-C376 — a word about the file that `SNOW_ENV_FILE` names when others can read it, or null. It holds the same password as the store, but it is a
 * warning and no refusal: without its variables the session would stand on the store's instance and nothing would say so, and a secret mounted into
 * a container often has the mode 0644.
 */
export declare function envFileWarning(path: string | undefined): string | null;
export declare function loadStore(path: string): {
    store: Store;
    warning?: string;
} | {
    error: StoreError;
};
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
export type StoreForWrite = {
    state: 'new';
    store: Store;
} | {
    state: 'loaded';
    store: Store;
    warning?: string;
} | {
    state: 'refused';
    error: StoreError;
};
export declare function openStoreForWrite(path: string): StoreForWrite;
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
export declare const CREDENTIAL_KEYS: readonly string[];
/**
 * ARC-07-C31 slice 3 — RENDERED INTO CHAT, AND STILL THE OPERATOR'S OWN SHELL.
 *
 * This sentence leaves as a `ServiceNowError` and reaches the MCP client, which is Claude, which
 * renders it into a conversation rather than into a terminal. That invites the conclusion that no
 * shell is involved and the spelling does not matter. It is the wrong conclusion: the operator reads
 * it and types it on the machine THIS SERVER IS RUNNING ON, so `cliSpelling()` is the right source.
 */
/** One caller, `line 144` below, so a default is within the rule and named. */
export declare class CredentialPatchRefused extends Error {
    constructor(key: string, cli?: string);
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
export declare function updateInstance(path: string, label: string, patch: Record<string, unknown>): {
    store: Store;
} | {
    error: StoreError;
} | {
    unknownInstance: string;
};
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
export type StoreAclOutcome = {
    state: 'not-windows';
} | {
    state: 'untouched';
} | {
    state: 'created';
} | {
    state: 'private';
} | {
    state: 'locked';
    was: Exposure | null;
} | {
    state: 'failed';
    reason: string;
};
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
export interface SaveStoreResult {
    acl: StoreAclOutcome;
}
/** For a file that may hold the saved passwords; its caller says so when it is still there (ARC-09-C323). */
export { takeAway };
/** What is said of such a file that is still there. */
export declare const stillThere: (file: string) => string;
/**
 * A save that the system refused (ARC-09-C392). The system's own error, with its absolute path, went through every command to the terminal as a stack trace.
 * `code` is that of what failed first; `sentence` and `advice` are for the commands.
 */
export declare class StoreNotWritten extends Error {
    readonly code: string;
    constructor(cause: unknown, more?: string);
    /** One sentence for the user. A rename that is refused on Windows for a second and more is another program that has the file open. */
    sentence(platform: NodeJS.Platform): string;
    /** What to do, for the words "…, then run this again": "that program" only where the sentence above named one. */
    advice(platform: NodeJS.Platform): string;
}
/** A save that failed and could not take its own new file away: `left` is the sentence that names it. */
export declare class StoreFileLeft extends StoreNotWritten {
    readonly left: string;
    constructor(cause: unknown, file: string);
}
export declare function saveStore(at: string, store: Store, options?: SaveStoreOptions): SaveStoreResult;
