// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C348, a list that is asked for a table holds what acts on that table.
 *
 * Until now the four lists of scripts asked for the one name only, so nothing of `task` and nothing global was in the list for `incident`; the
 * access rules of a table were other ones with `active` than without it, and those of its parents and of `*` were not named at all; and one
 * access rule was read without the roles that the description promised.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useLicensedSession } from '../helpers/licensed-session.js';
import { ref, type SmallInstance } from '../helpers/small-instance.js';
import { runWithInstance, type InstanceRuntime } from '../../src/servicenow/context.js';
import { ServiceNowClient } from '../../src/servicenow/client.js';
import { expandPreset } from '../../src/utils/permissions.js';

const instance = vi.hoisted(() => ({ calls: [], tables: {} }) as unknown as SmallInstance);
vi.mock('../../src/servicenow/http.js', async () => (await import('../helpers/small-instance.js')).smallInstance(instance));

useLicensedSession();

let client: ServiceNowClient;
/** A tool through the router, as a caller meets it. */
async function tool(name: string, args: Record<string, unknown> = {}): Promise<Record<string, any>> {
  const { routeToolInvocation } = await import('../../src/tools/index.js');
  const flags = expandPreset('full');
  const runtime: InstanceRuntime = { label: 'dummy', url: 'https://dummy.service-now.com', environment: 'pdi', preset: 'full', flags,
    effectiveFlags: flags, toolPackage: 'full', maxRecords: 100, prodWriteAck: false, client, warnings: [] };
  return runWithInstance(runtime, () => routeToolInvocation(client, name, args)) as Promise<Record<string, any>>;
}
const texts: string[] = [];
/** A sys_id for a text, another one for another text. */
const id = (text: string): string => {
  if (!texts.includes(text)) texts.push(text);
  return String(texts.indexOf(text)).padStart(32, '0');
};
const asked = (table: string): URL[] => instance.calls.filter((u) => u.pathname.split('/')[4] === table);

/** `u_major` extends `incident`, and that extends `task`; `problem` extends `task` too. */
const PARENTS: Record<string, string> = { task: '', incident: 'task', u_major: 'incident', problem: 'task' };

beforeEach(() => {
  process.env.LOG_LEVEL = 'error';
  client = new ServiceNowClient({ instanceUrl: 'https://dummy.service-now.com', authMethod: 'basic',
    basic: { username: 'the.account', password: 'd' }, maxRetries: 0 });
  const sys_db_object = Object.entries(PARENTS).map(([name, parent]) => ({ sys_id: id(name), name, super_class: parent ? ref('sys_db_object', id(parent), parent) : '' }));
  Object.assign(instance, { tables: { sys_db_object }, strict: false, refuses: {}, hidden: 0, noTotal: false, unreadable: [] });
  instance.calls.length = 0;
});

/** The four lists: where each stands, the column that names the table, what a parent's row is worth, and what was sent without a table. */
const LISTS = [
  { name: 'snow_scr_business_rules_index', from: 'sys_script', column: 'collection', key: 'business_rules', everywhere: true, type: undefined,
    parent: 'inherited from task', fields: 'sys_id,name,collection,when,active,order,sys_updated_on' },
  { name: 'snow_scr_ui_actions_index', from: 'sys_ui_action', column: 'table', key: 'ui_actions', everywhere: true, type: 'action_type',
    parent: 'inherited from task', fields: 'sys_id,name,table,action_type,active,form_button,list_button,sys_updated_on' },
  { name: 'snow_scr_client_scripts_index', from: 'sys_script_client', column: 'table', key: 'client_scripts', everywhere: true, type: 'type',
    parent: 'on task, applies here only if its Inherited switch is on', fields: 'sys_id,name,table,type,active,sys_updated_on' },
  { name: 'snow_scr_ui_policies_index', from: 'sys_ui_policy', column: 'table', key: 'ui_policies', everywhere: false, type: undefined,
    parent: 'on task, applies here only if its Inherit switch is on', fields: 'sys_id,short_description,table,model_table,active,conditions,sys_updated_on' },
];
const RULES = LISTS[0];
/** One row of a list, for a table. */
const row = (list: { column: string }, table: string, more: Record<string, string> = {}): Record<string, string> =>
  ({ sys_id: id(`${table} ${Object.values(more).join(' ')}`), active: 'true', [list.column]: table, ...more });
