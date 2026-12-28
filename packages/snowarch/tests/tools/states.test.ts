// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { collectToolCatalog, routeToolInvocation } from '../../src/tools/index.js';
import { ServiceNowError } from '../../src/utils/errors.js';
import { describePage } from '../../src/utils/list-page.js';
import { FakeRestClient, isPrecheckRead, type RecordedCall } from '../helpers/fake-rest.js';
import { useLicensedSession } from '../helpers/licensed-session.js';
import { withPreset } from '../helpers/preset.js';

useLicensedSession();
withPreset('full');

/**
 * ARC-09-C337: a state is the state of that class.
 *
 * Before: `snow_tsk_task_complete` sent 3 to every class, and 3 is On Hold for an incident. A change that was "submitted for approval" was set
 * to New. A "resolved" problem was closed. The two closes of a case, and the retirement of an asset, sent words to a field of numbers. Each of
 * them then said "Closed", "Resolved" or "Completed", whatever the instance had stored.
 */
const ID = 'c'.repeat(32);
type Row = Record<string, string>;
type Choices = Record<string, Array<[value: string, label: string]>>;

/** Which table each class extends. */
const PARENT: Row = {
  task: '', incident: 'task', problem: 'task', change_request: 'task', sn_customerservice_case: 'task', sn_hr_core_case: 'task', sc_task: 'task',
  incident_task: 'task', problem_task: 'task', change_task: 'task', u_plant_incident: 'incident', sn_hr_core_case_payroll: 'sn_hr_core_case',
  alm_asset: '', alm_hardware: 'alm_asset',
};

/** The choice lists of this instance. No page prints the numbers of an HR case, of an asset or of a resolution code, so these are made up. */
const CHOICES: Choices = {
  'task.state': [['-5', 'Pending'], ['1', 'Open'], ['2', 'Work in Progress'], ['3', 'Closed Complete'], ['4', 'Closed Incomplete'], ['7', 'Closed Skipped']],
  'incident.state': [['1', 'New'], ['2', 'In Progress'], ['3', 'On Hold'], ['6', 'Resolved'], ['7', 'Closed'], ['8', 'Canceled']],
  'problem.state': [['101', 'New'], ['102', 'Assess'], ['103', 'Root Cause Analysis'], ['104', 'Fix in Progress'], ['106', 'Resolved'], ['107', 'Closed']],
  'problem.resolution_code': [['fixed', 'Fix Applied'], ['accepted', 'Risk Accepted'], ['twin', 'Duplicate'], ['dropped', 'Canceled']],
  'change_request.state': [['-5', 'New'], ['-4', 'Assess'], ['-3', 'Authorize'], ['-2', 'Scheduled'], ['-1', 'Implement'], ['0', 'Review'], ['3', 'Closed'], ['4', 'Canceled']],
  'change_request.risk': [['2', 'High'], ['3', 'Moderate'], ['4', 'Low']],
  'sn_customerservice_case.state': [['1', 'New'], ['10', 'Open'], ['18', 'Awaiting Info'], ['6', 'Resolved'], ['3', 'Closed']],
  'sn_hr_core_case.state': [['51', 'Ready'], ['53', 'Closed Complete'], ['54', 'Closed Incomplete']],
  'alm_asset.install_status': [['61', 'In stock'], ['62', 'In use'], ['63', 'In maintenance'], ['64', 'Retired']],
};

/** An encoded query on one row, with the operators that these tools send. */
const holds = (row: Row, query: string): boolean => query.split('^').filter((c) => c !== '' && !c.startsWith('ORDERBY')).every((condition) => {
  const [, field = '', operator, value = ''] = /^([\w.]+?)(NOT IN|!=|=)(.*)$/.exec(condition) ?? [];
  const stored = row[field] ?? '';
  if (operator === '=') return stored === value;
  return operator === '!=' ? stored !== value : !value.split(',').includes(stored);
});

interface Setup {
  /** The record that the tool is about. Its `sys_class_name` says what it is. */
  record?: Row;
  /** The rows of the other lists, by table. */
  lists?: Record<string, Row[]>;
  /** Choice lists that differ from the ones above; an empty list is a class without choices of its own. */
  choices?: Choices;
  /** What the instance makes of a write: it can put back what the tool has set. */
  rule?: (record: Row) => void;
  /** What a write answers in place of the stored record. */
  answer?: Row;
  /** The instance does not say how many records match. */
  noTotal?: boolean;
  /** The error code of a request, or nothing. `before` are the requests that came earlier. */
  fails?: (call: RecordedCall, before: RecordedCall[]) => string | undefined;
}

