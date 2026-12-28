// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * DevOps integration tools — CI/CD pipelines, deployment tracking, and velocity metrics.
 *
 * Tier 0 (Read):  list_devops_pipelines, get_devops_pipeline, list_deployments,
 *                  get_deployment, get_devops_insights
 * Tier 1 (Write): create_devops_change, track_deployment
 *
 * ServiceNow tables: sn_devops_pipeline, sn_devops_artifact, sn_devops_deploy_task,
 *                    sn_devops_change_request
 */
import { onlySysId } from './one-record.js';
import { refuseStandard } from './change.js';
import { activeUnasked } from '../servicenow/own-columns.js';
import { ServiceNowError } from '../utils/errors.js';
import { requireWrite } from '../utils/permissions.js';
import { listAnswer } from '../utils/list-page.js';
import { GROUP, USER, withSysIds } from './references.js';
import { inQuery } from '../utils/query-value.js';
const CHANGE_REFERENCES = { assigned_to: USER, assignment_group: GROUP };
const DEPLOYMENT_REFERENCES = { pipeline: { table: 'sn_devops_pipeline', what: 'pipeline', by: ['name'], apart: ['active'] } };
export function devopsToolManifest() {
    return [
        {
            name: 'snow_devops_devops_pipelines_index',
            description: 'List DevOps pipeline configurations registered in ServiceNow',
            inputSchema: {
                type: 'object',
                properties: {
                    active: { type: 'boolean', description: 'Filter to active pipelines (default true)' },
                    limit: { type: 'number', description: 'Max records (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_devops_devops_pipeline_read',
            description: 'Get details of a specific DevOps pipeline',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'Pipeline sys_id' },
                },
                required: ['sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_devops_deployments_index',
            description: 'List recent application deployments tracked in ServiceNow, the newest first',
            inputSchema: {
                type: 'object',
                properties: {
                    pipeline_sys_id: { type: 'string', description: 'Filter by pipeline' },
                    environment: { type: 'string', description: 'Filter by environment (e.g. "prod", "staging")' },
                    state: { type: 'string', description: 'Filter by state: "success", "failed", "in_progress"' },
                    limit: { type: 'number', description: 'Max records (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_devops_deployment_read',
            description: 'Get details and status of a specific deployment',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'Deployment sys_id' },
                },
                required: ['sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_devops_devops_change_add',
            description: 'Create a change request for a DevOps deployment, type normal unless type says emergency. Environment, artifact and pipeline stand in its description; the record is not linked to the pipeline. **[Write]**',
            inputSchema: {
                type: 'object',
                properties: {
                    short_description: { type: 'string', description: 'Change short description' },
                    pipeline: { type: 'string', description: 'Pipeline name or sys_id' },
                    environment: { type: 'string', description: 'Target environment (prod, staging, dev)' },
                    artifact: { type: 'string', description: 'Artifact name or version being deployed' },
                    type: { type: 'string', description: 'Change type: normal (default) or emergency. A standard change comes from its template and is refused' },
                    assigned_to: { type: 'string', description: 'User name, e-mail address or sys_id' },
                    assignment_group: { type: 'string', description: 'Group name or sys_id' },
                },
                required: ['short_description', 'environment'],
            },
            gate: 'write',
            mutates: true,
            table: 'change_request',
        },
        {
            name: 'snow_devops_deployment_track',
            description: 'Record a deployment event in ServiceNow for audit and velocity tracking. **[Write]**',
            inputSchema: {
                type: 'object',
                properties: {
                    pipeline: { type: 'string', description: 'Pipeline sys_id or name' },
                    environment: { type: 'string', description: 'Target environment' },
                    artifact_name: { type: 'string', description: 'Artifact or application name' },
                    artifact_version: { type: 'string', description: 'Version or build number' },
                    status: { type: 'string', description: 'Deployment status: success, failed, rolled_back' },
                    notes: { type: 'string', description: 'Deployment notes' },
                },
                required: ['environment', 'artifact_name', 'status'],
            },
            gate: 'write',
            mutates: true,
            table: 'sn_devops_deploy_task',
        },
        {
            name: 'snow_devops_devops_insights_read',
            description: 'Get deployment frequency, failure rate, and lead time metrics for a pipeline',
            inputSchema: {
                type: 'object',
                properties: {
                    pipeline_sys_id: { type: 'string', description: 'Pipeline sys_id (optional — all pipelines if omitted)' },
                    days: { type: 'number', description: 'Number of days to analyse (default 30)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
    ];
}
export async function dispatchDevopsAction(client, name, args) {
    switch (name) {
        case 'snow_devops_devops_pipelines_index': {
            const query = args.active !== false ? 'active=true' : '';
            const resp = await client.queryRecords({
                table: 'sn_devops_pipeline',
                query: query || undefined,
                unasked: activeUnasked(args),
                limit: args.limit || 25,
                fields: 'sys_id,name,active,type,description,sys_updated_on',
            });
            return listAnswer(resp, 'pipelines');
        }
        case 'snow_devops_devops_pipeline_read': {
            if (!args.sys_id)
                throw new ServiceNowError('sys_id is required', 'INVALID_REQUEST');
            const result = await client.getRecord('sn_devops_pipeline', args.sys_id);
            return result;
        }
        case 'snow_devops_deployments_index': {
            let query = '';
            if (args.pipeline_sys_id)
                query = `pipeline=${onlySysId(args.pipeline_sys_id, 'pipeline_sys_id')}`;
            if (args.environment)
                query = query ? `${query}^stage=${inQuery(args.environment)}` : `stage=${inQuery(args.environment)}`;
            if (args.state)
                query = query ? `${query}^status=${inQuery(args.state)}` : `status=${inQuery(args.state)}`;
            const resp = await client.queryRecords({
                table: 'sn_devops_deploy_task',
                query: query || undefined,
                orderBy: '-sys_created_on',
                limit: args.limit || 25,
                fields: 'sys_id,name,pipeline,stage,status,artifact_name,artifact_version,sys_created_on,sys_updated_on',
            });
            return listAnswer(resp, 'deployments');
        }
        case 'snow_devops_deployment_read': {
            if (!args.sys_id)
                throw new ServiceNowError('sys_id is required', 'INVALID_REQUEST');
            const result = await client.getRecord('sn_devops_deploy_task', args.sys_id);
            return result;
        }
        case 'snow_devops_devops_change_add': {
            requireWrite();
            if (!args.short_description || !args.environment) {
                throw new ServiceNowError('short_description and environment are required', 'INVALID_REQUEST');
            }
            refuseStandard(args.type);
            const payload = {
                short_description: args.short_description,
                type: args.type || 'normal',
                description: `DevOps deployment to ${args.environment}${args.artifact ? ` — ${args.artifact}` : ''}${args.pipeline ? ` (pipeline ${args.pipeline})` : ''}`,
            };
            if (args.assigned_to)
                payload.assigned_to = args.assigned_to;
            if (args.assignment_group)
                payload.assignment_group = args.assignment_group;
            const { data, said } = await withSysIds(client, payload, CHANGE_REFERENCES);
            const result = await client.createRecord('change_request', data);
            return { action: 'created', environment: args.environment, ...result, ...said };
        }
        case 'snow_devops_deployment_track': {
            requireWrite();
            if (!args.environment || !args.artifact_name || !args.status) {
                throw new ServiceNowError('environment, artifact_name, and status are required', 'INVALID_REQUEST');
            }
            const payload = {
                stage: args.environment,
                artifact_name: args.artifact_name,
                status: args.status,
            };
            if (args.pipeline)
                payload.pipeline = args.pipeline;
            if (args.artifact_version)
                payload.artifact_version = args.artifact_version;
            if (args.notes)
                payload.description = args.notes;
            const { data, said } = await withSysIds(client, payload, DEPLOYMENT_REFERENCES);
            const result = await client.createRecord('sn_devops_deploy_task', data);
            return { action: 'tracked', artifact: args.artifact_name, environment: args.environment, status: args.status, ...result, ...said };
        }
        case 'snow_devops_devops_insights_read': {
            const days = args.days || 30;
            const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 19).replace('T', ' ');
            let query = `sys_created_on>=${since}`;
            if (args.pipeline_sys_id)
                query += `^pipeline=${onlySysId(args.pipeline_sys_id, 'pipeline_sys_id')}`;
            const table = 'sn_devops_deploy_task';
            await client.checkField(table, 'status', 'So there is no share of successful deployments to tell.');
            if (args.pipeline_sys_id)
                await client.checkField(table, 'pipeline', 'So the figures of one pipeline cannot be told from those of all.');
            const total = await client.countRecords(table, query);
            // On an instance that answers what it cannot read with no rows, a missing column gives 0 and passes the check above.
            if (total === 0 && args.pipeline_sys_id)
                await client.confirmNothing(table, 'pipeline', 'So the figures of one pipeline cannot be told from those of all.');
            const success = await client.countRecords(table, `${query}^status=success`);
            const failed = await client.countRecords(table, `${query}^status=failed`);
            if (total > 0 && success === 0 && failed === 0)
                await client.confirmNothing(table, 'status', 'So there is no share of successful deployments to tell.');
            return {
                period_days: days,
                total_deployments: total,
                successful: success,
                failed,
                success_rate: total > 0 ? `${Math.round((success / total) * 100)}%` : 'N/A',
                failure_rate: total > 0 ? `${Math.round((failed / total) * 100)}%` : 'N/A',
                deployment_frequency: total > 0 ? `${(total / days).toFixed(1)} per day` : 'N/A',
                note: 'Lead time requires change_request linkage; enable DevOps plugin for full DORA metrics',
            };
        }
        default:
            return null;
    }
}
