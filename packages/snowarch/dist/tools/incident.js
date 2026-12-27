import { requireForTable } from '../utils/table-family.js';
import { ServiceNowError } from '../utils/errors.js';
import { oneByNumber } from './one-record.js';
import { requireWrite } from '../utils/permissions.js';
import { CI, GROUP, USER, withSysIds } from './references.js';
import { STATES, tellState } from './states.js';
import { glideDateTime } from '../utils/glide-time.js';
/** ARC-09-C338: these stand for records, in the arguments of the add tool and in the fields of the modify tool. */
const REFERENCES = { caller_id: USER, assigned_to: USER, assignment_group: GROUP, cmdb_ci: CI };
const { Resolved, Closed } = STATES.incident;
export function incidentToolManifest() {
    return [
        {
            name: 'snow_inc_incident_add',
            description: 'Create a new incident record (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    short_description: { type: 'string', description: 'Brief description of the issue' },
                    urgency: { type: 'number', description: '1=High, 2=Medium, 3=Low' },
                    impact: { type: 'number', description: '1=High, 2=Medium, 3=Low' },
                    priority: { type: 'number', description: '1=Critical, 2=High, 3=Moderate, 4=Low' },
                    description: { type: 'string', description: 'Detailed description' },
                    assignment_group: { type: 'string', description: 'Assignment group name or sys_id' },
                    caller_id: { type: 'string', description: 'Caller: user name, e-mail address or sys_id' },
                    category: { type: 'string', description: 'Incident category' },
                    subcategory: { type: 'string', description: 'Incident subcategory' },
                },
                required: ['short_description'],
            },
            gate: 'write',
            mutates: true,
            table: 'incident',
        },
        {
            name: 'snow_inc_incident_read',
            description: 'Get full details of an incident by number (e.g. INC0012345) or sys_id',
            inputSchema: {
                type: 'object',
                properties: {
                    number_or_sysid: { type: 'string', description: 'Incident number (INC...) or sys_id' },
                },
                required: ['number_or_sysid'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_inc_incident_modify',
            description: 'Update fields on an existing incident (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'System ID of the incident' },
                    fields: { type: 'object', description: 'Key-value pairs to update (e.g., {"state": "2", "urgency": "1"})' },
                },
                required: ['sys_id', 'fields'],
            },
            gate: 'write',
            mutates: true,
            table: 'incident',
        },
        {
            name: 'snow_inc_incident_resolve',
            description: 'Resolve an incident with resolution code and notes (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'System ID of the incident' },
                    resolution_code: { type: 'string', description: 'Resolution code (e.g., "Solved (Permanently)")' },
                    resolution_notes: { type: 'string', description: 'Details of how the incident was resolved' },
                },
                required: ['sys_id', 'resolution_code', 'resolution_notes'],
            },
            gate: 'write',
            mutates: true,
            table: 'incident',
        },
        {
            name: 'snow_inc_incident_close',
            description: 'Close a resolved incident (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'System ID of the incident' },
                },
                required: ['sys_id'],
            },
            gate: 'write',
            mutates: true,
            table: 'incident',
        },
        {
            name: 'snow_inc_work_note_annotate',
            description: 'Add an internal work note to any ITSM record (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    table: { type: 'string', description: 'Table name (e.g., "incident", "change_request")' },
                    sys_id: { type: 'string', description: 'System ID of the record' },
                    note: { type: 'string', description: 'Work note text (internal, not visible to end user)' },
                },
                required: ['table', 'sys_id', 'note'],
            },
            gate: 'write',
            mutates: true,
        },
        {
            name: 'snow_inc_comment_annotate',
            description: 'Add a customer-visible comment to any ITSM record (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    table: { type: 'string', description: 'Table name (e.g., "incident")' },
                    sys_id: { type: 'string', description: 'System ID of the record' },
                    comment: { type: 'string', description: 'Comment text (visible to end user/caller)' },
                },
                required: ['table', 'sys_id', 'comment'],
            },
            gate: 'write',
            mutates: true,
        },
    ];
}
export async function dispatchIncidentAction(client, name, args) {
    switch (name) {
        case 'snow_inc_incident_add': {
            requireWrite();
            if (!args.short_description)
                throw new ServiceNowError('short_description is required', 'INVALID_REQUEST');
            const { data, said } = await withSysIds(client, args, REFERENCES);
            const result = await client.createRecord('incident', data);
            return { ...result, ...said, summary: `Created incident ${result.number || result.sys_id}` };
        }
        case 'snow_inc_incident_read': {
            if (!args.number_or_sysid)
                throw new ServiceNowError('number_or_sysid is required', 'INVALID_REQUEST');
            return await oneByNumber(client, 'incident', 'incident', args.number_or_sysid);
        }
        case 'snow_inc_incident_modify': {
            requireWrite();
            if (!args.sys_id || !args.fields)
                throw new ServiceNowError('sys_id and fields are required', 'INVALID_REQUEST');
            const { data, said } = await withSysIds(client, args.fields, REFERENCES);
            const result = await client.updateRecord('incident', args.sys_id, data);
            return { ...result, ...said, summary: `Updated incident ${args.sys_id}` };
        }
        case 'snow_inc_incident_resolve': {
            requireWrite();
            if (!args.sys_id || !args.resolution_code || !args.resolution_notes)
                throw new ServiceNowError('sys_id, resolution_code, and resolution_notes are required', 'INVALID_REQUEST');
            const result = await client.updateRecord('incident', args.sys_id, {
                state: Resolved,
                close_code: args.resolution_code,
                close_notes: args.resolution_notes,
                resolved_at: glideDateTime(), // ARC-09-C184: the instance's format, in UTC — an ISO string was stored as the date alone
            });
            return (await tellState(client, result, {
                table: 'incident', sysId: args.sys_id, what: 'incident', value: Resolved, label: 'Resolved',
            })).answer;
        }
        case 'snow_inc_incident_close': {
            requireWrite();
            if (!args.sys_id)
                throw new ServiceNowError('sys_id is required', 'INVALID_REQUEST');
            const result = await client.updateRecord('incident', args.sys_id, { state: Closed });
            return (await tellState(client, result, {
                table: 'incident', sysId: args.sys_id, what: 'incident', value: Closed, label: 'Closed',
            })).answer;
        }
        case 'snow_inc_work_note_annotate': {
            requireForTable(args.table);
            if (!args.table || !args.sys_id || !args.note)
                throw new ServiceNowError('table, sys_id, and note are required', 'INVALID_REQUEST');
            const result = await client.updateRecord(args.table, args.sys_id, { work_notes: args.note });
            return { ...result, summary: `Added work note to ${args.table} ${args.sys_id}` };
        }
        case 'snow_inc_comment_annotate': {
            requireForTable(args.table);
            if (!args.table || !args.sys_id || !args.comment)
                throw new ServiceNowError('table, sys_id, and comment are required', 'INVALID_REQUEST');
            const result = await client.updateRecord(args.table, args.sys_id, { comments: args.comment });
            return { ...result, summary: `Added comment to ${args.table} ${args.sys_id}` };
        }
        default:
            return null;
    }
}
