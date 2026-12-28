// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * Integration tools — REST Messages, Transform Maps, Import Sets, and Event Registry.
 * Read tools: Tier 0. Write tools: Tier 1 (WRITE_ENABLED=true).
 * Inspired by snow-flow's "Automation/Integration" category.
 */
import { inEveryPart } from '../servicenow/client.js';
import { requireForTable } from '../utils/table-family.js';
import { ServiceNowError } from '../utils/errors.js';
import { requireWrite, requireScripting } from '../utils/permissions.js';
import { tableChain } from './discovery.js';
import { oneByName, onlySysId } from './one-record.js';
import { NOTHING_READ, choiceByLabel, filterByLabel, word } from './states.js';
import { inQuery } from '../utils/query-value.js';
import { notOverRest, notOverRestText } from './not-over-rest.js';
export function integrationToolManifest() {
    return [
        // ── Outbound REST Messages ───────────────────────────────────────────────
        {
            name: 'snow_intg_rest_messages_index',
            description: 'List outbound REST Message configurations (integrations with external APIs)',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Search by name or description' },
                    limit: { type: 'number', description: 'Max records to return (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_intg_rest_message_read',
            description: 'Get the record of an outbound REST message by its exact name or its sys_id. Its methods, each with an endpoint of its own, are not read',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id_or_name: { type: 'string', description: 'REST Message sys_id or exact name' },
                },
                required: ['sys_id_or_name'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_intg_rest_message_functions_index',
            description: 'List HTTP methods (functions) defined within a REST Message',
            inputSchema: {
                type: 'object',
                properties: {
                    rest_message_sys_id: { type: 'string', description: 'Parent REST Message sys_id' },
                    limit: { type: 'number', description: 'Max records to return (default 25)' },
                },
                required: ['rest_message_sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_intg_rest_message_add',
            description: 'Create a new outbound REST Message definition (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'Unique REST Message name' },
                    endpoint: { type: 'string', description: 'Base URL endpoint (e.g. "https://api.example.com/v1")' },
                    description: { type: 'string', description: 'Purpose/description of this integration' },
                    use_mutual_auth: { type: 'boolean', description: 'Whether to use mutual TLS authentication' },
                    authentication_type: {
                        type: 'string',
                        description: 'Auth type: "no_authentication", "basic", "oauth2"',
                    },
                },
                required: ['name', 'endpoint'],
            },
            gate: 'write',
            mutates: true,
            table: 'sys_rest_message',
        },
        // ── Transform Maps ──────────────────────────────────────────────────────
        {
            name: 'snow_intg_transform_maps_index',
            description: 'List Transform Maps used for importing data into ServiceNow tables',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Search by name or target table' },
                    target_table: { type: 'string', description: 'Filter by target table name (e.g. "incident")' },
                    limit: { type: 'number', description: 'Max records to return (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_intg_transform_map_read',
            description: 'Get the record of a transform map by its exact name or its sys_id. Its field maps are records of their own and are not read',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id_or_name: { type: 'string', description: 'Transform Map sys_id or exact name' },
                },
                required: ['sys_id_or_name'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_intg_transform_map_exec',
            description: notOverRestText('snow_intg_transform_map_exec'),
            inputSchema: {
                type: 'object',
                properties: {
                    transform_map_sys_id: { type: 'string', description: 'sys_id of the Transform Map to run' },
                    import_set_sys_id: { type: 'string', description: 'sys_id of the Import Set containing source data' },
                },
                required: ['transform_map_sys_id', 'import_set_sys_id'],
            },
            gate: 'write',
            mutates: true,
            unsupported: true,
        },
        {
            name: 'snow_intg_transform_field_maps_index',
            description: 'List field-level mappings within a Transform Map',
            inputSchema: {
                type: 'object',
                properties: {
                    transform_map_sys_id: { type: 'string', description: 'Parent Transform Map sys_id' },
                    limit: { type: 'number', description: 'Max records to return (default 50)' },
                },
                required: ['transform_map_sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
        // ── Import Sets ─────────────────────────────────────────────────────────
        {
            name: 'snow_intg_import_sets_index',
            description: 'List import sets with an optional filter. What a transformation came to stands on the runs of an import set: state "failed" lists the runs (sys_import_set_run) that ended with errors or did not complete',
            inputSchema: {
                type: 'object',
                properties: {
                    state: { type: 'string', description: 'State of the import set, by its label on this instance (Loading, Loaded, Processed; Pending, Running, Error for concurrent imports), or failed for the runs' },
                    query: { type: 'string', description: 'Additional encoded query string' },
                    limit: { type: 'number', description: 'Max records to return (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_intg_import_set_read',
            description: 'Get the record of an import set. Its rows are not counted',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'Import Set sys_id' },
                },
                required: ['sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_intg_import_set_row_add',
            description: 'Insert a row into an Import Set staging table for later transformation (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    staging_table: {
                        type: 'string',
                        description: 'Staging table name (e.g. "u_import_incident"). Must already exist.',
                    },
                    data: { type: 'object', description: 'Key-value pairs for the staging table row' },
                },
                required: ['staging_table', 'data'],
            },
            gate: 'write',
            mutates: true,
        },
        {
            name: 'snow_intg_data_sources_index',
            description: 'List Import Set data source definitions (file/JDBC/REST loaders)',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Search by name' },
                    type: { type: 'string', description: 'Filter by type: file, jdbc, ldap, rest' },
                    limit: { type: 'number', description: 'Max records to return (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        // ── Event Registry & Management ─────────────────────────────────────────
        {
            name: 'snow_intg_event_registry_index',
            description: 'List registered event definitions in the ServiceNow event registry',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Search events by name or description' },
                    limit: { type: 'number', description: 'Max records to return (default 50)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_intg_event_registry_entry_read',
            description: 'Get details of a specific registered event definition',
            inputSchema: {
                type: 'object',
                properties: {
                    name_or_sysid: { type: 'string', description: 'Event name (e.g. "incident.created") or sys_id' },
                },
                required: ['name_or_sysid'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_intg_event_register',
            description: 'Register a new custom event in the event registry. The name is written '
                + 'to event_name (the matching key on sysevent_register) and suffix is derived from '
                + 'everything after the first dot segment. Requires SCRIPTING_ENABLED=true.',
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'Unique event name (e.g. "my_app.record_created")' },
                    description: { type: 'string', description: 'Description of when this event fires' },
                    table: { type: 'string', description: 'Table that fires this event (e.g. "incident")' },
                    fired_by: { type: 'string', description: 'What fires this event (e.g. "Business Rule: Duplicate detection")' },
                },
                required: ['name', 'table'],
            },
            gate: 'scripting',
            // It calls createRecord on sysevent_register. Declared `false` until ARC-04-S09,
            // which left it out of the generated §2.1 ask-list — a write that never prompted.
            mutates: true,
            table: 'sysevent_register',
        },
        {
            name: 'snow_intg_event_fire',
            description: 'Fire a custom ServiceNow event for a specific record (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    event_name: { type: 'string', description: 'Event name to fire (must be registered)' },
                    table: { type: 'string', description: 'Table name of the target record' },
                    record_sys_id: { type: 'string', description: 'sys_id of the record to fire the event on' },
                    parm1: { type: 'string', description: 'Optional first parameter passed to event handlers' },
                    parm2: { type: 'string', description: 'Optional second parameter passed to event handlers' },
                },
                required: ['event_name', 'table', 'record_sys_id'],
            },
            gate: 'write',
            mutates: true,
            table: 'sysevent',
        },
        {
            name: 'snow_intg_event_log_index',
            description: 'List recent event log entries (fired events and their processing status)',
            inputSchema: {
                type: 'object',
                properties: {
                    event_name: { type: 'string', description: 'Filter by event name' },
                    state: {
                        type: 'string',
                        description: 'Filter by state: ready, processing, processed, error, transferred',
                    },
                    limit: { type: 'number', description: 'Max records to return (default 50)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        // ── OAuth & Credentials ─────────────────────────────────────────────────
        {
            name: 'snow_intg_oauth_applications_index',
            description: 'List OAuth application registry entries (client applications that can authenticate)',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Search by name or client ID' },
                    limit: { type: 'number', description: 'Max records to return (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_intg_credential_aliases_index',
            description: 'List connection and credential aliases used by integrations',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Search by name' },
                    type: { type: 'string', description: 'Filter by type: Credential, or Connection and Credential. The kind of sign-in stands on the credential record' },
                    limit: { type: 'number', description: 'Max records to return (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
    ];
}
export async function dispatchIntegrationAction(client, name, args) {
    switch (name) {
        // ── Outbound REST Messages ───────────────────────────────────────────────
        case 'snow_intg_rest_messages_index': {
            const parts = [];
            if (args.query)
                parts.push(`nameCONTAINS${inQuery(args.query)}^ORdescriptionCONTAINS${inQuery(args.query)}`);
            return await client.queryRecords({
                table: 'sys_rest_message',
                query: parts.join('^') || undefined,
                limit: args.limit ?? 25,
                fields: 'sys_id,name,endpoint,description,authentication_type,sys_updated_on',
            });
        }
        case 'snow_intg_rest_message_read': {
            if (!args.sys_id_or_name)
                throw new ServiceNowError('sys_id_or_name is required', 'INVALID_REQUEST');
            return await oneByName(client, args.sys_id_or_name, { table: 'sys_rest_message', what: 'REST message', by: ['name'], apart: ['sys_scope'] });
        }
        case 'snow_intg_rest_message_functions_index': {
            if (!args.rest_message_sys_id)
                throw new ServiceNowError('rest_message_sys_id is required', 'INVALID_REQUEST');
            return await client.queryRecords({
                table: 'sys_rest_message_fn',
                query: `rest_message=${onlySysId(args.rest_message_sys_id, 'rest_message_sys_id')}`,
                limit: args.limit ?? 25,
                fields: 'sys_id,name,http_method,relative_path,rest_message,sys_updated_on',
            });
        }
        case 'snow_intg_rest_message_add': {
            requireWrite();
            if (!args.name || !args.endpoint)
                throw new ServiceNowError('name and endpoint are required', 'INVALID_REQUEST');
            const data = {
                name: args.name,
                endpoint: args.endpoint,
                description: args.description || '',
                authentication_type: args.authentication_type || 'no_authentication',
            };
            if (args.use_mutual_auth !== undefined)
                data.use_mutual_auth = args.use_mutual_auth;
            const result = await client.createRecord('sys_rest_message', data);
            return { ...result, summary: `Created REST Message "${args.name}"` };
        }
        // ── Transform Maps ──────────────────────────────────────────────────────
        case 'snow_intg_transform_maps_index': {
            const parts = [];
            if (args.target_table)
                parts.push(`target_table=${inQuery(args.target_table)}`);
            if (args.query)
                parts.push(`nameCONTAINS${inQuery(args.query)}^ORtarget_tableCONTAINS${inQuery(args.query)}`);
            return await client.queryRecords({
                table: 'sys_transform_map',
                query: parts.join('^') || undefined,
                limit: args.limit ?? 25,
                fields: 'sys_id,name,target_table,source_table,active,sys_updated_on',
            });
        }
        case 'snow_intg_transform_map_read': {
            if (!args.sys_id_or_name)
                throw new ServiceNowError('sys_id_or_name is required', 'INVALID_REQUEST');
            return await oneByName(client, args.sys_id_or_name, { table: 'sys_transform_map', what: 'transform map', by: ['name'], apart: ['source_table', 'target_table', 'active'] });
        }
        case 'snow_intg_transform_map_exec': {
            requireWrite();
            throw notOverRest('snow_intg_transform_map_exec');
        }
        case 'snow_intg_transform_field_maps_index': {
            if (!args.transform_map_sys_id)
                throw new ServiceNowError('transform_map_sys_id is required', 'INVALID_REQUEST');
            return await client.queryRecords({
                table: 'sys_transform_entry',
                query: `map=${onlySysId(args.transform_map_sys_id, 'transform_map_sys_id')}`,
                limit: args.limit ?? 50,
                fields: 'sys_id,map,source_field,target_field,coalesce,use_source_script,sys_updated_on',
            });
        }
        // ── Import Sets ─────────────────────────────────────────────────────────
        case 'snow_intg_import_sets_index': {
            // How a transformation ended is a state of the run (markdown/integrate-applications/system-import-sets/import-run-details.md:58-67).
            if (args.state && word(args.state) === 'failed') {
                const table = 'sys_import_set_run';
                const { tables } = await tableChain(client, table);
                const ends = [];
                for (const label of ['Complete with errors', 'Did not complete']) {
                    ends.push((await choiceByLabel(client, tables, 'state', label, `Read ${table} with a query of your own.`, NOTHING_READ)).value);
                }
                return await client.queryRecords({ table, query: inEveryPart(args.query, `stateIN${ends.join(',')}`), asked: args.query,
                    limit: args.limit ?? 25, orderBy: '-sys_created_on' });
            }
            const unsure = [];
            const state = args.state ? await filterByLabel(client, 'sys_import_set', 'state', args.state, unsure, 'Pass one of them, or failed for the runs that did not go well.') : '';
            return await client.queryRecords({
                table: 'sys_import_set',
                query: inEveryPart(args.query, state),
                asked: args.query,
                unsure,
                limit: args.limit ?? 25,
                fields: 'sys_id,label,state,table_name,import_count,error_count,sys_created_on',
            });
        }
        case 'snow_intg_import_set_read': {
            if (!args.sys_id)
                throw new ServiceNowError('sys_id is required', 'INVALID_REQUEST');
            return await client.getRecord('sys_import_set', args.sys_id);
        }
        case 'snow_intg_import_set_row_add': {
            requireForTable(args.staging_table);
            if (!args.staging_table || !args.data) {
                throw new ServiceNowError('staging_table and data are required', 'INVALID_REQUEST');
            }
            const result = await client.createRecord(args.staging_table, args.data);
            return { ...result, summary: `Inserted row into staging table "${args.staging_table}"` };
        }
        case 'snow_intg_data_sources_index': {
            const parts = [];
            if (args.type)
                parts.push(`type=${inQuery(args.type)}`);
            if (args.query)
                parts.push(`nameCONTAINS${inQuery(args.query)}`);
            return await client.queryRecords({
                table: 'sys_data_source',
                query: parts.join('^') || undefined,
                limit: args.limit ?? 25,
                fields: 'sys_id,name,type,format,import_set_table_name,sys_updated_on',
            });
        }
        // ── Event Registry ──────────────────────────────────────────────────────
        case 'snow_intg_event_registry_index': {
            const parts = [];
            if (args.query)
                parts.push(`event_nameCONTAINS${inQuery(args.query)}^ORdescriptionCONTAINS${inQuery(args.query)}`);
            return await client.queryRecords({
                table: 'sysevent_register',
                query: parts.join('^') || undefined,
                limit: args.limit ?? 50,
                fields: 'sys_id,event_name,table,description,sys_updated_on',
            });
        }
        case 'snow_intg_event_registry_entry_read': {
            if (!args.name_or_sysid)
                throw new ServiceNowError('name_or_sysid is required', 'INVALID_REQUEST');
            // The event's name stands in event_name (see snow_intg_event_register below).
            return await oneByName(client, args.name_or_sysid, { table: 'sysevent_register', what: 'registered event', by: ['event_name'], apart: ['table', 'description'] });
        }
        case 'snow_intg_event_register': {
            requireScripting();
            if (!args.name || !args.table)
                throw new ServiceNowError('name and table are required', 'INVALID_REQUEST');
            // `event_name`, not `name`. `sysevent_register`'s matching key is `event_name`; the `name`
            // column exists but is not what the platform matches on, so a row written with only `name`
            // registered nothing usable and read back with an empty `event_name` (field-notes §4).
            // `suffix` is everything after the first dot segment, the convention the UI applies — a
            // single-segment name has no suffix, and the empty string is correct rather than a
            // fallback to the whole name.
            const eventName = String(args.name);
            const data = {
                event_name: eventName,
                table: args.table,
                description: args.description || '',
                suffix: eventName.split('.').slice(1).join('.'),
                fired_by: args.fired_by || '',
            };
            const result = await client.createRecord('sysevent_register', data);
            return {
                ...result,
                event_name: eventName,
                summary: `Registered event "${eventName}" for table "${args.table}"`,
            };
        }
        case 'snow_intg_event_fire': {
            requireWrite();
            if (args.record_sys_id)
                onlySysId(args.record_sys_id, 'record_sys_id', 'Nothing was sent.');
            if (!args.event_name || !args.table || !args.record_sys_id) {
                throw new ServiceNowError('event_name, table, and record_sys_id are required', 'INVALID_REQUEST');
            }
            // Fire via sys_event table insert
            const data = {
                name: args.event_name,
                table: args.table,
                instance: args.record_sys_id,
            };
            if (args.parm1)
                data.parm1 = args.parm1;
            if (args.parm2)
                data.parm2 = args.parm2;
            const result = await client.createRecord('sysevent', data);
            return {
                ...result,
                summary: `Fired event "${args.event_name}" on ${args.table}:${args.record_sys_id}`,
            };
        }
        case 'snow_intg_event_log_index': {
            const parts = [];
            if (args.event_name)
                parts.push(`nameCONTAINS${inQuery(args.event_name)}`);
            if (args.state)
                parts.push(`state=${inQuery(args.state)}`);
            return await client.queryRecords({
                table: 'sysevent',
                query: parts.join('^') || undefined,
                limit: args.limit ?? 50,
                orderBy: '-sys_created_on',
                fields: 'sys_id,name,table,instance,state,parm1,parm2,sys_created_on',
            });
        }
        // ── OAuth ────────────────────────────────────────────────────────────────
        case 'snow_intg_oauth_applications_index': {
            const parts = [];
            if (args.query)
                parts.push(`nameCONTAINS${inQuery(args.query)}^ORclient_idCONTAINS${inQuery(args.query)}`);
            return await client.queryRecords({
                table: 'oauth_entity',
                query: parts.join('^') || undefined,
                limit: args.limit ?? 25,
                fields: 'sys_id,name,client_id,type,active,sys_updated_on',
            });
        }
        case 'snow_intg_credential_aliases_index': {
            const parts = [];
            const unsure = [];
            if (args.type) {
                parts.push(await filterByLabel(client, 'sys_alias', 'type', args.type, unsure, 'The kind of sign-in (basic, OAuth 2.0, API key, certificate) stands on the credential record (discovery_credential), not on the alias.'));
            }
            if (args.query)
                parts.push(`nameCONTAINS${inQuery(args.query)}`);
            return await client.queryRecords({
                table: 'sys_alias',
                query: parts.join('^') || undefined,
                unsure,
                limit: args.limit ?? 25,
                fields: 'sys_id,name,type,description,sys_updated_on',
            });
        }
        default:
            return null;
    }
}
