/**
 * ARC-09-C340 — rows into the CMDB, through its identification and reconciliation.
 *
 * "Use this API instead of updating the CMDB directly" (`markdown/api-reference/rest-apis/c_IdentifyReconcileAPI.md:27`): a create on the table makes a
 * second CI of one that is there already, and passes by the rules that say which source may write which attribute.
 */
import type { ServiceNowClient } from '../servicenow/client.js';
import { type Row } from './item-by-item.js';
export declare function importRows(client: ServiceNowClient, { table, data, data_source: source, dry_run: dry }: Record<string, unknown>): Promise<Row>;