/** The rows of the table and those from elsewhere, in the order of the answer. */
const both = (answer: Record<string, any>, { key }: { key: string }): Array<Record<string, string>> => [...answer[key], ...(answer.inherited_or_global ?? [])];
/** What the answer says of each row, by the table of the row. */
const marks = (answer: Record<string, any>, list: { key: string; column: string }): Record<string, string> =>
  Object.fromEntries(both(answer, list).map((r) => [r[list.column], r.applies]));

// What stands on a parent: "Task actions appear on the Incident table" (application-development/servicenow-sdk/fluent-ui-action-api.md); a business rule of
// Task works "for tables that extend Task" (it-service-management/coaching/cf-coaching-reference.md); a client script and a UI policy have a switch for it
// (api-reference/scripts/client-scripts.md, "Inherited"; platform-administration/t_CreateAUIPolicy.md, "Inherit").
describe('ARC-09-C348, scripts and policies that act on a table', () => {
  it.each(LISTS)('$name: those of the table, of the table it extends and of all tables, each marked', async (list) => {
    const { name, from, key, everywhere, parent, fields } = list;
    instance.tables[from] = ['problem', 'task', 'u_major', 'global', 'incident'].map((table) => row(list, table));
    const answer = await tool(name, { table: 'incident' });
    expect(marks(answer, list)).toEqual({ incident: 'own', task: parent, ...(everywhere ? { global: 'global' } : {}) });
    expect(answer.tables).toEqual(['incident', 'task', ...(everywhere ? ['global'] : [])]);
    expect(answer).toMatchObject({ count: 1, total: 1, truncated: false, read_from: { table: from } });
    expect(answer.inherited_or_global_read).toMatchObject({ count: everywhere ? 2 : 1, total: everywhere ? 2 : 1, truncated: false, read_from: { table: from } });
    expect(answer).not.toHaveProperty('not_read');

    // Without a table the request and the answer are the ones they were.
    instance.calls.length = 0;
    const all = await tool(name, { active: true });
    expect(instance.calls.map((u) => [u.pathname, u.searchParams.get('sysparm_query'), u.searchParams.get('sysparm_fields')]))
      .toEqual([[`/api/now/table/${from}`, 'active=true', fields]]);
    expect(all[key]).toHaveLength(5);
    expect([all.tables, all[key].filter((r: object) => 'applies' in r)]).toEqual([undefined, []]);
  });

  it.each(LISTS)('$name: what else is given holds for all of them', async (list) => {
    const { name, from, column, everywhere, type } = list;
    const places = ['incident', 'task', ...(everywhere ? ['global'] : [])];
    const wanted: Record<string, string> = type ? { [type]: 'this' } : {};
    instance.tables[from] = [...places, 'problem'].flatMap((table) => [row(list, table, wanted), row(list, table, { ...wanted, active: 'false' }),
      ...(type ? [row(list, table, { [type]: 'that' })] : [])]);
    const answer = await tool(name, { table: 'incident', active: true, ...(type ? { type: 'this' } : {}) });
    expect(both(answer, list).map((r) => [r[column], r.active, type && r[type]])).toEqual(places.map((table) => [table, 'true', type && 'this']));
  });

  it('a table that extends a table that extends another has the rows of both, the nearest named first', async () => {
    instance.tables.sys_script = Object.keys(PARENTS).map((table) => row(RULES, table));
    const answer = await tool(RULES.name, { table: 'u_major' });
    expect(marks(answer, RULES)).toEqual({ u_major: 'own', incident: 'inherited from incident', task: 'inherited from task' });
    expect(answer.tables).toEqual(['u_major', 'incident', 'task', 'global']);
  });

  it('a table without a parent, written with a capital, has its own and the global ones', async () => {
    instance.tables.sys_script = ['incident', 'task', 'global'].map((table) => row(RULES, table));
    const answer = await tool(RULES.name, { table: ' Task ' });
    expect(marks(answer, RULES)).toEqual({ task: 'own', global: 'global' });
    expect(answer.tables).toEqual(['task', 'global']);
    expect(answer).not.toHaveProperty('not_read');
  });

  it('"global" is a table to ask for, although it is none', async () => {
    instance.tables.sys_script = ['incident', 'global'].map((table) => row(RULES, table));
    const answer = await tool(RULES.name, { table: 'global' });
    expect([marks(answer, RULES), answer.tables]).toEqual([{ global: 'global' }, ['global']]);
    expect(answer).not.toHaveProperty('inherited_or_global');
  });

  it('each of the two lists says how many there are, and its next page has the others', async () => {
    instance.tables.sys_script = ['a', 'b', 'c'].flatMap((n) => ['incident', 'task', 'global'].map((table) => row(RULES, table, { name: n })));
    const first = await tool(RULES.name, { table: 'incident', limit: 2 });
    expect(first).toMatchObject({ count: 2, total: 3, truncated: true, next_offset: 2 });
    const elsewhere = first.inherited_or_global_read;
    expect(elsewhere).toMatchObject({ count: 2, total: 6, truncated: true, next_offset: 2 });
    const next = async (page: { read_from: object; next_offset: number }) => (await tool('snow_core_records_query', { ...page.read_from, offset: page.next_offset })).records;
    const all = [...both(first, RULES), ...await next(first as never), ...await next(elsewhere)];
    expect([all.length, new Set(all.map((r: Record<string, string>) => r.sys_id)).size]).toEqual([9, 9]);
  });

  it.each([['incident', 'task'], ['cmdb_ci_server', 'cmdb_ci']])('%s: many global rows hide neither its own nor those of %s', async (table, parent) => {
    instance.tables.sys_db_object!.push({ sys_id: id('cmdb_ci'), name: 'cmdb_ci', super_class: '' },
      { sys_id: id('cmdb_ci_server'), name: 'cmdb_ci_server', super_class: ref('sys_db_object', id('cmdb_ci'), 'cmdb_ci') });
    const rows = (on: string, n: number) => Array.from({ length: n }, (_, i) => row(RULES, on, { name: `${i}` }));
    instance.tables.sys_script = [...rows('global', 30), ...rows(parent, 3), ...rows(table, 2)];
    const answer = await tool(RULES.name, { table });
    expect(answer.business_rules.map((r: Record<string, string>) => r.applies)).toEqual(['own', 'own']);
    expect(answer.inherited_or_global.map((r: Record<string, string>) => r.collection)).toEqual([...Array(3).fill(parent), ...Array(17).fill('global')]);
    expect(answer.inherited_or_global_read).toMatchObject({ count: 20, total: 33, truncated: true, next_offset: 20 });
  });

  it('a row that does not show its table is not given to one', async () => {
    instance.tables.sys_script = ['incident', 'task'].map((table) => row(RULES, table));
    instance.unreadable = ['collection'];
    const answer = await tool(RULES.name, { table: 'incident' });
    expect(both(answer, RULES).map((r) => r.applies)).toEqual([expect.stringMatching(/^unknown/), expect.stringMatching(/^unknown/)]);
  });

  // platform-administration/t_OverrideOrRmvAUIActionForExtTbl.md
  it('a UI action shows its action name, and the answer says which one takes the place of another', async () => {
    const list = LISTS[1];
    instance.tables.sys_ui_action = ['incident', 'task'].map((table) => row(list, table, { action_name: 'resolve' }));
    const answer = await tool(list.name, { table: 'incident' });
    expect(both(answer, list).map((r) => [r.table, r.action_name])).toEqual([['incident', 'resolve'], ['task', 'resolve']]);
    expect(answer.note).toMatch(/takes the place of .* same action_name/);
  });
});

