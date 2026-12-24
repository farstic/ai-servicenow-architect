// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { describe, expect, it } from 'vitest';
import { collectToolCatalog, routeToolInvocation } from '../../src/tools/index.js';
import { runWithInstance, type InstanceRuntime } from '../../src/servicenow/context.js';
import { expandPreset } from '../../src/utils/permissions.js';
import { FakeRestClient, isPrecheckRead, type FakeRestOptions } from '../helpers/fake-rest.js';
import { withPreset } from '../helpers/preset.js';
import { ServiceNowError } from '../../src/utils/errors.js';
import { useLicensedSession } from '../helpers/licensed-session.js';

useLicensedSession();
withPreset('full');

/**
 * ARC-09-C335: only what was done.
 *
 * Before: eight tools answered "package_created", "rollback_requested", "Triggered discovery scan" and the like, and
 * nothing of the kind had happened; an emergency message went to sys_ids in place of addresses and was reported as
 * sent; a change carried the note that a CAB meeting was scheduled, and nobody had been invited.
 */
const ID = 'a'.repeat(32); const OTHER = 'b'.repeat(32); const NEW = 'c'.repeat(32);

async function call(tool: string, args: Record<string, unknown>, fake = new FakeRestClient()) {
  let result: Record<string, any> = {}; let error: ServiceNowError | undefined;
  try { result = await routeToolInvocation(fake.asClient(), tool, args); } catch (e) { error = e as ServiceNowError; }
  const calls = fake.calls.filter((c) => !isPrecheckRead(c));
  return { result, error, calls, writes: calls.filter((c) => c.op === 'create' || c.op === 'update') };
}
const describeTool = (name: string) => collectToolCatalog().find((t) => t.name === name)!;
/** Refused before anything was written. */
function refused({ error, writes }: Awaited<ReturnType<typeof call>>, says: RegExp) {
  expect(error).toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringMatching(says) });
  expect(error!.message).toMatch(/Nothing was sent\.$/);
  expect(writes).toEqual([]);
}

/** The tools that cannot do their work over REST, a complete call of each, and the way that works. */
const NOT_OVER_REST: Array<[string, Record<string, unknown>, RegExp]> = [
  ['snow_deploy_solution_package_add', { name: 'Release 12', update_sets: [ID, OTHER] }, /common parent.*Export to XML/],
  ['snow_deploy_deployment_rollback', { update_set_sys_id: ID, reason: 'broken' }, /Local Update Sets.*Back Out/],
  ['snow_ml_anomaly_detector_train', { table: 'incident', field: 'priority' }, /Metric Intelligence.*daily job.*snow_ml_anomalies_detect/],
  ['snow_core_discovery_scan_exec', { schedule_id: ID, mid_server: 'mid-1' }, /discovery schedule.*Discover now/],
  ['snow_intg_transform_map_exec', { transform_map_sys_id: ID, import_set_sys_id: OTHER }, /Run Transform.*Import Set API/],
  ['snow_va_va_topic_add', { name: 'Reset my VPN' }, /Virtual Agent > Designer/],
  ['snow_ntf_notification_schedule', { notification_id: ID, schedule: '2027-01-15 09:00:00' }, /scheduled job or a flow/],
  ['snow_rpt_scheduled_job_trigger', { sys_id: ID }, /Scheduled Jobs.*Execute Now/],
];

