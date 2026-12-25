// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C349 — a figure, a trend or a verdict that a decision hangs on is made from what the instance holds.
 *
 * Until now an impact analysis listed what a server stands on instead of what stands on it, two machines in two cities were duplicates,
 * a field with "0" in it was an empty one, every licence was over-licensed, an indicator without a score was stable, and one keyword
 * brought 200 arbitrary incidents as similar ones.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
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
/** A record's id: 32 characters, readable at the end. */
const id = (name: string): string => name.toLowerCase().replace(/[^a-f0-9]/g, '0').padStart(32, '0');
const many = <T>(n: number, one: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => one(i));
const asked = (table: string): string[] => instance.calls.filter((u) => u.pathname.split('/')[4] === table)
  .map((u) => u.searchParams.get('sysparm_query') ?? '');

beforeEach(() => {
  process.env.LOG_LEVEL = 'error';
  client = new ServiceNowClient({ instanceUrl: 'https://dummy.service-now.com', authMethod: 'basic',
    basic: { username: 'the.account', password: 'd' }, maxRetries: 0 });
  Object.assign(instance, { tables: {}, strict: false, refuses: {}, hidden: 0, noTotal: false, unreadable: [] });
  instance.calls.length = 0;
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-25T12:00:00Z') });
});
afterEach(() => { vi.useRealTimers(); });

// "Parent CI depends on child CI. Meaning that problem/change in the child CI may impact the parent CI."
// (servicenow-platform/configuration-management-database-cmdb/c_CIRelationships.md)
describe('ARC-09-C349 — what a change or an outage of a CI may affect', () => {
  const rel = (parent: string, type: string, child: string) => ({ sys_id: id(`${parent}${child}`), parent: ref('cmdb_ci', id(parent), parent),
    child: ref('cmdb_ci', id(child), child), type: ref('cmdb_rel_type', id(type), type) });
  const DEPENDS = 'Depends on::Used by';
  const analyse = (args: Record<string, unknown> = {}) => tool('snow_core_analysis_impact', { ci_sys_id: id('db'), ...args });
  const names = (list: Array<{ name: string }>) => list.map((ci) => ci.name);

  it('is what depends on it, level by level, and not what it stands on', async () => {
    instance.tables.cmdb_rel_ci = [rel('app a', DEPENDS, 'db'), rel('app b', DEPENDS, 'db'), rel('ca fe', DEPENDS, 'app a'), rel('db', 'Hosted on::Hosts', 'ed')];
    const answer = await analyse();
    expect(answer).toMatchObject({ ci_sys_id: id('db'), total_impacted: 3, total_depends_on: 1 });
    expect(answer.impacted).toEqual([
      { sys_id: id('app a'), name: 'app a', level: 1, relationship: DEPENDS, through: id('db') },
      { sys_id: id('app b'), name: 'app b', level: 1, relationship: DEPENDS, through: id('db') },
      { sys_id: id('ca fe'), name: 'ca fe', level: 2, relationship: DEPENDS, through: id('app a') },
    ]);
    expect(answer.depends_on).toEqual([{ sys_id: id('ed'), name: 'ed', level: 1, relationship: 'Hosted on::Hosts', through: id('db') }]);
    expect(answer).not.toHaveProperty('not_read');
  });

  // The page says that beside "Depends on" alone. It has "Contains" (Tomcat and the WAR in it, which stops with it) and "Manages" without a direction.
  it('a CI that another type of relationship ties to it is named apart: neither impacted nor stood on, and there is no total', async () => {
    instance.tables.cmdb_rel_ci = [rel('a', 'Runs on::Runs', 'db'), rel('b', 'Hosted on::Hosts', 'db'), rel('fe', 'Manages::Managed by', 'db'),
      rel('db', DEPENDS, 'ed'), rel('db', 'Contains::Contained by', 'ca')];
    const answer = await analyse();
    expect([names(answer.impacted), names(answer.depends_on)]).toEqual([['a', 'b'], ['ed']]);
    expect(answer.connected_direction_not_known).toEqual([
      { sys_id: id('fe'), name: 'fe', level: 1, relationship: 'Manages::Managed by', through: id('db'), side: 'parent' },
      { sys_id: id('ca'), name: 'ca', level: 1, relationship: 'Contains::Contained by', through: id('db'), side: 'child' },
    ]);
    expect(answer).toMatchObject({ total_impacted: null, total_depends_on: 1 });
    expect(answer.summary).toMatch(/may affect at least 2 CI\(s\).* 2 CI\(s\) are connected by another type of relationship/);
  });

  it('a container with nothing but what it contains: that is not "0 CIs affected"', async () => {
    instance.tables.cmdb_rel_ci = many(3, (i) => rel('db', 'Contains::Contained by', `a${i}`));
    const answer = await analyse();
    expect(answer).toMatchObject({ impacted: [], total_impacted: null, depends_on: [], total_depends_on: 0 });
    expect(answer.summary).toMatch(/may affect an unknown number of CIs.* 3 CI\(s\) are connected/);
  });

  it('children that were not read may be tied to it in another way: no total of the impacted then', async () => {
    instance.tables.cmdb_rel_ci = many(130, (i) => rel('db', DEPENDS, `a${i}`));
    const answer = await analyse({ depth: 1 });
    expect(answer).toMatchObject({ impacted: [], total_impacted: null, total_depends_on: null, connected_direction_not_known: [] });
    expect(answer.not_read).toEqual([expect.stringMatching(/depends_on, level 1: 100 of 130 relationships/)]);
  });

  it('what a CI contains that is impacted itself is named too, also at the end of the walk', async () => {
    instance.tables.cmdb_rel_ci = [rel('a', 'Runs on::Runs', 'db'), rel('a', 'Contains::Contained by', 'b')];
    const answer = await analyse({ depth: 1 });
    expect(answer.total_impacted).toBeNull();
    expect(answer.connected_direction_not_known).toEqual([{ sys_id: id('b'), name: 'b', level: 2, relationship: 'Contains::Contained by', through: id('a'), side: 'child' }]);
    expect(answer).not.toHaveProperty('not_read');
  });

  it('what hangs in another way on something that it stands on is not counted: an outage of the CI does not go there', async () => {
    instance.tables.cmdb_rel_ci = [rel('a', DEPENDS, 'db'), rel('db', 'Hosted on::Hosts', 'ed'), rel('ed', 'Contains::Contained by', 'ca')];
    const answer = await analyse();
    expect(names(answer.depends_on)).toEqual(['ed']);
    expect(answer).toMatchObject({ total_impacted: 1, total_depends_on: 1, connected_direction_not_known: [] });
  });

  it('names a CI once, at its nearest level, and a circle ends', async () => {
    instance.tables.cmdb_rel_ci = [rel('a', DEPENDS, 'db'), rel('b', DEPENDS, 'db'), rel('b', DEPENDS, 'a'), rel('db', DEPENDS, 'b')];
    const answer = await analyse({ depth: 5 });
    expect([names(answer.impacted ?? []), answer.total_impacted]).toEqual([['a', 'b'], 2]);
    expect(answer.impacted.map((ci: { level: number }) => ci.level)).toEqual([1, 1]);
  });

  it('a level that was cut at its 100 rows is named, and there is no total', async () => {
    instance.tables.cmdb_rel_ci = many(130, (i) => rel(`a${i}`, DEPENDS, 'db'));
    const answer = await analyse({ depth: 1 });
    expect(answer.impacted).toHaveLength(100);
    expect(answer.total_impacted).toBeNull();
    expect(answer.not_read).toEqual([expect.stringMatching(/impacted, level 1: 100 of 130 relationships/)]);
    expect(answer.summary).toMatch(/at least 100/);
  });

  it('a walk that the depth ended is named, and there is no total; one that came to its end has one', async () => {
    instance.tables.cmdb_rel_ci = [rel('a', DEPENDS, 'db'), rel('b', DEPENDS, 'a'), rel('c', DEPENDS, 'b')];
    const cut = await analyse({ depth: 2 });
    expect([names(cut.impacted ?? []), cut.total_impacted]).toEqual([['a', 'b'], null]);
    expect(cut.not_read).toEqual([expect.stringMatching(/impacted, level 3: 1 relationship/)]);
    expect(await analyse({ depth: 3 })).toMatchObject({ total_impacted: 3 });
  });

  it('rows that this account may not read are not taken for none', async () => {
    instance.tables.cmdb_rel_ci = many(3, (i) => rel(`a${i}`, DEPENDS, 'db'));
    instance.hidden = 3;
    const answer = await analyse();
    expect(answer.total_impacted).toBeNull();
    expect(answer.not_read).toEqual([expect.stringMatching(/impacted, level 1: 0 of 3 relationships/)]);
  });

  it('no relationship is said to be that, and not "no impact"', async () => {
    instance.tables.cmdb_rel_ci = [rel('a', DEPENDS, 'b')];
    const answer = await analyse();
    expect(answer).toMatchObject({ impacted: [], total_impacted: 0, depends_on: [], total_depends_on: 0 });
    expect(answer.summary).toMatch(/cmdb_rel_ci holds no relationship/);
  });
});

