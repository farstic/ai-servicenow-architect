// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * Change Request Management tools.
 * Read tools: Tier 0. Write tools: Tier 1 (WRITE_ENABLED=true).
 */
import { inEveryPart } from '../servicenow/client.js';
import { ServiceNowError } from '../utils/errors.js';
import { requireWrite } from '../utils/permissions.js';
import { listAnswer, pageOf } from '../utils/list-page.js';
import { SYS_ID, oneByNumber, idByNumber } from './one-record.js';
import { plain } from './atf-author.js';
import { CI, GROUP, USER, withSysIds } from './references.js';
import { STATES, choiceFilter, choiceOf, shown, stateWords, tellState } from './states.js';
import { inQuery } from '../utils/query-value.js';
const CHANGE = STATES.change_request;
/** ARC-09-C338: these stand for records, in the arguments of the add tool and in the fields of the modify tool. */
const REFERENCES = { assignment_group: GROUP, assigned_to: USER, cmdb_ci: CI };
/** The state after New, by type (`markdown/it-service-management/change-management/t_CreateAChange.md:391-397`). */
const AFTER_NEW = {
    normal: 'Assess', emergency: 'Authorize', standard: 'Scheduled',
};
/** ARC-09-C334 and C383: a standard change is pre-approved and comes from its template (`change-types.md`), so no tool here makes one. */
export function refuseStandard(type) {
    if (String(type ?? '').trim().toLowerCase() !== 'standard')
        return;
    throw new ServiceNowError('A standard change comes from its approved template. Made here, without one, it would go ahead without assessment or approval. '
        + 'Use type normal or emergency, or order the standard change from its catalog. Nothing was sent.', 'INVALID_REQUEST');
}
export function changeToolManifest() {
    return [
        {
            name: 'snow_chg_change_request_add',
            description: 'Create a new change request (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    short_description: { type: 'string', description: 'Brief description of the change' },
                    description: { type: 'string', description: 'Detailed description and justification' },
                    type: { type: 'string', description: 'Change type: "normal" or "emergency". A standard change comes from its template, in the catalog, and is refused here' },
                    category: { type: 'string', description: 'Change category (e.g. "Software", "Hardware", "Network")' },
                    risk: { type: 'string', description: 'Risk, as the number that this instance stores (sys_choice, name=change_request, element=risk): it differs between instances' },
                    impact: { type: 'string', description: 'Impact: "1"=High, "2"=Medium, "3"=Low' },
                    priority: { type: 'string', description: 'Priority: "1"=Critical, "2"=High, "3"=Moderate, "4"=Low' },
                    assignment_group: { type: 'string', description: 'Assignment group name or sys_id' },
                    assigned_to: { type: 'string', description: 'Assignee: user name, e-mail address or sys_id' },
                    start_date: { type: 'string', description: 'Planned start date (ISO: YYYY-MM-DD HH:MM:SS)' },
                    end_date: { type: 'string', description: 'Planned end date (ISO: YYYY-MM-DD HH:MM:SS)' },
                    implementation_plan: { type: 'string', description: 'Step-by-step implementation plan' },
                    backout_plan: { type: 'string', description: 'Rollback plan if change fails' },
                    test_plan: { type: 'string', description: 'Testing and validation steps' },
                    cmdb_ci: { type: 'string', description: 'Affected CI: name or sys_id' },
                },
                required: ['short_description', 'type'],
            },
            gate: 'write',
            mutates: true,
            table: 'change_request',
        },
        {
            name: 'snow_chg_change_request_read',
            description: 'Get full details of a change request by number (CHG...) or sys_id',
            inputSchema: {
                type: 'object',
                properties: {
                    number_or_sysid: { type: 'string', description: 'Change number (CHG...) or sys_id' },
                },
                required: ['number_or_sysid'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_chg_change_request_modify',
            description: 'Update fields on a change request (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'System ID of the change request' },
                    fields: { type: 'object', description: 'Key-value pairs to update' },
                },
                required: ['sys_id', 'fields'],
            },
            gate: 'write',
            mutates: true,
            table: 'change_request',
        },
        {
            name: 'snow_chg_change_requests_index',
            description: 'List change requests with optional filtering by state or query',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Encoded query filter' },
                    state: {
                        type: 'string',
                        description: 'Filter by state: new, assess, authorize, scheduled, implement, review, closed, canceled, '
                            + 'open (active=true), or a number',
                    },
                    limit: { type: 'number', description: 'Max records (default: 10)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_chg_change_for_approval_submit',
            description: 'Submit a change request in New for approval: a normal one goes to Assess, an emergency to '
                + 'Authorize, a standard one to Scheduled. Reports the state and the approvals that are waiting '
                + '(requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'System ID of the change request' },
                },
                required: ['sys_id'],
            },
            gate: 'write',
            // It calls updateRecord on change_request. Declared `false` until ARC-04-S09, which kept it out of the
            // generated §2.1 ask-list — a write that never prompted.
            mutates: true,
            table: 'change_request',
        },
        {
            name: 'snow_chg_change_request_close',
            description: 'Close a change request with close code and notes (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'System ID of the change request' },
                    close_code: { type: 'string', description: 'Close code (e.g., "successful", "unsuccessful")' },
                    close_notes: { type: 'string', description: 'Closure notes' },
                },
                required: ['sys_id', 'close_code', 'close_notes'],
            },
            gate: 'write',
            mutates: true,
            table: 'change_request',
        },
        {
            name: 'snow_chg_cab_meeting_schedule',
            description: '[Write] Set the CAB date of a change and mark that it needs the CAB. No meeting is created and nobody is invited: a meeting is made in Change > Change Advisory Board > My CAB Meetings.',
            inputSchema: {
                type: 'object',
                properties: {
                    change_id: { type: 'string', description: 'Change request number (CHG...) or sys_id' },
                    date: { type: 'string', description: 'CAB date (ISO)' },
                    duration_minutes: { type: 'number', description: 'Planned minutes, for the work note' },
                    attendees: { type: 'string', description: 'Comma-separated group names, for the work note' },
                },
                required: ['change_id', 'date'],
            },
            gate: 'write',
            mutates: true,
            table: 'change_request',
        },
    ];
}
/**
 * Who has to approve a change now. `sysapproval` names the record
 * (`markdown/it-service-management/change-management/state-model-activate-tasks.md:55-56`). The change is written
 * when this runs, so approvals that cannot be read are said and not thrown; after a refused sign-in they are not
 * asked for.
 */
