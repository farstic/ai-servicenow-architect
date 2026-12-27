// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/** What nine readers found in the merged tool rows on 25.12.2026, each with the case that was missing. The ids are those of their list. */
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
type Answer = Record<string, any>;
let client: ServiceNowClient;
async function tool(name: string, args: Args = {}): Promise<Answer> {
  const { routeToolInvocation } = await import('../../src/tools/index.js');
  const flags = expandPreset('full');
  const runtime: InstanceRuntime = { label: 'dummy', url: 'https://dummy.service-now.com', environment: 'pdi', preset: 'full', flags,
    effectiveFlags: flags, toolPackage: 'full', maxRecords: 100, prodWriteAck: false, client, warnings: [] };
  return runWithInstance(runtime, () => routeToolInvocation(client, name, args)) as Promise<Answer>;
}
async function refusal(name: string, args: Args): Promise<{ code: string; message: string }> {
  let answer: Answer;
  try { answer = await tool(name, args); } catch (e) { return e as { code: string; message: string }; }
  throw new Error(`${name} was not refused: ${JSON.stringify(answer).slice(0, 300)}`);
}
const id = (n: number): string => `${n}`.padStart(32, 'a');
beforeEach(() => {
  process.env.LOG_LEVEL = 'error';
  delete process.env.SERVICENOW_USERNAME; delete process.env.SERVICENOW_BASIC_USERNAME;
  client = new ServiceNowClient({ instanceUrl: 'https://dummy.service-now.com', authMethod: 'basic', basic: { username: 'the.account', password: 'd' }, maxRetries: 0 });
  Object.assign(instance, { tables: {}, strict: false, refuses: {}, answers: {}, rule: undefined, hidden: 0, noTotal: false, unreadable: [], me: undefined, written: [] });
  instance.calls.length = 0;
  resetColumnLimits();
});