describe('ARC-09-C349 — duplicates, orphans and stale records of a CI class', () => {
  const ci = (name: string, more: Record<string, unknown> = {}) => ({ sys_id: id(name), name, sys_class_name: 'cmdb_ci_computer', ...more }) as Record<string, string>;
  const place = (city: string) => ref('cmn_location', id(city), city);

  it('two machines of one name in two cities are no duplicates; two in one city are', async () => {
    instance.tables.cmdb_ci_computer = [ci('a', { name: 'PRINTSRV', location: place('Sofia') }), ci('b', { name: 'PRINTSRV', location: place('Plovdiv') }),
      ci('c', { name: 'printsrv ', location: place('Sofia') })];
    const answer = await tool('snow_cmdb_duplicates_query', { ci_class: 'cmdb_ci_computer', match_fields: ['name', 'location'] });
    expect(answer.duplicate_groups).toBe(1);
    expect(answer.duplicates[0]).toMatchObject({ match_key: `printsrv||${id('Sofia')}`, count: 2 });
    expect(answer.duplicates[0].records.map((r: { sys_id: string }) => r.sys_id).sort()).toEqual([id('a'), id('c')]);
  });

  // By default name, serial number and IP address are compared, and one Tomcat on each host has only the name of the three.
  it('records that share the name and nothing else that was compared are no duplicates; a group names the match fields that were empty in it', async () => {
    instance.tables.cmdb_ci = [ci('a', { name: 'Tomcat', serial_number: '', ip_address: '' }), ci('b', { name: 'Tomcat', serial_number: '', ip_address: '' }),
      ci('c', { name: 'DB1', serial_number: 'S1', ip_address: '' }), ci('d', { name: 'db1', serial_number: 'S1', ip_address: '' })];
    const answer = await tool('snow_cmdb_duplicates_query');
    expect(answer.duplicate_groups).toBe(1);
    expect(answer.duplicates).toEqual([expect.objectContaining({ match_key: 'db1||s1||', empty_fields: ['ip_address'], count: 2 })]);
    expect(answer.same_name_only).toEqual([expect.objectContaining({ match_key: 'tomcat||||', empty_fields: ['serial_number', 'ip_address'], count: 2 })]);
    expect(answer.summary).toMatch(/1 group\(s\) share the name and nothing else that was compared.*same_name_only/);
  });

  it('nor are those that a caller compares by the name alone', async () => {
    instance.tables.cmdb_ci = [ci('a', { name: 'Tomcat', serial_number: '1' }), ci('b', { name: 'Tomcat', serial_number: '2' })];
    const answer = await tool('snow_cmdb_duplicates_query', { match_fields: ['name'] });
    expect(answer).toMatchObject({ duplicate_groups: 0, duplicates: [], same_name_only: [{ match_key: 'tomcat', empty_fields: [], count: 2 }] });
  });

  it('a field that the class does not have, or that this account may not read, is refused by name: every key would be made without it', async () => {
    instance.tables.cmdb_ci_computer = [ci('a', { name: 'x', serial_number: '1' }), ci('b', { name: 'x', serial_number: '2' })];
    const look = (field: string) => tool('snow_cmdb_duplicates_query', { ci_class: 'cmdb_ci_computer', match_fields: ['name', field] });
    await expect(look('serial')).rejects.toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringMatching(/by "serial".*Near "serial": serial_number/s) });
    instance.unreadable = ['serial_number'];
    await expect(look('serial_number')).rejects.toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringMatching(/"cmdb_ci_computer" shows "serial_number"/) });
  });

  it('says how many were compared out of how many, and brings equal ones together', async () => {
    instance.tables.cmdb_ci_computer = [ci('a', { name: 'twin', serial_number: '1', ip_address: '' }), ...many(300, (i) => ci(`b${i}`, { name: `zz${i}`, serial_number: `${i}`, ip_address: '' })),
      ci('c', { name: 'twin', serial_number: '1', ip_address: '' })];
    const answer = await tool('snow_cmdb_duplicates_query', { ci_class: 'cmdb_ci_computer' });
    expect(answer).toMatchObject({ scanned: 100, duplicate_groups: 1 });
    expect(answer.summary).toMatch(/Compared 100 of 302/);
  });

  it('limit is the number of orphans: the class is read on until they are found', async () => {
    instance.tables.cmdb_ci_server = many(240, (i) => ci(`a${i}`, { operational_status: '1' }));
    const link = (parent: string, child: string) => ({ sys_id: id(`${parent}${child}`), parent: ref('cmdb_ci', id(parent)), child: ref('cmdb_ci', id(child)) });
    // The last ten stand in no relationship; the others are a parent or a child in one.
    instance.tables.cmdb_rel_ci = many(115, (i) => link(`a${2 * i}`, `a${2 * i + 1}`));
    const orphans = await tool('snow_cmdb_orphans_query', { ci_class: 'cmdb_ci_server', limit: 4 });
    expect(orphans.orphan_count).toBe(4);
    const all = await tool('snow_cmdb_orphans_query', { ci_class: 'cmdb_ci_server' });
    expect(all).toMatchObject({ orphan_count: 10, scanned: 240 });
    expect(all.orphans.map((o: { name: string }) => o.name).sort()).toEqual(many(10, (i) => `a${230 + i}`));
    expect(all.summary).toMatch(/all 240/);
    // The four were found in the middle of a page: going on from there brings the other six, none twice and none left out.
    const more = await tool('snow_cmdb_orphans_query', { ci_class: 'cmdb_ci_server', offset: orphans.next_offset });
    expect([...orphans.orphans, ...more.orphans].map((o: { name: string }) => o.name).sort()).toEqual(all.orphans.map((o: { name: string }) => o.name).sort());
  });

  it('a large class is read in parts: the answer says how far it came, and where to go on', async () => {
    instance.tables.cmdb_ci_server = many(2_300, (i) => ci(`a${i}`, { operational_status: '1' }));
    instance.tables.cmdb_rel_ci = many(2_200, (i) => ({ sys_id: id(`e${i}`), parent: ref('cmdb_ci', id(`a${i}`)), child: ref('cmdb_ci', id('d')) }));
    const first = await tool('snow_cmdb_orphans_query', { ci_class: 'cmdb_ci_server', limit: 500 });
    expect(first).toMatchObject({ scanned: 2_000, next_offset: 2_000 });
    expect(first.summary).toMatch(/2000 of 2300.*offset 2000/);
    const rest = await tool('snow_cmdb_orphans_query', { ci_class: 'cmdb_ci_server', limit: 500, offset: 2_000 });
    expect(first.orphan_count + rest.orphan_count).toBe(100);
    expect(rest).not.toHaveProperty('next_offset');
  });

  it('an instance that does not say how many there are: the class ends where nothing more comes', async () => {
    instance.tables.cmdb_ci_server = many(130, (i) => ci(`a${i}`, { operational_status: '1' }));
    instance.tables.cmdb_rel_ci = [];
    instance.noTotal = true;
    const answer = await tool('snow_cmdb_orphans_query', { ci_class: 'cmdb_ci_server', limit: 500 });
    expect(answer).toMatchObject({ scanned: 130, orphan_count: 130 });
    expect(answer).not.toHaveProperty('next_offset');
  });

  it.each([
    ['snow_cmdb_duplicates_query', { match_fields: ['name', 'operational_status'] }, 'duplicate_groups', 1],
    ['snow_cmdb_orphans_query', {}, 'orphan_count', 2],
    ['snow_cmdb_stale_query', {}, 'stale_count', 2],
  ])('%s: a class without a column "active" is not filtered by it, on both kinds of instance', async (name, args, figure, n) => {
    const old = { sys_updated_on: '2024-01-01 00:00:00', operational_status: '1', discovery_source: '' };
    instance.tables.cmdb_ci_rack = [ci('a', { name: 'x', ...old }), ci('b', { name: 'x', ...old })];
    instance.tables.cmdb_rel_ci = [{ sys_id: id('f'), parent: ref('cmdb_ci', id('d')), child: ref('cmdb_ci', id('e')) }];
    for (const strict of [false, true]) {
      instance.strict = strict;
      instance.calls.length = 0;
      const answer = await tool(name, { ci_class: 'cmdb_ci_rack', ...args });
      expect({ strict, [figure]: answer[figure] }).toEqual({ strict, [figure]: n });
      expect(asked('cmdb_ci_rack').filter((q) => q.includes('active=true')), 'the condition that the class cannot read').toEqual([]);
    }
  });

  it('and one that has the column is: a retired record is no duplicate', async () => {
    instance.tables.cmdb_ci_vm = [ci('a', { name: 'x', serial_number: '1', active: 'true' }), ci('b', { name: 'x', serial_number: '1', active: 'false' })];
    expect(await tool('snow_cmdb_duplicates_query', { ci_class: 'cmdb_ci_vm', match_fields: ['name', 'serial_number'] })).toMatchObject({ scanned: 1, duplicate_groups: 0 });
  });
});

