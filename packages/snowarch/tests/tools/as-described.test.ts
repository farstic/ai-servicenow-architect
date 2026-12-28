// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C350 — the description promises what the tool does.
 *
 * "Get full details of a catalog item including its variables" read one record and no variable; NOT LIKE was sent as `=`; a search for two words looked for them as one
 * phrase; and a record without a script had passed its validation.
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
const points = (table: string, columns: Record<string, string>): SmallInstance['tables'][string] => Object.entries(columns)
  .map(([element, to]) => ({ sys_id: `${table}${element}`, name: table, element, internal_type: 'reference', reference: ref('sys_db_object', to) }));

beforeEach(() => {
  process.env.LOG_LEVEL = 'error';
  client = new ServiceNowClient({ instanceUrl: 'https://dummy.service-now.com', authMethod: 'basic', basic: { username: 'the.account', password: 'd' }, maxRetries: 0 });
  Object.assign(instance, { tables: {}, strict: false, refuses: {}, answers: {}, rule: undefined, hidden: 0, noTotal: false, unreadable: [], me: undefined, written: [] });
  instance.calls.length = 0;
  resetColumnLimits();
});

describe('ARC-09-C350 — plain English', () => {
  it('a change in plain English is refused too, the tool is marked for it, and a playbook with it does not begin', async () => {
    const { code, message } = await refusal('snow_core_natural_language_modify', { instruction: 'set the priority to 2', table: 'incident' });
    expect([code, message]).toEqual(['UNSUPPORTED_ON_THIS_INSTANCE', expect.stringContaining('snow_core_record_modify')]);
    const { collectToolCatalog } = await import('../../src/tools/index.js');
    expect(collectToolCatalog().find((t) => t.name === 'snow_core_natural_language_modify')).toMatchObject({ unsupported: true, description: expect.stringMatching(/^\[Unsupported\]/) });
    instance.tables = { incident: [] };
    await refusal('snow_orch_playbook_exec', { name: 'x', dry_run: false, steps: [
      { tool_name: 'snow_core_record_add', args_template: { table: 'incident', fields: { short_description: 'a' } } },
      { tool_name: 'snow_core_natural_language_modify', args_template: { instruction: 'x', table: 'incident' } }] });
    expect(instance.written).toEqual([]);
  });

  it('is refused before anything is asked, and the way that works is named', async () => {
    const { code, message } = await refusal('snow_core_natural_language_query', { query: 'all my incidents' });
    expect(code).toBe('UNSUPPORTED_ON_THIS_INSTANCE');
    expect(message).toContain('snow_core_records_query');
    expect(instance.calls).toEqual([]);
  });
});

describe('ARC-09-C350 — snow_fluent_query', () => {
  const sent = async (args: Args): Promise<string> => (await tool('snow_fluent_query', { table: 'incident', ...args })).query;
  beforeEach(() => { instance.tables = { incident: [{ sys_id: id(1), number: 'INC1', priority: '1', active: 'true', short_description: 'a', assigned_to: ref('sys_user', id(9), 'Abel') }] }; });

  it.each<[unknown[], string]>([
    [['assigned_to', 'ISEMPTY'], 'assigned_toISEMPTY'], [['active', true], 'active=true'], [['short_description', 'NOT LIKE', 'x'], 'short_descriptionNOT LIKEx'],
    [['short_description', 'endswith', 'x'], 'short_descriptionENDSWITHx'], [['priority', 'BETWEEN', [1, 3]], 'priorityBETWEEN1@3'], [['priority', 'IN', ['1', '2']], 'priorityIN1,2'],
    [['short_description', 'CONTAINS', 'a^b'], 'short_descriptionLIKEa^^b'],
  ])('%j is %s', async (condition, query) => { expect(await sent({ where: [condition] })).toBe(query); });

  it.each<[Args, string]>([
    [{ where: [['active', 'SOUNDS LIKE', 'x']] }, 'there are =, !='], [{ where: [['priority', 'BETWEEN', 1]] }, 'needs two values'],
    [{ where: [['a^b', '=', 1]] }, 'no name of a field'], [{ orWhere: [['active', '=', true]] }, 'there is none'],
    [{ where: [['state', '!=', [6, 7]]] }, 'use IN or NOT IN'], [{ where: [['state', [1, 2]]] }, 'use IN or NOT IN'], [{ where: [['assigned_to', null]] }, 'use ISEMPTY'],
  ])('%j is refused, and not sent as something else', async (args, why) => {
    const { code, message } = await refusal('snow_fluent_query', { table: 'incident', ...args });
    expect([code, message.includes(why)]).toEqual(['INVALID_REQUEST', true]);
    expect(instance.calls).toEqual([]);
  });

  it('orWhere widens the last condition of where', async () => {
    expect(await sent({ where: [['active', true], ['priority', 1]], orWhere: [['priority', 2]] })).toBe('active=true^priority=1^ORpriority=2');
  });

  it('displayValue gives both: what is stored and what a person reads', async () => {
    expect((await tool('snow_fluent_query', { table: 'incident', displayValue: true })).records[0].assigned_to).toMatchObject({ value: id(9), display_value: 'Abel' });
  });
});

