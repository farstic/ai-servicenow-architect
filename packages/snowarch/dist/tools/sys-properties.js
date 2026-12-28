// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * System Properties tools — read and manage ServiceNow sys_properties records.
 *
 * Tier 0 (Read): list, get, search, bulk_get, categories
 * Tier 1 (Write): set, delete, bulk_set, import
 * Tier 0 (Audit): history (read-only)
 *
 * ServiceNow table: sys_properties, sys_audit_sys_properties
 */
import { inEveryPart } from '../servicenow/client.js';
import { ServiceNowError } from '../utils/errors.js';
import { requireWrite } from '../utils/permissions.js';
import { listAnswer, nothingCame, pageOf } from '../utils/list-page.js';
import { mustShow, textOf } from '../utils/record-values.js';
import { Writes, listed, portions } from './item-by-item.js';
import { oneByName } from './one-record.js';
import { NOTHING_READ } from './states.js';
import { inQuery } from '../utils/query-value.js';
import { linkedTo, pointsTo } from './other-tables.js';
export function sysPropertiesToolManifest() {
    return [
        {
            name: 'snow_cfg_system_property_read',
            description: 'Get a ServiceNow system property value and metadata by name',
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'Property name (e.g. "glide.smtp.host")' },
                },
                required: ['name'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_cfg_system_property_set',
            description: 'Create or update a ServiceNow system property value. **[Write]**',
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'Property name' },
                    value: { type: 'string', description: 'Property value' },
                    description: { type: 'string', description: 'Optional description' },
                    type: { type: 'string', description: 'Property type: string, integer, boolean, choice, password2, etc.' },
                },
                required: ['name', 'value'],
            },
            gate: 'write',
            mutates: true,
            table: 'sys_properties',
        },
        {
            name: 'snow_cfg_system_properties_index',
            description: 'List system properties with optional filtering',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Encoded query to filter properties' },
                    category: { type: 'string', description: 'Only the properties of this category: its name, as snow_cfg_property_categories_index lists it, or its sys_id' },
                    type: { type: 'string', description: 'Filter by type (e.g. "boolean", "string")' },
                    limit: { type: 'number', description: 'Max records (default 50)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_cfg_system_property_remove',
            description: 'Delete a system property by name. **[Write]**',
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'Property name to delete' },
                },
                required: ['name'],
            },
            gate: 'write',
            mutates: true,
            table: 'sys_properties',
        },
        {
            name: 'snow_cfg_system_properties_query',
            description: 'Search system properties by name, value, or description',
            inputSchema: {
                type: 'object',
                properties: {
                    search: { type: 'string', description: 'Search text matched against name, value, and description' },
                    limit: { type: 'number', description: 'Max results (default 20)' },
                },
                required: ['search'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_cfg_get_properties_bulk',
            description: 'Retrieve multiple system property values in a single call',
            inputSchema: {
                type: 'object',
                properties: {
                    names: { type: 'array', items: { type: 'string' }, description: 'Array of property names to retrieve' },
                },
                required: ['names'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_cfg_set_properties_bulk',
            description: 'Create or update several system properties. All of them are checked before the first is written, the first failure ends it, and the answer has of '
                + 'each what became of it and the value it had before. Each change makes the instance flush its caches. **[Write]**',
            inputSchema: {
                type: 'object',
                properties: {
                    properties: {
                        type: 'array',
                        description: 'Array of {name, value, description?} objects',
                        items: {
                            type: 'object',
                            properties: {
                                name: { type: 'string' },
                                value: { type: 'string' },
                                description: { type: 'string' },
                            },
                            required: ['name', 'value'],
                        },
                    },
                },
                required: ['properties'],
            },
            gate: 'write',
            // It calls createRecord/updateRecord on sys_properties (dry_run skips the write, but the tool can write). Declared `false` until ARC-04-S09, which kept it out of the
            // generated §2.1 ask-list — a write that never prompted.
            mutates: true,
            table: 'sys_properties',
        },
        {
            name: 'snow_cfg_properties_export',
            description: 'Export the system properties that match a query as one JSON object, at most 500, by name. An export that is cut says so, also inside the object, '
                + 'and snow_cfg_properties_import refuses it',
            inputSchema: {
                type: 'object',
                properties: {
                    category: { type: 'string', description: 'Only the properties of this category: its name or its sys_id' },
                    query: { type: 'string', description: 'Encoded query filter' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_cfg_properties_import',
            description: 'Import (create or update) system properties from a JSON object. All of them are checked before the first is written, the first failure ends it, and '
                + 'the answer has of each what became of it and the value it had before. **[Write]**',
            inputSchema: {
                type: 'object',
                properties: {
                    properties: {
                        type: 'object',
                        description: 'Key-value map of property names to values (e.g. {"glide.smtp.host": "smtp.example.com"})',
                    },
                    dry_run: { type: 'boolean', description: 'If true, show what would be changed without writing (default false)' },
                },
                required: ['properties'],
            },
            gate: 'write',
            mutates: true,
            table: 'sys_properties',
        },
        {
            name: 'snow_cfg_property_validate',
            description: 'Validate a property value against its declared type constraints without saving',
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'Property name' },
                    value: { type: 'string', description: 'Value to validate' },
                },
                required: ['name', 'value'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_cfg_property_categories_index',
            description: 'List all unique property categories with their record counts',
            inputSchema: {
                type: 'object',
                properties: {},
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_cfg_property_history_read',
            description: 'The audited changes to the value of a system property, the newest first. Without audit rows it is not known whether it was ever changed: the table may not be audited',
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'Property name' },
                    limit: { type: 'number', description: 'Max audit records (default 20)' },
                },
                required: ['name'],
            },
            gate: 'none',
            mutates: false,
        },
    ];
}
/** The most properties of one export. */
const EXPORTED_AT_MOST = 500;
/** Stands in the map of a cut export, so that an import of it is refused: whoever imports it takes it for the whole. */
const CUT = '(cut export)';
const NOTHING_WRITTEN = 'Nothing was written.';
/** What can be said of the properties without a request, for all of them before the first is written. All values are stored as text. */
function settingsOf(given) {
    if (given.length === 0)
        throw new ServiceNowError(`properties is empty. ${NOTHING_WRITTEN}`, 'INVALID_REQUEST');
    const wrong = [];
    const names = new Set();
    const settings = given.map((one, index) => {
        const { name, value, description } = one ?? {};
        const text = typeof name === 'string' ? name : '';
        if (text === CUT)
            throw new ServiceNowError(`This is a cut export (${textOf(value)}): export again with a narrower query, and import that. ${NOTHING_WRITTEN}`, 'INVALID_REQUEST');
        if (!text.trim())
            wrong.push(`item ${index + 1} has no name`);
        else if (text.includes('^'))
            wrong.push(`"${text}" cannot be looked up, because ^ separates conditions`);
        else if (names.has(text.toLowerCase()))
            wrong.push(`"${text}" is there twice`);
        else if (!['string', 'number', 'boolean'].includes(typeof value)) {
            wrong.push(`the value of "${text}" is ${value === undefined ? 'missing' : value === null ? 'null' : Array.isArray(value) ? 'a list' : 'an object'}`);
        }
        names.add(text.toLowerCase());
        return { name: text, value: String(value), ...(description ? { description: String(description) } : {}) };
    });
    if (wrong.length > 0)
        throw new ServiceNowError(`A property has a name and a text: ${listed(wrong)}. ${NOTHING_WRITTEN}`, 'INVALID_REQUEST');
    return settings;
}
/** The properties that are there under these names, all read before the first is written: an update is told with the value that it replaces. */
async function thoseThere(client, settings) {
    const there = new Map();
    for (const some of portions(settings.map(({ name }) => `name=${name}`), 3_000)) {
        const page = await client.queryRecords({ table: 'sys_properties', query: some.join('^OR'), limit: 2 * some.length, fields: 'sys_id,name,value' });
        mustShow(page.records, 'sys_properties', ['name']);
        for (const record of page.records) {
            const name = textOf(record.name).toLowerCase();
            if (there.has(name))
                throw new ServiceNowError(`There are two properties called "${textOf(record.name)}", so it is not known which one is meant. ${NOTHING_WRITTEN}`, 'INVALID_REQUEST');
            there.set(name, record);
        }
        if (page.rows_left_out) {
            const unseen = some.map((term) => term.slice('name='.length)).filter((name) => !there.has(name.toLowerCase()));
            throw new ServiceNowError(`The instance counts ${page.total} of these properties and shows this account ${page.count}. At least one of ${listed(unseen)} is there and cannot be `
                + `read, and a create would make a second one. ${NOTHING_WRITTEN}`, 'INSUFFICIENT_PRIVILEGES');
        }
    }
    return there;
}
/** Writes them in their order until one fails: they were meant to stand together. `rowOf` gives the row of one before it is written. */
async function setAll(client, settings, there, rowOf) {
    const writes = new Writes(true);
    const rows = [];
    for (const { name, ...data } of settings) {
        const had = there.get(name.toLowerCase());
        rows.push(await writes.one(name, rowOf({ name, ...data }, had), async () => {
            if (had)
                await client.updateRecord('sys_properties', textOf(had.sys_id), data);
            else
                await client.createRecord('sys_properties', { name, ...data });
            return {};
        }));
    }
    return { writes, rows };
}
const CATEGORY = { table: 'sys_properties_category', what: 'property category', by: ['name'], apart: ['title'] };
const LINKS = 'sys_properties_category_m2m';
/**
 * The columns of the table that puts properties into categories. The form of a property has no category (`markdown/platform-administration/
 * t_AddAPropertyUsingSysPropsList.md`), and an instance leaves out a condition on a column that is not there: a filter by it meant "all of them". The
 * tables are printed (`markdown/application-development/app-engine-studio/supported-features-metadata-custom-templates.md:77, 263`), the columns are
 * not, so the instance's own dictionary says which one points to what.
 */
const linkColumns = async (client, way) => {
    const [property, category] = await pointsTo(client, LINKS, ['sys_properties', CATEGORY.table], way);
    return { property, category };
};
/** The condition that keeps a list to the properties of one category, or none. */
async function inCategory(client, asked) {
    if (!asked)
        return '';
    const way = `Leave category out and pass a query, for example nameSTARTSWITHglide.email. ${NOTHING_READ}`;
    const columns = await linkColumns(client, way);
    const { sys_id, name } = await oneByName(client, asked, CATEGORY, NOTHING_READ, 'sys_id,name');
    const called = `the category "${textOf(name) || String(asked)}"`;
    const ids = await linkedTo(client, LINKS, [columns.category, columns.property], textOf(sys_id), called, way);
    if (ids.length === 0)
        throw new ServiceNowError(`No property is linked to ${called}.`, 'NOT_FOUND');
    return `sys_idIN${ids.join(',')}`;
}
export async function dispatchSysPropertiesAction(client, name, args) {
    switch (name) {
        case 'snow_cfg_system_property_read': {
            if (!args.name)
                throw new ServiceNowError('name is required', 'INVALID_REQUEST');
            const resp = await client.queryRecords({
                table: 'sys_properties',
                query: `name=${inQuery(args.name)}`,
                limit: 1,
                fields: 'sys_id,name,value,description,type,category,private,read_roles,write_roles,sys_updated_on,sys_updated_by',
            });
            if (resp.rows_left_out)
                throw nothingCame(resp, '');
            if (resp.count === 0)
                return { found: false, name: args.name };
            return { found: true, ...resp.records[0] };
        }
        case 'snow_cfg_system_property_set': {
            requireWrite();
            if (!args.name || args.value === undefined)
                throw new ServiceNowError('name and value are required', 'INVALID_REQUEST');
            // Check if exists
            const existing = await client.queryRecords({ table: 'sys_properties', query: `name=${inQuery(args.name)}`, limit: 2, fields: 'sys_id,value' });
            if (existing.rows_left_out && existing.count === 0)
                throw nothingCame(existing, '');
            if (existing.count > 1 || existing.rows_left_out) {
                throw new ServiceNowError(`The instance has ${existing.total ?? existing.count} properties called "${args.name}", so it is not known which one is meant. Shown: ${existing.records.map((one) => `${textOf(one.sys_id)} (${textOf(one.value)})`).join('; ')}. Change or remove the one you mean by its sys_id with `
                    + 'snow_core_record_modify or snow_core_record_remove on sys_properties. Nothing was written.', existing.rows_left_out ? 'INSUFFICIENT_PRIVILEGES' : 'INVALID_REQUEST');
            }
            if (existing.count > 0) {
                const sysId = String(existing.records[0].sys_id);
                const payload = { value: args.value };
                if (args.description)
                    payload.description = args.description;
                if (args.type)
                    payload.type = args.type;
                const result = await client.updateRecord('sys_properties', sysId, payload);
                return { action: 'updated', name: args.name, previous_value: existing.records[0].value, new_value: args.value, ...result };
            }
            else {
                const payload = { name: args.name, value: args.value };
                if (args.description)
                    payload.description = args.description;
                if (args.type)
                    payload.type = args.type;
                const result = await client.createRecord('sys_properties', payload);
                return { action: 'created', name: args.name, value: args.value, ...result };
            }
        }
        case 'snow_cfg_system_properties_index': {
            const resp = await client.queryRecords({
                table: 'sys_properties',
                query: inEveryPart(args.query, [await inCategory(client, args.category), args.type ? `type=${inQuery(args.type)}` : '']),
                asked: args.query,
                limit: args.limit || 50,
                fields: 'sys_id,name,value,description,type,sys_updated_on',
            });
            return listAnswer(resp, 'properties');
        }
        case 'snow_cfg_system_property_remove': {
            requireWrite();
            if (!args.name)
                throw new ServiceNowError('name is required', 'INVALID_REQUEST');
            const existing = await client.queryRecords({ table: 'sys_properties', query: `name=${inQuery(args.name)}`, limit: 2, fields: 'sys_id,value' });
            if (existing.rows_left_out && existing.count === 0)
                throw nothingCame(existing, '');
            if (existing.count > 1 || existing.rows_left_out) {
                throw new ServiceNowError(`The instance has ${existing.total ?? existing.count} properties called "${args.name}", so it is not known which one is meant. Shown: ${existing.records.map((one) => `${textOf(one.sys_id)} (${textOf(one.value)})`).join('; ')}. Change or remove the one you mean by its sys_id with `
                    + 'snow_core_record_modify or snow_core_record_remove on sys_properties. Nothing was written.', existing.rows_left_out ? 'INSUFFICIENT_PRIVILEGES' : 'INVALID_REQUEST');
            }
            if (existing.count === 0)
                return { deleted: false, name: args.name, message: 'Property not found' };
            const sysId = String(existing.records[0].sys_id);
            await client.deleteRecord('sys_properties', sysId);
            return { deleted: true, name: args.name, sys_id: sysId, previous_value: existing.records[0].value };
        }
        case 'snow_cfg_system_properties_query': {
            if (!args.search)
                throw new ServiceNowError('search is required', 'INVALID_REQUEST');
            const q = `nameLIKE${inQuery(args.search)}^ORvalueLIKE${inQuery(args.search)}^ORdescriptionLIKE${inQuery(args.search)}`;
            const resp = await client.queryRecords({
                table: 'sys_properties',
                query: q,
                limit: args.limit || 20,
                fields: 'sys_id,name,value,description,type,category',
            });
            return listAnswer(resp, 'results');
        }
        case 'snow_cfg_get_properties_bulk': {
            if (!args.names || !Array.isArray(args.names) || args.names.length === 0) {
                throw new ServiceNowError('names array is required', 'INVALID_REQUEST');
            }
            const nameIn = args.names.join(',');
            const resp = await client.queryRecords({
                table: 'sys_properties',
                query: `nameIN${inQuery(nameIn)}`,
                limit: args.names.length + 10,
                fields: 'name,value,type,category',
            });
            const result = {};
            for (const rec of resp.records) {
                result[String(rec.name)] = String(rec.value ?? '');
            }
            const came = new Set(Object.keys(result).map((n) => n.toLowerCase()));
            const missing = args.names.filter((n) => !came.has(String(n).trim().toLowerCase()));
            // One that the instance counts and does not hand over is there: told that it is not, a reader creates it a second time.
            return { properties: result, ...(resp.rows_left_out ? { not_shown: missing, note: 'The instance counts more of these properties than it shows this account: at least one of not_shown is there.' }
                    : { not_found: missing }), found_count: resp.count, rows_read: pageOf(resp) };
        }
        case 'snow_cfg_set_properties_bulk': {
            requireWrite();
            if (!args.properties || !Array.isArray(args.properties)) {
                throw new ServiceNowError('properties array is required', 'INVALID_REQUEST');
            }
            const settings = settingsOf(args.properties);
            const { writes, rows } = await setAll(client, settings, await thoseThere(client, settings), ({ name }, had) => ({ name: had ? textOf(had.name) : name, action: had ? 'updated' : 'created', ...(had ? { previous_value: had.value ?? null } : {}) }));
            const told = writes.summed(settings.length, 'properties written');
            // `action` says what was done, and nothing was done with these.
            const results = rows.map(({ action, ...row }) => (row.status === 'done' ? { action, ...row } : { ...row, would_be: action }));
            return { ...told, processed: settings.length - Number(told.not_tried), results };
        }
        case 'snow_cfg_properties_export': {
            const resp = await client.queryRecords({
                table: 'sys_properties',
                query: inEveryPart(args.query, await inCategory(client, args.category)),
                asked: args.query,
                orderBy: 'name',
                limit: EXPORTED_AT_MOST,
                fields: 'name,value',
            });
            const { records, count, total } = resp;
            mustShow(records, 'sys_properties', ['name', 'value']);
            const exported = {};
            // Without a total a full page may be a part of them.
            const cut = resp.truncated ?? count === EXPORTED_AT_MOST;
            if (cut)
                exported[CUT] = `the first ${count}${total == null ? '' : ` of ${total}`} by name`;
            for (const record of records)
                exported[textOf(record.name)] = String(record.value ?? '');
            return { whole: !cut && !resp.rows_left_out, ...pageOf(resp), properties: exported };
        }
        case 'snow_cfg_properties_import': {
            if (!args.dry_run)
                requireWrite();
            if (!args.properties || typeof args.properties !== 'object') {
                throw new ServiceNowError('properties object is required', 'INVALID_REQUEST');
            }
            const settings = settingsOf(Object.entries(args.properties).map(([key, value]) => ({ name: key, value })));
            const there = await thoseThere(client, settings);
            const rowOf = ({ name: called, value }, had) => (had ? { name: textOf(had.name), action: 'update', previous_value: had.value ?? null, new_value: value } : { name: called, action: 'create', value });
            if (args.dry_run) {
                const changes = settings.map((one) => rowOf(one, there.get(one.name.toLowerCase())));
                return { summary: `${NOTHING_WRITTEN} ${there.size} would be updated and ${settings.length - there.size} created.`, dry_run: true, count: changes.length, changes };
            }
            const { writes, rows } = await setAll(client, settings, there, rowOf);
            return { ...writes.summed(settings.length, 'properties written'), dry_run: false, count: rows.length, changes: rows };
        }
        case 'snow_cfg_property_validate': {
            if (!args.name || args.value === undefined)
                throw new ServiceNowError('name and value are required', 'INVALID_REQUEST');
            const resp = await client.queryRecords({ table: 'sys_properties', query: `name=${inQuery(args.name)}`, limit: 1, fields: 'name,type,value' });
            if (resp.rows_left_out)
                throw nothingCame(resp, '');
            if (resp.count === 0)
                return { name: args.name, exists: false, validation: 'Property does not exist (would be created as new)' };
            const prop = resp.records[0];
            const propType = String(prop.type || 'string');
            let valid = true;
            let message = 'Valid';
            if (propType === 'integer' && isNaN(Number(args.value))) {
                valid = false;
                message = `Expected integer, got "${args.value}"`;
            }
            if (propType === 'boolean' && !['true', 'false'].includes(String(args.value).toLowerCase())) {
                valid = false;
                message = `Expected boolean (true/false), got "${args.value}"`;
            }
            return { name: args.name, type: propType, current_value: prop.value, proposed_value: args.value, valid, message };
        }
        case 'snow_cfg_property_categories_index': {
            const { category } = await linkColumns(client, NOTHING_READ);
            const groups = await client.runAggregateQuery(LINKS, { groupBy: category });
            const counts = new Map(groups.map(({ stats, groupby_fields: by }) => [textOf(by?.[0]?.value), Number(stats?.count)]));
            const names = await client.queryRecords({ table: CATEGORY.table, fields: 'sys_id,name', orderBy: 'name', limit: 1_000 });
            const categories = names.records.map(({ sys_id, name: called }) => ({ category: textOf(called), sys_id: textOf(sys_id), count: counts.get(textOf(sys_id)) ?? 0 }))
                .sort((a, b) => b.count - a.count);
            return { total_categories: names.total ?? null, rows_read: pageOf(names), categories };
        }
        case 'snow_cfg_property_history_read': {
            if (!args.name)
                throw new ServiceNowError('name is required', 'INVALID_REQUEST');
            // An audit row has the sys_id of its record (`markdown/platform-security/c_UnderstandingTheSysAuditTable.md:53-57`).
            const property = await oneByName(client, args.name, { table: 'sys_properties', what: 'system property', by: ['name'], apart: ['value'] }, NOTHING_READ, 'sys_id,name');
            const resp = await client.queryRecords({
                table: 'sys_audit',
                query: `tablename=sys_properties^documentkey=${textOf(property.sys_id)}^fieldname=value`,
                orderBy: '-sys_created_on',
                limit: args.limit || 20,
                fields: 'sys_created_on,sys_created_by,oldvalue,newvalue,reason',
            });
            return listAnswer(resp, 'history', { name: args.name, ...(resp.count === 0 && !resp.rows_left_out ? { note: 'No audit rows: the value was not changed since auditing began, or sys_properties is not audited.' } : {}) });
        }
        default:
            return null;
    }
}
