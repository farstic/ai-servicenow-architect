import { requireAtf, requireCmdbWrite, requireNowAssist, requireScripting } from './permissions.js';
declare const SWITCHES: {
    scripting: typeof requireScripting;
    cmdb_write: typeof requireCmdbWrite;
    atf: typeof requireAtf;
    now_assist: typeof requireNowAssist;
};
export type Family = keyof typeof SWITCHES;
/** For the description of a tool that takes the table from its caller. */
export declare const TABLE_SWITCHES: string;
/** A field of a scheduled job that holds a script: `script`, `pre_script`, `advanced_condition`, and not `description`. */
export declare const JOB_SCRIPT: RegExp;
/** For a tool that writes a table its caller names: WRITE, and the switch that the table belongs to. */
export declare function requireForTable(table: unknown): void;
/** An address as `/api/now/table/x/`: without query, encoding, `..`, version, capital letters and spare slashes. */
export declare function pathOf(url: unknown): string;
/** For a batch, after `requireWrite()`: every operation is looked at before the first is sent. */
export declare function requireForBatch(operations: ReadonlyArray<{
    id?: unknown;
    method?: unknown;
    url?: unknown;
}>): void;
/** The tools that ask for the switch of the table that their caller names, and the argument that names it. A test holds this list against the source. */
export declare const BY_TABLE: Readonly<Record<string, string>>;
/** The switches that these arguments need beside the gate of the tool; `later` when the table or the address is known only once an earlier step has run. */
export declare function switchesFor(tool: string, args: Record<string, unknown>): {
    families: Family[];
    later: boolean;
};
export {};
