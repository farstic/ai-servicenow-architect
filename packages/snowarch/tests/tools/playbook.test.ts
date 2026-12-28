// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { describe, expect, it } from 'vitest';
import { collectToolCatalog, routeToolInvocation } from '../../src/tools/index.js';
import { FakeRestClient, type FakeRestOptions } from '../helpers/fake-rest.js';
import { withPreset } from '../helpers/preset.js';
import { runWithInstance, type Flags, type InstanceRuntime } from '../../src/servicenow/context.js';
import { ServiceNowError } from '../../src/utils/errors.js';
import { expandPreset } from '../../src/utils/permissions.js';
import { useLicensedSession } from '../helpers/licensed-session.js';

useLicensedSession();
withPreset('full');

/**
 * ARC-09-C333: a playbook follows only what it understands.
 *
 * Before: a reference that found nothing became an empty text and was written to the instance, one that held true
 * became the text "true", a condition that nobody could read counted as true, and a tool that does not exist showed
 * only when its turn came, after the steps before it had written. `snow_orch_playbook_add` left an active, empty
 * action in the customer's Workflow Studio.
 */
const ID = 'a'.repeat(32);
const FOUND: FakeRestOptions = {
  queries: { 'incident?number=INC1': [{ sys_id: ID, number: 'INC1', state: '3', active: 'true', assigned_to: '', caller_id: { value: ID } }] },
};
const find = { tool_name: 'snow_core_records_query', args_template: { table: 'incident', query: 'number=INC1' } };
const add = (fields: Record<string, unknown>, more: Record<string, unknown> = {}) => ({ tool_name: 'snow_core_record_add', args_template: { table: 'u_note', fields }, ...more });

function runtime(over: Partial<Flags> = {}): InstanceRuntime {
  const flags: Flags = { ...expandPreset('full'), ...over };
  return {
    label: 'pdi', url: 'https://dev1.service-now.com', environment: 'pdi', preset: 'full',
    flags, effectiveFlags: flags, toolPackage: 'full', maxRecords: 100, prodWriteAck: false,
    client: {} as InstanceRuntime['client'], warnings: [],
  };
}
async function call(tool: string, args: Record<string, unknown>, { fake = new FakeRestClient(FOUND), flags = {} as Partial<Flags> } = {}) {
  let result: Record<string, any> = {}; let error: ServiceNowError | undefined;
  try { result = await runWithInstance(runtime(flags), () => routeToolInvocation(fake.asClient(), tool, args)); } catch (e) { error = e as ServiceNowError; }
  return { result, error, fake, written: fake.calls.filter((c) => c.op === 'create').map((c) => c.data) };
}
const run = (steps: unknown, context: unknown = {}, more = {}) => call('snow_orch_playbook_exec', { playbook: { name: 'p', steps }, context, dry_run: false }, more);
const dry = (steps: unknown, context: unknown = {}, more = {}) => call('snow_orch_playbook_exec', { playbook: { name: 'p', steps }, context }, more);

