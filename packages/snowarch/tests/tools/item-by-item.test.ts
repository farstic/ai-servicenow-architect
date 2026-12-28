// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C340 — a call that writes several records says of each what became of it.
 *
 * A merge moved the first 200 relationships of a duplicate and retired it with the other 120 on it. A list of properties lost the old values of the
 * first two when the third was refused. An error in a loop was swallowed, so a refused password was sent again for each of fifty rows.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useLicensedSession } from '../helpers/licensed-session.js';
import { ref, type SmallInstance } from '../helpers/small-instance.js';
import { runWithInstance, type InstanceRuntime } from '../../src/servicenow/context.js';
import { ServiceNowClient } from '../../src/servicenow/client.js';
import { carryWarningsOnError, describeCutsOnError, resetColumnLimits } from '../../src/servicenow/stored-values.js';
import { expandPreset } from '../../src/utils/permissions.js';
import { capResult } from '../../src/utils/result-size.js';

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
/** The code and the text of the refusal; a call that is not refused fails the case with its answer. */
async function refusal(name: string, args: Args): Promise<{ code: string; message: string }> {
  let answer: Answer;
  try { answer = await tool(name, args); } catch (e) { return e as { code: string; message: string }; }
  throw new Error(`${name} was not refused: ${JSON.stringify(answer).slice(0, 300)}`);
}
const id = (n: number): string => `${n}`.padStart(32, 'a');
const written = (table: string): Array<{ sys_id?: string; body: Args }> => (instance.written ?? []).filter((w) => w.table === table);
/** The requests to one table, by method, the server's own reads of the dictionary left out. */
const queries = (table: string): URLSearchParams[] => instance.calls.filter((u) => u.pathname.endsWith(`/${table}`) && u.searchParams.has('sysparm_query')).map((u) => u.searchParams);

beforeEach(() => {
  process.env.LOG_LEVEL = 'error';
  client = new ServiceNowClient({ instanceUrl: 'https://dummy.service-now.com', authMethod: 'basic',
    basic: { username: 'the.account', password: 'd' }, maxRetries: 0 });
  Object.assign(instance, { tables: {}, strict: false, refuses: {}, answers: {}, rule: undefined, hidden: 0, noTotal: false, unreadable: [], me: undefined, written: [] });
  instance.calls.length = 0;
  resetColumnLimits();
});

const RECONCILE = 'snow_cmdb_reconcile';
const [KEPT, DOUBLE, THIRD] = [id(1), id(2), id(3)];
const rel = (n: number, parent: string, child: string, type = id(900)): SmallInstance['tables'][string][number] =>
  ({ sys_id: id(n), parent: ref('cmdb_ci', parent), child: ref('cmdb_ci', child), type: ref('cmdb_rel_type', type) });
/** Three CIs of one name, and what hangs on them. */
const cmdb = (...links: SmallInstance['tables'][string]): SmallInstance['tables'] => ({
  cmdb_ci: [KEPT, DOUBLE, THIRD].map((sys_id) => ({ sys_id, name: 'srv-01', sys_class_name: 'cmdb_ci_server', operational_status: '1', install_status: '1',
    sys_updated_on: '2020-01-01 00:00:00' })),
  cmdb_rel_ci: [rel(990, id(991), id(992)), ...links],
});
const merge = (targets: string[], dry_run = false): Args => ({ action: 'merge_duplicates', targets, dry_run });
const value = (v: unknown): unknown => (typeof v === 'object' ? (v as { value: string }).value : v);
const linksOf = (ci: string): string[] => instance.tables.cmdb_rel_ci!.filter((r) => value(r.parent) === ci || value(r.child) === ci).map((r) => String(r.sys_id));
const stateOf = (ci: string): unknown => instance.tables.cmdb_ci!.find((r) => r.sys_id === ci)!.operational_status;

