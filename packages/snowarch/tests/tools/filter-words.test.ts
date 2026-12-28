// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C346 — a word in a filter is the value that the instance stores, or it is refused.
 *
 * A choice is stored as a value of its own, and a word that no record holds gives an empty list: "no email has failed", "no import has failed",
 * "no change was completed in 90 days", "this address is not known". Until now eleven lists and two of the ready mentions sent such words.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useLicensedSession } from '../helpers/licensed-session.js';
import { ref, type SmallInstance } from '../helpers/small-instance.js';
import { runWithInstance, type InstanceRuntime } from '../../src/servicenow/context.js';
import { ServiceNowClient, validateQuery } from '../../src/servicenow/client.js';
import { expandPreset } from '../../src/utils/permissions.js';

const instance = vi.hoisted(() => ({ calls: [], tables: {} }) as unknown as SmallInstance);
vi.mock('../../src/servicenow/http.js', async () => (await import('../helpers/small-instance.js')).smallInstance(instance));
// The walk below calls every reading tool that filters by a choice, and one of them could start a program.
vi.mock('node:child_process', async () => (await import('../helpers/no-programs.js')).noPrograms());

useLicensedSession();

let client: ServiceNowClient;
const on = <T>(what: () => Promise<T>): Promise<T> => {
  const flags = expandPreset('full');
  const runtime: InstanceRuntime = { label: 'dummy', url: 'https://dummy.service-now.com', environment: 'pdi', preset: 'full', flags,
    effectiveFlags: flags, toolPackage: 'full', maxRecords: 100, prodWriteAck: false, client, warnings: [] };
  return runWithInstance(runtime, what);
};
async function tool(name: string, args: Record<string, unknown> = {}): Promise<Record<string, any>> {
  const { routeToolInvocation } = await import('../../src/tools/index.js');
  return on(() => routeToolInvocation(client, name, args)) as Promise<Record<string, any>>;
}
const id = (name: string): string => name.toLowerCase().replace(/[^a-f0-9]/g, '0').padStart(32, '0');
/** The tables that were asked for rows, in order. */
const read = (): string[] => instance.calls.filter((u) => u.pathname.includes('/table/')).map((u) => u.pathname.split('/')[4]!);
const refused = (message: RegExp) => ({ code: 'INVALID_REQUEST', message: expect.stringMatching(message) });
/** The choice list of a field, as sys_choice holds it. */
const choices = (table: string, field: string, list: Record<string, string>): void => {
  (instance.tables.sys_choice ??= []).push(...Object.entries(list).map(([label, value]) =>
    ({ name: table, element: field, label, value, language: 'en', inactive: 'false' })));
};
/** A table without a parent, or with one. */
const extend = (table: string, parent?: string): void => {
  (instance.tables.sys_db_object ??= []).push({ sys_id: id(table), name: table, super_class: parent ? ref('sys_db_object', id(parent), parent) : '' });
};

beforeEach(() => {
  process.env.LOG_LEVEL = 'error';
  client = new ServiceNowClient({ instanceUrl: 'https://dummy.service-now.com', authMethod: 'basic',
    basic: { username: 'the.account', password: 'd' }, maxRetries: 0 });
  Object.assign(instance, { tables: { sys_choice: [], sys_db_object: [] }, strict: false, refuses: {}, hidden: 0, noTotal: false, unreadable: [], me: id('me') });
  instance.calls.length = 0;
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-25T12:00:00Z') });
});
afterEach(() => { vi.useRealTimers(); });