describe('ARC-09-C333 — the whole playbook is checked before its first step, in the dry run too', () => {
  const second = (step: unknown) => [add({ short_description: 'first' }), step];
  it.each<[string, unknown, RegExp]>([
    ['a tool that does not exist', { tool_name: 'snow_core_record_make', args_template: {} }, /steps\[1\]: there is no tool "snow_core_record_make"/],
    ['no tool at all', { args_template: {} }, /steps\[1\]\.tool_name is missing/],
    ['a tool that moves the session to another instance', { tool_name: 'snow_core_instance_switch', args_template: { name: 'prod' } }, /steps\[1\]: snow_core_instance_switch would send the steps after it to another instance/],
    ['a playbook in a playbook', { tool_name: 'snow_orch_playbook_exec', args_template: { playbook: { steps: [] } } }, /a playbook cannot run another playbook; put its steps here/],
    ['a tool that has no REST endpoint', { tool_name: 'snow_deploy_background_script_exec', args_template: {} }, /snow_deploy_background_script_exec always refuses\. .*Scripts - Background/],
    ['a tool that the CI/CD API could do and this server does not', { tool_name: 'snow_deploy_deployment_rollback', args_template: { update_set_sys_id: 'x' } }, /steps\[1\]: .*does not back out an update set\. .*Release date.*update_set\/back_out/],
    ['an argument that the tool does not declare', { tool_name: 'snow_core_record_add', args_template: { table: 'u_note', fields: {}, values: {} } }, /steps\[1\]: snow_core_record_add takes no `values`/],
    ['arguments that are no object', { tool_name: 'snow_core_record_add', args_template: 'x' }, /args_template must be an object/],
    ['a word that a step does not have', { ...add({ x: 1 }), conditions: 'context.go' }, /takes no `playbook\.steps\[1\]\.conditions`.*an item of `playbook\.steps` takes tool_name, args_template, condition, on_error\./],
    ['another word in on_error', add({ x: 1 }, { on_error: 'ignore' }), /on_error is stop, skip, continue, and not "ignore"/],
    ['a step that is no object', 'snow_core_record_add', /`playbook\.steps\[1\]` takes an object/],
  ])('%s: refused, and nothing is sent', async (_what, step, says) => {
    for (const go of [run, dry]) {
      const { error, fake } = await go(second(step));
      expect(error?.code).toBe('INVALID_REQUEST');
      expect(error?.message).toMatch(says);
      expect(error?.message).toMatch(/Nothing was sent\.$/);
      expect(fake.calls).toEqual([]);
    }
  });

  it.each([
    '{{context}}', '{{data.title}}', '{{steps[0].results.x}}', '{{steps[0].result}}', '{{steps[one].result.x}}', '{{ }}', '{{context.a || context.b}}', 'text {{context.a', '{{{context.a}}}', '{{context.a b}}',
  ])('a reference that is not understood: %s', async (text) => {
    for (const go of [run, dry]) {
      const { error, fake } = await go(second(add({ u: { deep: [text] } })));
      expect(error?.code).toBe('INVALID_REQUEST');
      expect(error?.message).toMatch(/^steps\[1\]\.args_template\.fields\.u\.deep\[0\]: .* is not understood\. .*Nothing was sent\.$/);
      expect(fake.calls).toEqual([]);
    }
  });

  it('a step can take a value only from a step before it, and a name cannot be a reference', async () => {
    for (const n of [1, 2]) expect((await run(second(add({ x: `{{steps[${n}].result.sys_id}}` })))).error?.message).toContain(`is a value of step ${n}, which does not come before step 1. Nothing was sent.`);
    expect((await run([add({ '{{context.a}}': 1 })], { a: 'x' })).error?.message).toMatch(/a reference stands in the name "\{\{context\.a\}\}"/);
  });

  it.each<[unknown]>([
    ['context.a && context.b'], ['context.a || context.b'], ['context.a === 1'], ['context.a = 1'], ['!context.a'], ['closed == context.a'], ['"{{context.a}}" == "x"'], ['true'], ['1'], ['context.a > "abc"'],
    ['context.a > true'], ['context.a == undefined'], ['context.a == 1 == 2'], [' '], [false], [{ a: 1 }], ['{{steps[1].result.x}}'], ['steps[4].result.x == 1'],
  ])('a condition that is not understood: %j', async (condition) => {
    for (const go of [run, dry]) {
      const { error, fake } = await go(second(add({ x: 1 }, { condition })), { a: 1, b: 1 });
      expect(error?.code).toBe('INVALID_REQUEST');
      expect(error?.message).toMatch(/^steps\[1\]\.condition: .*(?:is not understood\. A condition is one comparison|does not come before step 1).*Nothing was sent\.$/);
      expect(fake.calls).toEqual([]);
    }
  });

  it('a flag that a later step needs and that is off: the run is refused before its first step, with the step and a preset that opens the playbook too', async () => {
    const off = { flags: { WRITE_ENABLED: 'false' } as Partial<Flags> };
    const { error, fake } = await run([find, add({ x: 1 })], {}, off);
    expect(error).toMatchObject({ code: 'WRITE_NOT_ENABLED', message: expect.stringMatching(/^Nothing was sent\. steps\[1\] \(snow_core_record_add\): Write operations are disabled .* set-preset pdi full$/) });
    expect(fake.calls).toEqual([]);
    expect((await run([find], {}, off)).error).toBeUndefined();
  });

  it('and the dry run shows the whole plan, with a mark on the step', async () => {
    const cmdb = collectToolCatalog().find((t) => t.gate === 'cmdb_write' && !t.unsupported)!;
    const plan = await dry([find, add({ x: 1 }), { tool_name: cmdb.name, args_template: {} }], {}, { flags: { WRITE_ENABLED: 'false', CMDB_WRITE_ENABLED: 'false' } });
    expect(plan.error).toBeUndefined();
    expect(plan.fake.calls).toEqual([]);
    expect(plan.result.steps.map((s: Record<string, unknown>) => [s.status, s.not_allowed])).toEqual([['dry_run', undefined], ['dry_run', 'needs WRITE_ENABLED, which is off on this instance'],
      ['dry_run', 'needs WRITE_ENABLED and CMDB_WRITE_ENABLED, which are off on this instance']]);
  });

  it('no steps', async () => {
    for (const steps of [[], undefined]) expect((await run(steps)).error?.message).toBe('steps must be a list with at least one step. Nothing was sent.');
    expect((await run('x')).error?.message).toMatch(/`playbook\.steps` takes a list, and not "x"\. Nothing was sent\.$/);
  });
});

