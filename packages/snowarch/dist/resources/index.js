// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * MCP Resources — @ mentions that users can reference in conversation.
 *
 * Resources appear as @mention completions in clients that support them
 * (Claude Desktop, Cursor, etc.). Each resource returns live ServiceNow data.
 *
 * Available mentions:
 *   @my-incidents    — active incidents assigned to the account that this server signs in as
 *   @open-changes    — change requests in Assess, Authorize or Scheduled
 *   @sla-breaches    — SLAs that have breached while the work goes on
 *   @instance:info   — current active instance metadata
 *   @ci:<name>       — CMDB CI by name
 *   @kb:<title>      — Knowledge article by title
 */
import { inQuery } from '../utils/query-value.js';
import { RELEASE_PROPERTIES, releaseFrom, releaseWords } from '../servicenow/release.js';
import { STATES } from '../tools/states.js';
/** Static resource list exposed to AI clients. */
export function getResources() {
    return [
        {
            uri: 'servicenow://my-incidents',
            name: 'my-incidents',
            description: 'Active incidents assigned to the account that this server signs in as',
            mimeType: 'application/json',
        },
        {
            uri: 'servicenow://open-changes',
            name: 'open-changes',
            description: 'Change requests in Assess, Authorize or Scheduled',
            mimeType: 'application/json',
        },
        {
            uri: 'servicenow://sla-breaches',
            name: 'sla-breaches',
            description: 'SLAs that have breached while the work goes on',
            mimeType: 'application/json',
        },
        {
            uri: 'servicenow://instance:info',
            name: 'instance:info',
            description: 'Current active ServiceNow instance metadata',
            mimeType: 'application/json',
        },
        {
            uri: 'servicenow://ci:{name}',
            name: 'ci:<name>',
            description: 'CMDB Configuration Item by name (e.g. @ci:web-prod-01)',
            mimeType: 'application/json',
        },
        {
            uri: 'servicenow://kb:{title}',
            name: 'kb:<title>',
            description: 'Knowledge articles with these words in the title or the text, each with its state (e.g. @kb:VPN-setup)',
            mimeType: 'application/json',
        },
        {
            uri: 'servicenow://query-syntax',
            name: 'query-syntax',
            description: 'ServiceNow encoded query syntax reference — operators, patterns, date functions, anti-patterns',
            mimeType: 'text/markdown',
        },
    ];
}
/** Read a resource URI and return live data from ServiceNow. */
export async function readResource(client, uri) {
    if (uri === 'servicenow://my-incidents') {
        // The instance puts in the account that has signed in (markdown/api-reference/rest-apis/c_TableAPI.md, sysparm_query).
        return client.queryRecords({
            table: 'incident',
            query: 'active=true^assigned_to=javascript:gs.getUserID()',
            limit: 20,
            fields: 'number,short_description,priority,state,assigned_to,sys_created_on,sys_updated_on',
        });
    }
    if (uri === 'servicenow://open-changes') {
        const { Assess, Authorize, Scheduled } = STATES.change_request;
        return client.queryRecords({
            table: 'change_request',
            query: `stateIN${Assess},${Authorize},${Scheduled}`,
            limit: 20,
            fields: 'number,short_description,state,start_date,end_date,assigned_to,approval',
        });
    }
    if (uri === 'servicenow://sla-breaches') {
        return client.queryRecords({
            table: 'task_sla',
            query: 'has_breached=true^stage=in_progress',
            limit: 20,
            fields: 'task,sla,has_breached,breach_time,stage',
        });
    }
    if (uri === 'servicenow://instance:info') {
        const props = await client.queryRecords({
            table: 'sys_properties',
            query: `nameIN${[...RELEASE_PROPERTIES, 'instance.name'].join(',')}`,
            limit: RELEASE_PROPERTIES.length + 1,
            fields: 'name,value',
        });
        return { release: releaseWords(releaseFrom(props.records)), instance_properties: props };
    }
    const ciMatch = uri.match(/^servicenow:\/\/ci:(.+)$/);
    if (ciMatch) {
        const ciName = decodeURIComponent(ciMatch[1]);
        return client.queryRecords({
            table: 'cmdb_ci',
            query: `nameLIKE${inQuery(ciName)}`,
            limit: 5,
            fields: 'name,sys_class_name,operational_status,install_status,ip_address,sys_id',
        });
    }
    const kbMatch = uri.match(/^servicenow:\/\/kb:(.+)$/);
    if (kbMatch) {
        const kbTitle = decodeURIComponent(kbMatch[1]);
        return client.queryRecords({
            table: 'kb_knowledge',
            query: `short_descriptionLIKE${inQuery(kbTitle)}^ORtextLIKE${inQuery(kbTitle)}`,
            limit: 5,
            fields: 'number,short_description,workflow_state,text,category,sys_id',
        });
    }
    if (uri === 'servicenow://query-syntax') {
        const { QUERY_SYNTAX_REFERENCE } = await import('./query-syntax.js');
        return QUERY_SYNTAX_REFERENCE;
    }
    return { error: `Unknown resource URI: ${uri}` };
}
