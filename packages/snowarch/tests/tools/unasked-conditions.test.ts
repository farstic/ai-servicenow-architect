// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C349 — a condition that a tool adds by itself, on a table that does not have the column.
 *
 * Several lists show what is active unless they are told otherwise, and no page prints a column `active` for their tables. Refused by a filter that
 * nobody asked for, the user has no word to correct. So the condition is left out and the answer says so; only what the caller asked for is refused.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useLicensedSession } from '../helpers/licensed-session.js';
import { ref, type SmallInstance } from '../helpers/small-instance.js';
import { ServiceNowClient, withoutConditions } from '../../src/servicenow/client.js';
import { runWithInstance, type InstanceRuntime } from '../../src/servicenow/context.js';
import { notPrinted } from '../../src/servicenow/own-columns.js';
import { expandPreset } from '../../src/utils/permissions.js';

const instance = vi.hoisted(() => ({ calls: [], tables: {} }) as unknown as SmallInstance);
vi.mock('../../src/servicenow/http.js', async () => (await import('../helpers/small-instance.js')).smallInstance(instance));
vi.mock('node:child_process', async () => (await import('../helpers/no-programs.js')).noPrograms());

useLicensedSession();

const ID = 'c'.repeat(32);
type Answer = Record<string, any>;
let client: ServiceNowClient;
async function tool(name: string, args: Record<string, unknown> = {}): Promise<Answer> {
  const { routeToolInvocation } = await import('../../src/tools/index.js');
  const flags = expandPreset('full');
  const runtime: InstanceRuntime = { label: 'dummy', url: 'https://dummy.service-now.com', environment: 'pdi', preset: 'full', flags,
    effectiveFlags: flags, toolPackage: 'full', maxRecords: 100, prodWriteAck: false, client, warnings: [] };
  return runWithInstance(runtime, () => routeToolInvocation(client, name, args)) as Promise<Answer>;
}

/** Any table is there, with two records, and none has a column `active`. */
const row = (n: number): Record<string, string> => ({ sys_id: `${n}`.padStart(32, '0'), name: `n${n}`, description: '', category: 'x' });
beforeEach(() => {
  process.env.LOG_LEVEL = 'error';
  client = new ServiceNowClient({ instanceUrl: 'https://dummy.service-now.com', authMethod: 'basic',
    basic: { username: 'the.account', password: 'd' }, maxRetries: 0 });
  const kept: SmallInstance['tables'] = {
    sn_vul_vulnerable_item: [{ sys_id: ID, cmdb_ci: ref('cmdb_ci', ID) }], cmdb_ci: [{ sys_id: ID, name: 'web01' }],
    sys_atf_test_suite_test: [{ sys_id: ID, test_suite: ref('sys_atf_test_suite', ID), test: ref('sys_atf_test', row(1).sys_id!) }],
  };
  // A page prints `active` for this one, so the tool goes by it.
  kept.sys_cs_topic = [1, 2].map((n) => ({ ...row(n), active: 'true' }));
  Object.assign(instance, { strict: false, refuses: {}, hidden: 0, noTotal: false, unreadable: [],
    tables: new Proxy(kept, { has: () => true, get: (all, name: string) => (all[name] ??= [row(1), row(2)]) }) });
  instance.calls.length = 0;
});

/** The tool, how many records it shows then, and the rest of its arguments. */
const DEFAULTS: Array<[string, number, Record<string, unknown>?]> = [
  ['snow_rpt_scheduled_jobs_index', 2], ['snow_atf_atf_suites_index', 2], ['snow_atf_atf_tests_index', 2], ['snow_hr_hr_services_index', 2],
  ['snow_sec_security_playbooks_index', 2], ['snow_flow_flows_index', 2], ['snow_flow_subflows_index', 2], ['snow_flow_process_automations_index', 2],
  ['snow_perf_pa_indicators_index', 2], ['snow_perf_pa_jobs_index', 2], ['snow_devops_devops_pipelines_index', 2], ['snow_ws_workspaces_index', 2],
  ['snow_mob_mobile_app_configs_index', 2], ['snow_mob_mobile_analytics_read', 2], ['snow_orch_playbooks_index', 2],
  // Of each of the two tables that they read.
  ['snow_na_virtual_agent_topics_read', 4], ['snow_va_va_topics_full_index', 4], ['snow_hr_hr_document_templates_index', 4],
  ['snow_sec_vulnerabilities_index', 1, { ci_sysid: ID }], ['snow_atf_atf_tests_index', 1, { suite_sys_id: ID }],
];
/** No argument of theirs takes the condition back. */
const FIXED = ['snow_mob_mobile_analytics_read', 'snow_orch_playbooks_index', 'snow_sec_vulnerabilities_index'];

