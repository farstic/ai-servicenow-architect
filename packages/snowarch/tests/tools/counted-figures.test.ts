// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C186 — a figure is the count of the records, not the length of a one-row page.
 *
 * Four tools asked the Table API for one row and reported the length of that answer, so each of their figures was 0 or 1
 * and the quality score was 0% or 100%. A search over the syntax tree of the whole server found these four and no other
 * among its 70 one-row queries. They now ask the Aggregate API (`countRecords`).
 *
 * The instance of this file answers by address, as a real one does: a one-row query with one row (with none where a case says
 * 0 for it), a count with the count of that table and that query. Only a tool that asks for the count can be right.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useLicensedSession } from '../helpers/licensed-session.js';

const http = vi.hoisted(() => ({
  calls: [] as string[], counts: {} as Record<string, number>, refused: {} as Record<string, [number, string] | Error>,
}));
vi.mock('../../src/servicenow/http.js', () => ({
  snFetch: async (address: string | URL) => {
    const url = new URL(String(address));
    const asked = `${url.pathname.split('/').at(-1)}?${url.searchParams.get('sysparm_query') ?? ''}`;
    // The client's own question, once for a session: this instance leaves out a name that no table has.
    const learns = asked.includes('snowarch_no_such_column');
    if (!learns) http.calls.push(asked);
    const no = http.refused[asked];
    if (no instanceof Error) throw no;
    const body = no ? { error: { message: no[1] } }
      : { result: !url.pathname.startsWith('/api/now/table/') ? { stats: { count: String(http.counts[asked] ?? (learns ? 1 : 0)) } }
        : http.counts[asked] === 0 ? [] : [{ sys_id: 'a'.repeat(32) }] };
    return {
      ok: !no, status: no?.[0] ?? 200, statusText: '', json: async () => body, text: async () => JSON.stringify(body),
      headers: { get: () => null },
    };
  },
  resetHttpDispatcher: () => {},
  proxyConfigured: () => false,
}));

useLicensedSession();

const DENIED: [number, string] = [403, 'Insufficient rights to query records'];
const UNKNOWN: [number, string] = [400, 'Invalid table u_nosuch'];
const SIGN_IN: [number, string] = [401, 'User Not Authenticated'];

/** A tool through the router, as a caller meets it. */
async function tool(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { instanceManager } = await import('../../src/servicenow/instances.js');
  const { routeToolInvocation } = await import('../../src/tools/index.js');
  return routeToolInvocation(instanceManager.getClient(), name, args) as Promise<Record<string, unknown>>;
}

beforeEach(() => {
  process.env.SERVICENOW_INSTANCE_URL = 'https://dummy.service-now.com';
  process.env.SERVICENOW_AUTH_METHOD = 'basic';
  process.env.SERVICENOW_BASIC_USERNAME = 'd';
  process.env.SERVICENOW_BASIC_PASSWORD = 'd';
  process.env.LOG_LEVEL = 'error';
  process.env.MAX_RETRIES = '0';
  http.calls.length = 0; http.counts = {}; http.refused = {};
  // The three tools with a period reckon it from now: 180 days back is 27 June, 30 days back is 24 November.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T12:00:00Z') });
});
afterEach(() => { vi.useRealTimers(); });