describe('ARC-09-C335 — a tool that cannot do its work over REST refuses, and names the way that works', () => {
  it.each(NOT_OVER_REST)('%s asks the instance nothing', async (name, args, way) => {
    const { error, calls } = await call(name, args);
    expect(error).toMatchObject({ code: 'UNSUPPORTED_ON_THIS_INSTANCE', message: expect.stringMatching(way) });
    expect(error!.message).toMatch(/^Not available over REST: .*Nothing was sent\./);
    expect(calls).toEqual([]);
  });

  it.each(NOT_OVER_REST)('%s says so before the approval question: in its description and in the contract', (name, _args, way) => {
    const tool = describeTool(name);
    expect(tool.description).toMatch(/^\[Unsupported\] Not available over REST: /);
    expect(tool.description).toMatch(way);
    expect(tool).toMatchObject({ unsupported: true, mutates: true, gate: 'write' });
  });

  it.each(NOT_OVER_REST)('%s under read-only: the preset refuses first', async (name, args) => {
    const flags = expandPreset('read-only');
    const readOnly = {
      label: 'pdi', url: 'https://dev1.service-now.com', environment: 'pdi', preset: 'read-only', flags, effectiveFlags: flags,
      toolPackage: 'full', maxRecords: 100, prodWriteAck: false, client: {} as InstanceRuntime['client'], warnings: [],
    } as InstanceRuntime;
    const { error, calls } = await runWithInstance(readOnly, () => call(name, args));
    expect(error).toMatchObject({ code: 'WRITE_NOT_ENABLED' });
    expect(calls).toEqual([]);
  });

  it('the two that run a script on the server are marked as such, and no other tool is', () => {
    const marked = collectToolCatalog().filter((t) => (t as { runsServerScript?: boolean }).runsServerScript);
    expect(marked.map((t) => t.name).sort()).toEqual(['snow_deploy_background_script_exec', 'snow_fluent_script_exec']);
    expect(marked.every((t) => t.unsupported)).toBe(true);
  });
});

describe('ARC-09-C335 — the CAB date is a date, not a meeting', () => {
  it('the work note, the answer and the description say that no meeting was created', async () => {
    const { result, writes } = await call('snow_chg_cab_meeting_schedule',
      { change_id: ID, date: '2027-01-12', duration_minutes: 30, attendees: 'CAB,Network' });
    expect(writes).toEqual([{ op: 'update', table: 'change_request', arg: ID, data: {
      cab_date: '2027-01-12', cab_required: 'true',
      work_notes: 'CAB date set to 2027-01-12. Planned: 30 minutes, with CAB,Network. No CAB meeting was created and nobody was invited.',
    } }]);
    expect(result.summary).toBe(`Set the CAB date of change ${ID} to 2027-01-12; no meeting was created and nobody was invited.`);
    expect(describeTool('snow_chg_cab_meeting_schedule').description).toMatch(/No meeting is created and nobody is invited/);
  });

  it('without a duration and attendees the note plans nothing', async () => {
    for (const [more, planned] of [[{}, ''], [{ duration_minutes: 30 }, ' Planned: 30 minutes.'], [{ attendees: 'CAB' }, ' Planned: with CAB.']] as const) {
      const { writes } = await call('snow_chg_cab_meeting_schedule', { change_id: ID, date: '2027-01-12', ...more });
      expect(writes[0].data!.work_notes).toBe(`CAB date set to 2027-01-12.${planned} No CAB meeting was created and nobody was invited.`);
    }
  });
});

