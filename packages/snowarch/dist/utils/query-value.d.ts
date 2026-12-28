/**
 * ARC-09-C354 — a word of the caller's as it stands in a condition that a tool builds. A caret separates the conditions of a query, and `^^` is one in a value
 * (`markdown/api-reference/server-api-reference/GlideStringUtilScopedAPI.md:145-166`): with `x^NQactive=false` in a search word the tool's own `active=true` held for the
 * first part only. An argument that is an encoded query stays as it was given; `inEveryPart` (src/servicenow/client.ts) puts the tool's conditions into its parts.
 */
export declare const inQuery: (value: unknown) => string;
/** The name of a column as it stands in a condition, a sort or a group. No name has a caret, and an escaped one would be another name, so it is refused. */
export declare function columnName(name: unknown): string;
/** Every word of the search has to stand in one of the columns, in any order: as one phrase, "reset password" did not find "Password reset" (ARC-09-C350). */
export declare const wordsIn: (text: unknown, columns: string[]) => string;
