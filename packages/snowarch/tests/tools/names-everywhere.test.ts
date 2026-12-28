// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C338, held by a walk: a name or a number in the place of a sys_id is looked up or refused, in every tool. By hand the same fault was found in the next tool three times:
 * "0 relationships" for the name of a CI is read before a change.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useLicensedSession } from '../helpers/licensed-session.js';
import { type SmallInstance } from '../helpers/small-instance.js';
import { POINTS_TO } from '../helpers/points-to.js';
import { runWithInstance, type InstanceRuntime } from '../../src/servicenow/context.js';
import { ServiceNowClient } from '../../src/servicenow/client.js';
import { expandPreset } from '../../src/utils/permissions.js';

const instance = vi.hoisted(() => ({ calls: [], tables: {} }) as unknown as SmallInstance);
vi.mock('../../src/servicenow/http.js', async () => (await import('../helpers/small-instance.js')).smallInstance(instance));

useLicensedSession();


interface Schema { type?: string; enum?: unknown[]; items?: Schema; properties?: Record<string, Schema>; required?: string[]; description?: string }
type Args = Record<string, unknown>;
const ID = 'a'.repeat(32);
const WORD = 'Zz Somebody';
/** An argument that stands for one record. */
const POINTS = /(^|_)(sys_?ids?|user|group|caller|assignee|assigned_to|owner|manager|approver|account|contact|asset|case|risk|service|employee|ci|cis|item_id|change_id|article_id)$/;
/** Left out, and why. What stands here is no record, or one whose table no page names. */
const LEFT_OUT: Record<string, string> = {
  'snow_chg_change_request_add risk': 'a value of a choice list, and no record',
  'snow_hr_offboarding_case_add manager': 'words for the work notes of the case',
  'snow_hr_onboarding_case_add manager': 'words for the description of the case',
  'snow_devops_devops_change_add pipeline': 'stands in the description of the change as it was given',
  'snow_ml_similar_incidents_query short_description': 'words to compare; its description only names the other argument',
  'snow_sec_vulnerabilities_scan group': 'no page says which table the group of a scan request points to (C343)',
};
/** An argument stands for a record when its name says so, or its description. */
const isRecord = (name: string, s: Schema): boolean => POINTS.test(name) || /\bsys_id\b|\bSystem ID\b/i.test(s.description ?? '');
/** What a tool looks at before the argument that is tried. */
const BESIDE: Record<string, Args> = {
  snow_hr_onboarding_case_add: { hr_service: ID }, snow_ntf_attachment_upload: { content_base64: 'eA==' }, snow_studio_scoped_app_add: { scope: 'x_a_b' },
  snow_deploy_artifact_query: { type: 'widget' },
};
const valueOf = (name: string, s: Schema): unknown => s.enum?.[0] ?? (s.type === 'array' ? [valueOf(name, s.items ?? {})] : s.type === 'number' ? 1 : s.type === 'boolean' ? true : s.type === 'object' ? { short_description: 'x' }
  : isRecord(name, s) || /_id$/.test(name) ? ID : /table|_class$/.test(name) ? 'incident' : /date|_day$/.test(name) ? '2026-01-01' : 'x');

let client: ServiceNowClient;
async function tool(name: string, args: Args): Promise<unknown> {
  const { routeToolInvocation } = await import('../../src/tools/index.js');
  const flags = expandPreset('full');
  const runtime: InstanceRuntime = { label: 'dummy', url: 'https://dummy.service-now.com', environment: 'pdi', preset: 'full', flags, effectiveFlags: flags, toolPackage: 'full', maxRecords: 100, prodWriteAck: false, client, warnings: [] };
  return runWithInstance(runtime, () => routeToolInvocation(client, name, args));
}

beforeEach(() => {
  process.env.LOG_LEVEL = 'error';
  client = new ServiceNowClient({ instanceUrl: 'https://dummy.service-now.com', authMethod: 'basic', basic: { username: 'the.account', password: 'd' }, maxRetries: 0 });
  // Every table is there and holds one record that is called otherwise.
  // The dictionary says which column of a link table points where.
  const dictionary = Object.entries(POINTS_TO).flatMap(([name, to]) => to.map((reference) => ({ sys_id: ID, name, element: `to_${reference}`, internal_type: 'reference', reference })));
  const row = { sys_id: ID, status: '1', name: 'other', number: 'N0', title: 'other', state: '1', active: 'true', sys_class_name: 'x', user_name: 'other', email: 'other', id: 'other', asset_tag: 'other' };
  Object.assign(instance, { tables: new Proxy({}, { has: () => true, get: (_t, table) => (table === 'sys_dictionary' ? dictionary : [row]) }), strict: false, refuses: {}, answers: {}, hidden: 0, noTotal: false, unreadable: [], written: [] });
  instance.calls.length = 0;
});

describe('ARC-09-C338 — in every tool', () => {
  it('no name goes out in the place of a sys_id: it is looked up, or refused in words', async () => {
    const { collectToolCatalog } = await import('../../src/tools/index.js');
    const wrong = new Set<string>();
    const blind = new Set<string>();
    let seen = 0;
    for (const t of collectToolCatalog().filter((d) => !d.unsupported && !/^snow_fluent_(explain|init|build|validate)$/.test(d.name))) {
      const { properties = {}, required = [] } = t.inputSchema as Schema;
      for (const [name, s] of Object.entries(properties)) {
        const list = s.type === 'array';
        if (!(list || (s.type ?? 'string') === 'string') || s.enum || !isRecord(name, s) || `${t.name} ${name}` in LEFT_OUT) continue;
        const others = Object.fromEntries([...required, ...(t.mutates ? ['dry_run'] : [])].filter((n) => n !== name && properties[n]).map((n) => [n, n === 'dry_run' ? false : valueOf(n, properties[n]!)]));
        for (const given of [WORD, 'ZZ0012345']) {
          instance.calls.length = 0; instance.written!.length = 0;
          const answer = await tool(t.name, { ...others, ...BESIDE[t.name], [name]: list ? [given] : given }).then(() => 'answered', (e: Error) => e.message);
          seen += 1;
          // In a condition the word may stand behind a name or a number, also through a reference; never behind the reference itself.
          for (const query of instance.calls.map((u) => u.searchParams.get('sysparm_query') ?? '')) {
            for (const term of query.split(/\^(?:NQ|OR(?!DERBY))?/).filter((x) => x.includes(given))) {
              const column = /^([\w.]+?)(?:=|IN|LIKE|CONTAINS)/.exec(term)?.[1] ?? '';
              if (!/(^|\.)(name|number|title|user_name|email|id|asset_tag|short_description|scope|api_name|url_suffix|event_name)$/.test(column)) wrong.add(`${t.name} ${name}: ${term}`);
            }
          }
          // Two outcomes are good: a request looks the word up, or the refusal holds it. Any other refusal says nothing about the word: the rule may be lost behind it.
          const lookedUp = instance.calls.some((u) => (u.searchParams.get('sysparm_query') ?? '').includes(given) || u.pathname.includes(encodeURIComponent(given)));
          if (!lookedUp && !answer.includes(given) && !new RegExp(`\\b${name} must be .*sys_id`).test(answer)) blind.add(`${t.name} ${name}: ${answer.slice(0, 110)}`);
          for (const { table, body } of instance.written!) if (JSON.stringify(body).includes(given)) wrong.add(`${t.name} ${name}: written into ${table} as it came`);
        }
      }
    }
    expect([...wrong]).toEqual([]);
    expect([...blind]).toEqual([]);
    expect(seen).toBeGreaterThan(200);
  });
});