describe('ARC-09-C340 — snow_cmdb_reconcile, merge_duplicates', () => {
  it('all relationships of a duplicate are moved, not the first two hundred, and then it is retired', async () => {
    instance.tables = cmdb(...Array.from({ length: 230 }, (_, i) => rel(1_000 + i, DOUBLE, id(5_000 + i))), rel(2_000, id(7_000), DOUBLE));
    const answer = await tool(RECONCILE, merge([KEPT, DOUBLE]));
    expect(linksOf(KEPT)).toHaveLength(231);
    expect(linksOf(DOUBLE)).toEqual([]);
    expect(stateOf(DOUBLE)).toBe('6');
    expect(answer).toMatchObject({ dry_run: false, done: 232, failed: 0, not_tried: 0 });
    expect(answer.summary).toBe('231 of 231 relationship(s) moved, 1 of 1 CI(s) retired.');
    expect(answer.results.map((r: Answer) => [r.sys_id, r.action, r.status])).toEqual([[KEPT, 'keep', 'completed'], [DOUBLE, 'retire', 'completed']]);
  });

  it('the link between the two is not turned into one of the survivor with itself: it stays, and is named', async () => {
    instance.tables = cmdb(rel(10, KEPT, DOUBLE), rel(11, DOUBLE, id(500)));
    const answer = await tool(RECONCILE, merge([KEPT, DOUBLE]));
    expect(written('cmdb_rel_ci').map((w) => w.sys_id)).toEqual([id(11)]);
    expect(answer.results[1].stay_on_it).toEqual([{ sys_id: id(10), why: 'it links two of the merged CIs' }]);
  });

  it('a relationship that the survivor has already is not made twice, whether it had it before or got it in this call', async () => {
    instance.tables = cmdb(rel(10, KEPT, id(500)), rel(11, DOUBLE, id(500)), rel(12, DOUBLE, id(501)), rel(13, THIRD, id(501)), rel(14, THIRD, id(501), id(901)));
    const answer = await tool(RECONCILE, merge([KEPT, DOUBLE, THIRD]));
    expect(written('cmdb_rel_ci').map((w) => w.sys_id)).toEqual([id(12), id(14)]);
    expect(answer.results.slice(1).map((r: Answer) => r.stay_on_it)).toEqual([
      [{ sys_id: id(11), why: 'the survivor has the same one' }], [{ sys_id: id(13), why: 'the survivor has the same one' }]]);
  });

  it('one that is refused: the others go on, and the duplicate is not retired with it', async () => {
    instance.tables = cmdb(rel(10, DOUBLE, id(500)), rel(11, DOUBLE, id(501)), rel(12, DOUBLE, id(502)), rel(13, THIRD, id(503)));
    instance.refuses = { [`PATCH /api/now/table/cmdb_rel_ci/${id(11)}`]: 403 };
    const answer = await tool(RECONCILE, merge([KEPT, DOUBLE, THIRD]));
    expect([stateOf(DOUBLE), stateOf(THIRD)]).toEqual(['1', '6']);
    expect(answer.results[1]).toMatchObject({ sys_id: DOUBLE, status: 'not retired', moved: 2, not_moved: [{ sys_id: id(11), status: 'failed', code: 'INSUFFICIENT_PRIVILEGES' }] });
    expect(answer).toMatchObject({ done: 4, failed: 1, not_tried: 0 });
    expect(answer.warnings).toEqual([{ code: 'INSUFFICIENT_PRIVILEGES', count: 1, message: expect.stringContaining(`relationship ${id(11)}`) }]);
    expect(answer.summary).toBe(`3 of 4 relationship(s) moved, 1 of 2 CI(s) retired. Failed (1): relationship ${id(11)}.`);
  });

  it('a refused sign-in ends it: nothing is sent after it, and what was not tried is counted', async () => {
    instance.tables = cmdb(rel(10, DOUBLE, id(500)), rel(11, DOUBLE, id(501)), rel(12, DOUBLE, id(502)), rel(13, THIRD, id(503)));
    instance.refuses = { [`PATCH /api/now/table/cmdb_rel_ci/${id(11)}`]: 401 };
    const answer = await tool(RECONCILE, merge([KEPT, DOUBLE, THIRD]));
    const last = instance.calls.map((u) => u.pathname.endsWith(id(11))).lastIndexOf(true);
    expect(instance.calls.slice(last + 1).map(String)).toEqual([]);
    expect(answer).toMatchObject({ done: 1, failed: 1, not_tried: 2 });
    expect(answer.warnings[0].code).toBe('AUTHENTICATION_FAILED');
    expect([stateOf(DOUBLE), stateOf(THIRD)]).toEqual(['1', '1']);
  });

  it('no answer: it is not known whether that one was moved, and nothing more is sent', async () => {
    instance.tables = cmdb(rel(10, DOUBLE, id(500)), rel(11, DOUBLE, id(501)), rel(12, DOUBLE, id(502)));
    instance.refuses = { [`PATCH /api/now/table/cmdb_rel_ci/${id(11)}`]: 0 };
    const answer = await tool(RECONCILE, merge([KEPT, DOUBLE]));
    expect(answer).toMatchObject({ done: 1, failed: 0, not_known: 1, not_tried: 1 });
    expect(answer.summary).toContain(`NOT KNOWN (1): relationship ${id(11)}. Read them before you send them again: they may have been done.`);
  });

  it.each([['the survivor', [id(77), DOUBLE], id(77)], ['a duplicate', [KEPT, DOUBLE, id(77)], id(77)]])('%s that is not there is refused before the first write', async (_what, targets, who) => {
    instance.tables = cmdb(rel(10, DOUBLE, id(500)));
    const { code, message } = await refusal(RECONCILE, merge(targets));
    expect([code, message]).toEqual(['NOT_FOUND', `No CI that this account can see has the sys_id ${who}. Nothing was written.`]);
    expect(instance.written).toEqual([]);
  });

  it('relationships that are counted and not shown: they would stay behind on a retired CI, so it is refused', async () => {
    instance.tables = cmdb(rel(10, DOUBLE, id(500)), rel(11, DOUBLE, id(501)));
    instance.hidden = { cmdb_rel_ci: 1 };
    const { code, message } = await refusal(RECONCILE, merge([KEPT, DOUBLE]));
    expect(code).toBe('INSUFFICIENT_PRIVILEGES');
    expect(message).toContain('counts 2 relationships and shows this account 1');
    expect(instance.written).toEqual([]);
  });

  it('more than five hundred are the work of the wizard of the instance, and the message says so', async () => {
    instance.tables = cmdb(...Array.from({ length: 501 }, (_, i) => rel(1_000 + i, DOUBLE, id(5_000 + i))));
    const { code, message } = await refusal(RECONCILE, merge([KEPT, DOUBLE]));
    expect(code).toBe('INVALID_REQUEST');
    expect(message).toMatch(/501 relationships are more than the 500 .*Duplicate CI Remediator.*Nothing was written\.$/);
    expect(instance.written).toEqual([]);
  });

  it('a retired CI is no survivor: refused, in the dry run too, with those that are in use', async () => {
    instance.tables = cmdb(rel(10, DOUBLE, id(500)));
    instance.tables.cmdb_ci![0]!.operational_status = '6';
    for (const dry of [true, false]) {
      const { code, message } = await refusal(RECONCILE, merge([KEPT, DOUBLE], dry));
      expect(code).toBe('INVALID_REQUEST');
      expect(message).toContain(`${KEPT} is retired`);
      expect(message).toContain(`Not retired: ${DOUBLE}`);
    }
    expect(instance.written).toEqual([]);
    expect((await tool(RECONCILE, merge([DOUBLE, KEPT], true))).results[1]).toMatchObject({ sys_id: KEPT, was_retired_already: true });
  });

  it('a rule that keeps the relationship where it was: it was not moved, and the duplicate is not retired', async () => {
    instance.tables = cmdb(rel(10, DOUBLE, id(500)), rel(11, DOUBLE, id(501)));
    instance.rule = (table, record) => { if (table === 'cmdb_rel_ci' && record.sys_id === id(11)) record.parent = ref('cmdb_ci', DOUBLE); };
    const answer = await tool(RECONCILE, merge([KEPT, DOUBLE]));
    expect(answer.results[1]).toMatchObject({ status: 'not retired', moved: 1, not_moved: [{ sys_id: id(11), code: 'VALUE_NOT_AS_SENT' }] });
    expect(answer.warnings).toMatchObject([{ code: 'VALUE_NOT_AS_SENT', count: 1, table: 'cmdb_rel_ci', field: 'parent' }]);
    expect(stateOf(DOUBLE)).toBe('1');
  });

  it('the dry run reads and counts the same, and writes nothing', async () => {
    const links = [rel(10, KEPT, DOUBLE), rel(11, DOUBLE, id(500)), rel(12, id(501), DOUBLE)];
    instance.tables = cmdb(...links);
    const dry = await tool(RECONCILE, merge([KEPT, DOUBLE], true));
    expect(instance.written).toEqual([]);
    expect(dry.summary).toBe('Nothing was written. 2 relationship(s) would be moved and 1 CI(s) retired, each with a request of its own.');
    expect(dry.results[1]).toMatchObject({ sys_id: DOUBLE, status: 'dry_run', relationships: 3, to_move: 2, stay_on_it: [{ sys_id: id(10) }] });
    // What is refused is refused in the dry run too.
    expect((await refusal(RECONCILE, merge([KEPT, id(77)], true))).code).toBe('NOT_FOUND');
  });
});