describe('ARC-09-C350 — what an answer is, and what it is not', () => {
  it('a record without a script has not passed, and one with a script names the field that was read', async () => {
    instance.tables = { sys_script: [{ sys_id: id(1), name: 'a', description: 'calls eval() on demand', short_description: 'x', script: '', active: 'true' }, { sys_id: id(2), name: 'b', script: 'current.update();', active: 'true' }, { sys_id: id(3), name: 'c', script: 'gs.info(1);', active: 'true' }] };
    const look = (n: number) => tool('snow_deploy_artifact_validate', { table: 'sys_script', sys_id: id(n) });
    expect(await look(1)).toMatchObject({ status: 'nothing to check', fields_read: [] });
    expect(await look(2)).toMatchObject({ status: 'REVIEW', issues_found: 1, fields_read: [{ field: 'script', characters: 17 }] });
    expect(JSON.stringify(await look(3))).not.toContain('PASS');
  });

  it('the risk of a change is its field, with the label, and no prediction', async () => {
    instance.tables = { change_request: [{ sys_id: id(1), number: 'CHG1', risk: { to: 'x', value: '3', text: 'Moderate' }, impact: '2' }] };
    expect(await tool('snow_ml_change_risk_predict', { change_sys_id: id(1) })).toMatchObject({ risk: '3 (Moderate)', summary: 'The Risk field of CHG1 says 3 (Moderate). This is what stands in the record, and not a prediction.' });
  });

  it('an SLA shows both clocks, and which one follows the schedule', async () => {
    instance.tables = { task_sla: [{ sys_id: id(1), task: id(5), percentage: '750', business_percentage: '19', schedule: ref('cmn_schedule', id(6)), planned_end_time: '2026-12-31 10:00:00' }] };
    expect(await tool('snow_cat_sla_details_read', { task_sys_id: id(5) })).toMatchObject({ slas: [{ percentage: '750', business_percentage: '19' }], clocks: expect.stringMatching(/business_percentage counts the hours of the schedule/) });
  });

  it('events are raw ones, the newest first', async () => {
    instance.tables = { em_event: [1, 2].map((n) => ({ sys_id: id(n), time_of_event: `2026-12-0${n}` })) };
    expect((await tool('snow_core_active_events_index')).records.map((e: Answer) => e.sys_id)).toEqual([id(2), id(1)]);
  });
});

describe('ARC-09-C350 — a search finds every word, in any order', () => {
  it('in articles; without a published one it says how many there are in other states', async () => {
    instance.tables = { kb_knowledge: [{ sys_id: id(1), short_description: 'Password reset', text: 'how to', workflow_state: 'published' }, { sys_id: id(2), short_description: 'VPN', text: 'setup', workflow_state: 'draft' }] };
    expect((await tool('snow_kb_knowledge_query', { query: 'reset  password' })).articles).toHaveLength(1);
    expect(await tool('snow_kb_knowledge_query', { query: 'vpn' })).toMatchObject({ articles: [], in_other_states: 1, shown: expect.stringContaining('published articles only') });
  });

  it('a knowledge base that nobody has is said, and not that it has no such article', async () => {
    instance.tables = { kb_knowledge_base: [{ sys_id: id(7), title: 'IT', active: 'true' }],
      kb_knowledge: [{ sys_id: id(1), short_description: 'VPN', text: 'setup', workflow_state: 'published', 'kb_knowledge_base.title': 'IT' }] };
    expect((await tool('snow_kb_knowledge_query', { query: 'vpn', knowledge_base: 'IT' })).articles).toHaveLength(1);
    const { code, message } = await refusal('snow_kb_knowledge_query', { query: 'vpn', knowledge_base: 'IT knowledge base' });
    expect([code, message]).toEqual(['NOT_FOUND', expect.stringMatching(/no knowledge base called "IT knowledge base"/)]);
    // One that is there and has no such article is still an empty list.
    expect(await tool('snow_kb_knowledge_query', { query: 'printer', knowledge_base: 'IT' })).toMatchObject({ articles: [], in_other_states: 0 });
  });

  it('the empty list comes also when the others cannot be counted', async () => {
    instance.tables = { kb_knowledge: [{ sys_id: id(1), short_description: 'x', text: 'x', workflow_state: 'draft' }] };
    instance.refuses = { '/api/now/stats/kb_knowledge': 403 };
    expect(await tool('snow_kb_knowledge_query', { query: 'x' })).toMatchObject({ articles: [], in_other_states: null });
  });

  it('in the catalog', async () => {
    instance.tables = { sc_cat_item: [{ sys_id: id(1), name: 'Laptop, developer', short_description: '', active: 'true' }, { sys_id: id(2), name: 'Old phone', short_description: '', active: 'false' }] };
    expect((await tool('snow_cat_catalog_query', { query: 'developer laptop' })).catalog_items).toHaveLength(1);
    expect(await tool('snow_cat_catalog_query', { query: 'phone' })).toMatchObject({ catalog_items: [], inactive: 1 });
  });
});