/** An instance that remembers: a write changes the record, and a read gives what is stored, with its label when `all` is asked for. */
class Instance extends FakeRestClient {
  readonly record: Row;
  private readonly choices: Choices;

  constructor(private readonly setup: Setup) {
    super();
    this.record = { sys_id: ID, ...setup.record };
    this.choices = { ...CHOICES, ...setup.choices };
  }

  private note(call: RecordedCall): void {
    const code = this.setup.fails?.(call, [...this.calls]);
    this.calls.push(call);
    if (code) throw new ServiceNowError('refused by the test', code as ServiceNowError['code']);
  }

  private rows(table: string): Row[] {
    const id = (name: string): string => String(Object.keys(PARENT).indexOf(name)).padStart(32, 'd');
    if (table === 'sys_db_object') return Object.entries(PARENT).map(([name, up]) => ({ sys_id: id(name), name, super_class: up && id(up) }));
    // A translated row and an inactive one stand beside each choice: a tool that takes either has not asked for the choices in use.
    if (table === 'sys_choice') {
      return Object.entries(this.choices).flatMap(([key, list]) => list.flatMap(([value, label]) => {
        const [name = '', element = ''] = key.split('.');
        const row = { name, element, value, label, language: 'en', inactive: 'false' };
        return [row, { ...row, language: 'es', label: `${label} (es)` }, { ...row, value: `${value}0`, inactive: 'true' }];
      }));
    }
    return this.setup.lists?.[table] ?? [];
  }

  /** A label comes from the list of the table that is asked, so a tool that wants the word of a class has to ask that class. */
  private shown(asked: string, row: Row, fields?: string, displayValue?: 'all'): Record<string, unknown> {
    const label = (field: string): string => {
      for (let table = asked; table; table = PARENT[table] ?? '') {
        const list = this.choices[`${table}.${field}`];
        if (list?.length) return list.find(([value]) => value === row[field])?.[1] ?? row[field]!;
      }
      return row[`${field}.name`] ?? row[field]!;
    };
    const names = (fields?.split(',') ?? Object.keys(row)).filter((name) => row[name] !== undefined);
    return Object.fromEntries(names.map((name) => [name, displayValue === 'all' ? { display_value: label(name), value: row[name] } : row[name]]));
  }

  override async getRecord(table: string, sysId: string, fields?: string, displayValue?: 'all'): Promise<Record<string, unknown>> {
    this.note({ op: 'get', table, arg: sysId, fields });
    const row = sysId === ID ? this.record : this.rows(table).find((r) => r.sys_id === sysId);
    return row ? this.shown(table, row, fields, displayValue) : {};
  }

  override async queryRecords(p: { table: string; query?: string; orderBy?: string; limit?: number; offset?: number; fields?: string; displayValue?: 'all' }): Promise<any> {
    this.note({ op: 'query', table: p.table, arg: p.query, fields: p.fields, orderBy: p.orderBy });
    const { table, query, limit = 100, offset = 0 } = p;
    const all = this.rows(table).filter((row) => holds(row, query ?? ''));
    const rows = all.slice(offset, offset + limit);
    return { ...describePage({ count: rows.length, total: this.setup.noTotal ? null : all.length, limit, offset, table, query: query ?? null }),
      records: rows.map((row) => this.shown(table, row, p.fields, p.displayValue)) };
  }

  override async updateRecord(table: string, sysId: string, data: Record<string, unknown>): Promise<Record<string, unknown>> {
    this.note({ op: 'update', table, arg: sysId, data });
    Object.assign(this.record, data);
    this.setup.rule?.(this.record);
    return this.setup.answer ?? { ...this.record };
  }
}

async function call(tool: string, args: Record<string, unknown>, setup: Setup = {}) {
  const instance = new Instance(setup);
  let answer: Record<string, any> = {};
  let error: ServiceNowError | undefined;
  try { answer = await routeToolInvocation(instance.asClient(), tool, args); } catch (e) { error = e as ServiceNowError; }
  const calls = instance.calls.filter((c) => !isPrecheckRead(c));
  return { answer, error, calls, sent: calls.filter((c) => c.op === 'update').map((c) => c.data) };
}

/** A refusal before anything was written: its code, its last words, and only tools that exist. */
function refused({ error, sent }: Awaited<ReturnType<typeof call>>, code = 'INVALID_REQUEST'): string {
  expect(error?.code).toBe(code);
  expect(error?.message).toMatch(/Nothing was changed\.$/);
  expect(sent).toEqual([]);
  const tools = new Set(collectToolCatalog().map((t) => t.name));
  expect((error!.message.match(/snow_[a-z0-9_]+/g) ?? []).filter((name) => !tools.has(name)), 'tools that do not exist').toEqual([]);
  return error!.message;
}