describe('ARC-09-C340 — snow_cmdb_reconcile, the CIs one by one', () => {
  const retire = (more: Args = {}): Args => ({ action: 'retire_stale', targets: [KEPT, DOUBLE, THIRD], dry_run: false, ...more });
  beforeEach(() => { instance.tables = cmdb(); });

  it.each(['retire_stale', 'remove_orphans'])('%s: one that is refused does not hide what was done with the others', async (action) => {
    instance.refuses = { [`PATCH /api/now/table/cmdb_ci/${DOUBLE}`]: 403 };
    const answer = await tool(RECONCILE, retire({ action }));
    expect(answer.results.map((r: Answer) => r.status)).toEqual(['completed', 'failed', 'completed']);
    expect(answer).toMatchObject({ done: 2, failed: 1, summary: `2 of 3 CI(s) retired. Failed (1): CI ${DOUBLE}.` });
  });

  it('all of them refused is the error of the instance, with its code, and nothing is told as done', async () => {
    instance.refuses = { 'PATCH /api/now/table/cmdb_ci/': 403 };
    const { code, message } = await refusal(RECONCILE, retire());
    expect(code).toBe('INSUFFICIENT_PRIVILEGES');
    expect(message).toMatch(/ Failed \(3\): .*Nothing was written\.$/);
  });

  it('a refused sign-in is sent once', async () => {
    instance.refuses = { 'PATCH /api/now/table/cmdb_ci/': 401 };
    const { code, message } = await refusal(RECONCILE, retire());
    expect(code).toBe('AUTHENTICATION_FAILED');
    expect(message).toContain('Not tried (2)');
    expect(instance.calls.filter((u) => /\/cmdb_ci\/a/.test(u.pathname))).toHaveLength(1);
  });

  it('a rule that puts the state back: the CI is not told as retired', async () => {
    instance.rule = (table, record) => { if (table === 'cmdb_ci' && record.sys_id === DOUBLE) record.operational_status = '1'; };
    const answer = await tool(RECONCILE, retire());
    expect(answer.results[1]).toMatchObject({ sys_id: DOUBLE, status: 'failed', code: 'VALUE_NOT_AS_SENT' });
    expect(answer.results[1].error).toContain('kept operational_status=1');
    expect(answer.done).toBe(2);
    // Told once: the check behind every write finds the same field.
    expect(answer.warnings).toEqual([{ code: 'VALUE_NOT_AS_SENT', count: 1, table: 'cmdb_ci', field: 'operational_status', message: expect.stringContaining('is not retired') }]);
  });

  it('the only target, whose state a rule puts back: the error tells it, and no note tells it a second time', async () => {
    instance.rule = (table, record) => { if (table === 'cmdb_ci' && record.sys_id === DOUBLE) record.operational_status = '1'; };
    const error = await refusal(RECONCILE, retire({ targets: [DOUBLE] }));
    expect(error).toMatchObject({ code: 'VALUE_NOT_AS_SENT', message: expect.stringContaining('is not retired') });
    expect(describeCutsOnError(error)).toBe('');
    // Another field, and a cut of the same one, are still told.
    const warning = { code: 'VALUE_NOT_AS_SENT', table: 'cmdb_ci', field: 'name', sys_id: DOUBLE };
    carryWarningsOnError(error, [warning, { ...warning, code: 'VALUE_TRUNCATED', field: 'operational_status', sent_length: 9, stored_length: 1 }] as never);
    expect(describeCutsOnError(error)).toMatch(/cmdb_ci\.operational_status .*9 characters sent, 1 stored.*cmdb_ci\.name/s);
  });

  it('a target that is no sys_id, and one that nobody has, are refused before the first write', async () => {
    expect((await refusal(RECONCILE, retire({ targets: [KEPT, 'srv-01'] }))).message).toBe('targets takes sys_ids (got "srv-01"). Nothing was written.');
    expect((await refusal(RECONCILE, retire({ targets: [KEPT, id(77)] }))).code).toBe('NOT_FOUND');
    expect(instance.written).toEqual([]);
  });

  it('remove_orphans leaves a CI that has a relationship, and says how many', async () => {
    instance.tables = cmdb(rel(10, DOUBLE, id(500)), rel(11, id(501), DOUBLE));
    for (const dry_run of [true, false]) {
      const answer = await tool(RECONCILE, retire({ action: 'remove_orphans', dry_run }));
      expect(answer.results.map((r: Answer) => r.status)).toEqual(dry_run ? ['dry_run', 'skipped', 'dry_run'] : ['completed', 'skipped', 'completed']);
      expect(answer.results[1].detail).toBe('It is no orphan: it has 2 relationship(s).');
      expect(answer).toMatchObject({ done: 2, skipped: 1, summary: expect.stringContaining(`Skipped (1): CI ${DOUBLE}.`) });
    }
    expect(stateOf(DOUBLE)).toBe('1');
  });

  it('retire_stale leaves a CI that was updated since, or is not operational, with what speaks against it', async () => {
    const [, fresh, broken] = instance.tables.cmdb_ci!;
    fresh!.sys_updated_on = new Date(Date.now() - 100 * 86_400_000).toISOString().slice(0, 19).replace('T', ' ');
    broken!.operational_status = '2';
    const answer = await tool(RECONCILE, retire({ days_threshold: 200 }));
    expect(answer.results.map((r: Answer) => r.status)).toEqual(['completed', 'skipped', 'skipped']);
    expect(answer.results[1].detail).toContain(`updated on ${fresh!.sys_updated_on}`);
    expect(answer.results[2].detail).toContain('operational_status=2');
    // Ninety days are what the list takes, too.
    expect((await tool(RECONCILE, retire({ targets: [DOUBLE] }))).done).toBe(1);
  });

  it.each(['retire_stale', 'remove_orphans'])('%s: one that is retired already is skipped, and all of them skipped is no error', async (action) => {
    for (const ci of instance.tables.cmdb_ci!) ci.operational_status = '6';
    const answer = await tool(RECONCILE, retire({ action }));
    expect(answer).toMatchObject({ done: 0, skipped: 3 });
    expect(answer.results[0].detail).toBe('It is retired already.');
    expect(instance.written).toEqual([]);
  });

  it('(control) a target that is there twice is one', async () => {
    expect((await tool(RECONCILE, retire({ targets: [KEPT, KEPT.toUpperCase()] }))).results).toHaveLength(1);
  });
});

