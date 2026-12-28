// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * Security Operations (SecOps) tools — security incidents, vulnerabilities, and GRC.
 * Read tools: Tier 0. Write tools: Tier 1 (WRITE_ENABLED=true).
 */
import { inEveryPart } from '../servicenow/client.js';
import { activeUnasked } from '../servicenow/own-columns.js';
import { ServiceNowError } from '../utils/errors.js';
import { SYS_ID, oneByName, oneByNumber, onlySysId, idByName, idByNumber } from './one-record.js';
import { requireWrite } from '../utils/permissions.js';
import { shownOf, textOf } from '../utils/record-values.js';
import { NOTHING_READ, OPEN_OR_CLOSED, choiceFilter, filterByLabel, word } from './states.js';
import { GROUP, SYS_ID_ONLY, USER, withSysIds, CI } from './references.js';
import { inQuery } from '../utils/query-value.js';
import { linkedTo, pointsTo } from './other-tables.js';
import { nothingSent } from './recipients.js';
/** For a vulnerability list whose filter the instance cannot use: the two fields that the documentation names on this table. */
/** ARC-09-C338: these stand for records, in the arguments of the add tool and in the fields of the modify tool. */
const REFERENCES = { assignment_group: GROUP, assigned_to: USER };
/** What a run of a playbook points to. No page names the table of the playbooks. */
const RUN_REFERENCES = { playbook: SYS_ID_ONLY, incident: { table: 'sn_si_incident', what: 'security incident', by: ['number'], apart: ['short_description', 'state'] } };
const OWN_FILTER = 'Put a filter of your own in query: for the severity the documentation names the fields normalized_severity and source_severity.';
/**
 * The types of observables that have the word in their name. A type is a record of its own (`markdown/security-management/c_GetStartedWithThreatIntel.md:341`),
 * so a word in the field finds nothing, which reads like "this address is not known" (ARC-09-C346).
 */