// markdown/platform-administration/r_EmailLogs.md:41-67, markdown/api-reference/rest-apis/email-api.md:216-231
describe('ARC-09-C346 — the email log', () => {
  beforeEach(() => {
    instance.tables.sys_email = [['a', 'sent', 'processed', 'anna@example.com'], ['b', 'send-failed', 'error', 'ben@example.com'], ['c', 'received', 'processed', 'help@example.com']]
      .map(([name, type, state, recipients], i) => ({ sys_id: id(name!), type: type!, state: state!, subject: name!, recipients: recipients!, sys_created_on: `2026-12-2${i} 10:00:00`, error_string: '' }));
  });
  const subjects = async (args: Record<string, unknown>) => (await tool('snow_ntf_email_logs_index', args)).records.map((r: { subject: string }) => r.subject);

  it('"failed" is the mail that could not be sent, by its type, and the type comes back', async () => {
    const { records, total } = await tool('snow_ntf_email_logs_index', { state: 'failed' });
    expect([records.map((r: Record<string, unknown>) => [r.subject, r.type, r.recipients]), total]).toEqual([[['b', 'send-failed', 'ben@example.com']], 1]);
  });

  it.each([['sent', ['a']], ['send-failed', ['b']], ['Send failed', ['b']], ['received', ['c']], ['send-ready', []]])('%s', async (state, found) => {
    expect(await subjects({ state })).toEqual(found);
  });

  it('a recipient is one of the addresses it went to', async () => {
    expect(await subjects({ recipient: 'anna@example.com' })).toEqual(['a']);
  });

  it.each(['sending', '3'])('%s is refused with the words that there are, and nothing is read', async (state) => {
    await expect(tool('snow_ntf_email_logs_index', { state })).rejects.toMatchObject(refused(/sent, send-failed, send-ignored, send-ready, received, received-ignored/));
    expect(instance.calls).toEqual([]);
  });
});

// markdown/integrate-applications/system-import-sets/import-run-details.md:58-67, r_ImportSetMode.md:27-30
describe('ARC-09-C346 — import sets and aliases', () => {
  beforeEach(() => {
    extend('sys_import_set');
    extend('sys_alias');
    choices('sys_import_set', 'state', { Loading: 'loading', Loaded: 'loaded', Processed: 'processed' });
    choices('sys_import_set_run', 'state', { Complete: 'c1', 'Complete with errors': 'c2', 'Did not complete': 'c3', Running: 'c4' });
    instance.tables.sys_import_set = [['one', 'loaded'], ['two', 'processed']].map(([label, state]) => ({ sys_id: id(label!), label: label!, state: state! }));
    instance.tables.sys_import_set_run = [['r1', 'c1'], ['r2', 'c2'], ['r3', 'c3']].map(([name, state], i) =>
      ({ sys_id: id(name!), name: name!, state: state!, sys_created_on: `2026-12-2${i} 10:00:00` }));
    choices('sys_alias', 'type', { Credential: 'credential', 'Connection and Credential': 'connection' });
    instance.tables.sys_alias = [['ldap', 'credential'], ['jira', 'connection']].map(([name, type]) => ({ sys_id: id(name!), name: name!, type: type!, description: '' }));
  });

  it('"failed" lists the runs that ended with errors or did not complete, newest first, and says that they are runs', async () => {
    const answer = await tool('snow_intg_import_sets_index', { state: 'failed' });
    expect([answer.records.map((r: { name: string }) => r.name), answer.total, answer.read_from.table]).toEqual([['r3', 'r2'], 2, 'sys_import_set_run']);
  });

  it.each([['Loaded', ['one']], ['loaded', ['one']], ['processed', ['two']]])('%s is a state of the set', async (state, found) => {
    expect((await tool('snow_intg_import_sets_index', { state })).records.map((r: { label: string }) => r.label)).toEqual(found);
  });

  it('a word that is no state is refused with the states of this instance and the way to the runs', async () => {
    await expect(tool('snow_intg_import_sets_index', { state: 'transform_failed' })).rejects.toMatchObject(refused(/loading \(Loading\), loaded \(Loaded\).*failed for the runs.*Nothing was read/s));
    expect(read()).not.toContain('sys_import_set');
  });

  it.each([['Credential', ['ldap']], ['Connection and Credential', ['jira']], ['connection', ['jira']]])('an alias of the type %s', async (type, found) => {
    expect((await tool('snow_intg_credential_aliases_index', { type })).records.map((r: { name: string }) => r.name)).toEqual(found);
  });

  it('the kind of sign-in is not a type of an alias', async () => {
    await expect(tool('snow_intg_credential_aliases_index', { type: 'oauth2' })).rejects.toMatchObject(refused(/no single type "oauth2".*discovery_credential.*Nothing was read/s));
  });
});

