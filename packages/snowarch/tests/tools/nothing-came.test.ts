// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C329 — "not found" is said only when the instance counts no record.
 *
 * The limit is applied before the access rules (`markdown/api-reference/rest-apis/c_TableAPI.md`), so a record that this account may not read is
 * counted and does not come. Until now the readers of one record said "User not found" of it, and the next step after that is to create a second one.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { useLicensedSession } from '../helpers/licensed-session.js';
import type { SmallInstance } from '../helpers/small-instance.js';
import { runWithInstance, type InstanceRuntime } from '../../src/servicenow/context.js';
import { ServiceNowClient } from '../../src/servicenow/client.js';
import { expandPreset } from '../../src/utils/permissions.js';

const instance = vi.hoisted(() => ({ calls: [], tables: {} }) as unknown as SmallInstance);
vi.mock('../../src/servicenow/http.js', async () => (await import('../helpers/small-instance.js')).smallInstance(instance));

useLicensedSession();

let client: ServiceNowClient;
/** A tool through the router, as a caller meets it. */
async function tool(name: string, args: Record<string, unknown>): Promise<Record<string, any>> {
  const { routeToolInvocation } = await import('../../src/tools/index.js');
  const flags = expandPreset('full');
  const runtime: InstanceRuntime = { label: 'dummy', url: 'https://dummy.service-now.com', environment: 'pdi', preset: 'full', flags,
    effectiveFlags: flags, toolPackage: 'full', maxRecords: 100, prodWriteAck: false, client, warnings: [] };
  return runWithInstance(runtime, () => routeToolInvocation(client, name, args)) as Promise<Record<string, any>>;
}

beforeEach(() => {
  process.env.LOG_LEVEL = 'error';
  client = new ServiceNowClient({ instanceUrl: 'https://dummy.service-now.com', authMethod: 'basic',
    basic: { username: 'the.account', password: 'd' }, maxRetries: 0 });
  Object.assign(instance, { tables: {}, strict: false, refuses: {}, hidden: 0, noTotal: false, unreadable: [] });
  instance.calls.length = 0;
});

/** The tool, the argument that names the record, its table, the column that the name stands in, and what else the tool asks for. */
const READERS: Array<[string, string, string, string, Record<string, unknown>?]> = [
  ['snow_core_user_read', 'user_identifier', 'sys_user', 'user_name'],
  ['snow_core_group_read', 'group_identifier', 'sys_user_group', 'name'],
  ['snow_studio_scoped_app_read', 'id', 'sys_app', 'scope'],
  ['snow_atf_atf_suite_read', 'sys_id_or_name', 'sys_atf_test_suite', 'name'],
  ['snow_cat_catalog_item_read', 'sys_id_or_name', 'sc_cat_item', 'name'],
  ['snow_chg_change_request_read', 'number_or_sysid', 'change_request', 'number'],
  ['snow_chg_cab_meeting_schedule', 'change_id', 'change_request', 'number', { date: '2026-12-28 10:00:00' }],
  ['snow_csm_csm_case_read', 'number_or_sysid', 'sn_customerservice_case', 'number'],
  ['snow_csm_csm_account_read', 'name_or_sysid', 'customer_account', 'name'],
  ['snow_csm_csm_contact_read', 'name_or_sysid', 'customer_contact', 'name'],
  ['snow_flow_flow_read', 'name_or_sysid', 'sys_hub_flow', 'name'],
  ['snow_flow_subflow_read', 'name_or_sysid', 'sys_hub_subflow', 'name'],
  ['snow_flow_process_automation_read', 'name_or_sysid', 'pa_process', 'name'],
  ['snow_hr_hr_case_read', 'number_or_sysid', 'sn_hr_core_case', 'number'],
  ['snow_hr_hr_service_read', 'sys_id_or_name', 'sn_hr_core_service', 'name'],
  ['snow_hr_hr_profile_read', 'user_identifier', 'sn_hr_core_profile', 'user.user_name'],
  ['snow_inc_incident_read', 'number_or_sysid', 'incident', 'number'],
  ['snow_intg_rest_message_read', 'sys_id_or_name', 'sys_rest_message', 'name'],
  ['snow_intg_transform_map_read', 'sys_id_or_name', 'sys_transform_map', 'name'],
  ['snow_intg_event_registry_entry_read', 'name_or_sysid', 'sysevent_register', 'event_name'],
  ['snow_itam_asset_lifecycle_track', 'asset_id', 'alm_asset', 'asset_tag', { new_stage: 'In use' }],
  ['snow_kb_knowledge_article_read', 'number_or_sysid', 'kb_knowledge', 'number'],
  ['snow_kb_knowledge_article_retire', 'article_id', 'kb_knowledge', 'number'],
  ['snow_ntf_notification_read', 'sys_id_or_name', 'sysevent_email_action', 'name'],
  ['snow_perf_pa_indicator_read', 'sys_id_or_name', 'pa_indicators', 'name'],
  ['snow_perf_pa_dashboard_read', 'sys_id_or_name', 'pa_dashboards', 'name'],
  ['snow_portal_portal_read', 'id', 'sp_portal', 'url_suffix'],
  ['snow_portal_portal_widget_read', 'id_or_sysid', 'sp_widget', 'id'],
  ['snow_portal_ux_app_read', 'sys_id_or_name', 'sys_ux_app_config', 'name'],
  ['snow_prb_problem_read', 'number_or_sysid', 'problem', 'number'],
  ['snow_rpt_report_read', 'sys_id_or_name', 'sys_report', 'title'],
  ['snow_rpt_scheduled_job_read', 'sys_id_or_name', 'sysauto', 'name'],
  ['snow_scr_script_include_read', 'sys_id_or_name', 'sys_script_include', 'api_name'],
  ['snow_scr_changeset_read', 'sys_id_or_name', 'sys_update_set', 'name'],
  ['snow_sec_security_incident_read', 'number_or_sysid', 'sn_si_incident', 'number'],
  ['snow_sec_vulnerability_read', 'number_or_sysid', 'sn_vul_entry', 'id'],
  ['snow_sec_grc_risk_read', 'number_or_sysid', 'sn_risk_risk', 'number'],
  ['snow_tsk_task_read', 'number_or_sysid', 'task', 'number'],
];
/** Beside it the columns that a tool asks by as well. */
const record = (column: string, value: string) => ({ sys_id: 'a'.repeat(32), ...(column === 'scope' ? { name: 'x' } : {}), ...(column.startsWith('user.') ? { user: 'x', 'user.email': 'x' } : {}), [column]: value });

