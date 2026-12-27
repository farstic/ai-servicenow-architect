// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/** ARC-09-C343: scripts/read-table-facts.mjs against a made-up instance: what it finds, what it reads, what it writes. */
import { existsSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ErrorCodeName } from '../../src/errors/codes.js';
import { ServiceNowError } from '../../src/utils/errors.js';
import { termsOf } from '../helpers/tool-harness.js';

type Row = Record<string, unknown>;
interface Asked { table: string; query?: string; fields: string; limit: number; offset?: number; orderBy?: string; retries?: number }
const SCRIPT = new URL('../../scripts/read-table-facts.mjs', import.meta.url);
/** Plain JavaScript, so without types. Before it was written, each case failed at its own assertion. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let script: any;
beforeAll(async () => { script = existsSync(SCRIPT) ? await import(SCRIPT.href) : {}; });

describe('missing(needs, facts)', () => {
  const string = { type: 'string' };
  const facts = {
    not_there: ['sn_gone', 'sn_made_up_name', 'gone'], not_readable: ['sys_user', 'sn_hidden'], scopes: ['sn_made'],
    tables: {
      task: { columns: { number: string, state: string, assigned_to: { type: 'reference', reference: 'sys_user' } }, choices: { state: { 1: {}, 3: {} } } },
      incident: { parent: 'task', columns: { state: string, problem_id: { type: 'reference', reference: 'problem' } }, choices: { state: { 6: {}, 8: { inactive: true } } } },
      problem: { parent: 'task', columns: { fix_notes: string, gone: { type: 'reference', reference: 'sn_gone' } }, choices: {} },
    },
  };
  it.each([
    ['a column of the table', { incident: { read: { state: [] } } }, [], []],
    ['a column of a parent', { incident: { read: { number: [] } } }, [], []],
    ['a column that is not there', { incident: { filter: { nubmer: [] } } }, ['t: filter incident.nubmer: no column nubmer'], []],
    ['a dot-walk through a reference, to a column of a parent', { incident: { filter: { 'problem_id.number': [] } } }, [], []],
    ['a dot-walk to a column that is not there', { incident: { filter: { 'problem_id.nubmer': [] } } }, ['t: filter incident.problem_id.nubmer: no column nubmer'], []],
    ['a dot-walk through a column that is no reference', { incident: { filter: { 'number.name': [] } } }, ['t: filter incident.number.name: task.number is no reference'], []],
    ['a dot-walk to a table that is not there', { problem: { read: { 'gone.name': [] } } }, ['t: read problem.gone.name: no table sn_gone (its product is not active)'], []],
    ['a dot-walk to a table that could not be read', { incident: { filter: { 'assigned_to.name': [] } } }, [], ['t: filter incident.assigned_to.name: sys_user could not be read']],
    ['a choice, of the parent when the table has none', { incident: { write: { state: ['6'] } }, problem: { write: { state: ['3'] } } }, [], []],
    ['a choice of the parent when the table has its own', { incident: { write: { state: ['3'] } } }, ['t: write incident.state: no choice 3 (6, 8)'], []],
    ['a choice at the end of a dot-walk', { incident: { filter: { 'problem_id.state': ['3', '9'] } } }, ['t: filter incident.problem_id.state: no choice 9 (1, 3)'], []],
    ['an inactive choice, which a filter may name', { incident: { write: { state: ['8'] }, filter: { state: ['8'] } } }, ['t: write incident.state: choice 8 is inactive'], []],
    ['a value of a column without choices', { incident: { write: { number: ['INC1'] } } }, [], []],
    ['a table that is not there, once: its scope is not there either', { sn_gone: { read: { a: [], b: [] } } }, ['t: no table sn_gone (its product is not active)'], []],
    ['a table that is not there while its scope is', { sn_made_up_name: {} }, ['t: no table sn_made_up_name (a wrong name: its scope sn_made is there)'], []],
    ['a table without a scope in its name', { gone: {} }, ['t: no table gone (not there, or its product is not active)'], []],
    ['a table that could not be read, once: not known, and not missing', { sn_hidden: { read: { a: [], b: [] } } }, [], ['t: sn_hidden could not be read']],
    ['a tool without a table', 'asks the instance nothing', [], []],
  ])('%s', (_what, uses, missing, notKnown) => {
    expect(script.missing?.({ t: uses }, facts)).toEqual({ missing, not_known: notKnown });
  });

  it('an absence that is accepted by its name is told, and not as missing; the one beside it stays', () => {
    const uses = { t: { sn_gone: {}, sn_made_up_name: {} }, u: { problem: { read: { 'gone.name': [] } } } };
    expect(script.missing?.(uses, facts, ['sn_gone'])).toEqual({ missing: ['t: no table sn_made_up_name (a wrong name: its scope sn_made is there)'],
      not_known: ['t: no table sn_gone (its product is not active)', 'u: read problem.gone.name: no table sn_gone (its product is not active)'] });
  });

  it('scopes that this account was not shown prove nothing', () => {
    expect(script.missing?.({ t: { sn_gone: {} } }, { ...facts, scopes: null }).missing).toEqual(['t: no table sn_gone (not there, or its product is not active)']);
  });

  it('what is not there is printed by prefix, with the reason', () => {
    expect(script.absences?.({ ...facts, not_there: ['sn_gone_a', 'sn_made_up_name', 'gone_a', 'gone_b', 'sn_gone_b'] })).toEqual([
      'sn_gone (its product is not active): sn_gone_a, sn_gone_b',
      'sn_made (a wrong name: its scope sn_made is there): sn_made_up_name',
      'gone (not there, or its product is not active): gone_a, gone_b',
    ]);
  });
});

// Every row names the instance, a person, an address and a record, wherever a row can.
const ID = 'a'.repeat(32);
const link = (value: string): Row => ({ link: `https://dev1.service-now.com/api/now/table/x/${ID}`, value });
const column = (name: string, element: string, type = 'string', reference = ''): Row => ({
  name, element, internal_type: link(type), max_length: '40', reference: reference ? link(reference) : '', sys_id: ID, sys_created_by: 'ruth+made_up',
});
const choice = (name: string, element: string, value: string, label: string, more: Row = {}): Row => (
  { name, element, value, label, inactive: 'false', language: 'en', sys_id: ID, sys_created_by: 'ruth+made_up', ...more });
const ROWS: Record<string, Row[]> = {
  sys_properties: [{ name: 'glide.war', value: 'glide-made-up__patch1.zip', sys_id: ID }],
  sys_db_object: [['incident', 'task'], ['task', ''], ['sys_user', 'people'], ['people', ''], ['sn_hidden', '']].map(([name, parent]) => (
    { name, 'super_class.name': parent, sys_id: ID })),
  sys_dictionary: [
    column('incident', '', 'collection'), column('incident', 'caller_id', 'reference', 'sys_user'), column('incident', 'u_big_deal'), column('incident', 'x_big_deal'),
    column('task', '', 'collection'), column('task', 'state', 'integer'), column('sys_user', '', 'collection'), column('sys_user', 'name'),
    column('people', '', 'collection'),
  ],
  sys_choice: [
    choice('incident', 'state', '6', 'Resolved'), choice('incident', 'state', '6', 'Erledigt', { language: 'de' }),
    choice('incident', 'state', '6', 'Resolved', { inactive: 'true' }), choice('incident', 'state', '7', 'Closed', { inactive: 'true' }),
    choice('incident', 'state', '7', 'Closed'), choice('incident', 'state', '8', 'Old', { inactive: 'true' }),
    choice('incident', 'u_big_deal', '1', 'One'), choice('task', 'state', ID, 'By id'), choice('task', 'state', '1', 'See https://x.example.com'),
    choice('task', 'state', '2', 'Ask Ruth+Made_up'), choice('task', 'state', '3', 'ruth@example.com'), choice('task', 'state', '4', 'Only on DEV1'),
  ],
  sys_ui_action: [{ sys_id: ID }, { sys_id: ID }],
  sys_scope: [['sn_hidden', 'true'], ['sn_off', 'false'], ['x_acme', 'true']].map(([scope, active]) => ({ scope, active, name: 'Acme', sys_id: ID })),
};
const NEEDS = { t: { incident: { filter: { 'caller_id.name': [], state: ['6'] } }, sn_gone: {}, sn_hidden: { read: { a: [] } } }, other: 'asks the instance nothing' };

interface Ways { refuse?: Record<string, ErrorCodeName>; hidden?: (table: string, row: Row) => boolean; noTotal?: boolean;
  /** What the aggregate of a table answers: a count for a query, or groups for a column. */
  count?: (table: string, query: string) => number; groups?: (table: string, column: string) => unknown }
