// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { newDb, refused, resetCicd, type CicdState, type FakeDb } from '../helpers/fake-cicd.js';
import { ServiceNowClient } from '../../src/servicenow/client.js';
import { runWithInstance, type InstanceRuntime } from '../../src/servicenow/context.js';
import { carryWarningsOnError, describeCutsOnError, resetColumnLimits } from '../../src/servicenow/stored-values.js';
import { routeToolInvocation } from '../../src/tools/index.js';
import { expandPreset } from '../../src/utils/permissions.js';
import type { ServiceNowError } from '../../src/utils/errors.js';
import { useLicensedSession } from '../helpers/licensed-session.js';

useLicensedSession();

/**
 * ARC-09-C336 — a write says what the instance stored, and not only what was sent.
 *
 * The Table API answers a write with the record. ARC-09-C93 read one loss out of it, a string that was cut. Two more
 * stand there: a column that is not in the answer, because the table has none of that name, and a column that holds
 * another value than the one that was sent. The instance here is a small one that keeps what it is given
 * (`helpers/fake-cicd.ts`); `store` is what it makes of a write.
 */
const cicd = vi.hoisted<CicdState>(() => ({ calls: [], progress: [], tables: {} }));
vi.mock('../../src/servicenow/http.js', async () => (await import('../helpers/fake-cicd.js')).fakeCicdModule(cicd));

const id = (c: string, n = 1): string => `${c.repeat(28)}${String(n).padStart(4, '0')}`;
const [TASK, INCIDENT, GROUP, USER, RECORD] = [id('a', 1), id('a', 2), id('b', 1), id('b', 2), id('c', 1)];

let row = 0;
const column = (table: string, element: string, internal_type = 'string', max_length = '255') =>
  ({ sys_id: id('d', (row += 1)), name: table, element, internal_type, max_length });

/** What every record holds, and what shows an answer to be the whole one. */
const WHOLE = { sys_created_on: '2026-12-01 10:00:00', sys_updated_on: '2026-12-01 10:00:00', sys_mod_count: '0' };
const COLUMNS: Record<string, string> = {
  short_description: 'string', assignment_group: 'reference', caller_id: 'reference', priority: 'integer', u_cost: 'decimal',
  u_code: 'string', u_due: 'glide_date_time', u_text: 'html', u_secret: 'password2', work_notes: 'journal_input', watch_list: 'glide_list',
  u_filter: 'conditions', u_phone: 'phone_number', u_amount: 'currency', u_time_left: 'glide_duration', u_settings: 'json',
};
const refer = (table: string, value: string) => ({ link: `https://test.service-now.com/api/now/table/${table}/${encodeURIComponent(value)}`, value });

function instance(): FakeDb {
  const db = newDb({
    sys_db_object: [{ sys_id: TASK, name: 'task', super_class: '' }, { sys_id: INCIDENT, name: 'incident', super_class: TASK }],
    sys_dictionary: [
      ...Object.entries(COLUMNS).map(([name, type]) => column('incident', name, type)),
      ...['sys_created_on', 'sys_updated_on'].map((name) => column('task', name, 'glide_date_time')),
      column('task', 'sys_mod_count', 'integer'), column('task', 'u_hidden'), column('task', 'active', 'boolean'), column('incident', 'u_free', 'string', ''),
    ],
    incident: [{ sys_id: RECORD, ...WHOLE, short_description: 'Old', priority: '4', u_code: 'A', u_due: '2026-01-01 00:00:00', active: 'true' }],
    sys_user: [{ sys_id: USER, user_name: 'abel.tuter' }],
    sys_security_operation: [{ sys_id: 'read', name: 'read' }],
  }, { sys_db_object: ['super_class'] });
  return keeps(db, {});
}

/** The instance keeps what it is given, except what `instead` says of a column: another value, or none where it is `null`. */
function keeps(db: FakeDb, instead: Record<string, unknown>, only?: string): FakeDb {
  db.store = (table, sent, before) => {
    const stored: Record<string, unknown> = { ...(before ?? WHOLE), ...sent };
    if (only && table !== only) return stored;
    for (const [name, value] of Object.entries(instead)) {
      if (!(name in sent)) continue;
      if (value === null) delete stored[name]; else stored[name] = value;
    }
    return stored;
  };
  return db;
}

