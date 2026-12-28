// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C347 — the table that holds it.
 *
 * "The contracts of this asset" were all contracts, because an asset is no column of a contract; the scores of an indicator were none, because the old table is emptied;
 * a product was a service. Each answer names the table that was read.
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
const NOW = new Date().toISOString().slice(0, 19).replace('T', ' ');
/** The rows of the dictionary that say which column of a table points where. */
const points = (table: string, columns: Record<string, string>): SmallInstance['tables'][string] => Object.entries(columns)
  .map(([element, to]) => ({ sys_id: `${table}${element}`, name: table, element, internal_type: 'reference', reference: ref('sys_db_object', to) }));

beforeEach(() => {
  process.env.LOG_LEVEL = 'error';
  client = new ServiceNowClient({ instanceUrl: 'https://dummy.service-now.com', authMethod: 'basic', basic: { username: 'the.account', password: 'd' }, maxRetries: 0 });
  Object.assign(instance, { tables: {}, strict: false, refuses: {}, answers: {}, rule: undefined, hidden: 0, noTotal: false, unreadable: [], me: undefined, written: [] });
  instance.calls.length = 0;
  resetColumnLimits();
});

/** Tool, the argument that names the one side, the link table with its columns, the table that is listed, its key in the answer, and the page's columns of a row. */
const LINKS: Array<[string, string, string, Record<string, string>, string, string]> = [
  ['snow_itam_asset_contracts_index', 'asset_sys_id', 'clm_m2m_contract_asset', { u_asset: 'alm_asset', u_contract: 'ast_contract' }, 'ast_contract', 'contracts'],
  ['snow_sec_grc_controls_index', 'risk_sysid', 'sn_risk_m2m_risk_control', { u_risk: 'sn_risk_risk', u_control: 'sn_compliance_control' }, 'sn_compliance_control', 'records'],
];

describe('ARC-09-C347 — a link between two records stands in a table of its own', () => {
  it.each(LINKS)('%s by %s: those that %s ties to it, and not all of them', async (name, argument, link, columns, table, key) => {
    const [from, to] = Object.keys(columns) as [string, string];
    instance.tables = { sys_dictionary: points(link, columns), [link]: [{ sys_id: id(90), [from]: ref('x', id(1)), [to]: ref('y', id(11)) }],
      [table]: [{ sys_id: id(11), active: 'true', number: 'A' }, { sys_id: id(12), active: 'true', number: 'B' }] };
    const answer = await tool(name, { [argument]: id(1) });
    expect(answer[key].map((r: Answer) => r.sys_id)).toEqual([id(11)]);
    expect(answer.read_from.table).toBe(table);
    expect((await tool(name, { [argument]: id(2) })).summary).toContain(`${link} has no row for it`);
    instance.tables.sys_dictionary = [];
    expect((await refusal(name, { [argument]: id(1) })).message).toMatch(/does not show which columns those are\. Leave .* out/);
  });

  it('the CIs of a service are those of svc_ci_assoc, and its direct relationships stand beside them', async () => {
    instance.tables = { cmdb_ci_service: [{ sys_id: id(1), name: 'Mail' }], sys_dictionary: points('svc_ci_assoc', { service_id: 'cmdb_ci_service', ci_id: 'cmdb_ci' }),
      svc_ci_assoc: [{ sys_id: id(90), service_id: ref('cmdb_ci_service', id(1)), ci_id: ref('cmdb_ci', id(11)), 'ci_id.name': 'mx-01', 'ci_id.sys_class_name': 'cmdb_ci_server' }],
      cmdb_rel_ci: [{ sys_id: id(91), parent: ref('cmdb_ci', id(1)), child: ref('cmdb_ci', id(12)), type: 'x' }] };
    const answer = await tool('snow_core_service_mapping_summary_read', { service_sys_id: id(1) });
    expect(answer).toMatchObject({ service: { name: 'Mail' }, related_cis_count: 1, related_cis: [{ sys_id: id(11), name: 'mx-01' }], read_from: { table: 'svc_ci_assoc' } });
    expect(answer.direct_relationships).toHaveLength(1);
    delete instance.tables.sys_dictionary;
    expect(await tool('snow_core_service_mapping_summary_read', { service_sys_id: id(1) })).toMatchObject({ related_cis: null, note: expect.stringContaining('is not known'), direct_relationships: [{}] });
  });

  it('an item stands in the category of its own field and in those of sc_cat_item_category', async () => {
    instance.tables = { sc_category: [{ sys_id: id(1), title: 'Laptops', active: 'true' }], sys_dictionary: points('sc_cat_item_category', { sc_cat_item: 'sc_cat_item', sc_category: 'sc_category' }),
      sc_cat_item_category: [{ sys_id: id(90), sc_cat_item: ref('sc_cat_item', id(12)), sc_category: ref('sc_category', id(1)) }],
      sc_cat_item: [11, 12, 13].map((n) => ({ sys_id: id(n), name: `i${n}`, active: 'true', category: ref('sc_category', n === 11 ? id(1) : id(2)) })) };
    const answer = await tool('snow_cat_catalog_items_index', { category: 'Laptops' });
    expect(answer.catalog_items.map((i: Answer) => i.name)).toEqual(['i11', 'i12']);
    expect(answer.shown).toBe('active items only');
  });
});

