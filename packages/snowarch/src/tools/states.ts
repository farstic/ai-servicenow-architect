// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C337: a state is the state of that class.
 *
 * A state is stored as a number, and each class has numbers of its own: 3 is Closed for a change, On Hold for an
 * incident, and nothing at all for a problem. A tool takes its number from the table below, which holds what a page
 * of the documentation prints, or else from the choice list of the instance, by the label. What it says afterwards
 * it reads from the record: a state model or a rule can put a record back, and the write is answered with 200 all
 * the same.
 */
import { inQuery } from '../utils/query-value.js';
import type { ServiceNowClient } from '../servicenow/client.js';
import type { ServiceNowRecord } from '../servicenow/types.js';
import { ServiceNowError } from '../utils/errors.js';
import { plain } from './atf-author.js';
import { tableChain, type Chain } from './discovery.js';

/** The states whose numbers a page prints, by class and label. No other number stands here. */
export const STATES = {
  // markdown/it-service-management/change-management/state-model-activate-tasks.md:29-38
  change_request: {
    New: '-5', Assess: '-4', Authorize: '-3', Scheduled: '-2', Implement: '-1', Review: '0', Closed: '3',
    Canceled: '4',
  },
  // markdown/it-service-management/service-operations-workspace/customize-first-level-cards.md:196-200,
  // markdown/it-service-management/problem-management/map-problem-state.md:40-43
  problem: {
    New: '101', Assess: '102', 'Root Cause Analysis': '103', 'Fix in Progress': '104', Resolved: '106',
    Closed: '107',
  },
  // markdown/api-reference/rest-apis/case-api.md:5468-5474
  sn_customerservice_case: { New: '1', Open: '10', 'Awaiting Info': '18', Resolved: '6', Closed: '3' },
  // markdown/api-reference/c_GlideFormAPI.md:1481
  incident: { New: '1', 'In Progress': '2', 'On Hold': '3', Resolved: '6', Closed: '7', Canceled: '8' },
  // markdown/it-business-management/agile-development/components-installed-with-agile-2.0.md:424-431
  rm_story: {
    Draft: '-6', Ready: '1', 'Work in progress': '2', 'Ready for testing': '-7', Testing: '-8', Complete: '3',
  },
} as const;

/** `Awaiting Info`, `awaiting info` and `awaiting_info` are one word. */
export const word = (label: unknown): string => String(label).trim().toLowerCase().replace(/[\s_-]+/g, '_');

/** The two filter words that need no number. */
export const OPEN_OR_CLOSED = { open: 'active=true', closed: 'active=false' };

/** The filter words of a class: its labels, and `open` for all that is active, also where one state is called Open. */
export const stateWords = (states: Record<string, string>): Record<string, string> => ({
  ...Object.fromEntries(Object.entries(states).map(([label, value]) => [word(label), `state=${value}`])),
  open: OPEN_OR_CLOSED.open,
});

/**
 * A filter on a choice field. An instance stores a choice as a value of its own process, a number for the states
 * (`markdown/security-management/security-incident-response/setup-assistant-reference.md`), and answers a word that
 * no record holds with an empty list, which reads like "there is none" (ARC-09-C186). So a number passes, `words`
 * are the ones that have a meaning, and any other word is refused. `own` is what the caller can do instead.
 */
export function choiceFilter(field: string, asked: unknown, words: Record<string, string> = {},
  own = 'put a filter of your own in query'): string {
  const value = String(asked).trim();
  const known = Object.keys(words);
  const meant = known.find((w) => w === word(value));
  if (meant) return words[meant]!;
  if (/^-?\d+$/.test(value)) return `${field}=${value}`;
  throw new ServiceNowError(`${field} "${value}" cannot be used as a filter: pass `
    + `${known.length ? `${known.join(', ')} or ` : ''}the number that this instance stores for it, or ${own}.`,
  'INVALID_REQUEST');
}

/** A choice as the instance stores it, and as it calls it. */
export interface Choice { value: string; label: string }

/** A field of a record: `{ display_value, value }` when it was read with `all` (docs/PLATFORM-NOTES.md PN-24). */
export function choiceOf(field: unknown): Choice | undefined {
  const value = plain(field);
  if (!value) return undefined;
  return { value, label: String((field as { display_value?: unknown }).display_value || value) };
}

/** `18 (Awaiting Info)`, or the value alone where there is no label. */
export const shown = ({ value, label }: Choice): string => (label === value ? value : `${value} (${label})`);

