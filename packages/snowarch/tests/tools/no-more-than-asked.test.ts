// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { describe, expect, it } from 'vitest';
import { collectToolCatalog, routeToolInvocation } from '../../src/tools/index.js';
import { FakeRestClient, isPrecheckRead, type FakeRestOptions } from '../helpers/fake-rest.js';
import { withPreset } from '../helpers/preset.js';
import { ServiceNowError } from '../../src/utils/errors.js';
import { useLicensedSession } from '../helpers/licensed-session.js';

useLicensedSession();
withPreset('full');

/**
 * ARC-09-C334: no more than was asked.
 *
 * Before: a new update set became the default of its scope for every user; a copied Business Rule ran beside its
 * original from that moment on; an access rule was made live without the roles that were asked for, and the answer
 * did not say so; a deployment got a standard change, which nobody has to approve; the second call for the same
 * list made a second list.
 */
const ID = 'a'.repeat(32); const OTHER = 'b'.repeat(32); const NEW = 'c'.repeat(32); const SCOPE = 'd'.repeat(32);

async function call(tool: string, args: Record<string, unknown>, fake = new FakeRestClient()) {
  let result: Record<string, any> = {}; let error: ServiceNowError | undefined;
  try { result = await routeToolInvocation(fake.asClient(), tool, args); } catch (e) { error = e as ServiceNowError; }
  const calls = fake.calls.filter((c) => !isPrecheckRead(c));
  return { result, error, calls, writes: calls.filter((c) => c.op === 'create' || c.op === 'update') };
}
const describeTool = (name: string) => collectToolCatalog().find((t) => t.name === name)!;
/** Refused before anything was sent. */
function refused({ error, calls }: Awaited<ReturnType<typeof call>>, says: RegExp) {
  expect(error).toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringMatching(says) });
  expect(error!.message).toMatch(/Nothing was sent\.$/);
  expect(calls).toEqual([]);
}
class Refusing extends FakeRestClient {
  readonly on: 'query' | 'update';
  constructor(opts: FakeRestOptions, on: 'query' | 'update') { super(opts); this.on = on; }
  override async updateRecord(table: string, id: string, data: Record<string, unknown>) {
    const done = await super.updateRecord(table, id, data);
    if (this.on === 'update') throw new ServiceNowError('Operation failed', 'INSUFFICIENT_PRIVILEGES');
    return done;
  }
  override async queryRecords(p: { table: string; query?: string; limit?: number; fields?: string }) {
    const found = await super.queryRecords(p);
    if (this.on === 'query' && p.table === 'sys_update_set') throw new ServiceNowError('Operation failed', 'INSUFFICIENT_PRIVILEGES');
    return found;
  }
}

