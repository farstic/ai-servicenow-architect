/** The columns of that kind in an encoded query for `table`; of `user.user_name` it is `user`. */
export declare function ownColumnsIn(table: string, query: string | null | undefined): string[];
export declare const notPrinted: Readonly<Record<string, readonly string[]>>;
/** `active=true` where it is the tool's own word, and not the caller's: he passed no `active` (ARC-09-C349, `unasked` of a query). */
export declare const activeUnasked: (args?: Record<string, unknown>) => string[];