// `table` is "the table of the form to modify", and `model_table` "the name of the parent table ... when a UI policy is inherited from a parent table"
// (application-development/servicenow-sdk/fluent-ui-policy-api.md).
describe('ARC-09-C348, a UI policy belongs to the table of its form', () => {
  it('and not to the one that it was inherited from', async () => {
    instance.tables.sys_ui_policy = [{ sys_id: id('copy'), table: 'incident', model_table: 'task' }, { sys_id: id('another copy'), table: 'problem', model_table: 'incident' }];
    const answer = await tool('snow_scr_ui_policies_index', { table: 'incident' });
    expect(answer.ui_policies).toEqual([{ sys_id: id('copy'), table: 'incident', model_table: 'task', applies: 'own' }]);
    expect(answer.inherited_or_global).toEqual([]);
  });

  it.each([false, true])('an instance that has no such column is not taken for a table without policies (no rows for a wrong query: %s)', async (strict) => {
    instance.tables.sys_ui_policy = [{ sys_id: id('one'), model_table: 'incident' }];
    instance.strict = strict;
    await expect(tool('snow_scr_ui_policies_index', { table: 'incident' })).rejects.toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringMatching(/"table"/) });
  });
});

describe('ARC-09-C348, the table that a list is asked for', () => {
  const ALL = [...LISTS, { name: 'snow_scr_acls_index', from: 'sys_security_acl', column: 'name' }];

  it.each(ALL)('$name: a name that is no table of the instance is refused, and not answered with what holds for all tables', async (list) => {
    instance.tables[list.from] = ['global', '*', 'incident'].map((table) => row(list, table));
    await expect(tool(list.name, { table: 'incidnt' })).rejects.toMatchObject({ code: 'NOT_FOUND', message: expect.stringMatching(/"incidnt"/) });
    await expect(tool(list.name, { table: `incident^OR${list.column}=problem` })).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    expect(asked(list.from)).toEqual([]);
  });

  it.each(ALL)('$name: a hierarchy that cannot be read is said, with what was asked for', async (list) => {
    instance.tables[list.from] = ['global', '*', 'incident', 'task'].map((table) => row(list, table, { type: 'record' }));
    instance.refuses = { sys_db_object: 403 };
    const answer = await tool(list.name, { table: 'incident' });
    expect(answer.not_read).toMatch(/INSUFFICIENT_PRIVILEGES: sys_db_object/);
    expect(answer.not_read).toContain(`Asked were ${answer.tables.join(', ')}.`);
    expect(answer.tables).not.toContain('task');
    expect(answer.count).toBeGreaterThan(0);
  });

  it.each([
    ['its row', () => { instance.hidden = 1; }],
    ['the column with the parent', () => { instance.unreadable = ['super_class']; }],
  ])('a table is not called one without a parent when this account is not shown %s', async (_, prepare) => {
    instance.tables.sys_script = ['incident', 'task'].map((table) => row(RULES, table));
    prepare();
    const answer = await tool(RULES.name, { table: 'incident' });
    expect(answer.not_read).toMatch(/sys_db_object did not show what "incident" extends/);
    expect(answer.tables).toEqual(['incident', 'global']);
  });

  it.each(ALL)('$name: a refused sign-in ends the call at once', async (list) => {
    instance.tables[list.from] = [row(list, 'incident')];
    instance.refuses = { sys_db_object: 401 };
    await expect(tool(list.name, { table: 'incident' })).rejects.toMatchObject({ code: 'AUTHENTICATION_FAILED' });
    expect(instance.calls).toHaveLength(1);
  });
});

