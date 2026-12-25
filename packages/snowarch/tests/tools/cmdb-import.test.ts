// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C340 — `snow_deploy_cmdb_data_import` goes through identification and reconciliation, and says of each row what became of it.
 *
 * Its description said "via import set". It posted the first fifty rows into the table, one by one: a server that Discovery had found already got a
 * second CI, the rows after the fiftieth were left out, and every error was swallowed, a refused password too.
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
const IMPORT = 'snow_deploy_cmdb_data_import';
let client: ServiceNowClient;
async function load(args: Args): Promise<Answer> {
  const { routeToolInvocation } = await import('../../src/tools/index.js');
  const flags = expandPreset('full');
  const runtime: InstanceRuntime = { label: 'dummy', url: 'https://dummy.service-now.com', environment: 'pdi', preset: 'full', flags,
    effectiveFlags: flags, toolPackage: 'full', maxRecords: 100, prodWriteAck: false, client, warnings: [] };
  return runWithInstance(runtime, () => routeToolInvocation(client, IMPORT, args)) as Promise<Answer>;
}
async function refusal(args: Args): Promise<{ code: string; message: string }> {
  let answer: Answer;
  try { answer = await load(args); } catch (e) { return e as { code: string; message: string }; }
  throw new Error(`it was not refused: ${JSON.stringify(answer).slice(0, 300)}`);
}
const id = (n: number): string => `${n}`.padStart(32, 'a');

/** What was sent to the engine: the address and the body of each request. */
const sent: Array<{ path: string; source: string | null; items: Answer[] }> = [];
const ENGINE = '/api/now/identifyreconcile';
const engine = (...items: Args[]): void => {
  const answer = ({ url, body }: { url: URL; body: any }): Args => {
    sent.push({ path: url.pathname, source: url.searchParams.get('sysparm_data_source'), items: body.items });
    return { result: { items, additionalCommittedItems: [], relations: [], additionalCommittedRelations: [] } };
  };
  instance.answers = { [`POST ${ENGINE}`]: answer, [`POST ${ENGINE}/query`]: answer };
};
/** One entry of the answer, as `c_IdentifyReconcileAPI.md:1840-1925` prints it. */
const item = (index: number, operation: string, more: Args = {}): Args =>
  ({ className: 'cmdb_ci_linux_server', operation, sysId: id(index + 1), identificationAttempts: [], markers: [], inputIndices: [index], mergedPayloadIds: [], errorCount: 0, ...more });
const ROWS = [{ name: 'app-01', serial_number: 'S1' }, { name: 'app-02', serial_number: 'S2' }];
const servers = (more: Args = {}): Args => ({ table: 'cmdb_ci_linux_server', data: ROWS, data_source: 'ServiceNow', ...more });

/** The line of classes, and the choices of discovery_source. */
const WORLD = (): SmallInstance['tables'] => ({
  sys_db_object: [
    { sys_id: id(1), name: 'cmdb', super_class: '' },
    { sys_id: id(2), name: 'cmdb_ci', super_class: ref('sys_db_object', id(1)) },
    { sys_id: id(3), name: 'cmdb_ci_linux_server', super_class: ref('sys_db_object', id(2)) },
    { sys_id: id(4), name: 'x_acme_robot', super_class: ref('sys_db_object', id(2)) },
    { sys_id: id(5), name: 'cmdb_ci_outage', super_class: '' },
    { sys_id: id(6), name: 'cmn_location', super_class: '' },
  ],
  sys_choice: [['ServiceNow', 'ServiceNow'], ['Manual Entry', 'Manual Entry'], ['SG-Acme', 'Acme Connector']].map(([v, label], i) => (
    { sys_id: id(10 + i), name: 'cmdb_ci', element: 'discovery_source', language: 'en', inactive: 'false', value: v!, label: label! })),
  cmdb_ci: [{ sys_id: id(2), sys_class_name: 'cmdb_ci_linux_server' }],
  cmdb_ci_linux_server: [], x_acme_robot: [], cmdb_ci_outage: [], cmn_location: [],
});
const created = (): string[] => (instance.written ?? []).map((w) => w.table);

beforeEach(() => {
  process.env.LOG_LEVEL = 'error';
  client = new ServiceNowClient({ instanceUrl: 'https://dummy.service-now.com', authMethod: 'basic',
    basic: { username: 'the.account', password: 'd' }, maxRetries: 0 });
  Object.assign(instance, { tables: WORLD(), strict: false, refuses: {}, answers: {}, rule: undefined, hidden: 0, noTotal: false, unreadable: [], me: undefined, written: [] });
  instance.calls.length = 0;
  sent.length = 0;
  engine(item(0, 'INSERT'), item(1, 'UPDATE'));
  resetColumnLimits();
});

