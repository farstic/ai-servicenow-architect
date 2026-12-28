import type { ToolDefinition } from './types.js';
type Schema = Record<string, unknown>;
/** `schema` closed at the top, and below for each object and each item of a list that declares its own properties. A copy. */
export declare function closeSchema(schema: Schema): Schema;
/** A tool definition whose schema is closed. A copy; the definition it came from is not touched. */
export declare const closeTool: (tool: ToolDefinition) => ToolDefinition;
/**
 * Refuse a call whose arguments carry a property `tool`'s schema does not declare: INVALID_REQUEST, naming the
 * undeclared ones and the declared ones. Called before the handler, so nothing has been sent.
 */
export declare function refuseUndeclared(tool: ToolDefinition, args: unknown): void;
/**
 * The arguments with every value as the type that `tool` declares for it: a copy, `args` stays as it is. INVALID_REQUEST
 * names each value that does not fit, with what the argument takes; nothing has been sent. `null` is "not given" to a
 * tool that reads. A tool that writes refuses it: there it could mean "leave it" as well as "empty it". The columns in
 * an open object (`fields`) and the parts of an object in a list are the tool's own affair. With `later` a text that
 * holds `{{...}}` is left for the check of its step.
 */
export declare function typedArguments(tool: ToolDefinition, args: Record<string, unknown>, later?: boolean): Record<string, unknown>;
export {};