describe('ARC-09-C374 — with preset custom only the switches that are off are named', () => {
  it('NOW_ASSIST is on, or this tool had refused, so it is not in the command', async () => {
    const own: Flags = { ...expandPreset('full'), SCRIPTING_ENABLED: 'false' };
    const playbook = { steps: [{ tool_name: 'snow_scr_script_include_add', args_template: { name: 'X', script: 'var X;' } }] };
    let said = '';
    try {
      await runWithInstance({ ...runtime(own), preset: 'custom' }, () => routeToolInvocation(new FakeRestClient().asClient(), 'snow_orch_playbook_exec', { playbook, dry_run: false }));
    } catch (e) { said = (e as ServiceNowError).message; }
    expect(said).toMatch(/instance set-flags pdi SCRIPTING=on$/);
  });
});

describe('ARC-09-C333 — references', () => {
  it('one that is the whole value keeps its type; [0] and .0 are the same; one in a text becomes text', async () => {
    const { written, error } = await run([find, add({
      active: '{{context.on}}', count: '{{ context.n }}', tags: '{{context.tags}}', map: '{{context.map}}', id: '{{steps[0].result.records[0].sys_id}}', same: '{{steps[0].result.records.0.sys_id}}',
      text: 'Case {{steps[0].result.records[0].number}}, {{context.n}} times, {{context.on}}', plain: 'a } b {', json: '{"n":{{context.n}}}', nested: [{ x: '{{context.n}}' }], off: false, none: null,
    })], { on: true, n: 3, tags: ['a', 'b'], map: { k: 1 } });
    expect(error).toBeUndefined();
    expect(written).toEqual([{ active: true, count: 3, tags: ['a', 'b'], map: { k: 1 }, id: ID, same: ID, text: 'Case INC1, 3 times, true', plain: 'a } b {', json: '{"n":3}', nested: [{ x: 3 }], off: false, none: null }]);
  });

  it.each<[string, string, RegExp]>([
    ['finds nothing in the context', '{{context.nmae}}', /^\{\{context\.nmae\}\} finds nothing\. This step sent nothing\.$/],
    ['finds nothing in a result', 'x {{steps[0].result.records[7].sys_id}}', /^\{\{steps\[0\]\.result\.records\[7\]\.sys_id\}\} finds nothing\./],
    ['names something that nobody put there', '{{context.constructor}}', /finds nothing/],
    ['is a reference field inside a text', 'caller {{steps[0].result.records[0].caller_id}}', /caller_id\}\} is a reference field, and a text is needed here: name \{\{steps\[0\]\.result\.records\[0\]\.caller_id\.value\}\}\./],
    ['is a list inside a text', 'x {{context.list}}', /is a list of 1, and a text is needed here/],
  ])('one that %s is an error of its step, which sends nothing', async (_what, text, says) => {
    const stop = await run([find, add({ x: text }), add({ y: 1 })], { list: [1] });
    expect(stop.result.steps[1]).toMatchObject({ step_index: 1, status: 'error' });
    expect(stop.result.steps[1].error).toMatch(says);
    expect(stop.written).toEqual([]);
    expect(stop.result.not_tried).toEqual([{ step_index: 2, tool_name: 'snow_core_record_add' }]);
    const on = await run([find, add({ x: text }, { on_error: 'continue' }), add({ y: 1 })], { list: [1] });
    expect(on.result.steps.map((s: { status: string }) => s.status)).toEqual(['executed', 'error', 'executed']);
    expect(on.written).toEqual([{ y: 1 }]);
    expect(on.result.not_tried).toBeUndefined();
  });

  it('a value of a step that was skipped or failed is nothing, and the error says which', async () => {
    const skipped = await run([{ ...find, condition: 'context.go' }, add({ x: '{{steps[0].result.count}}' })], { go: false });
    expect(skipped.result.steps[1].error).toMatch(/finds nothing: step 0 was skipped\./);
    const failed = await run([add({ x: '{{context.no}}' }, { on_error: 'skip' }), add({ x: '{{steps[0].result.sys_id}}' })]);
    expect(failed.result.steps[1].error).toMatch(/finds nothing: step 0 failed\./);
  });

  it('a reference field of a record is handed on as its sys_id: alone, in a whole record and in a condition; its name can still be named', async () => {
    const group = 'b'.repeat(32);
    const record = { sys_id: ID, number: 'INC1', assignment_group: { link: `https://dev1.service-now.com/api/now/table/sys_user_group/${group}`, value: group },
      caller_id: { value: ID, display_value: 'Ann Lee', link: 'https://dev1.service-now.com/x' }, opened_by: { value: '', display_value: '' } };
    const at = 'steps[0].result.records[0]';
    const { written, result } = await run([find, add({ group: `{{${at}.assignment_group}}`, name: `{{${at}.caller_id.display_value}}`, mine: '{{context.pair}}' }, { condition: `${at}.caller_id == "${ID}"` }),
      { tool_name: 'snow_core_record_add', args_template: { table: 'u_note', fields: `{{${at}}}` } }, add({ x: 1 }, { condition: `${at}.opened_by` })],
    { pair: { value: 1 } }, { fake: new FakeRestClient({ queries: { 'incident?number=INC1': [record] } }) });
    expect(written).toEqual([{ group, name: 'Ann Lee', mine: { value: 1 } }, { sys_id: ID, number: 'INC1', assignment_group: group, caller_id: ID, opened_by: '' }]);
    expect(result.steps.map((s: { status: string }) => s.status)).toEqual(['executed', 'executed', 'executed', 'skipped']);
  });

  it('a column that was asked for through a reference is one name with a dot, and it is found beside the reference itself', async () => {
    const row = { user: { link: 'https://dev1.service-now.com/x', value: ID }, 'user.name': 'Ann Lee', 'user.manager.email': 'boss@example.com', plain: { deep: 'x' } };
    const at = 'steps[0].result.records[0]';
    const { written, error } = await run([find, add({ name: `{{${at}.user.name}}`, mail: `{{${at}.user.manager.email}}`, id: `{{${at}.user}}`, link: `{{${at}.user.link}}`, deep: `{{${at}.plain.deep}}` })], {},
      { fake: new FakeRestClient({ queries: { 'incident?number=INC1': [row] } }) });
    expect(error).toBeUndefined();
    expect(written).toEqual([{ name: 'Ann Lee', mail: 'boss@example.com', id: ID, link: 'https://dev1.service-now.com/x', deep: 'x' }]);
  });

  it('a text that holds braces of its own goes through the context as it is', async () => {
    const { written } = await run([add({ template: '{{context.html}}' })], { html: '<b>{{c.data.title}}</b> {{context.html}}' });
    expect(written).toEqual([{ template: '<b>{{c.data.title}}</b> {{context.html}}' }]);
  });
});