describe('ARC-09-C186 — snow_perf_record_counts_compare', () => {
  it('counts each table, and says what the instance said about one it may not read and one it does not have', async () => {
    http.counts = { 'incident?active=true': 412, 'problem?active=true': 37 };
    http.refused = { 'sn_hr_core_case?active=true': DENIED, 'u_nosuch?active=true': UNKNOWN };
    expect(await tool('snow_perf_record_counts_compare', {
      tables: ['incident', 'sn_hr_core_case', 'u_nosuch', 'problem'], query: 'active=true',
    })).toEqual({
      query: 'active=true',
      table_counts: {
        incident: { accessible: true, record_count: 412 },
        sn_hr_core_case: { accessible: false, error: `Could not count "sn_hr_core_case": ${DENIED[1]}` },
        u_nosuch: { accessible: false, error: `Could not count "u_nosuch": ${UNKNOWN[1]}: the instance does not have this table, or this account may not read it` },
        problem: { accessible: true, record_count: 37 },
      },
    });
  });

  it('counts the others beside a name that no table can have, and says so of that one', async () => {
    http.counts = { 'incident?': 412, 'problem?': 37 };
    expect(await tool('snow_perf_record_counts_compare', { tables: ['incident', 'HR Case', 'problem'] })).toMatchObject({
      table_counts: {
        incident: { accessible: true, record_count: 412 },
        'HR Case': { accessible: false, error: expect.stringContaining('Invalid table name: "HR Case"') },
        problem: { accessible: true, record_count: 37 },
      },
    });
    expect(http.calls, 'nothing is sent for that name').toEqual(['incident?', 'problem?']);
  });

  it('refuses a query that may not be sent, and calls no table inaccessible for it: both refusals have the same code', async () => {
    await expect(tool('snow_perf_record_counts_compare', { tables: ['incident', 'problem'], query: 'active=javascript:gs.log(1)' }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: expect.stringContaining('unsafe JavaScript expression') });
    expect(http.calls).toEqual([]);
  });

  it.each([
    ['an instance that is silent', Object.assign(new Error('This operation was aborted'), { name: 'AbortError' })],
    ['a rate limit', [429, 'Too many requests'] as [number, string]],
  ])('ends at %s: that says nothing about the table, and would be waited for again at each of the others', async (_what, failure) => {
    http.refused = { 'incident?': failure, 'problem?': failure };
    await expect(tool('snow_perf_record_counts_compare', { tables: ['incident', 'problem'] })).rejects.toThrow('Could not count "incident"');
    expect(http.calls).toEqual(['incident?']);
  });

  it('ends at a refused sign-in: one more for each table can lock the account', async () => {
    http.refused = { 'incident?': SIGN_IN, 'problem?': SIGN_IN };
    await expect(tool('snow_perf_record_counts_compare', { tables: ['incident', 'problem'] }))
      .rejects.toMatchObject({ code: 'AUTHENTICATION_FAILED' });
    expect(http.calls).toEqual(['incident?']);
  });
});

describe('ARC-09-C186 — snow_deploy_data_quality_analyze', () => {
  it('counts the records, the stale ones and the empty fields, and reckons the score from them', async () => {
    http.counts = {
      'incident?': 200, 'incident?sys_updated_on<2026-06-27 12:00:00': 50, 'incident?categoryISEMPTY': 12, 'incident?priorityISEMPTY^ORpriorityISNOTEMPTY': 200,
    };
    expect(await tool('snow_deploy_data_quality_analyze', { table: 'incident', required_fields: 'category, priority' })).toEqual({
      table: 'incident', total_records: 200, stale_records: 50, stale_threshold_days: 180,
      completeness_issues: ['category: 12 empty records'], quality_score: '75%', note: expect.stringContaining('Duplicates were not looked for'),
    });
  });

  it('refuses a field that the table does not have: the instance ignores the name and counts every record', async () => {
    http.counts = {
      'incident?': 200, 'incident?priorityISEMPTY^ORpriorityISNOTEMPTY': 200,
      'incident?categroyISEMPTY': 200, 'incident?categroyISEMPTY^categroyISNOTEMPTY': 200,
    };
    await expect(tool('snow_deploy_data_quality_analyze', { table: 'incident', required_fields: 'priority,categroy' }))
      .rejects.toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringContaining('"categroy"') });
  });

  it('refuses it as well on an instance that answers a wrong name with no rows: a field without an empty record is asked for once more', async () => {
    // `glide.invalid_query.returns_no_rows` = true (rest-api-explorer/c_RESTAPI.md): each question with the name gives 0, and the field read as filled in every record.
    http.counts = { 'incident?': 200, 'incident?priorityISEMPTY^ORpriorityISNOTEMPTY': 200 };
    await expect(tool('snow_deploy_data_quality_analyze', { table: 'incident', required_fields: 'priority,assignment_grp' }))
      .rejects.toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringContaining('"assignment_grp"') });
    // A table without a record has none to ask about.
    http.counts = {};
    expect(await tool('snow_deploy_data_quality_analyze', { table: 'incident', required_fields: 'priority' })).toMatchObject({ total_records: 0, completeness_issues: [] });
  });

  it('takes a comma too many for no field', async () => {
    http.counts = { 'incident?': 200, 'incident?categoryISEMPTY': 12, 'incident?ISEMPTY': 200 };
    expect(await tool('snow_deploy_data_quality_analyze', { table: 'incident', required_fields: 'category, ' }))
      .toMatchObject({ completeness_issues: ['category: 12 empty records'] });
  });

  it('gives no half score when one of its counts fails', async () => {
    http.counts = { 'incident?': 200 };
    http.refused = { 'incident?sys_updated_on<2026-06-27 12:00:00': DENIED };
    await expect(tool('snow_deploy_data_quality_analyze', { table: 'incident' })).rejects.toMatchObject({ code: 'INSUFFICIENT_PRIVILEGES' });
  });
});

