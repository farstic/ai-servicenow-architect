// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C338 — a name that stands for a record becomes that one record, or nothing is written.
 *
 * The arguments promise "caller user name or sys_id", "group name or sys_id". A reference holds a sys_id, and the Table API stores what it is sent
 * "without manipulation" (api-reference/rest-apis/c_TableAPI.md, sysparm_input_display_value): the incident got a caller who is nobody and a group
 * that does not see it, and the answer said "Created incident".
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useLicensedSession } from '../helpers/licensed-session.js';
import { ref, type SmallInstance } from '../helpers/small-instance.js';
import { runWithInstance, type InstanceRuntime } from '../../src/servicenow/context.js';
import { ServiceNowClient } from '../../src/servicenow/client.js';
import { resetColumnLimits } from '../../src/servicenow/stored-values.js';
import { expandPreset } from '../../src/utils/permissions.js';

const instance = vi.hoisted(() => ({ calls: [], tables: {} }) as unknown as SmallInstance);
vi.mock('../../src/servicenow/http.js', async () => (await import('../helpers/small-instance.js')).smallInstance(instance));

useLicensedSession();

type Args = Record<string, unknown>;
let client: ServiceNowClient;
async function tool(name: string, args: Args = {}): Promise<Record<string, any>> {
  const { routeToolInvocation } = await import('../../src/tools/index.js');
  const flags = expandPreset('full');
  const runtime: InstanceRuntime = { label: 'dummy', url: 'https://dummy.service-now.com', environment: 'pdi', preset: 'full', flags,
    effectiveFlags: flags, toolPackage: 'full', maxRecords: 100, prodWriteAck: false, client, warnings: [] };
  return runWithInstance(runtime, () => routeToolInvocation(client, name, args)) as Promise<Record<string, any>>;
}
const id = (n: number): string => `${n}`.padStart(32, 'a');
const HERE = id(900);
const bodies = (table: string): Args[] => (instance.written ?? []).filter((w) => w.table === table).map((w) => w.body);
/** The requests about a table, the server's own look at its columns left out. */
const asked = (table: string): string[] => instance.calls.filter((u) => u.pathname.endsWith(`/table/${table}`) && u.searchParams.has('sysparm_query'))
  .map((u) => u.searchParams.get('sysparm_query')!);

/** Two records of every kind that a tool points to. `one` is found by either of its names; `two` shares nothing with it. */
const WORLD = (): SmallInstance['tables'] => ({
  sys_user: [
    { sys_id: id(1), user_name: 'abel.tuttle', email: 'abel.tuttle@example.com', name: 'Abel Tuttle', active: 'true' },
    { sys_id: id(2), user_name: 'beth.anglin', email: 'beth.anglin@example.com', name: 'Beth Anglin', active: 'false' },
  ],
  sys_user_group: [{ sys_id: id(11), name: 'Network', active: 'true' }, { sys_id: id(12), name: 'Network CAB', active: 'true' }],
  cmn_department: [{ sys_id: id(21), name: 'Finance' }, { sys_id: id(22), name: 'IT' }],
  cmn_location: [{ sys_id: id(31), name: 'Sofia', street: '', city: 'Sofia', country: 'Bulgaria' }, { sys_id: id(32), name: 'Varna', street: '', city: '', country: '' }],
  cmdb_ci: [{ sys_id: id(41), name: 'app-01', sys_class_name: 'cmdb_ci_appl' }, { sys_id: id(42), name: 'srv-01', sys_class_name: 'cmdb_ci_server' }],
  cmdb_rel_type: [{ sys_id: id(51), name: 'Runs on::Runs' }, { sys_id: id(52), name: 'Depends on::Used by' }],
  customer_account: [{ sys_id: id(61), name: 'Boxeo', number: 'ACCT1', active: 'true' }, { sys_id: id(62), name: 'Funco', number: 'ACCT2', active: 'true' }],
  customer_contact: [
    { sys_id: id(71), name: 'George Warren', email: 'gwarren@example.com', account: ref('customer_account', id(61), 'Boxeo'), active: 'true' },
    { sys_id: id(72), name: 'Sally Thomas', email: 'sthomas@example.com', account: ref('customer_account', id(62), 'Funco'), active: 'true' },
  ],
  sn_hr_core_service: [{ sys_id: id(81), name: 'Payroll Inquiry', sys_scope: 'x', active: 'true' }, { sys_id: id(82), name: 'Onboarding', sys_scope: 'x', active: 'true' },
    { sys_id: id(83), name: 'Offboarding', sys_scope: 'x', active: 'true' }, { sys_id: id(84), name: 'New Hire Onboarding', sys_scope: 'x', active: 'true' }],
  rm_sprint: [{ sys_id: id(91), number: 'SPNT1', short_description: 'Sprint 7', state: '1', active: 'true' }],
  rm_epic: [{ sys_id: id(101), number: 'EPIC1', short_description: 'Self service', state: '1', active: 'true' }],
  rm_story: [{ sys_id: id(111), number: 'STRY1', short_description: 'Reset a password', state: '1', active: 'true', sprint: ref('rm_sprint', id(91)) }],
  sn_hr_core_case: [{ sys_id: id(121), number: 'HRC1', short_description: 'Pay', state: '1' }],
  sn_si_incident: [{ sys_id: id(131), number: 'SIR1', short_description: 'Phishing', state: '1' }],
  sn_devops_pipeline: [{ sys_id: id(141), name: 'web-release', active: 'true' }],
  sc_category: [{ sys_id: id(151), title: 'Hardware', active: 'true' }],
  sc_cat_item: [{ sys_id: HERE, name: 'Laptop' }],
  ...Object.fromEntries(['incident', 'problem', 'change_request', 'sn_customerservice_case', 'sn_hr_core_task', 'sys_user_grmember', 'rm_scrum_task', 'sn_risk_risk',
    'sn_si_playbook_execution', 'sn_devops_deploy_task', 'cmdb_rel_ci'].map((table) => [table, [{ sys_id: HERE }]])),
});