describe('ARC-09-C347 — a list that is not whole says so', () => {
  const link = (n: number, item: number, category = 1) => ({ sys_id: id(n), sc_cat_item: ref('sc_cat_item', id(item)), sc_category: ref('sc_category', id(category)) });
  beforeEach(() => {
    instance.tables = { sc_category: [{ sys_id: id(1), title: 'Laptops' }, { sys_id: id(2), title: 'Laptops' }], sys_dictionary: points('sc_cat_item_category', { sc_cat_item: 'sc_cat_item', sc_category: 'sc_category' }),
      sc_cat_item_category: [link(90, 13, 2)], sc_cat_item: [11, 12, 13].map((n) => ({ sys_id: id(n), name: `i${n}`, active: 'true', category: ref('sc_category', n === 13 ? id(3) : id(n - 10)) })) };
  });

  it('two categories of one title: the items of both', async () => {
    const answer = await tool('snow_cat_catalog_items_index', { category: 'Laptops' });
    expect(answer.catalog_items.map((i: Answer) => i.name)).toEqual(['i11', 'i12', 'i13']);
    expect(answer.categories).toEqual([id(1), id(2)]);
  });

  it.each([['110 links', () => { instance.tables.sc_cat_item_category = Array.from({ length: 110 }, (_, n) => link(1_000 + n, 2_000 + n)); }], ['no dictionary', () => { delete instance.tables.sys_dictionary; }]])('%s: the items of the category itself, and a note', async (_what, change) => {
    change();
    const answer = await tool('snow_cat_catalog_items_index', { category: id(1) });
    expect(answer.catalog_items.map((i: Answer) => i.name)).toEqual(['i11']);
    expect(answer.note).toMatch(/through sc_cat_item_category are not in this list/);
  });

  it('a column that a field rule hides is no "nothing is linked"', async () => {
    instance.tables = { ...instance.tables, alm_asset: [{ sys_id: id(1), asset_tag: 'P1' }], sys_dictionary: points('clm_m2m_contract_asset', { u_a: 'alm_asset', u_c: 'ast_contract' }), clm_m2m_contract_asset: [{ sys_id: id(5), u_a: ref('alm_asset', id(1)) }], ast_contract: [] };
    expect((await refusal('snow_itam_asset_contracts_index', { asset_sys_id: 'P1' })).message).toContain('u_c');
  });

  it('a service without a row in svc_ci_assoc: not known, and not "0 CIs"', async () => {
    instance.tables = { cmdb_ci_service: [{ sys_id: id(1), name: 'Mail' }], sys_dictionary: points('svc_ci_assoc', { service_id: 'cmdb_ci_service_auto', ci_id: 'cmdb_ci' }), svc_ci_assoc: [], cmdb_rel_ci: [] };
    expect(await tool('snow_core_service_mapping_summary_read', { service_sys_id: id(1) })).toMatchObject({ related_cis_count: null, note: expect.stringContaining('mapped application services only') });
  });
});