const BULK = 'snow_cfg_set_properties_bulk';
const IMPORT = 'snow_cfg_properties_import';
const EXPORT = 'snow_cfg_properties_export';
const property = (n: number, name: string, held: string): Record<string, string> => ({ sys_id: id(n), name, value: held, type: 'string', description: '' });
const PROPERTIES = (): SmallInstance['tables'] => ({
  sys_properties: [property(1, 'glide.ui.session_timeout', '30'), property(2, 'x_acme.url', 'https://old.example.com'), property(3, 'x_acme.locked', 'a'), property(4, 'x_acme.last', 'b')],
});
const NEW = { 'glide.ui.session_timeout': '60', 'x_acme.url': 'https://new.example.com', 'x_acme.locked': 'c', 'x_acme.last': 'd', 'x_acme.fresh': 'e' };
const asItems = (map: Args): Args => ({ properties: Object.entries(map).map(([name, v]) => ({ name, value: v })) });
/** Both tools write a list of properties: the one takes items, the other a map. */
const BOTH: Array<[string, (map: Args) => Args, string]> = [[BULK, asItems, 'results'], [IMPORT, (properties) => ({ properties }), 'changes']];

describe('ARC-09-C340 — several properties in one call', () => {
  beforeEach(() => { instance.tables = PROPERTIES(); });

  it.each(BOTH)('%s: the third is refused: the answer has the values that the first two had, and nothing is written after it', async (name, args, rows) => {
    instance.refuses = { [`PATCH /api/now/table/sys_properties/${id(3)}`]: 403 };
    const answer = await tool(name, args(NEW));
    expect(answer[rows].map((r: Answer) => [r.name, r.status, r.previous_value])).toEqual([
      ['glide.ui.session_timeout', 'done', '30'], ['x_acme.url', 'done', 'https://old.example.com'], ['x_acme.locked', 'failed', 'a'],
      ['x_acme.last', 'not tried', 'b'], ['x_acme.fresh', 'not tried', undefined]]);
    expect(answer).toMatchObject({ done: 2, failed: 1, not_tried: 2 });
    expect(answer.summary).toBe('2 of 5 properties written. Failed (1): x_acme.locked. Not tried (2): x_acme.last, x_acme.fresh.');
    expect(answer.warnings).toEqual([expect.objectContaining({ code: 'INSUFFICIENT_PRIVILEGES', count: 1 })]);
    expect(written('sys_properties')).toHaveLength(2);
  });

  it.each(BOTH)('(control) %s: all of them are written, the new one too', async (name, args, rows) => {
    const answer = await tool(name, args(NEW));
    expect(Object.fromEntries(instance.tables.sys_properties!.map((p) => [p.name, p.value]))).toEqual(NEW);
    expect(answer[rows].map((r: Answer) => r.action.replace(/e?d$/, 'e'))).toEqual(['update', 'update', 'update', 'update', 'create']);
    expect(answer).toMatchObject({ done: 5, failed: 0, not_tried: 0 });
    expect(answer.warnings).toBeUndefined();
  });

  it.each(BOTH)('%s: the first is refused: that is the error, and what was not tried is named', async (name, args) => {
    instance.refuses = { 'PATCH /api/now/table/sys_properties/': 403 };
    const { code, message } = await refusal(name, args(NEW));
    expect(code).toBe('INSUFFICIENT_PRIVILEGES');
    expect(message).toMatch(/Failed \(1\): glide\.ui\.session_timeout\. Not tried \(4\): .* Nothing was written\.$/);
  });

  it.each<[string, Args[], string]>([
    ['no name', [{ name: 'x_acme.url', value: '1' }, { value: '2' }], 'item 2 has no name'],
    ['an empty name', [{ name: ' ', value: '2' }], 'item 1 has no name'],
    ['null', [{ name: 'x_acme.url', value: null }], 'the value of "x_acme.url" is null'],
    ['an object', [{ name: 'x_acme.url', value: { a: 1 } }], 'the value of "x_acme.url" is an object'],
    ['no value', [{ name: 'x_acme.url' }], 'the value of "x_acme.url" is missing'],
    ['one name twice', [{ name: 'x_acme.url', value: '1' }, { name: 'X_acme.url', value: '2' }], '"X_acme.url" is there twice'],
    ['a name with ^', [{ name: 'x_acme.url^active=true', value: '1' }], '"x_acme.url^active=true" cannot be looked up'],
  ])('%s is refused before anything is sent', async (_what, properties, why) => {
    const { code, message } = await refusal(BULK, { properties: [{ name: 'x_acme.last', value: 'z' }, ...properties].slice(properties.length > 1 ? 1 : 0) });
    expect(code).toBe('INVALID_REQUEST');
    expect(message).toContain(why.replace('item 1', 'item 2'));
    expect(instance.calls).toEqual([]);
  });

  it.each([['null', null, 'is null'], ['a list', ['a'], 'is a list']])('%s in the map of the import was stored as a text; it is refused', async (_what, bad, why) => {
    const { message } = await refusal(IMPORT, { properties: { 'x_acme.last': 'z', 'x_acme.url': bad } });
    expect(message).toContain(`the value of "x_acme.url" ${why}`);
    expect(instance.calls).toEqual([]);
  });

  it.each(BOTH)('%s: a property that the instance counts and does not show is not created a second time', async (name, args) => {
    instance.hidden = 1;
    const { code, message } = await refusal(name, args({ 'x_acme.url': 'x', 'x_acme.last': 'y' }));
    expect(code).toBe('INSUFFICIENT_PRIVILEGES');
    expect(message).toMatch(/counts 2 of these properties and shows this account 1\. At least one of x_acme\.url is there/);
    expect(instance.written).toEqual([]);
  });

  it('two properties with one name: it is not known which one is meant', async () => {
    instance.tables.sys_properties!.push(property(9, 'x_acme.url', 'https://second.example.com'));
    expect((await refusal(BULK, asItems({ 'x_acme.url': 'x' }))).message).toBe('There are two properties called "x_acme.url", so it is not known which one is meant. Nothing was written.');
  });

  it('the dry run of the import tells the same, and writes nothing', async () => {
    const answer = await tool(IMPORT, { properties: NEW, dry_run: true });
    expect(answer).toMatchObject({ dry_run: true, count: 5, summary: 'Nothing was written. 4 would be updated and 1 created.' });
    expect(answer.changes[1]).toEqual({ name: 'x_acme.url', action: 'update', previous_value: 'https://old.example.com', new_value: 'https://new.example.com' });
    expect(instance.written).toEqual([]);
  });
});

