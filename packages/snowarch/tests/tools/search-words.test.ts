// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C354 — a word to look for is a value, whatever signs it has.
 *
 * About forty tools put the caller's words into a condition as they were. A caret separates the conditions, so `R^D` looked for `R` and for a column called D, and
 * `x^NQactive=false` began a second query for which the tool's own `active=true` did not hold. `^^` is a caret in a value
 * (`markdown/api-reference/server-api-reference/GlideStringUtilScopedAPI.md:145-166`).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useLicensedSession } from '../helpers/licensed-session.js';
import type { SmallInstance } from '../helpers/small-instance.js';
import { runWithInstance, type InstanceRuntime } from '../../src/servicenow/context.js';
import { ServiceNowClient, inEveryPart } from '../../src/servicenow/client.js';
import { resetColumnLimits } from '../../src/servicenow/stored-values.js';
import { expandPreset } from '../../src/utils/permissions.js';

const instance = vi.hoisted(() => ({ calls: [], tables: {} }) as unknown as SmallInstance);
vi.mock('../../src/servicenow/http.js', async () => (await import('../helpers/small-instance.js')).smallInstance(instance));
vi.mock('node:child_process', async () => (await import('../helpers/no-programs.js')).noPrograms());

useLicensedSession();

type Args = Record<string, unknown>;
let client: ServiceNowClient;
async function tool(name: string, args: Args): Promise<unknown> {
  const { routeToolInvocation } = await import('../../src/tools/index.js');
  const flags = expandPreset('full');
  const runtime: InstanceRuntime = { label: 'dummy', url: 'https://dummy.service-now.com', environment: 'pdi', preset: 'full', flags,
    effectiveFlags: flags, toolPackage: 'full', maxRecords: 100, prodWriteAck: false, client, warnings: [] };
  return runWithInstance(runtime, () => routeToolInvocation(client, name, args));
}

beforeEach(() => {
  process.env.LOG_LEVEL = 'error';
  client = new ServiceNowClient({ instanceUrl: 'https://dummy.service-now.com', authMethod: 'basic', basic: { username: 'the.account', password: 'd' }, maxRetries: 0 });
  // Any table is there, and empty: this is about what is asked.
  Object.assign(instance, { tables: new Proxy({}, { has: () => true, get: () => [] }), strict: false, refuses: {}, answers: {}, hidden: 0, noTotal: false, unreadable: [], written: [] });
  instance.calls.length = 0;
  resetColumnLimits();
});

interface Schema { type?: string; enum?: unknown[]; items?: Schema; properties?: Record<string, Schema>; required?: string[]; description?: string }
const ID = 'a'.repeat(32);
const valueOf = (name: string, s: Schema): unknown => s.enum?.[0]
  ?? (name === 'aggregate' ? 'COUNT' : s.type === 'array' ? [valueOf(name, s.items ?? {})] : s.type === 'number' ? 1 : s.type === 'boolean' ? true : s.type === 'object' ? { a: 'b' }
    : /sys_?ids?$|_id$/.test(name) ? ID : /table|_class$/.test(name) ? 'incident' : '1');
const WORDS = 'zz^active=false^NQactive=true';
const ESCAPED = 'zz^^active=false^^NQactive=true';
/** An argument that is a query itself goes out as it was given; C352 puts the tool's conditions into its parts. */
const isQuery = (name: string, s: Schema): boolean => /encoded query/i.test(s.description ?? '') || (name === 'query' && /encoded|^additional|\(e\.g\.|to all tables/i.test(s.description ?? ''));

describe('ARC-09-C354 — the words of a caller in a condition', () => {
  it('every tool that reads: a caret in an argument separates nothing', async () => {
    const { collectToolCatalog } = await import('../../src/tools/index.js');
    const wrong = new Set<string>();
    const held = new Set<string>();
    // These start a program of this machine. snow_fluent_query takes its values in lists: it has cases of its own (as-described.test.ts).
    const STARTS = ['snow_fluent_explain', 'snow_fluent_init', 'snow_fluent_build', 'snow_fluent_validate'];
    // Empty tables, and tables with one record: some tools ask for more only when they have found something.
    for (const rows of [[], [{ sys_id: ID, name: 'x', number: 'x', active: 'true', date: '2026-01-01', state: '1' }]]) for (const t of collectToolCatalog().filter((d) => !d.mutates && !d.unsupported && !STARTS.includes(d.name))) {
      instance.tables = new Proxy({}, { has: () => true, get: () => rows });
      const { properties = {}, required = [] } = t.inputSchema as Schema;
      for (const [name, s] of Object.entries(properties)) {
        if ((s.type ?? 'string') !== 'string' || s.enum || isQuery(name, s)) continue;
        const others = Object.fromEntries(required.filter((n) => n !== name).map((n) => [n, valueOf(n, properties[n]!)]));
        instance.calls.length = 0;
        await tool(t.name, { ...others, [name]: WORDS }).catch(() => undefined);
        for (const query of instance.calls.map((u) => u.searchParams.get('sysparm_query') ?? '').filter((q) => q.includes('zz'))) {
          held.add(t.name);
          if (query.replaceAll(ESCAPED, '').includes('zz')) wrong.add(`${t.name} ${name}: ${query}`);
        }
      }
    }
    expect([...wrong]).toEqual([]);
    expect(held.size).toBeGreaterThanOrEqual(35);
  });

  it.each([['nameLIKEa^^NQb', 'active=true^nameLIKEa^^NQb'], ['nameLIKEa^^^NQactive=false', 'active=true^nameLIKEa^^^NQactive=true^active=false']])('%s: an escaped caret begins no part', (query, sent) => {
    expect(inEveryPart(query, 'active=true')).toBe(sent);
  });

  it('(control) a word without a caret is sent as it was, and a query of the caller\'s stays one', async () => {
    await tool('snow_usr_users_index', { query: 'active=true^NQactive=false' }).catch(() => undefined);
    expect(instance.calls.some((u) => (u.searchParams.get('sysparm_query') ?? '').includes('^NQ'))).toBe(true);
  });
});
