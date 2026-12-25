/**
 * ARC-09-C344 — the names of columns in an encoded query, and what is said of one that the instance does not have.
 *
 * Nothing here decides whether a name is right: the instance does, by a count (`checkFilter` in client.ts). A part that is not
 * understood here is never refused either; the answer names it as not checked.
 */
/** The names in a query, the sort included, and the parts that are not understood. `more` are lists of names (`-priority,number`). */
export declare function namesIn(query: string, more?: Array<string | undefined>): {
    names: string[];
    unread: string[];
};
/** At most three columns that look like the name: a slip in the spelling first, then those that share all their words with it. */
export declare function nearest(name: string, columns: string[]): string[];
/** A name that is refused, the columns near it, and whether the table shows a column of that name all the same. */
export interface WrongName {
    name: string;
    near: string[];
    shown?: boolean;
}
/** The refusal. `noRows`: the answer was empty, so the instance has the property that makes it answer with nothing. */
export declare function refusal(table: string, wrong: WrongName[], noRows: boolean): string;