describe('ARC-09-C340 — rows of a class of CIs', () => {
  it('all of them go to the engine with one request and their source, and none is posted into the table', async () => {
    const answer = await load(servers());
    expect(sent).toEqual([{ path: ENGINE, source: 'ServiceNow', items: ROWS.map((values) => ({ className: 'cmdb_ci_linux_server', values,
      settings: { updateWithoutDowngrade: true, updateWithoutSwitch: true } })) }]);
    expect(created()).toEqual([]);
    expect(answer).toMatchObject({ total: 2, done: 2, failed: 0, data_source: 'ServiceNow', summary: 'Of 2 row(s): 1 created, 1 updated.' });
    expect(answer.results).toEqual([
      { row: 1, sys_id: id(1), class: 'cmdb_ci_linux_server', operation: 'INSERT', status: 'created' },
      { row: 2, sys_id: id(2), class: 'cmdb_ci_linux_server', operation: 'UPDATE', status: 'updated' }]);
  });

  it.each([
    ['NO_CHANGE', 'unchanged'], ['UPDATE_WITH_UPGRADE', 'updated, and its class changed'],
    ['UPDATE_WITH_DOWNGRADE', 'updated, and its class changed'], ['UPDATE_WITH_SWITCH', 'updated, and its class changed'],
  ])('%s is told as "%s"', async (operation, status) => {
    engine(item(0, 'INSERT'), item(1, operation));
    const answer = await load(servers());
    expect(answer.results[1]).toMatchObject({ operation, status });
    expect(answer.summary).toBe(`Of 2 row(s): 1 created, 1 ${status}.`);
  });

  it.each(['INSERT_AS_PARTIAL', 'INSERT_AS_INCOMPLETE'])('%s: the row is NOT in the CMDB, whatever the word INSERT says', async (operation) => {
    engine(item(0, 'INSERT'), item(1, operation, { sysId: 'Unknown', warnings: [{ error: 'MISSING_MATCHING_ATTRIBUTES', message: 'In payload missing minimum set of input values' }] }));
    const answer = await load(servers());
    expect(answer).toMatchObject({ done: 1, failed: 1 });
    expect(answer.results[1]).toMatchObject({ row: 2, status: 'failed', code: 'INSTANCE_REFUSED',
      error: 'It is NOT in the CMDB: the instance has put the row aside. MISSING_MATCHING_ATTRIBUTES: In payload missing minimum set of input values' });
    expect(answer.results[1].sys_id).toBeUndefined();
    expect(answer.summary).toBe('Of 2 row(s): 1 created. Failed (1): row 2.');
    expect(answer.warnings).toEqual([{ code: 'INSTANCE_REFUSED', count: 1, message: expect.stringMatching(/^row 2: It is NOT in the CMDB/) }]);
  });

  it('a CI that keeps another class than the row names: both are told, and that it was kept on purpose', async () => {
    expect((await load(servers())).other_class).toBeUndefined();
    instance.tables.cmdb_ci = [{ sys_id: id(2), sys_class_name: 'cmdb_ci_win_server' }];
    const answer = await load(servers());
    expect(answer.other_class).toEqual([{ row: 2, sys_id: id(2), asked_for: 'cmdb_ci_linux_server', class: 'cmdb_ci_win_server' }]);
    expect(answer.other_class_note).toMatch(/keeps it on purpose.*change the class on the CI itself/);
    instance.refuses = { 'GET /api/now/table/cmdb_ci?': 403 };
    expect(await load(servers())).toMatchObject({ done: 2, classes_not_checked: expect.stringContaining('INSUFFICIENT_PRIVILEGES') });
  });

  it('a row that the engine could not identify has its reason', async () => {
    engine(item(0, 'NO_CHANGE', { sysId: 'Unknown', errors: [{ error: 'IDENTIFICATION_RULE_MISSING', message: 'Identity Rule Missing for table [x]' }], errorCount: 1 }), item(1, 'INSERT'));
    const answer = await load(servers());
    expect(answer.results[0]).toMatchObject({ row: 1, status: 'failed', error: 'IDENTIFICATION_RULE_MISSING: Identity Rule Missing for table [x]' });
  });

  it('one that was done with an error beside it, and one that the answer leaves out, are not known', async () => {
    engine(item(0, 'UPDATE', { errors: [{ error: 'X', message: 'y' }], errorCount: 1 }));
    const { code, message } = await refusal(servers());
    expect(code).toBe('INSTANCE_REFUSED');
    expect(message).toContain('NOT KNOWN (2): row 1, row 2. Read them before you send them again: they may have been done.');
    expect(message).not.toContain('Nothing was written');
  });

  it('two rows that are one CI have the same one', async () => {
    engine(item(0, 'INSERT', { inputIndices: [0, 1] }));
    expect((await load(servers())).results.map((r: Answer) => [r.row, r.sys_id, r.status])).toEqual([[1, id(1), 'created'], [2, id(1), 'created']]);
  });

  it('none of them in the CMDB is an error, and no "imported"', async () => {
    engine(...[0, 1].map((i) => item(i, 'INSERT_AS_PARTIAL', { sysId: 'Unknown' })));
    const { code, message } = await refusal(servers());
    expect(code).toBe('INSTANCE_REFUSED');
    expect(message).toMatch(/Failed \(2\): row 1, row 2\. Nothing was written\.$/);
  });

  it('the dry run asks the instance what it would do, and commits nothing', async () => {
    // As the page prints a simulated answer: a CI that would be new has no sysId.
    engine(item(0, 'INSERT', { sysId: undefined }), item(1, 'INSERT_AS_PARTIAL', { sysId: 'Unknown' }));
    const answer = await load(servers({ dry_run: true }));
    expect(answer.results).toEqual([expect.objectContaining({ row: 1, status: 'would be created' }), expect.objectContaining({ row: 2, error: expect.stringMatching(/^It would NOT come into the CMDB/) })]);
    expect(sent.map((s) => s.path)).toEqual([`${ENGINE}/query`]);
    expect(answer).toMatchObject({ action: 'dry_run', processed: 0, done: 1, failed: 1 });
    expect(answer.summary).toBe('Nothing was written. This is what the instance would do. Of 2 row(s): 1 would be created. Failed (1): row 2.');
  });

  it('a refusal of the whole request is that error, sent once', async () => {
    instance.answers = { [`POST ${ENGINE}`]: () => ({ status: 401, error: { message: 'User Not Authenticated' } }) };
    expect((await refusal(servers())).code).toBe('AUTHENTICATION_FAILED');
    expect(instance.calls.filter((u) => u.pathname === ENGINE)).toHaveLength(1);
  });
});