describe('C338 for every tool that writes or filters by a reference (K1, K2, K5, K7 and beside them)', () => {
  const world = (): SmallInstance['tables'] => ({
    sys_user: [{ sys_id: id(1), user_name: 'beth.anglin', email: 'beth.anglin@example.com', name: 'Beth Anglin', active: 'true' }],
    sys_user_group: [{ sys_id: id(2), name: 'Network', active: 'true' }], cmn_department: [{ sys_id: id(3), name: 'Engineering' }], cmn_location: [{ sys_id: id(4), name: 'Sofia' }],
    cmdb_ci: [{ sys_id: id(5), name: 'srv-01', sys_class_name: 'cmdb_ci_server' }], rm_story: [{ sys_id: id(6), number: 'STRY1', short_description: 's' }], sn_hr_core_case: [{ sys_id: id(7), number: 'HRC1' }],
    sn_hr_core_profile: [{ sys_id: id(8), user: ref('sys_user', id(1)) }], customer_account: [{ sys_id: id(12), name: 'Boxeo USA', number: 'A1' }], sn_customerservice_case: [],
    ...Object.fromEntries(['task', 'incident', 'problem', 'alm_asset', 'sn_vul_vulnerable_item'].map((t) => [t, [{ sys_id: id(9), sys_class_name: t }]])),
  });
  beforeEach(() => { instance.tables = world(); });

  it.each<[string, Args, Args]>([
    ['snow_tsk_task_modify', { sys_id: id(9), fields: { assigned_to: 'beth.anglin', assignment_group: 'Network' } }, { assigned_to: id(1), assignment_group: id(2) }],
    ['snow_hr_hr_profile_modify', { user_sys_id: 'beth.anglin', fields: { department: 'Engineering' } }, { department: id(3) }],
    ['snow_inc_incident_modify', { sys_id: id(9), fields: { cmdb_ci: 'srv-01' } }, { cmdb_ci: id(5) }],
    ['snow_prb_problem_modify', { sys_id: id(9), fields: { cmdb_ci: 'srv-01' } }, { cmdb_ci: id(5) }],
    ['snow_itam_asset_modify', { sys_id: id(9), fields: { assigned_to: 'beth.anglin', location: 'Sofia' } }, { assigned_to: id(1), location: id(4) }],
    ['snow_itam_asset_add', { display_name: 'x', assigned_to: 'beth.anglin' }, { assigned_to: id(1) }],
    ['snow_sec_vulnerability_modify', { sys_id: id(9), fields: { assignment_group: 'Network' } }, { assignment_group: id(2) }],
  ])('%s: the names in it become sys_ids, and an unknown one writes nothing', async (name, args, sent) => {
    const answer = await tool(name, args);
    expect(instance.written!.at(-1)!.body).toMatchObject(sent);
    expect(Object.keys(answer.looked_up)).toEqual(expect.arrayContaining(Object.keys(sent)));
    instance.written!.length = 0;
    const [column] = Object.keys(sent) as [string];
    const bad = args.fields ? { ...args, fields: { [column]: 'Nobody' } } : { ...args, [column]: 'Nobody' };
    expect((await refusal(name, bad)).code).toBe('NOT_FOUND');
    expect(instance.written).toEqual([]);
  });

  it.each<[string, Args, string]>([
    ['snow_hr_hr_tasks_index', { hr_case_sysid: 'HRC1' }, `parent=${id(7)}`], ['snow_hr_hr_case_activity_read', { hr_case_sysid: 'HRC1' }, `element_id=${id(7)}`],
    ['snow_agile_scrum_tasks_index', { story_sys_id: 'STRY1' }, 'story.number=STRY1'], ['snow_hr_hr_lifecycle_events_read', { employee_sys_id: 'beth.anglin' }, 'employee.user_name=beth.anglin'],
    ['snow_itam_assets_index', { assigned_to: 'beth.anglin' }, 'assigned_to.user_name=beth.anglin'],
  ])('%s takes what the writing tool beside it takes', async (name, args, part) => {
    Object.assign(instance.tables, { sn_hr_core_task: [], sys_journal_field: [], rm_scrum_task: [], sn_hr_le_lifecycle_event: [] });
    await tool(name, args);
    expect(instance.calls.some((u) => (u.searchParams.get('sysparm_query') ?? '').includes(part))).toBe(true);
  });

  it('S2, R7 — a list by a name that nobody has is not "none": the candidates; a name that is there leaves the list empty', async () => {
    const { code, message } = await refusal('snow_csm_csm_cases_index', { account: 'Boxeo' });
    expect([code, message.includes(id(12))]).toEqual(['NOT_FOUND', true]);
    expect((await tool('snow_csm_csm_cases_index', { account: 'Boxeo USA' })).count).toBe(0);
    instance.tables.customer_account!.push({ sys_id: id(13), name: 'Boxeo USA', number: 'A2' });
    expect((await tool('snow_csm_csm_cases_index', { account: 'Boxeo USA' })).count).toBe(0);
  });

  it('N7 — "mine" by the word that the instance fills in, wherever a user is meant', async () => {
    instance.me = id(1);
    instance.tables.sys_notif_subscription = [{ sys_id: id(40), user: ref('sys_user', id(1)) }, { sys_id: id(41), user: ref('sys_user', id(2)) }];
    expect((await tool('snow_ntf_notification_subscriptions_index', { user_sys_id: 'javascript:gs.getUserID()' })).records.map((r: Answer) => r.sys_id)).toEqual([id(40)]);
  });

  it('N4 — a CI by its name with its one active item, a risk by its number with its one control', async () => {
    const points = (table: string, columns: Record<string, string>) => Object.entries(columns).map(([element, to]) => ({ sys_id: `${table}${element}`, name: table, element, internal_type: 'reference', reference: ref('sys_db_object', to) }));
    Object.assign(instance.tables, { sn_vul_vulnerable_item: [{ sys_id: id(50), cmdb_ci: ref('cmdb_ci', id(5)), active: 'true' }], sn_risk_risk: [{ sys_id: id(51), number: 'RK1' }],
      sys_dictionary: points('sn_risk_m2m_risk_control', { r: 'sn_risk_risk', c: 'sn_compliance_control' }), sn_risk_m2m_risk_control: [{ sys_id: id(52), r: ref('x', id(51)), c: ref('x', id(53)) }], sn_compliance_control: [{ sys_id: id(53) }, { sys_id: id(54) }] });
    expect((await tool('snow_sec_vulnerabilities_index', { ci_sysid: 'srv-01' })).records).toHaveLength(1);
    expect((await tool('snow_sec_grc_controls_index', { risk_sysid: 'RK1' })).records.map((r: Answer) => r.sys_id)).toEqual([id(53)]);
  });

  it('K6 — two of one name and only one of them shown: refused, with the one that is', async () => {
    instance.tables.sys_user_group!.push({ sys_id: id(14), name: 'Network', active: 'true' });
    instance.hidden = { sys_user_group: 1 };
    const { code, message } = await refusal('snow_inc_incident_add', { short_description: 'x', assignment_group: 'Network' });
    expect([code, message.includes(id(14)), /Nothing was written\.$/.test(message)]).toEqual(['INSUFFICIENT_PRIVILEGES', true, true]);
    expect(instance.written).toEqual([]);
  });

  it('two assets with one tag, and two properties of one name: nothing is written', async () => {
    instance.tables.alm_asset = [1, 2].map((n) => ({ sys_id: id(20 + n), asset_tag: 'P1', display_name: `a${n}` }));
    instance.tables.sys_properties = [1, 2].map((n) => ({ sys_id: id(30 + n), name: 'x.y', value: `${n}` }));
    expect((await refusal('snow_itam_asset_lifecycle_track', { asset_id: 'P1', new_stage: 'In use' })).message).toContain(id(22));
    for (const [name, more] of [['snow_cfg_system_property_set', { value: '1' }], ['snow_cfg_system_property_remove', {}]] as const) {
      const { code, message } = await refusal(name, { name: 'x.y', ...more });
      expect([code, message.includes(id(31)), message.includes(id(32))]).toEqual(['INVALID_REQUEST', true, true]);
    }
    expect(instance.written).toEqual([]);
  });
});