describe('ARC-09-C349 — how many records have a value in a field', () => {
  const check = (args: Record<string, unknown>) => tool('snow_perf_table_completeness_check', { table: 'incident', ...args });
  const incident = (i: number) => ({ sys_id: id(`a${i}`), number: `INC${i}`, reassignment_count: '0', active: i < 100 ? 'true' : 'false',
    assigned_to: i % 4 === 0 ? ref('sys_user', id('b')) : '' });

  it('is counted by the instance, over all of them, and "0" is a value', async () => {
    instance.tables.incident = many(400, incident);
    expect(await check({ fields: 'reassignment_count, assigned_to' })).toEqual({ table: 'incident', query: 'all records', total_records: 400, field_completeness: {
      reassignment_count: { non_empty: 400, total: 400, completeness_pct: '100.0%' }, assigned_to: { non_empty: 100, total: 400, completeness_pct: '25.0%' },
    } });
  });

  it('holds for the caller\'s filter, each part of it', async () => {
    instance.tables.incident = many(400, incident);
    expect(await check({ fields: 'assigned_to', query: 'active=true' })).toMatchObject({ total_records: 100, field_completeness: { assigned_to: { non_empty: 25 } } });
    expect(await check({ fields: 'assigned_to', query: 'number=INC1^NQnumber=INC0^ORDERBYnumber' }))
      .toMatchObject({ total_records: 2, field_completeness: { assigned_to: { non_empty: 1 } } });
    // ^^ is a caret in a value, so no new part begins there.
    const { inEveryPart } = await import('../../src/servicenow/client.js');
    expect(inEveryPart('name=x^^NQy^a=1^NQb=2^EQ', 'c=3')).toBe('c=3^name=x^^NQy^a=1^NQc=3^b=2^EQ');
    expect(inEveryPart(undefined, 'c=3')).toBe('c=3');
  });

  it.each([false, true])('a field that the table does not have is refused by name, and is not 0 percent filled (property set: %s)', async (strict) => {
    instance.tables.incident = many(4, incident);
    instance.strict = strict;
    await expect(check({ fields: 'assigned_to,caller' })).rejects.toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringContaining('"caller"') });
  });

  it('without a record there is no percentage', async () => {
    instance.tables.incident = many(4, incident);
    const answer = await check({ fields: 'assigned_to', query: 'number=INC9' });
    expect(answer).toMatchObject({ total_records: 0, field_completeness: { assigned_to: { non_empty: 0, total: 0, completeness_pct: null } } });
  });
});