describe('ARC-09-C347 — an older and a newer table', () => {
  const PAIRS: Array<[string, Args, string, string, string]> = [
    ['snow_hr_hr_document_templates_index', {}, 'templates', 'sn_doc_template', 'sn_hr_core_document_template'],
    ['snow_perf_pa_dashboards_index', { query: 'Sales' }, 'dashboards', 'par_dashboard', 'pa_dashboards'],
    ['snow_rpt_reports_index', { search: 'Sales' }, 'reports', 'par_visualization', 'sys_report'],
    ['snow_va_va_topics_full_index', {}, 'topics', 'sys_cb_topic', 'sys_cs_topic'],
    ['snow_na_virtual_agent_topics_read', {}, 'topics', 'sys_cb_topic', 'sys_cs_topic'],
  ];
  const row = (n: number) => ({ sys_id: id(n), name: 'Sales', title: 'Sales', active: 'true' });

  it.each(PAIRS)('%s %j: both are read, and each row says where it stands', async (name, args, key, newer, older) => {
    instance.tables = { [newer]: [row(1), { ...row(3), name: 'Other', title: 'Other', active: 'false' }], [older]: [row(2)] };
    const answer = await tool(name, args);
    expect(new Set(answer[key].map((r: Answer) => r.record_table))).toEqual(new Set([newer, older]));
    expect(answer[key]).toHaveLength(2);
    expect(Object.keys(answer.pages_read).sort()).toEqual([newer, older].sort());
  });

  it.each(PAIRS)('%s %j: a table that the instance does not have is told, and not "none"; without both it is the error', async (name, args, key, newer, older) => {
    instance.tables = { [older]: [row(2)] };
    const answer = await tool(name, args);
    expect(answer[key].map((r: Answer) => r.record_table)).toEqual([older]);
    expect(answer.not_read).toHaveProperty(newer);
    expect(answer.summary).toContain(`Not read: ${newer}`);
    instance.tables = {};
    expect((await refusal(name, args)).code).toBe('INVALID_REQUEST');
  });

  it.each([false, true])('the title stands under another name, or the table has none of them (nothing for a name that cannot be read: %s)', async (strict) => {
    instance.strict = strict;
    instance.tables = { par_visualization: [{ sys_id: id(1), name: 'Sales' }], sys_report: [{ sys_id: id(2), title: 'Sales' }] };
    expect((await tool('snow_rpt_reports_index', { search: 'Sales' })).reports).toHaveLength(2);
    instance.tables = { par_visualization: [{ sys_id: id(1), label: 'Sales' }], sys_report: [{ sys_id: id(2), title: 'Sales' }], sys_metadata: [{ sys_id: id(3), label: 'x' }] };
    resetColumnLimits();
    expect((await tool('snow_rpt_reports_index', { search: 'Sales' })).not_read).toHaveProperty('par_visualization');
    expect((await refusal('snow_deploy_artifact_query', { name: 'x' })).code).toBe('INVALID_REQUEST');
  });

  it.each([false, true])('N2, N3 — a column that a tool chose and the table does not have: refused, and nobody else\'s messages (%s)', async (strict) => {
    instance.strict = strict;
    instance.tables = { sys_cs_message: [{ sys_id: id(1), message: 'hello', sys_created_on: NOW }], sys_cs_conversation: [{ sys_id: id(2), consumer: 'x', sys_created_on: NOW }], sys_user: [{ sys_id: id(3), user_name: 'abel', email: '' }] };
    expect((await refusal('snow_va_va_conversation_read', { conversation_id: id(9) })).message).toContain('"conversation"');
    expect((await refusal('snow_va_va_conversations_index', { user_sys_id: id(3) })).message).toContain('"user"');
    expect((await refusal('snow_va_va_conversation_read', { conversation_id: 'session-1' })).message).toContain('takes a sys_id');
  });

  it('a refused sign-in ends it', async () => {
    instance.tables = { sys_cb_topic: [], sys_cs_topic: [] };
    instance.refuses = { sys_cb_topic: 401 };
    expect((await refusal('snow_va_va_topics_full_index', {})).code).toBe('AUTHENTICATION_FAILED');
    expect(instance.calls).toHaveLength(1);
  });

  it('a change goes to the designed topic, and a live copy is refused', async () => {
    instance.tables = { sys_cb_topic: [row(1)], sys_cs_topic: [row(2)] };
    await tool('snow_va_va_topic_modify', { sys_id: id(1), fields: { name: 'x' } });
    expect((await refusal('snow_va_va_topic_modify', { sys_id: id(2), fields: { name: 'x' } })).message).toMatch(/is a live copy .*Nothing was written\.$/);
    expect(instance.written).toEqual([expect.objectContaining({ table: 'sys_cb_topic', sys_id: id(1) })]);
    expect((await tool('snow_va_va_topic_read', { sys_id: id(2) })).record_table).toBe('sys_cs_topic');
  });
});

