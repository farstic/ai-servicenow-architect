// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * Update Set management tools — full lifecycle for ServiceNow Update Sets.
 *
 * Goes beyond the basic changeset tools in script.ts to provide:
 * - Create / switch / preview / complete / export
 * - Auto-creation guard (ensure active update set exists)
 * - Batch artifact registration
 *
 * Tier 0 (Read):  get_current_update_set, list_update_sets, preview_update_set
 * Tier 3 (Script): create_update_set, switch_update_set, complete_update_set,
 *                   export_update_set, retrieve_remote_update_set
 *
 * ServiceNow tables: sys_update_set, sys_update_xml, sys_remote_update_set
 */
import { onlySysId } from './one-record.js';
import { inEveryPart } from '../servicenow/client.js';
import { markMayBeDone, mayBeDone, ServiceNowError } from '../utils/errors.js';
import { requireScripting, requireWrite } from '../utils/permissions.js';
import { inQuery } from '../utils/query-value.js';
import { plain } from './atf-author.js';
import { cliSpelling } from '../cli/tty.js';
import { listAnswer, nothingCame, pageOf } from '../utils/list-page.js';
/**
 * The changes of a set, with the one that was written last on the first page: the preview is how a caller sees that a write was captured
 * (governance/mcp-protocols.md), and in a set of 340 changes a page in no order may not hold it. The sys_id keeps the pages apart.
 */
const NEWEST_FIRST = '-sys_updated_on,sys_id';
export function updateSetToolManifest() {
    return [
        {
            name: 'snow_us_current_update_set_read',
            description: 'Get the update set THIS session\'s REST writes are captured in: the authenticated user\'s '
                + 'sys_user_preference name=sys_update_set, which snow_us_capture_target_set sets, with that set\'s name '
                + 'and state. Also lists up to five update sets in progress on the instance, separately: those are '
                + 'anyone\'s, not the session\'s.',
            inputSchema: { type: 'object', properties: {}, required: [] },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_us_update_sets_index',
            description: 'List Update Sets by state (in progress, complete, ignore)',
            inputSchema: {
                type: 'object',
                properties: {
                    state: { type: 'string', description: 'State filter: "in progress", "complete", "ignore"' },
                    query: { type: 'string', description: 'Additional encoded query filter' },
                    limit: { type: 'number', description: 'Max records (default 25)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_us_update_set_add',
            description: 'Create a new Update Set, in progress. It does not become the default set unless switch_to is true. **[Scripting]**',
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'Update Set name' },
                    description: { type: 'string', description: 'Purpose or description' },
                    switch_to: { type: 'boolean', description: 'Make it the default set of its scope, for every user (default false). API writes do not follow the default: snow_us_capture_target_set moves them.' },
                },
                required: ['name'],
            },
            gate: 'scripting',
            mutates: true,
            table: 'sys_update_set',
        },
        {
            name: 'snow_us_update_set_switch',
            description: '[Scripting] Mark an update set as the default for the UI (is_default). Does NOT change what REST writes are captured into — use snow_us_capture_target_set for that (platform field notes, section 1).',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'sys_id of the target Update Set' },
                },
                required: ['sys_id'],
            },
            gate: 'scripting',
            mutates: true,
            table: 'sys_update_set',
        },
        {
            name: 'snow_us_update_set_complete',
            description: 'Mark an Update Set as complete (ready for migration). It exports nothing, and a complete set must not be reopened. **[Scripting]**',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'Update Set sys_id' },
                },
                required: ['sys_id'],
            },
            gate: 'scripting',
            mutates: true,
            table: 'sys_update_set',
        },
        {
            name: 'snow_us_update_set_preview',
            description: 'Preview the changes contained in an Update Set, the newest first, page by page: `total` says how many there are',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'Update Set sys_id' },
                    limit: { type: 'number', description: 'Max records to list (default 100)' },
                    offset: { type: 'number', description: 'Where the page begins; the answer before it gives the next one as `next_offset`' },
                },
                required: ['sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_us_update_set_export',
            description: 'List what an update set holds: name, type and action of each change, the newest first, 500 on a page. It makes no file: for one, open the set and select Export to XML.',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'Update Set sys_id' },
                    offset: { type: 'number', description: 'Where the page begins; the answer before it gives the next one as `next_offset`' },
                },
                required: ['sys_id'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_us_capture_target_set',
            description: '[Write] Point THIS session\'s REST writes at a named update set, by setting the '
                + 'authenticated user\'s sys_user_preference name=sys_update_set. This is what actually captures '
                + 'REST-created objects — snow_us_update_set_switch only sets is_default for the UI '
                + '(platform field notes, section 1). Verify with snow_us_update_set_preview. Returns previous, the '
                + 'update set the preference named before the call (null when there was none), to point capture back to.',
            inputSchema: {
                type: 'object',
                properties: {
                    update_set_sys_id: { type: 'string', description: 'sys_id of an in-progress update set' },
                },
                required: ['update_set_sys_id'],
            },
            gate: 'write',
            mutates: true,
            table: 'sys_user_preference',
        },
        {
            name: 'snow_us_active_update_set_ensure',
            description: 'Find the caller\'s own in-progress Update Set by name, or create it. **[Scripting]**',
            inputSchema: {
                type: 'object',
                properties: {
                    name: {
                        type: 'string',
                        description: 'Update set name the engagement uses, e.g. "ENG-123 story 4". Matched against '
                            + "the caller's own in-progress sets, and used as the name if one has to be created.",
                    },
                    description: { type: 'string', description: 'Description to set when a new update set is created' },
                },
                required: ['name'],
            },
            gate: 'scripting',
            mutates: true,
            table: 'sys_update_set',
        },
    ];
}
/**
 * ARC-09-C334: the new set becomes the default of its scope. The platform takes that away from the set that had it, for
 * every user (`default-update-sets.md`), so the old one is read first and named in the answer.
 */
