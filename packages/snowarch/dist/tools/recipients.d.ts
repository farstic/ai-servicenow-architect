/**
 * ARC-09-C335 — whom a message goes to: the people behind the sys_ids of users and groups, and the e-mail to them.
 *
 * An e-mail record takes addresses (`markdown/api-reference/rest-apis/email-api.md`), and an instance skips one without
 * (`markdown/platform-administration/r_EmailLogs.md`). The emergency message sent the sys_ids themselves and was reported as sent.
 */
import { type ServiceNowClient } from '../servicenow/client.js';
import { ServiceNowError } from '../utils/errors.js';
type Row = Record<string, unknown>;
interface NotReached {
    sys_id?: string;
    name: string;
    reason: string;
}
/** Refused before anything was written. */
export declare const nothingSent: (why: string) => ServiceNowError;
/** The entries of a comma-separated argument. */
export declare const listOf: (value: unknown) => string[];
/** Queues one message for everybody who can be reached. Whoever cannot be does not hold up the others, and is named. */
export declare function queueMail(client: ServiceNowClient, named: readonly string[], message: Row): Promise<{
    not_known?: NotReached[] | undefined;
    summary: string;
    action: string;
    emails: {
        sys_id?: string;
        addresses: number;
    }[];
    not_reached: NotReached[];
}>;
export {};