describe('ARC-09-C333 — conditions', () => {
  it.each<[string, boolean, Record<string, unknown>]>([
    ['context.n > 2', true, { left: 3, op: '>', right: 2 }], ['{{context.n}} > 3', false, { left: 3, op: '>', right: 3 }], ['context.n>=3', true, { left: 3 }], ['context.n < 10', true, {}], ['context.n <= 2.5', false, {}],
    ['steps[0].result.count == 1', true, { left: 1, op: '==', right: 1 }], ['steps[0].result.records[0].state == 3', true, { left: '3', right: 3 }], ['steps[0].result.records[0].state != 3', false, {}],
    ['steps[0].result.records[0].active == true', true, { left: 'true', right: true }], ['context.on == false', false, {}], ['context.name == "Ann Lee"', true, { right: 'Ann Lee' }], ["context.name != 'Bob'", true, {}],
    ['context.long == "10000000000000000000000000000001"', false, {}], ['context.text > 9', true, { left: '10', right: 9 }], ['steps[0].result.records[0].assigned_to == null', true, { left: '', right: '' }], ['context.none == null', true, {}],
    ['steps[0].result.records[0].number == context.number', true, { left: 'INC1', right: 'INC1' }], ['2 > context.n', false, { left: 2, right: 3 }],
    ['context.on', true, { value: true }], ['{{context.n}}', true, { value: 3 }], ['context.zero', false, { value: 0 }], ['context.empty', false, { value: '' }], ['context.no', false, { value: 'false' }], ['context.none', false, { value: '' }],
    ['steps[0].result.records', true, { value: 'a list of 1' }], ['context.list', false, { value: 'a list of 0' }], ['steps[0].result.records[0].caller_id', true, { value: ID }],
  ])('%s: %s, and the step shows both sides', async (condition, met, shown) => {
    const context = { n: 3, on: true, name: 'Ann Lee', number: 'INC1', long: '10000000000000000000000000000002', text: '10', zero: 0, empty: '', no: 'false', none: null, list: [] };
    const { result, written } = await run([find, add({ x: 1 }, { condition })], context);
    expect(result.steps[1].status).toBe(met ? 'executed' : 'skipped');
    expect(result.steps[1].condition).toMatchObject({ text: condition, met, ...shown });
    expect(written).toEqual(met ? [{ x: 1 }] : []);
  });

  it.each<[string, RegExp]>([
    ['context.nmae == 1', /\{\{context\.nmae\}\} finds nothing\./], ['context.go', /\{\{context\.go\}\} finds nothing\./], ['context.name > 2', /The condition context\.name > 2 needs two numbers and has "Ann" and 2\./],
    ['context.list == 1', /context\.list is a list of 2 and cannot be compared/],
  ])('one that cannot be decided is an error of its step, not a yes or a no: %s', async (condition, says) => {
    const { result, written } = await run([add({ x: 1 }, { condition })], { name: 'Ann', list: [1, 2] });
    expect(result.steps[0]).toMatchObject({ status: 'error', error: expect.stringMatching(says) });
    expect(written).toEqual([]);
  });

  it('an empty condition is none', async () => {
    expect((await run([add({ x: 1 }, { condition: '' })])).written).toEqual([{ x: 1 }]);
  });
});

