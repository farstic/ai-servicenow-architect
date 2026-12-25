// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C339 — whose record it is.
 *
 * "My approvals" were everybody's when the environment had no user name, and the tool beside it approved the first of them. An article was retired by its number, and
 * all versions have that number. A change meant for one finding on one CI went to the library entry that all findings share.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useLicensedSession } from '../helpers/licensed-session.js';
import { ref, type SmallInstance } from '../helpers/small-instance.js';
import { runWithInstance, type InstanceRuntime } from '../../src/servicenow/context.js';
import { ServiceNowClient } from '../../src/servicenow/client.js';
import { resetColumnLimits } from '../../src/servicenow/stored-values.js';
import { expandPreset } from '../../src/utils/permissions.js';

const instance = vi.hoisted(() => ({ calls: [], tables: {} }) as unknown as SmallInstance);
vi.mock('../../src/servicenow/http.js', async () => (await import('../helpers/small-instance.js')).smallInstance(instance));

useLicensedSession();

type Args = Record<string, unknown>;
type Answer = Record<string, any>;
let client: ServiceNowClient;
async function tool(name: string, args: Args = {}): Promise<Answer> {
  const { routeToolInvocation } = await import('../../src/tools/index.js');
  const flags = expandPreset('full');
  const runtime: InstanceRuntime = { label: 'dummy', url: 'https://dummy.service-now.com', environment: 'pdi', preset: 'full', flags,
    effectiveFlags: flags, toolPackage: 'full', maxRecords: 100, prodWriteAck: false, client, warnings: [] };
  return runWithInstance(runtime, () => routeToolInvocation(client, name, args)) as Promise<Answer>;
}
async function refusal(name: string, args: Args): Promise<{ code: string; message: string }> {
  let answer: Answer;
  try { answer = await tool(name, args); } catch (e) { return e as { code: string; message: string }; }
  throw new Error(`${name} was not refused: ${JSON.stringify(answer).slice(0, 300)}`);
}
const id = (n: number): string => `${n}`.padStart(32, 'a');
const [ME, FRED] = [id(1), id(2)];
const written = (): Array<[string, string | undefined, Args]> => (instance.written ?? []).map((w) => [w.table, w.sys_id, w.body]);

beforeEach(() => {
  process.env.LOG_LEVEL = 'error';
  delete process.env.SERVICENOW_USERNAME; delete process.env.SERVICENOW_BASIC_USERNAME;
  client = new ServiceNowClient({ instanceUrl: 'https://dummy.service-now.com', authMethod: 'basic', basic: { username: 'the.account', password: 'd' }, maxRetries: 0 });
  Object.assign(instance, { tables: {}, strict: false, refuses: {}, answers: {}, rule: undefined, hidden: 0, noTotal: false, unreadable: [], me: ME, written: [] });
  instance.calls.length = 0;
  resetColumnLimits();
});

describe('ARC-09-C339 — my approvals, my tasks', () => {
  const approval = (n: number, approver: string, state = 'requested') => ({ sys_id: id(n), state, approver: ref('sys_user', approver, approver === ME ? 'Abel Tuttle' : 'Fred Luddy'),
    sysapproval: ref('change_request', id(50), 'CHG0030002'), comments: '' });
  beforeEach(() => { instance.tables = { sysapproval_approver: [approval(10, ME), approval(11, FRED), approval(12, ME, 'approved')] }; });

  it('are those of the account that has signed in, also when the environment names nobody', async () => {
    expect((await tool('snow_cat_my_approvals_read')).approvals.map((a: Answer) => a.sys_id)).toEqual([id(10)]);
    instance.tables.task = [{ sys_id: id(20), active: 'true', assigned_to: ref('sys_user', ME), sys_updated_on: '1' }, { sys_id: id(21), active: 'true', assigned_to: ref('sys_user', FRED), sys_updated_on: '2' }];
    expect((await tool('snow_tsk_my_tasks_index')).tasks.map((t: Answer) => t.sys_id)).toEqual([id(20)]);
  });

  it.each([['snow_cat_request_approve', 'approved', 'Approved'], ['snow_cat_request_reject', 'rejected', 'Rejected']])('%s: mine, and what it was is named', async (name, state, word) => {
    const answer = await tool(name, { sys_id: id(10), comments: 'ok' });
    expect(written()).toEqual([['sysapproval_approver', id(10), { state, comments: 'ok' }]]);
    expect(answer.summary).toBe(`${word}: CHG0030002, for Abel Tuttle.`);
  });

  it.each(['snow_cat_request_approve', 'snow_cat_request_reject'])('%s: another person\'s is refused with their name, one that waits no longer with its state', async (name) => {
    expect((await refusal(name, { sys_id: id(11), comments: 'ok' })).message).toBe('The approval of CHG0030002 waits for Fred Luddy, not for the account that this server signs in as. Nothing was written.');
    expect((await refusal(name, { sys_id: id(12), comments: 'ok' })).message).toMatch(/does not wait for an answer: its state is approved\. Nothing was written\.$/);
    expect(written()).toEqual([]);
  });

  it('a state that the instance puts back is not told as approved', async () => {
    instance.rule = (_table, record) => { record.state = 'requested'; };
    expect((await tool('snow_cat_request_approve', { sys_id: id(10) })).summary).toBe('The instance took the answer and kept the state requested: CHG0030002 is not approved.');
  });
});

