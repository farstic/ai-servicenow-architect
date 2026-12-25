// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C352 — a tool's own condition holds for every part of its caller's query.
 *
 * `^NQ` begins a new query (platform-user-interface/r_OpAvailableFiltersQueries.md), and a tool that lists the active suites put `active=true` in
 * front of the first part only, or behind the last: the records of the other part came whatever their state. `^OR` belongs to the condition
 * before it, so a query that begins with it took the tool's own condition for the first of two alternatives.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useLicensedSession } from '../helpers/licensed-session.js';
import type { SmallInstance } from '../helpers/small-instance.js';
import { runWithInstance, type InstanceRuntime } from '../../src/servicenow/context.js';
import { ServiceNowClient, inEveryPart } from '../../src/servicenow/client.js';
import { expandPreset } from '../../src/utils/permissions.js';

const instance = vi.hoisted(() => ({ calls: [], tables: {} }) as unknown as SmallInstance);
vi.mock('../../src/servicenow/http.js', async () => (await import('../helpers/small-instance.js')).smallInstance(instance));
// The walk below calls every reading tool that takes a query, and one of them could start a program.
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
const ID = 'c'.repeat(32);
/** The queries that were sent, for rows or for a count, without the checks of names (ARC-09-C344). */
const asked = (): string[] => instance.calls.map((u) => u.searchParams.get('sysparm_query') ?? '').filter((q) => !/ISEMPTY\^[\w.]+ISNOTEMPTY$/.test(q));

beforeEach(() => {
  process.env.LOG_LEVEL = 'error';
  client = new ServiceNowClient({ instanceUrl: 'https://dummy.service-now.com', authMethod: 'basic',
    basic: { username: 'the.account', password: 'd' }, maxRetries: 0 });
  Object.assign(instance, { tables: {}, strict: false, refuses: {}, hidden: 0, noTotal: false, unreadable: [] });
  instance.calls.length = 0;
});

describe('ARC-09-C352 — both parts of a query', () => {
  it('only active suites come, from the first part and from the second', async () => {
    instance.tables.sys_atf_test_suite = [['smoke', 'true'], ['smoke old', 'false'], ['nightly', 'true'], ['nightly old', 'false']]
      .map(([name, active], i) => ({ sys_id: `${i}`.padStart(32, '0'), name: name!, active: active!, description: '' }));
    const { suites, total } = await tool('snow_atf_atf_suites_index', { query: 'nameLIKEsmoke^NQnameLIKEnightly' });
    expect([suites.map((s: { name: string }) => s.name), total]).toEqual([['smoke', 'nightly'], 2]);
  });

  interface Schema { type?: string; enum?: unknown[]; items?: Schema; properties?: Record<string, Schema> }
  const valueOf = (name: string, s: Schema): unknown => s.enum?.[0]
    ?? (name === 'aggregate' ? 'COUNT' : s.type === 'array' ? [valueOf(name, s.items ?? {})] : s.type === 'number' ? 1 : s.type === 'boolean' ? true
      : /sys_?ids?$|_id$/.test(name) ? ID : /table|_class$/.test(name) ? 'incident' : '1');
  /** An argument that is looked up first: in an instance without records there is nothing that is called so. Cases of their own have it. */
  const LOOKED_UP: Record<string, string> = { snow_sec_threat_intelligence_read: 'type', snow_cfg_system_properties_index: 'category', snow_cfg_properties_export: 'category', snow_va_va_topics_full_index: 'category',
    snow_sec_vulnerabilities_index: 'ci_sysid' };
  /** Without a query of their caller these two list what is active. With one they have no condition of their own. */
  const DEFAULTS = ['snow_usr_users_index', 'snow_usr_groups_index'];

  it('every tool that takes a query keeps its own conditions in both parts, all of them, and the sort stands once at the end', async () => {
    // Any table is there, and empty: the walk is about what is asked.
    instance.tables = new Proxy({}, { has: () => true, get: () => [] });
    const { collectToolCatalog } = await import('../../src/tools/index.js');
    const passing: string[] = [];
    const wrong: string[] = [];
    const notSeen: string[] = [];
    const odd = new Set<string>();
    for (const t of collectToolCatalog().filter((d) => !d.mutates && !d.unsupported)) {
      const { properties = {} } = t.inputSchema as Schema;
      if (!properties.query || t.name === 'snow_rpt_query_trend') continue;
      const args = Object.fromEntries(Object.entries(properties).filter(([name]) => name !== 'query' && name !== LOOKED_UP[t.name]).map(([name, s]) => [name, valueOf(name, s)]));
      const sentWith = async (more: Record<string, unknown>): Promise<string[]> => {
        instance.calls.length = 0;
        await tool(t.name, { ...args, ...more }).catch(() => undefined);
        return asked();
      };
      // With its query alone as well: an own condition that was not asked for must not leave a caret behind. No argument here has one, so none is doubled.
      for (const query of [...await sentWith({ query: 'a=1^NQb=2' }), ...await (async () => { instance.calls.length = 0; await tool(t.name, { query: 'a=1' }).catch(() => undefined); return asked(); })()]) {
        if (/^\^|\^$/.test(query) || (query.includes('^^') && !/a=1\^\^NQb=2/.test(query))) odd.add(`${t.name}: ${query}`);
      }
      const sent = (await sentWith({ query: 'a=1^NQb=2' })).filter((q) => /(^|\^)a=1(\^|$)/.test(q));
      if (sent.length === 0) {
        // Words to look for in a name are no query of the caller's.
        if (!asked().some((q) => /(LIKE|CONTAINS)a=1\^\^NQb=2/.test(q))) notSeen.push(t.name);
        continue;
      }
      passing.push(t.name);
      const conditions = (query: string): string[] => query.split('^').filter((c) => c !== '' && !c.startsWith('ORDERBY'));
      const sorts = (query: string): number => (query.match(/\^ORDERBY/g) ?? []).length;
      // What the tool asks for by itself, from the same call without a query.
      const alone = DEFAULTS.includes(t.name) ? [''] : await sentWith({});
      for (const query of sent) {
        const [first = '', second = '', ...more] = query.split('^NQ');
        const own = conditions(first).filter((c) => c !== 'a=1');
        const right = more.length === 0 && conditions(second).filter((c) => c !== 'b=2').join('^') === own.join('^') && conditions(second).includes('b=2')
          && sorts(first) === 0 && alone.some((q) => conditions(q).join('^') === own.join('^'));
        if (!right) wrong.push(`${t.name}: ${query}`);
      }
    }
    expect(wrong).toEqual([]);
    expect([...odd]).toEqual([]);
    // This one hands its text to the search with AI.
    // The pages are asked for only when the portal names some, and there is none here (right-table.test.ts has it).
    expect(notSeen.sort()).toEqual(['snow_na_ai_query', 'snow_portal_portal_pages_index']);
    expect(passing.length, passing.join(' ')).toBeGreaterThanOrEqual(29);
  });

  // The walk holds a tool against its own call without a query, so it does not see an argument that is lost in both.
  it.each<[string, Record<string, unknown>, string]>([
    ['snow_cat_approvals_index', { state: 'requested' }, 'state=requested'],
    ['snow_itam_assets_index', { state: '1', assigned_to: ID, location: ID }, `install_status=1^assigned_to=${ID}^location=${ID}`],
  ])('%s: every argument stands in both parts', async (name, args, own) => {
    instance.tables = new Proxy({}, { has: () => true, get: () => [] });
    await tool(name, { ...args, query: 'a=1^NQb=2' });
    expect(asked()[0]).toBe(`${own}^a=1^NQ${own}^b=2`);
  });

  it('a trend is still refused for a query of several parts, before anything is sent', async () => {
    await expect(tool('snow_rpt_query_trend', { table: 'incident', date_field: 'opened_at', group_by: 'state', query: 'a=1^NQb=2' })).rejects.toThrow(/\^NQ/);
    expect(instance.calls).toEqual([]);
  });
});