describe('ARC-09-C348, the access rules of a table', () => {
  const acl = (name: string, more: Record<string, string> = {}): Record<string, string> =>
    ({ sys_id: id(`${name} ${Object.values(more).join(' ')}`), name, type: 'record', operation: 'read', active: 'true', admin_overrides: 'true', decision_type: 'allow', ...more });
  const names = (rows: Array<{ name: string }> = []): string[] => rows.map((r) => r.name);
  const index = (args: Record<string, unknown>) => tool('snow_scr_acls_index', args);

  it.each([{}, { active: true }, { operation: 'read' }, { active: true, operation: 'read' }])('are the same ones whatever else is given: %j', async (given) => {
    instance.tables.sys_security_acl = ['incident', 'incident.*', 'incident.number', 'incident_task', 'incident_task.number', 'u_incident', 'problem'].map((name) => acl(name));
    const answer = await index({ table: 'incident', ...given });
    expect(names(answer.acls)).toEqual(['incident', 'incident.*', 'incident.number']);
    expect(answer).toMatchObject({ count: 3, total: 3, also_evaluated: [] });
  });

  it('active and operation hold for both lists', async () => {
    instance.tables.sys_security_acl = ['incident', 'incident.number', 'task', 'task.number', '*', '*.number']
      .flatMap((name) => [acl(name), acl(name, { active: 'false' }), acl(name, { operation: 'write' })]);
    const answer = await index({ table: 'incident', active: true, operation: 'read' });
    expect([names(answer.acls), names(answer.also_evaluated)]).toEqual([['incident', 'incident.number'], ['task', '*', 'task.number', '*.number']]);
  });

  // platform-security/access-control/acl-rule-types.md, "Table ACLs" and "Field ACLs". datatype-acl.md prints no place for the last one.
  it('those of the tables it extends and of * stand in the order in which they are evaluated', async () => {
    const order = [['incident', 'table', 'incident'], ['task', 'table', 'task'], ['*', 'table', '*'],
      ['incident.number', 'field', 'incident'], ['task.number', 'field', 'task'], ['*.number', 'field', '*'], ['task.priority', 'field', 'task'],
      ['incident.*', 'field', 'incident'], ['task.*', 'field', 'task'], ['*.*', 'field', '*'], ['*.[html]', 'field', '*']] as const;
    instance.tables.sys_security_acl = [...order].map(([name]) => acl(name)).sort((a, b) => (a.sys_id < b.sys_id ? 1 : -1)).concat(acl('u_major'), acl('problem'));
    const answer = await index({ table: 'u_major' });
    expect(answer.also_evaluated?.map((r: Record<string, string>) => [r.name, r.level, r.matches])).toEqual(order);
    expect([names(answer.acls), answer.tables]).toEqual([['u_major'], ['u_major', 'incident', 'task', '*']]);
    // platform-security/access-control/acl-denial-behavior.md: a rule of the other kind is evaluated before all of these.
    expect(answer.note).toMatch(/Deny-Unless.*decision_type/);
    expect(answer.also_evaluated[0].decision_type).toBe('allow');
  });

  it('a rule for a page or a processor of the same name is no rule of the table', async () => {
    instance.tables.sys_security_acl = [acl('incident'), acl('*'), acl('incident', { type: 'ui_page' }), acl('*', { type: 'processor' })];
    const answer = await index({ table: 'incident' });
    expect([answer.acls, answer.also_evaluated ?? []].map((rows) => rows.map((r: Record<string, string>) => [r.name, r.type]))).toEqual([[['incident', 'record']], [['*', 'record']]]);
  });

  it('the second list has a limit and a total of its own, and a cut leaves the rules of the parents in it', async () => {
    instance.tables.sys_security_acl = [...Array.from({ length: 130 }, (_, i) => acl(`*.f${i}`)), acl('task'), acl('task.number'), acl('incident'), acl('incident.number')];
    const answer = await index({ table: 'incident', limit: 1 });
    expect(answer).toMatchObject({ count: 1, total: 2, truncated: true, next_offset: 1 });
    expect(answer.also_evaluated).toHaveLength(100);
    expect(answer.also_evaluated_read).toMatchObject({ count: 100, total: 132, truncated: true, next_offset: 100, read_from: { table: 'sys_security_acl' } });
    expect(names(answer.also_evaluated)).toEqual(expect.arrayContaining(['task', 'task.number']));
    const { read_from, next_offset } = answer.also_evaluated_read;
    const rest = await tool('snow_core_records_query', { ...read_from, offset: next_offset });
    expect(new Set([...answer.also_evaluated, ...rest.records].map((r: Record<string, string>) => r.sys_id)).size).toBe(132);
  });

  it('those that do not show their name are not put into an order', async () => {
    instance.tables.sys_security_acl = [acl('incident'), acl('*')];
    instance.unreadable = ['name'];
    await expect(index({ table: 'incident' })).rejects.toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringMatching(/"name"/) });
  });

  it('those of * can be asked for by themselves', async () => {
    instance.tables.sys_security_acl = ['*', '*.*', '*.number', 'incident'].map((name) => acl(name));
    const answer = await index({ table: '*' });
    expect([names(answer.acls), answer.tables]).toEqual([['*', '*.*', '*.number'], ['*']]);
    expect(answer).not.toHaveProperty('also_evaluated');
  });
});