// The page has the labels and no column names (it-asset-management/software-asset-management/license-metric-results-fields.md), so the tool
// finds the columns by them. "Over-licensed" is what the documentation calls rights that are owned and not used.
describe('ARC-09-C349 — licences', () => {
  const result = (name: string, owned: string, used: string, available: string, more: Record<string, string> = {}) => ({ sys_id: id(name),
    software_model_result: ref('samp_sw_model_result', id(name), name), license_metric: ref('samp_license_metric', id('ab'), 'Per device'),
    rights_owned: owned, rights_used: used, rights_available: available, rights_needed: '0', unlicensed_installs: '0', sys_created_on: '2026-12-20 02:00:00', ...more });

  // The table that the two tools read until now is on every instance.
  beforeEach(() => { instance.tables.alm_license = [{ sys_id: id('a'), display_name: 'Visio' }]; });

  it('more used than owned is under-licensed, and fewer is not called a fault', async () => {
    instance.tables.samp_license_metric_result = [result('Visio', '10', '14', '-4'), result('Project', '10', '4', '6'), result('Word', '5', '5', '0')];
    const { compliance_report: rows } = await tool('snow_itam_license_compliance_read');
    const rest = { needed: 0, unlicensed_installs: 0, sys_created_on: '2026-12-20 02:00:00' };
    expect(rows).toEqual([
      { license: 'Visio', metric: 'Per device', owned: 10, in_use: 14, available: -4, ...rest, compliance: 'under-licensed', because: 'more rights are used than owned' },
      { license: 'Project', metric: 'Per device', owned: 10, in_use: 4, available: 6, ...rest, compliance: 'compliant' },
      { license: 'Word', metric: 'Per device', owned: 5, in_use: 5, available: 0, ...rest, compliance: 'compliant' },
    ]);
  });

  // "If you do not have enough rights to license all users, none of the users are licensed and the product is marked as Not Compliant."
  // (it-asset-management/software-asset-management/ibm-user-based-licensing.md): none are used, and what is missing stands in columns of its own.
  it.each([
    ['rights_needed', '125', '"Rights needed" is 125'],
    ['unlicensed_installs', '3', '"Unlicensed installs" is 3'],
  ])('100 owned, none used, %s %s: under-licensed, and no word of buying fewer', async (column, figure, because) => {
    instance.tables.samp_license_metric_result = [result('Suite', '100', '0', '100', { [column]: figure })];
    expect((await tool('snow_itam_license_compliance_read')).compliance_report[0]).toMatchObject({ compliance: 'under-licensed', because });
    const answer = await tool('snow_itam_license_optimization_read');
    expect(answer.recommendations[0].recommendation).toBe(`under-licensed — ${because}`);
    expect(answer).toMatchObject({ under_licensed_count: 1, below_threshold_count: 0 });
  });

  it('where neither of the two columns came, nothing is called compliant and nobody is told to buy fewer', async () => {
    const bare = { sys_id: id('a'), software_model_result: 'Suite', rights_owned: '100', rights_used: '0' };
    const read = async (row: Record<string, string>) => {
      instance.tables.samp_license_metric_result = [row];
      return (await tool('snow_itam_license_compliance_read')).compliance_report[0];
    };
    const because = expect.stringMatching(/neither "Rights needed" nor "Unlicensed installs"/);
    expect(await read(bare)).toMatchObject({ needed: null, unlicensed_installs: null, compliance: 'unknown', because });
    const answer = await tool('snow_itam_license_optimization_read');
    expect(answer.recommendations[0]).toMatchObject({ usage_pct: 0, recommendation: 'unknown', because });
    expect(answer).toMatchObject({ under_licensed_count: 0, below_threshold_count: 0 });
    // One of the two says it, and more used than owned stays a sign of its own.
    expect(await read({ ...bare, rights_needed: '0' })).toMatchObject({ compliance: 'compliant' });
    expect(await read({ ...bare, rights_used: '120' })).toMatchObject({ compliance: 'under-licensed', because: 'more rights are used than owned' });
  });

  it('a figure that is not there is unknown, and so is what would follow from it', async () => {
    instance.tables.samp_license_metric_result = [result('Visio', '', '14', '')];
    expect((await tool('snow_itam_license_compliance_read')).compliance_report[0]).toMatchObject({ owned: null, in_use: 14, available: null, compliance: 'unknown' });
    expect((await tool('snow_itam_license_optimization_read')).recommendations[0]).toMatchObject({ owned: null, usage_pct: null, recommendation: 'unknown' });
  });

  it('a recommendation follows from the use, and none from a licence without rights', async () => {
    instance.tables.samp_license_metric_result = [result('Visio', '10', '14', '-4'), result('Project', '10', '4', '6'), result('Word', '10', '9', '1'), result('Free', '0', '0', '0')];
    const answer = await tool('snow_itam_license_optimization_read');
    expect(answer.recommendations.map((r: Record<string, unknown>) => [r.license, r.usage_pct, r.recommendation])).toEqual([
      ['Visio', 140, 'under-licensed — more rights are used than owned'], ['Project', 40, 'below the threshold — look whether fewer rights would do'],
      ['Word', 90, 'none'], ['Free', null, 'none'],
    ]);
    expect(answer).toMatchObject({ under_licensed_count: 1, below_threshold_count: 1 });
    expect((await tool('snow_itam_license_optimization_read', { software_name: 'vis' })).recommendations).toHaveLength(1);
  });

  // Reconciliation "is run at a specified frequency (default is weekly)" (c_SAMReconciliation.md), and no page says that earlier results leave the table.
  it.each([
    ['snow_itam_license_compliance_read', 'compliance_report'],
    ['snow_itam_license_optimization_read', 'recommendations'],
  ])('%s: the newest result stands first, each with its date, and the answer says that several runs may be among them', async (name, key) => {
    instance.tables.samp_license_metric_result = [result('Suite', '10', '12', '-2', { sys_created_on: '2026-03-01 02:00:00' }),
      result('Suite', '15', '12', '3', { sys_created_on: '2026-12-20 02:00:00' })];
    const answer = await tool(name);
    expect(answer[key].map((row: Record<string, unknown>) => [row.sys_created_on, row.owned])).toEqual([['2026-12-20 02:00:00', 15], ['2026-03-01 02:00:00', 10]]);
    expect(answer.note).toMatch(/results of several reconciliation runs.*be counted, more than once/);
    const { collectToolCatalog } = await import('../../src/tools/index.js');
    expect(collectToolCatalog().find((t) => t.name === name)!.description).toMatch(/newest first, rows of several reconciliation runs may be among them/);
  });

  it.each(['snow_itam_license_compliance_read', 'snow_itam_license_optimization_read'])('%s: without the table the reason is said', async (name) => {
    await expect(tool(name)).rejects.toMatchObject({ message: expect.stringMatching(/samp_license_metric_result.*Software Asset Management Professional/s) });
  });

  it.each(['snow_itam_license_compliance_read', 'snow_itam_license_optimization_read'])('%s: an empty table is a reconciliation that left nothing, and says nothing about the licences', async (name) => {
    instance.tables.samp_license_metric_result = [];
    expect(await tool(name)).toMatchObject({ count: 0, note: expect.stringMatching(/reconciliation.*has not run/) });
  });

  it.each(['snow_itam_license_compliance_read', 'snow_itam_license_optimization_read'])('%s: software_name without a column for the software is refused by its label', async (name) => {
    instance.tables.samp_license_metric_result = [{ sys_id: id('1'), rights_owned: '10', rights_used: '12' }];
    // All results would come back as if they had been filtered.
    await expect(tool(name, { software_name: 'Visio' })).rejects.toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringMatching(/no column for "Software model result"/) });
    expect(await tool(name)).toMatchObject({ total: 1 });
  });

  it('columns that do not answer to the labels are named, and no row is judged', async () => {
    instance.tables.samp_license_metric_result = [{ sys_id: id('a'), software_model_result: 'Visio', owned: '3' }];
    await expect(tool('snow_itam_license_compliance_read')).rejects.toThrow(/"Rights owned", "Rights used"/);
  });
});

