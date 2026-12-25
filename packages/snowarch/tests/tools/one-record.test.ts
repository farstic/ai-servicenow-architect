// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C345 — a record that is asked for by its name is that one, or the caller gets the candidates.
 *
 * Twenty-two readers took the first row of a search. Five of them searched for the words IN the name, so "Incident Approval" could open "Major Incident
 * Approval"; the others took one of several with the same name. The answer never said that there were others.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useLicensedSession } from '../helpers/licensed-session.js';
import { ref, type SmallInstance } from '../helpers/small-instance.js';
import { runWithInstance, type InstanceRuntime } from '../../src/servicenow/context.js';
import { ServiceNowClient } from '../../src/servicenow/client.js';
import { expandPreset } from '../../src/utils/permissions.js';

const instance = vi.hoisted(() => ({ calls: [], tables: {} }) as unknown as SmallInstance);
vi.mock('../../src/servicenow/http.js', async () => (await import('../helpers/small-instance.js')).smallInstance(instance));
// The walk below calls every reading tool that takes a name, and one of them could start a program.
vi.mock('node:child_process', async () => (await import('../helpers/no-programs.js')).noPrograms());

useLicensedSession();

let client: ServiceNowClient;
async function tool(name: string, args: Record<string, unknown> = {}): Promise<Record<string, any>> {
  const { routeToolInvocation } = await import('../../src/tools/index.js');
  const flags = expandPreset('full');
  const runtime: InstanceRuntime = { label: 'dummy', url: 'https://dummy.service-now.com', environment: 'pdi', preset: 'full', flags,
    effectiveFlags: flags, toolPackage: 'full', maxRecords: 100, prodWriteAck: false, client, warnings: [] };
  return runWithInstance(runtime, () => routeToolInvocation(client, name, args)) as Promise<Record<string, any>>;
}
const id = (n: number): string => `${n}`.padStart(32, 'a');
const refused = (code: string, ...parts: string[]) => ({ code, message: expect.stringMatching(new RegExp(parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*'), 's')) });

beforeEach(() => {
  process.env.LOG_LEVEL = 'error';
  client = new ServiceNowClient({ instanceUrl: 'https://dummy.service-now.com', authMethod: 'basic',
    basic: { username: 'the.account', password: 'd' }, maxRetries: 0 });
  Object.assign(instance, { tables: {}, strict: false, refuses: {}, hidden: 0, noTotal: false, unreadable: [], me: undefined });
  instance.calls.length = 0;
});

/** Tool, its argument, the table, the columns that name a record there, and a column that tells two of them apart. */
const READERS: Array<[string, string, string, string[], string]> = [
  ['snow_flow_flow_read', 'name_or_sysid', 'sys_hub_flow', ['name'], 'sys_scope'],
  ['snow_flow_subflow_read', 'name_or_sysid', 'sys_hub_subflow', ['name'], 'sys_scope'],
  ['snow_flow_process_automation_read', 'name_or_sysid', 'pa_process', ['name'], 'sys_scope'],
  ['snow_scr_script_include_read', 'sys_id_or_name', 'sys_script_include', ['api_name', 'name'], 'sys_scope'],
  ['snow_scr_changeset_read', 'sys_id_or_name', 'sys_update_set', ['name'], 'application'],
  ['snow_perf_pa_indicator_read', 'sys_id_or_name', 'pa_indicators', ['name'], 'active'],
  ['snow_perf_pa_dashboard_read', 'sys_id_or_name', 'pa_dashboards', ['name'], 'active'],
  ['snow_csm_csm_account_read', 'name_or_sysid', 'customer_account', ['name'], 'number'],
  ['snow_csm_csm_contact_read', 'name_or_sysid', 'customer_contact', ['name', 'email'], 'account'],
  ['snow_hr_hr_service_read', 'sys_id_or_name', 'sn_hr_core_service', ['name'], 'active'],
  ['snow_cat_catalog_item_read', 'sys_id_or_name', 'sc_cat_item', ['name'], 'category'],
  ['snow_portal_portal_read', 'id', 'sp_portal', ['url_suffix', 'title'], 'title'],
  ['snow_portal_portal_widget_read', 'id_or_sysid', 'sp_widget', ['id', 'name'], 'sys_scope'],
  ['snow_portal_ux_app_read', 'sys_id_or_name', 'sys_ux_app_config', ['name'], 'sys_scope'],
  ['snow_intg_rest_message_read', 'sys_id_or_name', 'sys_rest_message', ['name'], 'sys_scope'],
  ['snow_intg_transform_map_read', 'sys_id_or_name', 'sys_transform_map', ['name'], 'target_table'],
  ['snow_intg_event_registry_entry_read', 'name_or_sysid', 'sysevent_register', ['event_name'], 'table'],
  ['snow_ntf_notification_read', 'sys_id_or_name', 'sysevent_email_action', ['name'], 'collection'],
  ['snow_studio_scoped_app_read', 'id', 'sys_app', ['scope', 'name'], 'version'],
  ['snow_atf_atf_suite_read', 'sys_id_or_name', 'sys_atf_test_suite', ['name'], 'sys_scope'],
  ['snow_rpt_report_read', 'sys_id_or_name', 'sys_report', ['title', 'name'], 'table'],
  ['snow_rpt_scheduled_job_read', 'sys_id_or_name', 'sysauto', ['name'], 'sys_class_name'],
];

describe.each(READERS)('ARC-09-C345 — %s', (name, arg, table, by, apart) => {
  /** What tells two of them apart; a class is a table of its own, which has the record too. */
  const tells = (n: number): string => (apart === 'sys_class_name' ? `class_${n}` : `tells ${n}`);
  /** A record that is called so in its first naming column, or in the one that is given. */
  const called = (n: number, as: string, column = by[0]!): Record<string, string> => ({ ...Object.fromEntries(by.map((c) => [c, `other ${n}`])), [apart]: tells(n),
    ...(column === apart ? {} : { [column]: as }), sys_id: id(n) });
  const read = (asked: string) => {
    if (apart === 'sys_class_name') for (const n of [1, 2, 3]) instance.tables[tells(n)] = instance.tables[table]!;
    return tool(name, { [arg]: asked });
  };

  it('opens the one with exactly this name, in either of its names, and not one that has the words in it', async () => {
    instance.tables[table] = [called(1, 'Major Incident Approval'), called(2, 'Incident Approval'), called(3, 'Incident Approval (old)')];
    expect((await read('Incident Approval')).sys_id).toBe(id(2));
    for (const column of by.filter((c) => c !== apart)) {
      instance.tables[table] = [called(1, 'a'), called(2, 'The One', column)];
      expect((await read('The One')).sys_id, column).toBe(id(2));
    }
  });

  it('two of the same name are both named, with what tells them apart, and none is opened', async () => {
    instance.tables[table] = [called(1, 'Default'), called(2, 'Default')];
    await expect(read('Default')).rejects.toMatchObject(refused('INVALID_REQUEST', '2 ', 's are called "Default"', id(1), tells(1), id(2), tells(2), 'Nothing was opened'));
  });

  it('only the words in a name: the candidates, and none is opened', async () => {
    instance.tables[table] = [called(1, 'Major Incident Approval'), called(2, 'Password Reset')];
    const error = await read('Incident Approval').catch((e: unknown) => e) as Error;
    expect(error).toMatchObject(refused('NOT_FOUND', 'no ', 'called "Incident Approval"', id(1), 'Major Incident Approval', 'Nothing was opened'));
    expect(error.message).not.toContain(id(2));
  });

  it('nothing of the kind: it says so', async () => {
    instance.tables[table] = [called(1, 'Password Reset')];
    await expect(read('Incident Approval')).rejects.toMatchObject(refused('NOT_FOUND', 'no ', 'called "Incident Approval" that this account can see'));
  });

  it('a sys_id opens that record, and a caret is refused before anything is asked', async () => {
    instance.tables[table] = [called(1, 'Default'), called(2, 'Default')];
    expect((await read(id(2))).sys_id).toBe(id(2));
    instance.calls.length = 0;
    await expect(read('Default^active=true')).rejects.toMatchObject(refused('INVALID_REQUEST', '^'));
    expect(instance.calls).toEqual([]);
  });
});

describe('ARC-09-C345 — what the instance does not say', () => {
  it('a condition that it leaves out gives any record: that one is not the one asked for', async () => {
    // The table has no column `name`, and only one record.
    instance.tables.sys_hub_flow = [{ sys_id: id(1), title: 'Onboarding' }];
    await expect(tool('snow_flow_flow_read', { name_or_sysid: 'Incident Approval' })).rejects.toMatchObject(refused('INVALID_REQUEST', 'does not show name', 'pass the sys_id'));
  });

  it('more than ten of the same name are counted, and ten are listed', async () => {
    instance.tables.sys_update_set = Array.from({ length: 14 }, (_, n) => ({ sys_id: id(n + 1), name: 'Default', application: ref('sys_scope', id(90 + n), `App ${n}`), state: 'in progress' }));
    const error = await tool('snow_scr_changeset_read', { sys_id_or_name: 'Default' }).catch((e: unknown) => e) as Error;
    expect(error.message).toMatch(/^14 update sets are called "Default".*App 9.*; and 4 more\./s);
    expect(error.message).not.toContain(id(12));
  });
});

describe('ARC-09-C345 — the HR profile of a person', () => {
  const profile = (n: number, login: string, email: string) => ({ sys_id: id(n), user: ref('sys_user', id(50 + n), `Person ${n}`), 'user.user_name': login, 'user.email': email });
  const read = (who: string) => tool('snow_hr_hr_profile_read', { user_identifier: who });

  it('is found by the e-mail address, by the user name and by the sys_id of the user', async () => {
    instance.tables.sn_hr_core_profile = [profile(1, 'jdoe', 'jane@example.com'), profile(2, 'ann', 'ann@example.com')];
    for (const who of ['jane@example.com', 'jdoe', id(51)]) expect((await read(who)).sys_id, who).toBe(id(1));
  });

  it('one person\'s login that is another one\'s address: both are named', async () => {
    instance.tables.sn_hr_core_profile = [profile(1, 'jane@example.com', 'jd@example.com'), profile(2, 'ann', 'jane@example.com')];
    await expect(read('jane@example.com')).rejects.toMatchObject(refused('INVALID_REQUEST', '2 HR profiles', id(1), 'Person 1', id(2), 'Person 2'));
  });

  it('none: the message names what was compared', async () => {
    instance.tables.sn_hr_core_profile = [profile(1, 'jdoe', 'jane@example.com')];
    await expect(read('bob')).rejects.toMatchObject(refused('NOT_FOUND', 'no HR profile whose user has the user name or e-mail address "bob"'));
    await expect(read(id(70))).rejects.toMatchObject(refused('NOT_FOUND', 'the sys_id'));
    await expect(read('a^b')).rejects.toMatchObject(refused('INVALID_REQUEST', '^'));
  });
});

describe('ARC-09-C345 — an article and its versions', () => {
  const article = (n: number, version: string, state: string, text = `text ${n}`) => ({ sys_id: id(n), number: 'KB0010004', version: ref('kb_version', id(80 + n), version),
    workflow_state: state, sys_updated_on: `2026-12-${10 + n} 00:00:00`, text });
  const read = (what: string) => tool('snow_kb_knowledge_article_read', { number_or_sysid: what });

  it('by its number it is the published version, and the others stand beside it', async () => {
    instance.tables.kb_knowledge = [article(1, '1.0', 'outdated'), article(2, '2.0', 'published'), article(3, '2.01', 'draft'), { ...article(4, '1.0', 'published'), number: 'KB0010005' }];
    const answer = await read('KB0010004');
    expect(Object.keys(answer).slice(0, 2)).toEqual(['this_version', 'other_versions']);
    expect(answer).toMatchObject({ sys_id: id(2), text: 'text 2', this_version: { version: '2.0', workflow_state: 'published' },
      other_versions: [{ sys_id: id(3), version: '2.01', workflow_state: 'draft' }, { sys_id: id(1), version: '1.0', workflow_state: 'outdated' }] });
  });

  it('the only version is read whatever its state, and the state stands in front', async () => {
    instance.tables.kb_knowledge = [article(1, '0.01', 'draft')];
    expect(await read('KB0010004')).toMatchObject({ sys_id: id(1), this_version: { workflow_state: 'draft' }, other_versions: [] });
  });

  it.each([['none of them is published', ['outdated', 'draft']], ['2 of them are published', ['published', 'published']]])('several, and %s: they are listed', async (words, states) => {
    instance.tables.kb_knowledge = states.map((state, n) => article(n + 1, `${n + 1}.0`, state));
    await expect(read('KB0010004')).rejects.toMatchObject(refused('INVALID_REQUEST', 'KB0010004 has 2 versions', words, 'Nothing was opened'));
  });

  it('a version that this account may not read: that one is missing is said', async () => {
    instance.tables.kb_knowledge = [article(1, '1.0', 'draft'), article(2, '2.0', 'published')];
    instance.hidden = 1;
    expect(await read('KB0010004')).toMatchObject({ sys_id: id(1), this_version: { workflow_state: 'draft' }, versions_not_shown: 1 });
  });

  it('by its sys_id it is that version, as it stands, and an unknown number is none', async () => {
    instance.tables.kb_knowledge = [article(1, '1.0', 'outdated'), article(2, '2.0', 'published')];
    expect(await read(id(1))).toMatchObject({ sys_id: id(1), text: 'text 1' });
    await expect(read('KB9')).rejects.toMatchObject(refused('NOT_FOUND', 'no article "KB9"'));
    await expect(read('KB1^ORnumber=KB2')).rejects.toMatchObject(refused('INVALID_REQUEST', 'no number'));
  });
});

describe('ARC-09-C345 — every reader of one record', () => {
  /** These take a number, which each class gives once, and not a name. */
  const BY_NUMBER = ['snow_chg_change_request_read', 'snow_csm_csm_case_read', 'snow_hr_hr_case_read', 'snow_inc_incident_read', 'snow_prb_problem_read',
    'snow_sec_grc_risk_read', 'snow_sec_security_incident_read', 'snow_sec_vulnerability_read', 'snow_tsk_task_read'];
  /** A user and a group are settled by ARC-09-C339. A property is asked for by its name and its history is a list; an artifact is looked for by the words in its name. */
  const OTHERS = ['snow_cfg_property_history_read', 'snow_cfg_system_property_read', 'snow_core_group_read', 'snow_core_user_read', 'snow_deploy_artifact_query'];

  it('refuses a name that two records have', async () => {
    const twins = [1, 2].map((n) => ({ sys_id: id(n), ...Object.fromEntries(['name', 'title', 'id', 'api_name', 'url_suffix', 'scope', 'event_name', 'email', 'number', 'user_name', 'asset_tag',
      'user.user_name', 'user.email', 'workflow_state', 'label'].map((column) => [column, 'Twin'])) }));
    instance.tables = new Proxy({}, { has: () => true, get: () => twins });
    const { collectToolCatalog } = await import('../../src/tools/index.js');
    const opened: string[] = [];
    let refusals = 0;
    for (const t of collectToolCatalog().filter((d) => !d.mutates && !d.unsupported)) {
      const { properties = {}, required = [] } = t.inputSchema as { properties?: Record<string, unknown>; required?: string[] };
      const name = Object.keys(properties).find((n) => /(_or_|^id$|^name$|_identifier$|^asset_id$)/.test(n));
      if (!name || required.some((n) => n !== name)) continue;
      const answer = await tool(t.name, { [name]: 'Twin' }).catch((e: { code?: string }) => e);
      if (answer instanceof Error) refusals += 1;
      else opened.push(t.name);
    }
    expect(opened.sort()).toEqual([...BY_NUMBER, ...OTHERS].sort());
    expect(refusals).toBeGreaterThanOrEqual(24);
  });
});
