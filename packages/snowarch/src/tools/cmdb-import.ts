// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C340 — rows into the CMDB, through its identification and reconciliation.
 *
 * "Use this API instead of updating the CMDB directly" (`markdown/api-reference/rest-apis/c_IdentifyReconcileAPI.md:27`): a create on the table makes a
 * second CI of one that is there already, and passes by the rules that say which source may write which attribute.
 */
import type { ServiceNowClient } from '../servicenow/client.js';
import { ServiceNowError, markMayBeDone } from '../utils/errors.js';
import { textOf } from '../utils/record-values.js';
import { tableChain } from './discovery.js';
import { Writes, listed, type Row } from './item-by-item.js';
import { SYS_ID } from './one-record.js';
import { choicesOf, shown, word } from './states.js';

const ROWS_AT_MOST = 50;
const NOTHING_SENT = 'Nothing was sent.';
const refused = (why: string): ServiceNowError => new ServiceNowError(`${why} ${NOTHING_SENT}`, 'INVALID_REQUEST');

/** What the engine did with a CI (`c_IdentifyReconcileAPI.md:1446-1458`). */
const DONE: Record<string, string> = {
  INSERT: 'created', UPDATE: 'updated', NO_CHANGE: 'unchanged',
  UPDATE_WITH_UPGRADE: 'updated, and its class changed',
  UPDATE_WITH_DOWNGRADE: 'updated, and its class changed',
  UPDATE_WITH_SWITCH: 'updated, and its class changed',
};

/**
 * Without these the engine may move a CI that is there to a more general class, or to another line of classes, because a row names that one: "a
 * potential loss of important data" (`markdown/servicenow-platform/configuration-management-database-cmdb/c_CIReclassification.md:84`).
 */
const KEEPS_ITS_CLASS = { updateWithoutDowngrade: true, updateWithoutSwitch: true };

/** Is this a class of configuration items? By the line of the table; by its name where this account may not read that. */
async function isClassOfCis(client: ServiceNowClient, table: string): Promise<{ yes: boolean; unread?: string }> {
  const { tables, problem } = await tableChain(client, table);
  if (tables.includes('cmdb_ci')) return { yes: true };
  return problem ? { yes: /^cmdb_ci_/i.test(table), unread: problem } : { yes: false };
}

/** The value of the source that was named. A list that cannot be read, or not to its end, decides nothing: then the instance does. */
async function sourceOf(client: ServiceNowClient, asked: unknown): Promise<string> {
  const { has, whole } = await choicesOf(client, ['cmdb_ci'], 'discovery_source', 1_000);
  const are = has.length > 0 ? ` This instance has ${listed(has.map(shown), 30)}.` : '';
  const given = String(asked ?? '').trim();
  if (!given) {
    throw refused('data_source is required for a class of configuration items: the instance weighs the sources of a CI against each other and has to know '
      + `which one these rows come from. It is a choice of discovery_source of cmdb_ci.${are}`);
  }
  const hit = has.find(({ value }) => value === given) ?? has.find(({ value, label }) => [word(value), word(label)].includes(word(given)));
  if (!hit && whole) throw refused(`"${given}" is no discovery source of this instance.${are}`);
  return hit?.value ?? given;
}

interface Item { operation?: unknown; sysId?: unknown; className?: unknown; inputIndices?: unknown; errors?: unknown; warnings?: unknown }

/** `MISSING_MATCHING_ATTRIBUTES: In payload missing …`, for each entry of a list of the answer. */
const saidOf = (list: unknown): string[] => (Array.isArray(list) ? list : [])
  .map((one: { error?: unknown; message?: unknown } | null) => [textOf(one?.error), textOf(one?.message)].filter(Boolean).join(': ')).filter(Boolean);

/** Why a row is not known to be a CI now, or nothing. */
function notThere(item: Item | undefined, dryRun: boolean): ServiceNowError | undefined {
  if (!item && dryRun) return new ServiceNowError('The answer does not speak of this row.', 'REQUEST_FAILED');
  if (!item) return markMayBeDone(new ServiceNowError('The answer does not speak of this row.', 'REQUEST_FAILED'));
  const operation = textOf(item.operation);
  const errors = saidOf(item.errors);
  // A simulation makes no CI, so a new one has no sys_id there (`markdown/api-reference/server-api-reference/IdentificationEngineScopedAPI.md:6374`).
  const done = operation in DONE && (SYS_ID.test(textOf(item.sysId)) || (dryRun && operation === 'INSERT'));
  if (done && errors.length === 0) return undefined;
  // Beside the operations of CIs the page has INSERT_AS_INCOMPLETE and INSERT_AS_PARTIAL: the row stands in a table of its own then, and no CI is there.
  const aside = /_AS_(INCOMPLETE|PARTIAL)$/.test(operation) ? dryRun ? 'It would NOT come into the CMDB: the instance would put the row aside. ' : 'It is NOT in the CMDB: the instance has put the row aside. ' : '';
  const why = [...errors, ...saidOf(item.warnings)].join(' ') || `The engine answers ${operation || 'without an operation'}, and names no CI.`;
  const error = new ServiceNowError(`${aside}${why}`, 'INSTANCE_REFUSED');
  // An operation that was done with an error beside it: nobody here knows how much of it was.
  return done && !dryRun ? markMayBeDone(error) : error;
}

