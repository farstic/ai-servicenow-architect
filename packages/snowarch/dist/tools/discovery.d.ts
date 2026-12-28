/**
 * Table schema discovery: what are this table's columns?
 *
 * It used to do more than that. `snow_disco_table_discover` MINTED tools — after discovering
 * `u_widget` the session gained `dynamic_query_u_widget`, `dynamic_create_u_widget` and three
 * more, dispatched by `dispatchDynamicAction` and named by `buildToolNames`. ARC-04-S08 removed
 * all of it, because a catalogue that depends on what was called earlier in the session cannot
 * be described by any contract, cannot be cached by any client, and — the part that matters for
 * the gates — mints WRITE tools whose gating lives in a code path no parity test walks, since
 * the names do not exist until runtime.
 *
 * What replaces them is not smaller: the columns come back as DATA, and the caller uses
 * `snow_core_records_query`, `snow_core_record_add` and their siblings, which are declared,
 * gated, counted and in the contract. Same operations, on tools someone can audit.
 */
import type { ServiceNowClient } from '../servicenow/client.js';
import type { ToolDefinition } from './types.js';
export declare function discoveryToolManifest(): ToolDefinition[];
export interface Chain {
    /** The table first, then each table it extends, nearest parent first. */
    tables: string[];
    /** Set when the chain is not known to be complete: what stopped it. */
    problem?: string;
    /** The list of tables shows no row for the table itself: it may not be there, or not be shown. */
    unlisted?: true;
}
/**
 * The table and the tables it extends. A child table does not repeat its parent's columns in the
 * dictionary: `incident` has no `short_description` row, `task` has (t_TableHierarchyAndTheExtModel.md).
 *
 * An account that cannot read `sys_db_object` gets the table alone, with the reason, rather than an
 * error: the own columns are still an answer, and the caller is told what is missing. Every OTHER
 * failure propagates - in particular a failed login must not be absorbed and followed by another
 * request (`.claude/rules/00-mode-and-mcp-gate.md`).
 */
export declare function tableChain(client: ServiceNowClient, table: string): Promise<Chain>;
/** The columns of a table, for the two tools that are asked for them (ARC-09-C351). */
export declare const tableColumns: (client: ServiceNowClient, table: unknown) => Promise<any>;
export declare function dispatchDiscoveryAction(client: ServiceNowClient, name: string, args: Record<string, any>): Promise<any>;