describe('ARC-09-C349 — the scorecard of an indicator', () => {
  const score = (date: string, value: string, element = '', created = date) => ({ sys_id: id(`${date}${element}`), indicator: ref('pa_indicators', id('f')), value, date,
    breakdown_element: element, sys_created_on: `${created} 01:00:00` });
  type Scores = Array<ReturnType<typeof score>>;
  /** `lacks`: a column that pa_scores does not have on this instance. */
  const read = async (name: string, scores: Scores, args: Record<string, unknown> = {}, lacks = '') => {
    instance.tables.pa_indicators = [{ sys_id: id('f'), name: 'Open incidents', unit: '', direction: '1' }];
    instance.tables.pa_scores = [{ ...score('2020-01-01', '1'), indicator: ref('pa_indicators', id('a')) }, ...scores]
      .map((row) => Object.fromEntries(Object.entries(row).filter(([column]) => column !== lacks)));
    return tool(name, { indicator_sys_id: id('f'), ...args });
  };
  const card = (scores: Scores, args?: Record<string, unknown>, lacks?: string) => read('snow_perf_pa_scorecard_read', scores, args, lacks);
  const series = (scores: Scores, args?: Record<string, unknown>, lacks?: string) => read('snow_perf_pa_time_series_read', scores, args, lacks);
  /** The day so many days ago. */
  const ago = (days: number): string => new Date(Date.UTC(2026, 11, 25 - days)).toISOString().slice(0, 10);

  it.each([
    [[], null, null, 'no score found'],
    [[['2026-12-24', '7']], '7', null, 'unknown: there is one score'],
    [[['2026-12-23', '7'], ['2026-12-24', '7']], '7', '7', 'no change'],
    [[['2026-12-23', '6'], ['2026-12-24', '7']], '7', '6', 'up'],
    [[['2026-12-23', '10'], ['2026-12-24', '9']], '9', '10', 'down'],
    [[['2026-12-23', ''], ['2026-12-24', '9']], '9', '', 'unknown: a score holds no number'],
  ])('%j: %s, before it %s, %s', async (scores, current, previous, trend) => {
    expect(await card(scores.map(([date, value]) => score(date!, value!)))).toMatchObject({ current_value: current, previous_value: previous, trend });
  });

  it('the score of one element of a breakdown is not that of the indicator', async () => {
    const answer = await card([score('2026-12-23', '90'), score('2026-12-24', '100'), score('2026-12-24', '3', 'hardware'), score('2026-12-25', '4', 'software')]);
    expect(answer).toMatchObject({ current_value: '100', previous_value: '90', trend: 'up', last_collected: '2026-12-24' });
    expect(await card([score('2026-12-24', '100'), score('2026-12-24', '3', 'hardware')], { breakdown_sys_id: 'hardware' })).toMatchObject({ current_value: '3' });
  });

  it('the latest is the latest day, not the last one written: old scores can be collected later', async () => {
    expect(await card([score('2026-12-24', '100'), score('2025-01-01', '1', '', '2026-12-25')])).toMatchObject({ current_value: '100', trend: 'up' });
  });

  // No page prints `breakdown_element` or `date` as a column of pa_scores, and an instance leaves out what it cannot read without a word.
  it('where a score shows no breakdown element, the scores come as they are: no value, no trend, and the reason', async () => {
    await expect(card([score('2026-12-23', '90'), score('2026-12-24', '100')], {}, 'breakdown_element')).resolves.toMatchObject({
      current_value: null, previous_value: null,
      trend: expect.stringMatching(/^unknown: .*no column "breakdown_element".*single breakdown elements may be among them/),
      scores: [expect.objectContaining({ value: '100' }), expect.objectContaining({ value: '90' })] });
    expect(asked('pa_scores').filter((query) => query.includes('breakdown_element')), 'the condition that it cannot read').toEqual([]);
  });

  it('and one element that is asked for by name is refused there: its scores could not be told from the others', async () => {
    await expect(card([score('2026-12-24', '100')], { breakdown_sys_id: id('ab') }, 'breakdown_element'))
      .rejects.toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringMatching(/"breakdown_element".*Without breakdown_sys_id the scores come as they are/) });
  });

  it('where a score shows no date, the last one written is not called the latest', async () => {
    expect(await card([score('2026-12-24', '100'), score('2025-01-01', '1', '', '2026-12-25')], {}, 'date')).toMatchObject({ current_value: null,
      previous_value: null, trend: expect.stringMatching(/^unknown: .*no column "date"/), scores: [expect.objectContaining({ value: '1' }), expect.objectContaining({ value: '100' })] });
  });

  it('an element without a score does not put the blame on the tables of newer instances, when this one holds scores of the indicator', async () => {
    const answer = await card([score('2026-12-24', '100')], { breakdown_sys_id: id('ab') });
    expect(answer).toMatchObject({ trend: 'no score found', note: expect.stringMatching(/^pa_scores holds scores of this indicator, but none/) });
    const { collectToolCatalog } = await import('../../src/tools/index.js');
    const { properties } = collectToolCatalog().find((t) => t.name === 'snow_perf_pa_scorecard_read')!.inputSchema as { properties: Record<string, { description: string }> };
    expect(properties.breakdown_sys_id.description).toMatch(/sys_id of one breakdown element.*not of the breakdown/);
  });

  it('over time, too, the score of one breakdown element is not that of the indicator; one element is read when it is named', async () => {
    const scores = [score(ago(2), '90'), score(ago(2), '3', 'hardware'), score(ago(1), '100'), score(ago(1), '4', 'hardware')];
    const shown = (answer: Record<string, any>) => answer.records.map((r: Record<string, unknown>) => [r.date, r.value, r.breakdown_element]);
    expect(shown(await series(scores))).toEqual([[ago(2), '90', ''], [ago(1), '100', '']]);
    expect(shown(await series(scores, { breakdown_sys_id: 'hardware' }))).toEqual([[ago(2), '3', 'hardware'], [ago(1), '4', 'hardware']]);
  });

  it('without dates it is the last 30 days, as the description says, and not the oldest 100 scores', async () => {
    const scores = many(150, (i) => score(ago(149 - i), `${i}`));
    const answer = await series(scores);
    expect([answer.records[0].date, answer.records.at(-1).date]).toEqual([ago(30), ago(0)]);
    expect(answer).toMatchObject({ count: 31, total: 31 });
    // A period that the caller gives stays what it is.
    expect(await series(scores, { end_date: ago(140) })).toMatchObject({ total: 10 });
    expect(await series(scores, { start_date: ago(60) })).toMatchObject({ total: 61 });
  });

  it('an indicator with older scores only: the answer says that there are some, and does not send the reader to other tables', async () => {
    expect(await series([score(ago(300), '7')])).toMatchObject({ count: 0, note: expect.stringMatching(/^pa_scores holds scores of this indicator, but none/) });
  });

  it('over time, too, what a score does not show is said, and a period that cannot be read is refused', async () => {
    const scores = [score(ago(2), '90'), score(ago(1), '100')];
    expect(await series(scores, {}, 'breakdown_element')).toMatchObject({ count: 2, note: expect.stringMatching(/single breakdown elements may be among them/) });
    expect(await series(scores, {}, 'date')).toMatchObject({ count: 2, note: expect.stringMatching(/no column "date"/) });
    await expect(series(scores, { start_date: ago(1) }, 'date')).rejects.toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringMatching(/no period can be read/) });
  });

  it.each(['snow_perf_pa_scorecard_read', 'snow_perf_pa_time_series_read'])('%s: scores that are counted and do not come are not "no score"', async (name) => {
    instance.hidden = 2;
    await expect(read(name, [score('2026-12-23', '90'), score('2026-12-24', '100')])).rejects.toMatchObject({ code: 'INSUFFICIENT_PRIVILEGES',
      message: expect.stringMatching(/counts 2 record\(s\) in "pa_scores" for .*, and none came/) });
  });

  it('of scores that do not all come the latest may be a missing one: no value and no trend', async () => {
    instance.hidden = 1;
    expect(await card([score('2026-12-22', '80'), score('2026-12-23', '90'), score('2026-12-24', '100')])).toMatchObject({
      current_value: null, previous_value: null, trend: expect.stringMatching(/^unknown: .*the latest may be one of them/),
      scores: [expect.objectContaining({ value: '90' }), expect.objectContaining({ value: '80' })] });
  });

  it.each(['snow_perf_pa_scorecard_read', 'snow_perf_pa_time_series_read'])('%s: no score says which table was read, and that newer instances keep theirs elsewhere', async (name) => {
    instance.tables.pa_indicators = [{ sys_id: id('f'), name: 'Open incidents', unit: '', direction: '1' }];
    instance.tables.pa_scores = [{ ...score('2020-01-01', '1'), indicator: ref('pa_indicators', id('a')) }];
    expect(await tool(name, { indicator_sys_id: id('f') }))
      .toMatchObject({ note: expect.stringMatching(/pa_scores\b.*newer instances.*pa_scores_l1.*pa_scores_l2.*does not read/i) });
    instance.tables.pa_scores.push(score('2026-12-24', '7'));
    expect(await tool(name, { indicator_sys_id: id('f') })).not.toHaveProperty('note');
    const { collectToolCatalog } = await import('../../src/tools/index.js');
    expect(collectToolCatalog().find((t) => t.name === name)!.description).toMatch(/pa_scores_l1/);
  });

  it('takes no period, which it never sent', async () => {
    await expect(card([], { period: 'last_year' })).rejects.toThrow(/takes no `period`/);
  });
});