// markdown/governance-risk-compliance/policy-and-compliance-management/t_CreateAControl.md:109-140
describe('ARC-09-C346 — controls, risks, policies and audit results', () => {
  const rows = (table: string, field: string, values: string[]) => {
    instance.tables[table] = values.map((value, i) => ({ sys_id: id(`${table}${i}`), number: `N${i}`, state: 's', status: 's', severity: 's', [field]: value }));
  };
  const numbers = async (name: string, args: Record<string, unknown>) => (await tool(name, args)).records.map((r: { number: string }) => r.number);

  it('Compliant and Non-compliant are the status of a control, and its state is another field', async () => {
    extend('sn_compliance_control');
    choices('sn_compliance_control', 'status', { Compliant: 'yes', 'Non-compliant': 'no' });
    choices('sn_compliance_control', 'state', { Draft: '1', Monitor: '4' });
    instance.tables.sn_compliance_control = [['1', 'yes'], ['4', 'no'], ['4', 'yes']].map(([state, status], i) => ({ sys_id: id(`c${i}`), number: `N${i}`, state: state!, status: status! }));
    expect(await numbers('snow_sec_grc_controls_index', { status: 'non_compliant' })).toEqual(['N1']);
    expect(await numbers('snow_sec_grc_controls_index', { state: 'monitor', status: 'compliant' })).toEqual(['N2']);
    await expect(tool('snow_sec_grc_controls_index', { state: 'non_compliant' })).rejects.toMatchObject(refused(/1 \(Draft\), 4 \(Monitor\).*Compliant and Non-compliant are values of status/s));
  });

  it.each([
    ['snow_sec_grc_risks_index', 'sn_risk_risk', 'state'], ['snow_sec_compliance_policies_index', 'sn_compliance_policy', 'state'],
    ['snow_sec_audit_results_index', 'sn_audit_result', 'state'], ['snow_sec_audit_results_index', 'sn_audit_result', 'severity'],
  ])('%s: a word of %s.%s is the choice with that label, a number is taken as it is, another word is refused', async (name, table, field) => {
    extend(table, 'grc_base');
    extend('grc_base');
    // The choices of a column stand with the table that has it: here the parent.
    choices('grc_base', field, { Draft: '10', 'In progress': '20' });
    rows(table, field, ['10', '20', '20']);
    expect(await numbers(name, { [field]: 'in_progress' })).toEqual(['N1', 'N2']);
    expect(await numbers(name, { [field]: '10' })).toEqual(['N0']);
    await expect(tool(name, { [field]: 'open' })).rejects.toMatchObject(refused(/10 \(Draft\), 20 \(In progress\).*Nothing was read/s));
  });
});

describe('ARC-09-C346 — a figure, and a category', () => {
  it('the forecast of a priority is that of its number, and a word that is no choice gives no figure', async () => {
    extend('incident');
    choices('incident', 'priority', { '1 - Critical': '1', '2 - High': '2' });
    choices('incident', 'category', { Network: 'network' });
    instance.tables.incident = ['2', '2', '1'].map((priority, i) => ({ sys_id: id(`i${i}`), priority, category: 'network', sys_created_on: '2026-12-20 10:00:00' }));
    expect(await tool('snow_ml_incidents_forecast', { priority: '2 - High', category: 'Network' })).toMatchObject({ total_incidents: 2 });
    expect(await tool('snow_ml_incidents_forecast', { priority: '1' })).toMatchObject({ total_incidents: 1 });
    await expect(tool('snow_ml_incidents_forecast', { priority: 'urgent' })).rejects.toMatchObject(refused(/2 \(2 - High\)/));
    // The example that the description gives is a label of a standard instance.
    const { collectToolCatalog } = await import('../../src/tools/index.js');
    const { properties } = collectToolCatalog().find((t) => t.name === 'snow_ml_incidents_forecast')!.inputSchema as { properties: Record<string, { description: string }> };
    expect(properties.priority!.description).toContain('for example 2 - High');
    instance.tables.sys_choice = [];
    expect(await tool('snow_ml_incidents_forecast', { priority: 'High' })).toMatchObject({ total_incidents: 0, word_not_checked: ['priority=High'], note: expect.stringMatching(/not checked/) });
  });

  it.each([['snow_sec_security_incidents_index', 'sn_si_incident'], ['snow_sec_grc_risks_index', 'sn_risk_risk']])('%s: a category by its label', async (name, table) => {
    extend(table);
    choices(table, 'category', { Phishing: 'ph', Malware: 'mw' });
    instance.tables[table] = ['ph', 'mw'].map((category, i) => ({ sys_id: id(`e${i}`), number: `N${i}`, category }));
    const numbers = async (of: string, args: Record<string, unknown>) => (await tool(of, args)).records.map((r: { number: string }) => r.number);
    expect(await numbers(name, { category: 'phishing' })).toEqual(['N0']);
    expect(await numbers(name, { category: 'mw' })).toEqual(['N1']);
    await expect(tool(name, { category: 'spam' })).rejects.toMatchObject(refused(/ph \(Phishing\), mw \(Malware\)/));
  });
});

