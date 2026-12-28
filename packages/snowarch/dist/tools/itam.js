// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * IT Asset Management (ITAM) tools — hardware/software asset lifecycle.
 *
 * Tier 0 (Read):  list_assets, get_asset, list_software_licenses, get_license_compliance,
 *                  list_asset_contracts
 * Tier 1 (Write): create_asset, update_asset, retire_asset
 *
 * ServiceNow tables: alm_asset, alm_hardware, alm_license, ast_contract
 */
import { inEveryPart } from '../servicenow/client.js';
import { ServiceNowError } from '../utils/errors.js';
import { requireWrite } from '../utils/permissions.js';
import { listAnswer } from '../utils/list-page.js';
import { numberOf, shownOf, textOf } from '../utils/record-values.js';
import { nameOrNone, idByName, onlySysId } from './one-record.js';
import { LOCATION, USER, refersTo, withSysIds } from './references.js';
import { NOTHING_READ, choiceByLabel, classLine, filterByLabel, tellState, withOwnColumns } from './states.js';
import { inQuery } from '../utils/query-value.js';
import { linkedTo, pointsTo } from './other-tables.js';
const ASSET_REFERENCES = { assigned_to: USER, location: LOCATION };
export function itamToolManifest() {
    return [
        {
            name: 'snow_itam_assets_index',
            description: 'List IT assets with optional filtering by state, class, or assigned user',
            inputSchema: {
                type: 'object',
                properties: {
                    asset_class: { type: 'string', description: 'Asset class: "alm_hardware", "alm_license", "alm_consumable"' },
                    state: { type: 'string', description: 'Asset state: its label on this instance ("In use", "In stock", "Retired", "Missing"), or the number that is stored' },
                    assigned_to: { type: 'string', description: 'User sys_id to filter by assignee' },
                    location: { type: 'string', description: 'Location name or sys_id' },
                    query: { type: 'string', description: 'Additional encoded query' },
                    limit: { type: 'number', description: 'Max records (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_itam_asset_read',
            description: 'Get the record of an asset with all columns that this account may read',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'Asset sys_id' },
                },
                required: ['sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_itam_asset_add',
            description: 'Create a new IT asset record. **[Write]**',
            inputSchema: {
                type: 'object',
                properties: {
                    display_name: { type: 'string', description: 'Asset display name' },
                    asset_tag: { type: 'string', description: 'Unique asset tag' },
                    model_category: { type: 'string', description: 'Category sys_id (Hardware, Software, etc.)' },
                    model: { type: 'string', description: 'Model sys_id' },
                    serial_number: { type: 'string', description: 'Serial number' },
                    assigned_to: { type: 'string', description: 'User sys_id' },
                    location: { type: 'string', description: 'Location sys_id' },
                    cost: { type: 'number', description: 'Purchase cost' },
                    cost_center: { type: 'string', description: 'Cost center sys_id' },
                    purchase_date: { type: 'string', description: 'Purchase date (YYYY-MM-DD)' },
                },
                required: ['display_name'],
            },
            gate: 'write',
            mutates: true,
            table: 'alm_asset',
        },
        {
            name: 'snow_itam_asset_modify',
            description: 'Update an IT asset record. **[Write]**',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'Asset sys_id' },
                    fields: { type: 'object', description: 'Fields to update' },
                },
                required: ['sys_id', 'fields'],
            },
            gate: 'write',
            mutates: true,
            table: 'alm_asset',
        },
        {
            name: 'snow_itam_asset_retire',
            description: 'Retire an IT asset: sets its state to Retired. **[Write]**',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'Asset sys_id' },
                    disposal_reason: { type: 'string', description: 'Reason for retirement' },
                    disposal_date: { type: 'string', description: 'Disposal date (YYYY-MM-DD)' },
                },
                required: ['sys_id'],
            },
            gate: 'write',
            mutates: true,
            table: 'alm_asset',
        },
        {
            name: 'snow_itam_software_licenses_index',
            description: 'List software license records (entitlements, alm_license). Owned against used rights: snow_itam_license_compliance_read',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Encoded query filter' },
                    limit: { type: 'number', description: 'Max records (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_itam_license_compliance_read',
            description: 'Owned against used rights for each software model and license metric, as Software Asset Management Professional left them '
                + '(samp_license_metric_result; newest first, rows of several reconciliation runs may be among them): '
                + '"under-licensed" when "Rights needed" or "Unlicensed installs" is above 0 '
                + 'or more is used than owned, "unknown" when the figures for that are missing',
            inputSchema: {
                type: 'object',
                properties: {
                    software_name: { type: 'string', description: 'Optional filter by software name' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_itam_asset_contracts_index',
            description: 'List contracts, or those that cover one asset: the link between the two stands in a table of its own (clm_m2m_contract_asset)',
            inputSchema: {
                type: 'object',
                properties: {
                    asset_sys_id: { type: 'string', description: 'Only the contracts that cover one asset: its sys_id or asset tag' },
                    active: { type: 'boolean', description: 'Filter to active contracts (default true)' },
                    limit: { type: 'number', description: 'Max records (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_itam_asset_lifecycle_track',
            description: 'Track asset lifecycle events and stage transitions',
            inputSchema: {
                type: 'object',
                properties: {
                    asset_id: { type: 'string', description: 'Asset tag or sys_id' },
                    new_stage: {
                        type: 'string',
                        description: 'Asset state, by its label on this instance (in_stock, in_use, in_maintenance, retired) '
                            + 'or its number',
                    },
                    notes: { type: 'string', description: 'Transition notes' },
                },
                required: ['asset_id', 'new_stage'],
            },
            gate: 'write',
            mutates: true,
            table: 'alm_asset',
        },
        {
            name: 'snow_itam_license_optimization_read',
            description: 'How much of the owned rights is used, for each software model and license metric (samp_license_metric_result, Software Asset Management '
                + 'Professional; newest first, rows of several reconciliation runs may be among them): '
                + 'marks what is under-licensed (rights needed, unlicensed installs, or more used than owned) '
                + 'and what stays below a threshold; "unknown" when the figures for that are missing',
            inputSchema: {
                type: 'object',
                properties: {
                    software_name: { type: 'string', description: 'Optional filter by software name' },
                    threshold_pct: { type: 'number', description: 'Usage threshold percentage (default: 80)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
    ];
}
/** Where the reconciliation of Software Asset Management leaves what is owned and used, and the labels of the columns that are read. */
const RESULTS = 'samp_license_metric_result';
const LABELS = { license: 'Software model result', metric: 'License metric', owned: 'Rights owned', in_use: 'Rights used',
    available: 'Rights available', needed: 'Rights needed', unlicensed_installs: 'Unlicensed installs' };
/**
 * Owned and used rights, one row for a software model and a licence metric. The page prints the labels of the columns and not their names
 * (`markdown/it-asset-management/software-asset-management/license-metric-results-fields.md`), so the names are taken from a record of the
 * instance: a column is the one that is named with the words of its label. A figure that did not come is null, never 0 (ARC-09-C349).
 */
async function licenceResults(client, software) {
    let page;
    try {
        page = await client.queryRecords({ table: RESULTS, limit: 1 });
    }
    catch (error) {
        if (!(error instanceof ServiceNowError) || error.code !== 'INVALID_REQUEST')
            throw error;
        throw new ServiceNowError(`${error.message}. What is owned and used stands in ${RESULTS}, which the reconciliation of Software Asset Management Professional `
            + '(com.snc.samp) fills; without it no licence can be judged. snow_itam_software_licenses_index lists the entitlements.', error.code, error.details);
    }
    const [record] = page.records;
    if (!record) {
        return { page, rows: [], said: { note: 'No result: the reconciliation of Software Asset Management has not run, or this account may not read what it left. '
                    + 'That says nothing about the licences.' } };
    }
    const words = (name) => name.toLowerCase().split(/[ _]+/).sort().join(' ');
    const column = (label) => Object.keys(record).find((name) => words(name) === words(label));
    // Without the column of the software all results would come back as if they had been filtered.
    const missing = [LABELS.owned, LABELS.in_use, ...(software ? [LABELS.license] : [])].filter((label) => !column(label));
    if (missing.length > 0) {
        throw new ServiceNowError(`A record of ${RESULTS} shows no column for ${missing.map((label) => `"${label}"`).join(', ')}, so no licence can be judged: `
            + 'this account may not read it, or it has another name here (snow_disco_table_discover lists the columns).', 'INVALID_REQUEST');
    }
    const names = Object.values(LABELS).map(column).filter((name) => name !== undefined);
    page = await client.queryRecords({ table: RESULTS, fields: [...names, 'sys_created_on'].join(','), displayValue: 'all',
        limit: 100, orderBy: '-sys_created_on', query: software ? `${column(LABELS.license)}LIKE${inQuery(software)}` : undefined });
    const of = (row, label) => row[column(label) ?? ''];
    const note = 'Newest first. The table can hold the results of several reconciliation runs, so one licence can stand here, '
        + 'and be counted, more than once: sys_created_on tells the runs apart.';
    return { page, said: page.records.length > 0 ? { note } : {}, rows: page.records.map((row) => ({
            license: shownOf(of(row, LABELS.license)), metric: shownOf(of(row, LABELS.metric)),
            owned: numberOf(of(row, LABELS.owned)), in_use: numberOf(of(row, LABELS.in_use)), available: numberOf(of(row, LABELS.available)),
            needed: numberOf(of(row, LABELS.needed)), unlicensed_installs: numberOf(of(row, LABELS.unlicensed_installs)),
            sys_created_on: textOf(row.sys_created_on) || null
        })) };
}
/**
 * Whether rights are missing. The rights that are used do not say it: an IBM product with too few for all users licenses
 * none of them (`markdown/it-asset-management/software-asset-management/ibm-user-based-licensing.md`), so 0 of 100 are
 * used while 125 are needed. What is missing has columns of its own (`sam-license-workbench.md` beside it): without both
 * nothing is called compliant (ARC-09-C349).
 */
function judged({ owned, in_use, needed, unlicensed_installs }) {
    const signs = [
        needed !== null && needed > 0 && `"${LABELS.needed}" is ${needed}`,
        unlicensed_installs !== null && unlicensed_installs > 0 && `"${LABELS.unlicensed_installs}" is ${unlicensed_installs}`,
        owned !== null && in_use !== null && in_use > owned && 'more rights are used than owned',
    ].filter(Boolean);
    if (signs.length > 0)
        return { compliance: 'under-licensed', because: signs.join('; ') };
    if (owned === null || in_use === null) {
        return { compliance: 'unknown', because: `"${LABELS.owned}" or "${LABELS.in_use}" holds no number` };
    }
    if (needed === null && unlicensed_installs === null) {
        return { compliance: 'unknown', because: `neither "${LABELS.needed}" nor "${LABELS.unlicensed_installs}" came, `
                + 'and only they say whether rights are missing' };
    }
    return { compliance: 'compliant' };
}
/** The class of an asset and the tables it extends. No page prints the numbers of their states (ARC-09-C337). */
const assetTables = async (client, sysId) => [...(await classLine(client, 'alm_asset', sysId)).tables, 'alm_asset'];
export async function dispatchItamAction(client, name, args) {
    switch (name) {
        case 'snow_itam_assets_index': {
            const table = args.asset_class || 'alm_asset';
            const own = [];
            const unsure = [];
            if (args.state)
                own.push(await filterByLabel(client, table, 'install_status', args.state, unsure));
            if (args.assigned_to)
                own.push(refersTo('assigned_to', args.assigned_to, USER));
            if (args.location)
                own.push(refersTo('location', args.location, LOCATION));
            const resp = await client.queryRecords({
                table,
                query: inEveryPart(args.query, own),
                asked: args.query,
                unsure,
                limit: args.limit || 25,
                fields: 'sys_id,display_name,asset_tag,serial_number,install_status,assigned_to,location,cost,purchase_date,sys_updated_on',
            });
            await nameOrNone(client, resp, args.assigned_to, USER);
            await nameOrNone(client, resp, args.location, LOCATION);
            return listAnswer(resp, 'assets');
        }
        case 'snow_itam_asset_read': {
            if (!args.sys_id)
                throw new ServiceNowError('sys_id is required', 'INVALID_REQUEST');
            return await withOwnColumns(client, 'alm_asset', await client.getRecord('alm_asset', args.sys_id));
        }
        case 'snow_itam_asset_add': {
            requireWrite();
            if (args.model)
                onlySysId(args.model, 'model', 'Nothing was sent.');
            if (args.model_category)
                onlySysId(args.model_category, 'model_category', 'Nothing was sent.');
            if (args.cost_center)
                onlySysId(args.cost_center, 'cost_center', 'Nothing was sent.');
            if (!args.display_name)
                throw new ServiceNowError('display_name is required', 'INVALID_REQUEST');
            const payload = { display_name: args.display_name };
            const fields = ['asset_tag', 'model_category', 'model', 'serial_number', 'assigned_to', 'location', 'cost', 'cost_center', 'purchase_date'];
            for (const f of fields) {
                if (args[f] !== undefined)
                    payload[f] = args[f];
            }
            const { data, said } = await withSysIds(client, payload, ASSET_REFERENCES);
            const result = await client.createRecord('alm_asset', data);
            return { action: 'created', display_name: args.display_name, ...result, ...said };
        }
        case 'snow_itam_asset_modify': {
            requireWrite();
            if (!args.sys_id || !args.fields)
                throw new ServiceNowError('sys_id and fields are required', 'INVALID_REQUEST');
            const { data, said } = await withSysIds(client, args.fields, ASSET_REFERENCES);
            const result = await client.updateRecord('alm_asset', args.sys_id, data);
            return { action: 'updated', sys_id: args.sys_id, ...result, ...said };
        }
        case 'snow_itam_asset_retire': {
            requireWrite();
            if (!args.sys_id)
                throw new ServiceNowError('sys_id is required', 'INVALID_REQUEST');
            const tables = await assetTables(client, args.sys_id);
            const retired = await choiceByLabel(client, tables, 'install_status', 'Retired', 'Pass the right number with snow_itam_asset_lifecycle_track, new_stage.');
            const payload = { install_status: retired.value };
            if (args.disposal_reason)
                payload.disposal_reason = args.disposal_reason;
            if (args.disposal_date)
                payload.disposal_date = args.disposal_date;
            const result = await client.updateRecord('alm_asset', args.sys_id, payload);
            const { answer } = await tellState(client, result, {
                table: tables[0], sysId: args.sys_id, field: 'install_status', what: 'asset', did: 'Retired', ...retired,
            });
            const action = answer.install_status === retired.value ? 'retired' : 'updated';
            return { action, sys_id: args.sys_id, ...answer };
        }
        case 'snow_itam_software_licenses_index': {
            const resp = await client.queryRecords({
                table: 'alm_license',
                query: args.query || undefined,
                asked: args.query,
                limit: args.limit || 25,
                fields: 'sys_id,display_name,license_count,license_available,license_inuse,cost,product,vendor,expiry_date,sys_updated_on',
            });
            return listAnswer(resp, 'licenses');
        }
        case 'snow_itam_license_compliance_read': {
            const { page, rows, said } = await licenceResults(client, args.software_name);
            return listAnswer({ ...page, records: rows.map((row) => ({ ...row, ...judged(row) })) }, 'compliance_report', said);
        }
        case 'snow_itam_asset_contracts_index': {
            const own = args.active !== false ? ['active=true'] : [];
            if (args.asset_sys_id) {
                const way = `Leave asset_sys_id out for all contracts. ${NOTHING_READ}`;
                const [asset, contract] = await pointsTo(client, 'clm_m2m_contract_asset', ['alm_asset', 'ast_contract'], way);
                const ids = await linkedTo(client, 'clm_m2m_contract_asset', [asset, contract], await idByName(client, args.asset_sys_id, { table: 'alm_asset', what: 'asset', by: ['asset_tag'], apart: ['display_name', 'serial_number'] }, NOTHING_READ), `the asset ${args.asset_sys_id}`, way);
                if (ids.length === 0)
                    return { contracts: [], count: 0, total: 0, summary: `No contract covers the asset ${args.asset_sys_id}: clm_m2m_contract_asset has no row for it.` };
                own.push(`sys_idIN${ids.join(',')}`);
            }
            const resp = await client.queryRecords({
                table: 'ast_contract',
                query: own.join('^') || undefined,
                limit: args.limit || 25,
                fields: 'sys_id,number,short_description,vendor,starts,ends,cost,active,sys_updated_on',
            });
            return listAnswer(resp, 'contracts');
        }
        case 'snow_itam_asset_lifecycle_track': {
            requireWrite();
            if (!args.asset_id || !args.new_stage)
                throw new ServiceNowError('asset_id and new_stage are required', 'INVALID_REQUEST');
            let sysId = args.asset_id;
            if (!/^[0-9a-f]{32}$/i.test(args.asset_id)) {
                sysId = await idByName(client, args.asset_id, { table: 'alm_asset', what: 'asset', by: ['asset_tag'], apart: ['display_name', 'serial_number'] }, 'Nothing was written.');
            }
            const tables = await assetTables(client, sysId);
            const stage = await choiceByLabel(client, tables, 'install_status', args.new_stage, 'Pass one of these, or its number, as new_stage.');
            const result = await client.updateRecord('alm_asset', sysId, {
                install_status: stage.value,
                ...(args.notes ? { work_notes: args.notes } : {}),
            });
            const { answer } = await tellState(client, result, {
                table: tables[0], sysId, field: 'install_status', what: 'asset', did: 'Moved', ...stage,
            });
            if (answer.install_status !== stage.value)
                return { action: 'updated', sys_id: sysId, ...answer };
            return { action: 'lifecycle_updated', sys_id: sysId, new_stage: args.new_stage, ...answer };
        }
        case 'snow_itam_license_optimization_read': {
            const threshold = args.threshold_pct || 80;
            const { page, rows, said } = await licenceResults(client, args.software_name);
            const recommendations = rows.map((row) => {
                const { owned, in_use } = row;
                const { compliance, because } = judged(row);
                const usage_pct = owned && in_use !== null ? Math.round((in_use / owned) * 100) : null;
                const recommendation = compliance === 'under-licensed' ? `under-licensed — ${because}`
                    : compliance === 'unknown' ? compliance
                        : usage_pct !== null && usage_pct < threshold ? 'below the threshold — look whether fewer rights would do' : 'none';
                return { ...row, usage_pct, recommendation, ...(compliance === 'unknown' ? { because } : {}) };
            });
            const those = (word) => recommendations.filter(({ recommendation }) => recommendation.startsWith(word)).length;
            return listAnswer({ ...page, records: recommendations }, 'recommendations', {
                ...said,
                threshold_pct: threshold,
                under_licensed_count: those('under-licensed'),
                below_threshold_count: those('below'),
            });
        }
        default:
            return null;
    }
}