/** Every tool that sets a state: what it has to send, and the words of its answer. `from` is the state before. */
const SETTERS = [
  { tool: 'snow_chg_change_for_approval_submit', args: { sys_id: ID }, cls: 'change_request', field: 'state', from: '-5 (New)',
    data: { state: '-4' }, did: 'Submitted', what: 'change request', to: '-4 (Assess)' },
  { tool: 'snow_chg_change_request_close', args: { sys_id: ID, close_code: 'successful', close_notes: 'done' }, cls: 'change_request', field: 'state',
    from: '0 (Review)', data: { state: '3', close_code: 'successful', close_notes: 'done' }, did: 'Closed', what: 'change request', to: '3 (Closed)' },
  { tool: 'snow_inc_incident_resolve', args: { sys_id: ID, resolution_code: 'a code', resolution_notes: 'done' }, cls: 'incident', field: 'state',
    from: '2 (In Progress)', data: { state: '6', close_code: 'a code', close_notes: 'done', resolved_at: expect.any(String) },
    did: 'Resolved', what: 'incident', to: '6 (Resolved)' },
  { tool: 'snow_inc_incident_close', args: { sys_id: ID }, cls: 'incident', field: 'state', from: '6 (Resolved)', data: { state: '7' },
    did: 'Closed', what: 'incident', to: '7 (Closed)' },
  { tool: 'snow_prb_problem_resolve', args: { sys_id: ID, root_cause: 'a cause', resolution_notes: 'a fix' }, cls: 'problem', field: 'state',
    from: '104 (Fix in Progress)',
    data: { state: '106', resolution_code: 'fixed', cause_notes: 'a cause', fix_notes: 'a fix', resolved_at: expect.any(String) },
    did: 'Resolved', what: 'problem', to: '106 (Resolved)' },
  { tool: 'snow_csm_csm_case_close', args: { sys_id: ID, resolution_notes: 'router replaced' }, cls: 'sn_customerservice_case',
    field: 'state', from: '18 (Awaiting Info)', data: { state: '3', close_notes: 'router replaced' },
    did: 'Closed', what: 'CSM case', to: '3 (Closed)' },
  { tool: 'snow_hr_hr_case_close', args: { sys_id: ID, close_notes: 'answered' }, cls: 'sn_hr_core_case', field: 'state', from: '51 (Ready)',
    data: { state: '53', close_notes: 'answered' }, did: 'Closed', what: 'HR case', to: '53 (Closed Complete)' },
  { tool: 'snow_itam_asset_retire', args: { sys_id: ID }, cls: 'alm_hardware', field: 'install_status', from: '62 (In use)',
    data: { install_status: '64' }, did: 'Retired', what: 'asset', to: '64 (Retired)' },
  { tool: 'snow_itam_asset_lifecycle_track', args: { asset_id: ID, new_stage: 'in_stock' }, cls: 'alm_hardware', field: 'install_status', from: '62 (In use)',
    data: { install_status: '61' }, did: 'Moved', what: 'asset', to: '61 (In stock)' },
  { tool: 'snow_tsk_task_complete', args: { sys_id: ID, close_notes: 'done' }, cls: 'sc_task', field: 'state', from: '2 (Work in Progress)',
    data: { state: '3', close_notes: 'done' }, did: 'Completed', what: 'task', to: '3 (Closed Complete)' },
];
const before = ({ cls, field, from }: (typeof SETTERS)[number]): Row => ({ sys_class_name: cls, type: 'normal', [field]: from.split(' ')[0]! });
const labelOf = (state: string): string => state.replace(/^\S+ \((.*)\)$/, '$1');
const CLOSE_CHANGE = SETTERS[1]!;

afterEach(() => { vi.unstubAllEnvs(); });