describe('ARC-09-C352 — an own condition that was not asked for', () => {
  it.each<[string | undefined, string[], string | undefined]>([
    ['x=1', ['', ''], 'x=1'], [undefined, ['', ''], undefined], ['x=1', ['', 'b=1'], 'b=1^x=1'], ['x=1^NQy=2', ['a=1', ''], 'a=1^x=1^NQa=1^y=2'], [undefined, ['a=1', ''], 'a=1'],
  ])('%s with %j is %s', (query, own, sent) => { expect(inEveryPart(query, own)).toBe(sent); });
});

describe('ARC-09-C352 — a query that begins with OR', () => {
  /** With a record that matches, the client does not look a second time whether the names in the query exist. */
  const ONE = [{ sys_id: ID, priority: '1', state: '-5', sys_created_on: '2026-01-01 00:00:00' }];

  it.each(['ORpriority=1', '^ORpriority=1', 'active=true^NQORpriority=1'])('%s is refused where the tool has a condition of its own, before anything is sent', async (query) => {
    await expect(tool('snow_chg_change_requests_index', { state: '-5', query })).rejects.toMatchObject({ code: 'INVALID_REQUEST',
      message: expect.stringMatching(/"ORpriority=1" begins with OR.*condition before it/) });
    expect(instance.calls).toEqual([]);
  });

  it('goes out as it is where the tool has none', async () => {
    instance.tables.change_request = ONE;
    await tool('snow_chg_change_requests_index', { query: 'ORpriority=1' });
    expect(asked()).toEqual(['ORpriority=1']);
  });

  it('a query that only sorts is none of these, alone and behind ^NQ', async () => {
    instance.tables.change_request = ONE;
    for (const query of ['ORDERBYDESCsys_created_on', 'priority=1^NQORDERBYDESCsys_created_on']) {
      instance.calls.length = 0;
      await tool('snow_chg_change_requests_index', { state: '-5', query });
      expect(asked()).toEqual([query.split('^NQ').map((part) => `state=-5^${part}`).join('^NQ')]);
    }
  });
});

describe('ARC-09-C352 — the condition in front of each part', () => {
  it.each<[string | undefined, string | string[], string | undefined]>([
    ['a=1', 'c=3', 'c=3^a=1'], ['a=1', ['c=3', 'd=4'], 'c=3^d=4^a=1'], ['a=1^NQb=2^EQ', ['c=3'], 'c=3^a=1^NQc=3^b=2^EQ'],
    ['^a=1', 'c=3', 'c=3^a=1'], ['a=1^^NQb', 'c=3', 'c=3^a=1^^NQb'], ['order=100', 'c=3', 'c=3^order=100'],
    [undefined, 'c=3', 'c=3'], ['', ['c=3', 'd=4'], 'c=3^d=4'], ['ORa=1^NQb=2', [], 'ORa=1^NQb=2'], ['a=1', '', 'a=1'], [undefined, [], undefined], ['', '', undefined],
  ])('%s with %j is %s', async (query, own, whole) => {
    const { inEveryPart } = await import('../../src/servicenow/client.js');
    expect(inEveryPart(query, own as string)).toBe(whole);
  });
});