beforeEach(() => {
  process.env.LOG_LEVEL = 'error';
  client = new ServiceNowClient({ instanceUrl: 'https://dummy.service-now.com', authMethod: 'basic',
    basic: { username: 'the.account', password: 'd' }, maxRetries: 0 });
  Object.assign(instance, { tables: WORLD(), strict: false, refuses: {}, hidden: 0, noTotal: false, unreadable: [], me: undefined, written: [] });
  instance.calls.length = 0;
  resetColumnLimits();
});

/** Tool, what it needs beside the name, the argument, the name, the table that is written, its column, and the record that the name stands for. */
const NAMES: Array<[string, Args, string, string, string, string, string]> = [
  ['snow_inc_incident_add', { short_description: 'x' }, 'caller_id', 'abel.tuttle', 'incident', 'caller_id', id(1)],
  ['snow_inc_incident_add', { short_description: 'x' }, 'caller_id', 'abel.tuttle@example.com', 'incident', 'caller_id', id(1)],
  ['snow_inc_incident_add', { short_description: 'x' }, 'assignment_group', 'Network', 'incident', 'assignment_group', id(11)],
  ['snow_prb_problem_add', { short_description: 'x' }, 'assignment_group', 'Network', 'problem', 'assignment_group', id(11)],
  ['snow_chg_change_request_add', { short_description: 'x', type: 'normal' }, 'assignment_group', 'Network', 'change_request', 'assignment_group', id(11)],
  ['snow_chg_change_request_add', { short_description: 'x', type: 'normal' }, 'assigned_to', 'abel.tuttle', 'change_request', 'assigned_to', id(1)],
  ['snow_chg_change_request_add', { short_description: 'x', type: 'normal' }, 'cmdb_ci', 'srv-01', 'change_request', 'cmdb_ci', id(42)],
  ['snow_csm_csm_case_add', { short_description: 'x' }, 'account', 'Boxeo', 'sn_customerservice_case', 'account', id(61)],
  ['snow_csm_csm_case_add', { short_description: 'x' }, 'contact', 'George Warren', 'sn_customerservice_case', 'contact', id(71)],
  ['snow_csm_csm_case_add', { short_description: 'x' }, 'contact', 'gwarren@example.com', 'sn_customerservice_case', 'contact', id(71)],
  ['snow_csm_csm_case_add', { short_description: 'x' }, 'assignment_group', 'Network', 'sn_customerservice_case', 'assignment_group', id(11)],
  ['snow_hr_hr_case_add', { short_description: 'x' }, 'hr_service', 'Payroll Inquiry', 'sn_hr_core_case', 'hr_service', id(81)],
  ['snow_hr_hr_case_add', { short_description: 'x', hr_service: id(81) }, 'subject_person', 'abel.tuttle', 'sn_hr_core_case', 'subject_person', id(1)],
  ['snow_hr_hr_case_add', { short_description: 'x', hr_service: id(81) }, 'assignment_group', 'Network', 'sn_hr_core_case', 'assignment_group', id(11)],
  ['snow_hr_hr_task_add', { short_description: 'x' }, 'hr_case_sysid', 'HRC1', 'sn_hr_core_task', 'parent', id(121)],
  ['snow_hr_hr_task_add', { short_description: 'x', hr_case_sysid: id(121) }, 'assigned_to', 'abel.tuttle', 'sn_hr_core_task', 'assigned_to', id(1)],
  ['snow_hr_onboarding_case_add', { start_date: '2027-01-04' }, 'employee_sys_id', 'abel.tuttle', 'sn_hr_core_case', 'subject_person', id(1)],
  ['snow_hr_onboarding_case_add', { start_date: '2027-01-04', employee_sys_id: id(1) }, 'hr_service', 'New Hire Onboarding', 'sn_hr_core_case', 'hr_service', id(84)],
  ['snow_hr_onboarding_case_add', { start_date: '2027-01-04', employee_sys_id: id(1) }, 'department', 'Finance', 'sn_hr_core_case', 'department', id(21)],
  ['snow_hr_onboarding_case_add', { start_date: '2027-01-04', employee_sys_id: id(1) }, 'location', 'Sofia', 'sn_hr_core_case', 'location', id(31)],
  ['snow_hr_offboarding_case_add', { last_day: '2027-01-29' }, 'employee_sys_id', 'abel.tuttle', 'sn_hr_core_case', 'subject_person', id(1)],
  ['snow_hr_offboarding_case_add', { last_day: '2027-01-29', employee_sys_id: id(1) }, 'hr_service', 'Payroll Inquiry', 'sn_hr_core_case', 'hr_service', id(81)],
  ['snow_usr_user_add', { user_name: 'new', email: 'new@example.com', first_name: 'N', last_name: 'W' }, 'department', 'Finance', 'sys_user', 'department', id(21)],
  ['snow_usr_group_add', { name: 'New group' }, 'manager', 'abel.tuttle', 'sys_user_group', 'manager', id(1)],
  ['snow_usr_user_group_assign', { group_sys_id: id(11) }, 'user_sys_id', 'abel.tuttle', 'sys_user_grmember', 'user', id(1)],
  ['snow_usr_user_group_assign', { user_sys_id: id(1) }, 'group_sys_id', 'Network', 'sys_user_grmember', 'group', id(11)],
  ['snow_agile_story_add', { short_description: 'x' }, 'sprint', 'Sprint 7', 'rm_story', 'sprint', id(91)],
  ['snow_agile_story_add', { short_description: 'x' }, 'epic', 'EPIC1', 'rm_story', 'epic', id(101)],
  ['snow_agile_story_add', { short_description: 'x' }, 'assigned_to', 'abel.tuttle', 'rm_story', 'assigned_to', id(1)],
  ['snow_agile_scrum_task_add', { short_description: 'x' }, 'story_sys_id', 'STRY1', 'rm_scrum_task', 'story', id(111)],
  ['snow_agile_scrum_task_add', { short_description: 'x' }, 'assigned_to', 'abel.tuttle', 'rm_scrum_task', 'assigned_to', id(1)],
  ['snow_cat_catalog_item_add', { name: 'Laptop', short_description: 'x' }, 'category', 'Hardware', 'sc_cat_item', 'category', id(151)],
  ['snow_sec_security_incident_add', { short_description: 'x', category: 'Phishing' }, 'assignment_group', 'Network', 'sn_si_incident', 'assignment_group', id(11)],
  ['snow_sec_grc_risk_add', { name: 'x', category: 'y' }, 'owner', 'abel.tuttle', 'sn_risk_risk', 'owner', id(1)],
  ['snow_sec_security_playbook_exec', { playbook_sys_id: id(5) }, 'incident_sys_id', 'SIR1', 'sn_si_playbook_execution', 'incident', id(131)],
  ['snow_devops_devops_change_add', { short_description: 'x', environment: 'prod' }, 'assigned_to', 'abel.tuttle', 'change_request', 'assigned_to', id(1)],
  ['snow_devops_devops_change_add', { short_description: 'x', environment: 'prod' }, 'assignment_group', 'Network', 'change_request', 'assignment_group', id(11)],
  ['snow_devops_deployment_track', { environment: 'prod', artifact_name: 'web', status: 'success' }, 'pipeline', 'web-release', 'sn_devops_deploy_task', 'pipeline', id(141)],
  ['snow_core_ci_relationship_add', { child: id(42), type: id(51) }, 'parent', 'app-01', 'cmdb_rel_ci', 'parent', id(41)],
  ['snow_core_ci_relationship_add', { parent: id(41), type: id(51) }, 'child', 'srv-01', 'cmdb_rel_ci', 'child', id(42)],
  ['snow_core_ci_relationship_add', { parent: id(41), child: id(42) }, 'type', 'Runs on::Runs', 'cmdb_rel_ci', 'type', id(51)],
];

