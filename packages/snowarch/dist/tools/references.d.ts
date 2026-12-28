/**
 * ARC-09-C338 — a name that stands for a record becomes the sys_id of that one record, or nothing is written.
 *
 * A reference holds a sys_id, and the Table API stores what it is sent "without manipulation"
 * (`markdown/api-reference/rest-apis/c_TableAPI.md`, sysparm_input_display_value). So `caller_id: "abel.tuttle"` made an incident whose caller is
 * nobody, and the answer said "Created incident". That parameter would take the first of two records with one name, so the name is looked up here.
 */
import type { ServiceNowClient } from '../servicenow/client.js';
import { type Named } from './one-record.js';
export declare const USER: Named;
export declare const GROUP: Named;
export declare const DEPARTMENT: Named;
export declare const LOCATION: Named;
export declare const CI: Named;
/** Two types can have one name (`markdown/servicenow-platform/configuration-management-database-cmdb/id-engine-error-messages.md`). */
export declare const RELATIONSHIP_TYPE: Named;
export declare const ACCOUNT: Named;
export declare const CONTACT: Named;
export declare const HR_SERVICE: Named;
/** Every record of a table that extends Task has a number and a short description (`r_ImportantTaskTableFields.md`). */
export declare const task: (table: string, what: string) => Named;
/** No page names the table behind this one, so a name has nowhere to be looked up. */
export declare const SYS_ID_ONLY = "sys_id only";
/** Argument or column → the kind of record that it stands for. */
export type References = Record<string, Named | typeof SYS_ID_ONLY>;
/** What a name became, for the answer: so that the wrong Abel is seen, and one who has left. */
export interface LookedUp {
    given: string;
    sys_id: string;
    name: string;
    active?: boolean;
}
/**
 * `given` with a sys_id wherever a name stands for a record. `said` goes into the answer and shows what each name became. A name that no record or
 * several have ends the call here, before anything is written; an empty value and one that is no text stay as they are.
 */
export declare function withSysIds(client: ServiceNowClient, given: Record<string, any>, references: References): Promise<{
    data: Record<string, any>;
    said: {
        looked_up?: Record<string, LookedUp>;
    };
}>;
/** The condition that a reference points to a record: by its sys_id, or by any of the names that the record has. */
export declare function refersTo(column: string, value: unknown, { by }: Named): string;