type Warning = { code: string; operation?: string; table: string; field: string; sys_id?: string; message: string; step?: number; tool?: string };
type Answer = Record<string, unknown> & { warnings?: Warning[] };
type Outcome = { value: Answer; error?: ServiceNowError };

const client = () => new ServiceNowClient({
  instanceUrl: 'https://test.service-now.com', authMethod: 'basic', basic: { username: 'u', password: 'p' }, maxRetries: 0, retryDelayMs: 0,
});
async function call(tool: string, args: Record<string, unknown>): Promise<Outcome> {
  const settled = (routeToolInvocation(client(), tool, args) as Promise<Answer>)
    .then((value): Outcome => ({ value }), (error: ServiceNowError): Outcome => ({ value: {}, error }));
  await vi.runAllTimersAsync();
  return settled;
}
/** The warnings of an update of the one incident, or of a new one. */
async function told(fields: Record<string, unknown>, how: 'modify' | 'add' = 'modify'): Promise<Warning[]> {
  const { value, error } = await call(`snow_core_record_${how}`, { table: 'incident', ...(how === 'modify' ? { sys_id: RECORD } : {}), fields });
  expect(error).toBeUndefined();
  return value.warnings ?? [];
}
const flags = expandPreset('full');
/** A playbook and a batch need switches that the preset of the other cases leaves off. */
const FULL: InstanceRuntime = {
  label: 'test', url: 'https://test.service-now.com', environment: 'pdi', preset: 'full', flags, effectiveFlags: flags,
  toolPackage: 'full', maxRecords: 100, prodWriteAck: false, client: {} as InstanceRuntime['client'], warnings: [],
};
const sent = (method: string) => cicd.calls.filter((c) => c.method === method).map((c) => c.path.replace('/api/now/table/', ''));
const asked = (table: string) => cicd.calls.filter((c) => c.method === 'GET' && c.path === `/api/now/table/${table}`);

const logLevel = process.env.LOG_LEVEL;
beforeAll(() => { process.env.LOG_LEVEL = 'error'; });
afterAll(() => { if (logLevel === undefined) delete process.env.LOG_LEVEL; else process.env.LOG_LEVEL = logLevel; });
beforeEach(() => {
  vi.useFakeTimers();
  resetCicd(cicd);
  cicd.db = instance();
  resetColumnLimits();
});
afterEach(() => { vi.useRealTimers(); });

