// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { describe, expect, it, vi } from 'vitest';
import { FakeRestClient, type FakeRestOptions } from '../helpers/fake-rest.js';
import type { ServiceNowClient } from '../../src/servicenow/client.js';
import { runWithInstance, type InstanceRuntime } from '../../src/servicenow/context.js';
import { collectToolCatalog, routeToolInvocation } from '../../src/tools/index.js';
import { expandPreset } from '../../src/utils/permissions.js';
import type { ServiceNowError } from '../../src/utils/errors.js';
import { useLicensedSession } from '../helpers/licensed-session.js';

useLicensedSession();
vi.mock('node:child_process', async () => (await import('../helpers/no-programs.js')).noPrograms());

/**
 * ARC-09-C336 — an argument has the type that its tool declares, before anything is sent.
 *
 * The names of the arguments were checked (ARC-09-C121) and their types never. `active: "false"`, which is also what a
 * reference in a playbook gives, passed `args.active !== false`, and an active record was made; `offset: "100"` plus the
 * limit was a text, and the rest of the list was never read.
 */
const ID = 'a'.repeat(32);
const flags = expandPreset('full');
const runtime: InstanceRuntime = {
  label: 'pdi', url: 'https://dev1.service-now.com', environment: 'pdi', preset: 'full', flags, effectiveFlags: flags,
  toolPackage: 'full', maxRecords: 100, prodWriteAck: false, client: {} as InstanceRuntime['client'], warnings: [],
};
type Args = Record<string, unknown>;

async function route(tool: string, args: Args, client: ServiceNowClient): Promise<{ result: Record<string, any>; error?: ServiceNowError }> {
  try {
    return { result: await runWithInstance(runtime, () => routeToolInvocation(client, tool, args)) };
  } catch (e) { return { result: {}, error: e as ServiceNowError }; }
}
async function call(tool: string, args: Args, options: FakeRestOptions = {}) {
  const fake = new FakeRestClient(options);
  const answer = await route(tool, args, fake.asClient());
  return { ...answer, fake, written: fake.calls.filter((c) => c.op === 'create' || c.op === 'update').map((c) => c.data as Args) };
}
async function refusal(tool: string, args: Args): Promise<string> {
  const { error, fake } = await call(tool, args);
  expect(error?.code).toBe('INVALID_REQUEST');
  expect(fake.calls).toEqual([]);
  return error!.message;
}

const SCRIPT = { name: 'U', script: 'var U = 1;' };
const RULE = { name: 'r', table: 'incident', when: 'before', script: 'var a;' };

describe('true and false', () => {
  it.each([['false', false], ['true', true], [false, false], [true, true]])('active: %j makes a record that is active: %j', async (given, active) => {
    expect((await call('snow_scr_script_include_add', { ...SCRIPT, active: given })).written[0]).toMatchObject({ active });
  });

  it.each(['no', 'False', '0', '', 0, 1, [], {}])('%j is none of them: refused, and nothing is sent', async (active) => {
    expect(await refusal('snow_scr_script_include_add', { ...SCRIPT, active })).toMatch(/`active` takes true or false, and not .*Nothing was sent\.$/);
  });
});