/** The classes that these CIs have now, or why that is not known. The rows are written by then, so a refusal here must not hide what became of them. */
async function classesOf(client: ServiceNowClient, ids: string[]): Promise<{ classes: Map<string, string>; unread?: string }> {
  if (ids.length === 0) return { classes: new Map() };
  try {
    const { records } = await client.queryRecords({ table: 'cmdb_ci', query: `sys_idIN${ids.join(',')}`, fields: 'sys_id,sys_class_name', limit: ids.length });
    const classes = new Map(records.map(({ sys_id, sys_class_name }) => [textOf(sys_id), textOf(sys_class_name)]));
    return { classes, ...(ids.every((id) => classes.get(id)) ? {} : { unread: 'some of them did not come' }) };
  } catch (e) {
    if (!(e instanceof ServiceNowError)) throw e;
    return { classes: new Map(), unread: e.code };
  }
}

/** All rows with one request, and what the engine says of each. */
async function throughTheEngine(client: ServiceNowClient, table: string, rows: Row[], source: string, dryRun: boolean): Promise<Row> {
  const answer = await client.identifyAndReconcile(rows.map((values) => ({ className: table, values, settings: KEEPS_ITS_CLASS })), source, dryRun);
  const items = (Array.isArray(answer.items) ? answer.items : []) as Item[];
  const writes = new Writes();
  const counts: Record<string, number> = {};
  const results = rows.map((_, index): Row => {
    const item = items.find(({ inputIndices }) => Array.isArray(inputIndices) && inputIndices.map(Number).includes(index));
    const [operation, sysId, cls] = [textOf(item?.operation), textOf(item?.sysId), textOf(item?.className)];
    const row = { row: index + 1, ...(SYS_ID.test(sysId) ? { sys_id: sysId } : {}), ...(cls ? { class: cls } : {}), ...(operation ? { operation } : {}) };
    const error = notThere(item, dryRun);
    if (error) return { ...row, status: writes.fail(`row ${index + 1}`, error), code: error.code, error: error.message };
    const status = `${dryRun ? 'would be ' : ''}${DONE[operation]}`;
    counts[status] = (counts[status] ?? 0) + 1;
    return { ...row, status };
  });
  const there = results.filter(({ status, operation }) => status !== 'failed' && status !== 'not known' && operation !== 'INSERT');
  const { classes, unread } = await classesOf(client, [...new Set(there.map(({ sys_id: id }) => String(id)))]);
  const otherClass = there.flatMap(({ row, sys_id: id }) => {
    const has = classes.get(String(id));
    return has && has.toLowerCase() !== table.toLowerCase() ? [{ row, sys_id: id, asked_for: table, class: has }] : [];
  });
  const told = writes.told(rows.length);
  if (told.done === 0 && !dryRun) throw writes.nothingDone();
  const also = Array.isArray(answer.additionalCommittedItems) ? answer.additionalCommittedItems.length : 0;
  const what = Object.entries(counts).map(([status, n]) => `${n} ${status}`).join(', ') || (dryRun ? 'none would come into the CMDB' : 'none in the CMDB');
  return {
    summary: `${dryRun ? 'Nothing was written. This is what the instance would do. ' : ''}Of ${rows.length} row(s): ${what}.${writes.rest}`,
    ...told,
    ...(otherClass.length > 0 ? { other_class: otherClass, other_class_note: 'These CIs have another class than the rows name. This tool keeps it on purpose, because a CI that changes to '
      + 'a more general class loses data: change the class on the CI itself.' } : {}),
    ...(unread ? { classes_not_checked: `Whether the CIs have the class that the rows name could not be read (${unread}).` } : {}),
    ...(also > 0 ? { other_cis_written: also } : {}), data_source: source,
    note: 'The reconciliation rules decide which values of this source a CI takes over: read it to see them.', results,
  };
}

/** A table that holds no CIs: each row is a record, written with a request of its own. */
async function oneByOne(client: ServiceNowClient, table: string, rows: Row[], dryRun: boolean): Promise<Row> {
  if (dryRun) return { summary: `Nothing was written. ${rows.length} record(s) would be created in ${table}, each with a request of its own; only the write itself shows whether the instance takes them.` };
  const writes = new Writes();
  const results: Row[] = [];
  for (const [index, row] of rows.entries()) {
    results.push(await writes.one(`row ${index + 1}`, { row: index + 1 }, async () => ({ ...await client.createRecord(table, row), status: 'created' })));
  }
  return { ...writes.summed(rows.length, 'record(s) created'), results };
}

export async function importRows(client: ServiceNowClient, { table, data, data_source: source, dry_run: dry }: Record<string, unknown>): Promise<Row> {
  const [name, rows, dryRun] = [String(table), data as Row[], dry === true];
  if (rows.length > ROWS_AT_MOST) throw refused(`${rows.length} rows are more than the ${ROWS_AT_MOST} that one call takes: send them in parts.`);
  const empty = rows.flatMap((row, index) => (Object.keys(row).length > 0 ? [] : [`row ${index + 1}`]));
  if (empty.length > 0) throw refused(`Without a field and its value a row says nothing: ${listed(empty)}.`);
  const { yes, unread } = await isClassOfCis(client, name);
  const answer = yes ? await throughTheEngine(client, name, rows, await sourceOf(client, source), dryRun) : await oneByOne(client, name, rows, dryRun);
  const { summary, ...rest } = answer;
  return {
    summary, action: dryRun ? 'dry_run' : 'imported', table: name, total: rows.length, processed: dryRun ? 0 : rows.length - Number(rest.not_tried ?? 0),
    way: yes ? 'identification and reconciliation' : 'the Table API, record by record',
    ...(unread && !yes ? { not_checked: `Whether ${name} is a class of configuration items is not known (${unread}). If it is one, its rows belong through identification and reconciliation.` } : {}),
    ...rest,
  };
}