describe('a column that the table does not have', () => {
  it('is told, with the name that is near it', async () => {
    keeps(cicd.db!, { assignmentgroup: null });
    cicd.db!.rows.incident![0]!.assignment_group = '';
    const warnings = await told({ assignmentgroup: GROUP });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ code: 'FIELD_NOT_STORED', operation: 'update', table: 'incident', sys_id: RECORD, field: 'assignmentgroup' });
    expect(warnings[0]!.message).toMatch(/the table has no such column, so nothing was stored for it.*assignment_group/);
  });

  it('is told on a new record too, which exists all the same', async () => {
    keeps(cicd.db!, { u_nothing: null });
    const [warning] = await told({ short_description: 'x', u_nothing: 5 }, 'add');
    expect(warning).toMatchObject({ code: 'FIELD_NOT_STORED', operation: 'create', field: 'u_nothing' });
    expect(warning!.message).toMatch(/The record exists.*do not add it again/);
  });

  it('is a fact only where the dictionary shows other columns of the table: unread, both reasons stand', async () => {
    keeps(cicd.db!, { u_nothing: null });
    cicd.db!.refuse = (method, table) => (method === 'GET' && table === 'sys_dictionary' ? refused(403, 'no') : undefined);
    const [warning] = await told({ u_nothing: 5 });
    expect(warning!.message).toMatch(/the table has no such column, or this account may not read it/);
    expect(warning!.message).not.toMatch(/so nothing was stored/);
  });

  it('an empty answer of the dictionary is no fact either', async () => {
    keeps(cicd.db!, { u_nothing: null });
    cicd.db!.answer = (table) => (table === 'sys_dictionary' ? [] : undefined);
    expect((await told({ u_nothing: 5 }))[0]!.message).toMatch(/or this account may not read it/);
  });

  it('a column that the table has and the answer does not show is another matter: the account may not read it', async () => {
    keeps(cicd.db!, { u_hidden: null });
    const [warning] = await told({ u_hidden: 'x' });
    expect(warning).toMatchObject({ code: 'FIELD_NOT_STORED', field: 'u_hidden' });
    expect(warning!.message).toMatch(/the table has the column.*may not read it.*not known/);
  });

  it('several of them cost one look into the dictionary', async () => {
    keeps(cicd.db!, { u_one: null, u_two: null, u_three: null });
    expect((await told({ u_one: 1, u_two: 2, u_three: true })).map(({ field }) => field)).toEqual(['u_one', 'u_two', 'u_three']);
    expect(asked('sys_dictionary')).toHaveLength(1);
  });

  it('(control) an answer that is only a part of the record says nothing of what it lacks', async () => {
    cicd.db!.store = (_table, given) => ({ short_description: given.short_description });
    expect(await told({ short_description: 'x', u_nothing: 5 }, 'add')).toEqual([]);
  });
});

describe('a column that holds another value', () => {
  it('is told with both values: the priority that the rules of the instance set', async () => {
    keeps(cicd.db!, { priority: '4' });
    const warnings = await told({ priority: '1' });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ code: 'VALUE_NOT_AS_SENT', operation: 'update', table: 'incident', sys_id: RECORD, field: 'priority' });
    expect(warnings[0]!.message).toContain('"1" was sent, and the instance stored "4"');
  });

  it('a number is a value like any other', async () => {
    keeps(cicd.db!, { priority: '4' });
    expect(await told({ priority: 1 })).toMatchObject([{ code: 'VALUE_NOT_AS_SENT', field: 'priority' }]);
  });

  it('two long ones are told by the place where they part', async () => {
    const long = `${'a'.repeat(100)} the end`;
    keeps(cicd.db!, { short_description: long.replace('the end', 'an end') });
    const [warning] = await told({ short_description: long });
    expect(warning!.message).toMatch(/108 characters were sent and 107 are stored. They first differ at character 102/);
    expect(warning!.message.length).toBeLessThan(600);
  });

  it('a value that was to be emptied and is still there', async () => {
    keeps(cicd.db!, { u_code: 'A' });
    for (const nothing of ['', null]) {
      const [warning] = await told({ u_code: nothing });
      expect(warning).toMatchObject({ code: 'VALUE_NOT_AS_SENT', field: 'u_code' });
      expect(warning!.message).toMatch(/to be emptied.*still holds "A"/);
    }
  });

  it('a value that was sent, and nothing is there: also a date', async () => {
    keeps(cicd.db!, { u_due: '', short_description: '' });
    expect(await told({ u_due: '2026-12-31 10:00:00', short_description: 'x' })).toMatchObject([
      { code: 'FIELD_NOT_STORED', field: 'u_due' }, { code: 'FIELD_NOT_STORED', field: 'short_description' }]);
  });

  it('a text that fits its column and came back shorter was not cut by the column: it is told as another value', async () => {
    keeps(cicd.db!, { short_description: 'one two' });
    expect(await told({ short_description: 'one two three' })).toMatchObject([{ code: 'VALUE_NOT_AS_SENT', field: 'short_description' }]);
  });

  it.each(['short_description', 'u_free'])('(control) a cut is told once, as a cut, also where the type is known and the limit is not: %s', async (field) => {
    if (field === 'short_description') cicd.db!.answer = (table) => (table === 'sys_dictionary' ? [] : undefined);
    keeps(cicd.db!, { [field]: 'one two' });
    const warnings = await told({ [field]: 'one two three' });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ code: 'VALUE_TRUNCATED', field });
  });

  it('(control) an emptied column that shows false or zero is empty, and a new record may hold the default of the column', async () => {
    keeps(cicd.db!, { u_flag: 'false', u_count: '0', u_sum: 'USD;0.00', u_wait: '1970-01-01 00:00:00' });
    expect(await told({ u_flag: '', u_count: '', u_sum: '', u_wait: '' })).toEqual([]);
    keeps(cicd.db!, { u_code: 'by default' });
    expect(await told({ u_code: '' }, 'add')).toEqual([]);
  });
});

