import { ServiceNowError } from '../utils/errors.js';
import { oneByNumber, onlySysId } from './one-record.js';
import { requireWrite } from '../utils/permissions.js';
import { CI, GROUP, USER, withSysIds } from './references.js';
import { STATES, choiceByLabel, tellState } from './states.js';
import { glideDateTime } from '../utils/glide-time.js';
/**
 * ARC-09-C337: the resolution codes of a problem in Resolved, by label; Canceled and Duplicate go with Closed. No
 * page prints the values that are stored for them.
 * `markdown/it-service-management/problem-management/resolve-and-complete-problem.md:30`
 * `markdown/it-service-management/problem-management/quick-start-tests-pm.md:87`
 */
const RESOLUTIONS = ['Fix Applied', 'Risk Accepted'];
/** ARC-09-C338: these stand for records, in the arguments of the add tool and in the fields of the modify tool. */
const REFERENCES = { assigned_to: USER, assignment_group: GROUP, cmdb_ci: CI };
export function problemToolManifest() {
    return [
        {
            name: 'snow_prb_problem_add',
            description: 'Create a new problem record (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    short_description: { type: 'string', description: 'Brief description of the problem' },
                    description: { type: 'string', description: 'Detailed description' },
                    assignment_group: { type: 'string', description: 'Assignment group name or sys_id' },
                    priority: { type: 'number', description: '1=Critical, 2=High, 3=Moderate, 4=Low' },
                },
                required: ['short_description'],
            },
            gate: 'write',
            mutates: true,
            table: 'problem',
        },
        {
            name: 'snow_prb_problem_read',
            description: 'Get full details of a problem by number (PRB...) or sys_id',
            inputSchema: {
                type: 'object',
                properties: {
                    number_or_sysid: { type: 'string', description: 'Problem number (PRB...) or sys_id' },
                },
                required: ['number_or_sysid'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_prb_problem_modify',
            description: 'Update fields on an existing problem (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'System ID of the problem' },
                    fields: { type: 'object', description: 'Key-value pairs to update' },
                },
                required: ['sys_id', 'fields'],
            },
            gate: 'write',
            mutates: true,
            table: 'problem',
        },
        {
            name: 'snow_prb_problem_resolve',
            description: 'Resolve a problem with root cause, resolution notes and a resolution code. Its state is then '
                + 'Resolved, not Closed (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'System ID of the problem' },
                    root_cause: { type: 'string', description: 'Root cause of the problem' },
                    resolution_notes: { type: 'string', description: 'How the problem was resolved' },
                    resolution_code: {
                        type: 'string', enum: RESOLUTIONS, description: 'Default: Fix Applied, as Resolve on the form',
                    },
                },
                required: ['sys_id', 'root_cause', 'resolution_notes'],
            },
            gate: 'write',
            mutates: true,
            table: 'problem',
        },
    ];
}
export async function dispatchProblemAction(client, name, args) {
    switch (name) {
        case 'snow_prb_problem_add': {
            requireWrite();
            if (!args.short_description)
                throw new ServiceNowError('short_description is required', 'INVALID_REQUEST');
            const { data, said } = await withSysIds(client, args, REFERENCES);
            const result = await client.createRecord('problem', data);
            return { ...result, ...said, summary: `Created problem ${result.number || result.sys_id}` };
        }
        case 'snow_prb_problem_read': {
            if (!args.number_or_sysid)
                throw new ServiceNowError('number_or_sysid is required', 'INVALID_REQUEST');
            return await oneByNumber(client, 'problem', 'problem', args.number_or_sysid);
        }
        case 'snow_prb_problem_modify': {
            requireWrite();
            if (!args.sys_id || !args.fields)
                throw new ServiceNowError('sys_id and fields are required', 'INVALID_REQUEST');
            const { data, said } = await withSysIds(client, args.fields, REFERENCES);
            const result = await client.updateRecord('problem', args.sys_id, data);
            return { ...result, ...said, summary: `Updated problem ${args.sys_id}` };
        }
        case 'snow_prb_problem_resolve': {
            requireWrite();
            if (args.sys_id)
                onlySysId(args.sys_id, 'sys_id', 'Nothing was sent.');
            if (!args.sys_id || !args.root_cause || !args.resolution_notes)
                throw new ServiceNowError('sys_id, root_cause, and resolution_notes are required', 'INVALID_REQUEST');
            const asked = args.resolution_code ?? RESOLUTIONS[0];
            if (!RESOLUTIONS.includes(asked)) {
                throw new ServiceNowError('resolution_code is "Fix Applied" or "Risk Accepted": a problem that is canceled '
                    + 'or a duplicate is closed, not resolved. Nothing was changed.', 'INVALID_REQUEST');
            }
            const state = STATES.problem.Resolved;
            const code = await choiceByLabel(client, ['problem'], 'resolution_code', asked, `Resolve it with snow_prb_problem_modify: fields.state ${state}, and the right fields.resolution_code.`);
            const result = await client.updateRecord('problem', args.sys_id, {
                state,
                resolution_code: code.value,
                cause_notes: args.root_cause,
                fix_notes: args.resolution_notes,
                resolved_at: glideDateTime(), // ARC-09-C184: the instance's format, in UTC — an ISO string was stored as the date alone
            });
            return (await tellState(client, result, {
                table: 'problem', sysId: args.sys_id, what: 'problem', value: state, label: 'Resolved',
            })).answer;
        }
        default:
            return null;
    }
}