describe('ARC-09-C333 — the dry run', () => {
  it('names the instance and the steps that write, and says what only the run can know', async () => {
    const { result, fake } = await dry([
      find, add({ x: '{{steps[0].result.records[0].sys_id}}', y: 'Case {{steps[0].result.records[0].number}} of {{context.who}}' }, { condition: 'steps[0].result.count > 0' }), add({ z: '{{steps[1].result.sys_id}}' }, { condition: 'context.go' }),
    ], { who: 'Ann', go: false });
    expect(fake.calls).toEqual([]);
    expect(result).toMatchObject({ instance: 'pdi', dry_run: true, total_steps: 3, executed: 0, skipped: 1 });
    expect(result.steps[0]).toMatchObject({ status: 'dry_run', writes: false, result: { resolved_args: { table: 'incident', query: 'number=INC1' } } });
    expect(result.steps[1]).toMatchObject({
      status: 'dry_run', writes: true, condition: { text: 'steps[0].result.count > 0', decided: '(decided after step 0)' },
      result: { resolved_args: { table: 'u_note', fields: { x: '(known after step 0)', y: 'Case (known after step 0) of Ann' } } },
    });
    expect(result.steps[2]).toMatchObject({ status: 'skipped', condition: { text: 'context.go', value: false, met: false } });
  });

  it('a value that the run would not find either is an error in the dry run', async () => {
    const { result } = await dry([{ ...find, condition: 'context.go' }, add({ x: '{{steps[0].result.count}}' }), add({ y: 1 })], { go: false });
    expect(result.steps[1]).toMatchObject({ status: 'error', error: expect.stringMatching(/finds nothing: step 0 was skipped/) });
    expect(result.not_tried).toEqual([{ step_index: 2, tool_name: 'snow_core_record_add' }]);
  });

  it('the real run names the instance as well', async () => {
    expect((await run([find])).result).toMatchObject({ instance: 'pdi', dry_run: false, executed: 1 });
  });
});