describe('ARC-09-C350 — what a description promises beside the record', () => {
  it('a catalog item has its variables and those of its sets', async () => {
    instance.tables = { sc_cat_item: [{ sys_id: id(1), name: 'Laptop', active: 'true' }], sys_dictionary: [...points('io_set_item', { variable_set: 'item_option_new_set', sc_cat_item: 'sc_cat_item' }), ...points('item_option_new', { cat_item: 'sc_cat_item', variable_set: 'item_option_new_set' })],
      io_set_item: [{ sys_id: id(5), variable_set: id(6), sc_cat_item: id(1) }],
      item_option_new: [{ sys_id: id(7), name: 'ram', cat_item: id(1), variable_set: '', order: '1' }, { sys_id: id(8), name: 'who', cat_item: '', variable_set: id(6), order: '2' }, { sys_id: id(9), name: 'other', cat_item: id(2), variable_set: '', order: '3' }] };
    expect((await tool('snow_cat_catalog_item_read', { sys_id_or_name: 'Laptop' })).variables.map((v: Answer) => v.name)).toEqual(['ram', 'who']);
    delete instance.tables.sys_dictionary;
    expect(await tool('snow_cat_catalog_item_read', { sys_id_or_name: 'Laptop' })).toMatchObject({ name: 'Laptop', variables: null, variables_note: expect.stringContaining('were not read') });
  });

  it('an asset, a task and a CI come with the columns that only their class has', async () => {
    const both = (parent: string, cls: string) => ({ [parent]: [{ sys_id: id(1), sys_class_name: cls, number: 'N1' }], [cls]: [{ sys_id: id(1), sys_class_name: cls, number: 'N1', own: 'yes' }] });
    for (const [name, args, parent, cls] of [['snow_itam_asset_read', { sys_id: id(1) }, 'alm_asset', 'alm_hardware'], ['snow_tsk_task_read', { number_or_sysid: 'N1' }, 'task', 'incident'], ['snow_core_cmdb_ci_read', { ci_sys_id: id(1) }, 'cmdb_ci', 'cmdb_ci_server']] as const) {
      instance.tables = both(parent, cls);
      expect((await tool(name, args)).own).toBe('yes');
    }
  });

  it('a number that cannot be counted is null, and the record is shown all the same', async () => {
    instance.tables = { customer_account: [{ sys_id: id(1), name: 'Boxeo' }] };
    expect(await tool('snow_csm_csm_account_read', { name_or_sysid: 'Boxeo' })).toMatchObject({ name: 'Boxeo', contacts: null, open_cases: null });
  });

  it('an account has the number of its contacts and open cases, a suite that of its tests and the suites below it', async () => {
    instance.tables = { customer_account: [{ sys_id: id(1), name: 'Boxeo' }], customer_contact: [{ sys_id: id(2), account: id(1) }, { sys_id: id(3), account: id(1) }], sn_customerservice_case: [{ sys_id: id(4), account: id(1), active: 'true' }, { sys_id: id(5), account: id(1), active: 'false' }],
      sys_atf_test_suite: [{ sys_id: id(6), name: 'All', parent: '' }, { sys_id: id(7), name: 'Smoke', parent: id(6) }], sys_atf_test_suite_test: [{ sys_id: id(8), test_suite: id(7), test: id(9) }], sys_dictionary: points('sys_atf_test_suite', { parent: 'sys_atf_test_suite' }) };
    expect(await tool('snow_csm_csm_account_read', { name_or_sysid: 'Boxeo' })).toMatchObject({ contacts: 2, open_cases: 1 });
    expect(await tool('snow_atf_atf_suite_read', { sys_id_or_name: 'All' })).toMatchObject({ own_tests: 0, child_suites: 1, summary: 'No tests of its own; 1 suite(s) below it.' });
  });

  it('no description of a tool that reads one record promises what is "included", unless a case above holds it', async () => {
    const { collectToolCatalog } = await import('../../src/tools/index.js');
    const HELD = ['snow_disco_table_discover', 'snow_ai_ai_agent_read'];
    expect(collectToolCatalog().filter((t) => !t.mutates && /_(read|discover)$/.test(t.name) && /\bincluding\b/i.test(t.description)).map((t) => t.name).filter((name) => !HELD.includes(name)
      && !/^snow_scr_/.test(name))).toEqual([]);
  });
});