describe('ARC-09-C337: a tool that sets a state sends the state of that class, and says what the instance stored', () => {
  it.each(SETTERS)('$tool: $to', async (s) => {
    const { answer, sent } = await call(s.tool, s.args, { record: before(s) });
    expect(sent).toEqual([s.data]);
    expect(`${answer.summary}`).toContain(`${s.did} ${s.what} ${ID}. The instance stored ${s.to}.`);
    expect(answer[s.field]).toBe(s.to.split(' ')[0]);
  });

  it.each(SETTERS)('$tool: the instance puts it back to $from, and the answer does not say $did', async (s) => {
    const record = before(s);
    const { answer } = await call(s.tool, s.args, { record, rule: (r) => { r[s.field] = record[s.field]!; } });
    expect(`${answer.summary}`).toContain(`Not ${s.did.toLowerCase()}: ${s.what} ${ID}. The instance stored ${s.from}, not ${labelOf(s.to)}.`);
    expect(answer[s.field]).toBe(record[s.field]);
    expect(answer.action ?? 'updated').toBe('updated');
  });

  it('a state that a rule changes after the write has answered is the one that is told', async () => {
    let writes = 0;
    const { answer } = await call(CLOSE_CHANGE.tool, CLOSE_CHANGE.args, { record: before(CLOSE_CHANGE), answer: { sys_id: ID, state: '3' },
      rule: (r) => { writes += 1; r.state = '4'; } });
    expect(writes).toBe(1);
    expect(answer.summary).toBe(`Not closed: change request ${ID}. The instance stored 4 (Canceled), not Closed.`);
  });

  // In the state model before Geneva -4, -3 and -2 are "(Not used)" (state-model-activate-tasks.md), and the Table API keeps a number that no choice has.
  it('a number that the instance has no name for is no state that was reached', async () => {
    const old: Choices = { 'change_request.state': [['-5', 'Pending'], ['1', 'Open'], ['3', 'Closed']] };
    const { answer } = await call('snow_chg_change_for_approval_submit', { sys_id: ID }, { choices: old,
      record: { sys_class_name: 'change_request', state: '-5', type: 'normal' } });
    expect(answer.summary).toContain(`Not confirmed: change request ${ID}. It stored -4, which this instance has no name for.`);
    expect(answer.summary).not.toContain('Submitted');
  });

  it('a state that cannot be read back: the write is done, so nothing is thrown, and only what the write answered is said', async () => {
    const fails: Setup['fails'] = (c) => (c.op === 'get' ? 'INSUFFICIENT_PRIVILEGES' : undefined);
    const told = await call(CLOSE_CHANGE.tool, CLOSE_CHANGE.args, { record: before(CLOSE_CHANGE), fails });
    expect(told.answer.summary).toBe(`Closed change request ${ID}. The instance stored 3.`);
    const untold = await call(CLOSE_CHANGE.tool, CLOSE_CHANGE.args, { record: before(CLOSE_CHANGE), fails, answer: { sys_id: ID } });
    expect(untold.answer.summary).toBe(`Not confirmed: change request ${ID}. 3 (Closed) was sent and the instance took the write, `
      + 'but its state could not be read back (INSUFFICIENT_PRIVILEGES).');
    expect(untold.answer).not.toHaveProperty('state');
  });
});

