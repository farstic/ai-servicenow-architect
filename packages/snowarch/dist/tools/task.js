import { ServiceNowError } from '../utils/errors.js';
import { requireWrite } from '../utils/permissions.js';
import { listAnswer } from '../utils/list-page.js';
import { oneByNumber } from './one-record.js';
import { GROUP, USER, withSysIds } from './references.js';
import { choiceByLabel, classLine, ownTable, tellState, withOwnColumns } from './states.js';
const NO_TOOL = 'No tool completes one. Set its state with snow_tsk_task_modify, fields.state: the numbers stand '
    + 'in sys_choice, where name is the class and element is state.';
/**
 * ARC-09-C337: the classes whose states are not those of a plain task, with what completes a record of such a class,
 * or of one that extends it.
 */
const OWN_STATES = {
    incident: 'Use snow_inc_incident_resolve, then snow_inc_incident_close.',
    problem: 'Use snow_prb_problem_resolve.',
    change_request: 'Use snow_chg_change_request_close.',
    sn_customerservice_case: 'Use snow_csm_csm_case_close.',
    sn_hr_core_case: 'Use snow_hr_hr_case_close.',
    incident_task: NO_TOOL,
    problem_task: NO_TOOL,
    change_task: NO_TOOL,
};
export function taskToolManifest() {
    return [
        {
            name: 'snow_tsk_task_read',
            description: 'Get details of any task record by number or sys_id',
            inputSchema: {
                type: 'object',
                properties: {
                    number_or_sysid: { type: 'string', description: 'Task number or sys_id' },
                },
                required: ['number_or_sysid'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_tsk_task_modify',
            description: 'Update fields on a task record (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'System ID of the task' },
                    fields: { type: 'object', description: 'Key-value pairs to update' },
                },
                required: ['sys_id', 'fields'],
            },
            gate: 'write',
            mutates: true,
            table: 'task',
        },
        {
            name: 'snow_tsk_my_tasks_index',
            description: 'List the active tasks that are assigned to the account that this server signs in as',
            inputSchema: {
                type: 'object',
                properties: {
                    limit: { type: 'number', description: 'Max tasks to return (default: 10)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_tsk_task_complete',
            description: 'Complete a task: sets its state to Closed Complete. An incident, a problem, a change, a task of '
                + 'one of them, or a case is refused, with the tool to use (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'System ID of the task' },
                    close_notes: { type: 'string', description: 'Optional closure notes' },
                },
                required: ['sys_id'],
            },
            gate: 'write',
            mutates: true,
            table: 'task',
        },
    ];
}
export async function dispatchTaskAction(client, name, args) {
    switch (name) {
        case 'snow_tsk_task_read': {
            if (!args.number_or_sysid)
                throw new ServiceNowError('number_or_sysid is required', 'INVALID_REQUEST');
            return await withOwnColumns(client, 'task', await oneByNumber(client, 'task', 'task', args.number_or_sysid));
        }
        case 'snow_tsk_task_modify': {
            requireWrite();
            if (!args.sys_id || !args.fields)
                throw new ServiceNowError('sys_id and fields are required', 'INVALID_REQUEST');
            const { data, said } = await withSysIds(client, args.fields, { assigned_to: USER, assignment_group: GROUP });
            const result = await client.updateRecord(await ownTable(client, 'task', args.sys_id), args.sys_id, data);
            return { ...result, ...said, summary: `Updated task ${args.sys_id}` };
        }
        case 'snow_tsk_my_tasks_index': {
            // ARC-09-C339: the instance puts in the account that has signed in (`markdown/api-reference/rest-apis/c_TableAPI.md`, sysparm_query). The name came
            // from the environment, which an instance of the store does not set, and without it "my tasks" were everybody's.
            const resp = await client.queryRecords({ table: 'task', query: 'active=true^assigned_to=javascript:gs.getUserID()', limit: args.limit || 10, orderBy: '-sys_updated_on' });
            return listAnswer(resp, 'tasks');
        }
        case 'snow_tsk_task_complete': {
            requireWrite();
            if (!args.sys_id)
                throw new ServiceNowError('sys_id is required', 'INVALID_REQUEST');
            const { tables, problem } = await classLine(client, 'task', args.sys_id);
            const own = tables.find((table) => OWN_STATES[table]);
            if (own) {
                throw new ServiceNowError(`Task ${args.sys_id} is of the class ${tables[0]}`
                    + `${own === tables[0] ? '' : `, which extends ${own}`}: its states are not those of a plain task. `
                    + `${OWN_STATES[own]} Nothing was changed.`, 'INVALID_REQUEST');
            }
            const complete = await choiceByLabel(client, tables, 'state', 'Closed Complete', `${problem ? `What it extends is not known: ${problem}. ` : ''}`
                + 'Pass the right number with snow_tsk_task_modify, fields.state.');
            const data = { state: complete.value };
            if (args.close_notes)
                data.close_notes = args.close_notes;
            const result = await client.updateRecord('task', args.sys_id, data);
            return (await tellState(client, result, {
                table: tables[0], sysId: args.sys_id, what: 'task', did: 'Completed', ...complete,
            })).answer;
        }
        default:
            return null;
    }
}