describe('numbers, texts, lists and objects', () => {
  it.each([
    ['snow_core_records_query', { table: 'incident', limit: 100, offset: '100' }, 'incident'],
    ['snow_cmdb_orphans_query', { offset: '100' }, 'cmdb_ci'],
  ])('%s reads on at 100 when it is asked for "100"', async (tool, args, table) => {
    const asked: Args[] = [];
    const none = { count: 0, total: 1500, records: [] };
    await route(tool, args, { queryRecords: async (params: Args) => { asked.push(params); return none; }, getRecord: async () => ({}), checkField: async () => undefined, confirmNothing: async () => undefined } as unknown as ServiceNowClient);
    expect(asked.filter((params) => params.table === table)[0]?.offset).toBe(100);
  });

  it.each(['ten', '1e3', '', '5 ', true, null, [5]])('a number is a number or its decimal spelling: %j', async (limit) => {
    const { error, fake } = await call('snow_core_records_query', { table: 'incident', limit });
    // A reading tool takes null for "not given", and a blank at the end is no other number.
    if (limit === null || limit === '5 ') expect(error).toBeUndefined();
    else {
      expect(error?.message).toMatch(/`limit` takes a number, and not /);
      expect(fake.calls).toEqual([]);
    }
  });

  it('a whole number has no fraction', async () => {
    expect(await refusal('snow_scr_business_rule_add', { ...RULE, order: 1.5 })).toMatch(/`order` takes a whole number, and not 1\.5/);
    expect((await call('snow_scr_business_rule_add', { ...RULE, order: '200' })).written[0]).toMatchObject({ order: 200 });
  });

  it('a text takes a number too, and neither a yes nor a list', async () => {
    expect((await call('snow_inc_incident_add', { short_description: 2026 })).written[0]).toMatchObject({ short_description: '2026' });
    expect(await refusal('snow_inc_incident_add', { short_description: true })).toMatch(/`short_description` takes text, and not true/);
    expect(await refusal('snow_inc_incident_add', { short_description: ['a', 'b'] })).toMatch(/`short_description` takes text/);
  });

  it('a list takes a list, and its plain items have a type as well', async () => {
    expect(await refusal('snow_cmdb_duplicates_query', { match_fields: 'name' })).toMatch(/`match_fields` takes a list, and not "name"/);
    expect(await refusal('snow_cmdb_duplicates_query', { match_fields: ['name', {}] })).toMatch(/`match_fields\[1\]` takes text, and not \{\}/);
  });

  it('an object takes an object, and one that declares its parts has them checked too', async () => {
    expect(await refusal('snow_core_record_modify', { table: 'incident', sys_id: ID, fields: 'state=2' })).toMatch(/`fields` takes an object, and not "state=2"/);
    expect(await refusal('snow_orch_playbook_exec', { playbook: { steps: 'all' } })).toMatch(/`playbook\.steps` takes a list, and not "all"/);
  });

  it('every value that does not fit is named, and a long one is not repeated', async () => {
    const said = await refusal('snow_scr_business_rule_add', { ...RULE, active: 'x'.repeat(500), order: 'first' });
    expect(said).toMatch(/`active` takes true or false.*`order` takes a whole number/);
    expect(said.length).toBeLessThan(300);
  });

  it('(control) the columns in `fields` are the instance\'s affair and go out as they were given', async () => {
    const fields = { active: 'false', priority: '1', u_none: null };
    expect((await call('snow_core_record_modify', { table: 'incident', sys_id: ID, fields })).written[0]).toEqual(fields);
  });
});

describe('null', () => {
  it('is "not given" to a tool that reads', async () => {
    const asked: Args[] = [];
    const client = { queryRecords: async (params: Args) => { asked.push(params); return { count: 0, total: 0, records: [] }; } } as unknown as ServiceNowClient;
    expect((await route('snow_core_records_query', { table: 'incident', query: null, fields: null, offset: null }, client)).error).toBeUndefined();
    expect(asked.flatMap((params) => Object.values(params))).not.toContain(null);
  });

  it('is refused by a tool that writes, where it could mean "leave it" as well as "empty it"', async () => {
    expect(await refusal('snow_scr_script_include_add', { ...SCRIPT, active: null })).toMatch(/`active` is null: leave it out, or give the value/);
  });
});

