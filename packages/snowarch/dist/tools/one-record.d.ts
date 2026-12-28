import type { ServiceNowClient } from '../servicenow/client.js';
import type { ServiceNowRecord } from '../servicenow/types.js';
export declare const SYS_ID: RegExp;
/** The account that has signed in, where a user is meant (`markdown/api-reference/rest-apis/c_TableAPI.md`, sysparm_query). */
export declare const ME = "javascript:gs.getUserID()";
/** How a kind of record is named, and what tells two with the same name apart. */
export interface Named {
    table: string;
    /** What a reader calls it, in the singular: "update set". */
    what: string;
    /** The columns that hold its name. Any of them counts. */
    by: string[];
    /** More columns to look into for records near a name that none has: a person's full name is no name to go by. */
    near?: string[];
    /** Columns that a candidate is shown with, beside its sys_id and its name. One that the table does not have stays away. */
    apart: string[];
}
/**
 * ARC-09-C339 — the record with this number, or with this sys_id. A class gives a number once, so the first row is the one, if it carries it: an instance
 * leaves out a condition that it cannot read (`markdown/api-reference/rest-apis/c_TableAPI.md:347`), and then the first row is any record of the table.
 */
export declare function oneByNumber(client: ServiceNowClient, table: string, what: string, asked: unknown, end?: string): Promise<ServiceNowRecord>;
/** `<sys_id> (Default, Global, In progress)`, one after the other, as the instance shows them. */
export declare function candidates(client: ServiceNowClient, table: string, query: string, columns: string[]): Promise<{
    count: number;
    list: string;
}>;
/** An argument that takes a sys_id and nothing else, as it stands in a condition: a name would find nothing, and that reads as "there is none" (ARC-09-C338). */
export declare function onlySysId(given: unknown, argument: string, end?: string): string;
/** The sys_id of the record with this name, or with this number: one that is a sys_id already goes on as it is, without a request. */
export declare function idByName(client: ServiceNowClient, asked: unknown, kind: Named, end: string): Promise<string>;
export declare function idByNumber(client: ServiceNowClient, table: string, what: string, asked: unknown, end: string): Promise<string>;
/**
 * A list by a name that came back empty: is there anything that is called so? Only "there is none" is thrown, with the candidates. Several of one name are lawful for a
 * list, and what cannot be looked up leaves the empty list as it is.
 */
export declare function nameOrNone(client: ServiceNowClient, page: {
    count: number;
    total?: number | null;
    rows_left_out?: true;
}, asked: unknown, kind: Named): Promise<void>;
/** The application that a record belongs to (its `sys_scope`), by its scope (`x_acme_app`) or by its name. */
export declare const APPLICATION: Named;
/** The records of that application, for a list. */
export declare const inApplication: (asked: unknown) => string;
/**
 * The record with this sys_id or with exactly this name. None or several is an error that lists the candidates, and `end` says what was not done.
 * `fields` are the columns that come with it: all of them, unless it is looked up only to be pointed to.
 */
export declare function oneByName(client: ServiceNowClient, asked: unknown, { table, what, by, near, apart }: Named, end?: string, fields?: string): Promise<ServiceNowRecord>;