describe('ARC-09-C340 — the export of properties', () => {
  const many = (n: number): SmallInstance['tables'] => ({ sys_properties: Array.from({ length: n }, (_, i) => property(i + 1, `x_acme.p${String(n - i).padStart(4, '0')}`, `${n - i}`)) });

  it('a whole export is in the order of the names and goes back in', async () => {
    instance.tables = many(3);
    const answer = await tool(EXPORT);
    expect(answer).toMatchObject({ whole: true, total: 3, properties: { 'x_acme.p0001': '1', 'x_acme.p0002': '2', 'x_acme.p0003': '3' } });
    expect(Object.keys(answer.properties)).toEqual(['x_acme.p0001', 'x_acme.p0002', 'x_acme.p0003']);
    expect((await tool(IMPORT, { properties: answer.properties, dry_run: true })).count).toBe(3);
  });

  it('a cut export says so, also in the map, and the import refuses it, the dry run too', async () => {
    instance.tables = many(502);
    const answer = await tool(EXPORT);
    expect(answer).toMatchObject({ whole: false, total: 502, truncated: true });
    expect(answer.properties['(cut export)']).toBe('the first 500 of 502 by name');
    for (const dry_run of [true, false]) {
      const { code, message } = await refusal(IMPORT, { properties: answer.properties, dry_run });
      expect(code).toBe('INVALID_REQUEST');
      expect(message).toBe('This is a cut export (the first 500 of 502 by name): export again with a narrower query, and import that. Nothing was written.');
    }
    expect(instance.written).toEqual([]);
  });

  it('a full page without a total is taken for a cut one', async () => {
    instance.tables = many(500);
    instance.noTotal = true;
    expect((await tool(EXPORT)).properties['(cut export)']).toBe('the first 500 by name');
  });
});