describe('ARC-09-C335 — a completed update set was completed, not published', () => {
  const PREF = 'sys_user_preference?user=javascript:gs.getUserID()^name=sys_update_set';
  const SET: FakeRestOptions = { updated: { sys_update_set: { sys_id: ID, name: 'ENG-1', state: 'complete' } } };
  const TOOLS = ['snow_scr_changeset_publish', 'snow_scr_changeset_commit', 'snow_us_update_set_complete'];

  it.each(TOOLS)('%s: complete, nothing exported, not to be reopened', async (tool) => {
    const { result, writes } = await call(tool, { sys_id: ID }, new FakeRestClient(SET));
    expect(writes).toEqual([{ op: 'update', table: 'sys_update_set', arg: ID, data: { state: 'complete' } }]);
    expect(result.summary).toMatch(/^Marked update set "ENG-1" complete\. Nothing was exported.*Export to XML.*Do not reopen it/);
    expect(result.summary).not.toMatch(/captur/i);
    expect(describeTool(tool).description).toMatch(/complete.*exports nothing.*not be reopened/i);
  });

  it.each(TOOLS)('%s warns when the writes of this account are captured in that set', async (tool) => {
    const own = new FakeRestClient({ ...SET, queries: { [PREF]: [{ sys_id: NEW, value: ID.toUpperCase() }] } });
    const { result, calls } = await call(tool, { sys_id: ID }, own);
    expect(calls.map((c) => c.op)).toEqual(['query', 'update']);   // read first: after the write it is too late to ask
    expect(result.summary).toMatch(/WARNING: .*captured in this set.*snow_us_capture_target_set/);
    const other = await call(tool, { sys_id: ID }, new FakeRestClient({ ...SET, queries: { [PREF]: [{ sys_id: NEW, value: OTHER }] } }));
    expect(other.result.summary).not.toMatch(/WARNING/);
  });

  it('a preference that cannot be read is said, and does not hold up the set; a refused sign-in ends the call', async () => {
    class Unreadable extends FakeRestClient {
      code = 'INSUFFICIENT_PRIVILEGES';
      override async queryRecords(p: { table: string }) { await super.queryRecords(p); throw new ServiceNowError('no', this.code as never); }
    }
    const { result } = await call(TOOLS[0], { sys_id: ID }, new Unreadable(SET));
    expect(result.summary).toMatch(/could not be read whether.*captured in this set/i);
    const signIn = new Unreadable(SET); signIn.code = 'AUTHENTICATION_FAILED';
    const ended = await call(TOOLS[0], { sys_id: ID }, signIn);
    expect(ended.error).toMatchObject({ code: 'AUTHENTICATION_FAILED' });
    expect(ended.writes).toEqual([]);
  });

  it('a set that the instance keeps open is not reported as complete', async () => {
    const kept = new FakeRestClient({ updated: { sys_update_set: { sys_id: ID, name: 'ENG-1', state: 'in progress' } } });
    const { result } = await call(TOOLS[1], { sys_id: ID }, kept);
    expect(result.summary).toMatch(/^Update set "ENG-1" is not complete: the instance shows the state "in progress"\./);
  });
});

describe('ARC-09-C335 — a state that was read is no validation', () => {
  it.each(['complete', 'in progress'])('an update set that is %s', async (state) => {
    const { result } = await call('snow_deploy_deployment_validate', { update_set_sys_id: ID },
      new FakeRestClient({ records: { [`sys_update_set/${ID}`]: { sys_id: ID, name: 'ENG-1', state } } }));
    expect(result).toMatchObject({ update_set: 'ENG-1', state });
    expect(result).not.toHaveProperty('validation');
    expect(result.summary).toMatch(new RegExp(`^The state is "${state}"\\. Conflicts and missing dependencies were not checked.*Preview Update Set`));
  });

  it('an application', async () => {
    const { result } = await call('snow_deploy_deployment_validate', { app_sys_id: ID },
      new FakeRestClient({ records: { [`sys_app/${ID}`]: { sys_id: ID, name: 'App', version: '1.0.0', scope: 'x_app' } } }));
    expect(result).toMatchObject({ app: 'App', version: '1.0.0', scope: 'x_app' });
    expect(result).not.toHaveProperty('validation');
    expect(result.summary).toMatch(/not checked/);
    expect(describeTool('snow_deploy_deployment_validate').description).toMatch(/only the state|state only/i);
  });
});

describe('ARC-09-C335 — an HR case is one case', () => {
  const CASES: Array<[string, Record<string, unknown>, Record<string, unknown>]> = [
    ['snow_hr_onboarding_case_add', { employee_sys_id: ID, start_date: '2027-02-01', department: 'IT', location: 'Sofia', job_title: 'Analyst', manager: OTHER }, {
      short_description: 'Employee Onboarding - 2027-02-01', hr_service: 'Onboarding', subject_person: ID, department: 'IT', location: 'Sofia',
      description: `Job title: Analyst\nManager: ${OTHER}` }],
    ['snow_hr_offboarding_case_add', { employee_sys_id: ID, last_day: '2027-01-31', reason: 'termination', manager: OTHER }, {
      short_description: 'Employee Offboarding - 2027-01-31', hr_service: 'Offboarding', subject_person: ID,
      description: `Reason: termination\nManager: ${OTHER}` }],
  ];

  it.each(CASES)('%s: the manager is not the assignee, and nothing goes to a column that the instance may not have', async (tool, args, data) => {
    const { result, writes } = await call(tool, args, new FakeRestClient({ created: { sn_hr_core_case: { sys_id: NEW, number: 'HRC0001' } } }));
    expect(writes).toEqual([{ op: 'create', table: 'sn_hr_core_case', data }]);
    expect(result.summary).toMatch(/^Created one HR case, HRC0001\. No tasks were created and nobody was assigned by this tool\./);
    expect(describeTool(tool).description).toMatch(/one HR case.*No tasks/i);
  });

  it('without title, reason and manager there is no description', async () => {
    const { writes } = await call('snow_hr_offboarding_case_add', { employee_sys_id: ID, last_day: '2027-01-31' });
    expect(writes[0].data).not.toHaveProperty('description');
  });
});