describe('ARC-09-C339 — an article is one of its versions', () => {
  const version = (n: number, no: string, state: string, number = 'KB0010004') => ({ sys_id: id(n), number, version: ref('kb_version', id(600 + n), no), workflow_state: state, sys_updated_on: `2026-12-0${n}` });
  const [RETIRE, PUBLISH] = ['snow_kb_knowledge_article_retire', 'snow_kb_knowledge_article_publish'];

  it.each([['its number', 'KB0010004'], ['the sys_id of the version', id(2)]])('retires the published version by %s, and names it', async (_what, article_id) => {
    instance.tables.kb_knowledge = [version(1, '1.0', 'outdated'), version(2, '2.0', 'published')];
    const answer = await tool(RETIRE, { article_id });
    expect(written()).toEqual([['kb_knowledge', id(2), { workflow_state: 'retired' }]]);
    expect(answer.summary).toBe(`Retired KB0010004, version 2.0 (${id(2)}). The retirement workflow of the knowledge base was not started.`);
  });

  it.each(['draft', 'review', 'scheduled'])('an open version (%s) beside it: refused as on the form, with that version and the two ways', async (state) => {
    instance.tables.kb_knowledge = [version(1, '2.0', 'published'), version(2, '2.01', state)];
    for (const article_id of ['KB0010004', id(1)]) {
      expect((await refusal(RETIRE, { article_id })).message).toBe(`KB0010004 has an open version: 2.01 (${state}, ${id(2)}). An article is retired when no version is checked out: publish that one or delete it, then retire. Nothing was written.`);
    }
    expect(written()).toEqual([]);
  });

  it.each<[string, string[], string]>([['none', ['outdated', 'retired'], 'has no version'], ['two', ['published', 'published'], 'has 2 version']])('%s in the state it comes from: the versions are listed', async (_what, states, words) => {
    instance.tables.kb_knowledge = states.map((state, i) => version(i + 1, `${i + 1}.0`, state));
    const { message } = await refusal(RETIRE, { article_id: 'KB0010004' });
    for (const part of [words, id(1), id(2), 'Nothing was written.']) expect(message).toContain(part);
  });

  it('a sys_id of a version in another state is refused with that state', async () => {
    instance.tables.kb_knowledge = [version(1, '1.0', 'outdated'), version(2, '2.0', 'published')];
    expect((await refusal(RETIRE, { article_id: id(1) })).message).toContain(`Version 1.0 (outdated, ${id(1)}) of KB0010004 is not published.`);
  });

  it('publishes the one draft, by its number too, and says that nobody was asked', async () => {
    instance.tables.kb_knowledge = [version(1, '2.0', 'published'), version(2, '2.01', 'draft')];
    expect((await tool(PUBLISH, { sys_id: 'KB0010004' })).summary).toMatch(new RegExp(`^Published KB0010004, version 2\\.01 \\(${id(2)}\\)\\. The approval workflow of the knowledge base was not started\\. Still published beside it: 2\\.0`));
    expect(written()).toEqual([['kb_knowledge', id(2), { workflow_state: 'published' }]]);
    expect((await refusal(PUBLISH, { sys_id: id(1) })).message).toContain('is not draft');
  });

  it('a version that is counted and not shown: it is not certain which one it is', async () => {
    instance.tables.kb_knowledge = [version(1, '1.0', 'published'), version(2, '2.0', 'published')];
    instance.hidden = 1;
    expect((await refusal(RETIRE, { article_id: 'KB0010004' })).code).toBe('INSUFFICIENT_PRIVILEGES');
    expect(written()).toEqual([]);
  });
});

