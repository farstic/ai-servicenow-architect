// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { auditCall } from '../../src/audit/line.js';
import type { ServiceNowClient } from '../../src/servicenow/client.js';
import { runWithInstance, type Flags, type InstanceRuntime } from '../../src/servicenow/context.js';
import { routeToolInvocation } from '../../src/tools/index.js';
import { ServiceNowError } from '../../src/utils/errors.js';
import { expandPreset } from '../../src/utils/permissions.js';
import { FakeRestClient } from '../helpers/fake-rest.js';
import { SESSION_LICENCE_ID, useLicensedSession } from '../helpers/licensed-session.js';
import { withPreset } from '../helpers/preset.js';
import { removeTempDir, trackTempDir } from '../helpers/server-child.js';

useLicensedSession();
withPreset('full');

/**
 * ARC-09-C342: the change record names every write, also the ones that a playbook or a batch makes.
 *
 * Before: a playbook of ten creates left one line, without a table and a sys_id, and only when it had ended; so did a
 * batch, whose line said `ok` when every item in it was refused. These run the tools through the router and read the file.
 * What the server adds, the line of the call itself, is in no-secrets.test.ts.
 */
const ID = 'a'.repeat(32);
const NEW = 'c'.repeat(32);
const MARKER = 'SECRET-PAYLOAD-MARKER';
const PLAYBOOK = 'snow_orch_playbook_exec';
const BATCH = 'snow_fluent_request_batch';
const INSTALL = 'snow_deploy_app_batch_install';

let base: string;
let trail: string;
beforeEach(() => {
  base = trackTempDir(mkdtempSync(join(tmpdir(), 'snowarch-steplines-')));
  trail = join(base, 'audit.jsonl');
  vi.stubEnv('SNOW_AUDIT_FILE', trail);
});
afterEach(() => { vi.unstubAllEnvs(); removeTempDir(base); });

const text = (): string => (existsSync(trail) ? readFileSync(trail, 'utf8') : '');
const lines = (): Array<Record<string, any>> => text().split('\n').filter(Boolean).map((l) => JSON.parse(l));
/** A whole line of the trail: `over` is what differs from a write that ended well. */
const line = (over: Record<string, unknown>) => ({
  ts: expect.stringMatching(/^\d{4}-\d\d-\d\dT/), instance: 'pdi', environment: 'pdi', gate: 'write', query: null, result: 'ok', ms: expect.any(Number),
  source: 'mcp', licence: SESSION_LICENCE_ID, ...over,
});

function runtime(): InstanceRuntime {
  const flags: Flags = expandPreset('full');
  return {
    label: 'pdi', url: 'https://dev1.service-now.com', environment: 'pdi', preset: 'full', flags, effectiveFlags: flags, toolPackage: 'full',
    maxRecords: 100, prodWriteAck: false, client: {} as InstanceRuntime['client'], warnings: [],
  };
}
async function call(tool: string, args: Record<string, unknown>, client: ServiceNowClient) {
  let result: Record<string, any> = {}; let error: unknown;
  try { result = await runWithInstance(runtime(), () => routeToolInvocation(client, tool, args)); } catch (e) { error = e; }
  return { result, error: error as ServiceNowError | undefined };
}
const run = (steps: unknown[], fake = new FakeRestClient(), more: Record<string, unknown> = {}) =>
  call(PLAYBOOK, { playbook: { name: 'p', steps }, dry_run: false, ...more }, fake.asClient());
const add = (table: string, more: Record<string, unknown> = {}, fields: unknown = { name: 'x' }) =>
  ({ tool_name: 'snow_core_record_add', args_template: { table, fields }, on_error: 'continue', ...more });

