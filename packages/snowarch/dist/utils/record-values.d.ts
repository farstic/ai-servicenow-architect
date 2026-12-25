/** The stored value: a reference comes as { link, value }, and with `sysparm_display_value=all` every field as { value, display_value }. */
export declare function textOf(v: unknown): string;
/** What a person reads in the field; the stored value when the answer has no other. */
export declare function shownOf(v: unknown): string;
/** The number in a field, or null: an empty field is not 0, and a date is no number. */
export declare function numberOf(v: unknown): number | null;
/** Refuses a field that none of the records shows: what is made from it would be made from nothing. */
export declare function mustShow(records: ReadonlyArray<Record<string, unknown>>, table: string, fields: readonly string[]): void;