describe('ARC-09-C334 — a new update set is not made the default unless that was asked', () => {
  const SET: FakeRestOptions = {
    created: { sys_update_set: { sys_id: NEW, name: 'ENG-1', state: 'in progress', application: { value: SCOPE } } },
    queries: { [`sys_update_set?is_default=true^application=${SCOPE}^sys_id!=${NEW}`]: [{ sys_id: OTHER, name: 'Default 3' }] },
  };

  it('without switch_to: one record, nothing else, and the answer says what moves API writes', async () => {
    for (const more of [{}, { switch_to: false }]) {
      const { result, calls } = await call('snow_us_update_set_add', { name: 'ENG-1', description: 'd', ...more }, new FakeRestClient(SET));
      expect(calls).toEqual([{ op: 'create', table: 'sys_update_set', data: { name: 'ENG-1', state: 'in progress', description: 'd' } }]);
      expect(result).toMatchObject({ action: 'created', sys_id: NEW, next: 'snow_us_capture_target_set { update_set_sys_id }' });
      expect(result.summary).toMatch(/The default update set is unchanged/);
    }
  });

  it('with switch_to: true the answer names the set that was the default, whom it concerns, and what it does not move', async () => {
    const { result, writes } = await call('snow_us_update_set_add', { name: 'ENG-1', switch_to: true }, new FakeRestClient(SET));
    expect(writes.map((w) => [w.op, w.data])).toEqual([['create', { name: 'ENG-1', state: 'in progress' }], ['update', { is_default: true }]]);
    expect(result).toMatchObject({ action: 'created_and_switched', sys_id: NEW, previous_default: { sys_id: OTHER, name: 'Default 3' } });
    expect(result.summary).toMatch(/default update set of its scope for every user.*Before it was "Default 3"/);
    expect(result.summary).toMatch(/API writes do not follow the default.*snow_us_capture_target_set/);
  });

  it('no default before: the answer says so', async () => {
    const { result } = await call('snow_us_update_set_add', { name: 'ENG-1', switch_to: true }, new FakeRestClient({ created: SET.created }));
    expect(result.previous_default).toBeNull();
    expect(result.summary).toMatch(/No other set was the default/);
  });

  it.each(['query', 'update'] as const)('a refused %s after the insert: the set exists and is named, and it is not the default', async (on) => {
    const { error, writes } = await call('snow_us_update_set_add', { name: 'ENG-1', switch_to: true }, new Refusing(SET, on));
    expect(error).toMatchObject({ code: 'INSUFFICIENT_PRIVILEGES', message: expect.stringMatching(new RegExp(`Update set "ENG-1" \\(${NEW}\\) was created, but it is not the default: Operation failed`)) });
    expect(error!.message).toMatch(/Do not add it again/);
    expect(writes).toHaveLength(on === 'query' ? 1 : 2);
  });

  it('the update got no answer: whether the set is the default is not known, and that is what one reads', async () => {
    class Silent extends FakeRestClient {
      override async updateRecord(): Promise<never> { throw Object.assign(new ServiceNowError('no answer in time.', 'CONNECTION_TIMEOUT'), { mayBeDone: true }); }
    }
    const { error } = await call('snow_us_update_set_add', { name: 'ENG-1', switch_to: true }, new Silent(SET));
    expect(error).toMatchObject({ code: 'CONNECTION_TIMEOUT', mayBeDone: true });
    expect(error!.message).toContain(`Update set "ENG-1" (${NEW}) was created, and whether it became the default is not known: no answer in time.`);
    expect(error!.message).not.toMatch(/is not the default/);
  });

  it('an instance that does not keep the default is not told as switched', async () => {
    const { result } = await call('snow_us_update_set_add', { name: 'ENG-1', switch_to: true }, new FakeRestClient({ ...SET, updated: { sys_update_set: { sys_id: NEW, is_default: 'false' } } }));
    expect(result.action).toBe('created');
    expect(result.summary).toMatch(/did not become the default/);
  });

  it('a word where true or false belongs, and the release that no form has, are refused', async () => {
    refused(await call('snow_us_update_set_add', { name: 'x', switch_to: 'yes' }), /`switch_to` takes true or false/);
    refused(await call('snow_us_update_set_add', { name: 'x', release: '4.2' }), /takes no `release`/);
  });

  it('no list asks for a release', async () => {
    for (const tool of ['snow_us_update_sets_index', 'snow_us_current_update_set_read']) {
      const { calls } = await call(tool, {});
      expect(calls.filter((c) => /(^|,)release(,|$)/.test(c.fields ?? ''))).toEqual([]);
    }
  });
});