describe('ARC-09-C342: the steps of a playbook', () => {
  it('each step that writes has a line, a step that reads has none', async () => {
    await run([
      { tool_name: 'snow_core_records_query', args_template: { table: 'u_note' } },
      add('u_note'),
      { tool_name: 'snow_core_record_modify', args_template: { table: 'u_note', sys_id: '{{steps[1].result.sys_id}}', fields: { name: 'y' } } },
      { tool_name: 'snow_core_record_remove', args_template: { table: 'u_note', sys_id: ID } },
    ]);
    expect(lines()).toEqual([
      line({ tool: 'snow_core_record_add', calledBy: PLAYBOOK, table: 'u_note', sysId: 'created-u_note' }),
      line({ tool: 'snow_core_record_modify', calledBy: PLAYBOOK, table: 'u_note', sysId: 'created-u_note' }),
      line({ tool: 'snow_core_record_remove', calledBy: PLAYBOOK, table: 'u_note', sysId: ID }),
    ]);
  });

  it('a line is there when its step ends, so a run that dies half way has left it', async () => {
    let during: unknown[] = [];
    class Second extends FakeRestClient {
      override async createRecord(table: string, data: Record<string, unknown>) {
        if (table === 'u_second') during = lines().map((l) => l.table);
        return super.createRecord(table, data);
      }
    }
    await run([add('u_first'), add('u_second')], new Second());
    expect(during).toEqual(['u_first']);
  });

  it.each<[string, unknown, string]>([
    ['refused by the instance', new ServiceNowError('User Not Authorized', 'INSUFFICIENT_PRIVILEGES'), 'INSUFFICIENT_PRIVILEGES'],
    ['refused at the sign-in', new ServiceNowError('User Not Authenticated', 'AUTHENTICATION_FAILED'), 'AUTHENTICATION_FAILED'],
    ['ended by a fault', new TypeError('x is not a function'), 'ERROR'],
  ])('a step that was %s has the code of it, and no sys_id', async (_what, failure, result) => {
    class Refuses extends FakeRestClient {
      override async createRecord(): Promise<never> { throw failure; }
    }
    await run([add('u_note')], new Refuses());
    expect(lines()).toEqual([line({ tool: 'snow_core_record_add', calledBy: PLAYBOOK, table: 'u_note', sysId: null, result })]);
  });

  it('a dry run writes no line, and neither does a step that was not sent', async () => {
    const steps = [
      add('u_skipped', { condition: 'context.go' }),
      add('u_unresolved', {}, { name: '{{steps[0].result.sys_id}}' }),
      add('u_sent'),
      { ...add('u_refused'), args_template: { table: 'u_refused' }, on_error: 'stop' },
      add('u_after_the_halt'),
    ];
    await run(steps, new FakeRestClient(), { context: { go: false }, dry_run: true });
    expect(lines()).toEqual([]);
    await run(steps, new FakeRestClient(), { context: { go: false } });
    expect(lines().map((l) => [l.table, l.result])).toEqual([['u_sent', 'ok'], ['u_refused', 'INVALID_REQUEST']]);
  });

  it('a warning stands on the line of its step: a cut value, and one that the tool gave itself', async () => {
    await run([
      add('u_cut', {}, { name: 'abcdefghij' }),
      add('u_whole'),
      { tool_name: 'snow_scr_business_rule_add', on_error: 'continue',
        args_template: { name: 'Rule', table: 'incident', when: 'before', script: 'gs.info(1);', filter_condition: 'active=true' } },
    ], new FakeRestClient({ created: { u_cut: { sys_id: NEW, name: 'abcde' }, sys_script: { sys_id: ID, name: 'Rule', advanced: 'true' } } }));
    expect(lines()).toEqual([
      line({ tool: 'snow_core_record_add', calledBy: PLAYBOOK, table: 'u_cut', sysId: NEW, warnings: [{ code: 'VALUE_TRUNCATED', table: 'u_cut', fields: ['name'], count: 1 }] }),
      line({ tool: 'snow_core_record_add', calledBy: PLAYBOOK, table: 'u_whole', sysId: 'created-u_whole' }),
      line({ tool: 'snow_scr_business_rule_add', calledBy: PLAYBOOK, gate: 'scripting', table: 'sys_script', sysId: ID,
        warnings: [{ code: 'FIELD_NOT_STORED', table: 'sys_script', fields: ['filter_condition'], count: 1 }] }),
    ]);
  });

  it('a step that stored a cut value and then failed has both: the code and the warning', async () => {
    const tool = 'b'.repeat(32);
    const agent = { sys_id: ID, name: 'x'.repeat(40), description: 'd', role: 'r', instructions: 'i' };
    class LinkRefused extends FakeRestClient {
      override async createRecord(table: string, data: Record<string, unknown>) {
        if (table === 'sn_aia_agent_tool_m2m') throw new ServiceNowError('User Not Authorized', 'INSUFFICIENT_PRIVILEGES');
        return super.createRecord(table, data);
      }
    }
    await run([{
      tool_name: 'snow_ai_ai_agent_add', args_template: { name: 'x'.repeat(44), description: 'd', role: 'r', instructions: 'i', tools: [{ tool_sys_id: tool }] },
    }], new LinkRefused({ created: { sn_aia_agent: agent }, records: { [`sn_aia_agent/${ID}`]: agent, [`sn_aia_tool/${tool}`]: { sys_id: tool, name: 'Read groups' } } }));
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toMatchObject({ tool: 'snow_ai_ai_agent_add', warnings: [{ code: 'VALUE_TRUNCATED', table: 'sn_aia_agent', fields: ['name'], count: 1 }] });
    expect(lines()[0]!.result).not.toBe('ok');
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['snow_ntf_attachment_remove', { attachment_sys_id: ID }, 'sys_attachment'],
    ['snow_usr_user_group_unassign', { member_sys_id: ID }, 'sys_user_grmember'],
    ['snow_cfg_system_property_remove', { name: 'x.y' }, 'sys_properties'],
    ['snow_ws_uib_page_remove', { sys_id: ID }, 'sys_ux_page'],
  ])('%s: the line says what was removed, also when it was refused', async (tool, args, table) => {
    const found = { queries: { 'sys_properties?name=x.y': [{ sys_id: ID, value: '1' }] } };
    class Refuses extends FakeRestClient {
      override async deleteRecord(): Promise<never> { throw new ServiceNowError('User Not Authorized', 'INSUFFICIENT_PRIVILEGES'); }
    }
    const step = [{ tool_name: tool, args_template: args }];
    await run(step, new FakeRestClient(found));
    await run(step, new Refuses(found));
    expect(lines().map((l) => [l.tool, l.table, l.sysId, l.result])).toEqual([[tool, table, ID, 'ok'], [tool, table, 'name' in args ? null : ID, 'INSUFFICIENT_PRIVILEGES']]);
    // What is no sys_id is not copied.
    await run([{ tool_name: 'snow_ntf_attachment_remove', args_template: { attachment_sys_id: MARKER } }]);
    expect(lines().at(-1)!.sysId).toBeNull();
  });

  it('an uploaded file is a record of sys_attachment, not of the table that it hangs on', async () => {
    const uploads = { uploadAttachment: async () => ({ sys_id: NEW, file_name: 'a.txt' }) } as unknown as ServiceNowClient;
    await call(PLAYBOOK, { dry_run: false, playbook: { name: 'p', steps: [{ tool_name: 'snow_ntf_attachment_upload',
      args_template: { table: 'incident', record_sys_id: ID, file_name: 'a.txt', content_type: 'text/plain', content_base64: 'YQ==' } }] } }, uploads);
    expect(lines().map((l) => [l.table, l.sysId])).toEqual([['sys_attachment', NEW]]);
  });

  it('nothing that a step was given reaches the file', async () => {
    const rule = { name: '{{context.x}}', table: 'incident', when: 'before', script: `gs.info('${MARKER}');` };
    await call(PLAYBOOK, {
      playbook: { name: MARKER, description: MARKER, steps: [add('u_note', {}, { name: MARKER, u: { deep: [MARKER] } }), { tool_name: 'snow_scr_business_rule_add', args_template: rule }] },
      context: { x: MARKER }, dry_run: false,
    }, new FakeRestClient().asClient());
    expect(lines().map((l) => l.table)).toEqual(['u_note', 'sys_script']);
    expect(text()).not.toContain(MARKER);
  });
});