describe('ARC-09-C349 — similar incidents, a suggested category and unusual values', () => {
  const incident = (i: number, text: string, more: Record<string, string> = {}) => ({ sys_id: id(`a${i}`), number: `INC${i}`, short_description: text, state: '7', category: 'network',
    subcategory: '', priority: '3', resolved_at: `2026-12-${String(i).padStart(2, '0')} 08:00:00`, sys_created_on: `2026-12-${String(i).padStart(2, '0')} 07:00:00`,
    close_code: 'Solved (Permanently)', close_notes: 'restarted', reassignment_count: '1', ...more });

  it('similar ones hold a word of the description: the newest first among equals, with how they were closed', async () => {
    instance.tables.incident = [incident(1, 'VPN drops'), incident(2, 'printer jam'), incident(3, 'vpn drops at home'), incident(4, 'vpn open', { state: '2' }), incident(5, 'VPN slow')];
    const answer = await tool('snow_ml_similar_incidents_query', { short_description: 'vpn drops' });
    expect(answer.similar_incidents.map((r: Record<string, unknown>) => [r.number, r._match_score])).toEqual([['INC3', 2], ['INC1', 2], ['INC5', 1]]);
    expect(answer.similar_incidents[0]).toMatchObject({ close_code: 'Solved (Permanently)' });
  });

  it('one word brings no arbitrary incidents, on both kinds of instance, and the incident itself is not among them', async () => {
    instance.tables.incident = [incident(1, 'printer jam'), incident(2, 'vpn'), incident(3, 'vpn')];
    for (const strict of [false, true]) {
      instance.strict = strict;
      const answer = await tool('snow_ml_similar_incidents_query', { incident_sys_id: id('a2') });
      expect(answer.similar_incidents.map((r: Record<string, unknown>) => r.number)).toEqual(['INC3']);
      expect(await tool('snow_ml_similar_incidents_query', { short_description: 'laptop' })).toMatchObject({ similar_incidents: [], total_candidates: 0 });
    }
  });

  it('an incident in which this account reads no word is not called similar', async () => {
    instance.tables.incident = [incident(1, 'vpn'), incident(2, 'vpn')];
    instance.unreadable = ['short_description'];
    expect(await tool('snow_ml_similar_incidents_query', { short_description: 'vpn' })).toMatchObject({ similar_incidents: [], total_candidates: 2 });
  });

  it('a category is suggested from the newest 500, with the counts and without a confidence', async () => {
    instance.tables.incident = [...many(20, (i) => incident(i + 1, 'vpn drops again', { sys_created_on: `2020-01-${String(i + 1).padStart(2, '0')} 00:00:00`, category: 'old' })),
      ...many(500, () => incident(9, 'vpn drops'))];
    const answer = await tool('snow_ml_auto_categorize', { short_description: 'vpn drops' });
    expect(answer).toMatchObject({ suggested_category: 'network', top_categories: [{ category: 'network', record_count: 500 }] });
    expect(answer).not.toHaveProperty('confidence');
    expect(answer.based_on).toMatch(/shared words/);
  });

  it('a value that is missing is not 0', async () => {
    instance.tables.incident = [...many(20, (i) => incident((i % 20) + 1, 'x', { reassignment_count: i % 2 ? '10' : '11' })), ...many(5, () => incident(9, 'x', { reassignment_count: '' }))];
    expect(await tool('snow_ml_anomalies_detect', { table: 'incident', field: 'reassignment_count' }))
      .toMatchObject({ total_records: 25, records_with_a_number: 20, mean: 10.5, std_dev: 0.5, anomaly_count: 0 });
  });

  it.each([['category', /no number in "category"/], ['zz', /"incident" by "zz"/], ['sys_created_on', /no number in "sys_created_on"/]])(
    '%s: without a number there is no mean', async (field, words) => {
      instance.tables.incident = [incident(20, 'x'), incident(21, 'x')];
      await expect(tool('snow_ml_anomalies_detect', { table: 'incident', field })).rejects.toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringMatching(words) });
    });

  it('without a single record there is no mean: null, and not 0', async () => {
    instance.tables.incident = [incident(20, 'x', { sys_created_on: '2020-01-01 00:00:00' })];
    expect(await tool('snow_ml_anomalies_detect', { table: 'incident', field: 'reassignment_count' }))
      .toMatchObject({ total_records: 0, records_with_a_number: 0, mean: null, std_dev: null, anomaly_count: 0 });
  });

  it('a field that this account may not read is named, and not called one without a number', async () => {
    instance.tables.incident = [incident(20, 'x'), incident(21, 'x')];
    instance.unreadable = ['reassignment_count'];
    await expect(tool('snow_ml_anomalies_detect', { table: 'incident', field: 'reassignment_count' })).rejects.toThrow('"incident" shows "reassignment_count"');
  });
});

