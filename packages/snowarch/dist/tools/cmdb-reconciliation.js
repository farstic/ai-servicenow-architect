import { ServiceNowError } from '../utils/errors.js';
import { requireCmdbWrite } from '../utils/permissions.js';
import { describePage, listAnswer, pageOf } from '../utils/list-page.js';
import { mustShow, textOf } from '../utils/record-values.js';
import { Writes, listed, portions } from './item-by-item.js';
import { SYS_ID } from './one-record.js';
export function cmdbReconciliationToolManifest() {
    return [
        {
            name: 'snow_cmdb_duplicates_query',
            description: 'Find duplicate CIs: records of a class with the same value in every match field. Compares the first `limit` records in the order '
                + 'of those fields; the answer says how many that is out of how many. A group names the match fields that are empty in it '
                + '(empty_fields). Records that share the name and nothing else that was compared are no duplicates: they stand in same_name_only',
            inputSchema: {
                type: 'object',
                properties: {
                    ci_class: { type: 'string', description: 'CI class table (default cmdb_ci)' },
                    match_fields: {
                        type: 'array',
                        items: { type: 'string' },
                        description: 'Fields to match on for duplicate detection (default: name, serial_number, ip_address). The name alone finds no '
                            + 'duplicates, only same_name_only',
                    },
                    limit: { type: 'number', description: 'How many CIs to compare (default 100, max 1000)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_cmdb_orphans_query',
            description: 'Find CIs with no relationships in cmdb_rel_ci. Reads the class on until `limit` orphans are found or it ends, up to 2,000 records '
                + 'in a call; `next_offset` says where to go on',
            inputSchema: {
                type: 'object',
                properties: {
                    ci_class: { type: 'string', description: 'CI class table (default cmdb_ci)' },
                    limit: { type: 'number', description: 'Max orphan CIs to return (default 50)' },
                    offset: { type: 'number', description: 'Where in the class to begin: next_offset of the call before (default 0)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_cmdb_stale_query',
            description: 'Find CIs not updated within a given number of days that are still operational',
            inputSchema: {
                type: 'object',
                properties: {
                    ci_class: { type: 'string', description: 'CI class table (default cmdb_ci)' },
                    days_threshold: { type: 'number', description: 'Number of days since last update to consider stale (default 90)' },
                    limit: { type: 'number', description: 'Max stale CIs to return (default 50)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_cmdb_reconcile',
            description: 'Act on duplicate, stale or orphan CIs (requires CMDB_WRITE_ENABLED). merge_duplicates moves the relationships of the other targets to '
                + 'the first one and retires them; retire_stale and remove_orphans retire each target that is stale or an orphan at that moment, '
                + 'and skip the others with the reason. Nothing is deleted. A dry run, which is the default, asks the same questions and writes nothing',
            inputSchema: {
                type: 'object',
                properties: {
                    action: {
                        type: 'string',
                        enum: ['merge_duplicates', 'retire_stale', 'remove_orphans'],
                        description: 'Reconciliation action to perform',
                    },
                    targets: {
                        type: 'array',
                        items: { type: 'string' },
                        description: 'Array of CI sys_ids to act on; for merge_duplicates the first one is kept',
                    },
                    days_threshold: { type: 'number', description: 'For retire_stale: days without an update that make a CI stale (default 90, as in snow_cmdb_stale_query)' },
                    dry_run: { type: 'boolean', description: 'Preview changes without applying (default true)' },
                },
                required: ['action', 'targets'],
            },
            gate: 'cmdb_write',
            mutates: true,
        },
    ];
}
const CMDB_RECON_TOOL_NAMES = new Set([
    'snow_cmdb_duplicates_query', 'snow_cmdb_orphans_query', 'snow_cmdb_stale_query', 'snow_cmdb_reconcile',
]);
/** The records of a class that are held against cmdb_rel_ci at once, and how often in a call. */
const ORPHAN_PAGE = 100;
const ORPHAN_PAGES = 20;
/**
 * `active=true` for a class that has the column. The pages show it on single classes and not on cmdb_ci, and an instance leaves out a condition that
 * it cannot read, or answers it with nothing (`markdown/api-reference/rest-apis/c_TableAPI.md`, sysparm_query): there would be no orphan and no
 * stale record in any such class. When it cannot be asked, the condition is not sent, and `read_from` shows that (ARC-09-C349).
 */
async function activeOnly(client, table) {
    try {
        await client.checkField(table, 'active');
        await client.confirmNothing(table, 'active');
        return 'active=true';
    }
    catch (error) {
        if (!(error instanceof ServiceNowError) || error.code === 'AUTHENTICATION_FAILED')
            throw error;
        return undefined;
    }
}
/** Those of the CIs that stand in a relationship, as parent or as child: counted by the instance in groups, so no CI hides the others with its rows. */
async function inRelationship(client, sysIds) {
    const found = new Set();
    for (const side of sysIds.length > 0 ? ['parent', 'child'] : []) {
        const groups = await client.runAggregateQuery('cmdb_rel_ci', { groupBy: side, query: `${side}IN${sysIds.join(',')}` });
        for (const { groupby_fields = [] } of groups)
            for (const { value } of groupby_fields)
                found.add(textOf(value));
    }
    return found;
}
/**
 * The stored values of Retired (`markdown/operational-technology/industrial-process-manager/filter-out-non-operational-equipment-model-entities.md:36`,
 * `markdown/it-operations-management/service-mapping/properties_tag_mapping.md:60`).
 */
const RETIRED = { operational_status: 6, install_status: 7 };
const isRetired = ({ action, status }) => action === 'retire' && status === 'completed';
const STALE_DAYS = 90;
const staleFor = (days) => `sys_updated_on<javascript:gs.daysAgo(${days})^operational_status=1`;
/** The CIs with these sys_ids, all of them, read before the first is written. */
async function cisOf(client, ids) {
    const found = new Map();
    for (const some of portions(ids)) {
        const { records } = await client.queryRecords({ table: 'cmdb_ci', query: `sys_idIN${some.join(',')}`, limit: some.length, fields: 'sys_id,name,sys_class_name,operational_status,sys_updated_on' });
        for (const record of records)
            found.set(textOf(record.sys_id), record);
    }
    const missing = ids.filter((id) => !found.has(id));
    if (missing.length > 0)
        throw new ServiceNowError(`No CI that this account can see has the sys_id ${listed(missing)}. Nothing was written.`, 'NOT_FOUND');
    return found;
}
/**
 * Why a target is not retired, asked right before it would be: the same question as the list asks that found it. A list can be a day old, and nothing else holds a CI with four hundred
 * relationships back from `remove_orphans`.
 */
async function notToRetire(client, action, ci, days) {
    const id = textOf(ci.sys_id);
    if (textOf(ci.operational_status) === String(RETIRED.operational_status))
        return 'It is retired already.';
    if (action === 'remove_orphans') {
        const links = await client.countRecords('cmdb_rel_ci', `parent=${id}^ORchild=${id}`);
        return links > 0 ? `It is no orphan: it has ${links} relationship(s).` : undefined;
    }
    const stale = await client.countRecords('cmdb_ci', `sys_id=${id}^${staleFor(days)}`);
    return stale > 0 ? undefined : `It is not stale: updated on ${textOf(ci.sys_updated_on) || '(not shown)'}, operational_status=${textOf(ci.operational_status) || '(not shown)'}, and stale is operational without an update for ${days} days.`;
}
/** A merge writes each relationship with a request of its own. Above this it is the work of the instance's own wizard. */
const MOVED_AT_MOST = 500;
const MERGED_AT_MOST = 50;
const REMEDIATOR = 'Use the Duplicate CI Remediator on the instance for it (a de-duplication task, in the CMDB Workspace). Nothing was written.';
/** Every relationship that a query matches. One that is counted and does not come would stay behind on a retired CI without a word. */
async function relations(client, query) {
    const count = await client.countRecords('cmdb_rel_ci', query);
    if (count > MOVED_AT_MOST)
        throw new ServiceNowError(`${count} relationships are more than the ${MOVED_AT_MOST} that one call moves. ${REMEDIATOR}`, 'INVALID_REQUEST');
    if (count === 0)
        return [];
    const { records } = await client.queryRecords({ table: 'cmdb_rel_ci', query, limit: MOVED_AT_MOST, fields: 'sys_id,parent,child,type' });
    if (records.length < count) {
        throw new ServiceNowError(`The instance counts ${count} relationships and shows this account ${records.length}, so a merge would leave the others behind. Nothing was written.`, 'INSUFFICIENT_PRIVILEGES');
    }
    mustShow(records, 'cmdb_rel_ci', ['parent', 'child', 'type']);
    return records.map(({ sys_id, parent, child, type }) => ({ sys_id: textOf(sys_id), parent: textOf(parent), child: textOf(child), type: textOf(type) }));
}
/**
 * What a merge does with each relationship of the duplicates. One between the merged CIs would tie the survivor to itself, and one that it has already
 * would stand there twice: both stay where they are. The platform's wizard deletes those (`markdown/servicenow-platform/
 * configuration-management-database-cmdb/reconcile-dup-task.md:115`), and this tool deletes nothing.
 */
async function planOf(client, survivor, duplicates) {
    if (duplicates.length > MERGED_AT_MOST)
        throw new ServiceNowError(`${duplicates.length} duplicates are more than the ${MERGED_AT_MOST} of one call. ${REMEDIATOR}`, 'INVALID_REQUEST');
    const merged = new Set([survivor, ...duplicates]);
    const theirs = await relations(client, `parentIN${duplicates.join(',')}^ORchildIN${duplicates.join(',')}`);
    const others = [...new Set(theirs.flatMap(({ parent, child }) => [parent, child]))].filter((id) => !merged.has(id));
    const same = ({ parent, child, type }) => [parent, child, type].join(' ');
    const has = new Set();
    for (const some of portions(others, 1_800)) {
        const ids = some.join(',');
        for (const one of await relations(client, `parent=${survivor}^childIN${ids}^NQchild=${survivor}^parentIN${ids}`))
            has.add(same(one));
    }
    const plan = new Map(duplicates.map((id) => [id, { move: [], stay: [] }]));
    for (const { sys_id, parent, child, type } of theirs) {
        const side = plan.has(parent) ? 'parent' : 'child';
        const { move, stay } = plan.get(side === 'parent' ? parent : child);
        const then = same({ parent, child, type, [side]: survivor });
        if (merged.has(parent) && merged.has(child))
            stay.push({ sys_id, why: 'it links two of the merged CIs' });
        else if (has.has(then))
            stay.push({ sys_id, why: 'the survivor has the same one' });
        else {
            has.add(then);
            move.push({ sys_id, side });
        }
    }
    return plan;
}
export async function dispatchCmdbReconciliationAction(client, name, args) {
    if (!CMDB_RECON_TOOL_NAMES.has(name))
        return null;
    switch (name) {
        case 'snow_cmdb_duplicates_query': {
            const ciClass = args.ci_class || 'cmdb_ci';
            const matchFields = args.match_fields && Array.isArray(args.match_fields) && args.match_fields.length > 0
                ? args.match_fields
                : ['name', 'serial_number', 'ip_address'];
            const resp = await client.queryRecords({
                table: ciClass,
                query: await activeOnly(client, ciClass),
                // In the order of the fields, equal records stand side by side, also in a class that is longer than the page.
                orderBy: matchFields.join(','),
                asked: matchFields.map((field) => `ORDERBY${field}`).join('^'),
                limit: args.limit || 100,
                fields: [...new Set(['sys_id', 'name', 'sys_class_name', 'operational_status', 'install_status', ...matchFields])].join(','),
            });
            mustShow(resp.records, ciClass, matchFields);
            const groups = new Map();
            for (const record of resp.records) {
                const values = matchFields.map((field) => textOf(record[field]).toLowerCase());
                if (values.every((value) => value === ''))
                    continue;
                const key = values.join('||');
                groups.set(key, [...groups.get(key) ?? [], record]);
            }
            const same = [...groups].filter(([, records]) => records.length > 1).map(([match_key, records]) => ({
                match_key, empty_fields: matchFields.filter((field) => textOf(records[0][field]) === ''), count: records.length, records,
            }));
            // One Tomcat on each host: many CIs share a name by nature.
            const nameOnly = ({ empty_fields }) => matchFields.every((field) => field === 'name' || empty_fields.includes(field));
            const duplicates = same.filter((group) => !nameOnly(group));
            const same_name_only = same.filter(nameOnly);
            return {
                ci_class: ciClass,
                match_fields: matchFields,
                scanned: resp.records.length,
                rows_read: pageOf(resp),
                duplicate_groups: duplicates.length,
                duplicates,
                same_name_only,
                summary: `Compared ${resp.count} of ${resp.total ?? 'an unknown number of'} record(s) of "${ciClass}", in the order of ${matchFields.join(', ')}`
                    + `${resp.truncated === false ? '' : '. A duplicate among the others is not seen: raise `limit`, or look in a smaller class'}.`
                    + (same_name_only.length > 0
                        ? ` ${same_name_only.length} group(s) share the name and nothing else that was compared: see same_name_only.` : ''),
            };
        }
        case 'snow_cmdb_orphans_query': {
            const table = args.ci_class || 'cmdb_ci';
            const wanted = args.limit || 50;
            const from = args.offset || 0;
            const query = [await activeOnly(client, table), 'ORDERBYsys_id'].filter(Boolean).join('^');
            const orphans = [];
            let [looked, came, total, atEnd] = [0, 0, null, false];
            for (let page = 0; page < ORPHAN_PAGES && !atEnd && orphans.length < wanted; page += 1) {
                const cis = await client.queryRecords({ table, query, offset: from + looked, limit: ORPHAN_PAGE, fields: 'sys_id,name,sys_class_name,operational_status' });
                const related = await inRelationship(client, cis.records.map((ci) => textOf(ci.sys_id)));
                total = cis.total ?? null;
                let read = 0;
                for (const ci of cis.records) {
                    if (orphans.length >= wanted)
                        break;
                    read += 1;
                    if (!related.has(textOf(ci.sys_id)))
                        orphans.push(ci);
                }
                came += read;
                const whole = read === cis.count;
                looked += whole ? ORPHAN_PAGE : read;
                atEnd = whole && (cis.truncated === false || (cis.total === null && cis.count === 0));
            }
            const page = describePage({ count: came, total, limit: looked, offset: from, table, query });
            const next_offset = atEnd ? undefined : page.next_offset;
            return {
                ci_class: table,
                scanned: came,
                rows_read: page,
                orphan_count: orphans.length,
                orphans,
                ...(next_offset === undefined ? {} : { next_offset }),
                summary: `Found ${orphans.length} CI(s) without a relationship among ${next_offset === undefined && from === 0 ? `all ${came}` : `${came} of ${total ?? 'an unknown number'}`} record(s) of "${table}"${next_offset === undefined ? '' : `; the rest was not looked at: go on with offset ${next_offset}`}${page.rows_left_out ? '. This account may not read some of the records' : ''}.`,
            };
        }
        case 'snow_cmdb_stale_query': {
            const ciClass = args.ci_class || 'cmdb_ci';
            const daysThreshold = args.days_threshold || STALE_DAYS;
            const limit = args.limit || 50;
            const active = await activeOnly(client, ciClass);
            const resp = await client.queryRecords({
                table: ciClass,
                query: `${staleFor(daysThreshold)}${active ? `^${active}` : ''}`,
                limit,
                fields: 'sys_id,name,sys_class_name,operational_status,sys_updated_on,discovery_source',
            });
            return listAnswer(resp, 'stale_cis', { ci_class: ciClass, days_threshold: daysThreshold, stale_count: resp.total ?? null });
        }
        case 'snow_cmdb_reconcile': {
            requireCmdbWrite();
            if (!args.action)
                throw new ServiceNowError('action is required', 'INVALID_REQUEST');
            if (!args.targets || !Array.isArray(args.targets) || args.targets.length === 0) {
                throw new ServiceNowError('targets must be a non-empty array of sys_ids', 'INVALID_REQUEST');
            }
            const validActions = ['merge_duplicates', 'retire_stale', 'remove_orphans'];
            if (!validActions.includes(args.action)) {
                throw new ServiceNowError(`Invalid action: "${args.action}". Must be one of: ${validActions.join(', ')}`, 'INVALID_REQUEST');
            }
            const dryRun = args.dry_run !== false;
            const targets = [...new Set(args.targets.map((id) => String(id).trim().toLowerCase()))];
            const odd = targets.filter((id) => !SYS_ID.test(id));
            if (odd.length > 0)
                throw new ServiceNowError(`targets takes sys_ids (got ${listed(odd.map((id) => `"${id}"`))}). Nothing was written.`, 'INVALID_REQUEST');
            const writes = new Writes();
            const retire = async (id) => {
                const kept = textOf((await client.updateRecord('cmdb_ci', id, RETIRED)).operational_status);
                // A rule can put the state back, and the write is answered with 200 all the same.
                if (kept !== '' && kept !== String(RETIRED.operational_status)) {
                    throw new ServiceNowError(`The instance took the change and kept operational_status=${kept}: the CI is not retired.`, 'VALUE_NOT_AS_SENT', { table: 'cmdb_ci', field: 'operational_status' });
                }
                return { status: 'completed', detail: `Set operational_status=${RETIRED.operational_status} (retired)` };
            };
            if (args.action === 'merge_duplicates') {
                if (targets.length < 2)
                    throw new ServiceNowError('merge_duplicates requires at least 2 targets (first is survivor)', 'INVALID_REQUEST');
                const [survivor, ...duplicates] = targets;
                const cis = await cisOf(client, targets);
                const gone = (id) => textOf(cis.get(id)?.operational_status) === String(RETIRED.operational_status);
                if (gone(survivor)) {
                    const live = targets.filter((id) => !gone(id));
                    throw new ServiceNowError(`The first target is the one that is kept, and ${survivor} is retired: the relationships of the others would go to a retired CI. ${live.length > 0
                        ? `Not retired: ${listed(live)}. Put the one to keep first.` : 'None of the targets is in use.'} Nothing was written.`, 'INVALID_REQUEST');
                }
                const plan = await planOf(client, survivor, duplicates);
                const moves = duplicates.reduce((sum, id) => sum + plan.get(id).move.length, 0);
                const results = [{ ...cis.get(survivor), action: 'keep', status: dryRun ? 'dry_run' : 'completed', detail: dryRun ? 'Would be kept as the survivor CI' : 'Kept as survivor CI' }];
                let moved = 0;
                for (const id of duplicates) {
                    const { move, stay } = plan.get(id);
                    const already = gone(id) ? { was_retired_already: true } : {};
                    const row = { ...cis.get(id), action: 'retire', ...already, relationships: move.length + stay.length, ...(stay.length ? { stay_on_it: stay } : {}) };
                    if (dryRun) {
                        results.push({ ...row, status: 'dry_run', to_move: move.length, detail: `Would be retired after ${move.length} relationship(s) were moved to the survivor` });
                        continue;
                    }
                    const rows = [];
                    for (const { sys_id, side } of move) {
                        rows.push(await writes.one(`relationship ${sys_id}`, { sys_id }, async () => {
                            // A field rule can keep the old value, and the write is answered with 200 all the same.
                            const kept = textOf((await client.updateRecord('cmdb_rel_ci', sys_id, { [side]: survivor }))[side]);
                            if (kept !== '' && kept.toLowerCase() !== survivor) {
                                throw new ServiceNowError(`The instance took the change and kept ${side}=${kept}: the relationship was not moved.`, 'VALUE_NOT_AS_SENT', { table: 'cmdb_rel_ci', field: side });
                            }
                            return { status: 'moved' };
                        }));
                    }
                    const left = rows.filter((one) => one.status !== 'moved');
                    moved += rows.length - left.length;
                    // Retired with a relationship still on it, the duplicate would take that out of sight.
                    results.push(left.length > 0
                        ? { ...row, status: 'not retired', moved: rows.length - left.length, not_moved: left, detail: `Still in use: ${left.length} of ${move.length} relationships were not moved` }
                        : { ...await writes.one(`CI ${id}`, row, () => retire(id)), moved: rows.length });
                }
                const summary = dryRun
                    ? `Nothing was written. ${moves} relationship(s) would be moved and ${duplicates.length} CI(s) retired, each with a request of its own.`
                    : `${moved} of ${moves} relationship(s) moved, ${results.filter(isRetired).length} of ${duplicates.length} CI(s) retired.${writes.rest}`;
                if (moved === 0 && writes.count('failed', 'not known') > 0 && !results.some(isRetired))
                    throw writes.nothingDone();
                const counts = dryRun ? {} : writes.told(moved + results.filter(isRetired).length + writes.count('failed', 'not known', 'not tried'));
                return { summary, action: args.action, dry_run: dryRun, target_count: targets.length, ...counts, results };
            }
            const cis = await cisOf(client, targets);
            const results = [];
            for (const id of targets) {
                const row = { ...cis.get(id), action: 'retire' };
                results.push(await writes.one(`CI ${id}`, row, async () => {
                    const reason = await notToRetire(client, args.action, row, args.days_threshold || STALE_DAYS);
                    if (reason)
                        return { status: 'skipped', detail: reason };
                    return dryRun ? { status: 'dry_run', detail: `Would set operational_status=${RETIRED.operational_status} (retired)` } : retire(id);
                }));
            }
            const told = writes.summed(targets.length, dryRun ? 'CI(s) would be retired, each with a request of its own' : 'CI(s) retired');
            return {
                ...told, ...(dryRun ? { summary: `Nothing was written. ${told.summary}` } : {}),
                action: args.action, dry_run: dryRun, target_count: targets.length, results,
            };
        }
        default:
            return null;
    }
}
