// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * Service Catalog and Approval tools.
 * Read tools: Tier 0. Write tools: Tier 1 (WRITE_ENABLED=true).
 */
import { portions } from './item-by-item.js';
import { countBeside } from '../utils/beside.js';
import { GROUP, USER, withSysIds } from './references.js';
import { plain } from './atf-author.js';
import { inEveryPart } from '../servicenow/client.js';
import { ServiceNowError } from '../utils/errors.js';
import { requireWrite } from '../utils/permissions.js';
import { listAnswer, pageOf } from '../utils/list-page.js';
import { shownOf, textOf } from '../utils/record-values.js';
import { SYS_ID, oneByName, onlySysId, idByNumber } from './one-record.js';
import { inQuery, wordsIn } from '../utils/query-value.js';
import { linkedTo, pointsTo } from './other-tables.js';
import { NOTHING_READ } from './states.js';
const CATEGORY = { table: 'sc_category', what: 'catalog category', by: ['title'], apart: ['sc_catalog', 'active'] };
/** The words that this server takes for the type of a variable, and what an instance stores for them. */
const VARIABLE_TYPES = {
    string: '6', reference: '8', select_box: '1', checkbox: '7', date: '10',
    date_time: '15', multi_line_text: '2', email: '32',
};
export function catalogToolManifest() {
    return [
        {
            name: 'snow_cat_catalog_items_index',
            description: 'List the active items of the service catalog, or those of one category: an item can stand in several',
            inputSchema: {
                type: 'object',
                properties: {
                    category: { type: 'string', description: 'Filter by category name or sys_id' },
                    limit: { type: 'number', description: 'Max items (default: 20)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_cat_catalog_query',
            description: 'Search the service catalog for items matching a keyword',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Search keywords' },
                    limit: { type: 'number', description: 'Max results (default: 10)' },
                },
                required: ['query'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_cat_catalog_item_read',
            description: 'Get a catalog item by its exact name or its sys_id, with its variables (item_option_new), those of its variable sets too',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id_or_name: { type: 'string', description: 'Catalog item sys_id or exact name' },
                },
                required: ['sys_id_or_name'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_cat_catalog_item_add',
            description: 'Create a new service catalog item (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'Catalog item display name' },
                    short_description: { type: 'string', description: 'One-line summary shown in search results' },
                    description: { type: 'string', description: 'Full HTML description of the item' },
                    category: { type: 'string', description: 'Name or sys_id of the catalog category' },
                    price: { type: 'string', description: 'Price (e.g. "0", "99.99")' },
                    delivery_time: {
                        type: 'string',
                        description: 'Estimated delivery time ISO 8601 duration (e.g. "1 08:00:00" for 1 day 8 hours)',
                    },
                    active: { type: 'boolean', description: 'Make the item available in the catalog (default: true)' },
                    roles: { type: 'string', description: 'Comma-separated roles that can see the item' },
                },
                required: ['name', 'short_description'],
            },
            gate: 'write',
            mutates: true,
            table: 'sc_cat_item',
        },
        {
            name: 'snow_cat_catalog_item_modify',
            description: 'Update an existing catalog item (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'Catalog item sys_id' },
                    fields: {
                        type: 'object',
                        description: 'Fields to update (name, short_description, price, active, category, etc.). The category is a name or a sys_id',
                    },
                },
                required: ['sys_id', 'fields'],
            },
            gate: 'write',
            mutates: true,
            table: 'sc_cat_item',
        },
        {
            name: 'snow_cat_catalog_item_order',
            description: 'Order a service catalog item (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'System ID of the catalog item' },
                    quantity: { type: 'number', description: 'Quantity to order (default: 1)' },
                    variables: { type: 'object', description: 'Catalog item variables as key-value pairs' },
                },
                required: ['sys_id'],
            },
            gate: 'write',
            mutates: true, sourceArgument: 'sys_id',
        },
        // Approval tools
        {
            name: 'snow_cat_approval_rule_add',
            description: 'Create an approval rule that automatically generates approval requests when a record matches given conditions (requires WRITE_ENABLED=true). ' +
                'Uses the sysapproval_rule table.',
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'Rule name' },
                    table: {
                        type: 'string',
                        description: 'Table this rule applies to (e.g. "sc_request", "change_request")',
                    },
                    approver_type: {
                        type: 'string',
                        description: '"user" | "group" — whether the approver is a user or a group',
                    },
                    approver: {
                        type: 'string',
                        description: 'sys_id of the approving user or group',
                    },
                    condition: {
                        type: 'string',
                        description: 'Encoded query that determines when the rule fires (leave blank for always)',
                    },
                    active: { type: 'boolean', description: 'Activate the rule immediately (default: true)' },
                    order: { type: 'number', description: 'Execution order relative to other rules (default: 100)' },
                },
                required: ['name', 'table', 'approver_type', 'approver'],
            },
            gate: 'write',
            mutates: true,
            table: 'sysapproval_rule',
        },
        {
            name: 'snow_cat_my_approvals_read',
            description: 'List the approvals that wait for the account that this server signs in as',
            inputSchema: {
                type: 'object',
                properties: {
                    state: { type: 'string', description: 'Filter by state: "requested", "approved", "rejected" (default: "requested")' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_cat_approvals_index',
            description: 'List approval requests with optional filters',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Encoded query filter' },
                    state: { type: 'string', description: 'State: requested (pending and waiting are taken as it), approved or rejected' },
                    limit: { type: 'number', description: 'Max results (default: 10)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_cat_request_approve',
            description: 'Approve an approval request that waits for the account that this server signs in as. One that waits for somebody else, or no longer waits, is refused (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'System ID of the approval record' },
                    comments: { type: 'string', description: 'Optional approval comments' },
                },
                required: ['sys_id'],
            },
            gate: 'write',
            mutates: true,
            table: 'sysapproval_approver',
        },
        {
            name: 'snow_cat_request_reject',
            description: 'Reject an approval request that waits for the account that this server signs in as. One that waits for somebody else, or no longer waits, is refused (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'System ID of the approval record' },
                    comments: { type: 'string', description: 'Reason for rejection (required)' },
                },
                required: ['sys_id', 'comments'],
            },
            gate: 'write',
            mutates: true,
            table: 'sysapproval_approver',
        },
        // SLA tools
        {
            name: 'snow_cat_sla_details_read',
            description: 'Get SLA breach status for a specific task or incident',
            inputSchema: {
                type: 'object',
                properties: {
                    task_sys_id: { type: 'string', description: 'The task: sys_id or number' },
                },
                required: ['task_sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_cat_active_slas_index',
            description: 'List active Task SLAs: stage In Progress or Paused, breached or not, with an optional '
                + 'encoded-query filter. By default the 2011 SLA engine keeps a breached SLA In Progress and sets has_breached '
                + 'to true, so find breaches with has_breached=true: a filter on stage=breached returns nothing from this '
                + 'tool. With com.snc.sla.compatibility.breach set to true, a breached SLA\'s stage is Breached, and this list '
                + 'leaves it out.',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Encoded query filter' },
                    limit: { type: 'number', description: 'Max results (default: 10)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_cat_catalog_variable_add',
            description: '[Write] Add a form variable to a service catalog item',
            inputSchema: {
                type: 'object',
                properties: {
                    cat_item_id: { type: 'string', description: 'Catalog item sys_id' },
                    name: { type: 'string', description: 'Variable name' },
                    question_text: { type: 'string', description: 'Label shown to user' },
                    type: { type: 'string', description: `Variable type: ${Object.keys(VARIABLE_TYPES).join(', ')}, or the number that the instance stores for the type` },
                    order: { type: 'number', description: 'Display order (default: 100)' },
                    mandatory: { type: 'boolean', description: 'Required field' },
                },
                required: ['cat_item_id', 'name', 'question_text', 'type'],
            },
            gate: 'write',
            mutates: true,
            table: 'item_option_new',
        },
        {
            name: 'snow_cat_catalog_ui_policy_add',
            description: '[Write] Create a UI policy for a catalog item form',
            inputSchema: {
                type: 'object',
                properties: {
                    cat_item_id: { type: 'string', description: 'Catalog item sys_id' },
                    short_description: { type: 'string', description: 'UI policy description' },
                    conditions: { type: 'string', description: 'Encoded condition query' },
                    reverse_if_false: { type: 'boolean', description: 'Reverse actions when condition is false' },
                },
                required: ['cat_item_id', 'short_description'],
            },
            gate: 'write',
            mutates: true,
            table: 'catalog_ui_policy',
        },
    ];
}
/** The account that has signed in, put in by the instance (`markdown/api-reference/rest-apis/c_TableAPI.md`, sysparm_query). */
const ME = 'javascript:gs.getUserID()';
const APPROVALS = 'sysapproval_approver';
const APPROVAL_STATES = ['requested', 'approved', 'rejected'];
/** The stored word for a state: a person says pending. */
const approvalState = (asked) => (/^(pending|waiting)$/i.test(String(asked).trim()) ? 'requested' : inQuery(String(asked).trim()));
/** An empty list for a word that no page prints as a state may be empty because of the word. */
const stateNote = (asked, count) => (asked === undefined || count > 0 || APPROVAL_STATES.includes(approvalState(asked)) ? {}
    : { note: `Whether "${String(asked)}" is a state of an approval was not checked; the pages name ${APPROVAL_STATES.join(', ')}.` });
/**
 * ARC-09-C339 — approves or rejects what waits for this account. An administrator of approvals can write everybody's (`markdown/platform-administration/
 * user-administration/base-system-roles.md:67`), so the instance does not stop an approval in another person's name.
 */
async function decide(client, sysId, state, comments) {
    const approval = await client.getRecord(APPROVALS, sysId, 'sys_id,state,approver,sysapproval', 'all');
    const [approver, what] = [shownOf(approval.approver), shownOf(approval.sysapproval) || sysId];
    if (textOf(approval.state) !== 'requested') {
        throw new ServiceNowError(`The approval of ${what} by ${approver || '(not shown)'} does not wait for an answer: its state is ${shownOf(approval.state) || '(not shown)'}. Nothing was written.`, 'INVALID_REQUEST');
    }
    if (await client.countRecords(APPROVALS, `sys_id=${sysId}^approver=${ME}`) !== 1) {
        throw new ServiceNowError(`The approval of ${what} waits for ${approver || 'somebody that is not shown'}, not for the account that this server signs in as. Nothing was written.`, 'INVALID_REQUEST');
    }
    const result = await client.updateRecord(APPROVALS, sysId, { state, ...(comments ? { comments } : {}) });
    const kept = textOf(result.state);
    return { ...result, summary: kept && kept !== state ? `The instance took the answer and kept the state ${kept}: ${what} is not ${state}.` : `${state === 'approved' ? 'Approved' : 'Rejected'}: ${what}, for ${approver}.` };
}
/** The questions of an item and of its variable sets. No page prints the columns that tie them, so the dictionary says it; without that the answer says that they were not read. */
async function variablesOf(client, item) {
    const way = 'The variables were not read.';
    try {
        const [set, of] = await pointsTo(client, 'io_set_item', ['item_option_new_set', 'sc_cat_item'], way);
        const sets = await linkedTo(client, 'io_set_item', [of, set], item, `the item ${item}`, way);
        const [own, inSet] = await pointsTo(client, 'item_option_new', ['sc_cat_item', 'item_option_new_set'], way);
        const page = await client.queryRecords({ table: 'item_option_new', query: `${own}=${item}${sets.length > 0 ? `^OR${inSet}IN${sets.join(',')}` : ''}`, orderBy: 'order', limit: 200,
            fields: `sys_id,name,question_text,type,mandatory,order,${inSet}` });
        return { variables: page.records, variables_read: pageOf(page) };
    }
    catch (e) {
        if (!(e instanceof ServiceNowError) || e.code === 'AUTHENTICATION_FAILED')
            throw e;
        return { variables: null, variables_note: e.message };
    }
}
export async function dispatchCatalogAction(client, name, args) {
    switch (name) {
        case 'snow_cat_catalog_items_index': {
            let query = 'active=true';
            let incomplete;
            let categories;
            if (args.category) {
                // An item has a category of its own and can stand in others (`markdown/servicenow-platform/service-catalog/r_UpgradToMultpleServiceCats.md:28`).
                const named = String(args.category).trim();
                // Several catalogs can have a category of one title, and a list may take all of them.
                const found = SYS_ID.test(named) ? [named] : (await client.queryRecords({ table: 'sc_category', query: `title=${inQuery(named)}`, fields: 'sys_id,title', limit: 50 })).records
                    .filter(({ title }) => textOf(title).toLowerCase() === named.toLowerCase()).map(({ sys_id }) => textOf(sys_id));
                const ids = found.length > 0 ? found : [textOf((await oneByName(client, named, CATEGORY, NOTHING_READ, 'sys_id,title')).sys_id)];
                let linked = [];
                try {
                    const [item, of] = await pointsTo(client, 'sc_cat_item_category', ['sc_cat_item', 'sc_category'], '');
                    for (const id of ids)
                        linked.push(...await linkedTo(client, 'sc_cat_item_category', [of, item], id, `the category "${named}"`, ''));
                    linked = [...new Set(linked)];
                    if (portions(linked).length > 1)
                        throw new ServiceNowError(`${linked.length} items are linked to it, more than one query can name.`, 'INVALID_REQUEST');
                }
                catch (e) {
                    if (!(e instanceof ServiceNowError) || e.code === 'AUTHENTICATION_FAILED')
                        throw e;
                    linked = [];
                    incomplete = `Only the items whose own category this is. Those that stand in it through sc_cat_item_category are not in this list: ${e.message.trim()}`;
                }
                if (ids.length > 1)
                    categories = ids;
                query += `^categoryIN${ids.join(',')}${linked.length > 0 ? `^ORsys_idIN${linked.join(',')}` : ''}`;
            }
            const resp = await client.queryRecords({ table: 'sc_cat_item', query, limit: args.limit || 20, fields: 'sys_id,name,short_description,category,price' });
            return listAnswer(resp, 'catalog_items', { shown: 'active items only', ...(categories ? { categories } : {}), ...(incomplete ? { note: incomplete } : {}) });
        }
        case 'snow_cat_catalog_query': {
            if (!args.query)
                throw new ServiceNowError('query is required', 'INVALID_REQUEST');
            const words = wordsIn(args.query, ['name', 'short_description']);
            const resp = await client.queryRecords({ table: 'sc_cat_item', query: `${words}^active=true`, limit: args.limit || 10 });
            const others = resp.count === 0 && !resp.rows_left_out ? await countBeside(client, 'sc_cat_item', `${words}^active=false`) : undefined;
            return listAnswer(resp, 'catalog_items', { shown: 'active items only, with every word of the search', ...(others === undefined ? {} : { inactive: others }) });
        }
        case 'snow_cat_catalog_item_read': {
            if (!args.sys_id_or_name)
                throw new ServiceNowError('sys_id_or_name is required', 'INVALID_REQUEST');
            const item = await oneByName(client, args.sys_id_or_name, { table: 'sc_cat_item', what: 'catalog item', by: ['name'], apart: ['category', 'active'] });
            return { ...item, ...await variablesOf(client, textOf(item.sys_id)) };
        }
        case 'snow_cat_catalog_item_add': {
            requireWrite();
            if (!args.name || !args.short_description)
                throw new ServiceNowError('name and short_description are required', 'INVALID_REQUEST');
            const data = {
                name: args.name,
                short_description: args.short_description,
                active: args.active !== false,
            };
            if (args.description)
                data.description = args.description;
            if (args.category)
                data.category = args.category;
            if (args.price !== undefined)
                data.price = args.price;
            if (args.delivery_time)
                data.delivery_time = args.delivery_time;
            if (args.roles)
                data.roles = args.roles;
            const { data: sent, said } = await withSysIds(client, data, { category: CATEGORY });
            const result = await client.createRecord('sc_cat_item', sent);
            return { ...result, ...said, summary: `Created catalog item "${args.name}"` };
        }
        case 'snow_cat_catalog_item_modify': {
            requireWrite();
            if (!args.sys_id || !args.fields)
                throw new ServiceNowError('sys_id and fields are required', 'INVALID_REQUEST');
            const { data, said } = await withSysIds(client, args.fields, { category: CATEGORY });
            const result = await client.updateRecord('sc_cat_item', args.sys_id, data);
            return { ...result, ...said, summary: `Updated catalog item ${args.sys_id}` };
        }
        case 'snow_cat_catalog_item_order': {
            requireWrite();
            if (!SYS_ID.test(String(args.sys_id ?? '')))
                throw new ServiceNowError('sys_id must be the sys_id of a catalog item. Nothing was sent.', 'INVALID_REQUEST');
            // `markdown/api-reference/rest-apis/c_ServiceCatalogAPI.md:6025-6033`
            const answer = await client.callNowAssist(`/api/sn_sc/servicecatalog/items/${args.sys_id}/order_now`, {
                sysparm_quantity: args.quantity || 1,
                variables: args.variables || {},
            });
            // The request that was made stands under `result`: its sys_id, and not the item's, is what this call wrote.
            const request = (answer?.result ?? {});
            return { item_sys_id: args.sys_id, ...request, summary: `Ordered catalog item ${args.sys_id}${plain(request.request_number ?? request.number) ? `: ${plain(request.request_number ?? request.number)}` : ''}` };
        }
        case 'snow_cat_approval_rule_add': {
            requireWrite();
            if (!args.name || !args.table || !args.approver_type || !args.approver)
                throw new ServiceNowError('name, table, approver_type, and approver are required', 'INVALID_REQUEST');
            const data = {
                name: args.name,
                table: args.table,
                approver_type: args.approver_type,
                active: args.active !== false,
                order: args.order ?? 100,
            };
            const kind = args.approver_type === 'group' ? GROUP : USER;
            const { data: approver, said } = await withSysIds(client, { approver: String(args.approver) }, { approver: kind });
            data[args.approver_type === 'group' ? 'approver_group' : 'approver'] = approver.approver;
            if (args.condition)
                data.condition = args.condition;
            const result = await client.createRecord('sysapproval_rule', data);
            return {
                ...result,
                ...said,
                summary: `Created approval rule "${args.name}" for table "${args.table}" with ${args.approver_type} approver`,
            };
        }
        case 'snow_cat_my_approvals_read': {
            const query = `state=${approvalState(args.state || 'requested')}^approver=${ME}`;
            const resp = await client.queryRecords({ table: 'sysapproval_approver', query, limit: 20, fields: 'sys_id,state,approver,sysapproval,comments,sys_updated_on' });
            return listAnswer(resp, 'approvals', stateNote(args.state, resp.count));
        }
        case 'snow_cat_approvals_index': {
            const query = inEveryPart(args.query, args.state ? `state=${approvalState(args.state)}` : '');
            const resp = await client.queryRecords({ table: 'sysapproval_approver', query, asked: args.query, limit: args.limit || 10 });
            return listAnswer(resp, 'approvals', stateNote(args.state, resp.count));
        }
        case 'snow_cat_request_approve': {
            requireWrite();
            if (!args.sys_id)
                throw new ServiceNowError('sys_id is required', 'INVALID_REQUEST');
            return await decide(client, args.sys_id, 'approved', args.comments);
        }
        case 'snow_cat_request_reject': {
            requireWrite();
            if (!args.sys_id || !args.comments)
                throw new ServiceNowError('sys_id and comments are required', 'INVALID_REQUEST');
            return await decide(client, args.sys_id, 'rejected', args.comments);
        }
        case 'snow_cat_sla_details_read': {
            if (!args.task_sys_id)
                throw new ServiceNowError('task_sys_id is required', 'INVALID_REQUEST');
            const resp = await client.queryRecords({ table: 'task_sla', query: `task=${await idByNumber(client, 'task', 'task', args.task_sys_id, NOTHING_READ)}`,
                fields: 'sys_id,sla,stage,has_breached,percentage,business_percentage,schedule,planned_end_time,pause_time,business_time_left,sys_updated_on' });
            // `markdown/it-service-management/service-level-management/r_ElapsedTimeCounting.md:21-48`
            return listAnswer(resp, 'slas', { clocks: 'percentage counts all hours, day and night; business_percentage counts the hours of the schedule and is the one to hold against the agreement when there is one. '
                    + 'Without a schedule read percentage: business_percentage is then the same, or 0 or empty where the instance does not fill it.' });
        }
        case 'snow_cat_active_slas_index': {
            // ARC-09-C229: the two stages an active SLA is in, breached or not; the stored values are PN-25's.
            const query = inEveryPart(args.query, 'stageINin_progress,paused');
            const resp = await client.queryRecords({ table: 'task_sla', query, asked: args.query, limit: args.limit || 10 });
            return listAnswer(resp, 'slas');
        }
        case 'snow_cat_catalog_variable_add': {
            requireWrite();
            if (args.cat_item_id)
                onlySysId(args.cat_item_id, 'cat_item_id', 'Nothing was sent.');
            if (!args.cat_item_id || !args.name || !args.question_text || !args.type)
                throw new ServiceNowError('cat_item_id, name, question_text, and type are required', 'INVALID_REQUEST');
            const type = Object.hasOwn(VARIABLE_TYPES, args.type) ? VARIABLE_TYPES[args.type] : /^\d+$/.test(args.type) ? args.type : undefined;
            if (type === undefined) {
                throw new ServiceNowError(`type "${args.type}" is none of ${Object.keys(VARIABLE_TYPES).join(', ')}. Pass one of them, or the number that the instance stores for the type. Nothing was written.`, 'INVALID_REQUEST');
            }
            const result = await client.createRecord('item_option_new', {
                cat_item: args.cat_item_id,
                name: args.name,
                question_text: args.question_text,
                type,
                order: args.order || 100,
                mandatory: args.mandatory ? 'true' : 'false',
            });
            return { ...result, summary: `Created catalog variable "${args.name}" on item ${args.cat_item_id}` };
        }
        case 'snow_cat_catalog_ui_policy_add': {
            requireWrite();
            if (args.cat_item_id)
                onlySysId(args.cat_item_id, 'cat_item_id', 'Nothing was sent.');
            if (!args.cat_item_id || !args.short_description)
                throw new ServiceNowError('cat_item_id and short_description are required', 'INVALID_REQUEST');
            const result = await client.createRecord('catalog_ui_policy', {
                catalog_item: args.cat_item_id,
                short_description: args.short_description,
                // ARC-09-C337: `item` or `set`,
                // `markdown/application-development/servicenow-sdk/fluent-service-catalog-api.md:1780`
                applies_to: 'item',
                catalog_conditions: args.conditions || '',
                reverse_if_false: args.reverse_if_false ? 'true' : 'false',
                active: 'true',
            });
            return { ...result, summary: `Created catalog UI policy "${args.short_description}" on item ${args.cat_item_id}` };
        }
        default:
            return null;
    }
}