async function makeDefault(client, name, sysId, scope) {
    try {
        const before = scope ? (await client.queryRecords({ table: 'sys_update_set',
            query: `is_default=true^application=${scope}^sys_id!=${inQuery(sysId)}`, limit: 1, fields: 'sys_id,name' })).records[0] : undefined;
        const stored = await client.updateRecord('sys_update_set', sysId, { is_default: true });
        const isDefault = plain(stored.is_default) === 'true';
        const was = !scope ? 'Which set was the default before is not known: the answer did not show the scope.'
            : before ? `Before it was "${plain(before.name)}" (${plain(before.sys_id)}).` : 'No other set was the default of this scope.';
        return {
            action: isDefault ? 'created_and_switched' : 'created', is_default: stored.is_default,
            previous_default: before ? { sys_id: plain(before.sys_id), name: plain(before.name) } : null,
            summary: isDefault
                ? `Update set "${name}" is now the default update set of its scope for every user. ${was} API writes do not follow the default: snow_us_capture_target_set points them at a set.`
                : `Created update set "${name}", but it did not become the default: the instance did not keep is_default.`,
        };
    }
    catch (e) {
        const why = (e instanceof Error ? e.message : String(e)).replace(/\.$/, '');
        const how = mayBeDone(e) ? 'and whether it became the default is not known' : 'but it is not the default';
        throw markMayBeDone(new ServiceNowError(`Update set "${name}" (${sysId}) was created, ${how}: ${why}. Do not add it again; snow_us_update_set_switch makes it the default.`, e instanceof ServiceNowError ? e.code : 'UPDATE_FAILED', e instanceof ServiceNowError ? e.details : undefined), e);
    }
}
/**
 * ARC-09-C335 — closes an update set: the one thing that the three tools for it do. Two of them were named "publish" and "commit" and
 * said so. A complete set is not reopened, and it tracks nothing more (`markdown/application-development/system-update-sets/t_CompleteUpdateSets.md`),
 * so whoever captures into it has to be told. The preference is read before the write; afterwards the instance may have changed it.
 */
