// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import type { ServiceNowClient } from '../servicenow/client.js';
import { ServiceNowError } from './errors.js';

/** A count that stands beside a record: null where this account cannot count, so that the record is shown all the same. A refused sign-in ends the call. */
export async function countBeside(client: ServiceNowClient, table: string, query: string): Promise<number | null> {
  try { return await client.countRecords(table, query); } catch (e) {
    if (!(e instanceof ServiceNowError) || e.code === 'AUTHENTICATION_FAILED') throw e;
    return null;
  }
}
