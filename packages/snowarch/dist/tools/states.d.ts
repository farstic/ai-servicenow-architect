import type { ServiceNowClient } from '../servicenow/client.js';
import type { ServiceNowRecord } from '../servicenow/types.js';
import { ServiceNowError } from '../utils/errors.js';
import { type Chain } from './discovery.js';
/** The states whose numbers a page prints, by class and label. No other number stands here. */
export declare const STATES: {
    readonly change_request: {
        readonly New: "-5";
        readonly Assess: "-4";
        readonly Authorize: "-3";
        readonly Scheduled: "-2";
        readonly Implement: "-1";
        readonly Review: "0";
        readonly Closed: "3";
        readonly Canceled: "4";
    };
    readonly problem: {
        readonly New: "101";
        readonly Assess: "102";
        readonly 'Root Cause Analysis': "103";
        readonly 'Fix in Progress': "104";
        readonly Resolved: "106";
        readonly Closed: "107";
    };
    readonly sn_customerservice_case: {
        readonly New: "1";
        readonly Open: "10";
        readonly 'Awaiting Info': "18";
        readonly Resolved: "6";
        readonly Closed: "3";
    };
    readonly incident: {
        readonly New: "1";
        readonly 'In Progress': "2";
        readonly 'On Hold': "3";
        readonly Resolved: "6";
        readonly Closed: "7";
        readonly Canceled: "8";
    };
    readonly rm_story: {
        readonly Draft: "-6";
        readonly Ready: "1";
        readonly 'Work in progress': "2";
        readonly 'Ready for testing': "-7";
        readonly Testing: "-8";
        readonly Complete: "3";
    };
};
/** `Awaiting Info`, `awaiting info` and `awaiting_info` are one word. */
export declare const word: (label: unknown) => string;
/** The two filter words that need no number. */
export declare const OPEN_OR_CLOSED: {
    open: string;
    closed: string;
};
/** The filter words of a class: its labels, and `open` for all that is active, also where one state is called Open. */
export declare const stateWords: (states: Record<string, string>) => Record<string, string>;
/**
 * A filter on a choice field. An instance stores a choice as a value of its own process, a number for the states
 * (`markdown/security-management/security-incident-response/setup-assistant-reference.md`), and answers a word that
 * no record holds with an empty list, which reads like "there is none" (ARC-09-C186). So a number passes, `words`
 * are the ones that have a meaning, and any other word is refused. `own` is what the caller can do instead.
 */
export declare function choiceFilter(field: string, asked: unknown, words?: Record<string, string>, own?: string): string;
/** A choice as the instance stores it, and as it calls it. */
export interface Choice {
    value: string;
    label: string;
}
/** A field of a record: `{ display_value, value }` when it was read with `all` (docs/PLATFORM-NOTES.md PN-24). */
export declare function choiceOf(field: unknown): Choice | undefined;
/** `18 (Awaiting Info)`, or the value alone where there is no label. */
export declare const shown: ({ value, label }: Choice) => string;
/** The class of a record and the tables that it extends, nearest first. None when the class cannot be read. */
export declare function classLine(client: ServiceNowClient, table: string, sysId: string): Promise<Chain>;
/**
 * ARC-09-C336 - the table to write a record in that was found through `parent`, a table it extends. "Fields on the parent
 * table also appear" in the child (`markdown/platform-administration/table-administration-and-data-management/r_GlobalDefaultFields.md`),
 * and not the other way round: the script of a scheduled job has no place in `sysauto`. The parent itself, where this
 * account may not read the class.
 */
export declare function ownTable(client: ServiceNowClient, parent: string, sysId: string): Promise<string>;
/** A record that was read through `parent`, with the columns that only its own table has. */
export declare function withOwnColumns(client: ServiceNowClient, parent: string, record: ServiceNowRecord): Promise<ServiceNowRecord>;
/**
 * The choices of a field that this instance shows, those of the first of `tables` that has any. The columns are those of docs/PLATFORM-NOTES.md PN-25
 * and of `markdown/api-reference/server-api-reference/ChangeSuccessScopedAPI.md:8616-8619`. `whole`: they are all that it has. `why`: none came.
 */
export declare function choicesOf(client: ServiceNowClient, tables: string[], field: string, limit?: number): Promise<{
    has: Choice[];
    whole: boolean;
    why: string;
}>;
/**
 * The choice of this instance that has the label; a number is taken as it is. Without one single match it is refused before anything is written, with
 * what the instance has, and with the `way` to pass the number.
 */
export declare function choiceByLabel(client: ServiceNowClient, tables: string[], field: string, asked: unknown, way: string, end?: string): Promise<Choice>;
/**
 * `choiceFilter` for a class whose numbers no page prints: a word is looked up in the choice list of this instance, by
 * its label or as the value that is stored (ARC-09-C346). It is refused only when the whole list is known and holds no such choice, also none that is no
 * longer offered: old records keep that one. Otherwise the word may be the stored value: it goes out as it was given, into `unsure` too, which the caller
 * hands to its query or tells with its figure.
 */
export declare function filterByLabel(client: ServiceNowClient, table: string, field: string, asked: unknown, unsure: string[], way?: string): Promise<string>;
export declare const NOTHING_READ = "Nothing was read.";
/** What a tool has set, and how it says so: `did`, else the label, before `what` and the sys_id. */
interface SetState extends Choice {
    table: string;
    sysId: string;
    what: string;
    field?: string;
    did?: string;
}
/**
 * The answer of a tool that has set a state: the record, with the state that it holds now, and a sentence made from
 * that state. The write itself stays in the tool, where `tests/tools/mutates-audit.test.ts` looks for it. It is done
 * when this runs, so a state that cannot be read back is said and not thrown. `code` is why it could not be read:
 * after a refused sign-in a tool asks for nothing more.
 */
export declare function tellState(client: ServiceNowClient, result: ServiceNowRecord, set: SetState): Promise<{
    answer: ServiceNowRecord & {
        summary: string;
    };
    code?: ServiceNowError['code'];
}>;
export {};
