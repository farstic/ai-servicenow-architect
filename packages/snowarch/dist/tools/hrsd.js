// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * HR Service Delivery (HRSD) tools — full lifecycle for HR cases, services, and profiles.
 * Read tools: Tier 0. Write tools: Tier 1 (WRITE_ENABLED=true).
 */
import { textOf } from '../utils/record-values.js';
import { inEveryPart } from '../servicenow/client.js';
import { activeUnasked } from '../servicenow/own-columns.js';
import { ServiceNowError } from '../utils/errors.js';
import { nothingCame } from '../utils/list-page.js';
import { requireWrite } from '../utils/permissions.js';
import { SYS_ID, candidates, nameOrNone, oneByName, oneByNumber, idByName, idByNumber } from './one-record.js';
import { DEPARTMENT, GROUP, HR_SERVICE, LOCATION, USER, refersTo, withSysIds } from './references.js';
import { OPEN_OR_CLOSED, choiceByLabel, choiceFilter, classLine, tellState } from './states.js';
import { inQuery } from '../utils/query-value.js';
import { fromEach, pointsTo } from './other-tables.js';
import { NOTHING_READ } from './states.js';
import { plain } from './atf-author.js';
/** ARC-09-C338: these stand for records, in the arguments of the tools that write a case and in the fields of the one that changes it. */
const PROFILE_REFERENCES = { department: DEPARTMENT, location: LOCATION, manager: USER };
const CASE_REFERENCES = { hr_service: HR_SERVICE, subject_person: USER, assignment_group: GROUP, assigned_to: USER, department: DEPARTMENT, location: LOCATION };
const TASK_REFERENCES = { parent: { table: 'sn_hr_core_case', what: 'HR case', by: ['number'], apart: ['short_description', 'state'] }, assigned_to: USER };
/** ARC-09-C335: what not every instance has a column for stands in a text of the case, a line each. */
const caseNotes = (field, notes) => {
    const text = Object.entries(notes).filter(([, value]) => value).map(([name, value]) => `${name}: ${value}`).join('\n');
    return text ? { [field]: text } : {};
};
/**
 * The employee is the subject person of their own offboarding. They may see the case, with its description (`t_CreateAnHRCase.md`,
 * `quick-start-tests-hr.md`), and the work notes they do not see. So a reason such as "termination" goes into the notes.
 */
