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
    ['snow_cmdb_duplicates_query', { match_fields: ['name'] }, 'duplicate_groups', 1],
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
    instance.tables.cmdb_ci_vm = [ci('a', { name: 'x', active: 'true' }), ci('b', { name: 'x', active: 'false' })];
    expect(await tool('snow_cmdb_duplicates_query', { ci_class: 'cmdb_ci_vm', match_fields: ['name'] })).toMatchObject({ scanned: 1, duplicate_groups: 0 });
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
  const result = (name: string, owned: string, used: string, available: string) => ({ sys_id: id(name), software_model_result: ref('samp_sw_model_result', id(name), name),
    license_metric: ref('samp_license_metric', id('ab'), 'Per device'), rights_owned: owned, rights_used: used, rights_available: available });

  // The table that the two tools read until now is on every instance.
  beforeEach(() => { instance.tables.alm_license = [{ sys_id: id('a'), display_name: 'Visio' }]; });

  it('more used than owned is under-licensed, and fewer is not called a fault', async () => {
    instance.tables.samp_license_metric_result = [result('Visio', '10', '14', '-4'), result('Project', '10', '4', '6'), result('Word', '5', '5', '0')];
    const { compliance_report: rows } = await tool('snow_itam_license_compliance_read');
    expect(rows).toEqual([
      { license: 'Visio', metric: 'Per device', owned: 10, in_use: 14, available: -4, compliance: 'under-licensed' },
      { license: 'Project', metric: 'Per device', owned: 10, in_use: 4, available: 6, compliance: 'compliant' },
      { license: 'Word', metric: 'Per device', owned: 5, in_use: 5, available: 0, compliance: 'compliant' },
    ]);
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
  const card = async (scores: Array<ReturnType<typeof score>>, args: Record<string, unknown> = {}) => {
    instance.tables.pa_indicators = [{ sys_id: id('f'), name: 'Open incidents', unit: '', direction: '1' }];
    instance.tables.pa_scores = [{ ...score('2020-01-01', '1'), indicator: ref('pa_indicators', id('a')) }, ...scores];
    return tool('snow_perf_pa_scorecard_read', { indicator_sys_id: id('f'), ...args });
  };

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