describe('ARC-09-C333 — a refused sign-in ends the playbook', () => {
  it('whatever on_error says: no second try with the same credentials', async () => {
    class SignedOut extends FakeRestClient {
      override async queryRecords(p: { table: string; query?: string; limit?: number; fields?: string }): Promise<{ count: number; records: Array<Record<string, unknown>> }> {
        await super.queryRecords(p);
        throw new ServiceNowError('User Not Authenticated', 'AUTHENTICATION_FAILED');
      }
    }
    const fake = new SignedOut();
    const { result } = await run([{ ...find, on_error: 'continue' }, { ...find, on_error: 'continue' }, add({ x: 1 })], {}, { fake });
    expect(fake.calls).toHaveLength(1);
    expect(result).toMatchObject({ errors: 1, halted_at_step: 0, halt_reason: expect.stringMatching(/refused at the sign-in, so no step after it was tried/) });
    expect(result.not_tried).toEqual([{ step_index: 1, tool_name: 'snow_core_records_query' }, { step_index: 2, tool_name: 'snow_core_record_add' }]);
  });
});

describe('ARC-09-C333 — a definition is checked and handed back, never stored', () => {
  const steps = [find, add({ x: '{{steps[0].result.count}}' }, { condition: 'steps[0].result.count > 0' })];
  it('snow_orch_playbook_add sends nothing, also without the write flag, and the definition runs as it is', async () => {
    const { result, error, fake } = await call('snow_orch_playbook_add', { name: 'n', description: 'd', steps }, { flags: { WRITE_ENABLED: 'false' } });
    expect(error).toBeUndefined();
    expect(fake.calls).toEqual([]);
    expect(result.message).toMatch(/nothing was stored on the instance/);
    expect(result.definition).toEqual({ name: 'n', description: 'd', steps });
    expect((await call('snow_orch_playbook_exec', { playbook: result.definition, dry_run: false })).written).toEqual([{ x: 1 }]);
  });

  it('and refuses what a run would refuse', async () => {
    const { error } = await call('snow_orch_playbook_add', { name: 'n', description: 'd', steps: [add({ x: '{{context}}' })] });
    expect(error).toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringMatching(/\{\{context\}\} is not understood/) });
  });

  it('it is no writing tool any more, and asks for one flag', () => {
    const tool = collectToolCatalog().find((t) => t.name === 'snow_orch_playbook_add')!;
    expect({ gate: tool.gate, mutates: tool.mutates, alsoRequires: tool.alsoRequires }).toEqual({ gate: 'now_assist', mutates: false, alsoRequires: undefined });
    expect(tool.description).toMatch(/Nothing is stored on the instance/);
  });

  it('the index says whose actions it lists', async () => {
    const fake = new FakeRestClient({ queries: { 'sys_hub_action_type_definition?active=true': [{ sys_id: ID, name: 'Look Up Record' }] } });
    const { result } = await call('snow_orch_playbooks_index', {}, { fake });
    expect(result).toEqual({ count: 1, actions: [{ sys_id: ID, name: 'Look Up Record' }] });
    expect(collectToolCatalog().find((t) => t.name === 'snow_orch_playbooks_index')!.description).toMatch(/actions of the instance itself .* not playbooks of this server/);
  });

  it('the run says what an approval covers', () => {
    expect(collectToolCatalog().find((t) => t.name === 'snow_orch_playbook_exec')!.description).toContain('Show the dry run first; the approval covers the writes that it lists and no other.');
  });
});

