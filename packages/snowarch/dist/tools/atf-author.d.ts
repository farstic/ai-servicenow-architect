import type { ServiceNowClient } from '../servicenow/client.js';
import type { ServiceNowRecord } from '../servicenow/types.js';
type Row = Record<string, unknown>;
export type AuthorWarning = Row & {
    code: string;
    table: string;
    field: string;
    message: string;
};
/** A value with its transport shape taken off: a reference's `value`, every scalar as its string. Also ai-agents.ts's (ARC-09-C165). */
export declare function plain(v: unknown): string | undefined;
/**
 * ARC-09-C174 — where a call that writes several records is: the step it is at, and every record it has created. A
 * failure is rethrown naming both, so a refusal can be placed. `write` keeps it current, and a record whose read-back
 * fails is already among `created`.
 */
export interface Progress {
    step: string;
    created: Array<{
        table: string;
        sysId: string;
    }>;
}
/** Write one record and read it back. Also ai-agents.ts's, for the sn_aia_* records (ARC-09-C165). */
export declare function write(client: ServiceNowClient, table: string, sent: Row, live: boolean, sysId?: string, progress?: Progress): Promise<{
    sysId: string;
    stored: ServiceNowRecord;
    warnings: AuthorWarning[];
}>;
export declare function addTest(client: ServiceNowClient, args: Row): Promise<Row>;
export declare function addStep(client: ServiceNowClient, args: Row): Promise<Row>;
export {};