/** The class of a record and the tables that it extends, nearest first. None when the class cannot be read. */
export async function classLine(client: ServiceNowClient, table: string, sysId: string): Promise<Chain> {
  const cls = plain((await client.getRecord(table, sysId, 'sys_class_name'))?.sys_class_name);
  return cls ? tableChain(client, cls) : { tables: [], problem: 'the class of the record could not be read' };
}

/**
 * ARC-09-C336 - the table to write a record in that was found through `parent`, a table it extends. "Fields on the parent
 * table also appear" in the child (`markdown/platform-administration/table-administration-and-data-management/r_GlobalDefaultFields.md`),
 * and not the other way round: the script of a scheduled job has no place in `sysauto`. The parent itself, where this
 * account may not read the class.
 */
export async function ownTable(client: ServiceNowClient, parent: string, sysId: string): Promise<string> {
  try {
    return plain((await client.getRecord(parent, sysId, 'sys_class_name'))?.sys_class_name) ?? parent;
  } catch (e) {
    if (e instanceof ServiceNowError && e.code === 'INSUFFICIENT_PRIVILEGES') return parent;
    throw e;
  }
}

/** A record that was read through `parent`, with the columns that only its own table has. */
export async function withOwnColumns(client: ServiceNowClient, parent: string, record: ServiceNowRecord): Promise<ServiceNowRecord> {
  const [own, sysId] = [plain(record?.sys_class_name), plain(record?.sys_id)];
  if (!own || !sysId || own === parent) return record;
  try {
    return await client.getRecord(own, sysId);
  } catch (e) {
    if (!(e instanceof ServiceNowError) || !['INSUFFICIENT_PRIVILEGES', 'NOT_FOUND'].includes(e.code)) throw e;
    return { ...record, note: `This is the record as ${parent} shows it: the columns that only ${own} has could not be read (${e.code}).` };
  }
}

/**
 * The choices of a field that this instance shows, those of the first of `tables` that has any. The columns are those of docs/PLATFORM-NOTES.md PN-25
 * and of `markdown/api-reference/server-api-reference/ChangeSuccessScopedAPI.md:8616-8619`. `whole`: they are all that it has. `why`: none came.
 */
export async function choicesOf(client: ServiceNowClient, tables: string[], field: string, limit = 100): Promise<{ has: Choice[]; whole: boolean; why: string }> {
  for (const table of new Set(tables)) {
    try {
      const { records, total } = await client.queryRecords({
        table: 'sys_choice', query: `name=${inQuery(table)}^element=${inQuery(field)}^language=en^inactive=false`,
        fields: 'value,label', limit,
      });
      if (records.length === 0) continue;
      return { has: records.map((r) => ({ value: plain(r.value) ?? '', label: plain(r.label) ?? '' })), whole: total != null && total <= records.length, why: '' };
    } catch (e) {
      if (!(e instanceof ServiceNowError) || e.code !== 'INSUFFICIENT_PRIVILEGES') throw e;
      return { has: [], whole: false, why: ` (${e.code})` };
    }
  }
  return { has: [], whole: false, why: ': the instance shows this account none' };
}

/**
 * The choice of this instance that has the label; a number is taken as it is. Without one single match it is refused before anything is written, with
 * what the instance has, and with the `way` to pass the number.
 */
export async function choiceByLabel(client: ServiceNowClient, tables: string[], field: string, asked: unknown,
  way: string, end = 'Nothing was changed.'): Promise<Choice> {
  const label = String(asked).trim();
  if (/^-?\d+$/.test(label)) return { value: label, label };
  return choiceAmong(await choicesOf(client, tables, field), tables, field, label, way, end);
}

function choiceAmong({ has, why }: Awaited<ReturnType<typeof choicesOf>>, tables: string[], field: string, label: string, way: string, end: string): Choice {
  const byLabel = has.filter((c) => word(c.label) === word(label));
  const hits = byLabel.length > 0 ? byLabel : has.filter((c) => c.value === label);
  // A choice can stand there once for each value of another field that it depends on: one stored value is one match.
  if (new Set(hits.map((c) => c.value)).size === 1) return hits[0]!;
  const of = tables[0] ?? 'this record';
  throw new ServiceNowError(`${has.length ? `This instance has no single ${field} "${label}" for ${of}. It has ${has.map(shown).join(', ')}.`
    : `The choices of ${field} for ${of} could not be read${why}, so it is not known which value stands for "${label}".`} ${way} ${end}`, 'INVALID_REQUEST');
}