/** An instance that reads and counts. A hidden row leaves a page after the page was cut, as an access rule does it. */
function instance(rows: Record<string, Row[]>, { refuse = {}, hidden = () => false, noTotal = false, count = () => 0, groups = () => [] }: Ways = {}) {
  const asked: Asked[] = [];
  const figures: string[] = [];
  const figure = <T>(table: string, what: string, answer: () => T): T => {
    figures.push(`${table} ${what}`);
    if (refuse[`count ${table}`]) throw new ServiceNowError('refused', refuse[`count ${table}`]!);
    return answer();
  };
  return { asked, figures,
    countRecords: async (table: string, query = '') => figure(table, query, () => count(table, query)),
    runAggregateQuery: async (table: string, { groupBy = '' }: { groupBy?: string }) => figure(table, `by ${groupBy}`, () => groups(table, groupBy)),
    queryRecords: async (p: Asked) => {
    asked.push(p);
    const code = refuse[p.table];
    if (code) throw new ServiceNowError('refused', code);
    const found = (rows[p.table] ?? []).filter((r) => termsOf(p.query).every((t) => t.values.length === 0 || t.values.includes(String(r[t.column]))));
    const page = found.slice(p.offset ?? 0, (p.offset ?? 0) + p.limit).filter((r) => !hidden(p.table, r));
    const records = page.map((r) => Object.fromEntries(p.fields.split(',').map((f) => [f, r[f] ?? ''])));
    return { count: records.length, records, total: noTotal ? null : found.length };
  } };
}