/** What `client.batchRequest` gives back: each item with its status and its decoded body, and the ids that were not processed. */
const answered = (results: Array<Record<string, unknown>>, unserviced: string[] = []) =>
  ({ batchRequest: async () => ({ batch_id: '1', total: results.length, results, unserviced }) }) as unknown as ServiceNowClient;
const failing = (error: unknown) => ({ batchRequest: async () => { throw error; } }) as unknown as ServiceNowClient;
const post = (id = 'a', table = 'incident') => ({ id, method: 'POST', url: `/api/now/table/${table}`, body: { short_description: 'x' } });
const item = (over: Record<string, unknown>) => line({ tool: BATCH, calledBy: BATCH, ...over });

describe('ARC-09-C342: the items of a batch', () => {
  it('each item that writes has a line with its own result, an item that reads has none', async () => {
    await call(BATCH, { operations: [
      { id: 'read', method: 'GET', url: '/api/now/table/incident?sysparm_limit=1' },
      post('add'),
      { id: 'change', method: 'PATCH', url: `api/now/v2/table/problem/${ID}?sysparm_fields=sys_id`, body: { state: '2' } },
      { id: 'remove', method: 'DELETE', url: `/api/now/table/incident/${ID}` },
      post('refused', 'change_request'),
      { id: 'other', method: 'POST', url: '/api/sn_sc/servicecatalog/cart/submit_order' },
    ] }, answered([
      { id: 'other', status_code: 200, body: { result: { sys_id: NEW } } },
      { id: 'refused', status_code: 403, body: { error: { message: 'ACL Exception Insert Failed due to security constraints', detail: null } } },
      { id: 'read', status_code: 200, body: { result: [] } },
      { id: 'add', status_code: 201, body: { result: { sys_id: NEW } } },
      { id: 'change', status_code: 200, body: { result: { sys_id: ID } } },
      { id: 'remove', status_code: 204, body: '' },
    ]));
    expect(lines()).toEqual([
      item({ table: 'incident', sysId: NEW, note: 'POST' }),
      item({ table: 'problem', sysId: ID, note: 'PATCH' }),
      item({ table: 'incident', sysId: ID, note: 'DELETE' }),
      item({ table: 'change_request', sysId: null, note: 'POST', result: 'INSUFFICIENT_PRIVILEGES' }),
      item({ table: null, sysId: NEW, note: 'POST' }),
    ]);
  });

  it('ARC-09-C377 — a row that goes to an import table has the name of that table on its line', async () => {
    const operations = ['/api/now/import/u_server_load', 'api/now/v1/import/u_server_load/insertMultiple?x=1'].map((url, i) => ({ id: `${i}`, method: 'POST', url, body: {} }));
    await call(BATCH, { operations }, answered(operations.map(({ id }) => ({ id, status_code: 201, body: { result: [{ transform_map: 'x' }] } }))));
    expect(lines()).toEqual(operations.map(() => item({ table: 'u_server_load', sysId: null, note: 'POST' })));
  });

  it.each<[number, unknown, string]>([
    [400, { error: { message: 'Invalid table' } }, 'INVALID_REQUEST'],
    [401, { error: { message: 'User Not Authenticated' } }, 'AUTHENTICATION_FAILED'],
    [403, { error: { message: 'Operation Failed', detail: 'Error: Data Policy Exception: The following fields are mandatory: Caller' } }, 'INSTANCE_REFUSED'],
    [404, { error: { message: 'No Record found' } }, 'NOT_FOUND'],
    [429, '', 'RATE_LIMITED'],
    [500, 'broken', 'REQUEST_FAILED'],
  ])('an item that was answered with HTTP %i has the code that a call of its own has', async (status_code, body, result) => {
    await call(BATCH, { operations: [post()] }, answered([{ id: 'a', status_code, body }]));
    expect(lines()).toEqual([item({ table: 'incident', sysId: null, note: 'POST', result })]);
  });

  it('an item that the instance did not process, or says nothing about, is not ok', async () => {
    await call(BATCH, { operations: [post('a'), post('b'), post('c')] }, answered([{ id: 'a', status_code: 201, body: { result: { sys_id: NEW } } }], ['b']));
    expect(lines().map((l) => l.result)).toEqual(['ok', 'BATCH_FAILED', 'BATCH_FAILED']);
  });

  it('two items with one id: each has the answer that stands in its place', async () => {
    await call(BATCH, { operations: [post('a'), post('a', 'problem')] }, answered([{ id: 'a', status_code: 201, body: { result: { sys_id: NEW } } }, { id: 'a', status_code: 404, body: '' }]));
    expect(lines().map((l) => [l.table, l.result])).toEqual([['incident', 'ok'], ['problem', 'NOT_FOUND']]);
  });

  it.each<[string, unknown, string]>([
    ['a code', new ServiceNowError('User Not Authenticated', 'AUTHENTICATION_FAILED'), 'AUTHENTICATION_FAILED'],
    ['no code', new Error('broken'), 'ERROR'],
  ])('a batch that failed as a whole, with %s: each item that writes was tried, and has that end', async (_what, failure, result) => {
    const { error } = await call(BATCH, { operations: [post(), { id: 'b', method: 'GET', url: '/api/now/table/incident' }] }, failing(failure));
    expect(error).toBe(failure);
    expect(lines()).toEqual([item({ table: 'incident', sysId: null, note: 'POST', result })]);
  });

  it('a batch that is refused before it is sent has no items', async () => {
    await call(BATCH, { operations: Array.from({ length: 51 }, (_, i) => post(`a${i}`)) }, answered([]));
    expect(lines()).toEqual([]);
    await call(BATCH, { operations: [post()] }, answered([{ id: 'a', status_code: 201, body: { result: { sys_id: NEW } } }]));
    expect(lines()).toHaveLength(1);
  });

  it('as a step of a playbook: the lines of its items, and then its own', async () => {
    await call(PLAYBOOK, { playbook: { steps: [{ tool_name: BATCH, args_template: { operations: [post()] } }] }, dry_run: false },
      answered([{ id: 'a', status_code: 201, body: { result: { sys_id: NEW } } }]));
    expect(lines()).toEqual([
      item({ table: 'incident', sysId: NEW, note: 'POST' }),
      line({ tool: BATCH, calledBy: PLAYBOOK, table: null, sysId: null }),
    ]);
  });

  it('nothing that an item was given reaches the file: not its id, its address, its method or its body', async () => {
    await call(BATCH, { operations: [
      { id: MARKER, method: 'POST', url: `/api/now/table/incident?sysparm_x=${MARKER}#${MARKER}`, body: { short_description: MARKER } },
      { id: 'b', method: 'PATCH', url: `/api/now/table/${MARKER}/${MARKER}`, body: { short_description: MARKER } },
      { id: 'c', method: 'POST', url: `/api/x_app/${MARKER}`, body: { sys_id: MARKER } },
    ] }, answered([
      { id: MARKER, status_code: 201, body: { result: { sys_id: NEW, short_description: MARKER } } },
      { id: 'b', status_code: 400, body: { error: { message: MARKER } } },
      { id: 'c', status_code: 200, body: { warnings: [{ code: MARKER, table: MARKER }], result: { sys_id: MARKER } } },
    ]));
    expect(lines()).toEqual([
      item({ table: 'incident', sysId: NEW, note: 'POST' }),
      item({ table: null, sysId: null, note: 'PATCH', result: 'INVALID_REQUEST' }),
      item({ table: null, sysId: null, note: 'POST' }),
    ]);
    expect(text()).not.toContain(MARKER);
  });
});