describe('ARC-09-C337: a change is submitted from New, to the state that its type has next', () => {
  const submit = (record: Row, setup: Setup = {}) =>
    call('snow_chg_change_for_approval_submit', { sys_id: ID }, { ...setup, record: { sys_class_name: 'change_request', state: '-5', ...record } });
  const waiting = (n: number, state = 'requested'): Row[] => Array.from({ length: n }, (_, i) => (
    { sys_id: String(i).padStart(32, 'e'), sysapproval: ID, state, approver: String(i).padStart(32, 'f'), 'approver.name': `Approver ${i}` }));

  it.each([['normal', '-4 (Assess)'], ['emergency', '-3 (Authorize)'], ['standard', '-2 (Scheduled)']])('%s: %s', async (type, to) => {
    const { answer, sent } = await submit({ type });
    expect(sent).toEqual([{ state: to.split(' ')[0] }]);
    expect(answer.summary).toContain(`Submitted change request ${ID}. The instance stored ${to}.`);
  });

  it.each(['-4 (Assess)', '0 (Review)', '4 (Canceled)'])('in %s it is refused: going back to New can cancel approvals that are waiting', async (from) => {
    const message = refused(await submit({ type: 'normal', state: from.split(' ')[0]! }));
    expect(message).toContain(`is in ${from}`);
    expect(message).toMatch(/back to New can cancel approvals that are waiting/);
  });

  it('a type that no page names a next state for is refused', async () => {
    expect(refused(await submit({ type: 'expedited' }))).toContain('"expedited"');
  });

  it('says who has to approve, as a list with its own page', async () => {
    const { answer } = await submit({ type: 'normal' }, { lists: { sysapproval_approver: [...waiting(25), ...waiting(3, 'approved'), { ...waiting(1)[0]!, sysapproval: 'x' }] } });
    expect(answer.summary).toMatch(/ 25 approval\(s\) are waiting, see approvals\.$/);
    expect(answer.approvals).toHaveLength(20);
    expect(answer.approvals[0]).toEqual({ sys_id: '0'.padStart(32, 'e'), approver: 'Approver 0' });
    expect(answer.approvals_read).toMatchObject({ count: 20, total: 25, truncated: true, next_offset: 20,
      read_from: { table: 'sysapproval_approver', query: `sysapproval=${ID}^state=requested` } });
  });

  it('none is there: it says "yet", and never that none is needed', async () => {
    const { answer } = await submit({ type: 'normal' });
    expect(answer.summary).toMatch(/ No approval is waiting yet\. The instance can make them after this answer: look again with snow_cat_approvals_index, query sysapproval=c+\.$/);
    expect(answer.approvals).toEqual([]);
  });

  it('ARC-09-C383 — a standard change: it needs none, and is told as what it is', async () => {
    const { answer } = await submit({ type: 'standard' });
    expect(answer.summary).toBe(`Submitted change request ${ID}. The instance stored -2 (Scheduled). A standard change needs no approval: it is Scheduled now.`);
    // One that an instance asks for all the same is not hidden.
    const asked = await submit({ type: 'standard' }, { lists: { sysapproval_approver: waiting(1) } });
    expect(asked.answer.summary).toMatch(/ 1 approval\(s\) are waiting, see approvals\.$/);
  });

  it('approvals that cannot be read are told, and a refused sign-in ends the requests', async () => {
    const unread = await submit({ type: 'normal' }, { fails: (c) => (c.table === 'sysapproval_approver' ? 'INSUFFICIENT_PRIVILEGES' : undefined) });
    expect(unread.answer.summary).toBe(`Submitted change request ${ID}. The instance stored -4 (Assess). Its approvals could not be read (INSUFFICIENT_PRIVILEGES).`);
    const written = (earlier: RecordedCall[]): boolean => earlier.some((c) => c.op === 'update');
    const out = await submit({ type: 'normal' }, { fails: (_c, earlier) => (written(earlier) ? 'AUTHENTICATION_FAILED' : undefined) });
    expect(out.answer.summary).toBe(`Submitted change request ${ID}. The instance stored -4. Its approvals could not be read (AUTHENTICATION_FAILED).`);
    expect(out.calls.slice(out.calls.findIndex((c) => c.op === 'update') + 1)).toHaveLength(1);
  });
});