/** Categories as the instance has them: two tables beside `sys_properties`, whose columns only its dictionary tells. */
const CATEGORIES = (): SmallInstance['tables'] => ({
  ...PROPERTIES(),
  sys_properties_category: [{ sys_id: id(21), name: 'Email', title: 'Email' }, { sys_id: id(22), name: 'Security', title: 'Security' }, { sys_id: id(23), name: 'Empty', title: '' }],
  sys_properties_category_m2m: [
    { sys_id: id(31), u_prop: ref('sys_properties', id(2)), u_cat: ref('sys_properties_category', id(21)) },
    { sys_id: id(32), u_prop: ref('sys_properties', id(4)), u_cat: ref('sys_properties_category', id(21)) },
    { sys_id: id(33), u_prop: ref('sys_properties', id(1)), u_cat: ref('sys_properties_category', id(22)) },
  ],
  sys_dictionary: [
    { sys_id: id(41), name: 'sys_properties_category_m2m', element: 'u_prop', internal_type: 'reference', reference: ref('sys_db_object', 'sys_properties') },
    { sys_id: id(42), name: 'sys_properties_category_m2m', element: 'u_cat', internal_type: 'reference', reference: ref('sys_db_object', 'sys_properties_category') },
  ],
});

describe('ARC-09-C340 — a property has no column for its category', () => {
  beforeEach(() => { instance.tables = CATEGORIES(); });

  it('the export of a category holds its properties, and not every one of the instance', async () => {
    expect((await tool(EXPORT, { category: 'Email' })).properties).toEqual({ 'x_acme.last': 'b', 'x_acme.url': 'https://old.example.com' });
  });

  it('the list takes the category in every part of a filter', async () => {
    const answer = await tool('snow_cfg_system_properties_index', { category: 'Email', query: 'nameSTARTSWITHglide^NQnameSTARTSWITHx_acme.l' });
    expect(answer.properties.map((p: Answer) => p.name)).toEqual(['x_acme.last']);
  });

  it('the categories are counted by their links', async () => {
    const answer = await tool('snow_cfg_property_categories_index');
    expect(answer.categories).toEqual([{ category: 'Email', sys_id: id(21), count: 2 }, { category: 'Security', sys_id: id(22), count: 1 }, { category: 'Empty', sys_id: id(23), count: 0 }]);
    expect(answer.total_categories).toBe(3);
  });

  it.each<[string, () => void, string, RegExp]>([
    ['a category that is not there', () => {}, 'Mail', /No property category .*"Mail"/i],
    ['one without properties', () => {}, 'Empty', /^No property is linked to the category "Empty"\.$/],
    ['a dictionary that this account may not read', () => { instance.refuses = { '/sys_dictionary': 403 }; }, 'Email', /could not be read \(INSUFFICIENT_PRIVILEGES\).*pass a query/],
    ['an instance whose dictionary does not show the columns', () => { instance.tables.sys_dictionary = []; }, 'Email', /does not show which columns those are.*pass a query/],
  ])('%s is an error, and no list of other properties', async (_what, change, category, why) => {
    change();
    for (const name of [EXPORT, 'snow_cfg_system_properties_index']) expect((await refusal(name, { category })).message).toMatch(why);
    expect(queries('sys_properties')).toEqual([]);
  });
});

