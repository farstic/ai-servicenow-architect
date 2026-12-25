/**
 * ARC-09-C336 — the stored record against what was sent: a column that the answer does not show, and one that holds
 * another value.
 *
 * ARC-09-C93 finds a string that was cut. The same answer shows two more losses, and nothing looked at them. A name that
 * the table does not have (`assignmentgroup`) stops no write, so nothing says that it went nowhere: that an instance
 * ignores it is assumed (`docs/PLATFORM-NOTES.md` PN-10), and the answer shows it either way. And the Table API stores
 * what it is given "in the database without manipulation" (`markdown/api-reference/rest-apis/c_TableAPI.md`,
 * sysparm_input_display_value), so where another value stands, a rule of the instance set it, or the write to that column
 * was not taken.
 *
 * FALSE ALARMS ARE THE OTHER FAILURE, as in `stored-values.ts`. What an instance keeps in a form of its own is not
 * compared: the type of the column says so when the dictionary was read before the write
 * (`markdown/platform-administration/r_FieldTypes.md`), and without the type the look of the two values does.
 *
 * This module only compares and words it. When it is asked, and what is read to settle a doubt, stands in
 * `stored-values.ts`.
 */
export interface NotAsSentWarning {
    code: 'FIELD_NOT_STORED' | 'VALUE_NOT_AS_SENT';
    operation: 'create' | 'update';
    table: string;
    sys_id?: string;
    field: string;
    message: string;
    /** Set when the write was made by a step of a playbook, as on a `CutValueWarning`. */
    step?: number;
    tool?: string;
}
/** One column whose stored value is not the one that was sent. */
export interface Deviation {
    field: string;
    /**
     * `missing`: the record came back whole and without the column. `empty`: a value was sent and none is there. `kept`: it
     * was to be emptied and holds a value. `other`: it holds another value. `named`: a reference was sent a text and holds a
     * record. `text`: a reference holds the text, which is no sys_id.
     */
    kind: 'missing' | 'empty' | 'kept' | 'other' | 'named' | 'text';
    given: string;
    now: string;
    /** For `named` and `text`: the table that the reference points to. */
    table?: string;
}
/** Whether two texts are one value: `1` for true, `1.50` for 1.5, a sys_id in capitals, the line ends of the platform. */
export declare function sameValue(given: string, now: string, type?: string): boolean;
export interface Comparison {
    update: boolean;
    /** The type of a column where the dictionary has said it. */
    typeOf: (field: string) => string | undefined;
    /** The columns whose value was cut, by its look: `stored-values.ts` tells those. */
    cut: ReadonlySet<string>;
    /** The answer holds display values, so only a missing column can be told. */
    displayValues?: boolean;
}
/** Every column of `sent` that `stored` does not hold as it was sent, and the column that shows the record to be whole. */
export declare function deviations(sent: Record<string, unknown>, stored: Record<string, unknown>, { update, typeOf, cut, displayValues }: Comparison): {
    odd: Deviation[];
    whole?: string;
};
/** The write that a deviation belongs to. */
export interface OddWrite {
    operation: 'create' | 'update';
    table: string;
    sysId?: string;
    live: boolean;
    columns?: string[];
}
/** What was read to settle a doubt. */
export interface Settled {
    /** `none`: the dictionary shows other columns of the table, and not this one. `there`: it shows this one. */
    column?: 'none' | 'there';
    /** Whether a record has the text as its sys_id. */
    record?: 'none' | 'there';
}
/** The warning for one deviation. `near`: columns of the record with a name like the one that is missing. */
export declare function warningOf(write: OddWrite, odd: Deviation, settled: Settled, near: string[]): NotAsSentWarning;