describe('ARC-09-C334 — a copy does not run beside its original', () => {
  const RULE = {
    sys_id: ID, name: 'Set priority', active: 'true', script: 'x', sys_update_name: `sys_script_${ID}`, api_name: 'global.SetPriority', sys_created_on: '1', sys_updated_on: '1', sys_created_by: 'u', sys_updated_by: 'u',
    collection: 'incident', sys_scope: { link: 'https://dev1.service-now.com/x', value: SCOPE }, order: '', filter_condition: null,
  };
  const source = (row: Record<string, unknown> = RULE) => new FakeRestClient({ records: { [`sys_script/${ID}`]: row } });
  const args = { table: 'sys_script', sys_id: ID, new_name: 'Set priority (copy)' };

  it('it is inactive, references go as plain values, and the names of the original stay with the original', async () => {
    const { result, writes } = await call('snow_deploy_artifact_clone', args, source());
    expect(writes).toEqual([{ op: 'create', table: 'sys_script', data: { name: 'Set priority (copy)', active: false, script: 'x', collection: 'incident', sys_scope: SCOPE, order: '' } }]);
    expect(result).toMatchObject({ action: 'cloned', source_sys_id: ID, new_name: 'Set priority (copy)' });
    expect(result.summary).toMatch(/The copy is inactive/);
    expect(result.summary).toMatch(/Related records were not copied, such as the roles of an access rule or the actions of a UI policy\./);
  });

  it('active: true makes it active, and the answer says so', async () => {
    const { result, writes } = await call('snow_deploy_artifact_clone', { ...args, active: true }, source());
    expect(writes[0].data).toMatchObject({ active: true });
    expect(result.summary).toMatch(/The copy is active/);
  });

  it('a record without `active` is live at once, and the answer says so', async () => {
    const row = Object.fromEntries(Object.entries(RULE).filter(([column]) => column !== 'active'));
    const { result, writes } = await call('snow_deploy_artifact_clone', args, source(row));
    expect(writes[0].data).not.toHaveProperty('active');
    expect(result.summary).toMatch(/shows no `active` field, so the copy is live at once/);
  });

  it('the scope is a sys_id or global; a name is refused', async () => {
    for (const scope of [OTHER, 'global']) expect((await call('snow_deploy_artifact_clone', { ...args, target_scope: scope }, source())).writes[0].data).toMatchObject({ sys_scope: scope });
    refused(await call('snow_deploy_artifact_clone', { ...args, target_scope: 'x_acme_claim' }, source()), /target_scope must be the sys_id of the application, or global/);
    refused(await call('snow_deploy_artifact_clone', { ...args, active: 'yes' }, source()), /`active` takes true or false/);
  });

  it('the package and the display name of the original stay with it, so that a copy for another scope does not name two applications', async () => {
    const packaged = { ...RULE, sys_package: { link: 'https://dev1.service-now.com/y', value: SCOPE }, sys_name: 'Set priority' };
    for (const more of [{}, { target_scope: OTHER }]) {
      const [{ data }] = (await call('snow_deploy_artifact_clone', { ...args, ...more }, source(packaged))).writes;
      expect(Object.keys(data!).filter((field) => /^sys_(package|name)$/.test(field))).toEqual([]);
      expect(data).toMatchObject({ name: 'Set priority (copy)', sys_scope: more.target_scope ?? SCOPE });
    }
  });

  it.each(['short_description', 'title'])('a record without a name is named in its %s, and nowhere else', async (field) => {
    const row = Object.fromEntries(Object.entries(RULE).filter(([column]) => column !== 'name'));
    const { result, writes } = await call('snow_deploy_artifact_clone', args, source({ ...row, [field]: 'Lock fields' }));
    expect(writes[0].data).toMatchObject({ [field]: 'Set priority (copy)' });
    expect(writes[0].data).not.toHaveProperty('name');
    expect(result.new_name).toBe('Set priority (copy)');
    expect(result.summary).toMatch(new RegExp(`^Copied to "Set priority \\(copy\\)" \\(${field}\\)\\. The copy is inactive\\.`));
  });

  it('a record without any title is not copied: nothing could tell the two apart', async () => {
    const row = Object.fromEntries(Object.entries(RULE).filter(([column]) => column !== 'name'));
    const { error, writes } = await call('snow_deploy_artifact_clone', args, source(row));
    expect(error).toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringMatching(/shows no name, no short_description and no title.*Nothing was sent\.$/) });
    expect(writes).toEqual([]);
  });

  it('the answer names the copy as the instance stored it', async () => {
    const stores = (name: Record<string, unknown>) => new FakeRestClient({ records: { [`sys_script/${ID}`]: RULE }, created: { sys_script: { sys_id: NEW, active: 'false', ...name } } });
    const cut = await call('snow_deploy_artifact_clone', args, stores({ name: 'Set priority' }));
    expect(cut.result).toMatchObject({ new_name: 'Set priority', summary: expect.stringMatching(/^Copied to "Set priority"\. /) });
    const silent = await call('snow_deploy_artifact_clone', args, stores({}));
    expect(silent.result.new_name).toBeUndefined();
    expect(silent.result.summary).toMatch(/^Copied; the answer does not show the name of the copy\. /);
  });

  it('a record that is not there is not copied', async () => {
    const { error, writes } = await call('snow_deploy_artifact_clone', args);
    expect(error?.code).toBe('NOT_FOUND');
    expect(writes).toEqual([]);
  });

  it('the description says it before the approval', () => {
    expect(describeTool('snow_deploy_artifact_clone').description).toMatch(/inactive unless active is true/);
  });
});

describe('ARC-09-C334 — an access rule is not made without the roles that were asked for', () => {
  it('snow_scr_acl_add refuses roles, names their table and the way', async () => {
    refused(await call('snow_scr_acl_add', { name: 'x.amount', operation: 'read', roles: 'x.adjuster', script: 'answer = true;' }),
      /`roles`.*sys_security_acl_role.*active: false.*add its roles.*activate it/);
  });

  it('snow_scr_acl_modify refuses roles among its fields', async () => {
    refused(await call('snow_scr_acl_modify', { sys_id: ID, fields: { roles: 'admin', active: true } }), /`roles`.*sys_security_acl_role/);
  });

  it('without roles both work as before', async () => {
    const added = await call('snow_scr_acl_add', { name: 'x.amount', operation: 'read', active: false });
    expect(added.writes[0].data).toEqual({ name: 'x.amount', operation: 'read', type: 'record', active: false, admin_overrides: true });
    expect((await call('snow_scr_acl_modify', { sys_id: ID, fields: { active: true } })).writes[0].data).toEqual({ active: true });
  });

  it('both descriptions say where the roles stand, and no field list offers them', () => {
    for (const name of ['snow_scr_acl_add', 'snow_scr_acl_modify']) expect(describeTool(name).description).toContain('sys_security_acl_role');
    expect(JSON.stringify(describeTool('snow_scr_acl_modify').inputSchema)).not.toMatch(/script, roles/);
  });
});

