import { activeUnasked } from '../servicenow/own-columns.js';
import { ServiceNowError } from '../utils/errors.js';
import { requireWrite, requireScripting } from '../utils/permissions.js';
import { plain } from './atf-author.js';
import { notOverRest, notOverRestText } from './not-over-rest.js';
import { oneByName, onlySysId } from './one-record.js';
import { inQuery } from '../utils/query-value.js';
import { filterByLabel } from './states.js';
/** Activate has its own checks and conditions (`build-workflows/workflow-studio/flow-activate.md`); no page says that the field alone does the same. */
const NOT_CHECKED = 'Whether that does what Activate in Workflow Studio does was not checked.';
export function flowToolManifest() {
    return [
        {
            name: 'snow_flow_flows_index',
            description: 'List Flow Designer flows with optional filter by name, category, or active status',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Search flows by name or description' },
                    active: { type: 'boolean', description: 'Filter to active flows only (default true)' },
                    category: { type: 'string', description: 'Filter by category (e.g., "ITSM", "HR", "Security")' },
                    limit: { type: 'number', description: 'Max records to return (default 50)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_flow_flow_read',
            description: 'Get the record of a flow by its exact name or its sys_id. Its trigger and its actions are records of their own and are not read',
            inputSchema: {
                type: 'object',
                properties: {
                    name_or_sysid: { type: 'string', description: 'Exact name of the flow, or its sys_id' },
                },
                required: ['name_or_sysid'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_flow_flow_trigger',
            description: notOverRestText('snow_flow_flow_trigger'),
            inputSchema: {
                type: 'object',
                properties: {
                    flow_sys_id: { type: 'string', description: 'sys_id of the flow to trigger' },
                    inputs: { type: 'object', description: 'Key-value pairs for flow input variables' },
                },
                required: ['flow_sys_id'],
            },
            gate: 'write',
            mutates: true,
            unsupported: true,
        },
        {
            name: 'snow_flow_flow_execution_read',
            description: 'Get the status and details of a specific flow execution',
            inputSchema: {
                type: 'object',
                properties: {
                    execution_sysid: { type: 'string', description: 'sys_id of the flow execution to inspect' },
                },
                required: ['execution_sysid'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_flow_flow_executions_index',
            description: 'List recent executions of a flow with status (completed, error, running)',
            inputSchema: {
                type: 'object',
                properties: {
                    flow_sys_id: { type: 'string', description: 'sys_id of the parent flow' },
                    status: { type: 'string', description: 'Filter by the state of the run: its label on this instance (for example Running, Complete, Error, Cancelled), or the value that is stored' },
                    limit: { type: 'number', description: 'Max records to return (default 25)' },
                },
                required: ['flow_sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_flow_subflows_index',
            description: 'List available subflows that can be reused across flows',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Search subflows by name' },
                    active: { type: 'boolean', description: 'Filter to active subflows only (default true)' },
                    limit: { type: 'number', description: 'Max records to return (default 50)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_flow_subflow_read',
            description: 'Get the record of a subflow by its exact name or its sys_id. Its inputs, outputs and actions are records of their own and are not read',
            inputSchema: {
                type: 'object',
                properties: {
                    name_or_sysid: { type: 'string', description: 'Exact name of the subflow, or its sys_id' },
                },
                required: ['name_or_sysid'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_flow_action_instances_index',
            description: 'List reusable Flow Designer action instances available in the environment',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Search actions by name or category' },
                    category: { type: 'string', description: 'Filter by action category (e.g., "ServiceNow Core", "Integrations")' },
                    limit: { type: 'number', description: 'Max records to return (default 50)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_flow_process_automation_read',
            description: 'Get details of a Process Automation Designer playbook or process',
            inputSchema: {
                type: 'object',
                properties: {
                    name_or_sysid: { type: 'string', description: 'Exact name of the playbook or process, or its sys_id' },
                },
                required: ['name_or_sysid'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_flow_process_automations_index',
            description: 'List Process Automation Designer playbooks and processes',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Search by name or description' },
                    active: { type: 'boolean', description: 'Filter to active processes only (default true)' },
                    limit: { type: 'number', description: 'Max records to return (default 50)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        // ─── Flow Authoring ───────────────────────────────────────────────
        {
            name: 'snow_flow_flow_add',
            description: 'Create a new Flow Designer flow. **[Write]**',
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'Flow name' },
                    description: { type: 'string', description: 'Flow description' },
                    trigger_type: { type: 'string', description: 'Trigger type: record, schedule, inbound_email, rest (default record)' },
                    trigger_table: { type: 'string', description: 'Trigger table (for record triggers)' },
                    scope: { type: 'string', description: 'Application scope' },
                },
                required: ['name'],
            },
            gate: 'write',
            mutates: true,
            table: 'sys_hub_flow',
        },
        {
            name: 'snow_flow_subflow_add',
            description: 'Create a new reusable subflow. **[Write]**',
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'Subflow name' },
                    description: { type: 'string', description: 'Subflow description' },
                    inputs: { type: 'array', items: { type: 'object' }, description: 'Input variable definitions [{name, type, mandatory}]' },
                    scope: { type: 'string', description: 'Application scope' },
                },
                required: ['name'],
            },
            gate: 'write',
            mutates: true,
            table: 'sys_hub_subflow',
        },
        {
            name: 'snow_flow_flow_action_add',
            description: 'Create a custom Flow Designer action. **[Scripting]**',
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'Action name' },
                    description: { type: 'string', description: 'Action description' },
                    inputs: { type: 'array', items: { type: 'object' }, description: 'Input definitions [{name, type, mandatory}]' },
                    outputs: { type: 'array', items: { type: 'object' }, description: 'Output definitions [{name, type}]' },
                    script: { type: 'string', description: 'Action script body' },
                },
                required: ['name'],
            },
            gate: 'scripting',
            mutates: true,
            table: 'sys_hub_action_type_definition',
        },
        {
            name: 'snow_flow_flow_publish',
            description: `Set active to true on the record of a flow or subflow. ${NOT_CHECKED} **[Write]**`,
            inputSchema: {
                type: 'object',
                properties: {
                    flow_sys_id: { type: 'string', description: 'Flow or subflow sys_id' },
                    type: { type: 'string', description: 'Type: flow or subflow (default flow)' },
                },
                required: ['flow_sys_id'],
            },
            gate: 'write',
            mutates: true,
        },
        {
            name: 'snow_flow_flow_test',
            description: notOverRestText('snow_flow_flow_test'),
            inputSchema: {
                type: 'object',
                properties: {
                    flow_sys_id: { type: 'string', description: 'Flow sys_id to test' },
                    test_inputs: { type: 'object', description: 'Test input values' },
                },
                required: ['flow_sys_id'],
            },
            gate: 'write',
            mutates: true,
            unsupported: true,
        },
        {
            name: 'snow_flow_flow_error_log_read',
            description: 'The runs of a flow that ended in error, the newest first. The messages of the flow engine stand in sys_flow_log and are not read',
            inputSchema: {
                type: 'object',
                properties: {
                    flow_sys_id: { type: 'string', description: 'Flow sys_id' },
                    days: { type: 'number', description: 'Look-back period in days (default 7)' },
                    limit: { type: 'number', description: 'Max records (default 25)' },
                },
                required: ['flow_sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
    ];
}
/**
 * The runs. A record of it stores the state of the run (`markdown/build-workflows/workflow-studio/flow-reporting.md`); that the column is called `state` is on no page and
 * waits for an instance (scripts/read-table-facts.mjs, ARC-09-C343). So it is asked for before a filter goes by it.
 */
const RUNS = 'sys_flow_context';
/** `markdown/build-workflows/workflow-studio/flow-reporting.md:47-54` */
const RUNS_KEPT = 'By default the instance keeps a completed run for two weeks and one in error or cancelled for six: an older run is not here, and that is no proof that there was none.';
export async function dispatchFlowAction(client, name, args) {
    switch (name) {
        case 'snow_flow_flows_index': {
            const parts = [];
            if (args.active !== false)
                parts.push('active=true');
            if (args.category)
                parts.push(`category=${inQuery(args.category)}`);
            if (args.query)
                parts.push(`nameCONTAINS${inQuery(args.query)}^ORdescriptionCONTAINS${inQuery(args.query)}`);
            return await client.queryRecords({ table: 'sys_hub_flow', query: parts.join('^') || '', unasked: activeUnasked(args), limit: args.limit ?? 50 });
        }
        case 'snow_flow_flow_read': {
            if (!args.name_or_sysid)
                throw new ServiceNowError('name_or_sysid is required', 'INVALID_REQUEST');
            return await oneByName(client, args.name_or_sysid, { table: 'sys_hub_flow', what: 'flow', by: ['name'], apart: ['sys_scope', 'active'] });
        }
        case 'snow_flow_flow_trigger': {
            requireWrite();
            throw notOverRest('snow_flow_flow_trigger');
        }
        case 'snow_flow_flow_execution_read': {
            if (!args.execution_sysid)
                throw new ServiceNowError('execution_sysid is required', 'INVALID_REQUEST');
            return await client.getRecord('sys_flow_context', args.execution_sysid);
        }
        case 'snow_flow_flow_executions_index': {
            if (!args.flow_sys_id)
                throw new ServiceNowError('flow_sys_id is required', 'INVALID_REQUEST');
            const parts = [`flow=${onlySysId(args.flow_sys_id, 'flow_sys_id')}`];
            const unsure = [];
            if (args.status)
                await client.checkField(RUNS, 'state', 'Leave status out.');
            if (args.status)
                parts.push(await filterByLabel(client, RUNS, 'state', args.status, unsure));
            const runs = await client.queryRecords({ table: RUNS, query: parts.join('^'), unsure, orderBy: '-sys_created_on', limit: args.limit ?? 25 });
            if (args.status && runs.count === 0 && !runs.rows_left_out)
                await client.confirmNothing(RUNS, 'state', 'Leave status out.');
            return { ...runs, kept: RUNS_KEPT };
        }
        case 'snow_flow_subflows_index': {
            const parts = [];
            if (args.active !== false)
                parts.push('active=true');
            if (args.query)
                parts.push(`nameCONTAINS${inQuery(args.query)}`);
            return await client.queryRecords({ table: 'sys_hub_subflow', query: parts.join('^') || '', unasked: activeUnasked(args), limit: args.limit ?? 50 });
        }
        case 'snow_flow_subflow_read': {
            if (!args.name_or_sysid)
                throw new ServiceNowError('name_or_sysid is required', 'INVALID_REQUEST');
            return await oneByName(client, args.name_or_sysid, { table: 'sys_hub_subflow', what: 'subflow', by: ['name'], apart: ['sys_scope', 'active'] });
        }
        case 'snow_flow_action_instances_index': {
            const parts = [];
            if (args.category)
                parts.push(`category=${inQuery(args.category)}`);
            if (args.query)
                parts.push(`nameCONTAINS${inQuery(args.query)}`);
            return await client.queryRecords({ table: 'sys_hub_action_instance', query: parts.join('^') || '', limit: args.limit ?? 50 });
        }
        case 'snow_flow_process_automation_read': {
            if (!args.name_or_sysid)
                throw new ServiceNowError('name_or_sysid is required', 'INVALID_REQUEST');
            return await oneByName(client, args.name_or_sysid, { table: 'pa_process', what: 'process', by: ['name'], apart: ['sys_scope', 'active'] });
        }
        case 'snow_flow_process_automations_index': {
            const parts = [];
            if (args.active !== false)
                parts.push('active=true');
            if (args.query)
                parts.push(`nameCONTAINS${inQuery(args.query)}^ORdescriptionCONTAINS${inQuery(args.query)}`);
            return await client.queryRecords({ table: 'pa_process', query: parts.join('^') || '', unasked: activeUnasked(args), limit: args.limit ?? 50 });
        }
        case 'snow_flow_flow_add': {
            requireWrite();
            if (!args.name)
                throw new ServiceNowError('name is required', 'INVALID_REQUEST');
            const result = await client.createRecord('sys_hub_flow', { name: args.name, active: 'false', ...(args.description ? { description: args.description } : {}), ...(args.trigger_type ? { trigger_type: args.trigger_type } : {}), ...(args.trigger_table ? { trigger_table: args.trigger_table } : {}), ...(args.scope ? { sys_scope: args.scope } : {}) });
            return { action: 'created', ...result };
        }
        case 'snow_flow_subflow_add': {
            requireWrite();
            if (!args.name)
                throw new ServiceNowError('name is required', 'INVALID_REQUEST');
            const result = await client.createRecord('sys_hub_subflow', { name: args.name, active: 'false', ...(args.description ? { description: args.description } : {}), ...(args.scope ? { sys_scope: args.scope } : {}) });
            return { action: 'created', ...result };
        }
        case 'snow_flow_flow_action_add': {
            requireScripting();
            if (!args.name)
                throw new ServiceNowError('name is required', 'INVALID_REQUEST');
            const result = await client.createRecord('sys_hub_action_type_definition', { name: args.name, ...(args.description ? { description: args.description } : {}), ...(args.script ? { script: args.script } : {}) });
            return { action: 'created', ...result };
        }
        case 'snow_flow_flow_publish': {
            requireWrite();
            if (!args.flow_sys_id)
                throw new ServiceNowError('flow_sys_id is required', 'INVALID_REQUEST');
            const table = args.type === 'subflow' ? 'sys_hub_subflow' : 'sys_hub_flow';
            const result = await client.updateRecord(table, args.flow_sys_id, { active: 'true' });
            const active = plain(result.active);
            return { ...result, action: active === 'true' ? 'set_active' : 'not_active', summary: active === 'true'
                    ? `The flow record now reads active: true. ${NOT_CHECKED}`
                    : `The flow record does not read active: true: ${active === undefined ? 'the answer does not show the field' : `it reads "${active}"`}. Open the flow in Workflow Studio and select Activate.` };
        }
        case 'snow_flow_flow_test': {
            requireWrite();
            throw notOverRest('snow_flow_flow_test');
        }
        case 'snow_flow_flow_error_log_read': {
            if (!args.flow_sys_id)
                throw new ServiceNowError('flow_sys_id is required', 'INVALID_REQUEST');
            const days = args.days || 7;
            const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 19).replace('T', ' ');
            await client.checkField(RUNS, 'state', 'So the runs that failed cannot be told from the others: read all of them with snow_flow_flow_executions_index.');
            const unsure = [];
            const failed = await filterByLabel(client, RUNS, 'state', 'error', unsure, 'Which of them is a run that failed is not known: read all runs with snow_flow_flow_executions_index.');
            const runs = await client.queryRecords({ table: RUNS, query: `flow=${onlySysId(args.flow_sys_id, 'flow_sys_id')}^${failed}^sys_created_on>=${since}`, unsure, orderBy: '-sys_created_on', limit: args.limit ?? 25 });
            if (runs.count === 0 && !runs.rows_left_out)
                await client.confirmNothing(RUNS, 'state', 'So it is not known whether a run failed.');
            return { ...runs, kept: RUNS_KEPT };
        }
        default:
            return null;
    }
}