describe('ARC-09-C186 — snow_sec_security_dashboard_read', () => {
  /**
   * The exact queries, because an instance does not refuse a filter it cannot use: a field that the table does not have is
   * dropped without a word, and the count is then the whole table's. The tool asked for `state=closed`, but a stored state
   * is a number (`security-incident-response/setup-assistant-reference.md`), and for `sn_vul_entry`, which lists the
   * vulnerabilities that are known and not the ones the user has. The fields are the documentation's; no instance with
   * both products has been asked.
   */
  const OPEN = ['sn_si_incident?active=true^severity=1', 'sn_si_incident?active=true^severity=2', 'sn_si_incident?active=true^severity=3'];
  const VULNERABLE = 'sn_vul_vulnerable_item?active=true';
  const CLOSED = 'sn_si_incident?active=false^closed_at>=2026-11-24 12:00:00';

  it('counts the open incidents of each severity, the active vulnerable items and the incidents closed in the period', async () => {
    http.counts = { [OPEN[0]!]: 4, [OPEN[1]!]: 15, [OPEN[2]!]: 48, [VULNERABLE]: 931, [CLOSED]: 22 };
    expect(await tool('snow_sec_security_dashboard_read', {})).toEqual({
      period_days: 30, open_incidents: { high: 4, medium: 15, low: 48 }, open_vulnerabilities: 931, resolved_incidents_period: 22,
    });
    expect(http.calls).toEqual([...OPEN, VULNERABLE, CLOSED]);
  });

  it('ends with the error of a count that fails, and at the first refused sign-in', async () => {
    http.refused = { [VULNERABLE]: DENIED };
    await expect(tool('snow_sec_security_dashboard_read', {})).rejects.toMatchObject({ code: 'INSUFFICIENT_PRIVILEGES' });
    http.calls.length = 0;
    http.refused = { [OPEN[0]!]: SIGN_IN };
    await expect(tool('snow_sec_security_dashboard_read', {})).rejects.toMatchObject({ code: 'AUTHENTICATION_FAILED' });
    expect(http.calls).toHaveLength(1);
  });
});

