import { type AclTools } from '../acl.js';
import { type Store, type StoreError } from '../schema.js';
import { type StoreAclOutcome } from '../index.js';
import type { StoreRefusalReason } from '../refusal.js';
/**
 * The version this build reads and writes.
 *
 * ONE constant, defined in `schema.ts` where the shape it describes lives, and re-exported under
 * the name the migration framework thinks in. Two constants would be the classic version of this
 * bug: the schema accepts 1, the migrator believes the target is 2, and a store that satisfies
 * neither is written by a program that believes it succeeded.
 */
export declare const CURRENT_SCHEMA_VERSION = 1;
/** A store as it was at some version — shapeless here on purpose; only `version` is load-bearing. */
export type VersionedStore = {
    version: number;
} & Record<string, unknown>;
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
export declare const MIGRATIONS: Migration[];
/** The oldest store that has ever existed. Asserted of the SHIPPED chain, not of every chain. */
export declare const SHIPPED_CHAIN_STARTS_AT = 1;
export declare class StoreMigrationError extends Error {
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
    constructor(code: StoreMigrationError['code'], message: string, about?: {
        ofStore?: boolean;
        reason?: StoreRefusalReason;
        errno?: string;
    });
}
/**
 * Something could not be WRITTEN: the copy that comes before a migration or a restore, or the store after it (ARC-09-C323). The message is the
 * command's to print as it is: it holds the system's code and no more of the system's sentence, which carries the path, unmasked.
 */
export declare class StoreWriteError extends Error {
    /** What to do, in the words of the save that failed (`StoreNotWritten`); absent when what failed was not the save. */
    readonly advice?: (platform: NodeJS.Platform) => string;
    constructor(message: string, cause?: unknown);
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
export declare function checkRegistry(migrations?: readonly Migration[], current?: number): string[];
/**
 * The credential invariant, as a comparison rather than a promise.
 *
 * Every instance's `auth` subtree — method, username, password, client id and secret — must be
 * deep-equal before and after. Compared by serialisation because that is what "the same bytes end
 * up in the file" means, and the VALUES never appear in the failure message: a test that printed
 * the diff would print the password it was protecting.
 */
export declare function authUnchanged(before: VersionedStore, after: VersionedStore): string[];
/** `instances.json.bak-20261001T101500Z` — named after the file it is a copy of, sorts chronologically, and says what it is. */
export declare function backupName(at: Date, file?: string): string;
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
export declare function migrateStore(path: string, { backup, dryRun, migrations, current, now, acl, cli, }: {
    backup?: boolean;
    dryRun?: boolean;
    migrations?: readonly Migration[];
    current?: number;
    now?: () => Date;
    acl?: AclTools;
    cli: string;
}): MigrateResult;
/**
 * The files whose copies belong to the store at this path (ARC-09-C323): the one at the path, and the one that a link there leads to, whether that file is
 * still there or not. The folder of the second can hold the stores of several clients, so a copy is known by the name of its file and never by its folder
 * alone.
 */
export declare function storeFiles(storePath: string): string[];
/** The copies of one of these files, `<its name>.bak-*` beside it, newest first. A folder that cannot be looked at throws: nobody knows that it holds none. */
export declare function listBackups(file: string): {
    path: string;
    size: number;
    at: Date;
}[];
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
export declare function restoreBackup(storePath: string, backupPath: string, { dryRun, now, acl }?: {
    dryRun?: boolean;
    now?: () => Date;
    acl?: AclTools;
}): RestoreResult;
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
export declare function saveOver(storePath: string, store: Store, { now, acl }?: {
    now?: () => Date;
    acl?: AclTools;
}): SaveOverResult;