describe('what is written, and what is said of it', () => {
  it('K3 — a code of a case is one of the choices of the instance, or nothing is written', async () => {
    instance.tables = { sn_customerservice_case: [{ sys_id: id(1), state: '1' }], sys_choice: [{ sys_id: id(2), name: 'sn_customerservice_case', element: 'resolution_code', value: '3', label: 'Solved - Fixed by Support', language: 'en', inactive: 'false' }] };
    await tool('snow_csm_csm_case_close', { sys_id: id(1), resolution_code: 'Solved - Fixed by Support', resolution_notes: 'x' });
    expect(instance.written![0]!.body.resolution_code).toBe('3');
    instance.written!.length = 0;
    expect((await refusal('snow_csm_csm_case_close', { sys_id: id(1), resolution_code: 'whatever', resolution_notes: 'x' })).message).toContain('snow_csm_csm_case_modify');
    expect(instance.written).toEqual([]);
  });

  it('K4 — the version that was published before is named when it still is', async () => {
    const version = (n: number, state: string) => ({ sys_id: id(n), number: 'KB1', version: `${n}.0`, workflow_state: state });
    instance.tables = { kb_knowledge: [version(1, 'published'), version(2, 'draft')] };
    expect((await tool('snow_kb_knowledge_article_publish', { sys_id: 'KB1' })).summary).toContain(`Still published beside it: 1.0 (published, ${id(1)})`);
  });

  it.each(['integer', 'yes_no'])('R1 — a variable of the type "%s" is refused, and not made as another one', async (type) => {
    instance.tables = { item_option_new: [] };
    expect((await refusal('snow_cat_catalog_variable_add', { cat_item_id: id(1), name: 'n', question_text: 'q', type })).message).toMatch(/is none of string, .*Nothing was written/);
    await tool('snow_cat_catalog_variable_add', { cat_item_id: id(1), name: 'n', question_text: 'q', type: '32' });
    expect(instance.written!.map((w) => w.body.type)).toEqual(['32']);
  });

  it('the order goes to the printed address, and the answer has the request that was made', async () => {
    instance.answers = { [`POST /api/sn_sc/servicecatalog/items/${id(1)}/order_now`]: () => ({ result: { sys_id: id(2), number: 'REQ1' } }) };
    expect(await tool('snow_cat_catalog_item_order', { sys_id: id(1) })).toMatchObject({ item_sys_id: id(1), sys_id: id(2), summary: `Ordered catalog item ${id(1)}: REQ1` });
  });

  it('P2, R2 — a UI policy that was made is in the list of its table', async () => {
    instance.tables = { sys_ui_policy: [], sys_db_object: [{ sys_id: id(1), name: 'incident', super_class: '' }] };
    await tool('snow_scr_ui_policy_add', { short_description: 'Lock', table: 'incident' });
    expect((await tool('snow_scr_ui_policies_index', { table: 'incident' })).ui_policies).toHaveLength(1);
  });

  it('G4, R4 — an event that was registered is found by its name', async () => {
    instance.tables = { sysevent_register: [] };
    await tool('snow_intg_event_register', { name: 'x_acme.done', table: 'incident' });
    expect((await tool('snow_intg_event_registry_index', { query: 'acme' })).records[0].event_name).toBe('x_acme.done');
  });

  it('P4, P5 — a copy has neither the count of changes nor the handle of the original', async () => {
    instance.tables = { sp_widget: [{ sys_id: id(1), name: 'Clock', id: 'widget-clock', sys_mod_count: '5' }] };
    const answer = await tool('snow_deploy_artifact_clone', { table: 'sp_widget', sys_id: id(1), new_name: 'Clock 2' });
    expect(Object.keys(instance.written![0]!.body)).toEqual(['name']);
    expect(answer.summary).toContain('the original\'s is "widget-clock"');
    expect(answer.warnings).toBeUndefined();
  });

  it('S6 — a password property that the instance encrypts: no warning, and no secret in one', async () => {
    instance.tables = { sys_properties: [{ sys_id: id(1), name: 'x.key', value: 'old', type: 'password2' }] };
    instance.rule = (_t, record) => { record.value = 'cipher'; };
    expect((await tool('snow_cfg_system_property_set', { name: 'x.key', value: 'S3cret', type: 'password2' })).warnings).toBeUndefined();
  });
});

