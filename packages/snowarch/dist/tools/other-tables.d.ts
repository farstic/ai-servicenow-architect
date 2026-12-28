import type { ServiceNowClient } from '../servicenow/client.js';
import type { ServiceNowRecord } from '../servicenow/types.js';
/** The columns of `table` that point to each of `targets`, one for each. `way` is what the caller can do without them. */
export declare function pointsTo(client: ServiceNowClient, table: string, targets: string[], way: string): Promise<string[]>;
/** The sys_ids that a link table ties to one record. More than one query can name, or some that do not come, would make a list that leaves some out. */
export declare function linkedTo(client: ServiceNowClient, table: string, [from, to]: [string, string], sysId: string, called: string, way: string): Promise<string[]>;
/** One of the tables that a kind of record can stand in: what it is, and how it is asked. */
export interface Source {
    table: string;
    is: string;
    query: (client: ServiceNowClient) => Promise<{
        query?: string;
        asked?: string;
        unasked?: string[];
        fields: string;
        orderBy?: string;
    }>;
}
/**
 * The records of an older and of a newer table under one key, each with the table that it stands in. A table that the instance does not have, or that this account may
 * not read, is told in `not_read`; when that is all of them, it is the error.
 */
export declare function fromEach(client: ServiceNowClient, key: string, sources: Source[], limit: number): Promise<Record<string, unknown>>;
/** The first of `columns` that the table has. No page prints under which name the title of a Platform Analytics record stands. */
export declare function firstColumn(client: ServiceNowClient, table: string, columns: string[]): Promise<string>;
/** A record that stands in one of these tables, looked for in their order. */
export declare function inOneOf(client: ServiceNowClient, tables: readonly string[], sysId: string): Promise<{
    table: string;
    record: ServiceNowRecord;
}>;