describe('readFacts(client, needs, second)', () => {
  it('reads the tables of the needs, their parents and the tables behind a dot-walk; "not there" is not "not shown"', async () => {
    const facts = await script.readFacts?.(instance(ROWS), NEEDS);
    expect(facts?.tables).toEqual({
      incident: { parent: 'task', columns: { caller_id: { type: 'reference', length: 40, reference: 'sys_user' } },
        choices: { state: { 6: { label: 'Resolved' }, 7: { label: 'Closed' }, 8: { label: 'Old', inactive: true } } } },
      task: { columns: { state: { type: 'integer', length: 40 } }, choices: { state: expect.objectContaining({ 4: { label: 'Only on DEV1' } }) } },
      sys_user: { parent: 'people', columns: { name: { type: 'string', length: 40 } }, choices: {} },
      people: { columns: {}, choices: {} },
    });
    expect(facts).toMatchObject({ release: 'glide-made-up__patch1.zip', not_readable: ['sn_hidden'], answers: { second_account: 'not asked' } });
    expect(facts?.not_there).toEqual(['sn_gone', ...script.ALSO]);
  });

  it('of what is not there it asks for the scopes in the names, and keeps those that are there and active', async () => {
    const client = instance({ ...ROWS, sys_scope: [...ROWS.sys_scope!, { scope: 'sn_made_up', active: 'true' }] });
    const facts = await script.readFacts?.(client, { t: { sn_made_up_name: {}, sn_off_table: {}, sn_gone: {}, incident: {} } });
    expect(client.asked.filter((p) => p.table === 'sys_scope').map((p) => [p.query, p.fields])).toEqual([['scopeINsn_made,sn_made_up,sn_off', 'scope,active']]);
    expect(facts?.scopes).toEqual(['sn_made_up']);
  });

  it('scopes that are hidden are not known, and nothing is asked for when every table is there', async () => {
    const hidden = await script.readFacts?.(instance(ROWS, { hidden: (table) => table === 'sys_scope' }), { t: { sn_hidden_table: {} } });
    expect(hidden?.scopes).toBeNull();
    const client = instance(ROWS);
    expect((await script.readFacts?.(client, { t: { incident: {} } }))?.scopes).toEqual([]);
    expect(client.asked.map((p) => p.table)).not.toContain('sys_scope');
  });

  it('counts what no page says: a journal in a filter, a group by a name that no table has, and what names a run of the reconciliation', async () => {
    const ran = [column('samp_license_metric_result', '', 'collection'), column('samp_license_metric_result', 'product_result', 'reference', 'samp_product_result'),
      column('samp_license_metric_result', 'u_private', 'reference', 'sys_user'), column('samp_license_metric_result', 'units')];
    const client = instance({ ...ROWS, sys_db_object: [...ROWS.sys_db_object!, { name: 'samp_license_metric_result', 'super_class.name': '' }],
      sys_dictionary: [...ROWS.sys_dictionary!, ...ran] }, {
      count: (table, query) => (table === 'incident' ? (query === 'work_notesISEMPTY^work_notesISNOTEMPTY' ? 0 : 60) : 40),
      groups: (table, by) => (table === 'incident' ? { stats: { count: '60' } } : Array.from({ length: 3 }, () => ({ stats: { count: '1' }, groupby_fields: [{ field: by, value: ID }] }))),
    });
    const facts = await script.readFacts?.(client, NEEDS);
    expect(facts?.answers.counted).toEqual({
      'incident': 60, 'incident work_notesLIKEa': 60, 'incident work_notesISEMPTY^work_notesISNOTEMPTY': 0, 'incident work_notesISEMPTY': 60,
      'incident by snowarch_no_such_column': 'one figure, no groups',
      'samp_license_metric_result': 40, 'samp_license_metric_result by product_result': '3 group(s)',
    });
    expect(client.figures.join()).not.toContain('u_private');
  });

  it('a count that the instance refuses is noted as its code; a refused sign-in ends the reading', async () => {
    const refused = await script.readFacts?.(instance(ROWS, { refuse: { 'count incident': 'INVALID_REQUEST' } }), NEEDS);
    expect(refused?.answers.counted).toMatchObject({ incident: 'INVALID_REQUEST', 'incident by snowarch_no_such_column': 'INVALID_REQUEST' });
    await expect(Promise.resolve(script.readFacts?.(instance(ROWS, { refuse: { 'count incident': 'AUTHENTICATION_FAILED' } }), NEEDS)))
      .rejects.toMatchObject({ code: 'AUTHENTICATION_FAILED' });
  });

  it('asks in pages of 1,000 in one order, goes on after a page that an access rule shortened, and sends no query that is too long', async () => {
    const wide = Array.from({ length: 2300 }, (_, i) => column('task', `c${i}`));
    const client = instance({ ...ROWS, sys_dictionary: [...ROWS.sys_dictionary!, ...wide] }, { hidden: (_table, row) => row.element === 'c5' });
    const names = Array.from({ length: 300 }, (_, i) => `sn_made_up_table_number_${i}`);
    const facts = await script.readFacts?.(client, { t: { task: {}, ...Object.fromEntries(names.map((n) => [n, {}])) } });
    expect(Object.keys(facts?.tables.task.columns ?? {})).toHaveLength(2300);
    expect(facts?.answers.read.sys_dictionary).toEqual({ rows: 2301, total: 2302 });
    expect(facts?.not_there).toEqual(expect.arrayContaining(names));
    expect(client.asked.filter((p) => p.offset !== undefined && (p.limit !== 1000 || p.orderBy !== 'name,sys_id'))).toEqual([]);
    expect(Math.max(...client.asked.map((p) => (p.query ?? '').length))).toBeLessThan(4096);
  });

  it('does not call a table absent that the list of tables hides', async () => {
    const facts = await script.readFacts?.(instance(ROWS, { hidden: (table) => table === 'sys_db_object' }), { t: { incident: {} } });
    expect([facts?.not_there, facts?.not_readable]).toEqual([[], ['incident', ...script.ALSO]]);
  });

  it.each([
    ['a refused sign-in', { refuse: { sys_properties: 'AUTHENTICATION_FAILED' } }, {}, 'refused', [1, 0]],
    ['a refused sign-in while it counts', { refuse: { sys_dictionary: 'AUTHENTICATION_FAILED' } }, {}, 'refused', [2, 0]],
    ['a refused sign-in of the second account, before the long reading', {}, { refuse: { sys_dictionary: 'AUTHENTICATION_FAILED' } }, 'refused', [9, 1]],
    ['a table that this account may not read', { refuse: { sys_choice: 'INSUFFICIENT_PRIVILEGES' } }, {}, 'refused', [12, 8]],
    ['an answer without a total', { noTotal: true }, {}, 'the answer for sys_db_object has no X-Total-Count', [10, 8]],
  ] as Array<[string, Ways, Ways, string, number[]]>)('ends with %s, at once', async (_what, one, two, message, requests) => {
    const [first, second] = [instance(ROWS, one), instance(ROWS, two)];
    expect(await Promise.resolve(script.readFacts?.(first, NEEDS, second)).catch((e: Error) => e.message)).toBe(message);
    expect([first.asked.length, second.asked.length]).toEqual(requests);
  });

  it('notes what a second account is told: a refusal, no answer, or fewer rows than the total', async () => {
    const second = instance(ROWS, { refuse: { sys_dictionary: 'INSUFFICIENT_PRIVILEGES', syslog: 'CONNECTION_TIMEOUT' }, hidden: (table) => table === 'sys_ui_action' });
    const facts = await script.readFacts?.(instance(ROWS), NEEDS, second);
    expect(facts?.answers.first_account).toMatchObject({ sys_dictionary: { asked: 100, rows: 9, total: 9 }, sys_ui_action: { asked: 100, rows: 2, total: 2 } });
    expect(facts?.answers.second_account).toMatchObject({ sys_dictionary: 'INSUFFICIENT_PRIVILEGES', syslog: 'CONNECTION_TIMEOUT', sys_ui_action: { asked: 100, rows: 0, total: 2 } });
    // Whether an ordinary account can look up a choice and the parent of a class: the tools that set a state by its label stand on both.
    expect(facts?.answers.second_account).toMatchObject({ sys_choice: { asked: 100 }, sys_db_object: { asked: 100 } });
  });
});