const rowsOf = (answer: Answer): unknown[] => Object.entries(answer).filter(([name, v]) => Array.isArray(v) && name !== 'condition_left_out').map(([, v]) => v as unknown[])[0]!;

describe('ARC-09-C349 — active=true that nobody asked for', () => {
  for (const strict of [false, true]) {
    it.each(DEFAULTS)(`%s shows all %i records and says so${strict ? ', where an unknown column empties the answer' : ''}`, async (name, records, args = {}) => {
      instance.strict = strict;
      const answer = await tool(name, args);
      expect(rowsOf(answer)).toHaveLength(records);
      expect(answer.summary).toMatch(/active=true.*left out|left out.*active=true/i);
      expect(JSON.stringify(answer)).toContain('"condition_left_out":["active=true"]');
      expect(answer.what ?? '').not.toMatch(/\bactive\b/);
      if (name === 'snow_mob_mobile_analytics_read') expect(answer.active_apps).toBeNull();
    });
  }

  it.each(DEFAULTS.filter(([name]) => !FIXED.includes(name)))('%s refuses it when the caller asked for it', async (name, _records, args = {}) => {
    // Of two tables the one that has the column is read, and the refusal stands beside it.
    if (/topics/.test(name)) return expect((await tool(name, { active: true })).not_read.sys_cb_topic).toContain('by "active"');
    await expect(tool(name, { ...args, active: true })).rejects.toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringContaining('by "active"') });
  });

  it('what the caller asked for beside it is refused, and the refusal names that alone', async () => {
    instance.tables.pa_indicators = [{ sys_id: ID, name: 'a', description: '' }];
    await expect(tool('snow_perf_pa_indicators_index', { category: 'x' })).rejects.toThrow(/does not filter "pa_indicators" by "category":/);
    await expect(tool('snow_atf_atf_suites_index', { query: 'active=true' })).rejects.toThrow(/by "active"/);
  });

  it('a table that has the column is filtered as before, and nothing is said', async () => {
    instance.tables.pa_indicators = ['true', 'false'].map((active, n) => ({ ...row(n), active }));
    const answer = await tool('snow_perf_pa_indicators_index');
    expect([answer.count, answer.condition_left_out, answer.read_from.query]).toEqual([1, undefined, 'active=true']);
  });

  it('no list that is active by itself is missing here', async () => {
    const { collectToolCatalog } = await import('../../src/tools/index.js');
    const missing: string[] = [];
    interface Schema { type?: string; enum?: unknown[]; items?: Schema; properties?: Record<string, Schema>; required?: string[] }
    const valueOf = (name: string, s: Schema): unknown => s.enum?.[0] ?? (s.type === 'array' ? [valueOf(name, s.items ?? {})] : s.type === 'number' ? 1
      : /sys_?ids?$|_id$/.test(name) ? ID : /table|_class$/.test(name) ? 'incident' : 'x');
    for (const t of collectToolCatalog().filter((d) => !d.mutates && !d.unsupported && !d.name.startsWith('snow_fluent_'))) {
      const { properties = {}, required = [] } = t.inputSchema as Schema;
      instance.calls.length = 0;
      await tool(t.name, Object.fromEntries(required.map((name) => [name, valueOf(name, properties[name]!)]))).catch(() => undefined);
      // A figure is no list: what is "open" cannot be told without the condition.
      const adds = instance.calls.some((u) => u.pathname.includes('/table/') && notPrinted[u.pathname.split('/').at(-1)!]?.includes('active')
        && /(^|\^)active=true(\^|$)/.test(u.searchParams.get('sysparm_query') ?? ''));
      if (adds && !DEFAULTS.some(([name]) => name === t.name)) missing.push(t.name);
    }
    expect(missing).toEqual([]);
  });
});

describe('ARC-09-C349 — a query without a condition of the tool', () => {
  it.each<[string | undefined, string | undefined]>([
    ['active=true', undefined], ['active=true^a=1', 'a=1'], ['a=1^active=true', 'a=1'], ['active=true^a=1^NQactive=true^b=2^ORc=3', 'a=1^NQb=2^ORc=3'],
    ['nameLIKEx^^active=true', 'nameLIKEx^^active=true'], ['u_active=true^active=truex', 'u_active=true^active=truex'], [undefined, undefined],
  ])('%s is %s', (query, left) => { expect(withoutConditions(query, ['active=true'])).toBe(left); });
});