describe('ARC-09-C347 — the scores of an indicator come from the Scorecards API', () => {
  const asked: URL[] = [];
  const scores = (...values: Array<[string, number | null]>): void => {
    asked.length = 0;
    instance.answers = { 'GET /api/now/pa/scorecards': ({ url }) => { asked.push(url); return { result: [{ name: 'Open incidents', aggregate: { display_value: '7d running SUM', value: 'x' }, unit: { display_value: '#', value: 'u' }, direction_label: 'Minimize', value: values[0]?.[1],
      scores: values.map(([start_at, value]) => ({ start_at, end_at: start_at, value, period: start_at })) }] }; } };
  };

  it('the latest, the one before it, and the way between them', async () => {
    scores(['2026-12-03', 5], ['2026-12-04', 7]);
    expect(await tool('snow_perf_pa_scorecard_read', { indicator_sys_id: id(1) })).toMatchObject({ indicator: { name: 'Open incidents', unit: '#' }, aggregate: '7d running SUM', current_value: 7, previous_value: 5, trend: 'up', last_collected: '2026-12-04' });
    expect(asked[0]!.searchParams.get('sysparm_uuid')).toBe(id(1));
    scores(['2026-12-04', 7]);
    expect((await tool('snow_perf_pa_scorecard_read', { indicator_sys_id: id(1) })).trend).toBe('unknown: there is one score');
  });

  it('a period, the oldest first, and one element of a breakdown', async () => {
    scores(['2026-12-04', 7], ['2026-12-02', 1], ['2026-12-03', 5]);
    const answer = await tool('snow_perf_pa_time_series_read', { indicator_sys_id: id(1), breakdown_sys_id: id(2), element_sys_id: id(3), start_date: '2026-12-01', end_date: '2026-12-31', limit: 2 });
    expect(answer).toMatchObject({ total: 3, truncated: true, scores: [{ value: 5 }, { value: 7 }] });
    expect(Object.fromEntries(asked[0]!.searchParams)).toMatchObject({ sysparm_display: 'all', sysparm_uuid: `${id(1)}:${id(2)}:${id(3)}`, sysparm_from: '2026-12-01', sysparm_to: '2026-12-31' });
    expect((await refusal('snow_perf_pa_scorecard_read', { indicator_sys_id: id(1), breakdown_sys_id: id(2) })).message).toContain('pass both');
  });

  it('no card is no score of 0', async () => {
    instance.answers = { 'GET /api/now/pa/scorecards': () => ({ result: [] }) };
    expect((await refusal('snow_perf_pa_scorecard_read', { indicator_sys_id: id(1) }))).toMatchObject({ code: 'NOT_FOUND', message: expect.stringContaining('pa_viewer') });
  });
});