describe('ARC-09-C338 — a name becomes the one record that has it', () => {
  it.each(NAMES)('%s %j, %s: %s', async (name, more, argument, value, table, column, record) => {
    const answer = await tool(name, { ...more, [argument]: value });
    expect(bodies(table)).toHaveLength(1);
    expect(bodies(table)[0]![column]).toBe(record);
    // What the name became stands in the answer, so that the wrong Abel is seen.
    expect(answer.looked_up?.[column]).toMatchObject({ given: value, sys_id: record, name: expect.stringMatching(/./) });
  });

  it.each(NAMES.filter(([name], i) => NAMES.findIndex(([other]) => other === name) === i))('%s: a name that nobody has is refused, and nothing is written',
    async (name, more, argument) => {
      await expect(tool(name, { ...more, [argument]: 'no such name' })).rejects.toMatchObject({ code: 'NOT_FOUND', message: expect.stringMatching(/There is no .* called "no such name"/) });
      expect(instance.written).toEqual([]);
    });

  it('every writing tool that promises a name for a record is in the list above', async () => {
    const { collectToolCatalog } = await import('../../src/tools/index.js');
    type Schema = { properties?: Record<string, { type?: string; description?: string }> };
    const promised = collectToolCatalog().filter((t) => t.mutates && !t.unsupported).flatMap((t) => Object.entries((t.inputSchema as Schema).properties ?? {})
      .filter(([, s]) => s.type === 'string' && /\b(?:name|address|number)\b[^.]*\bor sys_?id|sys_?id\b[^.]*\bor\b[^.]*\b(?:name|address|number)\b/i.test(s.description ?? ''))
      .map(([argument]) => `${t.name} ${argument}`));
    // The pipeline of a change stands in its description as it was given; a change and an article are read by their number itself (ARC-09-C339).
    const elsewhere = ['snow_devops_devops_change_add pipeline', 'snow_chg_cab_meeting_schedule change_id', 'snow_kb_knowledge_article_publish sys_id'];
    expect(promised.filter((p) => !elsewhere.includes(p) && !NAMES.some(([name, , argument]) => p === `${name} ${argument}`))).toEqual([]);
    expect(promised.length).toBeGreaterThanOrEqual(35);
  });
});