describe('ARC-09-C335 — a dashboard and an indicator say what is still missing', () => {
  it('snow_perf_dashboard_add: only its owner sees it, with roles too', async () => {
    const { result } = await call('snow_perf_dashboard_add', { name: 'Ops' });
    expect(result.summary).toMatch(/^Created dashboard "Ops"\. Only its owner and dashboard administrators see it until it is shared\.$/);
    const restricted = await call('snow_perf_dashboard_add', { name: 'Ops', roles: 'itil' });
    expect(restricted.result.summary).toMatch(/until it is shared; the roles only restrict that further\.$/);
    const { description, inputSchema } = describeTool('snow_perf_dashboard_add');
    expect(description).toMatch(/until it is shared/);
    const roles = (inputSchema.properties as Record<string, { description: string }>).roles.description;
    expect(roles).toMatch(/only restrict/); expect(roles).not.toMatch(/for all/);
  });

  it('snow_rpt_kpi_add: it collects nothing yet', async () => {
    const { result } = await call('snow_rpt_kpi_add', { name: 'Open', table: 'incident', aggregate: 'COUNT' });
    expect(result.summary).toMatch(/collects nothing before a data collection job includes it/);
    expect(describeTool('snow_rpt_kpi_add').description).toMatch(/collects nothing before a data collection job includes it/);
  });
});

describe('ARC-09-C335 — a playbook parameter does not replace the incident or the playbook', () => {
  const RUN = { playbook_sys_id: ID, incident_sys_id: OTHER };

  it.each(['incident', 'playbook'])('a parameter named %s is refused', async (key) => {
    refused(await call('snow_sec_security_playbook_exec', { ...RUN, parameters: { [key]: NEW } }), new RegExp(`${key}.*playbook_sys_id and incident_sys_id`));
  });

  it('other parameters go along, and the answer does not claim a run', async () => {
    const { result, writes } = await call('snow_sec_security_playbook_exec', { ...RUN, parameters: { severity: '1' } });
    expect(writes).toEqual([{ op: 'create', table: 'sn_si_playbook_execution', data: { playbook: ID, incident: OTHER, severity: '1' } }]);
    expect(result.action).toBe('recorded');
    expect(result.summary).toMatch(/not checked whether the playbook runs/);
    expect(describeTool('snow_sec_security_playbook_exec').description).toMatch(/not checked/);
  });
});

/** A sys_id made of a number, so that a hundred people are easy to make. */
const sysId = (n: number, kind = 'e'): string => kind.repeat(20) + String(n).padStart(12, '0');
const person = (n: number, more: Record<string, unknown> = {}) =>
  ({ sys_id: sysId(n), name: `Person ${n}`, user_name: `p${n}`, email: `p${n}@example.com`, active: 'true', ...more });
type Person = ReturnType<typeof person>;

/**
 * An instance with people. It answers an IN list from its rows, page by page, and tells how many match. `unread` rows match
 * and are not shown, as an access rule does it.
 */