describe('ARC-09-C339 — a user, a group, a record with a number', () => {
  it('two accounts with one address, two groups with one name: the candidates, and none is opened', async () => {
    instance.tables = {
      sys_user: [{ sys_id: ME, user_name: 'ops', email: 'ops@example.com', name: 'Ops', active: 'false' }, { sys_id: FRED, user_name: 'ops2', email: 'ops@example.com', name: 'Ops two', active: 'true' }],
      sys_user_group: [{ sys_id: id(3), name: 'Network', active: 'true' }, { sys_id: id(4), name: 'Network', active: 'false' }],
    };
    for (const [name, args, ids] of [['snow_core_user_read', { user_identifier: 'ops@example.com' }, [ME, FRED]], ['snow_core_group_read', { group_identifier: 'Network' }, [id(3), id(4)]]] as const) {
      const { code, message } = await refusal(name, args);
      expect(code).toBe('INVALID_REQUEST');
      for (const one of ids) expect(message).toContain(one);
    }
    expect(await tool('snow_core_user_read', { user_identifier: 'ops2' })).toMatchObject({ sys_id: FRED });
    expect((await refusal('snow_core_user_read', { user_identifier: 'x^ORactive=true' })).message).toContain('^');
  });

  const BY_NUMBER: Array<[string, string]> = [['snow_chg_change_request_read', 'change_request'], ['snow_csm_csm_case_read', 'sn_customerservice_case'], ['snow_hr_hr_case_read', 'sn_hr_core_case'],
    ['snow_inc_incident_read', 'incident'], ['snow_prb_problem_read', 'problem'], ['snow_sec_grc_risk_read', 'sn_risk_risk'], ['snow_sec_security_incident_read', 'sn_si_incident'],
    ['snow_tsk_task_read', 'task']];
  it.each(BY_NUMBER)('%s: an instance that leaves the condition out answers with another record, and that one is refused', async (name, table) => {
    instance.tables = { [table]: [{ sys_id: id(5), short_description: 'any record' }] };
    expect(await refusal(name, { number_or_sysid: 'X0001' })).toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringMatching(/a record that shows no number|by "number"/) });
    instance.tables = { [table]: [{ sys_id: id(5), number: 'X0001' }] };
    expect(await tool(name, { number_or_sysid: 'X0001' })).toMatchObject({ sys_id: id(5) });
    expect((await refusal(name, { number_or_sysid: 'X0001^ORactive=true' })).message).toContain('separates conditions');
  });

  it('an update set whose name has a caret is refused before anything is asked', async () => {
    expect((await refusal('snow_us_active_update_set_ensure', { name: 'x^ORname=y' })).message).toMatch(/Nothing was sent\.$/);
    expect(instance.calls).toEqual([]);
  });
});

describe('ARC-09-C339 — a finding on one CI, and the library entry that all findings share', () => {
  beforeEach(() => { instance.tables = { sn_vul_vulnerable_item: [{ sys_id: id(7), number: 'VIT0012345', state: '1' }], sn_vul_entry: [{ sys_id: id(8), id: 'CVE-2026-1' }] }; });

  it('a CVE is the id of a library entry', async () => {
    expect(await tool('snow_sec_vulnerability_read', { number_or_sysid: 'CVE-2026-1' })).toMatchObject({ table: 'sn_vul_entry', sys_id: id(8) });
    expect((await refusal('snow_sec_vulnerability_read', { number_or_sysid: 'CVE-1999-1' })).message).toContain('no library entry called "CVE-1999-1"');
  });

  it('a VIT number is a vulnerable item', async () => {
    expect(await tool('snow_sec_vulnerability_read', { number_or_sysid: 'VIT0012345' })).toMatchObject({ table: 'sn_vul_vulnerable_item', sys_id: id(7) });
    expect(await tool('snow_sec_vulnerability_read', { number_or_sysid: id(8) })).toMatchObject({ table: 'sn_vul_entry', id: 'CVE-2026-1' });
  });

  it('a change goes to the record with that sys_id, and the answer says which of the two it was', async () => {
    expect((await tool('snow_sec_vulnerability_modify', { sys_id: id(7), fields: { state: '3' } })).summary).toBe('Updated the vulnerable item VIT0012345');
    expect((await tool('snow_sec_vulnerability_modify', { sys_id: id(8), fields: { id: 'x' } })).summary).toContain('every vulnerable item that refers to it is affected');
    expect(written().map(([table, one]) => [table, one])).toEqual([['sn_vul_vulnerable_item', id(7)], ['sn_vul_entry', id(8)]]);
  });
});