describe('ARC-09-C334 — a deployment gets a change that somebody approves', () => {
  const args = { short_description: 'Deploy billing 4.2', environment: 'prod', artifact: 'billing 4.2', pipeline: 'billing-release' };

  it('normal unless given, and the pipeline stands in the description', async () => {
    const { writes } = await call('snow_devops_devops_change_add', args);
    expect(writes[0].data).toEqual({ short_description: 'Deploy billing 4.2', type: 'normal', description: 'DevOps deployment to prod — billing 4.2 (pipeline billing-release)' });
    expect((await call('snow_devops_devops_change_add', { ...args, type: 'emergency' })).writes[0].data).toMatchObject({ type: 'emergency' });
  });

  it.each(['standard', 'Standard', ' standard '])('%j is refused: a standard change comes from its template', async (type) => {
    refused(await call('snow_devops_devops_change_add', { ...args, type }), /standard change.*template.*without assessment or approval/i);
    refused(await call('snow_chg_change_request_add', { short_description: 'x', type }), /standard change.*template.*without assessment or approval/i);
  });

  it('the description promises no link', () => {
    const tool = describeTool('snow_devops_devops_change_add');
    expect(tool.description).not.toMatch(/linked to a DevOps deployment/);
    expect(tool.description).toMatch(/not linked to the pipeline/);
  });
});

describe('ARC-09-C334 — the same list twice is one list', () => {
  const args = { workspace_sys_id: ID, table: 'incident', title: 'My open' };
  const LOOK = `sys_aw_list?workspace=${ID}^table=incident^title=My open`;
  const row = (over = {}) => ({ sys_id: OTHER, workspace: { value: ID }, table: 'incident', title: 'My open', columns: 'number', ...over });
  const found = (...rows: Array<Record<string, unknown>>) => new FakeRestClient({ queries: { [LOOK]: rows } });

  it('an existing list of the same workspace, table and title is updated', async () => {
    const { result, writes } = await call('snow_ws_workspace_list_configure', { ...args, columns: 'number,state' }, found(row()));
    expect(writes).toEqual([{ op: 'update', table: 'sys_aw_list', arg: OTHER, data: { columns: 'number,state' } }]);
    expect(result.action).toBe('updated');
  });

  it('none is created, as before', async () => {
    const { result, writes } = await call('snow_ws_workspace_list_configure', { ...args, query: 'active=true' });
    expect(writes).toEqual([{ op: 'create', table: 'sys_aw_list', data: { workspace: ID, table: 'incident', title: 'My open', query: 'active=true' } }]);
    expect(result.action).toBe('created');
  });

  it('a row that does not show the same workspace is somebody else\'s: an instance ignores a column that it does not know', async () => {
    for (const other of [row({ workspace: { value: OTHER } }), row({ workspace: undefined })]) {
      const { writes } = await call('snow_ws_workspace_list_configure', { ...args, columns: 'number' }, found(other));
      expect(writes.map((w) => w.op)).toEqual(['create']);
    }
  });

  it('two of them: refused, and both are named', async () => {
    const { error, writes } = await call('snow_ws_workspace_list_configure', { ...args, columns: 'number' }, found(row(), row({ sys_id: NEW })));
    expect(error).toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringMatching(new RegExp(`2 lists.*${OTHER}, ${NEW}.*snow_core_record_modify.*Nothing was written`)) });
    expect(writes).toEqual([]);
  });

  it('an existing list and nothing to change: nothing is sent', async () => {
    const { result, writes } = await call('snow_ws_workspace_list_configure', args, found(row()));
    expect(result).toMatchObject({ action: 'unchanged', sys_id: OTHER });
    expect(writes).toEqual([]);
  });

  it('a title that a query cannot hold is refused', async () => {
    refused(await call('snow_ws_workspace_list_configure', { ...args, title: 'a^ORtitle=b' }), /title cannot hold \^/);
  });

  it('both tools say that they write the legacy Agent Workspace', () => {
    for (const name of ['snow_ws_workspace_add', 'snow_ws_workspace_list_configure']) {
      expect(describeTool(name).description).toMatch(/legacy Agent Workspace/);
      expect(describeTool(name).description).not.toMatch(/configurable agent workspace/);
    }
  });
});