describe('ARC-09-C347 — one table instead of another', () => {
  it('products are product models, and collection jobs are sysauto_pa', async () => {
    instance.tables = { cmdb_model: [{ sys_id: id(1), name: 'Router' }], sysauto_pa: [{ sys_id: id(2), name: 'Daily', active: 'true' }] };
    expect((await tool('snow_csm_csm_products_index')).read_from.table).toBe('cmdb_model');
    expect((await tool('snow_perf_pa_jobs_index')).read_from.table).toBe('sysauto_pa');
  });

  it('the vulnerabilities of a CI are its active items; without a CI it is the library, and the answer says so', async () => {
    instance.tables = { sn_vul_vulnerable_item: [{ sys_id: id(1), cmdb_ci: ref('cmdb_ci', id(5)), active: 'true' }, { sys_id: id(2), cmdb_ci: ref('cmdb_ci', id(5)), active: 'false' }, { sys_id: id(3), cmdb_ci: ref('cmdb_ci', id(6)), active: 'true' }],
      sn_vul_entry: [{ sys_id: id(9) }] };
    const answer = await tool('snow_sec_vulnerabilities_index', { ci_sysid: id(5) });
    expect(answer.records.map((r: Answer) => r.sys_id)).toEqual([id(1)]);
    expect((await tool('snow_sec_vulnerabilities_index')).what).toMatch(/library .*not findings/);
  });

  it('a UI policy is found by its short description', async () => {
    instance.tables = { sys_ui_policy: [1, 2].map((n) => ({ sys_id: id(n), short_description: n === 1 ? 'Lock priority' : 'Other', active: 'true' })) };
    expect((await tool('snow_deploy_artifact_query', { name: 'lock', type: 'ui_policy' })).artifacts.map((a: Answer) => a.sys_id)).toEqual([id(1)]);
  });

  it('an artifact is found by sys_name, and an unknown type is refused', async () => {
    instance.tables = { sys_metadata: [{ sys_id: id(1), sys_name: 'My rule', sys_class_name: 'sys_script' }, { sys_id: id(2), sys_name: 'Other', sys_class_name: 'sys_script' }] };
    expect((await tool('snow_deploy_artifact_query', { name: 'rule' })).artifacts.map((a: Answer) => a.sys_id)).toEqual([id(1)]);
    expect((await refusal('snow_deploy_artifact_query', { name: 'rule', type: 'sys_user' })).message).toMatch(/type is one of business_rule/);
  });

  it.each([['its scope', 'x_acme_app'], ['its name', 'Acme'], ['its sys_id', 'b'.repeat(32)]])('the artifacts and the components of an application, by %s', async (_what, scope) => {
    const of = (n: number, app: string, name: string) => ({ sys_id: id(n), name: `n${n}`, sys_name: `n${n}`, sys_scope: ref('sys_scope', app.repeat(32)), 'sys_scope.scope': name, 'sys_scope.name': app === 'b' ? 'Acme' : 'Other' });
    instance.tables = { sys_scope: [{ sys_id: 'b'.repeat(32), scope: 'x_acme_app', name: 'Acme' }] };
    for (const table of ['sys_metadata', 'sys_ux_macroponent']) instance.tables[table] = [of(1, 'b', 'x_acme_app'), of(2, 'c', 'x_other')];
    expect((await tool('snow_deploy_artifact_query', { name: 'n', scope })).artifacts.map((a: Answer) => a.sys_id)).toEqual([id(1)]);
    expect((await tool('snow_ws_uib_components_index', { scope })).components.map((a: Answer) => a.sys_id)).toEqual([id(1)]);
    if (/^b+$/.test(scope)) return;
    for (const [name, args] of [['snow_deploy_artifact_query', { name: 'n' }], ['snow_ws_uib_components_index', {}]] as const) {
      expect(await refusal(name, { ...args, scope: `${scope}_2` })).toMatchObject({ code: 'NOT_FOUND', message: expect.stringContaining(`no application called "${scope}_2"`) });
    }
  });

  it('the history of a property goes by its sys_id, the newest first, and no rows is not "never changed"', async () => {
    const audit = (n: number, key: string) => ({ sys_id: id(n), tablename: 'sys_properties', documentkey: key, fieldname: 'value', oldvalue: 'a', newvalue: `${n}`, sys_created_on: `2026-12-0${n}` });
    instance.tables = { sys_properties: [{ sys_id: id(50), name: 'x.y', value: '1' }], sys_audit: [audit(1, id(50)), audit(2, id(50)), audit(3, id(51))] };
    expect((await tool('snow_cfg_property_history_read', { name: 'x.y' })).history.map((h: Answer) => h.newvalue)).toEqual(['2', '1']);
    instance.tables.sys_audit = [audit(3, id(51))];
    expect((await tool('snow_cfg_property_history_read', { name: 'x.y' })).note).toMatch(/or sys_properties is not audited/);
  });

  it('the pages of a portal are those that its record names', async () => {
    instance.tables = { sp_portal: [{ sys_id: id(1), title: 'Employees', homepage: ref('sp_page', id(11)), login_page: ref('sp_page', id(12)), theme: ref('sp_theme', id(13)) }],
      sp_page: [11, 12, 13].map((n) => ({ sys_id: id(n), title: `p${n}`, id: `p${n}` })) };
    const answer = await tool('snow_portal_portal_pages_index', { portal_sys_id: id(1) });
    expect(answer.pages.map((p: Answer) => [p.id, p.named_as])).toEqual([['p11', ['homepage']], ['p12', ['login_page']]]);
    expect(answer.note).toContain('belongs to no single portal');
  });

  it('"deployments" are update sets marked complete, the newest first', async () => {
    instance.tables = { sys_update_set: [{ sys_id: id(1), name: 'a', state: 'complete', sys_updated_on: NOW }] };
    expect(await tool('snow_deploy_deployment_history_index')).toMatchObject({ what: expect.stringContaining('app installs are not included'), read_from: { query: expect.stringContaining('ORDERBYDESCsys_updated_on') } });
  });

  it('flow runs: by the state that the record stores, as the instance calls it', async () => {
    const run = (n: number, state: string) => ({ sys_id: id(n), flow: ref('sys_hub_flow', id(2)), state, sys_created_on: NOW });
    instance.capitals = true;
    instance.tables = { sys_flow_context: [run(1, 'COMPLETE'), run(3, 'ERROR')], sys_db_object: [],
      sys_choice: ['Complete', 'Error', 'Cancelled'].map((label) => ({ name: 'sys_flow_context', element: 'state', label, value: label.toUpperCase(), language: 'en', inactive: 'false' })) };
    const found = async (name: string, args: Args) => (await tool(name, { flow_sys_id: id(2), ...args })).records.map((r: Answer) => r.sys_id);
    expect([await found('snow_flow_flow_executions_index', { status: 'error' }), await found('snow_flow_flow_executions_index', { status: 'complete' }), await found('snow_flow_flow_error_log_read', {})])
      .toEqual([[id(3)], [id(1)], [id(3)]]);
    expect((await refusal('snow_flow_flow_executions_index', { flow_sys_id: id(2), status: 'failed' })).message).toMatch(/It has COMPLETE \(Complete\), ERROR/);
    instance.capitals = undefined;
  });

  it('flow runs: the answer says how long they are kept, and a state that the table does not have is refused', async () => {
    instance.tables = { sys_flow_context: [{ sys_id: id(1), flow: ref('sys_hub_flow', id(2)), u_status: 'COMPLETE', sys_created_on: NOW }], sys_db_object: [],
      sys_choice: [{ name: 'sys_flow_context', element: 'state', label: 'Error', value: 'ERROR', language: 'en', inactive: 'false' }] };
    expect((await tool('snow_flow_flow_executions_index', { flow_sys_id: id(2) })).kept).toMatch(/two weeks/);
    for (const strict of [false, true]) for (const [name, args] of [['snow_flow_flow_executions_index', { status: 'error' }], ['snow_flow_flow_error_log_read', {}]] as const) {
      instance.strict = strict;
      resetColumnLimits();
      expect((await refusal(name, { flow_sys_id: id(2), ...args })).message).toContain('"state"');
    }
  });
});