const SEEN_BY_EMPLOYEE = 'The employee is the subject person of the case and may see it, with its title';
const oneCase = (stored) => `Created one HR case${plain(stored.number) ? `, ${plain(stored.number)}` : ''}. No tasks were created and nobody was assigned by this tool.`;
export function hrsdToolManifest() {
    return [
        {
            name: 'snow_hr_hr_case_add',
            description: 'Create a new HR Service Delivery case (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    short_description: { type: 'string', description: 'Brief description of the HR request' },
                    hr_service: { type: 'string', description: 'HR service: sys_id or name, as snow_hr_hr_services_index lists them' },
                    subject_person: { type: 'string', description: 'Whom the case is about: user name, e-mail address or sys_id' },
                    description: { type: 'string', description: 'Full details of the HR request' },
                    assignment_group: { type: 'string', description: 'HR assignment group name or sys_id' },
                    priority: { type: 'number', description: '1=Critical, 2=High, 3=Moderate, 4=Low' },
                },
                required: ['short_description', 'hr_service'],
            },
            gate: 'write',
            mutates: true,
            table: 'sn_hr_core_case',
        },
        {
            name: 'snow_hr_hr_case_read',
            description: 'Get full details of an HR case by number (e.g. HRCS0001234) or sys_id',
            inputSchema: {
                type: 'object',
                properties: {
                    number_or_sysid: { type: 'string', description: 'HR case number (HRCS...) or sys_id' },
                },
                required: ['number_or_sysid'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_hr_hr_case_modify',
            description: 'Update fields on an existing HR case (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'System ID of the HR case' },
                    fields: { type: 'object', description: 'Key-value pairs to update' },
                },
                required: ['sys_id', 'fields'],
            },
            gate: 'write',
            mutates: true,
            table: 'sn_hr_core_case',
        },
        {
            name: 'snow_hr_hr_cases_index',
            description: 'List HR cases with optional filters (status, subject person, service)',
            inputSchema: {
                type: 'object',
                properties: {
                    state: { type: 'string', description: 'Filter by state: open, closed, or its number on this instance' },
                    subject_person: { type: 'string', description: 'User sys_id or username to filter by' },
                    hr_service: { type: 'string', description: 'HR service name or sys_id' },
                    limit: { type: 'number', description: 'Max records to return (default 25)' },
                    query: { type: 'string', description: 'Additional encoded query string' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_hr_hr_case_close',
            description: 'Close an HR case with resolution notes (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'System ID of the HR case' },
                    close_notes: { type: 'string', description: 'Resolution or closure notes' },
                    close_code: { type: 'string', description: 'Closure code (e.g., "Resolved", "Withdrawn")' },
                },
                required: ['sys_id', 'close_notes'],
            },
            gate: 'write',
            mutates: true,
            table: 'sn_hr_core_case',
        },
        {
            name: 'snow_hr_hr_services_index',
            description: 'List available HR services (Onboarding, Offboarding, Benefits, Payroll, etc.)',
            inputSchema: {
                type: 'object',
                properties: {
                    active: { type: 'boolean', description: 'Filter to active services only (default true)' },
                    query: { type: 'string', description: 'Filter by name or description' },
                    limit: { type: 'number', description: 'Max records to return (default 50)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_hr_hr_service_read',
            description: 'Get the record of an HR service by its exact name or its sys_id',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id_or_name: { type: 'string', description: 'HR service sys_id or exact name' },
                },
                required: ['sys_id_or_name'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_hr_hr_profile_read',
            description: 'Get the HR profile for a user (employment details, department, manager)',
            inputSchema: {
                type: 'object',
                properties: {
                    user_identifier: { type: 'string', description: 'Username, email, or sys_id of the user' },
                },
                required: ['user_identifier'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_hr_hr_profile_modify',
            description: 'Update HR profile fields for a user (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    user_sys_id: { type: 'string', description: 'sys_id of the user whose profile to update' },
                    fields: { type: 'object', description: 'HR profile fields to update ' },
                },
                required: ['user_sys_id', 'fields'],
            },
            gate: 'write',
            mutates: true,
            table: 'sn_hr_core_profile',
        },
        {
            name: 'snow_hr_hr_tasks_index',
            description: 'List HR tasks associated with an HR case',
            inputSchema: {
                type: 'object',
                properties: {
                    hr_case_sysid: { type: 'string', description: 'HR case: sys_id or number' },
                    state: { type: 'string', description: 'Filter by task state: open, closed, or its number on this instance' },
                },
                required: ['hr_case_sysid'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_hr_hr_task_add',
            description: 'Create a task within an HR case (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    hr_case_sysid: { type: 'string', description: 'Parent HR case: sys_id or number' },
                    short_description: { type: 'string', description: 'Brief description of the task' },
                    assigned_to: { type: 'string', description: 'Whom to assign the task to: user name, e-mail address or sys_id' },
                    due_date: { type: 'string', description: 'Due date in ISO 8601 format' },
                },
                required: ['hr_case_sysid', 'short_description'],
            },
            gate: 'write',
            mutates: true,
            table: 'sn_hr_core_task',
        },
        {
            name: 'snow_hr_hr_case_activity_read',
            description: 'Get the journal entries (comments and work notes) of an HR case, the newest first',
            inputSchema: {
                type: 'object',
                properties: {
                    hr_case_sysid: { type: 'string', description: 'HR case: sys_id or number' },
                    limit: { type: 'number', description: 'Max entries (default 100)' },
                },
                required: ['hr_case_sysid'],
            },
            gate: 'none',
            mutates: false,
        },
        // ─── Onboarding / Offboarding ─────────────────────────────────────
        {
            name: 'snow_hr_onboarding_case_add',
            description: 'Create one HR case for an onboarding. No tasks are created: a lifecycle event case, with its activities, is made on the instance. **[Write]**',
            inputSchema: {
                type: 'object',
                properties: {
                    employee_sys_id: { type: 'string', description: 'New employee: sys_id, user name or e-mail address' },
                    hr_service: { type: 'string', description: 'HR service of the case: sys_id or name (default: the one called New Hire Onboarding)' },
                    start_date: { type: 'string', description: 'Start date (ISO 8601)' },
                    department: { type: 'string', description: 'Department name or sys_id' },
                    manager: { type: 'string', description: 'Manager user sys_id, for the description of the case; the manager is not made the assignee' },
                    location: { type: 'string', description: 'Office location: name or sys_id' },
                    job_title: { type: 'string', description: 'Job title, for the description of the case' },
                },
                required: ['employee_sys_id', 'start_date'],
            },
            gate: 'write',
            mutates: true,
            table: 'sn_hr_core_case',
        },
        {
            name: 'snow_hr_offboarding_case_add',
            description: `Create one HR case for an offboarding. ${SEEN_BY_EMPLOYEE} "Employee Offboarding - <last day>"; reason and manager go into the work `
                + 'notes, which the subject person does not see. No tasks are created: a lifecycle event case, with its activities, is made on the instance. **[Write]**',
            inputSchema: {
                type: 'object',
                properties: {
                    employee_sys_id: { type: 'string', description: 'Departing employee: sys_id, user name or e-mail address' },
                    hr_service: { type: 'string', description: 'HR service of the case: sys_id or name. Without it the case has none, and the answer says so' },
                    last_day: { type: 'string', description: 'Last working day (ISO 8601)' },
                    reason: { type: 'string', description: 'Offboarding reason (resignation, termination, retirement), for the work notes of the case' },
                    manager: { type: 'string', description: 'Manager user sys_id, for the work notes of the case; the manager is not made the assignee' },
                },
                required: ['employee_sys_id', 'last_day'],
            },
            gate: 'write',
            mutates: true,
            table: 'sn_hr_core_case',
        },
        {
            name: 'snow_hr_hr_lifecycle_events_read',
            description: 'Get HR lifecycle events for an employee (promotions, transfers, leaves)',
            inputSchema: {
                type: 'object',
                properties: {
                    employee_sys_id: { type: 'string', description: 'Employee user sys_id' },
                    event_type: { type: 'string', description: 'Filter by type: promotion, transfer, leave, onboarding, offboarding' },
                    limit: { type: 'number', description: 'Max records (default 25)' },
                },
                required: ['employee_sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_hr_hr_document_templates_index',
            description: 'List document templates: those of Document Templates (sn_doc_template) and those of the older HR Document Templates (sn_hr_core_document_template). record_table says where each stands',
            inputSchema: {
                type: 'object',
                properties: {
                    category: { type: 'string', description: 'Name or sys_id of the category (Document Templates) or of the document type (HR Document Templates)' },
                    active: { type: 'boolean', description: 'Filter active only (default true)' },
                    limit: { type: 'number', description: 'Max records (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
    ];
}
/** The sys_id of an HR case by its number: the tool that adds a task to it takes the number too. */
const caseOf = async (client, asked) => (SYS_ID.test(String(asked).trim()) ? String(asked).trim() : await idByNumber(client, 'sn_hr_core_case', 'HR case', asked, NOTHING_READ));
export async function dispatchHrsdAction(client, name, args) {
    switch (name) {
        case 'snow_hr_hr_case_add': {
            requireWrite();
            if (!args.short_description || !args.hr_service)
                throw new ServiceNowError('short_description and hr_service are required', 'INVALID_REQUEST');
            const { data, said } = await withSysIds(client, args, CASE_REFERENCES);
            const result = await client.createRecord('sn_hr_core_case', data);
            return { ...result, ...said, summary: `Created HR case ${result.number || result.sys_id}` };
        }
        case 'snow_hr_hr_case_read': {
            if (!args.number_or_sysid)
                throw new ServiceNowError('number_or_sysid is required', 'INVALID_REQUEST');
            return await oneByNumber(client, 'sn_hr_core_case', 'HR case', args.number_or_sysid);
        }
        case 'snow_hr_hr_case_modify': {
            requireWrite();
            if (!args.sys_id || !args.fields)
                throw new ServiceNowError('sys_id and fields are required', 'INVALID_REQUEST');
            const { data, said } = await withSysIds(client, args.fields, CASE_REFERENCES);
            const result = await client.updateRecord('sn_hr_core_case', args.sys_id, data);
            return { ...result, ...said, summary: `Updated HR case ${args.sys_id}` };
        }
        case 'snow_hr_hr_cases_index': {
            const parts = [];
            if (args.state)
                parts.push(choiceFilter('state', args.state, OPEN_OR_CLOSED));
            if (args.subject_person)
                parts.push(refersTo('subject_person', args.subject_person, USER));
            if (args.hr_service)
                parts.push(refersTo('hr_service', args.hr_service, HR_SERVICE));
            const resp = await client.queryRecords({ table: 'sn_hr_core_case', query: inEveryPart(args.query, parts), asked: args.query, limit: args.limit ?? 25 });
            await nameOrNone(client, resp, args.subject_person, USER);
            await nameOrNone(client, resp, args.hr_service, HR_SERVICE);
            return resp;
        }
        case 'snow_hr_hr_case_close': {
            requireWrite();
            if (!args.sys_id || !args.close_notes)
                throw new ServiceNowError('sys_id and close_notes are required', 'INVALID_REQUEST');
            // ARC-09-C337: no page prints the numbers of the states of an HR case.
            const tables = [...(await classLine(client, 'sn_hr_core_case', args.sys_id)).tables, 'sn_hr_core_case'];
            const code = args.close_code ? await choiceByLabel(client, tables, 'close_code', args.close_code, 'Pass the stored value with snow_hr_hr_case_modify, fields.close_code.') : undefined;
            const closed = await choiceByLabel(client, tables, 'state', 'Closed Complete', 'Pass the right number with snow_hr_hr_case_modify, fields.state.');
            const result = await client.updateRecord('sn_hr_core_case', args.sys_id, {
                state: closed.value,
                close_notes: args.close_notes,
                ...(code ? { close_code: code.value } : {}),
            });
            return (await tellState(client, result, {
                table: tables[0], sysId: args.sys_id, what: 'HR case', did: 'Closed', ...closed,
            })).answer;
        }
        case 'snow_hr_hr_services_index': {
            const q = args.query ? `nameCONTAINS${inQuery(args.query)}^ORdescriptionCONTAINS${inQuery(args.query)}` : '';
            const resp = await client.queryRecords({ table: 'sn_hr_core_service', query: [args.active !== false ? 'active=true' : '', q].filter(Boolean).join('^') || undefined, unasked: activeUnasked(args), limit: args.limit ?? 50 });
            return resp;
        }
        case 'snow_hr_hr_service_read': {
            if (!args.sys_id_or_name)
                throw new ServiceNowError('sys_id_or_name is required', 'INVALID_REQUEST');
            return await oneByName(client, args.sys_id_or_name, { table: 'sn_hr_core_service', what: 'HR service', by: ['name'], apart: ['sys_scope', 'active'] });
        }
        case 'snow_hr_hr_profile_read': {
            if (!args.user_identifier)
                throw new ServiceNowError('user_identifier is required', 'INVALID_REQUEST');
            const who = String(args.user_identifier).trim();
            if (who.includes('^'))
                throw new ServiceNowError(`"${who}" is no user name and no e-mail address, because ^ separates conditions. Nothing was read.`, 'INVALID_REQUEST');
            const table = 'sn_hr_core_profile';
            const query = SYS_ID.test(who) ? `user=${who}` : `user.user_name=${inQuery(who)}^ORuser.email=${inQuery(who)}`;
            const page = await client.queryRecords({ table, query, limit: 2 });
            const { records } = page;
            if (records.length === 1)
                return records[0];
            const by = SYS_ID.test(who) ? 'sys_id' : 'user name or e-mail address';
            if (records.length === 0)
                throw nothingCame(page, `There is no HR profile whose user has the ${by} "${who}" that this account can see.`);
            // ARC-09-C345: one person's login can be another one's address, and the first of two profiles is not the one that was asked for.
            const { count, list } = await candidates(client, table, query, ['user', 'sys_updated_on']);
            throw new ServiceNowError(`${count} HR profiles have a user with the ${by} "${who}": ${list}. Nothing was opened. Read the one you mean with `
                + `snow_core_record_read on ${table}.`, 'INVALID_REQUEST');
        }
        case 'snow_hr_hr_profile_modify': {
            requireWrite();
            if (!args.user_sys_id || !args.fields)
                throw new ServiceNowError('user_sys_id and fields are required', 'INVALID_REQUEST');
            const { data: who, said: found } = await withSysIds(client, { user: String(args.user_sys_id) }, { user: USER });
            const { data, said } = await withSysIds(client, args.fields, PROFILE_REFERENCES);
            const page = await client.queryRecords({ table: 'sn_hr_core_profile', query: `user=${inQuery(who.user)}`, limit: 2 });
            if (page.count === 0)
                throw nothingCame(page, `No HR profile found for user ${args.user_sys_id}. Nothing was written.`);
            if (page.count > 1 || page.rows_left_out)
                throw new ServiceNowError(`${page.total ?? page.count} HR profiles have the user ${args.user_sys_id}, so it is not known which one is meant. Nothing was written.`, 'INVALID_REQUEST');
            const result = await client.updateRecord('sn_hr_core_profile', textOf(page.records[0].sys_id), data);
            const looked_up = { ...found.looked_up, ...said.looked_up };
            return { ...result, ...(Object.keys(looked_up).length > 0 ? { looked_up } : {}), summary: `Updated HR profile for user ${args.user_sys_id}` };
        }
        case 'snow_hr_hr_tasks_index': {
            if (!args.hr_case_sysid)
                throw new ServiceNowError('hr_case_sysid is required', 'INVALID_REQUEST');
            const other = 'ask snow_core_records_query on sn_hr_core_task';
            const state = args.state ? `^${choiceFilter('state', args.state, OPEN_OR_CLOSED, other)}` : '';
            const q = `parent=${await caseOf(client, args.hr_case_sysid)}${state}`;
            return await client.queryRecords({ table: 'sn_hr_core_task', query: q, limit: 50 });
        }
        case 'snow_hr_hr_task_add': {
            requireWrite();
            if (!args.hr_case_sysid || !args.short_description)
                throw new ServiceNowError('hr_case_sysid and short_description are required', 'INVALID_REQUEST');
            const payload = { parent: args.hr_case_sysid, short_description: args.short_description };
            if (args.assigned_to)
                payload.assigned_to = args.assigned_to;
            if (args.due_date)
                payload.due_date = args.due_date;
            const { data, said } = await withSysIds(client, payload, TASK_REFERENCES);
            const result = await client.createRecord('sn_hr_core_task', data);
            return { ...result, ...said, summary: `Created HR task ${result.number || result.sys_id}` };
        }
        case 'snow_hr_hr_case_activity_read': {
            if (!args.hr_case_sysid)
                throw new ServiceNowError('hr_case_sysid is required', 'INVALID_REQUEST');
            return await client.queryRecords({ table: 'sys_journal_field', query: `element_id=${await caseOf(client, args.hr_case_sysid)}`, orderBy: '-sys_created_on', limit: args.limit ?? 100 });
        }
        case 'snow_hr_onboarding_case_add': {
            requireWrite();
            if (!args.employee_sys_id || !args.start_date)
                throw new ServiceNowError('employee_sys_id and start_date are required', 'INVALID_REQUEST');
            const { data, said } = await withSysIds(client, {
                short_description: `Employee Onboarding - ${args.start_date}`,
                hr_service: args.hr_service || 'New Hire Onboarding',
                subject_person: args.employee_sys_id,
                ...(args.department ? { department: args.department } : {}),
                ...(args.location ? { location: args.location } : {}),
                ...caseNotes('description', { 'Job title': args.job_title, Manager: args.manager }),
            }, CASE_REFERENCES).catch((e) => {
                if (!args.hr_service && e instanceof ServiceNowError && e.message.includes('HR service')) {
                    e.message += ' "New Hire Onboarding" is the default of this tool: pass hr_service with the name or the sys_id that this instance has (snow_hr_hr_services_index lists them).';
                }
                throw e;
            });
            const result = await client.createRecord('sn_hr_core_case', data);
            return { action: 'created', type: 'onboarding', ...result, ...said, summary: oneCase(result) };
        }
        case 'snow_hr_offboarding_case_add': {
            requireWrite();
            if (!args.employee_sys_id || !args.last_day)
                throw new ServiceNowError('employee_sys_id and last_day are required', 'INVALID_REQUEST');
            const { data, said } = await withSysIds(client, {
                short_description: `Employee Offboarding - ${args.last_day}`,
                ...(args.hr_service ? { hr_service: args.hr_service } : {}),
                subject_person: args.employee_sys_id,
                ...caseNotes('work_notes', { Reason: args.reason, Manager: args.manager }),
            }, CASE_REFERENCES);
            const result = await client.createRecord('sn_hr_core_case', data);
            return { action: 'created', type: 'offboarding', ...result, ...said, summary: `${oneCase(result)} ${SEEN_BY_EMPLOYEE}.`
                    + (args.reason || args.manager ? ' Reason and manager stand in the work notes, which the subject person does not see.' : '')
                    + (args.hr_service ? '' : ' No HR service was set: pass hr_service with the name or the sys_id that this instance has for it (snow_hr_hr_services_index lists them).') };
        }
        case 'snow_hr_hr_lifecycle_events_read': {
            if (!args.employee_sys_id)
                throw new ServiceNowError('employee_sys_id is required', 'INVALID_REQUEST');
            let query = refersTo('employee', args.employee_sys_id, USER);
            if (args.event_type)
                query += `^type=${inQuery(args.event_type)}`;
            const resp = await client.queryRecords({ table: 'sn_hr_le_lifecycle_event', query, limit: args.limit ?? 25 });
            await nameOrNone(client, resp, args.employee_sys_id, USER);
            return resp;
        }
        case 'snow_hr_hr_document_templates_index': {
            const source = (table, is, kind) => ({ table, is, query: async () => {
                    const own = args.active !== false ? ['active=true'] : [];
                    if (args.category) {
                        const [column] = await pointsTo(client, table, [kind], `Leave category out for all templates. ${NOTHING_READ}`);
                        own.push(`${column}=${await idByName(client, args.category, { table: kind, what: 'category of templates', by: ['name'], apart: [] }, NOTHING_READ)}`);
                    }
                    return { query: own.join('^') || undefined, unasked: activeUnasked(args), fields: '' };
                } });
            // `markdown/employee-service-management/hr-service-delivery/migration-hrdt-dt.md:21, 41-63`
            return await fromEach(client, 'templates', [source('sn_doc_template', 'Document Templates', 'sn_doc_template_category'),
                source('sn_hr_core_document_template', 'HR Document Templates, deprecated', 'sn_hr_core_document_type')], args.limit ?? 25);
        }
        default:
            return null;
    }
}