describe('a reference', () => {
  it('that holds a text and no sys_id is told, after one look for a record that has it as its sys_id', async () => {
    keeps(cicd.db!, { caller_id: refer('sys_user', 'abel.tuter') });
    const [warning] = await told({ caller_id: 'abel.tuter' });
    expect(warning).toMatchObject({ code: 'VALUE_NOT_AS_SENT', field: 'caller_id' });
    expect(warning!.message).toMatch(/holds the text "abel.tuter", which is no sys_id and names no record of sys_user/);
    expect(asked('sys_user')).toHaveLength(1);
  });

  it('that resolved the text says which record it holds', async () => {
    keeps(cicd.db!, { caller_id: refer('sys_user', USER) });
    const [warning] = await told({ caller_id: 'abel.tuter' });
    expect(warning!.message).toMatch(new RegExp(`holds the record ${USER} of sys_user: look whether it is the one you mean`));
  });

  it('that holds another record than the one that was sent is told', async () => {
    keeps(cicd.db!, { assignment_group: refer('sys_user_group', id('b', 9)) });
    const [warning] = await told({ assignment_group: GROUP });
    expect(warning!.message).toContain(`"${GROUP}" was sent, and the instance stored "${id('b', 9)}"`);
  });

  it('a text with a caret is no sys_id, and is not looked for: in a query it would begin another condition', async () => {
    keeps(cicd.db!, { caller_id: refer('sys_user', 'a^b') });
    expect((await told({ caller_id: 'a^b' }))[0]!.message).toMatch(/names no record of sys_user/);
    expect(asked('sys_user')).toEqual([]);
  });

  it('the look for the record failing leaves the sentence weaker, and the write stands', async () => {
    keeps(cicd.db!, { caller_id: refer('sys_user', 'abel.tuter') });
    cicd.db!.refuse = (method, table) => (method === 'GET' && table === 'sys_user' ? refused(403, 'no') : undefined);
    const [warning] = await told({ caller_id: 'abel.tuter' });
    expect(warning!.message).toMatch(/whether a record of sys_user has it could not be read/);
  });

  it.each([
    ['the sys_id that was sent', { assignment_group: GROUP }, { assignment_group: refer('sys_user_group', GROUP) }],
    ['a word that is the sys_id of a record: the operation of an access rule', { u_op: 'read' }, { u_op: refer('sys_security_operation', 'read') }],
    ['the global scope', { u_scope: 'global' }, { u_scope: refer('sys_scope', 'global') }],
    ['a reference by a name', { u_type: 'string' }, { u_type: { link: 'https://test.service-now.com/api/now/table/sys_glide_object?name=string', value: 'string' } }],
  ])('(control) no warning for %s', async (_what, fields, stored) => {
    keeps(cicd.db!, stored);
    expect(await told(fields)).toEqual([]);
  });
});

