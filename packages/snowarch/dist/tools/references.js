import { ServiceNowError } from '../utils/errors.js';
import { shownOf, textOf } from '../utils/record-values.js';
import { oneByName, SYS_ID, ME } from './one-record.js';
export const USER = { table: 'sys_user', what: 'user', by: ['user_name', 'email'], near: ['name'], apart: ['name', 'active'] };
export const GROUP = { table: 'sys_user_group', what: 'group', by: ['name'], apart: ['active'] };
export const DEPARTMENT = { table: 'cmn_department', what: 'department', by: ['name'], apart: [] };
export const LOCATION = { table: 'cmn_location', what: 'location', by: ['name'], apart: ['street', 'city', 'country'] };
export const CI = { table: 'cmdb_ci', what: 'configuration item', by: ['name'], apart: ['sys_class_name'] };
/** Two types can have one name (`markdown/servicenow-platform/configuration-management-database-cmdb/id-engine-error-messages.md`). */
export const RELATIONSHIP_TYPE = { table: 'cmdb_rel_type', what: 'relationship type', by: ['name'], apart: [] };
export const ACCOUNT = { table: 'customer_account', what: 'account', by: ['name'], apart: ['number', 'active'] };
export const CONTACT = { table: 'customer_contact', what: 'contact', by: ['name', 'email'], apart: ['account', 'active'] };
export const HR_SERVICE = { table: 'sn_hr_core_service', what: 'HR service', by: ['name'], apart: ['sys_scope', 'active'] };
/** Every record of a table that extends Task has a number and a short description (`r_ImportantTaskTableFields.md`). */
export const task = (table, what) => ({ table, what, by: ['number', 'short_description'], apart: ['state', 'active'] });
/** No page names the table behind this one, so a name has nowhere to be looked up. */
export const SYS_ID_ONLY = 'sys_id only';
const told = (given, record, { by, near = [] }) => ({
    given, sys_id: textOf(record.sys_id), name: [...by, ...near].map((column) => shownOf(record[column])).filter(Boolean).join(', '),
    ...(textOf(record.active) ? { active: textOf(record.active) === 'true' } : {}),
});
/**
 * `given` with a sys_id wherever a name stands for a record. `said` goes into the answer and shows what each name became. A name that no record or
 * several have ends the call here, before anything is written; an empty value and one that is no text stay as they are.
 */
export async function withSysIds(client, given, references) {
    const data = { ...given };
    const looked_up = {};
    for (const [name, kind] of Object.entries(references)) {
        if (typeof given[name] !== 'string')
            continue;
        const value = given[name].trim();
        if (value === '' || SYS_ID.test(value)) {
            data[name] = value;
            continue;
        }
        if (kind === SYS_ID_ONLY)
            throw new ServiceNowError(`${name} takes a sys_id (got "${value}"). Nothing was written.`, 'INVALID_REQUEST');
        const record = await oneByName(client, value, kind, 'Nothing was written.', ['sys_id', ...kind.by, ...(kind.near ?? []), 'active'].join(','));
        data[name] = textOf(record.sys_id);
        looked_up[name] = told(value, record, kind);
    }
    return { data, said: Object.keys(looked_up).length > 0 ? { looked_up } : {} };
}
/** The condition that a reference points to a record: by its sys_id, or by any of the names that the record has. */
export function refersTo(column, value, { by }) {
    const asked = String(value).trim();
    if (asked.includes('^')) {
        throw new ServiceNowError(`"${asked}" cannot be looked for as a name, because ^ separates conditions: pass the sys_id. Nothing was read.`, 'INVALID_REQUEST');
    }
    // The instance puts in the account that has signed in.
    return SYS_ID.test(asked) || asked === ME ? `${column}=${asked}` : by.map((name) => `${column}.${name}=${asked}`).join('^OR');
}