describe('ARC-09-C342: a tool that reads one record and writes another', () => {
  it('its line has the one that was written, and none when nothing was', async () => {
    const { collectToolCatalog } = await import('../../src/tools/index.js');
    for (const name of ['snow_deploy_artifact_clone', 'snow_cat_catalog_item_order']) {
      const tool = collectToolCatalog().find((t) => t.name === name)!;
      auditCall({ runtime: runtime(), tool, args: { sys_id: ID }, ms: 1, answer: { sys_id: NEW } });
      auditCall({ runtime: runtime(), tool, args: { sys_id: ID }, ms: 1, error: new ServiceNowError('no', 'NOT_FOUND') });
      expect(lines().slice(-2).map((l) => l.sysId)).toEqual([NEW, null]);
    }
  });
});

describe('ARC-09-C342: the line of the call itself says how far it came', () => {
  const said = (tool: string, answer: unknown) => {
    auditCall({ runtime: runtime(), tool: { name: tool, gate: 'write', mutates: true }, args: {}, ms: 1, answer });
    return [lines().at(-1)!.result, lines().at(-1)!.note];
  };

  it.each<[Record<string, unknown>, string | undefined]>([
    [{ total_steps: 4, executed: 1, skipped: 0, errors: 1, not_tried: [{}, {}] }, '1 done, 1 error, 2 not tried of 4'],
    [{ total_steps: 5, executed: 1, skipped: 1, errors: 3 }, '1 done, 1 skipped, 3 errors, 0 not tried of 5'],
    [{ total_steps: 3, executed: 1, skipped: 0, errors: 0, not_tried: [{}, {}] }, '1 done, 0 errors, 2 not tried of 3'],
    [{ total_steps: 3, executed: 2, skipped: 1, errors: 0 }, undefined],
    [{ dry_run: true, total_steps: 2, executed: 0, skipped: 0, errors: 1, not_tried: [{}] }, undefined],
  ])('a playbook that ended with %j', (answer, note) => {
    expect(said(PLAYBOOK, { playbook_name: MARKER, steps: [{ error: MARKER }], ...answer })).toEqual(['ok', note]);
    expect(text()).not.toContain(MARKER);
  });

  it('a batch with refused and unprocessed items, and one without', () => {
    const results = [201, 403, 200, 500].map((status_code) => ({ status_code, body: MARKER }));
    expect(said(BATCH, { results, unserviced: [] })).toEqual(['ok', '2 refused of 4']);
    expect(said(BATCH, { results, unserviced: ['x'] })).toEqual(['ok', '2 refused, 1 not processed of 5']);
    expect(said(BATCH, { results: results.slice(0, 1), unserviced: [] })).toEqual(['ok', undefined]);
    expect(text()).not.toContain(MARKER);
  });

  it('an install of a batch: how many packages are installed, and one without a package to report', () => {
    const answer = (states: string[], warned = true) => ({ packages: states.map((state) => ({ state, status_message: MARKER })), ...(warned ? { warnings: [{ code: 'REQUEST_FAILED', count: 1, message: MARKER }] } : {}) });
    expect(said(INSTALL, answer(['Installed', 'Failed']))).toEqual(['ok', '1 of 2 packages installed']);
    expect(said(INSTALL, answer([]))).toEqual(['ok', 'not known whether the packages are installed']);
    expect(said(INSTALL, answer(['Installed'], false))).toEqual(['ok', undefined]);
    // Against what was asked for, and a run that ended Failed is no installed batch.
    expect(said(INSTALL, { ...answer(['Installed']), packages_asked: 2 })).toEqual(['ok', '1 of 2 packages installed, 1 not known']);
    expect(said(INSTALL, { ...answer(['Installed', 'Installed']), packages_asked: 2, status_label: 'Failed' })).toEqual(['ok', '2 of 2 packages installed, and the install ended Failed']);
    expect(said(INSTALL, { ...answer(['Installed', 'Installed']), packages_asked: 2, status_label: MARKER })).toEqual(['ok', '2 of 2 packages installed']);
    expect(text()).not.toContain(MARKER);
  });

  it('through the router: a playbook that a read stopped, which has no line of its own', async () => {
    const gone = Object.assign(new FakeRestClient(), { getRecord: async () => { throw new ServiceNowError('No Record found', 'NOT_FOUND'); } });
    const { result } = await run([add('u_note'), { tool_name: 'snow_core_record_read', args_template: { table: 'u_note', sys_id: ID } }, add('u_note')], gone);
    expect(said(PLAYBOOK, result)[1]).toBe('1 done, 1 error, 1 not tried of 3');
  });
});