describe('what is not known is said', () => {
  it('K8 — pending is requested, and another word that finds nothing was not checked', async () => {
    instance.tables = { sysapproval_approver: [{ sys_id: id(1), state: 'requested' }] };
    expect((await tool('snow_cat_approvals_index', { state: 'pending' })).approvals).toHaveLength(1);
    expect((await tool('snow_cat_approvals_index', { state: 'open' })).note).toMatch(/was not checked/);
  });

  it('P7 — with other capitals too, where the instance does not count them — a property that is counted and not shown is not "not found"', async () => {
    instance.tables = { sys_properties: [{ sys_id: id(1), name: 'X.url', value: '1' }] };
    expect(await tool('snow_cfg_get_properties_bulk', { names: ['x.URL', 'x.no'] })).toMatchObject({ not_found: ['x.no'] });
    instance.hidden = 1;
    const answer = await tool('snow_cfg_get_properties_bulk', { names: ['X.url'] });
    expect(answer).toMatchObject({ not_shown: ['X.url'] });
    expect(answer).not.toHaveProperty('not_found');
  });

  it('R8 — hidden records are no "there are none"', async () => {
    instance.tables = { incident: [{ sys_id: id(1), state: '6', active: 'true', category: 'x', short_description: 'vpn' }], ml_solution: [{ sys_id: id(2), active: 'true', table_name: 'incident' }] };
    instance.hidden = 1;
    for (const name of ['snow_ml_auto_categorize', 'snow_na_incident_categorize']) expect((await refusal(name, { short_description: 'vpn' })).code).toBe('INSUFFICIENT_PRIVILEGES');
  });

  it('G7 — the advice for a word in place of a level does not turn the filter around', async () => {
    instance.tables = { syslog: [], sys_choice: [{ sys_id: id(1), name: 'syslog', element: 'level', value: '0', label: 'Information', language: 'en', inactive: 'false' }] };
    const { message } = await refusal('snow_rpt_sys_log_read', { query: 'level!=information^sourceLIKEFlow' });
    expect(message).toContain('Write 0 in the place of the word');
    expect(message).not.toContain('level=0');
  });

  it('S7 — a name with a blank behind it is not vouched for', async () => {
    const { namesIn } = await import('../../src/servicenow/filter-names.js');
    expect(namesIn('priority = 1^active=true')).toEqual({ names: ['active'], unread: ['priority = 1'] });
  });

  it('G3, G5 — no figure for a direction that is not known, nor for a CI without a relationship, nor for a name that no CI has', async () => {
    instance.tables = { cmdb_ci: [{ sys_id: id(1), name: 'web01' }], cmdb_rel_ci: [] };
    expect(await tool('snow_core_analysis_impact', { ci_sys_id: 'web01' })).toMatchObject({ ci_sys_id: id(1), total_impacted: null, total_depends_on: null });
    expect((await refusal('snow_core_analysis_impact', { ci_sys_id: 'web02' })).code).toBe('NOT_FOUND');
  });

  it('S4, R5 — a question that met a 502 is asked again, and nothing says that it may have been done', async () => {
    let asked = 0;
    client = new ServiceNowClient({ instanceUrl: 'https://dummy.service-now.com', authMethod: 'basic', basic: { username: 'a', password: 'd' }, maxRetries: 1 });
    instance.answers = { 'POST /api/sn_assist/copilot/topics': () => ((asked += 1) === 1 ? { status: 502 } : { result: [] }), 'POST /api/now/v1/batch': () => ({ status: 502 }) };
    await tool('snow_na_ms_copilot_topics_read');
    expect(asked).toBe(2);
    expect((await refusal('snow_fluent_request_batch', { operations: [{ id: '1', method: 'GET', url: '/api/now/table/incident' }] })).message).not.toContain('may have been done');
  });
});

