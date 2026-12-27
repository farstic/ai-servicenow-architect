// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C338 — a name that stands for a record becomes the sys_id of that one record, or nothing is written.
 *
 * A reference holds a sys_id, and the Table API stores what it is sent "without manipulation"
 * (`markdown/api-reference/rest-apis/c_TableAPI.md`, sysparm_input_display_value). So `caller_id: "abel.tuttle"` made an incident whose caller is
 * nobody, and the answer said "Created incident". That parameter would take the first of two records with one name, so the name is looked up here.
 */
import type { ServiceNowClient } from '../servicenow/client.js';
import { ServiceNowError } from '../utils/errors.js';
import { shownOf, textOf } from '../utils/record-values.js';
import { oneByName, SYS_ID, type Named, ME } from './one-record.js';

export const USER: Named = { table: 'sys_user', what: 'user', by: ['user_name', 'email'], near: ['name'], apart: ['name', 'active'] };
export const GROUP: Named = { table: 'sys_user_group', what: 'group', by: ['name'], apart: ['active'] };
export const DEPARTMENT: Named = { table: 'cmn_department', what: 'department', by: ['name'], apart: [] };
export const LOCATION: Named = { table: 'cmn_location', what: 'location', by: ['name'], apart: ['street', 'city', 'country'] };
export const CI: Named = { table: 'cmdb_ci', what: 'configuration item', by: ['name'], apart: ['sys_class_name'] };
/** Two types can have one name (`markdown/servicenow-platform/configuration-management-database-cmdb/id-engine-error-messages.md`). */
export const RELATIONSHIP_TYPE: Named = { table: 'cmdb_rel_type', what: 'relationship type', by: ['name'], apart: [] };
export const ACCOUNT: Named = { table: 'customer_account', what: 'account', by: ['name'], apart: ['number', 'active'] };
export const CONTACT: Named = { table: 'customer_contact', what: 'contact', by: ['name', 'email'], apart: ['account', 'active'] };
export const HR_SERVICE: Named = { table: 'sn_hr_core_service', what: 'HR service', by: ['name'], apart: ['sys_scope', 'active'] };
/** Every record of a table that extends Task has a number and a short description (`r_ImportantTaskTableFields.md`). */
export const task = (table: string, what: string): Named => ({ table, what, by: ['number', 'short_description'], apart: ['state', 'active'] });

/** No page names the table behind this one, so a name has nowhere to be looked up. */
export const SYS_ID_ONLY = 'sys_id only';

/** Argument or column → the kind of record that it stands for. */
export type References = Record<string, Named | typeof SYS_ID_ONLY>;

/** What a name became, for the answer: so that the wrong Abel is seen, and one who has left. */
export interface LookedUp { given: string; sys_id: string; name: string; active?: boolean }
const told = (given: string, record: Record<string, unknown>, { by, near = [] }: Named): LookedUp => ({
  given, sys_id: textOf(record.sys_id), name: [...by, ...near].map((column) => shownOf(record[column])).filter(Boolean).join(', '),
  ...(textOf(record.active) ? { active: textOf(record.active) === 'true' } : {}),
});

/**
 * `given` with a sys_id wherever a name stands for a record. `said` goes into the answer and shows what each name became. A name that no record or
 * several have ends the call here, before anything is written; an empty value and one that is no text stay as they are.
 */
export async function withSysIds(client: ServiceNowClient, given: Record<string, any>, references: References):
Promise<{ data: Record<string, any>; said: { looked_up?: Record<string, LookedUp> } }> {
  const data = { ...given };
  const looked_up: Record<string, LookedUp> = {};
  for (const [name, kind] of Object.entries(references)) {
    if (typeof given[name] !== 'string') continue;
    const value = given[name].trim();
    if (value === '' || SYS_ID.test(value)) { data[name] = value; continue; }
    if (kind === SYS_ID_ONLY) throw new ServiceNowError(`${name} takes a sys_id (got "${value}"). Nothing was written.`, 'INVALID_REQUEST');
    const record = await oneByName(client, value, kind, 'Nothing was written.', ['sys_id', ...kind.by, ...(kind.near ?? []), 'active'].join(','));
    data[name] = textOf(record.sys_id);
    looked_up[name] = told(value, record, kind);
  }
  return { data, said: Object.keys(looked_up).length > 0 ? { looked_up } : {} };
}

/** The condition that a reference points to a record: by its sys_id, or by any of the names that the record has. */
export function refersTo(column: string, value: unknown, { by }: Named): string {
  const asked = String(value).trim();
  if (asked.includes('^')) {
    throw new ServiceNowError(`"${asked}" cannot be looked for as a name, because ^ separates conditions: pass the sys_id. Nothing was read.`, 'INVALID_REQUEST');
  }
  // The instance puts in the account that has signed in.
  return SYS_ID.test(asked) || asked === ME ? `${column}=${asked}` : by.map((name) => `${column}.${name}=${asked}`).join('^OR');
}
