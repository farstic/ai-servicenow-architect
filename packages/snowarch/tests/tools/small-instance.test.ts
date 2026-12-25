// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * The made-up instance against the printed rules. It took `^^` for a separator and dropped empty conditions, so a query that an instance would have read otherwise passed in
 * eleven test files (review of 25.12.2026, P10 and M7).
 */
import { describe, it, expect } from 'vitest';
import { smallInstance, type SmallInstance } from '../helpers/small-instance.js';

const rows = [['a', '1'], ['a^b', '2'], ['b', '3'], ['c', '4']].map(([name, n]) => ({ sys_id: n!, name: name!, n: n! }));
async function ask(query: string, more: Partial<SmallInstance> = {}, page = ''): Promise<{ ids: string[]; total: string | null }> {
  const instance: SmallInstance = { calls: [], tables: { t: rows }, ...more };
  const { snFetch } = smallInstance(instance) as { snFetch: (url: string) => Promise<{ json: () => Promise<{ result: Array<{ sys_id: string }> }>; headers: { get: (n: string) => string | null } }> };
  const answer = await snFetch(`https://dummy.service-now.com/api/now/table/t?sysparm_query=${encodeURIComponent(query)}${page}`);
  return { ids: (await answer.json()).result.map((r) => r.sys_id), total: answer.headers.get('x-total-count') };
}

describe('the made-up instance reads a query as the pages say', () => {
  it.each<[string, string, string[]]>([
    ['a caret in a value, doubled', 'name=a^^b', ['2']],
    ['a caret and then a new query', 'name=a^^b^NQname=b', ['2', '3']],
    ['a new query whose letters stand in a value', 'name=a^^NQname=b', []],
    ['one of two', 'name=a^ORname=b', ['1', '3']],
    ['all of them, for no query', '', ['1', '2', '3', '4']],
    ['a doubled caret in front: the name of the column is not one, so the condition is left out', '^^name=a', ['1', '2', '3', '4']],
    ['an empty condition is left out', '^name=a', ['1']],
    ['the end mark of a stored filter', 'name=a^EQ', ['1']],
  ])('%s: %s', async (_what, query, ids) => { expect((await ask(query)).ids).toEqual(ids); });

  it('one rule for capitals in every operator, and the other one by a switch', async () => {
    for (const query of ['name=A', 'nameINA,X', 'nameLIKEA^nameNOT INa^^b']) expect((await ask(query)).ids).toContain('1');
    for (const query of ['name=A', 'nameINA,X', 'nameLIKEA']) expect((await ask(query, { capitals: true })).ids).toEqual([]);
  });

  it.each(['^^name=a', '^name=a', 'gone=1'])('with glide.invalid_query.returns_no_rows %s finds nothing', async (query) => { expect((await ask(query, { strict: true })).ids).toEqual([]); });

  it('the limit comes before the access rules, and the total counts the hidden rows', async () => {
    expect(await ask('', { hidden: 1 }, '&sysparm_limit=2')).toEqual({ ids: ['2'], total: '4' });
    expect(await ask('', { hidden: 1 }, '&sysparm_limit=1')).toEqual({ ids: [], total: '4' });
  });
});
