// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * Deployment & Artifact lifecycle tools — artifact validation, push/pull,
 * deployment tracking, rollback, and solution packaging.
 *
 * NOTE: Does NOT duplicate existing devops.ts (pipelines, deployments) or
 * updateset.ts (update set CRUD). These tools add artifact-level management
 * and deployment orchestration.
 *
 * ServiceNow tables: sys_update_xml, sys_remote_update_set, sys_app,
 *   sys_store_app, sn_devops_artifact
 */
import { APPLICATION, inApplication, nameOrNone, onlySysId } from './one-record.js';
import { requireForTable } from '../utils/table-family.js';
import { ServiceNowError } from '../utils/errors.js';
import { requireWrite, requireScripting } from '../utils/permissions.js';
import { listAnswer, pageOf } from '../utils/list-page.js';
import { inQuery } from '../utils/query-value.js';
import { NOTHING_READ } from './states.js';
import { appBatchInstallDefinition, batchInstallArgs, installBatch } from './app-install.js';
import { budgetArg } from './atf-cicd.js';
import { plain } from './atf-author.js';
import { importRows } from './cmdb-import.js';
import { notOverRest, notOverRestText } from './not-over-rest.js';
/** What the instance writes itself, and what speaks of the original: its names, and the package that it came with. */
const NOT_COPIED = new Set(['sys_id', 'sys_created_on', 'sys_updated_on', 'sys_created_by', 'sys_updated_by', 'sys_update_name', 'api_name', 'sys_name', 'sys_package', 'sys_mod_count']);
export function deploymentToolManifest() {
    return [
        {
            name: 'snow_deploy_artifact_query',
            description: 'Search for platform artifacts by name, type, or scope (business rules, scripts, widgets, etc.)',
            inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'Artifact name or pattern' }, type: { type: 'string', description: 'Artifact type: business_rule, script_include, client_script, ui_policy, ui_action, widget, flow, sys_properties' }, scope: { type: 'string', description: 'Scope, name or sys_id of the application' }, limit: { type: 'number' } }, required: ['name'] },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_deploy_artifact_validate',
            description: 'Look through the scripts of one record for four patterns (current.update(), eval, a GlideRecord without a filter, gs.sleep). It says which fields were read; finding nothing is no proof that the script is right',
            inputSchema: { type: 'object', properties: { table: { type: 'string', description: 'Artifact table (e.g. sys_script, sys_script_include)' }, sys_id: { type: 'string', description: 'Artifact sys_id' } }, required: ['table', 'sys_id'] },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_deploy_artifact_clone',
            description: 'Copy one platform artifact under a new name. The copy is inactive unless active is true; related records, such as the roles of an access rule, are not copied. **[Scripting]**',
            inputSchema: { type: 'object', properties: { table: { type: 'string', description: 'Source artifact table' }, sys_id: { type: 'string', description: 'Source artifact sys_id' }, new_name: { type: 'string', description: 'Name for the cloned artifact' }, target_scope: { type: 'string', description: 'Target application (optional): its sys_id, or global' }, active: { type: 'boolean', description: 'Make the copy active at once (default false)' } }, required: ['table', 'sys_id', 'new_name'] },
            gate: 'scripting',
            mutates: true, sourceArgument: 'sys_id',
        },
        {
            name: 'snow_deploy_deployment_validate',
            description: 'Read the state of an update set, or the version of an app, before a deployment. It reads the state only: conflicts and missing dependencies are not checked.',
            inputSchema: { type: 'object', properties: { update_set_sys_id: { type: 'string', description: 'Update set sys_id to validate' }, app_sys_id: { type: 'string', description: 'Scoped app sys_id (alternative to update set)' } }, required: [] },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_deploy_deployment_rollback',
            description: notOverRestText('snow_deploy_deployment_rollback'),
            inputSchema: { type: 'object', properties: { update_set_sys_id: { type: 'string', description: 'Committed update set sys_id to rollback' }, reason: { type: 'string', description: 'Reason for rollback' } }, required: ['update_set_sys_id'] },
            gate: 'write',
            mutates: true,
            unsupported: true,
        },
        {
            name: 'snow_deploy_deployment_history_index',
            description: 'List the update sets that were marked complete in a period, the newest first. Complete is a state of the set on this instance and no proof of a deployment elsewhere; app installs are not included',
            inputSchema: { type: 'object', properties: { days: { type: 'number', description: 'Look-back period (default 30)' }, limit: { type: 'number' } }, required: [] },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_deploy_solution_package_add',
            description: notOverRestText('snow_deploy_solution_package_add'),
            inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'Package name' }, description: { type: 'string' }, update_sets: { type: 'array', items: { type: 'string' }, description: 'Array of update set sys_ids to include' } }, required: ['name', 'update_sets'] },
            gate: 'write',
            mutates: true,
            unsupported: true,
        },
        {
            name: 'snow_deploy_background_script_exec',
            description: '[Unsupported] Execute a server-side script: no working endpoint exists on this instance. Run the script in System Definition > Scripts - Background, or author it as a Fix Script (sys_script_fix) and run it from the UI.',
            inputSchema: { type: 'object', properties: { script: { type: 'string', description: 'JavaScript code to execute' }, scope: { type: 'string', description: 'Application scope (default global)' } }, required: ['script'] },
            gate: 'scripting',
            mutates: true,
            // Registered, and always refuses: no REST endpoint backs it. It stays registered so a
            // caller reaching for a server-side script finds it and is told the route that works.
            unsupported: true,
            runsServerScript: true,
        },
        {
            name: 'snow_deploy_cmdb_data_import',
            description: 'Import rows into the CMDB (requires CMDB_WRITE_ENABLED=true for a table of the CMDB, else WRITE_ENABLED=true and the switch of that table). Rows of a class of configuration items go through identification and '
                + 'reconciliation, all with one request: a row that the instance recognises updates that CI and adds no second one. Rows of another table are created '
                + 'one by one. The answer says of each row what became of it. **[Write]**',
            inputSchema: {
                type: 'object',
                properties: {
                    table: { type: 'string', description: 'Target table, as a rule a class of CIs (e.g. cmdb_ci_server)' },
                    data: { type: 'array', items: { type: 'object' }, description: 'The rows, at most 50, each an object of column names and values' },
                    data_source: { type: 'string', description: 'Required for a class of CIs: the source that the rows come from, a choice of the field discovery_source of cmdb_ci, by its value or its label. The instance weighs the sources of a CI against each other' },
                    dry_run: { type: 'boolean', description: 'Ask the instance what it would do with the rows, and write nothing (default false)' },
                },
                required: ['table', 'data'],
            },
            gate: 'cmdb_write',
            mutates: true,
        },
        {
            name: 'snow_deploy_data_quality_analyze',
            description: 'Count the records of a table that were not updated for days_stale days and, for each field in required_fields, the empty ones. Duplicates are not looked for (for CIs: snow_cmdb_duplicates_query)',
            inputSchema: { type: 'object', properties: { table: { type: 'string', description: 'Table to analyse' }, required_fields: { type: 'string', description: 'Comma-separated fields that should be populated' }, days_stale: { type: 'number', description: 'Consider records stale after N days without update (default 180)' } }, required: ['table'] },
            gate: 'none',
            mutates: false,
        },
        // ARC-09-C312: the one tool that installs an application, through the CI/CD API; its declaration and its logic are in app-install.ts.
        appBatchInstallDefinition(),
    ];
}
export async function dispatchDeploymentAction(client, name, args) {
    switch (name) {
        case 'snow_deploy_artifact_query': {
            if (!args.name)
                throw new ServiceNowError('name is required', 'INVALID_REQUEST');
            const tableMap = { business_rule: 'sys_script', script_include: 'sys_script_include', client_script: 'sys_script_client', ui_policy: 'sys_ui_policy', ui_action: 'sys_ui_action', widget: 'sp_widget', flow: 'sys_hub_flow', sys_properties: 'sys_properties' };
            if (args.type && !(args.type in tableMap)) {
                throw new ServiceNowError(`type is one of ${Object.keys(tableMap).join(', ')}, and not "${args.type}". For another table use snow_core_records_query. ${NOTHING_READ}`, 'INVALID_REQUEST');
            }
            const table = args.type ? tableMap[args.type] : 'sys_metadata';
            // Every artifact extends sys_metadata, which has no column "name".
            const named = !args.type ? 'sys_name' : args.type === 'ui_policy' ? 'short_description' : 'name';
            await client.checkField(table, named, args.type ? undefined : 'Pass a type.');
            let query = `${named}LIKE${inQuery(args.name)}`;
            if (args.scope)
                query += `^${inApplication(args.scope)}`;
            const resp = await client.queryRecords({ table, query, limit: args.limit || 25, fields: `sys_id,${named},sys_class_name,sys_scope,active,sys_updated_on` });
            if (resp.count === 0 && !resp.rows_left_out)
                await client.confirmNothing(table, named);
            await nameOrNone(client, resp, args.scope, APPLICATION);
            return listAnswer(resp, 'artifacts');
        }
        case 'snow_deploy_artifact_validate': {
            if (!args.table || !args.sys_id)
                throw new ServiceNowError('table and sys_id are required', 'INVALID_REQUEST');
            const record = await client.getRecord(args.table, args.sys_id);
            const read = Object.entries(record).map(([field, value]) => [field, plain(value) ?? '']).filter(([field, text]) => /(^|_)script(_|$)|^condition$/.test(field) && text !== '' && !/^(true|false)$/.test(text));
            const issues = read.flatMap(([field, text]) => [
                text.includes('current.update()') && `WARN: current.update() in ${field} can cause infinite loops`,
                text.includes('eval(') && `SECURITY: eval() in ${field}`,
                text.includes('GlideRecord') && !/add(Encoded)?Query|\.get\(/.test(text) && `PERF: a GlideRecord without a filter in ${field} may read the whole table`,
                text.includes('gs.sleep') && `PERF: gs.sleep() in ${field} blocks the thread`,
            ].filter((issue) => issue !== false));
            if (plain(record.active) === 'false')
                issues.push('INFO: the record is inactive');
            return { name: record.name, table: args.table, sys_id: args.sys_id,
                fields_read: read.map(([field, text]) => ({ field, characters: text.length })),
                issues_found: issues.length, issues, status: read.length === 0 ? 'nothing to check' : issues.length === 0 ? 'none of the four patterns' : 'REVIEW',
                summary: read.length === 0 ? 'The record shows no script and no condition: there was nothing to check.'
                    : `Looked for four patterns in ${read.map(([field]) => field).join(', ')}. This is no review of the script.` };
        }
        case 'snow_deploy_artifact_clone': {
            requireScripting();
            requireForTable(args.table);
            if (!args.table || !args.sys_id || !args.new_name)
                throw new ServiceNowError('table, sys_id, and new_name are required', 'INVALID_REQUEST');
            if (args.target_scope && !/^([0-9a-f]{32}|global)$/i.test(args.target_scope)) {
                throw new ServiceNowError('target_scope must be the sys_id of the application, or global: a name would not be a reference. Nothing was sent.', 'INVALID_REQUEST');
            }
            if (args.active !== undefined && typeof args.active !== 'boolean') {
                throw new ServiceNowError('active must be true or false. Nothing was sent.', 'INVALID_REQUEST');
            }
            const source = await client.getRecord(args.table, args.sys_id);
            if (!plain(source.sys_id))
                throw new ServiceNowError(`${args.sys_id} is not a ${args.table} record on this instance`, 'NOT_FOUND');
            // A UI policy has a short description and no name, and an instance ignores a field that it does not know: two records with one title.
            const title = ['name', 'short_description', 'title'].find((field) => field in source);
            if (!title) {
                throw new ServiceNowError(`${args.table} ${args.sys_id} shows no name, no short_description and no title, so nothing could tell the copy from it. Nothing was sent.`, 'INVALID_REQUEST');
            }
            // ARC-09-C334: a reference is read as { link, value } and sent as its value.
            const copy = {};
            for (const [field, value] of Object.entries(source))
                if (!NOT_COPIED.has(field) && plain(value) !== undefined)
                    copy[field] = plain(value);
            copy[title] = args.new_name;
            // The id of a widget or a page is its handle, and the platform's own clone makes a new one (`markdown/platform-user-interface/service-portal/t_CloneAndEditAWidget.md`).
            const handle = plain(copy.id);
            if (handle)
                delete copy.id;
            if ('active' in source)
                copy.active = args.active === true;
            if (args.target_scope)
                copy.sys_scope = args.target_scope;
            const result = await client.createRecord(args.table, copy);
            const state = !('active' in source) ? 'The original shows no `active` field, so the copy is live at once.'
                : plain(result.active) === 'false' ? 'The copy is inactive.' : plain(result.active) === 'true' ? 'The copy is active.'
                    : 'The answer does not show whether the copy is active: read it.';
            const kept = plain(result[title]);
            return { source_sys_id: args.sys_id, ...result, action: 'cloned', new_name: kept,
                summary: `${kept === undefined ? `Copied; the answer does not show the ${title} of the copy.` : `Copied to "${kept}"${title === 'name' ? '' : ` (${title})`}.`} ${state} ${handle ? `The copy has no id: the original's is "${handle}", so give it one of its own. ` : ''}Related records were not copied, such as the roles of an access rule or the actions of a UI policy.` };
        }
        case 'snow_deploy_deployment_validate': {
            if (!args.update_set_sys_id && !args.app_sys_id)
                throw new ServiceNowError('update_set_sys_id or app_sys_id required', 'INVALID_REQUEST');
            if (args.update_set_sys_id) {
                const us = await client.getRecord('sys_update_set', args.update_set_sys_id);
                const changes = await client.queryRecords({ table: 'sys_update_xml', query: `update_set=${onlySysId(args.update_set_sys_id, 'update_set_sys_id')}`, limit: 500, fields: 'sys_id,name,type,action' });
                return { update_set: us.name, state: us.state, total_changes: changes.total ?? null, rows_read: pageOf(changes), changes_summary: changes.records.slice(0, 20),
                    summary: `The state is "${plain(us.state)}". Conflicts and missing dependencies were not checked: retrieve the set on the target instance and select Preview Update Set there.` };
            }
            const app = await client.getRecord('sys_app', args.app_sys_id);
            return { app: app.name, version: app.version, scope: app.scope, summary: 'This is the record of the app. Conflicts and missing dependencies were not checked.' };
        }
        case 'snow_deploy_app_batch_install': {
            requireWrite();
            return await installBatch(client, batchInstallArgs(args), budgetArg(args.budget_seconds));
        }
        case 'snow_deploy_deployment_rollback': {
            requireWrite();
            throw notOverRest('snow_deploy_deployment_rollback');
        }
        case 'snow_deploy_deployment_history_index': {
            const days = args.days || 30;
            const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 19).replace('T', ' ');
            const resp = await client.queryRecords({ table: 'sys_update_set', query: `state=complete^sys_updated_on>=${since}`, orderBy: '-sys_updated_on', limit: args.limit || 50, fields: 'sys_id,name,state,application,sys_created_by,sys_updated_on' });
            return listAnswer(resp, 'deployments', { period_days: days, what: 'update sets marked complete on this instance; app installs are not included' });
        }
        case 'snow_deploy_solution_package_add': {
            requireWrite();
            throw notOverRest('snow_deploy_solution_package_add');
        }
        case 'snow_deploy_background_script_exec': {
            requireScripting();
            // Retired by ARC-04-S08. Every endpoint this tool tried — /api/now/sp/background_script
            // among them — returns 400 or 404 on a PDI; there is no supported REST surface for
            // server-side script execution. It stays REGISTERED because the engine cites it and
            // ARC-05's required-tools.json lists it: a name that vanishes is a worse answer than a
            // name that says why it cannot work. The throw happens BEFORE any HTTP, so a caller
            // never waits on a request that was always going to fail.
            throw new ServiceNowError('Server-side script execution has no supported REST endpoint on this instance. Run the '
                + 'script in System Definition > Scripts - Background, or author it as a Fix Script '
                + '(sys_script_fix) and run it from the UI.', 'UNSUPPORTED_ON_THIS_INSTANCE');
        }
        case 'snow_deploy_cmdb_data_import': {
            // ARC-09-C341: it takes any table, and the table decides. Without one it is a CMDB import.
            requireForTable(args.table ?? 'cmdb_ci');
            if (!args.table || !args.data?.length)
                throw new ServiceNowError('table and data are required', 'INVALID_REQUEST');
            return importRows(client, args);
        }
        case 'snow_deploy_data_quality_analyze': {
            if (!args.table)
                throw new ServiceNowError('table is required', 'INVALID_REQUEST');
            const total = await client.countRecords(args.table);
            const daysStale = args.days_stale || 180;
            const staleSince = new Date(Date.now() - daysStale * 86400000).toISOString().slice(0, 19).replace('T', ' ');
            const stale = await client.countRecords(args.table, `sys_updated_on<${staleSince}`);
            const issues = [];
            if (args.required_fields) {
                for (const field of args.required_fields.split(',').map((f) => f.trim()).filter(Boolean)) {
                    await client.checkField(args.table, field);
                    const empty = await client.countRecords(args.table, `${field}ISEMPTY`);
                    if (empty > 0)
                        issues.push(`${field}: ${empty} empty records`);
                    else if (total > 0)
                        await client.confirmNothing(args.table, field);
                }
            }
            return { table: args.table, total_records: total, stale_records: stale, stale_threshold_days: daysStale, completeness_issues: args.required_fields ? issues : null, quality_score: total > 0 ? `${Math.round(((total - stale) / total) * 100)}%` : 'N/A',
                note: 'quality_score is only the share of records that are not stale. Duplicates were not looked for.' };
        }
        default:
            return null;
    }
}