async function approvalsWaiting(client, sysId, refused, none) {
    const unread = (code) => ({ summary: `Its approvals could not be read (${code}).` });
    if (refused === 'AUTHENTICATION_FAILED')
        return unread(refused);
    try {
        const resp = await client.queryRecords({
            table: 'sysapproval_approver', query: `sysapproval=${inQuery(sysId)}^state=requested`, fields: 'sys_id,approver',
            displayValue: 'all', limit: 20,
        });
        const waiting = resp.total ?? resp.count;
        return {
            approvals_read: pageOf(resp),
            approvals: resp.records.map((r) => ({ sys_id: plain(r.sys_id), approver: choiceOf(r.approver)?.label })),
            summary: waiting > 0 ? `${waiting} approval(s) are waiting, see approvals.`
                : none ?? 'No approval is waiting yet. The instance can make them after this answer: look again with '
                    + `snow_cat_approvals_index, query sysapproval=${inQuery(sysId)}.`,
        };
    }
    catch (e) {
        return unread(e instanceof ServiceNowError ? e.code : 'QUERY_FAILED');
    }
}
export async function dispatchChangeAction(client, name, args) {
    switch (name) {
        case 'snow_chg_change_request_add': {
            requireWrite();
            if (!args.short_description || !args.type)
                throw new ServiceNowError('short_description and type are required', 'INVALID_REQUEST');
            refuseStandard(args.type);
            const change = {
                short_description: args.short_description,
                type: args.type,
            };
            if (args.description)
                change.description = args.description;
            if (args.category)
                change.category = args.category;
            if (args.risk)
                change.risk = args.risk;
            if (args.impact)
                change.impact = args.impact;
            if (args.priority)
                change.priority = args.priority;
            if (args.assignment_group)
                change.assignment_group = args.assignment_group;
            if (args.assigned_to)
                change.assigned_to = args.assigned_to;
            if (args.start_date)
                change.start_date = args.start_date;
            if (args.end_date)
                change.end_date = args.end_date;
            if (args.implementation_plan)
                change.implementation_plan = args.implementation_plan;
            if (args.backout_plan)
                change.backout_plan = args.backout_plan;
            if (args.test_plan)
                change.test_plan = args.test_plan;
            if (args.cmdb_ci)
                change.cmdb_ci = args.cmdb_ci;
            const { data, said } = await withSysIds(client, change, REFERENCES);
            const result = await client.createRecord('change_request', data);
            return { ...result, ...said, summary: `Created change request: ${result.number || result.sys_id}` };
        }
        case 'snow_chg_change_request_read': {
            if (!args.number_or_sysid)
                throw new ServiceNowError('number_or_sysid is required', 'INVALID_REQUEST');
            return await oneByNumber(client, 'change_request', 'change request', args.number_or_sysid);
        }
        case 'snow_chg_change_request_modify': {
            requireWrite();
            if (!args.sys_id || !args.fields)
                throw new ServiceNowError('sys_id and fields are required', 'INVALID_REQUEST');
            const { data, said } = await withSysIds(client, args.fields, REFERENCES);
            const result = await client.updateRecord('change_request', args.sys_id, data);
            return { ...result, ...said, summary: `Updated change request ${args.sys_id}` };
        }
        case 'snow_chg_change_requests_index': {
            const query = inEveryPart(args.query, args.state || args.state === 0 ? choiceFilter('state', args.state, stateWords(CHANGE)) : '');
            const resp = await client.queryRecords({ table: 'change_request', query, asked: args.query, limit: args.limit || 10 });
            return listAnswer(resp, 'records');
        }
        case 'snow_chg_change_for_approval_submit': {
            requireWrite();
            if (!args.sys_id)
                throw new ServiceNowError('sys_id is required', 'INVALID_REQUEST');
            const record = await client.getRecord('change_request', args.sys_id, 'type,state', 'all');
            const [state, type] = [choiceOf(record?.state), choiceOf(record?.type)];
            const change = `Change request ${args.sys_id}`;
            if (state?.value !== CHANGE.New) {
                throw new ServiceNowError(`${change} is in ${state ? shown(state) : 'a state that cannot be read'}, and only `
                    + 'one in New is submitted. Going back to New can cancel approvals that are waiting, so this tool does not '
                    + 'do it. Nothing was changed.', 'INVALID_REQUEST');
            }
            const label = AFTER_NEW[type?.value ?? ''];
            if (!label) {
                throw new ServiceNowError(`${change} has the type "${type?.value ?? ''}", and the documentation names the `
                    + `state after New for ${Object.keys(AFTER_NEW).join(', ')} only. Set it with `
                    + 'snow_chg_change_request_modify, fields.state. Nothing was changed.', 'INVALID_REQUEST');
            }
            const result = await client.updateRecord('change_request', args.sys_id, { state: CHANGE[label] });
            const { answer, code } = await tellState(client, result, {
                table: 'change_request', sysId: args.sys_id, what: 'change request', did: 'Submitted',
                value: CHANGE[label], label,
            });
            // ARC-09-C383: nobody approves a standard change, so nothing is promised for it.
            const none = type?.value !== 'standard' ? undefined
                : `A standard change needs no approval${answer.state === CHANGE.Scheduled ? ': it is Scheduled now' : ''}.`;
            const approvals = await approvalsWaiting(client, args.sys_id, code, none);
            return { ...answer, ...approvals, summary: `${answer.summary} ${approvals.summary}` };
        }
        case 'snow_chg_change_request_close': {
            requireWrite();
            if (!args.sys_id || !args.close_code || !args.close_notes)
                throw new ServiceNowError('sys_id, close_code, and close_notes are required', 'INVALID_REQUEST');
            const result = await client.updateRecord('change_request', args.sys_id, {
                state: CHANGE.Closed,
                close_code: args.close_code,
                close_notes: args.close_notes,
            });
            return (await tellState(client, result, {
                table: 'change_request', sysId: args.sys_id, what: 'change request', value: CHANGE.Closed, label: 'Closed',
            })).answer;
        }
        case 'snow_chg_cab_meeting_schedule': {
            requireWrite();
            if (!args.change_id || !args.date)
                throw new ServiceNowError('change_id and date are required', 'INVALID_REQUEST');
            let sysId = args.change_id;
            if (!SYS_ID.test(args.change_id))
                sysId = await idByNumber(client, 'change_request', 'change request', args.change_id, 'Nothing was written.');
            const planned = [args.duration_minutes && `${args.duration_minutes} minutes`, args.attendees && `with ${args.attendees}`].filter(Boolean).join(', ');
            const result = await client.updateRecord('change_request', sysId, {
                cab_date: args.date,
                cab_required: 'true',
                work_notes: `CAB date set to ${args.date}.${planned && ` Planned: ${planned}.`} No CAB meeting was created and nobody was invited.`,
            });
            return { ...result, summary: `Set the CAB date of change ${args.change_id} to ${plain(result.cab_date) ?? args.date}; no meeting was created and nobody was invited.` };
        }
        default:
            return null;
    }
}