describe('the same value in another form is no warning', () => {
  it.each<[string, unknown, unknown]>([
    ['active', true, 'true'], ['active', '1', 'true'], ['active', false, '0'], ['priority', 3, '3'], ['priority', '03', '3'],
    ['u_cost', 1234.5, '1,234.50'], ['u_cost', '3.14159', '3.14'], ['u_code', '  x \r\ny ', 'x \ny'], ['assignment_group', GROUP.toUpperCase(), GROUP],
    ['watch_list', 'a, b,c,', 'a,b,c'], ['u_filter', 'active=true', 'active=true^EQ'], ['u_phone', '+359 (2) 111-22 33', '+35921112233'],
    ['u_settings', '{ "a": 1 }', '{"a":1}'], ['api_name', 'Helper', 'x_acme_claim.Helper'],
  ])('%s: %j comes back as %j', async (field, given, stored) => {
    keeps(cicd.db!, { [field]: stored });
    expect(await told({ [field]: given })).toEqual([]);
  });

  it('(control) the same columns with another value are told, so each of them is compared', async () => {
    const other: Record<string, [given: unknown, stored: string]> = {
      active: [true, 'false'], priority: [3, '4'], u_cost: ['3.14', '3.15'], u_code: ['007', '7'], watch_list: ['a,b', 'a,c'],
      u_filter: ['active=true', 'active=false^EQ'], u_phone: ['+359 2 111', '+359 2 112'], u_settings: ['{"a":1}', '{"a":2}'],
    };
    keeps(cicd.db!, Object.fromEntries(Object.entries(other).map(([name, [, stored]]) => [name, stored])));
    const warnings = await told(Object.fromEntries(Object.entries(other).map(([name, [given]]) => [name, given])));
    expect(warnings.map(({ field }) => field)).toEqual(Object.keys(other));
  });

  it.each([
    ['a date in the form of the account', 'u_due'], ['HTML that the instance cleans', 'u_text'], ['a password', 'u_secret'],
    ['a work note, which is never shown', 'work_notes'], ['an amount', 'u_amount'], ['a duration', 'u_time_left'],
  ])('what an instance keeps in a form of its own is not compared: %s', async (_what, field) => {
    keeps(cicd.db!, { [field]: field === 'work_notes' ? '' : 'something of its own' });
    expect(await told({ [field]: 'what was sent' })).toEqual([]);
  });

  it('a password is not repeated, whether the dictionary can be read or not', async () => {
    cicd.db!.refuse = (method, table) => (method === 'GET' && table === 'sys_dictionary' ? refused(403, 'no') : undefined);
    keeps(cicd.db!, { user_password: 'x1', u_api_key: 'x2' });
    expect(await told({ user_password: 'p1', u_api_key: 'p2' })).toEqual([]);
  });

  it('without the dictionary the look of the values decides, so a date and an empty answer say nothing', async () => {
    cicd.db!.refuse = (method, table) => (method === 'GET' && table === 'sys_dictionary' ? refused(403, 'no') : undefined);
    keeps(cicd.db!, { u_due: '2026-12-31 08:00:00', u_text: '<p>x</p>', u_code: '', u_amount: '100.00', work_notes: null, short_description: 'Y' });
    const warnings = await told({ u_due: '2026-12-30', u_text: 'x', u_code: 'c', u_amount: 'USD;1', work_notes: 'seen', short_description: 'X' });
    expect(warnings.map(({ field }) => field)).toEqual(['short_description']);
  });

  it('(control) a write that is stored as it was sent carries nothing, and asks nothing after it', async () => {
    expect(await told({ short_description: 'New', priority: 1, u_code: '', assignment_group: GROUP })).toEqual([]);
    const after = cicd.calls.slice(cicd.calls.findIndex((c) => c.method === 'PATCH') + 1);
    expect(after).toEqual([]);
  });
});