describe('ARC-09-C349 — a total is what the instance counts, and not the length of the page', () => {
  const SET = { sys_id: id('5e'), name: 'ENG-1', state: 'complete' };
  const [created, resolved] = ['2026-12-20 07:00:00', '2026-12-20 09:00:00'];
  const incident = (i: number, more: Record<string, string> = {}) => ({ sys_id: id(`a${i}`), number: `INC${i}`, short_description: 'vpn drops', state: '7', category: 'network',
    subcategory: '', priority: '3', reassignment_count: '1', assignment_group: '', close_code: '', close_notes: '', resolved_at: resolved, sys_created_on: created, ...more });
  const conversation = (i: number, state: string, on = created) => ({ sys_id: id(`c${i}`), state, topic: '', sys_created_on: on });

  it.each([
    ['snow_ml_similar_incidents_query', { short_description: 'vpn drops' }, 'total_candidates', { ranked: 200 }],
    ['snow_ml_auto_categorize', { short_description: 'vpn drops' }, 'total_resolved_analysed', { scanned: 500 }],
    ['snow_ml_anomalies_detect', { table: 'incident', field: 'reassignment_count' }, 'total_records', { scanned: 1_000 }],
    ['snow_ml_process_optimization_read', { table: 'incident' }, 'resolved_records', { scanned: 1_000 }],
    ['snow_ml_virtual_agent_nlu_exec', {}, 'total_conversations', { scanned: 500, completion_rate: '100%' }],
    ['snow_cmdb_stale_query', {}, 'stale_count', { count: 50 }],
    ['snow_us_update_set_preview', { sys_id: SET.sys_id }, 'change_count', { count: 100 }],
    ['snow_us_update_set_export', { sys_id: SET.sys_id }, 'change_count', { count: 500 }],
    ['snow_deploy_deployment_validate', { update_set_sys_id: SET.sys_id }, 'total_changes', { rows_read: { count: 500 } }],
  ])('%s: %j of 1,200', async (name, args, total, read) => {
    Object.assign(instance.tables, {
      incident: many(1_200, incident), sys_cs_conversation: many(1_200, (i) => conversation(i, 'completed')), sys_update_set: [SET],
      sys_update_xml: many(1_200, (i) => ({ sys_id: id(`e${i}`), update_set: ref('sys_update_set', SET.sys_id), name: `x${i}`, type: 'Business Rule', action: 'INSERT_OR_UPDATE', payload: '', sys_updated_on: created })),
      cmdb_ci: many(1_200, (i) => ({ sys_id: id(`b${i}`), name: `ci${i}`, sys_class_name: 'cmdb_ci', operational_status: '1', active: 'true', discovery_source: '', sys_updated_on: '2024-01-01 00:00:00' })),
    });
    expect(await tool(name, args)).toMatchObject({ [total]: 1_200, ...read });
    instance.noTotal = true;
    expect(await tool(name, args)).toMatchObject({ [total]: null, ...read });
  });

  it('a mean and a rate are those of the newest rows of the period, and not of any that came', async () => {
    instance.tables.incident = [...many(200, (i) => incident(i, { reassignment_count: '100', sys_created_on: '2026-12-01 07:00:00' })), ...many(1_000, (i) => incident(i + 200))];
    expect(await tool('snow_ml_anomalies_detect', { table: 'incident', field: 'reassignment_count' })).toMatchObject({ total_records: 1_200, scanned: 1_000, mean: 1 });
    instance.tables.sys_cs_conversation = [...many(200, (i) => conversation(i, 'completed', '2026-12-01 07:00:00')), ...many(500, (i) => conversation(i + 200, 'abandoned'))];
    expect(await tool('snow_ml_virtual_agent_nlu_exec')).toMatchObject({ total_conversations: 700, scanned: 500, completed: 0, completion_rate: '0%' });
  });

  it('tasks that this account may not read are not told as "none has ended"', async () => {
    instance.tables.incident = many(3, incident);
    instance.hidden = 3;
    const answer = await tool('snow_ml_process_optimization_read', { table: 'incident' });
    expect(answer).toMatchObject({ resolved_records: 3, scanned: 0, avg_resolution_hours: null, rows_read: { rows_left_out: true } });
    expect(answer).not.toHaveProperty('note');
  });

  it('the similar ones are those among the newest 200, and the description says so', async () => {
    const { collectToolCatalog } = await import('../../src/tools/index.js');
    expect(collectToolCatalog().find((t) => t.name === 'snow_ml_similar_incidents_query')!.description).toMatch(/Of the newest 200 resolved incidents that hold at least one of the words/);
  });
});