describe('a playbook', () => {
  const step = (args_template: Args) => ({ tool_name: 'snow_scr_script_include_add', args_template });
  const exec = (steps: unknown[], context: Args = {}, options?: FakeRestOptions) =>
    call('snow_orch_playbook_exec', { playbook: { name: 'p', steps }, context, dry_run: false }, options);

  it('a value that does not fit is refused before the first step', async () => {
    const { error, fake } = await exec([step(SCRIPT), step({ ...SCRIPT, active: 'no' })]);
    expect(error).toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringMatching(/`active` takes true or false, and not "no"/) });
    expect(fake.calls).toEqual([]);
  });

  it('a reference is left for its step, which hands "false" on as false', async () => {
    const { error, written } = await exec([step({ ...SCRIPT, active: '{{context.on}}' })], { on: 'false' });
    expect(error).toBeUndefined();
    expect(written[0]).toMatchObject({ active: false });
  });

  it('and one that finds something else is an error of the step: nothing is written', async () => {
    const { result, written } = await exec([step({ ...SCRIPT, active: '{{context.on}}' })], { on: 'perhaps' });
    expect(JSON.stringify(result)).toMatch(/`active` takes true or false, and not/);
    expect(written).toEqual([]);
  });
});

describe('a value that is none of a declared list', () => {
  type Schema = { type?: string; enum?: string[]; properties?: Record<string, Schema>; items?: Schema; required?: string[] };
  /** Every place of a schema that declares a list of values. */
  const places = (schema: Schema, at: string[] = []): Array<{ at: string[]; allowed: string[] }> => (schema.enum ? [{ at, allowed: schema.enum }]
    : [...Object.entries(schema.properties ?? {}).flatMap(([name, part]) => places(part, [...at, name])),
      ...(schema.items ? places(schema.items, [...at, '0']) : [])]);
  /** What a call needs besides, where the type alone does not say it. */
  const GIVEN: Record<string, unknown> = {
    table: 'incident', tool_name: 'snow_core_record_read', args_template: { table: 'incident', sys_id: ID }, url: '/api/now/table/incident', id: 'a', fields: { a: 'b' },
  };
  /** The least that a tool takes, with a wrong word at the place `at`. */
  function filled(schema: Schema, name: string, at?: string[]): unknown {
    if (schema.enum) return at ? 'none of them' : schema.enum[0];
    if (schema.type === 'array') return [filled(schema.items ?? { type: 'string' }, name, at?.slice(1))];
    if (schema.properties) {
      const names = new Set([...(schema.required ?? []), ...(at ? [at[0]!] : [])]);
      return Object.fromEntries([...names].map((part) => [part, filled(schema.properties![part]!, part, part === at?.[0] ? at.slice(1) : undefined)]));
    }
    return GIVEN[name] ?? (schema.type === 'number' || schema.type === 'integer' ? 1 : schema.type === 'boolean' ? true : schema.type === 'object' ? {} : ID);
  }
  const PLACES = collectToolCatalog().flatMap(({ name, inputSchema }) => places(inputSchema as Schema).map(({ at, allowed }) => [name, at.join('.'), allowed] as const));

  it('(control) the walk finds the lists of values, also those in a list and in an object', () => {
    expect(PLACES.length).toBeGreaterThanOrEqual(9);
    expect(PLACES.map(([tool, at]) => `${tool} ${at}`)).toEqual(expect.arrayContaining([
      'snow_core_records_query display_value', 'snow_fluent_request_batch operations.0.method', 'snow_orch_playbook_exec playbook.steps.0.on_error']));
  });

  it.each(PLACES)('%s refuses it at %s, and says what it takes', async (tool, at, allowed) => {
    const { inputSchema } = collectToolCatalog().find(({ name }) => name === tool)!;
    const said = await refusal(tool, filled(inputSchema as Schema, '', at.split('.')) as Args);
    for (const word of allowed) expect(said).toContain(word);
  });

  it('the refusal of display_value keeps its reason, and false is a lawful way to say \'false\'', async () => {
    expect(await refusal('snow_core_records_query', { table: 'incident', display_value: 'true' })).toMatch(/labels only, without the stored values/);
    expect((await call('snow_core_records_query', { table: 'incident', display_value: false })).error).toBeUndefined();
  });
});