describe('ARC-09-C337: a number that no page prints is read from the instance, by its label', () => {
  const hr = (setup: Setup) => call('snow_hr_hr_case_close', { sys_id: ID, close_notes: 'answered' }, { record: { sys_class_name: 'sn_hr_core_case_payroll', state: '51' }, ...setup });
  const stage = (new_stage: string | number, setup: Setup = {}) =>
    call('snow_itam_asset_lifecycle_track', { asset_id: ID, new_stage }, { record: { sys_class_name: 'alm_hardware', install_status: '62' }, ...setup });

  it('a class takes the list of the table that it extends, and its own when it has one', async () => {
    expect((await hr({})).sent).toEqual([{ state: '53', close_notes: 'answered' }]);
    const own = await hr({ choices: { 'sn_hr_core_case_payroll.state': [['91', 'Ready'], ['93', 'Closed Complete']] } });
    expect([own.sent, own.answer.summary]).toEqual([[{ state: '93', close_notes: 'answered' }], `Closed HR case ${ID}. The instance stored 93 (Closed Complete).`]);
    // The record was found on the table of the tool, so the class extends it, also when this account may not read what extends what.
    const noParents = await hr({ fails: (c) => (c.table === 'sys_db_object' ? 'INSUFFICIENT_PRIVILEGES' : undefined) });
    expect(noParents.sent).toEqual([{ state: '53', close_notes: 'answered' }]);
  });

  it('a choice that stands there twice with one value, for two values of a field that it depends on, is one', async () => {
    const twice = await hr({ choices: { 'sn_hr_core_case.state': [['51', 'Ready'], ['53', 'Closed Complete'], ['53', 'Closed Complete']] } });
    expect(twice.sent).toEqual([{ state: '53', close_notes: 'answered' }]);
  });

  it.each<[string, Choices, string]>([
    ['no such label', { 'sn_hr_core_case.state': [['51', 'Ready'], ['55', 'Done']] }, '51 (Ready), 55 (Done)'],
    ['the label twice', { 'sn_hr_core_case.state': [['53', 'Closed Complete'], ['56', 'Closed complete']] }, '53 (Closed Complete), 56 (Closed complete)'],
  ])('%s: refused, with what the instance has and the way to pass the number', async (_what, choices, has) => {
    const message = refused(await hr({ choices }));
    expect(message).toContain('no single state "Closed Complete"');
    expect(message).toContain(has);
    expect(message).toMatch(/snow_hr_hr_case_modify, fields\.state/);
  });

  // The role personalize_choices "also" reads the choices table (c_ChoiceListSecurity.md), so an account without it may see none.
  it.each<[string, Setup, string]>([
    ['shows none, in the class and in what it extends', { choices: { 'sn_hr_core_case.state': [], 'task.state': [] } }, ': the instance shows this account none'],
    ['refuses to show them', { fails: (c) => (c.table === 'sys_choice' ? 'INSUFFICIENT_PRIVILEGES' : undefined) }, ' (INSUFFICIENT_PRIVILEGES)'],
  ])('the instance %s: it is not said that the instance has no such choice', async (_what, setup, why) => {
    expect(refused(await hr(setup))).toMatch(new RegExp('^The choices of state for sn_hr_core_case_payroll could not be read'
      + `${why.replace(/[()]/g, '\\$&')}, so it is not known which value stands for "Closed Complete"\\. .*snow_hr_hr_case_modify, fields\\.state`));
  });

  it('a choice list that this account may not read: refused, with the same way; a refused sign-in stays one', async () => {
    const failing = (code: string): Setup => ({ fails: (c) => (c.table === 'sys_choice' ? code : undefined) });
    const asked = ({ calls }: Awaited<ReturnType<typeof call>>): number => calls.filter((c) => c.table === 'sys_choice').length;
    const unread = await hr(failing('INSUFFICIENT_PRIVILEGES'));
    expect(refused(unread)).toMatch(/could not be read \(INSUFFICIENT_PRIVILEGES\).*fields\.state/);
    const out = await hr(failing('AUTHENTICATION_FAILED'));
    expect([out.error?.code, out.sent, asked(out), asked(unread)]).toEqual(['AUTHENTICATION_FAILED', [], 1, 1]);
  });

  it('an asset stage is a label of the instance or its number; disposed is a substate, and refused', async () => {
    expect((await stage('in maintenance')).sent).toEqual([{ install_status: '63' }]);
    for (const asked of ['64', 64]) {
      const number = await stage(asked);
      expect([number.sent, number.calls.filter((c) => c.table === 'sys_choice')]).toEqual([[{ install_status: '64' }], []]);
      expect(number.answer.summary).toBe(`Moved asset ${ID}. The instance stored 64 (Retired).`);
    }
    expect(refused(await stage('disposed'))).toMatch(/no single install_status "disposed".*64 \(Retired\).*new_stage/);
  });

  it('the notes of an asset are sent when there are some', async () => {
    const { sent } = await call('snow_itam_asset_lifecycle_track', { asset_id: ID, new_stage: 'retired', notes: 'broken' }, { record: { sys_class_name: 'alm_hardware' } });
    expect(sent).toEqual([{ install_status: '64', work_notes: 'broken' }]);
  });

  it('a problem is resolved with a resolution code: a fix or an accepted risk, in the value that the instance stores', async () => {
    const resolve = (more: Record<string, unknown>, setup: Setup = {}) => call('snow_prb_problem_resolve',
      { sys_id: ID, root_cause: 'a cause', resolution_notes: 'a fix', ...more }, { record: { sys_class_name: 'problem', state: '104' }, ...setup });
    expect((await resolve({ resolution_code: 'Risk Accepted' })).sent[0]).toMatchObject({ state: '106', resolution_code: 'accepted' });
    const twin = await resolve({ resolution_code: 'Duplicate' });
    expect(refused(twin)).toMatch(/"Fix Applied" or "Risk Accepted"/);
    expect(twin.calls).toEqual([]);
    expect(refused(await resolve({}, { choices: { 'problem.resolution_code': [] } }))).toMatch(/^The choices of resolution_code for problem could not be read.*"Fix Applied".*snow_prb_problem_modify/);
    const { resolution_code } = (collectToolCatalog().find((t) => t.name === 'snow_prb_problem_resolve')!.inputSchema as any).properties;
    expect(resolution_code.enum).toEqual(['Fix Applied', 'Risk Accepted']);
  });
});

