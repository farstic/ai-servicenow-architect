import type { ServiceNowClient } from '../servicenow/client.js';
/** A count that stands beside a record: null where this account cannot count, so that the record is shown all the same. A refused sign-in ends the call. */
export declare function countBeside(client: ServiceNowClient, table: string, query: string): Promise<number | null>;