describe('every way of writing is looked at', () => {
  it('a tool with fields of its own: the priority of a new incident', async () => {
    keeps(cicd.db!, { impact: '3' }, 'incident');
    const { value } = await call('snow_inc_incident_add', { short_description: 'x', impact: 1 });
    expect(value.warnings).toMatchObject([{ code: 'VALUE_NOT_AS_SENT', operation: 'create', table: 'incident', field: 'impact' }]);
  });

  it('a step of a playbook, which stops there', async () => {
    keeps(cicd.db!, { assignmentgroup: null });
    const step = (fields: Record<string, unknown>) => ({ tool_name: 'snow_core_record_modify', args_template: { table: 'incident', sys_id: RECORD, fields } });
    const { value } = await runWithInstance(FULL, () => call('snow_orch_playbook_exec', { dry_run: false,
      playbook: { name: 'p', steps: [step({ assignmentgroup: GROUP }), step({ short_description: 'never sent' })] } }));
    expect(value).toMatchObject({ halted_at_step: 0, halt_reason: expect.stringMatching(/did not store everything as it was sent/) });
    expect(value.warnings).toMatchObject([{ code: 'FIELD_NOT_STORED', field: 'assignmentgroup', step: 0, tool: 'snow_core_record_modify' }]);
    expect(sent('PATCH')).toHaveLength(1);
  });

  it('ten at most, and one line for each code of the rest', async () => {
    const names = Array.from({ length: 18 }, (_, i) => `u_field_${i}`);
    keeps(cicd.db!, Object.fromEntries(names.map((name, i) => [name, i % 2 === 0 ? null : 'other'])));
    const warnings = await told(Object.fromEntries(names.map((name) => [name, 'sent']))) as Array<Warning & { rollup?: boolean; count?: number }>;
    expect(warnings).toHaveLength(10);
    expect(warnings.filter((w) => w.rollup).map((w) => [w.code, w.count])).toEqual([['FIELD_NOT_STORED', 5], ['VALUE_NOT_AS_SENT', 5]]);
  });

  it('what the tool itself says of a field is not said twice', async () => {
    keeps(cicd.db!, { filter_condition: null }, 'sys_script');
    const { value } = await call('snow_scr_business_rule_add', { name: 'r', table: 'incident', when: 'before', script: 'var a;', filter_condition: 'active=true' });
    const own = (value.warnings ?? []).filter(({ field }) => field === 'filter_condition');
    expect(own).toHaveLength(1);
    expect(own[0]!.code).toBe('FIELD_NOT_STORED');
  });

  it('nor in a step of a playbook', async () => {
    keeps(cicd.db!, { filter_condition: null }, 'sys_script');
    const args_template = { name: 'r', table: 'incident', when: 'before', script: 'var a;', filter_condition: 'active=true' };
    const { value } = await runWithInstance(FULL, () => call('snow_orch_playbook_exec', { dry_run: false,
      playbook: { name: 'p', steps: [{ tool_name: 'snow_scr_business_rule_add', args_template }] } }));
    expect((value.warnings ?? []).filter(({ field }) => field === 'filter_condition')).toEqual([]);
    expect(JSON.stringify(value)).toMatch(/filter_condition/);
  });

  it('an operation of a batch, and one that answers with display values is read for missing columns only', async () => {
    const answer = { result: { ...WHOLE, sys_id: RECORD, priority: '4 - Low' } };
    const batch = async (url: string): Promise<string[]> => {
      const batchRequest = async () => ({ results: [{ id: '1', status_code: 200, body: answer }], unserviced: [] });
      const body = { priority: '1', assignmentgroup: GROUP };
      const value = await runWithInstance(FULL, () => routeToolInvocation({ batchRequest, queryRecords: async () => ({ count: 0, records: [] }) } as unknown as ServiceNowClient,
        'snow_fluent_request_batch', { operations: [{ id: '1', method: 'PATCH', url, body }] })) as Answer;
      return (value.warnings ?? []).map(({ field }) => field);
    };
    expect(await batch(`/api/now/table/incident/${RECORD}`)).toEqual(['priority', 'assignmentgroup']);
    expect(await batch(`/api/now/table/incident/${RECORD}?sysparm_display_value=true`)).toEqual(['assignmentgroup']);
    expect(await batch(`/api/now/table/incident/${RECORD}?sysparm_display_value=false`)).toEqual(['priority', 'assignmentgroup']);
  });

  it('an error after a write names the record and the column, and never the value', async () => {
    keeps(cicd.db!, { priority: '4', assignmentgroup: null });
    const thrown = new Error('x');
    carryWarningsOnError(thrown, await told({ priority: '1', assignmentgroup: 'Hardware' }) as never);
    const said = describeCutsOnError(thrown);
    expect(said).toMatch(/1 field\(s\).*not shown as stored — incident\.assignmentgroup/);
    expect(said).toMatch(/1 field\(s\).*hold another value than was sent — incident\.priority/);
    expect(said).not.toMatch(/Hardware|"4"|\(Code:/);
  });
});

describe('the answer of the generic tools says where the write went', () => {
  it.each([['add', 'created'], ['modify', 'updated']])('snow_core_record_%s: a column `table` of the record does not take its place', async (how, action) => {
    cicd.db!.rows.sys_script_client = [{ sys_id: RECORD, ...WHOLE, table: 'incident', action: 'x' }];
    const { value } = await call(`snow_core_record_${how}`, { table: 'sys_script_client', ...(how === 'modify' ? { sys_id: RECORD } : {}),
      fields: { name: 'n', table: 'incident', action: 'x' } });
    expect(value).toMatchObject({ action, table: 'sys_script_client', name: 'n', record_columns: { table: 'incident', action: 'x' } });
  });

  it('(control) a record without such columns gets no key for them', async () => {
    const { value } = await call('snow_core_record_modify', { table: 'incident', sys_id: RECORD, fields: { short_description: 'n' } });
    expect(value).toMatchObject({ action: 'updated', table: 'incident', sys_id: RECORD, short_description: 'n' });
    expect(value).not.toHaveProperty('record_columns');
  });
});

describe('a record that was found through the table that it extends', () => {
  const JOB = id('e', 1);
  beforeEach(() => {
    Object.assign(cicd.db!.rows, {
      sysauto: [{ sys_id: JOB, ...WHOLE, name: 'Nightly', sys_class_name: 'sysauto_script' }],
      sysauto_script: [{ sys_id: JOB, ...WHOLE, name: 'Nightly', sys_class_name: 'sysauto_script', script: 'old();' }],
      task: [{ sys_id: RECORD, ...WHOLE, sys_class_name: 'incident' }],
    });
  });

  it('the script of a scheduled job is written where scripts are', async () => {
    const { value } = await call('snow_rpt_scheduled_job_modify', { sys_id: JOB, fields: { script: 'better();' } });
    expect(sent('PATCH')).toEqual([`sysauto_script/${JOB}`]);
    expect(value).toMatchObject({ script: 'better();' });
  });

  it('a column of the incident is written through the incident, and not through the task', async () => {
    await call('snow_tsk_task_modify', { sys_id: RECORD, fields: { close_code: 'Solved' } });
    expect(sent('PATCH')).toEqual([`incident/${RECORD}`]);
  });

  it.each([['its sys_id', JOB], ['its name', 'Nightly']])('one job, asked for by %s, comes with its script', async (_how, sys_id_or_name) => {
    expect((await call('snow_rpt_scheduled_job_read', { sys_id_or_name })).value).toMatchObject({ name: 'Nightly', script: 'old();' });
  });

  it('a class that this account may not read leaves the parent, and the answer of the reader says so', async () => {
    cicd.db!.refuse = (method, table) => (method === 'GET' && table === 'sysauto_script' ? refused(403, 'no') : undefined);
    const { value } = await call('snow_rpt_scheduled_job_read', { sys_id_or_name: JOB });
    expect(value).toMatchObject({ name: 'Nightly', note: expect.stringMatching(/as sysauto shows it.*sysauto_script.*INSUFFICIENT_PRIVILEGES/) });
    cicd.db!.refuse = (method, table) => (method === 'GET' && table === 'sysauto' ? refused(403, 'no') : undefined);
    await call('snow_rpt_scheduled_job_modify', { sys_id: JOB, fields: { active: false } });
    expect(sent('PATCH')).toEqual([`sysauto/${JOB}`]);
  });

  it('a record that is not there is an error before anything is written', async () => {
    const { error } = await call('snow_tsk_task_modify', { sys_id: id('e', 9), fields: { state: 2 } });
    expect(error?.code).toBe('NOT_FOUND');
    expect(sent('PATCH')).toEqual([]);
  });
});