describe('ARC-09-C340 — which tables are classes of CIs', () => {
  it('a class of its own scope is one by the line of its table', async () => {
    await load(servers({ table: 'x_acme_robot' }));
    expect(sent.map((s) => s.items[0]!.className)).toEqual(['x_acme_robot']);
  });

  it('a table that only begins like one is none: its rows are records', async () => {
    const answer = await load({ table: 'cmdb_ci_outage', data: ROWS });
    expect(sent).toEqual([]);
    expect(created()).toEqual(['cmdb_ci_outage', 'cmdb_ci_outage']);
    expect(answer).toMatchObject({ way: 'the Table API, record by record', done: 2, summary: '2 of 2 record(s) created.' });
  });

  it('where the line cannot be read, the name decides, and for another name the answer says so', async () => {
    instance.refuses = { '/sys_db_object': 403 };
    await load(servers());
    expect(sent).toHaveLength(1);
    const answer = await load({ table: 'x_acme_robot', data: ROWS });
    expect(answer.not_checked).toMatch(/^Whether x_acme_robot is a class of configuration items is not known \(/);
  });

  it('records one by one: a refused one does not hide the others, and a refused sign-in is sent once', async () => {
    instance.refuses = { 'POST /api/now/table/cmn_location': ({ name }) => (name === 'b' ? 403 : undefined) };
    const answer = await load({ table: 'cmn_location', data: [{ name: 'a' }, { name: 'b' }, { name: 'c' }] });
    expect(answer.results.map((r: Answer) => r.status)).toEqual(['created', 'failed', 'created']);
    instance.calls.length = 0;
    instance.refuses = { 'POST /api/now/table/cmn_location': 401 };
    expect((await refusal({ table: 'cmn_location', data: [{ name: 'a' }, { name: 'b' }] })).message).toContain('Not tried (1): row 2.');
    expect(instance.calls.filter((u) => u.pathname.endsWith('/cmn_location'))).toHaveLength(1);
  });
});

describe('ARC-09-C340 — what is refused before anything is sent', () => {
  it('more than fifty rows: until now the others were left out without a word', async () => {
    const { code, message } = await refusal(servers({ data: Array.from({ length: 51 }, (_, i) => ({ name: `n${i}` })) }));
    expect([code, message]).toEqual(['INVALID_REQUEST', '51 rows are more than the 50 that one call takes: send them in parts. Nothing was sent.']);
    expect(instance.calls).toEqual([]);
  });

  it('a row without a field would become a CI without a name', async () => {
    expect((await refusal(servers({ data: [ROWS[0], {}] }))).message).toBe('Without a field and its value a row says nothing: row 2. Nothing was sent.');
    expect(sent).toEqual([]);
  });

  it('no source: it is asked for, with the choices of this instance', async () => {
    const { code, message } = await refusal(servers({ data_source: undefined }));
    expect(code).toBe('INVALID_REQUEST');
    expect(message).toContain('data_source is required for a class of configuration items');
    expect(message).toContain('This instance has ServiceNow, Manual Entry, SG-Acme (Acme Connector).');
    expect(sent).toEqual([]);
  });

  it('a source that the instance does not have', async () => {
    expect((await refusal(servers({ data_source: 'Excel' }))).message).toMatch(/^"Excel" is no discovery source of this instance\. This instance has /);
    expect(sent).toEqual([]);
  });

  it.each([['its label', 'acme connector', 'SG-Acme'], ['its value', 'SG-Acme', 'SG-Acme']])('(control) a source by %s', async (_what, given, value) => {
    await load(servers({ data_source: given }));
    expect(sent[0]!.source).toBe(value);
  });

  it('choices that cannot be read decide nothing: the source is sent as it was given, and the instance says what it thinks of it', async () => {
    instance.refuses = { '/sys_choice': 403 };
    await load(servers({ data_source: 'Excel' }));
    expect(sent[0]!.source).toBe('Excel');
  });
});