class Directory extends FakeRestClient {
  readonly tables: Record<string, Array<Record<string, unknown>>>;
  unread = 0;
  /** Without X-Total-Count, and with so many rows taken out of each page. */
  noTotal = false; takenOut = 0;
  /** What the instance does with the nth e-mail: refuse it with this code, or keep the first so many addresses. */
  mails: Array<{ code?: string; keep?: number }> = [];
  constructor(users: Person[], groups: Record<string, { name: string; members: Person[] }> = {}) {
    super();
    this.tables = {
      sys_user: users,
      sys_user_group: Object.entries(groups).map(([sys_id, g]) => ({ sys_id, name: g.name })),
      sys_user_grmember: Object.entries(groups).flatMap(([id, g]) => g.members.map((m) => ({
        group: { link: 'https://x', value: id }, user: { link: 'https://x', value: m.sys_id },
        'user.name': m.name, 'user.user_name': m.user_name, 'user.email': m.email, 'user.active': m.active }))),
    };
  }
  override async queryRecords(p: { table: string; query?: string; limit?: number; offset?: number; fields?: string }) {
    await super.queryRecords(p);
    const [, field, list] = /^(\w+)IN([\w,]*)$/.exec(p.query ?? '') ?? [];
    const of = (v: unknown) => (v && typeof v === 'object' ? (v as { value: string }).value : v) as string;
    const rows = (this.tables[p.table] ?? []).filter((r) => list?.split(',').includes(of(r[field])));
    const records = rows.slice(p.offset ?? 0, (p.offset ?? 0) + (p.limit ?? 100)).slice(this.takenOut);
    return { count: records.length, records, total: this.noTotal ? null : rows.length + (p.table === 'sys_user_grmember' ? this.unread : 0) };
  }
  override async createRecord(table: string, data: Record<string, unknown>) {
    const nth = this.calls.filter((c) => c.op === 'create').length;
    const stored = await super.createRecord(table, data);
    const { code, keep } = this.mails[nth] ?? {};
    if (code) throw new ServiceNowError(`mail ${nth + 1} was refused`, code as never);
    const recipients = String(data.recipients ?? '').split(',').slice(0, keep).join(',');
    return { ...stored, ...(table === 'sys_email' ? { recipients } : {}), sys_id: sysId(nth, 'd') };
  }
}
const GROUP = 'f'.repeat(32); const EMPTY = '9'.repeat(32);
const many = (count: number) => Array.from({ length: count }, (_, i) => person(i + 1));

