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
}
export declare const defaultStoreIo: () => StoreIo;
export declare const NOTHING_CHANGED = "store: nothing changed";
export { STORE_SUB_COMMANDS, storeSubCommandList };
export type { StoreSubCommand };
export declare function storeHelp(): string;
export declare function runStoreMigrate(argv: readonly string[], io?: StoreIo, chain?: {
    migrations?: readonly Migration[];
    current?: number;
}): Promise<number>;
export declare function runStoreBackups(io?: StoreIo): number;
/**
 * ARC-07-C31 slice 3 — the spelling is resolved ONCE at the top of this command and threaded, the
 * shape `runDocs` uses in the engine: a command is the boundary where reading the process is right,
 * and resolving it once means three lines below cannot render three different shells in one run.
 */
export declare function runStoreRestore(argv: readonly string[], io?: StoreIo): Promise<number>;
export declare function runStore(args: readonly string[], io?: StoreIo): Promise<number>;