/** The choices of a field that are switched off, in any of `tables`, and whether these are all. */
async function noLongerOffered(client: ServiceNowClient, tables: string[], field: string): Promise<{ has: Choice[]; whole: boolean }> {
  try {
    const { records, total } = await client.queryRecords({
      table: 'sys_choice', query: `nameIN${tables.map(inQuery).join(',')}^element=${inQuery(field)}^language=en^inactive=true`, fields: 'value,label', limit: 100,
    });
    return { has: records.map((r) => ({ value: plain(r.value) ?? '', label: plain(r.label) ?? '' })), whole: total != null && total <= records.length };
  } catch (e) {
    if (!(e instanceof ServiceNowError) || e.code !== 'INSUFFICIENT_PRIVILEGES') throw e;
    return { has: [], whole: false };
  }
}

/**
 * `choiceFilter` for a class whose numbers no page prints: a word is looked up in the choice list of this instance, by
 * its label or as the value that is stored (ARC-09-C346). It is refused only when the whole list is known and holds no such choice, also none that is no
 * longer offered: old records keep that one. Otherwise the word may be the stored value: it goes out as it was given, into `unsure` too, which the caller
 * hands to its query or tells with its figure.
 */
export async function filterByLabel(client: ServiceNowClient, table: string, field: string, asked: unknown, unsure: string[],
  way = 'Pass one of them.'): Promise<string> {
  const value = String(asked).trim();
  if (/^-?\d+$/.test(value)) return `${field}=${value}`;
  const { tables } = await tableChain(client, table);
  const choices = await choicesOf(client, tables, field);
  const isIt = (c: Choice): boolean => word(c.label) === word(value) || c.value === value;
  let { whole } = choices;
  if (whole && !choices.has.some(isIt)) {
    const closed = await noLongerOffered(client, tables, field);
    const values = new Set(closed.has.filter(isIt).map((c) => c.value));
    if (values.size === 1) return `${field}=${inQuery([...values][0]!)}`;
    whole = closed.whole;
  }
  if (choices.has.length === 0 || (!whole && !choices.has.some(isIt))) {
    const condition = `${field}=${inQuery(value)}`;
    unsure.push(condition);
    return condition;
  }
  return `${field}=${choiceAmong(choices, tables, field, value, way, NOTHING_READ).value}`;
}

export const NOTHING_READ = 'Nothing was read.';

/** What a tool has set, and how it says so: `did`, else the label, before `what` and the sys_id. */
interface SetState extends Choice { table: string; sysId: string; what: string; field?: string; did?: string }

/**
 * The answer of a tool that has set a state: the record, with the state that it holds now, and a sentence made from
 * that state. The write itself stays in the tool, where `tests/tools/mutates-audit.test.ts` looks for it. It is done
 * when this runs, so a state that cannot be read back is said and not thrown. `code` is why it could not be read:
 * after a refused sign-in a tool asks for nothing more.
 */
export async function tellState(client: ServiceNowClient, result: ServiceNowRecord, set: SetState):
Promise<{ answer: ServiceNowRecord & { summary: string }; code?: ServiceNowError['code'] }> {
  const { table, sysId, field = 'state', value, label, did = label } = set;
  const what = `${set.what} ${sysId}`;
  let now: Choice | undefined;
  let code: ServiceNowError['code'] | undefined;
  let nameless = false;
  try {
    const read = (await client.getRecord(table, sysId, field, 'all'))?.[field];
    now = choiceOf(read);
    // A number for which no choice stands comes back as its own label: the instance keeps it and does not know it.
    nameless = now !== undefined && typeof read === 'object' && now.label === now.value && /^-?\d+$/.test(now.value);
  } catch (e) {
    code = e instanceof ServiceNowError ? e.code : 'QUERY_FAILED';
  }
  now ??= choiceOf(result?.[field]);
  let summary = `Not confirmed: ${what}. ${shown(set)} was sent and the instance took the write, but its ${field} `
    + `could not be read back${code ? ` (${code})` : ''}.`;
  if (now) {
    summary = nameless ? `Not confirmed: ${what}. It stored ${now.value}, which this instance has no name for.`
      : now.value === value ? `${did} ${what}. The instance stored ${shown(now)}.`
        : `Not ${did.toLowerCase()}: ${what}. The instance stored ${shown(now)}, not ${label}.`;
  }
  return { answer: { ...result, ...(now ? { [field]: now.value } : {}), summary }, code };
}
