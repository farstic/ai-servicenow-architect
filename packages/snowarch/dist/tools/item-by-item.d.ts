/**
 * ARC-09-C340 — a call that writes several records says of each what became of it.
 *
 * A loop that throws at its third record loses what it did with the first two, and the reader takes the call for one that changed nothing. A loop
 * that swallows the error goes on with a refused password, record after record, and enough of that locks the account.
 */
import type { ErrorCodeName } from '../errors/codes.js';
import { ServiceNowError } from '../utils/errors.js';
export type Row = Record<string, unknown>;
export declare const listed: (names: readonly string[], most?: number) => string;
/** The words of a list, split so that each part fits into a query, which may have 4,096 characters. */
export declare function portions(words: readonly string[], room?: number): string[][];
/** Any other `status` of a row is the tool's own word for what it did. */
type NotDone = 'failed' | 'not known' | 'not tried' | 'skipped';
/**
 * The field that a tool found with another value than it sent, from the details of its error. The check behind every write finds the same one, and leaves out
 * what a warning of the tool names by its table and field (`notToldBy`): without them one fault stood there twice.
 */
interface Field {
    table?: string;
    field?: string;
}
/** Several writes of one call: what became of each, and whether the next one is worth sending. */
export declare class Writes {
    private readonly names;
    private readonly alike;
    private first?;
    private ended;
    private readonly stopAtFirst;
    /** `stopAtFirst`: the items belong together, so nothing is sent after one that failed. */
    constructor(stopAtFirst?: boolean);
    /**
     * The row of one item: what `write` says of it, or why it failed, or that it was not tried. `named` is what a sentence calls it. A `write` that found a reason
     * not to write answers with the status `skipped`.
     */
    one(named: string, item: Row, write: () => Promise<Row>): Promise<Row>;
    /** Counts a failure, also one that stands in an answer: an operation of a batch, a row of an import. */
    fail(named: string, error: ServiceNowError): NotDone;
    /** How many ended in one of these ways. */
    count(...how: NotDone[]): number;
    /** One warning for each code, and for each field that was not stored as sent, so that fifty refusals do not stand in front of the answer. The audit counts them by `count`. */
    get warnings(): Array<{
        code: ErrorCodeName;
        count: number;
        message: string;
    } & Field>;
    /** ` Failed (2): a, b. Not tried (1): c.`, or nothing. */
    get rest(): string;
    /** How many of `all` items were done, what became of the others, and the warnings about them. */
    told(all: number): {
        done: number;
        failed: number;
        not_known?: number;
        not_tried: number;
        skipped?: number;
        warnings?: Writes['warnings'];
    };
    /**
     * What stands in front of the rows: a sentence, the counts and the warnings. When none of the `all` items was done, the first error is thrown with its
     * code, and says how far the call came.
     */
    summed(all: number, what: string): Row;
    /** The first error, with what it was about and what it left undone. */
    nothingDone(): ServiceNowError;
}
export {};