async function observableTypes(client, asked) {
    const { records } = await client.queryRecords({ table: 'sn_ti_observable_type', fields: 'sys_id,name', orderBy: 'name', asked: 'ORDERBYname', limit: 500 });
    const hits = records.filter((type) => word(textOf(type.name)).includes(word(asked)));
    if (hits.length === 0) {
        throw new ServiceNowError(`No type of observable has "${asked}" in its name. ${records.length === 0 ? 'This account sees no types.'
            : `This instance has ${records.map((type) => textOf(type.name)).join(', ')}.`} ${NOTHING_READ}`, 'INVALID_REQUEST');
    }
    return `typeIN${hits.map((type) => textOf(type.sys_id)).join(',')}`;
}
export function securityToolManifest() {
    return [
        {
            name: 'snow_sec_security_incident_add',
            description: 'Create a Security Operations incident (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    short_description: { type: 'string', description: 'Brief description of the security event' },
                    category: { type: 'string', description: 'Incident category (e.g., "Malware", "Phishing", "Data Breach", "Unauthorized Access")' },
                    subcategory: { type: 'string', description: 'Incident subcategory' },
                    severity: { type: 'number', description: '1=High, 2=Medium, 3=Low' },
                    description: { type: 'string', description: 'Detailed description of the security incident' },
                    affected_cis: { type: 'array', items: { type: 'string' }, description: 'The affected CIs: sys_ids or exact names' },
                    assignment_group: { type: 'string', description: 'Assignment group (SOC team): name or sys_id' },
                },
                required: ['short_description', 'category'],
            },
            gate: 'write',
            mutates: true,
            table: 'sn_si_incident',
        },
        {
            name: 'snow_sec_security_incident_read',
            description: 'Get full details of a security incident by number or sys_id',
            inputSchema: {
                type: 'object',
                properties: {
                    number_or_sysid: { type: 'string', description: 'Security incident number (SIR...) or sys_id' },
                },
                required: ['number_or_sysid'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_sec_security_incident_modify',
            description: 'Update a security incident record (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'System ID of the security incident' },
                    fields: { type: 'object', description: 'Fields to update (state, severity, containment_status, etc.)' },
                },
                required: ['sys_id', 'fields'],
            },
            gate: 'write',
            mutates: true,
            table: 'sn_si_incident',
        },
        {
            name: 'snow_sec_security_incidents_index',
            description: 'List security incidents with filters (severity, state, category)',
            inputSchema: {
                type: 'object',
                properties: {
                    state: { type: 'string', description: 'Filter by state: open (every active record), closed (every other), or the number that the instance stores for a state' },
                    severity: { type: 'number', description: 'Filter by severity (1=High, 2=Medium, 3=Low)' },
                    category: { type: 'string', description: 'Filter by category: its label on this instance (for example Phishing), or the value that is stored' },
                    limit: { type: 'number', description: 'Max records to return (default 25)' },
                    query: { type: 'string', description: 'Additional encoded query string' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_sec_vulnerabilities_index',
            description: 'With ci_sysid: the active vulnerable items of that CI (sn_vul_vulnerable_item). Without it: the library of known vulnerabilities (sn_vul_entry), which says nothing about your CIs. `what` in the answer says which of the two it is',
            inputSchema: {
                type: 'object',
                properties: {
                    state: { type: 'string', description: 'Filter by state: the number that the instance stores for it' },
                    severity: { type: 'string', description: 'Filter by severity: the number that the instance stores for it' },
                    ci_sysid: { type: 'string', description: 'The affected CI: sys_id or exact name' },
                    limit: { type: 'number', description: 'Max records to return (default 25)' },
                    query: { type: 'string', description: 'Additional encoded query string' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_sec_vulnerability_read',
            description: 'Get a vulnerable item (one vulnerability on one CI, VIT number) or an entry of the vulnerability library. `table` says which of the two it is',
            inputSchema: {
                type: 'object',
                properties: {
                    number_or_sysid: { type: 'string', description: 'Number of the vulnerable item (VIT...), the CVE of a library entry, or the sys_id of either' },
                },
                required: ['number_or_sysid'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_sec_vulnerability_modify',
            description: 'Update a vulnerable item (sn_vul_vulnerable_item), or an entry of the library (sn_vul_entry), which all items of that vulnerability refer to: the answer says which (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'System ID of the vulnerable item, or of the library entry' },
                    fields: { type: 'object', description: 'Fields to update (state, risk_acceptance_notes, remediation_date, etc.)' },
                },
                required: ['sys_id', 'fields'],
            },
            gate: 'write',
            mutates: true,
        },
        {
            name: 'snow_sec_grc_risks_index',
            description: 'List GRC (Governance, Risk, Compliance) risk entries',
            inputSchema: {
                type: 'object',
                properties: {
                    state: { type: 'string', description: 'Filter by state: its label on this instance, or the number that is stored' },
                    category: { type: 'string', description: 'Filter by category: its label on this instance, or the value that is stored' },
                    limit: { type: 'number', description: 'Max records to return (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_sec_grc_risk_read',
            description: 'Get the record of a GRC risk by its number or its sys_id. Its controls: snow_sec_grc_controls_index with risk_sysid',
            inputSchema: {
                type: 'object',
                properties: {
                    number_or_sysid: { type: 'string', description: 'Risk number or sys_id' },
                },
                required: ['number_or_sysid'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_sec_grc_controls_index',
            description: 'List GRC controls with optional filter by risk, state or status',
            inputSchema: {
                type: 'object',
                properties: {
                    risk_sysid: { type: 'string', description: 'Only the controls of one risk: its sys_id or number' },
                    state: { type: 'string', description: 'Where the control stands: Draft, Attest, Review, Monitor, Retired, or the number that is stored' },
                    status: { type: 'string', description: 'What the control was found to be: Compliant, Non-compliant, Not applicable, or the value that is stored' },
                    limit: { type: 'number', description: 'Max records to return (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_sec_threat_intelligence_read',
            description: 'Search the observables of Threat Intelligence (addresses, domains, hashes, URLs) by their value. Observables only: threat actors and campaigns are not read',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'The value or a part of it (IP address, domain, hash, URL)' },
                    type: { type: 'string', description: 'Only the types with this word in their name on this instance (for example URL)' },
                    limit: { type: 'number', description: 'Max records to return (default 25)' },
                },
                required: ['query'],
            },
            gate: 'none',
            mutates: false,
        },
        // ─── Security Playbooks ───────────────────────────────────────────
        {
            name: 'snow_sec_security_playbooks_index',
            description: 'List available security response playbooks',
            inputSchema: {
                type: 'object',
                properties: {
                    active: { type: 'boolean', description: 'Filter active only (default true)' },
                    category: { type: 'string', description: 'Filter by category (incident_response, threat_hunting, compliance)' },
                    limit: { type: 'number', description: 'Max records (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_sec_security_playbook_exec',
            description: 'Record the execution of a security response playbook for an incident. Whether the playbook runs is not checked. **[Write]**',
            inputSchema: {
                type: 'object',
                properties: {
                    playbook_sys_id: { type: 'string', description: 'Playbook sys_id to execute' },
                    incident_sys_id: { type: 'string', description: 'Security incident to run against: sys_id or number' },
                    parameters: { type: 'object', description: 'Optional playbook input parameters; none may be named incident or playbook' },
                },
                required: ['playbook_sys_id', 'incident_sys_id'],
            },
            gate: 'write',
            mutates: true,
            table: 'sn_si_playbook_execution',
        },
        // ─── Security Dashboard & Posture ─────────────────────────────────
        {
            name: 'snow_sec_security_dashboard_read',
            description: 'Get security posture dashboard — open incidents by severity, active vulnerable items (deferred ones too), and the incidents closed or cancelled in the period',
            inputSchema: {
                type: 'object',
                properties: {
                    days: { type: 'number', description: 'Look-back period in days (default 30)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_sec_vulnerabilities_scan',
            description: 'Trigger a vulnerability scan for specified CIs or groups. **[Write]**',
            inputSchema: {
                type: 'object',
                properties: {
                    ci_sys_ids: { type: 'array', items: { type: 'string' }, description: 'CI sys_ids to scan' },
                    group: { type: 'string', description: 'CI group to scan (alternative to ci_sys_ids)' },
                    scan_type: { type: 'string', description: 'Scan type: full, quick, compliance (default full)' },
                },
                required: [],
            },
            gate: 'write',
            // It calls createRecord on sn_vul_scan_request. Declared `false` until ARC-04-S09, which kept it out of the
            // generated §2.1 ask-list — a write that never prompted.
            mutates: true,
            table: 'sn_vul_scan_request',
        },
        // ─── GRC Compliance ───────────────────────────────────────────────
        {
            name: 'snow_sec_grc_risk_add',
            description: 'Create a new GRC risk entry. **[Write]**',
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'Risk name' },
                    category: { type: 'string', description: 'Risk category' },
                    description: { type: 'string', description: 'Risk description' },
                    impact: { type: 'number', description: 'Impact score (1-5)' },
                    likelihood: { type: 'number', description: 'Likelihood score (1-5)' },
                    owner: { type: 'string', description: 'Risk owner: user name, e-mail address or sys_id' },
                },
                required: ['name', 'category'],
            },
            gate: 'write',
            mutates: true,
            table: 'sn_risk_risk',
        },
        {
            name: 'snow_sec_compliance_policies_index',
            description: 'List GRC compliance policies and their current status',
            inputSchema: {
                type: 'object',
                properties: {
                    state: { type: 'string', description: 'Filter by state: its label on this instance (for example Draft, Published, Retired), or the value that is stored' },
                    limit: { type: 'number', description: 'Max records (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_sec_compliance_assessment_read',
            description: 'Get compliance assessment results for a policy or control',
            inputSchema: {
                type: 'object',
                properties: {
                    policy_sys_id: { type: 'string', description: 'Policy sys_id' },
                    control_sys_id: { type: 'string', description: 'Control sys_id (alternative to policy)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_sec_audit_results_index',
            description: 'List audit results and findings',
            inputSchema: {
                type: 'object',
                properties: {
                    state: { type: 'string', description: 'Filter by state: its label on this instance, or the value that is stored' },
                    severity: { type: 'string', description: 'Filter by severity: its label on this instance, or the value that is stored' },
                    limit: { type: 'number', description: 'Max records (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
    ];
}
/** The field `affected_cis` as it is stored, sys_ids with commas between them, from the sys_ids or the names of the caller. A text with commas is a list of sys_ids already. */
async function cisByName(client, given) {
    const asked = Array.isArray(given) ? given : String(given).split(',').every((one) => SYS_ID.test(one.trim())) ? String(given).split(',') : [given];
    const cis = [];
    for (const ci of asked)
        cis.push(await idByName(client, ci, CI, 'Nothing was written.'));
    return cis.join(',');
}
/** One vulnerability on one CI, and the entry of the library that the items refer to (`markdown/security-management/vulnerability-response/installed-with-vr.md:1960, 1644`). */
const [ITEMS, LIBRARY] = ['sn_vul_vulnerable_item', 'sn_vul_entry'];
/** The item or the library entry with this sys_id (ARC-09-C339): a change meant for one finding went to the entry that all of them share. */
async function vulnerability(client, sysId) {
    try {
        return { table: ITEMS, ...await client.getRecord(ITEMS, sysId) };
    }
    catch (e) {
        if (!(e instanceof ServiceNowError) || e.code !== 'NOT_FOUND')
            throw e;
        return { table: LIBRARY, ...await client.getRecord(LIBRARY, sysId) };
    }
}
export async function dispatchSecurityAction(client, name, args) {
    switch (name) {
        case 'snow_sec_security_incident_add': {
            requireWrite();
            if (!args.short_description || !args.category)
                throw new ServiceNowError('short_description and category are required', 'INVALID_REQUEST');
            const { data, said } = await withSysIds(client, args, REFERENCES);
            if (Array.isArray(args.affected_cis))
                data.affected_cis = await cisByName(client, args.affected_cis);
            const result = await client.createRecord('sn_si_incident', data);
            return { ...result, ...said, summary: `Created security incident ${result.number || result.sys_id}` };
        }
        case 'snow_sec_security_incident_read': {
            if (!args.number_or_sysid)
                throw new ServiceNowError('number_or_sysid is required', 'INVALID_REQUEST');
            return await oneByNumber(client, 'sn_si_incident', 'security incident', args.number_or_sysid);
        }
        case 'snow_sec_security_incident_modify': {
            requireWrite();
            if (!args.sys_id || !args.fields)
                throw new ServiceNowError('sys_id and fields are required', 'INVALID_REQUEST');
            const { data, said } = await withSysIds(client, args.fields, REFERENCES);
            if (data.affected_cis)
                data.affected_cis = await cisByName(client, data.affected_cis);
            const result = await client.updateRecord('sn_si_incident', args.sys_id, data);
            return { ...result, ...said, summary: `Updated security incident ${args.sys_id}` };
        }
        case 'snow_sec_security_incidents_index': {
            const parts = [];
            if (args.state)
                parts.push(choiceFilter('state', args.state, OPEN_OR_CLOSED));
            if (args.severity)
                parts.push(`severity=${inQuery(args.severity)}`);
            const unsure = [];
            if (args.category)
                parts.push(await filterByLabel(client, 'sn_si_incident', 'category', args.category, unsure));
            return await client.queryRecords({ table: 'sn_si_incident', query: inEveryPart(args.query, parts), asked: args.query, unsure, limit: args.limit ?? 25 });
        }
        case 'snow_sec_vulnerabilities_index': {
            // No page names either field on this table, so the instance is asked before the list is filtered by one (ARC-09-C186).
            const fields = ['state', 'severity'].filter((field) => args[field]);
            const parts = fields.map((field) => choiceFilter(field, args[field]));
            const table = args.ci_sysid ? ITEMS : LIBRARY;
            const ci = args.ci_sysid ? await idByName(client, args.ci_sysid, CI, NOTHING_READ) : undefined;
            if (ci)
                parts.push(`cmdb_ci=${ci}`, 'active=true');
            const query = inEveryPart(args.query, parts);
            for (const field of args.ci_sysid ? ['cmdb_ci', ...fields] : fields)
                await client.checkField(table, field, OWN_FILTER);
            const resp = await client.queryRecords({ table, query, asked: args.query, unasked: activeUnasked(), limit: args.limit ?? 25 });
            if (resp.count === 0)
                for (const field of fields)
                    await client.confirmNothing(table, field, OWN_FILTER);
            return { what: args.ci_sysid ? `${resp.condition_left_out ? '' : 'active '}vulnerable items of the CI ${args.ci_sysid}` : 'the library of known vulnerabilities, not findings on CIs', ...resp };
        }
        case 'snow_sec_vulnerability_read': {
            if (!args.number_or_sysid)
                throw new ServiceNowError('number_or_sysid is required', 'INVALID_REQUEST');
            if (SYS_ID.test(String(args.number_or_sysid).trim()))
                return await vulnerability(client, args.number_or_sysid);
            if (/^VIT/i.test(String(args.number_or_sysid).trim()))
                return { table: ITEMS, ...await oneByNumber(client, ITEMS, 'vulnerable item', args.number_or_sysid) };
            // The library keeps the CVE in `id` (`markdown/security-management/vulnerability-response/aws-security-hub-mapping.md:73`).
            return { table: LIBRARY, ...await oneByName(client, args.number_or_sysid, { table: LIBRARY, what: 'library entry', by: ['id'], apart: [] }) };
        }
        case 'snow_sec_vulnerability_modify': {
            requireWrite();
            if (!args.sys_id || !args.fields)
                throw new ServiceNowError('sys_id and fields are required', 'INVALID_REQUEST');
            const { table } = await vulnerability(client, args.sys_id);
            const { data, said } = table === ITEMS ? await withSysIds(client, args.fields, REFERENCES) : { data: args.fields, said: {} };
            const result = await client.updateRecord(table, args.sys_id, data);
            return { ...result, ...said, summary: table === ITEMS ? `Updated the vulnerable item ${textOf(result.number) || args.sys_id}`
                    : `Updated ${args.sys_id} in the library of vulnerabilities: every vulnerable item that refers to it is affected, and none of them was changed itself` };
        }
        case 'snow_sec_grc_risks_index': {
            const parts = [];
            const unsure = [];
            if (args.state)
                parts.push(await filterByLabel(client, 'sn_risk_risk', 'state', args.state, unsure));
            if (args.category)
                parts.push(await filterByLabel(client, 'sn_risk_risk', 'category', args.category, unsure));
            return await client.queryRecords({ table: 'sn_risk_risk', query: parts.join('^'), asked: parts.join('^'), unsure, limit: args.limit ?? 25 });
        }
        case 'snow_sec_grc_risk_read': {
            if (!args.number_or_sysid)
                throw new ServiceNowError('number_or_sysid is required', 'INVALID_REQUEST');
            return await oneByNumber(client, 'sn_risk_risk', 'risk', args.number_or_sysid);
        }
        case 'snow_sec_grc_controls_index': {
            const parts = [];
            if (args.risk_sysid) {
                // `markdown/governance-risk-compliance/grc-risk-management-workspace/r_TableInsWRisk.md:117-121`
                const way = `Leave risk_sysid out for all controls. ${NOTHING_READ}`;
                const [risk, control] = await pointsTo(client, 'sn_risk_m2m_risk_control', ['sn_risk_risk', 'sn_compliance_control'], way);
                const ids = await linkedTo(client, 'sn_risk_m2m_risk_control', [risk, control], await idByNumber(client, 'sn_risk_risk', 'risk', args.risk_sysid, NOTHING_READ), `the risk ${args.risk_sysid}`, way);
                if (ids.length === 0)
                    return { records: [], count: 0, total: 0, summary: `No control is linked to the risk ${args.risk_sysid}: sn_risk_m2m_risk_control has no row for it.` };
                parts.push(`sys_idIN${ids.join(',')}`);
            }
            // Two fields (markdown/governance-risk-compliance/policy-and-compliance-management/t_CreateAControl.md:109-140): a control in Monitor can be non-compliant.
            const unsure = [];
            if (args.state)
                parts.push(await filterByLabel(client, 'sn_compliance_control', 'state', args.state, unsure, 'Compliant and Non-compliant are values of status.'));
            if (args.status)
                parts.push(await filterByLabel(client, 'sn_compliance_control', 'status', args.status, unsure));
            return await client.queryRecords({ table: 'sn_compliance_control', query: parts.join('^'), asked: parts.join('^'), unsure, limit: args.limit ?? 25 });
        }
        case 'snow_sec_threat_intelligence_read': {
            if (!args.query)
                throw new ServiceNowError('query is required', 'INVALID_REQUEST');
            const type = args.type ? `${await observableTypes(client, args.type)}^` : '';
            const resp = await client.queryRecords({ table: 'sn_ti_observable', query: `${type}valueCONTAINS${inQuery(args.query)}`, displayValue: 'all', limit: args.limit ?? 25 });
            // Every field as it is stored, and the name of the type beside its sys_id.
            const stored = (field) => {
                const link = field?.link;
                return link ? { link, value: textOf(field) } : textOf(field);
            };
            return { ...resp, records: resp.records.map((record) => ({
                    ...Object.fromEntries(Object.entries(record).map(([name, field]) => [name, stored(field)])), type_name: shownOf(record.type)
                })) };
        }
        case 'snow_sec_security_playbooks_index': {
            const parts = [];
            if (args.active !== false)
                parts.push('active=true');
            if (args.category)
                parts.push(`category=${inQuery(args.category)}`);
            return await client.queryRecords({ table: 'sn_si_playbook', query: parts.join('^') || '', unasked: activeUnasked(args), limit: args.limit ?? 25 });
        }
        case 'snow_sec_security_playbook_exec': {
            requireWrite();
            if (!args.playbook_sys_id || !args.incident_sys_id)
                throw new ServiceNowError('playbook_sys_id and incident_sys_id are required', 'INVALID_REQUEST');
            const taken = ['playbook', 'incident'].find((name) => Object.hasOwn(args.parameters ?? {}, name));
            if (taken)
                throw nothingSent(`parameters must not name ${taken}: the two records come from playbook_sys_id and incident_sys_id.`);
            const { data, said } = await withSysIds(client, { playbook: args.playbook_sys_id, incident: args.incident_sys_id }, RUN_REFERENCES);
            const result = await client.createRecord('sn_si_playbook_execution', { ...data, ...(args.parameters || {}) });
            return { ...result, ...said, action: 'recorded', summary: 'Recorded the playbook for the incident. It was not checked whether the playbook runs.' };
        }
        case 'snow_sec_security_dashboard_read': {
            const days = args.days || 30;
            const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 19).replace('T', ' ');
            // `active`, and no state: a stored state is a number of the instance's own process (`security-incident-response/setup-assistant-reference.md`), so the
            // word "closed" matched none. A vulnerability the user has is a vulnerable item, active until it is closed
            // (`application-vulnerability-response/avm-vulnerability-fields.md`, "Active VIs"); `sn_vul_entry` lists the ones that are known.
            // One after the other: five at once are five failed sign-ins when the credentials are wrong.
            const open = (severity) => client.countRecords('sn_si_incident', `active=true^severity=${severity}`);
            return {
                period_days: days,
                open_incidents: { high: await open(1), medium: await open(2), low: await open(3) },
                open_vulnerabilities: await client.countRecords('sn_vul_vulnerable_item', 'active=true'),
                resolved_incidents_period: await client.countRecords('sn_si_incident', `active=false^closed_at>=${since}`),
            };
        }
        case 'snow_sec_vulnerabilities_scan': {
            requireWrite();
            if (!args.ci_sys_ids?.length && !args.group)
                throw new ServiceNowError('ci_sys_ids or group is required', 'INVALID_REQUEST');
            const cis = [];
            for (const ci of args.ci_sys_ids ?? [])
                cis.push(await idByName(client, ci, CI, 'Nothing was written.'));
            const result = await client.createRecord('sn_vul_scan_request', { ci_list: cis.join(','), group: args.group || '', scan_type: args.scan_type || 'full' });
            return { action: 'scan_requested', ...result };
        }
        case 'snow_sec_grc_risk_add': {
            requireWrite();
            if (!args.name || !args.category)
                throw new ServiceNowError('name and category are required', 'INVALID_REQUEST');
            const { data, said } = await withSysIds(client, { name: args.name, category: args.category, ...(args.description ? { description: args.description } : {}), ...(args.impact ? { impact: String(args.impact) } : {}), ...(args.likelihood ? { likelihood: String(args.likelihood) } : {}), ...(args.owner ? { owner: args.owner } : {}) }, { owner: USER });
            const result = await client.createRecord('sn_risk_risk', data);
            return { action: 'created', ...result, ...said };
        }
        case 'snow_sec_compliance_policies_index': {
            const parts = [];
            const unsure = [];
            if (args.state)
                parts.push(await filterByLabel(client, 'sn_compliance_policy', 'state', args.state, unsure));
            return await client.queryRecords({ table: 'sn_compliance_policy', query: parts.join('^'), asked: parts.join('^'), unsure, limit: args.limit ?? 25 });
        }
        case 'snow_sec_compliance_assessment_read': {
            if (!args.policy_sys_id && !args.control_sys_id)
                throw new ServiceNowError('policy_sys_id or control_sys_id is required', 'INVALID_REQUEST');
            const query = args.policy_sys_id ? `policy=${onlySysId(args.policy_sys_id, 'policy_sys_id')}` : `control=${onlySysId(args.control_sys_id, 'control_sys_id')}`;
            return await client.queryRecords({ table: 'sn_compliance_assessment', query, limit: 50 });
        }
        case 'snow_sec_audit_results_index': {
            const parts = [];
            const unsure = [];
            if (args.state)
                parts.push(await filterByLabel(client, 'sn_audit_result', 'state', args.state, unsure));
            if (args.severity)
                parts.push(await filterByLabel(client, 'sn_audit_result', 'severity', args.severity, unsure));
            return await client.queryRecords({ table: 'sn_audit_result', query: parts.join('^'), asked: parts.join('^'), unsure, limit: args.limit ?? 25 });
        }
        default:
            return null;
    }
}