export async function completeUpdateSet(client, sysId) {
    let target;
    let unread = false;
    try {
        const own = { table: 'sys_user_preference', query: 'user=javascript:gs.getUserID()^name=sys_update_set', limit: 1, fields: 'sys_id,value' };
        target = plain((await client.queryRecords(own)).records[0]?.value);
    }
    catch (e) {
        if (e instanceof ServiceNowError && e.code === 'AUTHENTICATION_FAILED')
            throw e;
        unread = true;
    }
    const result = await client.updateRecord('sys_update_set', sysId, { state: 'complete' });
    const set = `update set "${plain(result.name) ?? sysId}"`;
    const state = plain(result.state);
    if (state !== undefined && state !== 'complete') {
        return { ...result, action: 'unchanged', summary: `U${set.slice(1)} is not complete: the instance shows the state "${state}".` };
    }
    const captured = target?.toLowerCase() === sysId.toLowerCase()
        ? ' WARNING: the API writes of this account are captured in this set. Point capture at another one with snow_us_capture_target_set before the next configuration write, which would not be tracked.'
        : unread ? ' It could not be read whether the API writes of this account are captured in this set: ask snow_us_current_update_set_read before the next configuration write.' : '';
    return { ...result, action: 'completed', summary: `Marked ${set} complete. Nothing was exported: for a file, open the set and select Export to XML. Do not reopen it; `
            + `a further change needs another set.${captured}` };
}
export async function dispatchUpdateSetAction(client, name, args) {
    // ARC-07-C31 slice 3 — resolved once for this dispatcher and threaded to both remedies below, so
    // two `AUTHENTICATION_FAILED` sentences in one call cannot render two different shells.
    const cli = cliSpelling();
    switch (name) {
        case 'snow_us_current_update_set_read': {
            // ARC-09-C128 — the session's update set is the authenticated user's sys_user_preference
            // name=sys_update_set: what snow_us_capture_target_set writes and REST capture honours.
            // `gs.getUserID()` is the session's own user, and the client's allowlist admits it. The
            // in-progress sets are listed separately, because they are anybody's: the first of them is
            // not this session's.
            const prefs = await client.queryRecords({
                table: 'sys_user_preference',
                query: 'user=javascript:gs.getUserID()^name=sys_update_set',
                limit: 1,
                fields: 'sys_id,value',
            });
            const pref = prefs.records[0];
            const targetId = pref?.value ? String(pref.value) : null;
            let sessionSet = null;
            if (targetId) {
                let set = {};
                if (/^[0-9a-f]{32}$/i.test(targetId)) {
                    try {
                        set = await client.getRecord('sys_update_set', targetId, 'sys_id,name,state,application');
                    }
                    catch (e) {
                        if (!(e instanceof ServiceNowError) || e.code !== 'NOT_FOUND')
                            throw e;
                    }
                }
                sessionSet = set && set.sys_id
                    ? { sys_id: String(set.sys_id), name: set.name ?? null, state: set.state ?? null,
                        application: set.application ?? null, found: true }
                    : { sys_id: targetId, found: false };
            }
            const inProgress = await client.queryRecords({
                table: 'sys_update_set',
                query: 'state=in progress',
                limit: 5,
                fields: 'sys_id,name,description,state,is_default,sys_updated_on,sys_updated_by',
            });
            return {
                session_update_set: sessionSet,
                preference_sys_id: pref ? String(pref.sys_id) : null,
                in_progress_update_sets: inProgress.records,
                in_progress_count: inProgress.count,
                in_progress_read: pageOf(inProgress),
            };
        }
        case 'snow_us_update_sets_index': {
            const resp = await client.queryRecords({
                table: 'sys_update_set',
                query: inEveryPart(args.query, args.state ? `state=${inQuery(args.state)}` : ''),
                asked: args.query,
                limit: args.limit || 25,
                fields: 'sys_id,name,state,description,sys_updated_on,sys_updated_by',
            });
            return listAnswer(resp, 'update_sets');
        }
        case 'snow_us_update_set_add': {
            requireScripting();
            if (!args.name)
                throw new ServiceNowError('name is required', 'INVALID_REQUEST');
            if (args.switch_to !== undefined && typeof args.switch_to !== 'boolean') {
                throw new ServiceNowError('switch_to must be true or false. Nothing was sent.', 'INVALID_REQUEST');
            }
            const payload = { name: args.name, state: 'in progress' };
            if (args.description)
                payload.description = args.description;
            const result = await client.createRecord('sys_update_set', payload);
            const newId = plain(result.sys_id) ?? '';
            const next = 'snow_us_capture_target_set { update_set_sys_id }';
            if (!args.switch_to || !newId) {
                return { action: 'created', name: args.name, sys_id: newId, ...result, next,
                    summary: `Created update set "${args.name}". The default update set is unchanged, and API writes go into this set only after snow_us_capture_target_set.` };
            }
            return { name: args.name, sys_id: newId, ...result, next, ...await makeDefault(client, args.name, newId, plain(result.application)) };
        }
        case 'snow_us_update_set_switch': {
            requireScripting();
            if (!args.sys_id)
                throw new ServiceNowError('sys_id is required', 'INVALID_REQUEST');
            const result = await client.updateRecord('sys_update_set', args.sys_id, { is_default: true });
            return { action: 'switched', sys_id: args.sys_id, ...result };
        }
        case 'snow_us_update_set_complete': {
            requireScripting();
            if (!args.sys_id)
                throw new ServiceNowError('sys_id is required', 'INVALID_REQUEST');
            return await completeUpdateSet(client, String(args.sys_id));
        }
        case 'snow_us_update_set_preview': {
            if (!args.sys_id)
                throw new ServiceNowError('sys_id is required', 'INVALID_REQUEST');
            // List all update XML records for this update set
            const resp = await client.queryRecords({
                table: 'sys_update_xml',
                query: `update_set=${onlySysId(args.sys_id, 'sys_id')}`,
                orderBy: NEWEST_FIRST,
                limit: args.limit || 100,
                offset: args.offset,
                fields: 'sys_id,name,type,action,sys_updated_on',
            });
            const updateSet = await client.getRecord('sys_update_set', args.sys_id);
            const changes = resp.records.map((r) => ({
                sys_id: r.sys_id,
                name: r.name,
                type: r.type,
                action: r.action,
                updated: r.sys_updated_on,
            }));
            return listAnswer({ ...resp, records: changes }, 'changes', { update_set: updateSet, change_count: resp.total ?? null });
        }
        case 'snow_us_update_set_export': {
            if (!args.sys_id)
                throw new ServiceNowError('sys_id is required', 'INVALID_REQUEST');
            // No gate: this only READS sys_update_set and sys_update_xml and returns a summary.
            // It called requireScripting() before, which meant exporting an update set for review
            // required a write flag — the same conflation the pre-switch gate in script.ts had.
            const updateSet = await client.getRecord('sys_update_set', args.sys_id);
            const xmlRecords = await client.queryRecords({
                table: 'sys_update_xml',
                query: `update_set=${onlySysId(args.sys_id, 'sys_id')}`,
                orderBy: NEWEST_FIRST,
                limit: 500,
                offset: args.offset,
                fields: 'sys_id,name,type,action',
            });
            const changes = xmlRecords.records.map((r) => ({ name: r.name, type: r.type, action: r.action }));
            return listAnswer({ ...xmlRecords, records: changes }, 'changes_summary', {
                update_set_name: updateSet.name,
                sys_id: args.sys_id,
                change_count: xmlRecords.total ?? null,
                note: 'This lists what the set holds. For a file, open the set and select Export to XML.',
            });
        }
        case 'snow_us_capture_target_set': {
            requireWrite();
            if (!args.update_set_sys_id) {
                throw new ServiceNowError('update_set_sys_id is required', 'INVALID_REQUEST');
            }
            // 1. The update set must exist and be open. Pointing capture at a completed set
            //    silently captures nothing, which is the failure this tool exists to prevent.
            const target = await client.getRecord('sys_update_set', String(args.update_set_sys_id), 'sys_id,name,state,application');
            if (!target || !target.sys_id) {
                throw new ServiceNowError(`update set ${args.update_set_sys_id} not found`, 'NOT_FOUND');
            }
            const setState = String(target.state ?? '');
            const setName = String(target.name ?? '');
            if (setState !== 'in progress') {
                throw new ServiceNowError(`update set "${setName}" is not in progress (state=${setState})`, 'INVALID_REQUEST');
            }
            // 2. Resolve the authenticated user. The preference is per user, so a wrong sys_id here
            //    would point somebody else's session at this update set.
            const captureUser = client.getAuthUsername();
            if (!captureUser) {
                throw new ServiceNowError('the instance is configured without a user name, so the capture preference cannot be resolved. '
                    + `Run: ${cli} instance set-credentials <label>`, 'AUTHENTICATION_FAILED');
            }
            const users = await client.queryRecords({
                table: 'sys_user', query: `user_name=${captureUser}`, limit: 1, fields: 'sys_id,user_name',
            });
            if (users.count === 0) {
                throw new ServiceNowError('the authenticated account could not be resolved in sys_user — the account may lack read access '
                    + 'to that table. That is a ServiceNow role, not a flag.', 'INSUFFICIENT_PRIVILEGES');
            }
            const userSysId = String(users.records[0].sys_id);
            // 3–4. PATCH the existing preference or POST a new one. REST capture honours
            //      sys_user_preference name=sys_update_set (platform field notes, section 1);
            //      snow_us_update_set_switch sets only is_default and does nothing here.
            const prefs = await client.queryRecords({
                table: 'sys_user_preference',
                query: `user=${userSysId}^name=sys_update_set`,
                limit: 1,
                fields: 'sys_id,value',
            });
            let captureAction;
            let preferenceSysId;
            // ARC-09-C127 — the update set the preference named before this call, from the read above, so a caller
            // can point capture back without a read of its own. Null when there was no preference, or it named nothing.
            let previous = null;
            if (prefs.count > 0) {
                const pref = prefs.records[0];
                preferenceSysId = String(pref.sys_id);
                previous = pref.value ? String(pref.value) : null;
                await client.updateRecord('sys_user_preference', preferenceSysId, { value: String(args.update_set_sys_id) });
                captureAction = 'updated';
            }
            else {
                const createdPref = await client.createRecord('sys_user_preference', {
                    user: userSysId,
                    name: 'sys_update_set',
                    value: String(args.update_set_sys_id),
                    type: 'string',
                });
                preferenceSysId = String(createdPref.sys_id ?? '');
                captureAction = 'created';
            }
            // The user NAME is deliberately absent from the response: a response is also a log line.
            return {
                action: captureAction,
                preference_sys_id: preferenceSysId,
                user_sys_id: userSysId,
                update_set: { sys_id: String(target.sys_id), name: setName, application: target.application ?? null },
                previous,
                verify_with: 'snow_us_update_set_preview',
            };
        }
        case 'snow_us_active_update_set_ensure': {
            requireScripting();
            // `name` is mandatory now. It used to take ANY set with state=in progress, which on a
            // shared instance is whoever happened to open one last — the engagement's objects then
            // landed in a stranger's update set (P-33).
            if (!args.name) {
                throw new ServiceNowError('name is required; pass the update set name the engagement uses, e.g. "ENG-123 story 4"', 'INVALID_REQUEST');
            }
            if (String(args.name).includes('^'))
                throw new ServiceNowError('The name of an update set has no ^ here: it separates the conditions of a query. Nothing was sent.', 'INVALID_REQUEST');
            const ensureUser = client.getAuthUsername();
            if (!ensureUser) {
                throw new ServiceNowError('the instance is configured without a user name, so an update set cannot be scoped to the '
                    + `caller. Run: ${cli} instance set-credentials <label>`, 'AUTHENTICATION_FAILED');
            }
            // sys_created_by holds the user_name string, so this is scoped to the caller's own
            // in-progress sets — not to anyone else's with the same name.
            const resp = await client.queryRecords({
                table: 'sys_update_set',
                query: `name=${inQuery(args.name)}^state=in progress^sys_created_by=${ensureUser}`,
                limit: 1,
                fields: 'sys_id,name',
            });
            if (resp.rows_left_out)
                throw nothingCame(resp, '');
            if (resp.count > 0) {
                return {
                    action: 'existing_found',
                    update_set: resp.records[0],
                    next: 'snow_us_capture_target_set { update_set_sys_id }',
                };
            }
            // No is_default: it is a UI flag and does not affect what REST captures.
            const created = await client.createRecord('sys_update_set', {
                name: String(args.name),
                ...(args.description ? { description: String(args.description) } : {}),
                state: 'in progress',
            });
            return {
                action: 'created',
                update_set: created,
                next: 'snow_us_capture_target_set { update_set_sys_id }',
            };
        }
        default:
            return null;
    }
}
