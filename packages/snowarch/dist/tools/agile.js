// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * Agile/Scrum tools.
 * Read tools: Tier 0. Write tools: Tier 1 (WRITE_ENABLED=true).
 * Tables: rm_story, rm_epic, rm_scrum_task
 */
import { nameOrNone, onlySysId } from './one-record.js';
import { ServiceNowError } from '../utils/errors.js';
import { requireWrite } from '../utils/permissions.js';
import { listAnswer } from '../utils/list-page.js';
import { SYS_ID_ONLY, USER, refersTo, task, withSysIds } from './references.js';
import { STATES, choiceFilter, filterByLabel, stateWords } from './states.js';
const TABLE_PREFIX = process.env.AGILE_TABLE_PREFIX || 'rm_';
const SPRINT = task(`${TABLE_PREFIX}sprint`, 'sprint');
/** ARC-09-C338: these stand for records, in the arguments of the add tool and in the fields of the modify tool. */
const STORY_REFERENCES = { sprint: SPRINT, epic: task(`${TABLE_PREFIX}epic`, 'epic'), assigned_to: USER };
const EPIC_REFERENCES = { project: SYS_ID_ONLY, assigned_to: USER };
const SCRUM_TASK_REFERENCES = { story: task(`${TABLE_PREFIX}story`, 'story'), assigned_to: USER };
export function agileToolManifest() {
    return [
        {
            name: 'snow_agile_story_add',
            description: 'Create a new agile story/user story (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    short_description: { type: 'string', description: 'Story title' },
                    story_points: { type: 'number', description: 'Story point estimate' },
                    sprint: { type: 'string', description: 'Sprint: name, number or sys_id' },
                    epic: { type: 'string', description: 'Epic: name, number or sys_id' },
                    description: { type: 'string', description: 'Story description and acceptance criteria' },
                    assigned_to: { type: 'string', description: 'User name, e-mail address or sys_id' },
                },
                required: ['short_description'],
            },
            gate: 'write',
            mutates: true,
            table: 'rm_story',
        },
        {
            name: 'snow_agile_story_modify',
            description: 'Update an agile story (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'System ID of the story' },
                    fields: { type: 'object', description: 'Key-value pairs to update' },
                },
                required: ['sys_id', 'fields'],
            },
            gate: 'write',
            mutates: true,
            table: 'rm_story',
        },
        {
            name: 'snow_agile_stories_index',
            description: 'List agile stories with optional sprint or state filter',
            inputSchema: {
                type: 'object',
                properties: {
                    sprint: { type: 'string', description: 'Filter by sprint: name, number or sys_id' },
                    state: { type: 'string', description: 'Filter by state: draft, ready, work_in_progress, ready_for_testing, testing, complete, open (every active story), or the number that is stored' },
                    limit: { type: 'number', description: 'Max results (default: 20)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_agile_epic_add',
            description: 'Create a new epic (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    short_description: { type: 'string', description: 'Epic title' },
                    description: { type: 'string', description: 'Epic description and goals' },
                    project: { type: 'string', description: 'Project sys_id' },
                },
                required: ['short_description'],
            },
            gate: 'write',
            mutates: true,
            table: 'rm_epic',
        },
        {
            name: 'snow_agile_epic_modify',
            description: 'Update an epic (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'System ID of the epic' },
                    fields: { type: 'object', description: 'Key-value pairs to update' },
                },
                required: ['sys_id', 'fields'],
            },
            gate: 'write',
            mutates: true,
            table: 'rm_epic',
        },
        {
            name: 'snow_agile_epics_index',
            description: 'List epics with optional project or state filter',
            inputSchema: {
                type: 'object',
                properties: {
                    project: { type: 'string', description: 'Filter by project sys_id' },
                    state: { type: 'string', description: 'Filter by state: its label on this instance, or the number that is stored' },
                    limit: { type: 'number', description: 'Max results (default: 20)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_agile_scrum_task_add',
            description: 'Create a scrum task (sub-task of a story) (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    short_description: { type: 'string', description: 'Task title' },
                    story_sys_id: { type: 'string', description: 'Parent story: sys_id or number' },
                    assigned_to: { type: 'string', description: 'Assignee: user name, e-mail address or sys_id' },
                },
                required: ['short_description'],
            },
            gate: 'write',
            mutates: true,
            table: 'rm_scrum_task',
        },
        {
            name: 'snow_agile_scrum_task_modify',
            description: 'Update a scrum task (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'System ID of the scrum task' },
                    fields: { type: 'object', description: 'Key-value pairs to update' },
                },
                required: ['sys_id', 'fields'],
            },
            gate: 'write',
            mutates: true,
            table: 'rm_scrum_task',
        },
        {
            name: 'snow_agile_scrum_tasks_index',
            description: 'List scrum tasks, optionally filtered by story',
            inputSchema: {
                type: 'object',
                properties: {
                    story_sys_id: { type: 'string', description: 'Filter by parent story sys_id' },
                    assigned_to: { type: 'string', description: 'Filter by assignee: user name, e-mail address or sys_id' },
                    limit: { type: 'number', description: 'Max results (default: 20)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
    ];
}
export async function dispatchAgileAction(client, name, args) {
    const storyTable = `${TABLE_PREFIX}story`;
    const epicTable = `${TABLE_PREFIX}epic`;
    const scrumTaskTable = `${TABLE_PREFIX}scrum_task`;
    switch (name) {
        case 'snow_agile_story_add': {
            requireWrite();
            if (!args.short_description)
                throw new ServiceNowError('short_description is required', 'INVALID_REQUEST');
            const { data, said } = await withSysIds(client, args, STORY_REFERENCES);
            const result = await client.createRecord(storyTable, data);
            return { ...result, ...said, summary: `Created story ${result.number || result.sys_id}` };
        }
        case 'snow_agile_story_modify': {
            requireWrite();
            if (!args.sys_id || !args.fields)
                throw new ServiceNowError('sys_id and fields are required', 'INVALID_REQUEST');
            const { data, said } = await withSysIds(client, args.fields, STORY_REFERENCES);
            return { ...await client.updateRecord(storyTable, args.sys_id, data), ...said };
        }
        case 'snow_agile_stories_index': {
            const parts = [];
            if (args.sprint)
                parts.push(refersTo('sprint', args.sprint, SPRINT));
            if (args.state)
                parts.push(choiceFilter('state', args.state, stateWords(STATES.rm_story)));
            const resp = await client.queryRecords({ table: storyTable, query: parts.join('^') || undefined, limit: args.limit || 20, fields: 'sys_id,number,short_description,state,story_points,sprint,epic,assigned_to' });
            await nameOrNone(client, resp, args.sprint, SPRINT);
            return listAnswer(resp, 'stories');
        }
        case 'snow_agile_epic_add': {
            requireWrite();
            if (!args.short_description)
                throw new ServiceNowError('short_description is required', 'INVALID_REQUEST');
            const { data, said } = await withSysIds(client, args, EPIC_REFERENCES);
            const result = await client.createRecord(epicTable, data);
            return { ...result, ...said, summary: `Created epic ${result.number || result.sys_id}` };
        }
        case 'snow_agile_epic_modify': {
            requireWrite();
            if (!args.sys_id || !args.fields)
                throw new ServiceNowError('sys_id and fields are required', 'INVALID_REQUEST');
            const { data, said } = await withSysIds(client, args.fields, EPIC_REFERENCES);
            return { ...await client.updateRecord(epicTable, args.sys_id, data), ...said };
        }
        case 'snow_agile_epics_index': {
            const parts = [];
            if (args.project)
                parts.push(`project=${onlySysId(args.project, 'project')}`);
            const unsure = [];
            if (args.state)
                parts.push(await filterByLabel(client, epicTable, 'state', args.state, unsure));
            const resp = await client.queryRecords({ table: epicTable, query: parts.join('^') || undefined, unsure, limit: args.limit || 20 });
            return listAnswer(resp, 'epics');
        }
        case 'snow_agile_scrum_task_add': {
            requireWrite();
            if (!args.short_description)
                throw new ServiceNowError('short_description is required', 'INVALID_REQUEST');
            const scrumTask = { short_description: args.short_description };
            if (args.story_sys_id)
                scrumTask.story = args.story_sys_id;
            if (args.assigned_to)
                scrumTask.assigned_to = args.assigned_to;
            const { data, said } = await withSysIds(client, scrumTask, SCRUM_TASK_REFERENCES);
            const result = await client.createRecord(scrumTaskTable, data);
            return { ...result, ...said, summary: `Created scrum task ${result.number || result.sys_id}` };
        }
        case 'snow_agile_scrum_task_modify': {
            requireWrite();
            if (!args.sys_id || !args.fields)
                throw new ServiceNowError('sys_id and fields are required', 'INVALID_REQUEST');
            const { data, said } = await withSysIds(client, args.fields, SCRUM_TASK_REFERENCES);
            return { ...await client.updateRecord(scrumTaskTable, args.sys_id, data), ...said };
        }
        case 'snow_agile_scrum_tasks_index': {
            const parts = [];
            if (args.story_sys_id)
                parts.push(refersTo('story', args.story_sys_id, SCRUM_TASK_REFERENCES.story));
            if (args.assigned_to)
                parts.push(refersTo('assigned_to', args.assigned_to, USER));
            const resp = await client.queryRecords({ table: scrumTaskTable, query: parts.join('^') || undefined, limit: args.limit || 20 });
            await nameOrNone(client, resp, args.story_sys_id, SCRUM_TASK_REFERENCES.story);
            await nameOrNone(client, resp, args.assigned_to, USER);
            return listAnswer(resp, 'scrum_tasks');
        }
        default:
            return null;
    }
}
