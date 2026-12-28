// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * Knowledge Base tools.
 * Read tools: Tier 0. Write tools: Tier 1 (WRITE_ENABLED=true).
 */
import { countBeside } from '../utils/beside.js';
import { ServiceNowError } from '../utils/errors.js';
import { requireWrite } from '../utils/permissions.js';
import { listAnswer, nothingCame } from '../utils/list-page.js';
import { shownOf, textOf } from '../utils/record-values.js';
import { SYS_ID, nameOrNone, onlySysId } from './one-record.js';
import { inQuery, wordsIn } from '../utils/query-value.js';
/** What tells one version of an article from another. Version is a field of its form (`article-versioning-changes.md:43`, in the same folder as below). */
const versionOf = (article) => ({
    sys_id: textOf(article.sys_id),
    ...(article.version ? { version: shownOf(article.version) } : {}),
    workflow_state: textOf(article.workflow_state),
    sys_updated_on: textOf(article.sys_updated_on),
});
/**
 * ARC-09-C345: every version of an article carries its number (`markdown/servicenow-platform/knowledge-management/create-new-article-version.md:41`),
 * so the first row for a number can be an outdated text or a draft. The article is the version that is published, or the only one there is.
 */
async function publishedArticle(client, number) {
    if (number.includes('^'))
        throw new ServiceNowError(`"${number}" is no number of an article. Nothing was read.`, 'INVALID_REQUEST');
    const page = await client.queryRecords({
        table: 'kb_knowledge', query: `number=${inQuery(number)}`, displayValue: 'all', orderBy: '-sys_updated_on', limit: 100,
        fields: 'sys_id,number,version,workflow_state,sys_updated_on',
    });
    const { records, total } = page;
    const versions = records.filter((article) => textOf(article.number).toLowerCase() === number.toLowerCase());
    if (versions.length === 0)
        throw nothingCame(page, `There is no article "${number}" that this account can see.`);
    const published = versions.filter((article) => textOf(article.workflow_state) === 'published');
    const [read, ...more] = published.length > 0 ? published : versions;
    if (more.length > 0) {
        const list = versions.slice(0, 10).map((article) => {
            const { sys_id: id, ...tells } = versionOf(article);
            return `${id} (${Object.values(tells).filter(Boolean).join(', ')})`;
        });
        const rest = (total ?? versions.length) - list.length;
        throw new ServiceNowError(`${number} has ${total ?? versions.length} versions, and ${published.length || 'none'} of them ${published.length > 1 ? 'are' : 'is'} `
            + `published: ${list.join('; ')}${rest > 0 ? `; and ${rest} more` : ''}. Nothing was opened. Pass the sys_id of the version you mean.`, 'INVALID_REQUEST');
    }
    const { sys_id: sysId, ...version } = versionOf(read);
    return {
        this_version: version,
        other_versions: versions.filter((article) => article !== read).map(versionOf),
        ...(page.rows_left_out ? { versions_not_shown: total - records.length } : {}),
        ...await client.getRecord('kb_knowledge', sysId),
    };
}
const KNOWLEDGE_BASE = { table: 'kb_knowledge_base', what: 'knowledge base', by: ['title'], apart: [] };
/** What an open version is not: `knowledge-article-states.md`, in the folder above. Draft, Review and Scheduled for publish are left. */
const CLOSED = ['published', 'pending_retirement', 'retired', 'outdated'];
/** `2.01 (draft, <sys_id>)`. */
const named = (article) => `${article.version ? `${shownOf(article.version)} ` : ''}(${textOf(article.workflow_state) || 'state not shown'}, ${textOf(article.sys_id)})`;
/**
 * ARC-09-C339 — writes the state of the ONE version that is in the state it comes from. All versions of an article have its number, so the first row for a number was
 * any of them: an outdated one was retired, and the published one stayed.
 */