describe('ARC-09-C335 — the emergency message goes to addresses, and names whom it does not reach', () => {
  const TOOL = 'snow_ntf_emergency_broadcast_send';
  const MESSAGE = { subject: 'Evacuation', body: 'Leave now' };
  const send = (to: Directory, recipients: string, more: Record<string, unknown> = {}) => call(TOOL, { ...MESSAGE, recipients, ...more }, to);
  const to = (w: { data?: Record<string, unknown> }) => String(w.data!.recipients).split(',');

  it('a user and a group: one e-mail to the addresses, each person once', async () => {
    const [ann, bob, cid] = many(3);
    const dir = new Directory([ann], { [GROUP]: { name: 'Night shift', members: [ann, bob, { ...cid, email: 'P2@example.com' }] } });
    const { result, writes } = await send(dir, ` ${ann.sys_id.toUpperCase()}, ${GROUP},${ann.sys_id} `);
    expect(writes).toEqual([{ op: 'create', table: 'sys_email', data: {
      type: 'send-ready', subject: 'Evacuation', body_text: 'Leave now', importance: 'high', recipients: 'p1@example.com,p2@example.com' } }]);
    expect(result).toMatchObject({ action: 'queued', not_reached: [], emails: [{ sys_id: sysId(0, 'd'), addresses: 2 }] });
    expect(result.summary).toMatch(/^Queued for 2 addresses\. /);
    expect(JSON.stringify(result)).not.toMatch(/\bsent\b/i);
  });

  it('who has no address or is not active is left out, counted and named, and does not hold up the others', async () => {
    const [ann, bob, cid, dan] = many(4);
    const dir = new Directory([ann, { ...bob, active: 'false' }], {
      [GROUP]: { name: 'Night shift', members: [{ ...cid, email: '' }, { ...dan, email: 'none' }] }, [EMPTY]: { name: 'Day shift', members: [] } });
    const { result, writes } = await send(dir, [ann.sys_id, bob.sys_id, GROUP, EMPTY].join(','));
    expect(writes.map(to)).toEqual([['p1@example.com']]);
    expect(result.summary).toMatch(new RegExp('^Queued for 1 address\\. NOT reached \\(4\\): Person 2 \\(not active\\), Person 3 \\(no e-mail address\\), '
      + 'Person 4 \\(no e-mail address\\), group Day shift \\(no members\\)\\. '));
    expect(result.not_reached).toEqual([
      { sys_id: bob.sys_id, name: 'Person 2', reason: 'not active' }, { sys_id: cid.sys_id, name: 'Person 3', reason: 'no e-mail address' },
      { sys_id: dan.sys_id, name: 'Person 4', reason: 'no e-mail address' }, { sys_id: EMPTY, name: 'group Day shift', reason: 'no members' }]);
  });

  it('many who are left out: ten by name, all of them in not_reached', async () => {
    const dir = new Directory([person(1), ...many(15).slice(1).map((p) => ({ ...p, email: '' }))]);
    const { result } = await send(dir, many(15).map((p) => p.sys_id).join(','));
    expect(result.summary).toMatch(/NOT reached \(14\): Person 2 .*Person 11 \(no e-mail address\) and 4 more, see not_reached\. /);
    expect(result.not_reached).toHaveLength(14);
  });

  it('members that this account may not read are counted as not reached', async () => {
    const dir = new Directory([], { [GROUP]: { name: 'Night shift', members: many(3) } });
    dir.unread = 2;
    expect((await send(dir, GROUP)).result.summary).toMatch(/^Queued for 3 addresses\. NOT reached \(1\): 2 group members \(this account may not read them\)\. /);
  });

  it('nobody can be reached: refused', async () => {
    refused(await send(new Directory([{ ...person(1), email: '' }]), sysId(1)), /Nobody can be reached: Person 1 \(no e-mail address\)/);
    refused(await send(new Directory([], { [EMPTY]: { name: 'Day shift', members: [] } }), EMPTY), /group Day shift \(no members\)/);
  });

  it('a sys_id of no user and no group, and a name, are refused', async () => {
    refused(await send(new Directory([person(1)]), `${sysId(1)},${NEW}`), new RegExp(`${NEW} is no user and no group of this instance`));
    const named = await send(new Directory([person(1)]), `${sysId(1)},Night shift`);
    refused(named, /"Night shift" is no sys_id/);
    expect(named.calls).toEqual([]);
    refused(await send(new Directory([]), ' , '), /recipients names nobody/);
  });

  it.each(['sms', 'push', 'email,sms', 'EMAIL, Push'])('channels %s is refused: this tool can only send e-mail', async (channels) => {
    const asked = await send(new Directory([person(1)]), sysId(1), { channels });
    refused(asked, /e-mail only.*(sms|push)/i);
    expect(asked.calls).toEqual([]);
  });

  it.each(['email', ' Email '])('channels %s is e-mail', async (channels) => {
    expect((await send(new Directory([person(1)]), sysId(1), { channels })).writes).toHaveLength(1);
  });

  it('more than 100 addresses go out in several e-mails, as the instance does it for its own notifications', async () => {
    const { result, writes } = await send(new Directory(many(250)), many(250).map((p) => p.sys_id).join(','));
    expect(writes.map((w) => to(w).length)).toEqual([100, 100, 50]);
    expect(new Set(writes.flatMap(to)).size).toBe(250);
    expect(result.summary).toMatch(/^Queued for 250 addresses, in 3 e-mails\. /);
  });

  it('a group of more than a thousand: every page of members is read', async () => {
    const { result } = await send(new Directory([], { [GROUP]: { name: 'All', members: many(1050) } }), GROUP);
    expect(result.summary).toMatch(/^Queued for 1050 addresses, in 11 e-mails\. /);
  });

  it('a short page is not the last one: rows that may not be read are missing from it, and the next page has more', async () => {
    const dir = new Directory([], { [GROUP]: { name: 'All', members: many(1050) } });
    dir.takenOut = 10; dir.tables.sys_user_group = Array.from({ length: 11 }, () => dir.tables.sys_user_group[0]);
    expect((await send(dir, GROUP)).result.summary).toMatch(/^Queued for 1030 addresses, .*NOT reached \(1\): 20 group members \(this account may not read them\)/);
    dir.noTotal = true;
    expect((await send(dir, GROUP)).result.summary).toMatch(/^Queued for 1030 addresses, /);
  });

  it('an address that the instance did not keep is not counted', async () => {
    const dir = new Directory(many(3)); dir.mails = [{ keep: 2 }];
    const { result } = await send(dir, many(3).map((p) => p.sys_id).join(','));
    expect(result.summary).toMatch(/^Queued for 2 addresses\. NOT reached \(1\): Person 3 \(the instance did not keep the address\)\. /);
  });

  it('one e-mail of three fails: the others go out, and its people are named with the reason', async () => {
    const dir = new Directory(many(250)); dir.mails = [{}, { code: 'INSERT_FAILED' }];
    const { result, writes } = await send(dir, many(250).map((p) => p.sys_id).join(','));
    expect(writes).toHaveLength(3);
    expect(result.summary).toMatch(/^Queued for 150 addresses, in 2 e-mails\. NOT reached \(100\): .*and 90 more, see not_reached\. .*mail 2 was refused/);
    expect(result.not_reached[0]).toMatchObject({ reason: 'the e-mail failed' });
  });

  it('a refused sign-in is not repeated for the next e-mail', async () => {
    const dir = new Directory(many(250)); dir.mails = [{}, { code: 'AUTHENTICATION_FAILED' }];
    const { result, writes } = await send(dir, many(250).map((p) => p.sys_id).join(','));
    expect(writes).toHaveLength(2);
    expect(result.not_reached.filter((p: { reason: string }) => p.reason === 'not tried')).toHaveLength(50);
    expect(result.summary).toMatch(/mail 2 was refused/);
  });

  it('nothing was queued: the error of the instance is the answer', async () => {
    const dir = new Directory(many(1)); dir.mails = [{ code: 'INSERT_FAILED' }];
    expect((await send(dir, sysId(1))).error).toMatchObject({ code: 'INSERT_FAILED', message: 'mail 1 was refused' });
  });

  it('the description says who gets it and by which channel', () => {
    const { description, inputSchema } = describeTool(TOOL);
    expect(description).toMatch(/Queue.*e-mail.*active.*not reached/i);
    expect((inputSchema.properties as Record<string, { description: string }>).channels.description).toMatch(/only "email"/i);
  });
});