describe('ARC-09-C337: a task is completed by the states of its own class', () => {
  const complete = (cls: string, setup: Setup = {}) => call('snow_tsk_task_complete', { sys_id: ID }, { record: { sys_class_name: cls, state: '2' }, ...setup });

  it.each([
    ['incident', /snow_inc_incident_resolve.*snow_inc_incident_close/], ['problem', /snow_prb_problem_resolve/], ['change_request', /snow_chg_change_request_close/],
    ['sn_customerservice_case', /snow_csm_csm_case_close/], ['sn_hr_core_case', /snow_hr_hr_case_close/],
    ['u_plant_incident', /snow_inc_incident_resolve/], ['sn_hr_core_case_payroll', /snow_hr_hr_case_close/],
    ['incident_task', /snow_tsk_task_modify/], ['problem_task', /snow_tsk_task_modify/], ['change_task', /snow_tsk_task_modify/],
  ])('%s: refused, with the tool that does it', async (cls, way) => {
    const message = refused(await complete(cls));
    expect(message).toContain(cls);
    expect(message).toMatch(way);
  });

  it('a class of the customer with a list of its own is completed by that list, or refused with it', async () => {
    const list = (...labels: string[]): Setup => ({ choices: { 'sc_task.state': labels.map((label, i) => [`${i + 30}`, label]) } });
    const { sent, answer } = await complete('sc_task', list('Started', 'Closed Complete'));
    expect([sent, answer.summary]).toEqual([[{ state: '31' }], `Completed task ${ID}. The instance stored 31 (Closed Complete).`]);
    expect(refused(await complete('sc_task', list('Started', 'Finished')))).toMatch(/30 \(Started\), 31 \(Finished\).*snow_tsk_task_modify, fields\.state/);
  });

  it('a class whose parents this account may not read, without a list of its own, is not completed on a guess', async () => {
    const message = refused(await complete('u_plant_incident', { fails: (c) => (c.table === 'sys_db_object' ? 'INSUFFICIENT_PRIVILEGES' : undefined) }));
    expect(message).toMatch(/sys_db_object/);
  });

  it('my tasks holds every active one, an incident On Hold too', async () => {
    const mine = { active: 'true', assigned_to: 'javascript:gs.getUserID()' };
    const { answer, calls } = await call('snow_tsk_my_tasks_index', {}, { lists: { task: [{ ...mine, number: 'INC1', state: '3' }, { ...mine, number: 'TASK1', state: '1' },
      { ...mine, number: 'TASK2', state: '3', active: 'false' }] } });
    expect(answer.tasks.map((t: Row) => t.number)).toEqual(['INC1', 'TASK1']);
    expect(calls.map((c) => c.arg)).toEqual(['active=true^assigned_to=javascript:gs.getUserID()']);
  });
});

describe('ARC-09-C337: the word of a list filter is a state of that class, or it is refused', () => {
  const list = (tool: string, state: string | number) => call(tool, { state, ...(tool === 'snow_hr_hr_tasks_index' ? { hr_case_sysid: ID } : {}) });

  it.each([
    ['snow_chg_change_requests_index', 'open', 'active=true'], ['snow_chg_change_requests_index', 'assess', 'state=-4'],
    ['snow_chg_change_requests_index', 'review', 'state=0'], ['snow_chg_change_requests_index', 'closed', 'state=3'],
    ['snow_chg_change_requests_index', 'Canceled', 'state=4'], ['snow_chg_change_requests_index', 0, 'state=0'],
    ['snow_csm_csm_cases_index', 'open', 'active=true'], ['snow_csm_csm_cases_index', 'awaiting info', 'state=18'],
    ['snow_csm_csm_cases_index', 'resolved', 'state=6'], ['snow_csm_csm_cases_index', 'closed', 'state=3'],
    ['snow_hr_hr_cases_index', 'open', 'active=true'], ['snow_hr_hr_cases_index', 'closed', 'active=false'],
    ['snow_hr_hr_tasks_index', 'open', `parent=${ID}^active=true`], ['snow_hr_hr_tasks_index', 'closed', `parent=${ID}^active=false`],
  ])('%s: %s is %s', async (tool, word, query) => {
    const { calls } = await list(tool, word);
    expect(calls.map((c) => c.arg)).toEqual([query]);
  });

  it.each([
    ['snow_chg_change_requests_index', 'requested', /pass new, assess, .*canceled, open or the number/], ['snow_csm_csm_cases_index', 'in progress', /awaiting_info/],
    ['snow_hr_hr_cases_index', 'work_in_progress', /pass open, closed or the number/], ['snow_hr_hr_tasks_index', 'ready', /snow_core_records_query on sn_hr_core_task/],
  ])('%s: %s is refused before anything is asked, and a number passes', async (tool, word, says) => {
    const { error, calls } = await list(tool, word);
    expect([error?.code, calls]).toEqual(['INVALID_REQUEST', []]);
    expect(error?.message).toMatch(says);
    // Only a list that has the argument `query` may send its caller there.
    expect(/in query/.test(error!.message)).toBe(tool !== 'snow_hr_hr_tasks_index');
    expect((await list(tool, '-5')).calls.map((c) => c.arg)[0]).toMatch(/(^|\^)state=-5$/);
  });

  it('the tools say so before they are called', () => {
    const said = (name: string, argument: string): string =>
      (collectToolCatalog().find((t) => t.name === name)!.inputSchema as any).properties[argument].description;
    expect(said('snow_chg_change_requests_index', 'state')).toMatch(/new, assess, authorize, scheduled, implement, review, closed, canceled/);
    expect(said('snow_csm_csm_cases_index', 'state')).toMatch(/awaiting_info.*active=true.*10/);
    for (const tool of ['snow_hr_hr_cases_index', 'snow_hr_hr_tasks_index']) expect(said(tool, 'state')).toMatch(/open.*closed.*number/);
    expect(said('snow_itam_asset_lifecycle_track', 'new_stage')).not.toContain('disposed');
    // Two pages print other numbers for one risk (change-management-api.md:2922-2930 and :831), so the tool names none.
    expect(said('snow_chg_change_request_add', 'risk')).not.toMatch(/=\s*(High|Medium|Low)/);
  });
});