describe('ARC-09-C340 — a batch begins with what became of its operations', () => {
  const op = (n: number, method = 'POST'): Args => ({ id: `${n}`, method, url: '/api/now/table/incident', ...(method === 'GET' ? {} : { body: { short_description: 'x' } }) });
  const body = (v: unknown): string => Buffer.from(JSON.stringify(v)).toString('base64');
  const REFUSED = body({ error: { message: 'Operation Failed', detail: 'ACL Exception' }, status: 'failure' });
  const answers = (serviced: Args[], unserviced: string[] = []): void => {
    instance.answers = { 'POST /api/now/v1/batch': () => ({ batch_request_id: '1', serviced_requests: serviced, unserviced_requests: unserviced }) };
  };

  it('the counts and the refused ones stand in front of the answers', async () => {
    answers([{ id: '1', status_code: 201, body: body({ result: { sys_id: id(1) } }) }, { id: '2', status_code: 403, body: REFUSED }], ['3']);
    const answer = await tool('snow_fluent_request_batch', { operations: [op(1), op(2), op(3)] });
    expect(answer).toMatchObject({ total: 3, succeeded: 1, failed: [{ id: '2', status: 403, message: 'Operation Failed: ACL Exception' }], unserviced: ['3'] });
    expect(answer.summary).toBe('1 of 3 operation(s) succeeded. Failed (1): 2. NOT RUN (1): 3.');
    const keys = Object.keys(answer);
    expect(keys.at(-1)).toBe('results');
    for (const key of ['summary', 'succeeded', 'failed', 'unserviced', 'note', 'warnings']) expect(keys.indexOf(key), key).toBeLessThan(keys.indexOf('results'));
    expect(answer.warnings.map((w: Answer) => [w.code, w.count])).toEqual([['INSUFFICIENT_PRIVILEGES', 1], ['BATCH_FAILED', 1]]);
  });

  it('one that is long is cut at its end, and the refused one is still seen', async () => {
    answers([...Array.from({ length: 49 }, (_, i) => ({ id: `${i + 1}`, status_code: 201, body: body({ result: { sys_id: id(i), text: 'x'.repeat(4_000) } }) })),
      { id: '50', status_code: 403, body: REFUSED }]);
    const { text } = capResult(await tool('snow_fluent_request_batch', { operations: Array.from({ length: 50 }, (_, i) => op(i + 1)) }), 20_000);
    expect(text.length).toBeLessThanOrEqual(20_000);
    expect(text).toContain('"status": 403');
    expect(text).toContain('Failed (1): 50.');
  });

  it('a read that is refused is counted and is no warning', async () => {
    answers([{ id: '1', status_code: 404, body: body({ error: { message: 'No Record found' } }) }, { id: '2', status_code: 200, body: body({ result: [] }) }]);
    const answer = await tool('snow_fluent_request_batch', { operations: [op(1, 'GET'), op(2, 'GET')] });
    expect(answer).toMatchObject({ succeeded: 1, failed: [{ id: '1', status: 404 }] });
    expect(answer.warnings).toBeUndefined();
  });

  it('an operation that the answer does not speak of is named', async () => {
    answers([{ id: '1', status_code: 201, body: body({ result: { sys_id: id(1) } }) }]);
    const answer = await tool('snow_fluent_request_batch', { operations: [op(1), op(2)] });
    expect(answer.without_answer).toEqual(['2']);
    expect(answer.warnings).toEqual([{ code: 'REQUEST_FAILED', count: 1, message: expect.stringContaining('operation 2') }]);
  });

  it('(control) a batch that went well has no warning', async () => {
    answers([{ id: '1', status_code: 201, body: body({ result: { sys_id: id(1), short_description: 'x' } }) }]);
    const answer = await tool('snow_fluent_request_batch', { operations: [op(1)] });
    expect(answer).toMatchObject({ succeeded: 1, failed: [], unserviced: [], summary: '1 of 1 operation(s) succeeded.' });
    expect(answer.warnings).toBeUndefined();
  });

  it('a playbook stops after a batch with a refused write', async () => {
    instance.tables = { incident: [{ sys_id: id(1), number: 'INC1', short_description: 'x' }] };
    answers([{ id: '1', status_code: 403, body: REFUSED }]);
    const answer = await tool('snow_orch_playbook_exec', { dry_run: false, playbook: { name: 'p', steps: [
      { tool_name: 'snow_fluent_request_batch', args_template: { operations: [op(1)] } },
      { tool_name: 'snow_core_record_read', args_template: { table: 'incident', sys_id: id(1) } }] } });
    expect(answer.executed).toBe(1);
    expect(instance.calls.filter((u) => u.pathname.endsWith(`/incident/${id(1)}`))).toEqual([]);
  });
});

describe('ARC-09-C340 — an update set shows its newest change first', () => {
  const change = (n: number): Record<string, string> => ({ sys_id: id(100 + n), update_set: id(1), name: `sys_script_${n}`, type: 'Business Rule', action: 'INSERT_OR_UPDATE',
    sys_updated_on: `2026-12-25 10:${String(n).padStart(2, '0')}:00` });
  beforeEach(() => { instance.tables = { sys_update_set: [{ sys_id: id(1), name: 'Acme', state: 'in progress' }], sys_update_xml: Array.from({ length: 12 }, (_, n) => change(n)) }; });

  it('snow_us_update_set_preview: the change that was just written is on the first page, and offset reads on', async () => {
    const first = await tool('snow_us_update_set_preview', { sys_id: id(1), limit: 5 });
    expect(first.changes.map((c: Answer) => c.name)).toEqual([11, 10, 9, 8, 7].map((n) => `sys_script_${n}`));
    expect(first).toMatchObject({ change_count: 12, next_offset: 5 });
    const next = await tool('snow_us_update_set_preview', { sys_id: id(1), limit: 5, offset: first.next_offset });
    expect(next.changes.map((c: Answer) => c.name)).toEqual([6, 5, 4, 3, 2].map((n) => `sys_script_${n}`));
  });

  it('snow_us_update_set_export: the same order, and offset', async () => {
    const answer = await tool('snow_us_update_set_export', { sys_id: id(1), offset: 10 });
    expect(answer.changes_summary.map((c: Answer) => c.name)).toEqual(['sys_script_1', 'sys_script_0']);
  });
});

