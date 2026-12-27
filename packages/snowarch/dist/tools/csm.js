// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * Customer Service Management (CSM) tools — cases, consumers, accounts, and contacts.
 * Read tools: Tier 0. Write tools: Tier 1 (WRITE_ENABLED=true).
 */
import { countBeside } from '../utils/beside.js';
import { inEveryPart } from '../servicenow/client.js';
import { ServiceNowError } from '../utils/errors.js';
import { requireWrite } from '../utils/permissions.js';
import { nameOrNone, oneByName, oneByNumber, idByNumber } from './one-record.js';
import { ACCOUNT, CONTACT, GROUP, SYS_ID_ONLY, USER, refersTo, withSysIds } from './references.js';
import { STATES, choiceByLabel, choiceFilter, stateWords, tellState, NOTHING_READ } from './states.js';
import { inQuery } from '../utils/query-value.js';
import { textOf } from '../utils/record-values.js';
const CASE = STATES.sn_customerservice_case;
/** ARC-09-C338: these stand for records, in the arguments of the add tool and in the fields of the modify tool. */
const REFERENCES = { account: ACCOUNT, contact: CONTACT, assignment_group: GROUP, assigned_to: USER, product: SYS_ID_ONLY };
export function csmToolManifest() {
    return [
        {
            name: 'snow_csm_csm_case_add',
            description: 'Create a new Customer Service case (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    short_description: { type: 'string', description: 'Brief summary of the customer issue' },
                    account: { type: 'string', description: 'Account name or sys_id' },
                    contact: { type: 'string', description: 'Contact name, e-mail address or sys_id (the person raising the case)' },
                    category: { type: 'string', description: 'Case category (e.g., "Product", "Billing", "Technical")' },
                    subcategory: { type: 'string', description: 'Case subcategory' },
                    priority: { type: 'number', description: '1=Critical, 2=High, 3=Moderate, 4=Low' },
                    description: { type: 'string', description: 'Detailed description of the customer issue' },
                    product: { type: 'string', description: 'Product or service sys_id related to the case' },
                    assignment_group: { type: 'string', description: 'Assignment group name or sys_id' },
                },
                required: ['short_description'],
            },
            gate: 'write',
            mutates: true,
            table: 'sn_customerservice_case',
        },
        {
            name: 'snow_csm_csm_case_read',
            description: 'Get full details of a CSM case by number (e.g. CS0001234) or sys_id',
            inputSchema: {
                type: 'object',
                properties: {
                    number_or_sysid: { type: 'string', description: 'Case number (CS...) or sys_id' },
                },
                required: ['number_or_sysid'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_csm_csm_case_modify',
            description: 'Update fields on an existing CSM case (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'System ID of the CSM case' },
                    fields: { type: 'object', description: 'Key-value pairs of fields to update' },
                },
                required: ['sys_id', 'fields'],
            },
            gate: 'write',
            mutates: true,
            table: 'sn_customerservice_case',
        },
        {
            name: 'snow_csm_csm_cases_index',
            description: 'List CSM cases with optional filters (account, contact, state, priority)',
            inputSchema: {
                type: 'object',
                properties: {
                    account: { type: 'string', description: 'Filter by account name or sys_id' },
                    contact: { type: 'string', description: 'Filter by contact name or sys_id' },
                    state: {
                        type: 'string',
                        description: 'Filter by state: new, awaiting_info, resolved, closed, open (active=true, every case that '
                            + 'is not closed), or a number (10 is the state Open)',
                    },
                    priority: { type: 'number', description: 'Filter by priority (1-4)' },
                    limit: { type: 'number', description: 'Max records to return (default 25)' },
                    query: { type: 'string', description: 'Additional encoded query' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_csm_csm_case_close',
            description: 'Close a CSM case with resolution details (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'System ID of the CSM case' },
                    resolution_code: { type: 'string', description: 'Resolution code: one of the labels that the instance has for a case, or the value that is stored' },
                    resolution_notes: { type: 'string', description: 'Detailed resolution notes' },
                },
                required: ['sys_id', 'resolution_notes'],
            },
            gate: 'write',
            mutates: true,
            table: 'sn_customerservice_case',
        },
        {
            name: 'snow_csm_csm_account_read',
            description: 'Get a customer account by its exact name or its sys_id, with the number of its contacts and of its open cases',
            inputSchema: {
                type: 'object',
                properties: {
                    name_or_sysid: { type: 'string', description: 'Exact name of the account, or its sys_id' },
                },
                required: ['name_or_sysid'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_csm_csm_accounts_index',
            description: 'List customer accounts with optional search filter',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Search accounts by name' },
                    active: { type: 'boolean', description: 'Filter to active accounts only (default true)' },
                    limit: { type: 'number', description: 'Max records to return (default 50)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_csm_csm_contact_read',
            description: 'Get details of a customer contact (name, account, phone, email)',
            inputSchema: {
                type: 'object',
                properties: {
                    name_or_sysid: { type: 'string', description: 'Exact name or e-mail address of the contact, or its sys_id' },
                },
                required: ['name_or_sysid'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_csm_csm_contacts_index',
            description: 'List contacts for an account or search across all contacts',
            inputSchema: {
                type: 'object',
                properties: {
                    account_sysid: { type: 'string', description: 'The account: sys_id or exact name' },
                    query: { type: 'string', description: 'Search by name or email' },
                    limit: { type: 'number', description: 'Max records to return (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_csm_csm_case_sla_read',
            description: 'Get the SLAs of a CSM case (task_sla), the newest first: stage, breach and remaining time',
            inputSchema: {
                type: 'object',
                properties: {
                    case_sysid: { type: 'string', description: 'The case: sys_id or number' },
                    limit: { type: 'number', description: 'Max records (default 10)' },
                },
                required: ['case_sysid'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_csm_csm_products_index',
            description: 'List product models (cmdb_model), by name. What an account or a consumer has bought are sold products (sn_install_base_sold_product), which this tool does not read',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Search products by name' },
                    limit: { type: 'number', description: 'Max records to return (default 50)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
    ];
}
export async function dispatchCsmAction(client, name, args) {
    switch (name) {
        case 'snow_csm_csm_case_add': {
            requireWrite();
            if (!args.short_description)
                throw new ServiceNowError('short_description is required', 'INVALID_REQUEST');
            const { data, said } = await withSysIds(client, args, REFERENCES);
            const result = await client.createRecord('sn_customerservice_case', data);
            return { ...result, ...said, summary: `Created CSM case ${result.number || result.sys_id}` };
        }
        case 'snow_csm_csm_case_read': {
            if (!args.number_or_sysid)
                throw new ServiceNowError('number_or_sysid is required', 'INVALID_REQUEST');
            return await oneByNumber(client, 'sn_customerservice_case', 'case', args.number_or_sysid);
        }
        case 'snow_csm_csm_case_modify': {
            requireWrite();
            if (!args.sys_id || !args.fields)
                throw new ServiceNowError('sys_id and fields are required', 'INVALID_REQUEST');
            const { data, said } = await withSysIds(client, args.fields, REFERENCES);
            const result = await client.updateRecord('sn_customerservice_case', args.sys_id, data);
            return { ...result, ...said, summary: `Updated CSM case ${args.sys_id}` };
        }
        case 'snow_csm_csm_cases_index': {
            const parts = [];
            if (args.account)
                parts.push(refersTo('account', args.account, ACCOUNT));
            if (args.contact)
                parts.push(refersTo('contact', args.contact, CONTACT));
            if (args.state)
                parts.push(choiceFilter('state', args.state, stateWords(CASE)));
            if (args.priority)
                parts.push(`priority=${inQuery(args.priority)}`);
            const resp = await client.queryRecords({ table: 'sn_customerservice_case', query: inEveryPart(args.query, parts), asked: args.query, limit: args.limit ?? 25 });
            await nameOrNone(client, resp, args.account, ACCOUNT);
            await nameOrNone(client, resp, args.contact, CONTACT);
            return resp;
        }
        case 'snow_csm_csm_case_close': {
            requireWrite();
            if (!args.sys_id || !args.resolution_notes)
                throw new ServiceNowError('sys_id and resolution_notes are required', 'INVALID_REQUEST');
            const code = args.resolution_code ? await choiceByLabel(client, ['sn_customerservice_case'], 'resolution_code', args.resolution_code, 'Pass the stored value with snow_csm_csm_case_modify, fields.resolution_code.') : undefined;
            const result = await client.updateRecord('sn_customerservice_case', args.sys_id, {
                state: CASE.Closed,
                close_notes: args.resolution_notes,
                ...(code ? { resolution_code: code.value } : {}),
            });
            return (await tellState(client, result, {
                table: 'sn_customerservice_case', sysId: args.sys_id, what: 'CSM case', value: CASE.Closed, label: 'Closed',
            })).answer;
        }
        case 'snow_csm_csm_account_read': {
            if (!args.name_or_sysid)
                throw new ServiceNowError('name_or_sysid is required', 'INVALID_REQUEST');
            const account = await oneByName(client, args.name_or_sysid, { table: 'customer_account', what: 'account', by: ['name'], apart: ['number', 'active'] });
            const id = textOf(account.sys_id);
            return { ...account, contacts: await countBeside(client, 'customer_contact', `account=${id}`), open_cases: await countBeside(client, 'sn_customerservice_case', `account=${id}^active=true`) };
        }
        case 'snow_csm_csm_accounts_index': {
            const active = args.active !== false ? 'active=true' : '';
            const q = args.query ? `nameCONTAINS${inQuery(args.query)}` : '';
            const query = [active, q].filter(Boolean).join('^');
            return await client.queryRecords({ table: 'customer_account', query, limit: args.limit ?? 50 });
        }
        case 'snow_csm_csm_contact_read': {
            if (!args.name_or_sysid)
                throw new ServiceNowError('name_or_sysid is required', 'INVALID_REQUEST');
            return await oneByName(client, args.name_or_sysid, { table: 'customer_contact', what: 'contact', by: ['name', 'email'], apart: ['account', 'active'] });
        }
        case 'snow_csm_csm_contacts_index': {
            const parts = [];
            if (args.account_sysid)
                parts.push(refersTo('account', args.account_sysid, ACCOUNT));
            if (args.query)
                parts.push(`nameCONTAINS${inQuery(args.query)}^ORemail=${inQuery(args.query)}`);
            const resp = await client.queryRecords({ table: 'customer_contact', query: parts.join('^') || '', limit: args.limit ?? 25 });
            await nameOrNone(client, resp, args.account_sysid, ACCOUNT);
            return resp;
        }
        case 'snow_csm_csm_case_sla_read': {
            if (!args.case_sysid)
                throw new ServiceNowError('case_sysid is required', 'INVALID_REQUEST');
            return await client.queryRecords({ table: 'task_sla', query: `task=${await idByNumber(client, 'sn_customerservice_case', 'case', args.case_sysid, NOTHING_READ)}`, orderBy: '-sys_created_on', limit: args.limit ?? 10 });
        }
        case 'snow_csm_csm_products_index': {
            const q = args.query ? `nameCONTAINS${inQuery(args.query)}` : '';
            return await client.queryRecords({ table: 'cmdb_model', query: q, limit: args.limit ?? 50 });
        }
        default:
            return null;
    }
}
