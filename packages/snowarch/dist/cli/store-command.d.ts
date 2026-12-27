import type { AclTools } from '../store/acl.js';
import { STORE_SUB_COMMANDS, storeSubCommandList, type StoreSubCommand } from './help-tables.js';
import { type Migration } from '../store/migrations/index.js';
export interface StoreIo {
    write(text: string): void;
    error(text: string): void;
    ask(prompt: string): Promise<string>;
    /** ARC-09-C316 — `process.platform` when absent. A test says Windows from a mac, as `deps.platform` does for the instance commands. */
    platform?: NodeJS.Platform;
    /** The environment the launcher is spelled for (`cliSpelling` reads a Git Bash shell from it); `process.env` when absent. */
    env?: NodeJS.ProcessEnv;
    /** The Windows lock tools; the real ones for this process when absent, as `deps.acl` of the instance commands (ARC-09-C323). */
    acl?: AclTools;
}
export declare const defaultStoreIo: () => StoreIo;
export declare const NOTHING_CHANGED = "store: nothing changed";
export { STORE_SUB_COMMANDS, storeSubCommandList };
export type { StoreSubCommand };
export declare function storeHelp(): string;
/**
 * `chain` is the same seam `migrateStore` exposes, passed through rather than re-invented.
 *
 * The shipped registry is empty at v1, so without it the plan screen, the `n` path and `--yes`
 * would have no migration to be about and AC 5 would be asserted against a program that took the
 * "nothing to do" branch every time. A test supplying its own chain exercises the real code with
 * a real pending migration; production passes nothing and gets `MIGRATIONS`.
 */
export declare function runStoreMigrate(argv: readonly string[], io?: StoreIo, chain?: {
    migrations?: readonly Migration[];
    current?: number;
}): Promise<number>;
/**
 * The backups, newest first: beside the store, and beside each place where one was looked for before it was found. A store that is gone is the
 * moment the backups are for, and the command used to answer it with "run instance add first".
 */
export declare function runStoreBackups(io?: StoreIo): number;
/** What `store restore` says before it asks. Exported so that the user guide's screen is held to it, not to a copy of it. */
export declare const restorePlan: (file: string, size: number | string, path: string, replaces: boolean, copy?: string) => string;
/** What it says when it is done. The copy holds passwords, and people make copies in a hurry: so it says that, and who deletes it. */
export declare const restoreDone: (version: number, file: string, kept?: string) => string;
/**
 * ARC-07-C31 slice 3 — the spelling is resolved ONCE at the top of this command and threaded, the
 * shape `runDocs` uses in the engine: a command is the boundary where reading the process is right,
 * and resolving it once means three lines below cannot render three different shells in one run.
 */
export declare function runStoreRestore(argv: readonly string[], io?: StoreIo): Promise<number>;
export declare function runStore(args: readonly string[], io?: StoreIo): Promise<number>;