describe('ARC-09-C340 — a figure from all of them, and an error that is told', () => {
  it('snow_ml_incidents_forecast counts the incidents instead of a page of them', async () => {
    const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
    instance.tables = { incident: Array.from({ length: 1_800 }, (_, i) => ({ sys_id: id(i), sys_created_on: now, priority: '3', category: 'network' })) };
    expect(await tool('snow_ml_incidents_forecast', {})).toMatchObject({ total_incidents: 1_800, avg_daily_rate: 30, forecast_total: 210 });
  });

  it('snow_devops_devops_insights_read counts the deployments, and has no figure without a status', async () => {
    const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
    instance.tables = { sn_devops_deploy_task: Array.from({ length: 1_500 }, (_, i) => ({ sys_id: id(i), sys_created_on: now, status: i < 1_200 ? 'success' : 'failed' })) };
    expect(await tool('snow_devops_devops_insights_read', {})).toMatchObject({ total_deployments: 1_500, successful: 1_200, failed: 300, success_rate: '80%' });
    for (const row of instance.tables.sn_devops_deploy_task!) delete row.status;
    expect((await refusal('snow_devops_devops_insights_read', {})).message).toContain('ignored the field "status"');
    // The other setting of the instance answers what it cannot read with no rows: 1,500 deployments, and 0 % of each kind.
    instance.strict = true;
    expect((await refusal('snow_devops_devops_insights_read', {})).message).toContain('finds nothing with the field "status"');
    // Neither kind is no error where the column is there.
    for (const row of instance.tables.sn_devops_deploy_task!) row.status = 'running';
    expect(await tool('snow_devops_devops_insights_read', {})).toMatchObject({ total_deployments: 1_500, success_rate: '0%', failure_rate: '0%' });
  });

  it('snow_devops_devops_insights_read has no figure of one pipeline where the table does not name the pipeline', async () => {
    const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
    instance.tables = { sn_devops_deploy_task: [1, 2].map((n) => ({ sys_id: id(n), sys_created_on: now, status: 'success', pipeline: id(n) })) };
    expect(await tool('snow_devops_devops_insights_read', { pipeline_sys_id: id(1) })).toMatchObject({ total_deployments: 1 });
    // A pipeline without a deployment is no error, on either kind of instance.
    for (const strict of [false, true]) {
      instance.strict = strict;
      expect(await tool('snow_devops_devops_insights_read', { pipeline_sys_id: id(7) })).toMatchObject({ total_deployments: 0 });
    }
    instance.strict = false;
    for (const row of instance.tables.sn_devops_deploy_task!) delete row.pipeline;
    expect((await refusal('snow_devops_devops_insights_read', { pipeline_sys_id: id(1) })).message).toContain('ignored the field "pipeline"');
    // The other setting of the instance answers what it cannot read with no rows.
    instance.strict = true;
    expect((await refusal('snow_devops_devops_insights_read', { pipeline_sys_id: id(1) })).message).toContain('finds nothing with the field "pipeline"');
  });

  const TRAIN: Array<[string, Record<string, string>]> = [
    ['snow_ml_incident_classifier_train', { solution_type: 'classification' }], ['snow_ml_change_risk_train', { solution_type: 'regression' }]];
  it.each(TRAIN)('%s: what the instance refuses is an error, a refused sign-in too', async (name, more) => {
    instance.tables = { ml_solution: [{ sys_id: id(1), name: 'change risk', active: 'true', training_status: 'x', ...more }] };
    for (const [status, code] of [[401, 'AUTHENTICATION_FAILED'], [403, 'INSUFFICIENT_PRIVILEGES']] as const) {
      instance.answers = { [`POST /api/now/ml/solution/${id(1)}/train`]: () => ({ status, error: { message: 'refused' } }) };
      expect((await refusal(name, {})).code).toBe(code);
    }
    instance.answers = { [`POST /api/now/ml/solution/${id(1)}/train`]: () => ({ result: {} }) };
    expect(await tool(name, {})).toMatchObject({ action: 'training_triggered', solution: 'change risk', sys_id: id(1) });
  });

  it.each(TRAIN)('%s: no solution is an error and no answer', async (name) => {
    instance.tables = { ml_solution: [] };
    expect(await refusal(name, {})).toMatchObject({ code: 'NOT_FOUND', message: expect.stringMatching(/Nothing was started\.$/) });
  });

  it('snow_rpt_performance_analytics_read is a GET, and what the instance refuses is an error and no empty widget', async () => {
    instance.answers = { [`GET /api/now/pa/widget/${id(1)}`]: () => ({ result: { value: 7 } }) };
    expect(await tool('snow_rpt_performance_analytics_read', { widget_sys_id: id(1) })).toMatchObject({ widget_sys_id: id(1), data: { result: { value: 7 } } });
    instance.answers = { [`GET /api/now/pa/widget/${id(1)}`]: () => ({ status: 404, error: { message: 'No widget' } }) };
    expect((await refusal('snow_rpt_performance_analytics_read', { widget_sys_id: id(1) })).code).toBe('NOT_FOUND');
    expect(queries('pa_job_log')).toEqual([]);
  });
});