describe('ARC-09-C186 — the two security lists filter by what an instance stores', () => {
  const list = (name: string, args: Record<string, unknown>) => tool(`snow_sec_${name}_index`, args);

  it.each([
    ['open', 'active=true'], ['Closed', 'active=false'], ['16', 'state=16'], [10, 'state=10'], ['-5', 'state=-5'],
  ])('incidents with the state %j', async (state, query) => {
    await list('security_incidents', { state, severity: 2 });
    expect(http.calls[0]).toBe(`sn_si_incident?${query}^severity=2`);
  });

  it.each([
    ['security_incidents', { state: 'contain' }, 'state "contain" cannot be used as a filter: pass open, closed or the number that this instance stores for it'],
    ['security_incidents', { state: 'open^ORpriority=1' }, 'cannot be used as a filter'],
    ['vulnerabilities', { state: 'open' }, 'state "open" cannot be used as a filter: pass the number that this instance stores for it'],
    ['vulnerabilities', { severity: 'critical' }, 'severity "critical" cannot be used as a filter: pass the number that this instance stores for it'],
  ])('%s refuses %j before any call: no record has that word, and an empty list reads like "there is none"', async (name, args, words) => {
    await expect(list(name, args)).rejects.toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringContaining(words) });
    expect(http.calls).toEqual([]);
  });

  // No page names a `state` or a `severity` on this table. It names `source_severity` (application-vulnerability-response/avm-vuln-calc-define-risk-rule-fields.md)
  // and the normalized one (vulnerability-response/vulnerability-response-severity-mapping.md).
  describe('vulnerabilities', () => {
    const CHECK = 'sn_vul_entry?severityISEMPTY^severityISNOTEMPTY';
    const EITHER = 'sn_vul_entry?severityISEMPTY^ORseverityISNOTEMPTY';
    const refusal = { code: 'INVALID_REQUEST', message: expect.stringMatching(/"severity".*normalized_severity and source_severity/) };

    it('with numbers, and with a filter of the caller\'s own: the instance is asked for the two fields first', async () => {
      await list('vulnerabilities', { state: '2', severity: 1, query: 'summaryLIKEopenssl' });
      expect(http.calls.slice(0, 3)).toEqual(['sn_vul_entry?stateISEMPTY^stateISNOTEMPTY', CHECK, 'sn_vul_entry?state=2^severity=1^summaryLIKEopenssl']);
      expect(http.calls).toContain('sn_vul_entry?summaryISEMPTY^summaryISNOTEMPTY');
      http.calls.length = 0;
      await list('vulnerabilities', { query: 'source_severity=5' });
      expect(http.calls, 'only the name of the caller').toEqual(['sn_vul_entry?source_severity=5',
        'sn_vul_entry?source_severityISEMPTY^source_severityISNOTEMPTY']);
    });

    it('are not listed when the instance ignores the field: the list would be the whole table', async () => {
      http.counts = { [CHECK]: 51234, 'sn_vul_entry?': 51234 };
      await expect(list('vulnerabilities', { severity: '1' })).rejects.toMatchObject(refusal);
      expect(http.calls).toEqual([CHECK, 'sn_vul_entry?']);
    });

    it('are not called none when the instance answers the field with no rows', async () => {
      http.counts = { 'sn_vul_entry?severity=1': 0, 'sn_vul_entry?': 51234 };
      await expect(list('vulnerabilities', { severity: '1' })).rejects.toMatchObject(refusal);
      http.counts[EITHER] = 51234;
      expect(await list('vulnerabilities', { severity: '1' }), 'the field is there, and no record has the value').toMatchObject({ count: 0 });
    });
  });
});

describe('ARC-09-C186 — snow_mob_mobile_analytics_read', () => {
  it('counts the sessions of the period', async () => {
    http.counts = { 'sys_sg_mobile_session?sys_created_on>=2026-11-24 12:00:00': 3120 };
    expect(await tool('snow_mob_mobile_analytics_read', {})).toMatchObject({ period_days: 30, total_sessions: 3120 });
  });

  it('ends with the error of a count that fails', async () => {
    http.refused = { 'sys_sg_mobile_session?sys_created_on>=2026-11-24 12:00:00': DENIED };
    await expect(tool('snow_mob_mobile_analytics_read', {})).rejects.toMatchObject({ code: 'INSUFFICIENT_PRIVILEGES' });
  });
});