describe('ARC-09-C329 — a record that the instance counts and does not hand over', () => {
  it.each(READERS)('%s: is there, and this account may not read it', async (name, argument, table, column, more = {}) => {
    Object.assign(instance, { tables: { [table]: [record(column, 'NAME-1')] }, hidden: 1 });
    const answer = await tool(name, { [argument]: 'NAME-1', ...more }).catch((e: Error & { code?: string }) => ({ code: e.code, said: e.message }));
    expect(answer).toMatchObject({ code: 'INSUFFICIENT_PRIVILEGES',
      said: expect.stringMatching(new RegExp(`^The instance counts 1 record\\(s\\) in "${table}" for .*NAME-1.*, and none came: this account may not read it\\.`)) });
  });

  it.each(READERS)('(control) %s: a name that no record has is not found, as before', async (name, argument, table, column, more = {}) => {
    instance.tables = { [table]: [record(column, 'ANOTHER')] };
    await expect(tool(name, { [argument]: 'NAME-1', ...more })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('of several, the first may be hidden and the next one not: that is what is said', async () => {
    Object.assign(instance, { tables: { sys_user_group: [record('name', 'Network'), record('name', 'Network')] }, hidden: 2 });
    await expect(tool('snow_core_group_read', { group_identifier: 'Network' }))
      .rejects.toThrow('The instance counts 2 record(s) in "sys_user_group" for name=Network, and none came: this account may not read at least the first of them.');
  });

  it.each([
    ['snow_cfg_system_property_read', {}],
    ['snow_cfg_system_property_set', { value: 'x' }],
    ['snow_cfg_system_property_remove', {}],
    ['snow_cfg_property_validate', { value: 'x' }],
  ])('%s: a hidden property is not "not there"', async (name, more) => {
    Object.assign(instance, { tables: { sys_properties: [record('name', 'my.property')] }, hidden: 1 });
    await expect(tool(name, { name: 'my.property', ...more })).rejects.toMatchObject({ code: 'INSUFFICIENT_PRIVILEGES' });
  });

  it('no tool says "not found" of an empty page in words of its own', () => {
    const folder = new URL('../../src/tools/', import.meta.url);
    const own = readdirSync(folder).filter((file) => file.endsWith('.ts')).flatMap((file) =>
      (readFileSync(new URL(file, folder), 'utf8').match(/\.count === 0\)\s*\{?\s*throw new ServiceNowError\([^;]*'NOT_FOUND'/g) ?? []).map((said) => `${file}: ${said}`));
    expect(own).toEqual([]);
  });
});