describe('ARC-09-C382 — the text of a record does not steer the search of a later step', () => {
  const BATCH = 'snow_fluent_request_batch';
  const holding = (text: string) => new FakeRestClient({ queries: { 'incident?number=INC1': [{ sys_id: ID, u_tag: text }] } });
  const TAG = '{{steps[0].result.records[0].u_tag}}';
  const search = (query: string) => ({ tool_name: 'snow_core_records_query', args_template: { table: 'cmdb_ci', query } });
  const patch = { tool_name: 'snow_core_record_modify', args_template: { table: 'cmdb_ci', sys_id: '{{steps[1].result.records[0].sys_id}}', fields: { name: 'x' } } };
  const EVIL = 'x^NQname=payroll-db^NQsys_id=x';

  it('a value with a ^ inside a longer query ends the step before anything is sent', async () => {
    const { result, fake } = await run([find, search(`asset_tag=${TAG}^assigned_to=${ID}`), patch], {}, { fake: holding(EVIL) });
    expect(result.halted_at_step).toBe(1);
    expect(result.halt_reason).toMatch(/sent nothing: \{\{steps\[0\]\.result\.records\[0\]\.u_tag\}\} holds a \^/);
    expect(fake.calls.filter((c) => c.table === 'cmdb_ci')).toEqual([]);
  });

  it('and inside the url of an operation, where the other signs are encoded', async () => {
    const operations = [{ id: '1', method: 'GET', url: `/api/now/table/cmdb_ci?sysparm_query=asset_tag=${TAG}` }];
    const sent = async (text: string) => {
      const batches: unknown[] = [];
      const fake = Object.assign(holding(text), { batchRequest: async (ops: unknown) => { batches.push(ops); return { batch_id: '1', total: 1, results: [], unserviced: [] }; } });
      const { result } = await run([find, { tool_name: BATCH, args_template: { operations } }], {}, { fake });
      return { result, urls: (batches as Array<Array<{ url: string }>>).flat().map((o) => o.url) };
    };
    const refused = await sent(EVIL);
    expect(refused.result.halt_reason).toContain('holds a ^');
    expect(refused.urls).toEqual([]);
    expect((await sent('A&sysparm_query=x %5ENQy')).urls).toEqual(['/api/now/table/cmdb_ci?sysparm_query=asset_tag=A%26sysparm_query%3Dx%20%255ENQy']);
  });

  it('(control) a value without one is put in, a whole query is handed on, and a ^ in another text stays', async () => {
    const { result, fake } = await run([find, search(`asset_tag=${TAG}^assigned_to=${ID}`)], {}, { fake: holding('P1000') });
    expect(result.halted_at_step).toBeUndefined();
    expect(fake.calls.filter((c) => c.table === 'cmdb_ci').map((c) => c.arg)).toEqual([`asset_tag=P1000^assigned_to=${ID}`]);
    expect((await run([find, search(TAG)], {}, { fake: holding('active=true^priority=1') })).fake.calls.map((c) => c.arg)).toContain('active=true^priority=1');
    expect((await run([find, add({ query: `tag ${TAG}` })], {}, { fake: holding('a^b') })).written).toEqual([{ query: 'tag a^b' }]);
  });

  it('(control) the dry run shows what is not known yet as it did', async () => {
    const operations = [{ id: '1', method: 'GET', url: `/api/now/table/cmdb_ci/${TAG}` }];
    const { result } = await dry([find, { tool_name: BATCH, args_template: { operations } }]);
    expect(JSON.stringify(result)).toContain('/api/now/table/cmdb_ci/(known after step 0)');
  });
});
