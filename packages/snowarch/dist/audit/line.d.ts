import { type InstanceRuntime } from '../servicenow/context.js';
import type { ToolDefinition } from '../tools/types.js';
export interface EndedCall {
    /** The instance that the call ran on; `null` when none was loaded. */
    runtime: InstanceRuntime | null;
    tool: Pick<ToolDefinition, 'name' | 'gate' | 'mutates' | 'sessionMutates' | 'table' | 'recordArgument' | 'sourceArgument'>;
    args: Record<string, unknown>;
    ms: number;
    /** What it ended with: its answer or its error. */
    answer?: unknown;
    error?: unknown;
    /** The cut values of a step: they stand neither on its answer nor on its error. */
    warnings?: unknown[];
    /** For a step and an item: the tool that sent it. */
    calledBy?: string;
    /** Server-side text, never one from the arguments. */
    note?: string;
}
export declare function auditCall({ runtime, tool, args, ms, answer, error, warnings, calledBy, note }: EndedCall): void;
/**
 * The lines of a batch that was sent: one for each item that writes, with the result of the item, in the order in which they
 * were given. The line of the batch itself says `ok` also when every item in it was refused. An item that the instance did
 * not process, or did not answer, is BATCH_FAILED; when the batch failed as a whole, its items have its error.
 */
export declare function auditItems(name: string, items: any[], ms: number, { results, error }: {
    results?: unknown;
    error?: unknown;
}): void;