describe('ARC-09-C348, the roles that one access rule names', () => {
  const RULE = id('the rule');
  const role = (name: string, acl = RULE) => ({ sys_id: id(`${name} ${acl}`), sys_security_acl: ref('sys_security_acl', acl, 'incident'), sys_user_role: ref('sys_user_role', id(name), name) });
  const read = () => tool('snow_scr_acl_read', { sys_id: RULE });
  beforeEach(() => {
    instance.tables.sys_security_acl = [{ sys_id: RULE, name: 'incident', operation: 'read', script: 'answer = true;' }];
    // Another rule names a role too, so the table is never empty.
    instance.tables.sys_security_acl_role = [role('admin', id('another rule'))];
  });

  it('stand beside the record, by name', async () => {
    instance.tables.sys_security_acl_role.push(role('sn_incident_write'), role('itil'));
    const answer = await read();
    expect(answer).toMatchObject({ sys_id: RULE, name: 'incident', operation: 'read', script: 'answer = true;' });
    expect(answer.required_roles).toEqual(['itil', 'sn_incident_write']);
    expect(answer.required_roles_read).toMatchObject({ count: 2, total: 2, read_from: { table: 'sys_security_acl_role' } });
    expect(answer).not.toHaveProperty('required_roles_note');
  });

  it('that it names none is one answer, and it does not say who may pass', async () => {
    const answer = await read();
    expect(answer.required_roles).toEqual([]);
    expect(answer.required_roles_note).toMatch(/names no role/);
    expect(answer.required_roles_note).not.toMatch(/every|any|all|pass|public/i);
  });

  it.each([
    ['the table is refused', () => { instance.refuses = { sys_security_acl_role: 403 }; }, /INSUFFICIENT_PRIVILEGES/],
    ['the instance has no such table', () => { delete instance.tables.sys_security_acl_role; }, /INVALID_REQUEST/],
    ['its columns have other names', () => { instance.tables.sys_security_acl_role = [{ sys_id: id('r'), acl: RULE, role: 'itil' }]; }, /INVALID_REQUEST.*"sys_security_acl"/],
    ['its columns have other names, on an instance that answers a wrong query with no rows', () => {
      instance.tables.sys_security_acl_role = [{ sys_id: id('r'), acl: RULE, role: 'itil' }];
      instance.strict = true;
    }, /INVALID_REQUEST.*"sys_security_acl"/],
    ['the rows are counted and do not come', () => { instance.tables.sys_security_acl_role.push(role('itil')); instance.hidden = 1; }, /could not be read/],
    ['the rows do not show the role', () => { instance.tables.sys_security_acl_role.push(role('itil')); instance.unreadable = ['sys_user_role']; }, /could not be read/],
    ['no row comes and the instance does not say how many there are', () => { instance.noTotal = true; }, /could not be read/],
    ['nobody knows whether the instance could read the filter', () => {
      instance.tables.sys_security_acl_role.push(role('itil'));
      Object.assign(instance, { unreadable: ['sys_security_acl'], refuses: { '/stats/sys_security_acl_role': 403 } });
    }, /could not be read/],
  ])('that they could not be read is another: %s', async (_, prepare, said) => {
    prepare();
    const answer = await read();
    expect(answer.name).toBe('incident');
    expect(answer.required_roles_note).toMatch(/could not be read/);
    expect(answer.required_roles_note).toMatch(said);
    expect(answer).not.toHaveProperty('required_roles');
  });

  it('a refused sign-in is an error, as everywhere', async () => {
    instance.refuses = { sys_security_acl_role: 401 };
    await expect(read()).rejects.toMatchObject({ code: 'AUTHENTICATION_FAILED' });
  });
});

it('ARC-09-C348, the descriptions name what tells the rows apart', async () => {
  const { scriptToolManifest } = await import('../../src/tools/script.js');
  const said = Object.fromEntries(scriptToolManifest().map((t) => [t.name, t.description]));
  for (const { name } of LISTS) expect(said[name]).toMatch(/inherited_or_global those of the tables it extends.*applies/s);
  expect(said.snow_scr_acls_index).toMatch(/also_evaluated/);
  expect(said.snow_scr_acl_read).toMatch(/required_roles/);
});