describe('ARC-09-C349 — the newest entries first, and as many as the caller asks for', () => {
  const day = (i: number) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 19).replace('T', ' ');

  it('the journal of an HR case', async () => {
    instance.tables.sys_journal_field = many(140, (i) => ({ sys_id: id(`a${i}`), element_id: id('ca'), element: 'comments', value: `note ${i}`, sys_created_on: day(i) }));
    const answer = await tool('snow_hr_hr_case_activity_read', { hr_case_sysid: id('ca') });
    expect(answer).toMatchObject({ count: 100, total: 140, truncated: true });
    expect(answer.records[0].value).toBe('note 139');
    expect(await tool('snow_hr_hr_case_activity_read', { hr_case_sysid: id('ca'), limit: 140 })).toMatchObject({ count: 140, truncated: false });
  });

  it('the SLAs of a case', async () => {
    instance.tables.task_sla = many(14, (i) => ({ sys_id: id(`a${i}`), task: ref('task', id('ca')), stage: 'in_progress', sys_created_on: day(i) }));
    const answer = await tool('snow_csm_csm_case_sla_read', { case_sysid: id('ca') });
    expect(answer).toMatchObject({ count: 10, total: 14 });
    expect(answer.records[0].sys_id).toBe(id('a13'));
    expect(await tool('snow_csm_csm_case_sla_read', { case_sysid: id('ca'), limit: 14 })).toMatchObject({ count: 14, truncated: false });
  });
});