describe('ARC-09-C346 — a word is refused only when the whole list of choices is known', () => {
  const total = async (category: string) => tool('snow_ml_incidents_forecast', { category });
  beforeEach(() => {
    extend('incident');
    instance.tables.incident = ['c100', 'old'].map((category, i) => ({ sys_id: id(`i${i}`), category, sys_created_on: '2026-12-20 10:00:00' }));
  });
  const many = (n: number) => choices('incident', 'category', Object.fromEntries(Array.from({ length: n }, (_, i) => [`Category ${i}`, `c${i}`])));

  it('one beyond the first 100 goes out as it was given, and the answer says that it was not checked', async () => {
    many(101);
    expect(await total('c100')).toMatchObject({ total_incidents: 1, word_not_checked: ['category=c100'], note: expect.stringMatching(/not checked.*or not all of them/) });
    expect(await total('Category 7')).not.toHaveProperty('word_not_checked');
  });

  it('the same when the instance counts more than it shows, and when it does not count', async () => {
    many(3);
    instance.hidden = { sys_choice: 1 };
    expect(await total('c0')).toMatchObject({ word_not_checked: ['category=c0'] });
    Object.assign(instance, { hidden: 0, noTotal: true });
    expect(await total('gone')).toMatchObject({ word_not_checked: ['category=gone'] });
  });

  it('one that is no longer offered still finds its records, by its label and by its value', async () => {
    many(3);
    instance.tables.sys_choice!.push({ name: 'incident', element: 'category', label: 'Old hardware', value: 'old', language: 'en', inactive: 'true' });
    for (const asked of ['Old hardware', 'old']) expect(await total(asked)).toMatchObject({ total_incidents: 1 });
  });

  it('(control) one that is in neither list is refused', async () => {
    many(3);
    await expect(total('gone')).rejects.toMatchObject(refused(/no single category "gone" for incident.*Nothing was read/s));
  });
});

describe('ARC-09-C346 — an instance that shows this account no choices', () => {
  const LISTS: Array<[string, string, string, string]> = [
    ['snow_sec_grc_risks_index', 'sn_risk_risk', 'state', 'state'], ['snow_sec_grc_risks_index', 'sn_risk_risk', 'category', 'category'], ['snow_sec_grc_controls_index', 'sn_compliance_control', 'state', 'state'],
    ['snow_sec_grc_controls_index', 'sn_compliance_control', 'status', 'status'], ['snow_sec_compliance_policies_index', 'sn_compliance_policy', 'state', 'state'],
    ['snow_sec_audit_results_index', 'sn_audit_result', 'state', 'state'], ['snow_sec_audit_results_index', 'sn_audit_result', 'severity', 'severity'],
    ['snow_sec_security_incidents_index', 'sn_si_incident', 'category', 'category'], ['snow_itam_assets_index', 'alm_asset', 'state', 'install_status'],
    ['snow_intg_import_sets_index', 'sys_import_set', 'state', 'state'], ['snow_intg_credential_aliases_index', 'sys_alias', 'type', 'type'], ['snow_agile_epics_index', 'rm_epic', 'state', 'state'],
  ];
  it.each(LISTS)('%s: a word for %s.%s goes out as it was given, and the answer says that it was not checked', async (name, table, argument, column) => {
    extend(table);
    instance.tables[table] = ['published', 'x'].map((value, i) => ({ sys_id: id(`e${i}`), [column]: value }));
    for (const status of [undefined, 403]) {
      instance.refuses = status ? { '/api/now/table/sys_choice': status } : {};
      expect(await tool(name, { [argument]: 'published' })).toMatchObject({ count: 1, word_not_checked: [`${column}=published`], summary: expect.stringMatching(/not checked.*may come from the word/) });
      expect((await tool(name, { [argument]: 'Released' })).count).toBe(0);
    }
    expect(await tool(name, { [argument]: '4' })).not.toHaveProperty('word_not_checked');
  });

  it('a refused sign-in stays one', async () => {
    instance.refuses = { '/api/now/table/sys_choice': 401 };
    await expect(tool('snow_sec_compliance_policies_index', { state: 'published' })).rejects.toMatchObject({ code: 'AUTHENTICATION_FAILED' });
  });
});