describe('ARC-09-C337: the risk of similar changes is read, not made up', () => {
  const predict = (args: Record<string, unknown>, ...risks: Array<[risk: string, more?: Row]>) => call('snow_ml_change_risk_predict', args,
    { lists: { change_request: risks.map(([risk, more]) => ({ sys_class_name: 'change_request', type: 'normal', category: 'Network', state: '3', risk, ...more })) } });

  it('no similar change: unknown, and never low', async () => {
    const { answer } = await predict({ type: 'emergency' }, ['2'], ['4']);
    expect(answer).toMatchObject({ total_similar_changes: 0, predicted_risk: 'unknown', risks_met: [] });
  });

  it('a category that nobody gave does not narrow the list, and a canceled change is not counted', async () => {
    const all = await predict({}, ['4'], ['4', { category: 'Software' }], ['2', { state: '4' }]);
    expect(all.answer).toMatchObject({ total_similar_changes: 2, predicted_risk: 'Low' });
    expect((await predict({ category: 'Software' }, ['2'], ['4', { category: 'Software' }])).answer).toMatchObject({ total_similar_changes: 1, predicted_risk: 'Low' });
  });

  it('counts what the instance has and reads the newest 100, and says so', async () => {
    const { answer, calls } = await predict({}, ...Array.from({ length: 130 }, (): [string] => ['4']));
    expect(answer).toMatchObject({ total_similar_changes: 130, rows_read: { count: 100, total: 130, truncated: true }, risks_met: [{ label: 'Low', changes: 100 }] });
    expect(calls.map((c) => [c.table, c.orderBy])).toEqual([['change_request', '-sys_created_on']]);
    expect(collectToolCatalog().find((t) => t.name === 'snow_ml_change_risk_predict')!.description).toMatch(/newest 100/);
  });

  it('an instance that does not tell how many there are: null, and not the length of the page', async () => {
    const { answer } = await call('snow_ml_change_risk_predict', {}, { noTotal: true,
      lists: { change_request: [{ sys_class_name: 'change_request', type: 'normal', state: '3', risk: '4' }] } });
    expect(answer).toMatchObject({ total_similar_changes: null, predicted_risk: 'Low' });
  });

  it('gives the labels and the numbers of the instance with their count, and no rate of a number that the pages do not agree on', async () => {
    const { answer } = await predict({}, ['4'], ['2'], ['2'], ['']);
    expect(answer.risks_met).toEqual([{ value: '2', label: 'High', changes: 2 }, { value: '4', label: 'Low', changes: 1 }]);
    expect(answer).toMatchObject({ total_similar_changes: 4, predicted_risk: 'High' });
    expect(answer).not.toHaveProperty('high_risk_rate');
    expect((await predict({}, ['4'], ['2'])).answer.predicted_risk).toBe('Low or High');
    expect((await predict({}, [''], [''])).answer.predicted_risk).toBe('unknown');
  });
});

it('ARC-09-C337: a catalog UI policy of an item applies to `item`', async () => {
  const { calls } = await call('snow_cat_catalog_ui_policy_add', { cat_item_id: ID, short_description: 'hide it' });
  expect(calls.filter((c) => c.op === 'create').map((c) => [c.table, c.data?.applies_to])).toEqual([['catalog_ui_policy', 'item']]);
});