it('the file names no instance, account, address or record, and keeps the rest', async () => {
  const facts = await script.readFacts?.(instance(ROWS), NEEDS);
  // A name is left out as a word: `caller` takes nothing from `caller_id`.
  const text: string = script.textOf?.(facts, ['dev1', 'ruth+made_up', 'caller']) ?? '{}';
  expect(JSON.parse(text).tables?.task.choices.state).toEqual(Object.fromEntries([1, 2, 3, 4].map((n) => [n, { label: '(left out)' }])));
  expect(text).toMatch(/^ {2}"incident": .*"Resolved".*"caller_id":/m);
  expect(text).not.toMatch(/dev1|service-now|ruth|@|:\/\/|[0-9a-f]{32}|big_deal/i);
});

it.each([
  ['a developer instance', [{ label: 'x', environment: 'pdi', url: 'u' }], null],
  ['two accounts of one', [{ label: 'x', environment: 'pdi', url: 'u' }, { label: 'y', environment: 'pdi', url: 'u' }], null],
  ['no development instance of a company', [{ label: 'x', environment: 'dev', url: 'u' }], '"x" is stored as dev: only a developer instance (pdi) is read'],
  ['no two instances', [{ label: 'x', environment: 'pdi', url: 'u' }, { label: 'y', environment: 'pdi', url: 'v' }], 'the two labels are two instances: the second is another account of the first'],
])('which instance is read: %s', (_what, entries, why) => {
  expect(script.refusal?.(entries)).toBe(why);
});