describe('ARC-09-C346 — assets, stories and epics', () => {
  it('an asset in stock is found by the label, through the table that the class extends', async () => {
    extend('alm_hardware', 'alm_asset');
    extend('alm_asset');
    choices('alm_asset', 'install_status', { 'In use': '1', 'In stock': '6', Retired: '7' });
    instance.tables.alm_hardware = [['laptop', '1'], ['spare', '6']].map(([name, state]) => ({ sys_id: id(name!), display_name: name!, install_status: state! }));
    const names = async (state: unknown) => (await tool('snow_itam_assets_index', { asset_class: 'alm_hardware', state })).assets.map((a: { display_name: string }) => a.display_name);
    expect([await names('in_stock'), await names('6'), await names(1)]).toEqual([['spare'], ['spare'], ['laptop']]);
    await expect(names('on_order')).rejects.toMatchObject(refused(/1 \(In use\), 6 \(In stock\), 7 \(Retired\)/));
  });

  // markdown/it-business-management/agile-development/components-installed-with-agile-2.0.md:424-431
  it.each([['Draft', '-6'], ['ready', '1'], ['work_in_progress', '2'], ['Ready for testing', '-7'], ['testing', '-8'], ['complete', '3']])('a story in %s is %s', async (state, value) => {
    instance.tables.rm_story = ['-6', '1', '2', '-7', '-8', '3'].map((s) => ({ sys_id: id(`s${s}`), number: `STRY${s}`, state: s, active: s === '3' ? 'false' : 'true' }));
    expect((await tool('snow_agile_stories_index', { state })).stories.map((s: { number: string }) => s.number)).toEqual([`STRY${value}`]);
    expect((await tool('snow_agile_stories_index', { state: 'open' })).total).toBe(5);
  });

  it('a story has no other word, and an epic has the words of the instance', async () => {
    instance.tables.rm_epic = [{ sys_id: id('e'), number: 'EPIC1', state: '5' }];
    extend('rm_epic');
    choices('rm_epic', 'state', { Building: '5' });
    await expect(tool('snow_agile_stories_index', { state: 'accepted' })).rejects.toMatchObject(refused(/draft, ready, work_in_progress, ready_for_testing, testing, complete/));
    expect((await tool('snow_agile_epics_index', { state: 'building' })).epics.map((e: { number: string }) => e.number)).toEqual(['EPIC1']);
    await expect(tool('snow_agile_epics_index', { state: 'done' })).rejects.toMatchObject(refused(/5 \(Building\)/));
  });
});