async function toState(client, asked, from, to) {
    const refused = (why) => new ServiceNowError(`${why} Nothing was written.`, 'INVALID_REQUEST');
    const given = String(asked).trim();
    if (given.includes('^'))
        throw refused(`"${given}" is no number of an article.`);
    const fields = 'sys_id,number,version,workflow_state';
    const one = SYS_ID.test(given) ? await client.getRecord('kb_knowledge', given, fields, 'all') : undefined;
    const number = one ? textOf(one.number) : given;
    const page = number ? await client.queryRecords({ table: 'kb_knowledge', query: `number=${inQuery(number)}`, displayValue: 'all', orderBy: '-sys_updated_on', limit: 100, fields }) : undefined;
    const versions = (page?.records ?? [one]).filter((article) => textOf(article.number).toLowerCase() === number.toLowerCase());
    if (page && versions.length === 0)
        throw nothingCame(page, `There is no article "${number}" that this account can see. Nothing was written.`);
    const list = versions.slice(0, 10).map(named).join('; ');
    if (page?.rows_left_out) {
        throw new ServiceNowError(`${number} has ${page.total} versions and this account is shown ${page.count}: ${list}. Which one is ${from} is not certain. Nothing was written.`, 'INSUFFICIENT_PRIVILEGES');
    }
    const right = (one ? [one] : versions).filter((article) => textOf(article.workflow_state) === from);
    if (one && right.length === 0)
        throw refused(`Version ${named(one)} of ${number} is not ${from}. The article has: ${list}.`);
    if (right.length !== 1)
        throw refused(`${number} has ${right.length || 'no'} version(s) in the state ${from}: ${list}.${right.length > 1 ? ' Pass the sys_id of the one you mean.' : ''}`);
    if (to === 'retired') {
        // "You can only retire an article, which has no checked out version" (`retire-versioned-article.md`): the form does not even show the button.
        const open = versions.filter((article) => !CLOSED.includes(textOf(article.workflow_state)));
        if (open.length > 0)
            throw refused(`${number} has an open version: ${open.map(named).join('; ')}. An article is retired when no version is checked out: publish that one or delete it, then retire.`);
    }
    const result = await client.updateRecord('kb_knowledge', textOf(right[0].sys_id), { workflow_state: to });
    const kept = textOf(result.workflow_state);
    // On the form the version that was published before becomes Outdated (`knowledge-article-states.md:59`); no page says whether a write of the state does that.
    let beside = '';
    if (to === 'published' && versions.some((article) => textOf(article.workflow_state) === 'published')) {
        try {
            const again = await client.queryRecords({ table: 'kb_knowledge', query: `number=${number}^workflow_state=published`, displayValue: 'all', limit: 100, fields });
            const old = again.records.filter((article) => textOf(article.sys_id) !== textOf(right[0].sys_id) && textOf(article.workflow_state) === 'published');
            if (old.length > 0)
                beside = ` Still published beside it: ${old.map(named).join('; ')}. Set that to outdated, or readers find two.`;
        }
        catch (e) {
            if (!(e instanceof ServiceNowError))
                throw e;
            beside = ` Whether the version that was published before is outdated now could not be read (${e.code}).`;
        }
    }
    return { ...result, summary: kept && kept !== to ? `The instance took the change and kept the state ${kept}: ${number}, version ${named(right[0])}, is not ${to}.`
            : `${to === 'retired' ? 'Retired' : 'Published'} ${number}, version ${named(right[0]).replace(`(${from}, `, '(')}. The ${to === 'retired' ? 'retirement' : 'approval'} workflow of the knowledge base was not started.${beside}` };
}
export function knowledgeToolManifest() {
    return [
        {
            name: 'snow_kb_knowledge_bases_index',
            description: 'List all knowledge bases available in the instance',
            inputSchema: {
                type: 'object',
                properties: {
                    limit: { type: 'number', description: 'Max results (default: 20)' },
                },
                required: [],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_kb_knowledge_query',
            description: 'Search knowledge base articles by keyword',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Search keywords or phrase' },
                    limit: { type: 'number', description: 'Max articles (default: 10)' },
                    knowledge_base: { type: 'string', description: 'Optional: filter by knowledge base sys_id or name' },
                },
                required: ['query'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_kb_knowledge_article_read',
            description: 'Get the full content of a knowledge article: by number the published version, with the other versions listed beside it; by sys_id that version',
            inputSchema: {
                type: 'object',
                properties: {
                    number_or_sysid: { type: 'string', description: 'Article number (KB...) or sys_id' },
                },
                required: ['number_or_sysid'],
            },
            gate: 'none',
            mutates: false,
        },
        {
            name: 'snow_kb_knowledge_article_add',
            description: 'Create a new knowledge article (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    short_description: { type: 'string', description: 'Article title' },
                    text: { type: 'string', description: 'Article body (HTML or plain text)' },
                    knowledge_base_sys_id: { type: 'string', description: 'sys_id of the target knowledge base' },
                    category: { type: 'string', description: 'Article category' },
                },
                required: ['short_description', 'text', 'knowledge_base_sys_id'],
            },
            gate: 'write',
            mutates: true,
            table: 'kb_knowledge',
        },
        {
            name: 'snow_kb_knowledge_article_modify',
            description: 'Update a knowledge article (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'System ID of the article' },
                    fields: { type: 'object', description: 'Key-value pairs to update (e.g., {"text": "...updated content..."})' },
                },
                required: ['sys_id', 'fields'],
            },
            gate: 'write',
            mutates: true,
            table: 'kb_knowledge',
        },
        {
            name: 'snow_kb_knowledge_article_publish',
            description: 'Publish the draft of a knowledge article, by its number or the sys_id of that version. The state is written directly: the approval workflow of the knowledge base is not started (requires WRITE_ENABLED=true)',
            inputSchema: {
                type: 'object',
                properties: {
                    sys_id: { type: 'string', description: 'The sys_id of the draft, or the article number (KB...) when it has one draft' },
                },
                required: ['sys_id'],
            },
            gate: 'write',
            mutates: true,
            table: 'kb_knowledge',
        },
        {
            name: 'snow_kb_knowledge_article_retire',
            description: '[Write] Retire the published version of a knowledge article. Refused while a version is open (a draft, or one in review), as on the form. The state is written directly: the retirement workflow of the knowledge base is not started',
            inputSchema: {
                type: 'object',
                properties: {
                    article_id: { type: 'string', description: 'Article number (KB...) or sys_id' },
                },
                required: ['article_id'],
            },
            gate: 'write',
            mutates: true,
            table: 'kb_knowledge',
        },
    ];
}
export async function dispatchKnowledgeAction(client, name, args) {
    switch (name) {
        case 'snow_kb_knowledge_bases_index': {
            const resp = await client.queryRecords({ table: 'kb_knowledge_base', query: 'active=true', limit: args.limit || 20, fields: 'sys_id,title,description,owner,workflow_state' });
            return listAnswer(resp, 'knowledge_bases');
        }
        case 'snow_kb_knowledge_query': {
            if (!args.query)
                throw new ServiceNowError('query is required', 'INVALID_REQUEST');
            const words = wordsIn(args.query, ['short_description', 'text'])
                + (args.knowledge_base ? `^${SYS_ID.test(args.knowledge_base) ? `kb_knowledge_base=${args.knowledge_base}` : `kb_knowledge_base.title=${inQuery(args.knowledge_base)}`}` : '');
            const resp = await client.queryRecords({ table: 'kb_knowledge', query: `${words}^workflow_state=published`, limit: args.limit || 10, fields: 'sys_id,number,short_description,workflow_state,kb_knowledge_base,view_count' });
            // Before the others are counted: in a knowledge base that nobody has, "0 in other states" read as "not even a draft".
            await nameOrNone(client, resp, args.knowledge_base, KNOWLEDGE_BASE);
            // An article that is a draft or retired is no "there is none".
            const others = resp.count === 0 && !resp.rows_left_out ? await countBeside(client, 'kb_knowledge', `${words}^workflow_state!=published`) : undefined;
            return listAnswer(resp, 'articles', { shown: 'published articles only, with every word of the search', ...(others === undefined ? {} : { in_other_states: others }) });
        }
        case 'snow_kb_knowledge_article_read': {
            if (!args.number_or_sysid)
                throw new ServiceNowError('number_or_sysid is required', 'INVALID_REQUEST');
            if (SYS_ID.test(args.number_or_sysid))
                return await client.getRecord('kb_knowledge', args.number_or_sysid);
            return await publishedArticle(client, String(args.number_or_sysid).trim());
        }
        case 'snow_kb_knowledge_article_add': {
            requireWrite();
            if (args.knowledge_base_sys_id)
                onlySysId(args.knowledge_base_sys_id, 'knowledge_base_sys_id', 'Nothing was sent.');
            if (!args.short_description || !args.text || !args.knowledge_base_sys_id)
                throw new ServiceNowError('short_description, text, and knowledge_base_sys_id are required', 'INVALID_REQUEST');
            const result = await client.createRecord('kb_knowledge', {
                short_description: args.short_description,
                text: args.text,
                kb_knowledge_base: args.knowledge_base_sys_id,
                category: args.category,
                workflow_state: 'draft',
            });
            return { ...result, summary: `Created knowledge article ${result.number || result.sys_id}` };
        }
        case 'snow_kb_knowledge_article_modify': {
            requireWrite();
            if (!args.sys_id || !args.fields)
                throw new ServiceNowError('sys_id and fields are required', 'INVALID_REQUEST');
            const result = await client.updateRecord('kb_knowledge', args.sys_id, args.fields);
            return { ...result, summary: `Updated knowledge article ${args.sys_id}` };
        }
        case 'snow_kb_knowledge_article_publish': {
            requireWrite();
            if (!args.sys_id)
                throw new ServiceNowError('sys_id is required', 'INVALID_REQUEST');
            return await toState(client, args.sys_id, 'draft', 'published');
        }
        case 'snow_kb_knowledge_article_retire': {
            requireWrite();
            if (!args.article_id)
                throw new ServiceNowError('article_id is required', 'INVALID_REQUEST');
            return await toState(client, args.article_id, 'published', 'retired');
        }
        default:
            return null;
    }
}
