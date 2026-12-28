// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * Virtual Agent (VA) creation and management tools.
 *
 * Extends the read-only VA listing in now-assist.ts with full topic/conversation authoring.
 *
 * Tier 0 (Read):  list_va_topics (already in now-assist), get_va_conversation, discover_va_topics
 * Tier 1 (Write): create_va_topic, update_va_topic
 * Tier AI:        send_va_message (requires NOW_ASSIST_ENABLED)
 *
 * ServiceNow tables: sys_cs_topic, sys_cs_conversation, sys_cs_topic_block
 * API: /api/sn_cs/topic, /api/sn_cs/bot/integration
 */
import { mustShow } from '../utils/record-values.js';
import { USER, refersTo } from './references.js';
import { onlySysId, nameOrNone, idByName } from './one-record.js';
import { inEveryPart } from '../servicenow/client.js';
import { activeUnasked } from '../servicenow/own-columns.js';
import { ServiceNowError } from '../utils/errors.js';
import { requireWrite } from '../utils/permissions.js';
import { listAnswer } from '../utils/list-page.js';
import { fromEach, inOneOf, pointsTo } from './other-tables.js';
import { NOTHING_READ } from './states.js';
import { notOverRest, notOverRestText } from './not-over-rest.js';
export function vaToolManifest() {
    return [
        {
            name: 'snow_va_va_topic_add',
            description: notOverRestText('snow_va_va_topic_add'),
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'Topic name (display name)' },
                    description: { type: 'string', description: 'What this topic handles' },
                    category: { type: 'string', description: 'Topic category sys_id' },
                    active: { type: 'boolean', description: 'Activate immediately (default true)' },
                    fulfillment_type: { type: 'string', description: 'Fulfillment type: "itsm_integration", "custom", "web_service"' },
                },
                required: ['name'],
            },
            gate: 'write',
            mutates: true,
            unsupported: true,
        },
        {
            name: 'snow_va_va_topic_modify',
            description: 'Update a designed Virtual Agent topic (sys_cb_topic). A live copy (sys_cs_topic) is refused: it is cleaned every 12 hours and the design stays as it was. **[Write]**',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'Topic sys_id' },
                    fields: { type: 'object', description: 'Fields to update (name, description, active, etc.)' },
                },
                required: ['sys_id', 'fields'],
            },
            gate: 'write',
            mutates: true,
            table: 'sys_cb_topic',
        },
        {
            name: 'snow_va_va_topic_read',
            description: 'Get the record of a Virtual Agent topic: the designed one (sys_cb_topic), or a live copy (sys_cs_topic). Its blocks and trigger phrases are records of their own and are not read',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'Topic sys_id' },
                },
                required: ['sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_va_va_topics_full_index',
            description: 'List Virtual Agent topics: as they were designed (sys_cb_topic), and beside them the copies that are live (sys_cs_topic, cleaned every 12 hours). record_table says which of the two each is',
            inputSchema: {
                type: 'object',
                properties: {
                    active: { type: 'boolean', description: 'Filter to active topics only (default true)' },
                    category: { type: 'string', description: 'Filter by category name' },
                    query: { type: 'string', description: 'Additional encoded query' },
                    limit: { type: 'number', description: 'Max results (default 50)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_va_va_conversation_read',
            description: 'Get conversation history for a Virtual Agent session',
            inputSchema: {
                type: 'object',
                properties: {
                    conversation_id: { type: 'string', description: 'Conversation sys_id, as snow_va_va_conversations_index lists them' },
                    limit: { type: 'number', description: 'Max messages (default 50)' },
                },
                required: ['conversation_id'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_va_va_conversations_index',
            description: 'List recent Virtual Agent conversations, the newest first',
            inputSchema: {
                type: 'object',
                properties: {
                    topic_sys_id: { type: 'string', description: 'Filter by topic' },
                    user_sys_id: { type: 'string', description: 'Filter by user' },
                    limit: { type: 'number', description: 'Max results (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_va_va_categories_index',
            description: 'List Virtual Agent topic categories',
            inputSchema: {
                type: 'object',
                properties: {
                    limit: { type: 'number', description: 'Max results (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
    ];
}
const CATEGORY = { table: 'sys_cb_topic_category', what: 'topic category', by: ['name'], apart: [] };
/** The topic as it was designed, and the copy that runs (`markdown/conversational-interfaces/virtual-agent/installed-wth-virtual-agent.md:451-471`). */
const TOPICS = ['sys_cb_topic', 'sys_cs_topic'];
export async function topics(client, args, limit) {
    const source = (table, is) => ({ table, is, query: async () => {
            const own = args.active !== false ? ['active=true'] : [];
            if (args.category) {
                const [category] = await pointsTo(client, table, ['sys_cb_topic_category'], `A topic can have several categories, and a column that holds a list is not found this way. Leave category out for all topics. ${NOTHING_READ}`);
                own.push(`${category}=${await idByName(client, args.category, CATEGORY, NOTHING_READ)}`);
            }
            return { query: inEveryPart(args.query, own), asked: args.query, unasked: activeUnasked(args), fields: 'sys_id,name,active,category,description,fulfillment_type,sys_updated_on' };
        } });
    return await fromEach(client, 'topics', [source(TOPICS[0], 'designed'), source(TOPICS[1], 'live copy')], limit);
}
export async function dispatchVaAction(client, name, args) {
    switch (name) {
        case 'snow_va_va_topic_add': {
            requireWrite();
            throw notOverRest('snow_va_va_topic_add');
        }
        case 'snow_va_va_topic_modify': {
            requireWrite();
            if (!args.sys_id || !args.fields)
                throw new ServiceNowError('sys_id and fields are required', 'INVALID_REQUEST');
            const { table } = await inOneOf(client, TOPICS, args.sys_id);
            if (table !== 'sys_cb_topic') {
                throw new ServiceNowError(`${args.sys_id} is a live copy of a topic (${table}), which the instance cleans every 12 hours: change the designed topic (sys_cb_topic). Nothing was written.`, 'INVALID_REQUEST');
            }
            const result = await client.updateRecord('sys_cb_topic', args.sys_id, args.fields);
            return { action: 'updated', sys_id: args.sys_id, ...result };
        }
        case 'snow_va_va_topic_read': {
            if (!args.sys_id)
                throw new ServiceNowError('sys_id is required', 'INVALID_REQUEST');
            const { table, record } = await inOneOf(client, TOPICS, args.sys_id);
            return { record_table: table, ...record };
        }
        case 'snow_va_va_topics_full_index': {
            return await topics(client, args, args.limit || 50);
        }
        case 'snow_va_va_conversation_read': {
            if (!args.conversation_id)
                throw new ServiceNowError('conversation_id is required', 'INVALID_REQUEST');
            const resp = await client.queryRecords({
                table: 'sys_cs_message',
                orderBy: 'sys_created_on',
                query: `conversation=${onlySysId(args.conversation_id, 'conversation_id')}`,
                limit: args.limit || 50,
                fields: 'sys_id,message,speaker,sys_created_on',
            });
            return listAnswer(resp, 'messages', { conversation_id: args.conversation_id, message_count: resp.total ?? null });
        }
        case 'snow_va_va_conversations_index': {
            const own = [];
            if (args.topic_sys_id)
                own.push(`topic=${onlySysId(args.topic_sys_id, 'topic_sys_id')}`);
            if (args.user_sys_id)
                own.push(refersTo('user', args.user_sys_id, USER));
            const resp = await client.queryRecords({
                table: 'sys_cs_conversation',
                query: own.join('^') || undefined,
                orderBy: '-sys_created_on',
                limit: args.limit || 25,
                fields: 'sys_id,topic,user,state,sys_created_on,sys_updated_on',
            });
            await nameOrNone(client, resp, args.user_sys_id, USER);
            return listAnswer(resp, 'conversations');
        }
        case 'snow_va_va_categories_index': {
            const resp = await client.queryRecords({
                table: CATEGORY.table,
                orderBy: 'name',
                limit: args.limit || 25,
                // The form has Name and Description (`markdown/conversational-interfaces/virtual-agent/create-topic-category.md:49-53`).
                fields: 'sys_id,name,description,sys_scope,sys_updated_on',
            });
            mustShow(resp.records, CATEGORY.table, ['name']);
            return listAnswer(resp, 'categories');
        }
        default:
            return null;
    }
}