describe('ARC-09-C346 — the level of a log row', () => {
  beforeEach(() => {
    choices('syslog', 'level', { Information: '0', Warning: '1', Error: '2' });
    instance.tables.syslog = [['fine', '0'], ['broken', '2']].map(([message, level]) => ({ sys_id: id(message!), message: message!, level: level!, sys_created_on: '2026-12-25 10:00:00' }));
  });

  it.each(['level=error', 'messageLIKEx^level=Error', 'messageLIKEx^ORlevel=error', 'messageLIKEx^NQlevel=error'])('%s is refused, with the number that is stored', async (query) => {
    await expect(tool('snow_rpt_sys_log_read', { query })).rejects.toMatchObject(refused(/stores 2 for Error\. Write 2 in the place of the word\. Nothing was read/));
    expect(read()).not.toContain('syslog');
  });

  it('a word that is no level, or several, is refused with the levels there are', async () => {
    await expect(tool('snow_rpt_sys_log_read', { query: 'levelINerror,fatal' })).rejects.toMatchObject(refused(/0 \(Information\), 1 \(Warning\), 2 \(Error\)/));
  });

  it.each([['level=2', ['broken']], ['level>=1', ['broken']], ['levelISNOTEMPTY', ['fine', 'broken']], ['messageLIKElevel=error', []]])('%s goes out as it is', async (query, found) => {
    expect((await tool('snow_rpt_sys_log_read', { query })).entries.map((e: { message: string }) => e.message)).toEqual(found);
  });

  it('no example of the tool asks for a level by a word', async () => {
    const { collectToolCatalog } = await import('../../src/tools/index.js');
    const texts = JSON.stringify(collectToolCatalog().find((t) => t.name === 'snow_rpt_sys_log_read'));
    expect(texts).not.toMatch(/level=[a-z]+[\^"]/i);
  });
});

// markdown/security-management/c_GetStartedWithThreatIntel.md:341-345
describe('ARC-09-C346 — observables', () => {
  const type = (name: string) => ref('sn_ti_observable_type', id(name), name);
  beforeEach(() => {
    instance.tables.sn_ti_observable_type = ['IPv4 address', 'IPv6 address', 'URL'].map((name) => ({ sys_id: id(name), name }));
    instance.tables.sn_ti_observable = [['198.51.100.7', 'IPv4 address'], ['http://198.51.100.7/x', 'URL']].map(([value, of]) => ({ sys_id: id(value!), value: value!, type: type(of!) }));
  });
  const values = (answer: Record<string, any>) => answer.records.map((r: { value: string; type_name: string }) => [r.value, r.type_name]);

  it('is found by its value, with the name of its type, and its fields as they are stored', async () => {
    const answer = await tool('snow_sec_threat_intelligence_read', { query: '198.51.100.7' });
    expect(values(answer)).toEqual([['198.51.100.7', 'IPv4 address'], ['http://198.51.100.7/x', 'URL']]);
    expect(answer.records[0].type).toEqual({ link: expect.stringContaining(id('IPv4 address')), value: id('IPv4 address') });
  });

  it('a type is one that has the word in its name', async () => {
    expect(values(await tool('snow_sec_threat_intelligence_read', { query: '198.51.100.7', type: 'address' }))).toEqual([['198.51.100.7', 'IPv4 address']]);
    expect(values(await tool('snow_sec_threat_intelligence_read', { query: '198.51.100.7', type: 'url' }))).toEqual([['http://198.51.100.7/x', 'URL']]);
  });

  it('a type that is not there is refused with those that are, and nothing is said about the address', async () => {
    await expect(tool('snow_sec_threat_intelligence_read', { query: '198.51.100.7', type: 'file_hash' }))
      .rejects.toMatchObject(refused(/"file_hash".*IPv4 address, IPv6 address, URL.*Nothing was read/s));
    expect(read()).not.toContain('sn_ti_observable');
  });

  it('the tool promises observables only', async () => {
    const { collectToolCatalog } = await import('../../src/tools/index.js');
    expect(collectToolCatalog().find((t) => t.name === 'snow_sec_threat_intelligence_read')!.description).toMatch(/Observables only/);
  });
});

describe('ARC-09-C346 — how long the tasks of a table took', () => {
  const change = (n: string, more: Record<string, string>) => ({ sys_id: id(n), number: n, active: 'false', state: '3', sys_created_on: '2026-12-20 08:00:00',
    closed_at: '2026-12-20 18:00:00', reassignment_count: '3', category: 'network', short_description: 'router swap', ...more });

  it('a closed change is counted, by the field that says when it was closed', async () => {
    instance.tables.change_request = [change('a', {}), change('b', { closed_at: '2026-12-21 04:00:00', reassignment_count: '2' }), change('c', { active: 'true', state: '-1', closed_at: '' })];
    expect(await tool('snow_ml_process_optimization_read', { table: 'change_request' })).toMatchObject({ resolved_records: 2, ended_at: 'closed_at',
      avg_resolution_hours: 15, avg_reassignments: 2.5, reassignments_level: 'HIGH' });
  });

  it('an incident is counted from the day it was resolved', async () => {
    instance.tables.incident = [{ sys_id: id('i'), active: 'true', state: '6', sys_created_on: '2026-12-20 08:00:00', resolved_at: '2026-12-20 10:00:00', closed_at: '', reassignment_count: '0' }];
    expect(await tool('snow_ml_process_optimization_read', { table: 'incident' })).toMatchObject({ resolved_records: 1, ended_at: 'resolved_at', avg_resolution_hours: 2,
      avg_reassignments: 0, reassignments_level: 'LOW' });
  });

  it('nothing found is no average and no level', async () => {
    instance.tables.change_request = [change('c', { active: 'true', state: '-1', closed_at: '' })];
    const answer = await tool('snow_ml_process_optimization_read', { table: 'change_request' });
    expect(answer).toMatchObject({ resolved_records: 0, avg_resolution_hours: null, avg_reassignments: null, reassignments_level: null, note: expect.stringMatching(/there is no average/) });
    expect(answer).not.toHaveProperty('bottleneck_indicator');
  });

  it('a table that does not say when its records end is refused', async () => {
    instance.tables.cmdb_ci = [{ sys_id: id('ci'), sys_created_on: '2026-12-20 08:00:00', active: 'false', reassignment_count: '1' }];
    await expect(tool('snow_ml_process_optimization_read', { table: 'cmdb_ci' })).rejects.toMatchObject(refused(/closed_at/));
  });

  it('a category is suggested from the closed changes too', async () => {
    instance.tables.change_request = [change('a', {}), change('b', { active: 'true', category: 'software', short_description: 'router upgrade' })];
    expect(await tool('snow_ml_auto_categorize', { table: 'change_request', short_description: 'swap the router' })).toMatchObject({ suggested_category: 'network' });
  });
});

describe('ARC-09-C346 — a word that no record holds', () => {
  interface Schema { type?: string; enum?: unknown[]; items?: Schema; properties?: Record<string, Schema>; required?: string[] }
  const valueOf = (name: string, s: Schema): unknown => s.enum?.[0]
    ?? (s.type === 'array' ? [valueOf(name, s.items ?? {})] : s.type === 'number' ? 1 : s.type === 'boolean' ? true
      : /sys_?ids?$|_id$/.test(name) ? id('c') : /table|_class$/.test(name) ? 'incident' : '1');
  /** Here the stored value is itself a word ("in progress", "onChange", "requested"). It goes out as it was given; whether there is such a value is not checked. */
  const AS_GIVEN = [
    'snow_cat_approvals_index state', 'snow_cat_my_approvals_read state', 'snow_cfg_system_properties_index type', 'snow_devops_deployments_index state',
    'snow_intg_data_sources_index type', 'snow_intg_event_log_index state', 'snow_ml_change_risk_predict type',
    'snow_rpt_job_run_history_index status', 'snow_scr_changesets_index state', 'snow_scr_client_scripts_index type', 'snow_scr_ui_actions_index type',
    'snow_us_update_sets_index state',
  ];

  it('is refused by every reading tool that filters by a choice, except where the stored value is a word', async () => {
    // Any table is there, and empty: the walk is about what is asked. Every field has a choice, and it is another one.
    const other = [{ sys_id: id('c'), label: 'Some', value: 'some', language: 'en', inactive: 'false' }];
    instance.tables = new Proxy({}, { has: () => true, get: (_all, name) => (name === 'sys_choice' ? other : []) });
    const { collectToolCatalog } = await import('../../src/tools/index.js');
    const went: string[] = [];
    let refusals = 0;
    for (const t of collectToolCatalog().filter((d) => !d.mutates && !d.unsupported)) {
      const { properties = {}, required = [] } = t.inputSchema as Schema;
      for (const name of Object.keys(properties).filter((n) => /^(state|status|severity|priority|type|level|stage)$/.test(n))) {
        if (properties[name]!.enum || properties[name]!.type === 'number') continue;
        const others = Object.fromEntries(required.filter((n) => n !== name).map((n) => [n, valueOf(n, properties[n]!)]));
        instance.calls.length = 0;
        const error = await tool(t.name, { ...others, [name]: 'no_such_word' }).then(() => undefined, (e: { code?: string }) => e);
        if (instance.calls.some((u) => /(=|IN)no_such_word/.test(u.searchParams.get('sysparm_query') ?? ''))) went.push(`${t.name} ${name}`);
        else if (error?.code === 'INVALID_REQUEST') refusals += 1;
      }
    }
    expect(went.sort()).toEqual(AS_GIVEN);
    expect(refusals).toBeGreaterThanOrEqual(15);
  });
});

describe('ARC-09-C346 — the ready mentions', () => {
  const mention = async (uri: string): Promise<Record<string, any>> => {
    const { readResource } = await import('../../src/resources/index.js');
    return on(() => readResource(client, uri)) as Promise<Record<string, any>>;
  };

  it('open changes are those in Assess, Authorize and Scheduled', async () => {
    instance.tables.change_request = ['-5', '-4', '-3', '-2', '-1', '3'].map((state) => ({ sys_id: id(`s${state}`), number: `CHG${state}`, state }));
    const { records, total } = await mention('servicenow://open-changes');
    expect([records.map((r: { number: string }) => r.number), total]).toEqual([['CHG-4', 'CHG-3', 'CHG-2'], 3]);
  });

  it('my incidents are those of the account that has signed in', async () => {
    instance.tables.incident = [['mine', 'me', 'true'], ['closed', 'me', 'false'], ['other', 'somebody', 'true']]
      .map(([number, who, active]) => ({ sys_id: id(number!), number: number!, active: active!, assigned_to: ref('sys_user', id(who!), who!) }));
    const { records, total } = await mention('servicenow://my-incidents');
    expect([records.map((r: { number: string }) => r.number), total]).toEqual([['mine'], 1]);
  });

  it('an article comes with its state', async () => {
    instance.tables.kb_knowledge = [{ sys_id: id('kb'), number: 'KB1', short_description: 'VPN setup', text: 't', workflow_state: 'retired', category: '' }];
    expect((await mention('servicenow://kb:VPN')).records[0]).toMatchObject({ number: 'KB1', workflow_state: 'retired' });
  });

  it('a mention of articles looks for one phrase, and says so', async () => {
    const { getResources } = await import('../../src/resources/index.js');
    expect(getResources().map((r) => r.description).find((d) => /^Knowledge articles/.test(d ?? ''))).toMatch(/with this phrase in the title or the text/);
  });

  it('a mention promises nothing that it does not ask for', async () => {
    const { getResources } = await import('../../src/resources/index.js');
    const texts = getResources().map((r) => `${r.name}: ${r.description}`).join('\n');
    expect(texts).not.toMatch(/this week|about to|assigned to me\b/i);
  });
});

describe('ARC-09-C346 — the query help', () => {
  const page = async (): Promise<string> => (await import('../../src/resources/query-syntax.js')).QUERY_SYNTAX_REFERENCE;
  /** Every query that the page prints: the last cell of the tables of operators and functions, the patterns, and those in the text. */
  const examples = async (): Promise<string[]> => {
    const text = await page();
    const cells = [...text.matchAll(/^\|.*\|[^|]*`([^`|]+)`[^|]*\|$/gm)].map((m) => m[1]!);
    const patterns = [...text.matchAll(/^```\n([\s\S]*?)^```/gm)].flatMap((m) => m[1]!.split('\n')).filter((line) => line && !line.startsWith('#'));
    const said = [...text.matchAll(/`([a-z_]+(?:=|>=|>|IN)[^`<]+)`/g)].map((m) => m[1]!);
    return [...new Set([...cells, ...patterns, ...said])];
  };

  it('every example goes through the check of this server', async () => {
    const all = await examples();
    expect(all.length).toBeGreaterThan(40);
    expect(all.filter((query) => { try { validateQuery(query); return false; } catch { return true; } })).toEqual([]);
  });

  it('every state is the one that the documentation prints for that class, in the list and in the examples', async () => {
    const { STATES } = await import('../../src/tools/states.js');
    const listed = Object.fromEntries([...(await page()).matchAll(/^\| (\w+) \| state \| (.+) \|$/gm)]
      .map((m) => [m[1]!, Object.fromEntries(m[2]!.split(', ').map((pair) => pair.split('=').reverse()))]));
    expect(listed).toEqual(STATES);
    expect((await examples()).filter((query) => /(^|\^)state=[a-z]/i.test(query))).toEqual([]);
  });

  it('says what ^OR belongs to', async () => {
    expect(await page()).toMatch(/`\^OR` extends the condition directly before it/);
    expect(await page()).not.toMatch(/binds tighter/);
    expect(await page()).toMatch(/^\| Greater than \|.*`priority>3`/m);
  });
});