describe('ARC-09-C338 — none or several', () => {
  const add = (args: Args) => tool('snow_inc_incident_add', { short_description: 'x', ...args });
  const refused = (code: string, ...parts: string[]) => ({ code, message: expect.stringMatching(new RegExp(parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*'), 's')) });

  it('several of one name are listed with what tells them apart, and nothing is written', async () => {
    instance.tables.sys_user_group!.push({ sys_id: id(13), name: 'Network', active: 'false' });
    await expect(add({ assignment_group: 'Network' })).rejects.toMatchObject(
      refused('INVALID_REQUEST', '2 groups are called "Network"', `${id(11)} (Network, true)`, `${id(13)} (Network, false)`, 'Nothing was written', 'Pass the sys_id'));
    expect(instance.written).toEqual([]);
  });

  it('one person\'s login that is another one\'s address is two people', async () => {
    instance.tables.sys_user!.push({ sys_id: id(3), user_name: 'abel.tuttle@example.com', email: '', name: 'Somebody Else', active: 'true' });
    await expect(add({ caller_id: 'abel.tuttle@example.com' })).rejects.toMatchObject(refused('INVALID_REQUEST', '2 users are called', id(1), id(3)));
  });

  it('a person\'s full name finds the person to choose, and is not taken for one', async () => {
    await expect(add({ caller_id: 'Abel Tuttle' })).rejects.toMatchObject(
      refused('NOT_FOUND', 'There is no user called "Abel Tuttle"', `${id(1)} (abel.tuttle, abel.tuttle@example.com, Abel Tuttle, true)`, 'Nothing was written'));
    expect(instance.written).toEqual([]);
  });

  it('a record that this account may not read is no "not found"', async () => {
    instance.hidden = 1;
    await expect(add({ assignment_group: 'Network' })).rejects.toMatchObject(refused('INSUFFICIENT_PRIVILEGES', 'The instance counts 1 record(s) in "sys_user_group"'));
    expect(instance.written).toEqual([]);
  });

  it('a caret begins another condition, so nothing is asked', async () => {
    await expect(add({ caller_id: 'a^ORactive=true' })).rejects.toMatchObject(refused('INVALID_REQUEST', '^ separates conditions', 'Nothing was written'));
    expect(asked('sys_user')).toEqual([]);
  });

  it('a refused sign-in ends it with one request', async () => {
    instance.refuses = { sys_user: 401 };
    await expect(add({ caller_id: 'abel.tuttle', assignment_group: 'Network' })).rejects.toMatchObject({ code: 'AUTHENTICATION_FAILED' });
    expect(instance.calls.filter((u) => /sys_user/.test(u.pathname))).toHaveLength(1);
    expect(instance.written).toEqual([]);
  });

  it('somebody who has left is told as such', async () => {
    expect((await add({ caller_id: 'beth.anglin' })).looked_up).toEqual({ caller_id: { given: 'beth.anglin', sys_id: id(2), name: 'beth.anglin, beth.anglin@example.com, Beth Anglin', active: false } });
  });

  it('(control) a sys_id goes out as it is and costs no request, an empty value stays empty, and the answer has no looked_up', async () => {
    const answer = await add({ caller_id: ` ${id(77)} `, assignment_group: '' });
    expect(bodies('incident')).toEqual([{ short_description: 'x', caller_id: id(77), assignment_group: '' }]);
    expect([...asked('sys_user'), ...asked('sys_user_group')]).toEqual([]);
    expect(answer).not.toHaveProperty('looked_up');
  });

  it('a kind of record that no page names a table for takes a sys_id only', async () => {
    await expect(tool('snow_csm_csm_case_add', { short_description: 'x', product: 'Router' })).rejects.toMatchObject(refused('INVALID_REQUEST', 'product takes a sys_id (got "Router")'));
    await expect(tool('snow_agile_epic_add', { short_description: 'x', project: 'P' })).rejects.toMatchObject(refused('INVALID_REQUEST', 'project takes a sys_id'));
    await expect(tool('snow_sec_security_playbook_exec', { playbook_sys_id: 'P', incident_sys_id: id(131) })).rejects.toMatchObject(refused('INVALID_REQUEST', 'playbook takes a sys_id'));
    expect(instance.written).toEqual([]);
  });
});

describe('ARC-09-C338 — the same names in the fields of a change', () => {
  it.each<[string, string, string, string, string]>([
    ['snow_inc_incident_modify', 'incident', 'assignment_group', 'Network', id(11)], ['snow_prb_problem_modify', 'problem', 'assigned_to', 'abel.tuttle', id(1)],
    ['snow_chg_change_request_modify', 'change_request', 'assigned_to', 'abel.tuttle', id(1)], ['snow_csm_csm_case_modify', 'sn_customerservice_case', 'account', 'Funco', id(62)],
    ['snow_hr_hr_case_modify', 'sn_hr_core_case', 'hr_service', 'Payroll Inquiry', id(81)], ['snow_usr_user_modify', 'sys_user', 'department', 'IT', id(22)],
    ['snow_usr_group_modify', 'sys_user_group', 'manager', 'abel.tuttle', id(1)], ['snow_agile_story_modify', 'rm_story', 'sprint', 'SPNT1', id(91)],
    ['snow_agile_epic_modify', 'rm_epic', 'assigned_to', 'abel.tuttle', id(1)], ['snow_agile_scrum_task_modify', 'rm_scrum_task', 'story', 'STRY1', id(111)],
    ['snow_sec_security_incident_modify', 'sn_si_incident', 'assignment_group', 'Network', id(11)],
  ])('%s', async (name, table, column, value, record) => {
    const sys_id = String((instance.tables[table]![0] as { sys_id: string }).sys_id);
    const answer = await tool(name, { sys_id, fields: { [column]: value, short_description: 'y' } });
    expect(instance.written).toEqual([{ table, sys_id, body: { [column]: record, short_description: 'y' } }]);
    expect(answer.looked_up[column].sys_id).toBe(record);
    instance.written = [];
    await expect(tool(name, { sys_id, fields: { [column]: 'no such name' } })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(instance.written).toEqual([]);
  });
});

describe('ARC-09-C338 — the two tools whose modify half took no name', () => {
  it('the category of a catalog item', async () => {
    const modify = (category: string) => tool('snow_cat_catalog_item_modify', { sys_id: HERE, fields: { category, price: '9' } });
    expect((await modify('Hardware')).looked_up.category.sys_id).toBe(id(151));
    await modify(id(151));
    expect(instance.written!.map((w) => w.body)).toEqual([{ category: id(151), price: '9' }, { category: id(151), price: '9' }]);
    instance.written = [];
    await expect(modify('Software')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(instance.written).toEqual([]);
  });

  it.each<[unknown, string]>([[['app-01', id(42)], `${id(41)},${id(42)}`], ['srv-01', id(42)], [`${id(41)},${id(42)}`, `${id(41)},${id(42)}`], ['', '']])('the CIs of a security incident: %j', async (affected_cis, stored) => {
    await tool('snow_sec_security_incident_modify', { sys_id: id(131), fields: { affected_cis } });
    expect(instance.written).toEqual([{ table: 'sn_si_incident', sys_id: id(131), body: { affected_cis: stored } }]);
  });

  it('a CI that nobody has is refused, and nothing is written', async () => {
    await expect(tool('snow_sec_security_incident_modify', { sys_id: id(131), fields: { affected_cis: ['app-01', 'gone'] } })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(instance.written).toEqual([]);
  });
});

describe('ARC-09-C338 — the HR service of an onboarding or offboarding case', () => {
  // The only name of the two that a page prints: employee-service-management/agent-workspace-for-hr-case-management/hr-agent-ws-create-ls.md.
  it('an onboarding has "New Hire Onboarding"; an offboarding has none, and the answer says how to pass one', async () => {
    await tool('snow_hr_onboarding_case_add', { employee_sys_id: id(1), start_date: '2027-01-04' });
    const { summary } = await tool('snow_hr_offboarding_case_add', { employee_sys_id: id(1), last_day: '2027-01-29' });
    expect(bodies('sn_hr_core_case').map((b) => b.hr_service)).toEqual([id(84), undefined]);
    expect(summary).toMatch(/No HR service was set: pass hr_service .*snow_hr_hr_services_index/);
  });

  it('where the instance calls it otherwise, it is asked for, and nothing is written', async () => {
    instance.tables.sn_hr_core_service = instance.tables.sn_hr_core_service!.filter((s) => s.name !== 'New Hire Onboarding');
    await expect(tool('snow_hr_onboarding_case_add', { employee_sys_id: id(1), start_date: '2027-01-04' })).rejects.toMatchObject({ code: 'NOT_FOUND',
      message: expect.stringMatching(new RegExp(`There is no HR service called "New Hire Onboarding"`)) });
    expect(instance.written).toEqual([]);
  });
});

describe('ARC-09-C338 — a relationship between two CIs', () => {
  const add = (args: Args = {}) => tool('snow_core_ci_relationship_add', { parent: 'app-01', child: 'srv-01', type: 'Runs on::Runs', ...args });

  it('is written once: the second time the one that is there comes back', async () => {
    const first = await add();
    expect(first.summary).toBe('Created CI relationship: app-01 -> srv-01 (Runs on::Runs)');
    const second = await add();
    expect(second).toMatchObject({ sys_id: first.sys_id, action: 'exists', summary: 'This CI relationship is there already: app-01 -> srv-01 (Runs on::Runs). Nothing was written.' });
    expect(bodies('cmdb_rel_ci')).toEqual([{ parent: id(41), child: id(42), type: id(51) }]);
  });

  it('(control) another type, and the other way round, is another relationship', async () => {
    await add();
    await add({ type: 'Depends on::Used by' });
    await add({ parent: 'srv-01', child: 'app-01' });
    expect(bodies('cmdb_rel_ci')).toHaveLength(3);
  });

  it('one that is counted and not shown is not written a second time', async () => {
    await add();
    instance.hidden = 1;
    await expect(add({ parent: id(41), child: id(42), type: id(51) })).rejects.toMatchObject({ code: 'INSUFFICIENT_PRIVILEGES' });
    expect(bodies('cmdb_rel_ci')).toHaveLength(1);
  });

  it('a row that the instance shows for a condition it could not read is not taken for it', async () => {
    instance.tables.cmdb_rel_ci = [{ sys_id: id(400) }];
    expect((await add()).summary).toMatch(/^Created/);
  });
});

describe('ARC-09-C338 — a list is filtered by a sys_id as well as by a name', () => {
  it.each<[string, Args, string]>([
    ['snow_hr_hr_cases_index', { subject_person: id(1) }, `subject_person=${id(1)}`],
    ['snow_hr_hr_cases_index', { subject_person: 'abel.tuttle' }, 'subject_person.user_name=abel.tuttle^ORsubject_person.email=abel.tuttle'],
    ['snow_hr_hr_cases_index', { hr_service: id(81) }, `hr_service=${id(81)}`],
    ['snow_hr_hr_cases_index', { hr_service: 'Payroll Inquiry' }, 'hr_service.name=Payroll Inquiry'],
    ['snow_csm_csm_cases_index', { account: id(61) }, `account=${id(61)}`],
    ['snow_csm_csm_cases_index', { account: 'Boxeo' }, 'account.name=Boxeo'],
    ['snow_csm_csm_cases_index', { contact: id(71) }, `contact=${id(71)}`],
    ['snow_csm_csm_cases_index', { contact: 'George Warren' }, 'contact.name=George Warren^ORcontact.email=George Warren'],
    ['snow_agile_scrum_tasks_index', { assigned_to: id(1) }, `assigned_to=${id(1)}`],
    ['snow_agile_stories_index', { sprint: 'Sprint 7' }, 'sprint.number=Sprint 7^ORsprint.short_description=Sprint 7'],
    ['snow_agile_stories_index', { sprint: id(91) }, `sprint=${id(91)}`],
    ['snow_itam_assets_index', { location: id(31) }, `location=${id(31)}`],
  ])('%s %j', async (name, args, query) => {
    Object.assign(instance.tables, { alm_asset: [{ sys_id: HERE, location: '' }], sn_hr_core_case: [{ sys_id: HERE, subject_person: '', hr_service: '', active: 'true' }], rm_scrum_task: [{ sys_id: HERE, assigned_to: '' }] });
    await tool(name, args);
    const sent = instance.calls.map((u) => u.searchParams.get('sysparm_query')).filter((q) => q && !/ISEMPTY/.test(q));
    expect(sent[0]).toBe(query);
  });

  it('a caret in the name is refused before anything is read', async () => {
    await expect(tool('snow_csm_csm_cases_index', { account: 'a^NQactive=true' })).rejects.toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringMatching(/Nothing was read/) });
    expect(instance.calls).toEqual([]);
  });
});