describe('a playbook (P3, M3, M4, P8)', () => {
  const play = (steps: unknown[], more: Args = {}) => tool('snow_orch_playbook_exec', { playbook: { name: 'p', steps }, ...more });
  const add = (table: string, more: Args = {}) => ({ tool_name: 'snow_core_record_add', args_template: { table, fields: { name: 'x' } }, ...more });

  it('the switch of a table is asked before the first step, and one that is not known yet is marked', async () => {
    const { routeToolInvocation } = await import('../../src/tools/index.js');
    const flags = { ...expandPreset('full'), SCRIPTING_ENABLED: 'false' as const };
    const runtime = { label: 'd', url: 'https://dummy.service-now.com', environment: 'pdi', preset: 'custom', flags, effectiveFlags: flags, toolPackage: 'full', maxRecords: 100, prodWriteAck: false, client, warnings: [] } as unknown as InstanceRuntime;
    instance.tables = { u_note: [], sys_script: [] };
    const run = (dry_run: boolean, steps: unknown[]) => runWithInstance(runtime, () => routeToolInvocation(client, 'snow_orch_playbook_exec', { playbook: { steps }, dry_run, context: { t: 'sys_script' } })) as Promise<Answer>;
    expect((await run(true, [add('u_note'), add('sys_script')])).steps.map((s: Answer) => s.not_allowed)).toEqual([undefined, expect.stringContaining('SCRIPTING_ENABLED')]);
    await expect(run(false, [add('u_note'), add('sys_script')])).rejects.toMatchObject({ code: 'SCRIPTING_NOT_ENABLED' });
    expect(instance.written).toEqual([]);
    // What the context gives is known now; what an earlier step gives is not.
    expect((await run(true, [add('{{context.t}}')])).steps[0].not_allowed).toContain('SCRIPTING_ENABLED');
    await expect(run(false, [add('u_note'), add('{{context.t}}')])).rejects.toMatchObject({ code: 'SCRIPTING_NOT_ENABLED' });
    await expect(runWithInstance(runtime, () => routeToolInvocation(client, 'snow_orch_playbook_exec', { playbook: { steps: [add('u_note'), add('{{context.tables[0]}}')] }, dry_run: false, context: { tables: ['sys_script'] } }))).rejects.toMatchObject({ code: 'SCRIPTING_NOT_ENABLED' });
    const ops = [{ id: '1', method: 'POST', url: '/api/now/table/sys_script', body: {} }];
    await expect(runWithInstance(runtime, () => routeToolInvocation(client, 'snow_orch_playbook_exec', { playbook: { steps: [{ tool_name: 'snow_fluent_request_batch', args_template: { operations: '{{context.ops}}' } }] }, dry_run: false, context: { ops } }))).rejects.toMatchObject({ code: 'SCRIPTING_NOT_ENABLED' });
    expect((await run(true, [add('u_note'), add('{{steps[0].result.table}}')])).steps[1].not_checked).toMatch(/known only when it runs/);
    expect((await run(true, [{ tool_name: 'snow_atf_atf_step_add', args_template: { test: id(1), step_config: 'Run Server Side Script' } }])).steps[0].not_allowed).toContain('SCRIPTING_ENABLED');
  });

  it('the list of tools that ask by their table is the one in the source', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { BY_TABLE } = await import('../../src/utils/table-family.js');
    const at = new URL('../../src/tools/', import.meta.url);
    const found = readdirSync(at).flatMap((file) => readFileSync(new URL(file, at), 'utf8').split(/\n {4}(?=case ')/).filter((part) => part.includes('requireForTable(args.')).map((part) => /^case '(snow_\w+)'/.exec(part)?.[1])).filter(Boolean);
    expect(Object.keys(BY_TABLE).sort()).toEqual(found.sort());
  });

  it('a refused sign-in ends it, also at a delete and inside a step that tells its items', async () => {
    instance.tables = { u_note: [1, 2].map((n) => ({ sys_id: id(n) })), cmdb_ci: [1, 2].map((n) => ({ sys_id: id(n), operational_status: '1', sys_updated_on: '2020-01-01 00:00:00' })), cmdb_rel_ci: [] };
    instance.refuses = { DELETE: 401, [`PATCH /api/now/table/cmdb_ci/${id(2)}`]: 401 };
    const remove = (n: number) => ({ tool_name: 'snow_core_record_remove', args_template: { table: 'u_note', sys_id: id(n) }, on_error: 'continue' });
    expect(await play([remove(1), remove(2)], { dry_run: false })).toMatchObject({ halted_at_step: 0 });
    const retire = { tool_name: 'snow_cmdb_reconcile', args_template: { action: 'retire_stale', targets: [id(1), id(2)], dry_run: false }, on_error: 'continue' };
    expect(await play([retire, add('u_note')], { dry_run: false })).toMatchObject({ halted_at_step: 0, not_tried: [{ step_index: 1 }] });
  });

  it('a step whose value is not there, too', async () => {
    instance.tables = { u_note: [] };
    expect(await play([add('u_note'), add('{{steps[0].result.nothing}}')], { dry_run: false })).toMatchObject({ halted_at_step: 1, halt_reason: expect.stringContaining('sent nothing') });
  });

  it('a step that failed under stop: where and why stand in front of the steps', async () => {
    instance.tables = { u_note: [] };
    instance.refuses = { 'POST /api/now/table/u_note': 403 };
    expect(await play([add('u_note'), add('u_note')], { dry_run: false })).toMatchObject({ halted_at_step: 0, halt_reason: expect.stringContaining('failed:') });
  });
});

describe('an answer that is cut (S3, P8, M8, B1, B5, D5)', () => {
  const long = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i, text: 'x'.repeat(200) }));
  const page = { count: 50, total: 500, limit: 50, offset: 100, truncated: true, next_offset: 150, read_from: { table: 't', query: null } };
  const cut = async (answer: unknown, mutates = false): Promise<Answer> => {
    const { capResult } = await import('../../src/utils/result-size.js');
    const { text } = capResult(answer, 5_000, mutates);
    expect(text.length).toBeLessThanOrEqual(5_000);
    return JSON.parse(text) as Answer;
  };

  it('writes are not asked for again, and warnings stay whole; a read is told to ask for less', async () => {
    const batch = await cut({ summary: 's', warnings: long(3), results: long(50) }, true);
    expect([batch.warnings.length, batch.cut_list]).toEqual([3, 'results']);
    expect(batch.hint).toMatch(/do not send the call again/);
    expect((await cut({ summary: 's', reports: long(50) })).hint).toMatch(/^Narrow the query or lower `limit`/);
  });

  it.each([['filter_not_checked', ['zz=1']], ['fields_not_returned', ['zz']], ['tables', ['incident', 'task']]])('%s in front of the rows: it is still a page, and the next one begins after the rows that are left', async (key, words) => {
    const answer = await cut({ ...page, [key]: words, rows: long(50) });
    expect([answer.count, answer.next_offset]).toEqual([answer.rows.length, 100 + answer.rows.length]);
  });

  it('a second list does not change the page of the first, and a number to go on from goes only with its own list', async () => {
    const two = await cut({ ...page, count: 1, rows: long(1), others: long(50) });
    expect([two.count, two.next_offset, two.cut_list]).toEqual([1, 150, 'others']);
    expect(await cut({ next_offset: 700, orphans: long(50) })).not.toHaveProperty('next_offset');
  });

  it('what this call did, and not what its tool can do, decides the words', async () => {
    const { wroteSomething } = await import('../../src/utils/result-size.js');
    const batch = { name: 'snow_fluent_request_batch', mutates: true };
    expect(wroteSomething(batch, { operations: [{ method: 'GET' }, { method: 'post' }] }, {})).toBe(true);
    expect(wroteSomething(batch, { operations: [{ method: 'GET' }] }, {})).toBe(false);
    expect(wroteSomething({ name: 'x', mutates: true }, {}, { dry_run: true })).toBe(false);
    expect(wroteSomething({ name: 'x', mutates: true }, {}, { action: 'dry_run' })).toBe(false);
    expect(wroteSomething({ name: 'x', mutates: true }, {}, {})).toBe(true);
    expect(wroteSomething({ name: 'x', mutates: false }, {}, {})).toBe(false);
  });

  it('two long lists: both are cut, and no row in its middle', async () => {
    const answer = await cut({ a: long(40), b: long(50) });
    expect(answer.cut_list).toEqual(['b', 'a']);
    expect(answer.returned).toEqual({ b: 1, a: answer.a.length });
  });
});