describe('ARC-09-C335 — a push message is recorded for somebody, and not reported as sent', () => {
  const TOOL = 'snow_mob_push_notification_send';
  const push = (dir: Directory, more: Record<string, unknown>) => call(TOOL, { title: 'T', body: 'B', ...more }, dir);
  const dir = () => new Directory([person(1), person(2, { active: 'false' })],
    { [GROUP]: { name: 'Night shift', members: [person(1), person(2, { active: 'false' }), person(3)] },
      [EMPTY]: { name: 'Day shift', members: [person(2, { active: 'false' })] } });

  it('for one user or one group of this instance', async () => {
    const one = await push(dir(), { user: sysId(1), action_url: 'x' });
    expect(one.writes).toEqual([{ op: 'create', table: 'sys_push_notification', data: { title: 'T', body: 'B', user: sysId(1), action_url: 'x' } }]);
    expect(one.result).toMatchObject({ action: 'recorded', summary: expect.stringMatching(/^Recorded one push message for Person 1\. .*no device was checked/i) });
    const group = await push(dir(), { group: GROUP });
    expect(group.writes[0].data).toEqual({ title: 'T', body: 'B', group: GROUP });
    expect(group.result.summary).toMatch(/^Recorded one push message for group Night shift, 2 active members\. /);
    for (const { result } of [one, group]) expect(JSON.stringify(result)).not.toMatch(/\bsent\b/i);
    expect(describeTool(TOOL).description).toMatch(/Record.*not checked/);
  });

  it('nobody, both, somebody else and nobody active are refused', async () => {
    refused(await push(dir(), {}), /one user or one group/);
    refused(await push(dir(), { user: sysId(1), group: GROUP }), /one user or one group/);
    refused(await push(dir(), { user: NEW }), /no user and no group/);
    refused(await push(dir(), { user: GROUP }), /is a group/);
    refused(await push(dir(), { group: sysId(1) }), /is a user/);
    refused(await push(dir(), { user: sysId(2) }), /Person 2 is not active/);
    refused(await push(dir(), { group: EMPTY }), /group Day shift has no active member/);
  });
});
