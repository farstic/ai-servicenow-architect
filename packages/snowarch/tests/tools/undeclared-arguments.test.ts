// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectToolCatalog, routeToolInvocation } from '../../src/tools/index.js';
import { dispatchWorkspaceAction } from '../../src/tools/workspace.js';
import { FakeRestClient } from '../helpers/fake-rest.js';
import { withPreset } from '../helpers/preset.js';
import type { ServiceNowError } from '../../src/utils/errors.js';
import { useLicensedSession } from '../helpers/licensed-session.js';

// ARC-11-C6: this file calls the router in its own process, so it runs in a licensed session.
useLicensedSession();

withPreset('pdi-developer');

/**
 * ARC-09-C121 — an argument a tool does not declare is refused, not dropped.
 *
 * The server passed `arguments` to the router unchecked, and every handler read only the names it knew, so an
 * undeclared argument vanished and the caller believed it had acted. Seen live on rc.3:
 * `snow_atf_atf_tests_index { "query": "name=Jasmine Successful Test" }` answered the 20 active tests. Measured
 * on the 399 schemas: none was closed, and one undeclared `active: false` on eight create tools made a live
 * record — the worst a scheduled report that mails its recipients.
 *
 * One check in the router refuses the argument before any request; every schema says
 * `additionalProperties: false`, so a caller can see it too; an object argument that declares its own properties
 * is checked one level down, and a map (an object that declares none) stays open. ARC-04-S08 ignored a per-call
 * `instance` silently; it is refused too, with its own message, because a write the caller believes goes to
 * another instance would land on this one.
 */

type Schema = { type?: string; items?: Schema; properties?: Record<string, Schema>; additionalProperties?: unknown };

const SYS = 'a'.repeat(32);

async function attempt(name: string, args: Record<string, unknown>, client = new FakeRestClient()) {
  const error = await routeToolInvocation(client.asClient(), name, args)
    .then(() => undefined, (e: ServiceNowError) => e);
  return { error, client };
}

/**
 * ARC-09-C383 — the other half: an argument that a tool declares and nowhere reads. The user approved a subflow with its inputs, and it
 * was made without them. Read from the source: the name has to stand in the `case` of the tool or in a function that the case reaches.
 */
function reachedBy(): Map<string, string> {
  const dir = fileURLToPath(new URL('../../src/', import.meta.url));
  const functions = new Map<string, string>();
  const cases = new Map<string, string>();
  for (const file of ['tools', 'utils', 'servicenow'].flatMap((d) => readdirSync(join(dir, d)).filter((f) => f.endsWith('.ts')).map((f) => join(dir, d, f)))) {
    const src = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
    for (const part of src.split(/^(?=(?:export )?(?:async )?function |(?:export )?const \w+)/m)) {
      const [head, ...tools] = part.split(/\bcase '(snow_[a-z0-9_]+)':/);
      const name = /^(?:export )?(?:(?:async )?function|const) (\w+)/.exec(part)?.[1];
      if (name && !/ToolManifest$/.test(name)) functions.set(name, `${functions.get(name) ?? ''}${head}`);
      // One dispatcher has no `case`: it asks for the name of its only tool.
      const only = /if \(name !== '(snow_[a-z0-9_]+)'\) return null;/.exec(head)?.[1];
      if (only) cases.set(only, head);
      for (let i = 0; i < tools.length; i += 2) cases.set(tools[i]!, tools[i + 1]!.trim() === '' ? `case_${tools[i + 2]}` : tools[i + 1]!);
    }
  }
  // A name that is a key of an answer, or a word in a text, calls nothing: `topics:` stood for the function topics() of another file.
  const names = (text: string): string[] => text.replace(/'[^'\n]*'/g, "''").replace(/([{,]\s*)\w+(?=:)/g, '$1').match(/\b\w+\b/g) ?? [];
  const all = (text: string, seen: Set<string>): string => [text, ...[...new Set(names(text))].map((name) => {
    const body = functions.get(name) ?? (name.startsWith('case_') ? cases.get(name.slice(5)) : undefined);
    if (body === undefined || seen.has(name)) return '';
    seen.add(name);
    return all(body, seen);
  })].join('\n');
  return new Map([...cases].map(([tool, text]) => [tool, all(text, new Set())]));
}

describe('ARC-09-C383 — what a tool declares, it reads', () => {
  it('every declared argument stands in the code that the tool runs', () => {
    const reached = reachedBy();
    // A tool that always refuses reads none, and one that hands all its arguments on sends them all.
    const whole = /\.\.\.args\b|= args(?: as \w+)?;|withSysIds\(client, args,/;
    const read = collectToolCatalog().filter((t) => !t.unsupported && !whole.test(reached.get(t.name) ?? ''));
    expect(read.length).toBeGreaterThan(250);
    const unread = read.flatMap((t) => Object.keys((t.inputSchema as Schema).properties ?? {})
      .filter((name) => !new RegExp(`\\b${name}\\b`).test(reached.get(t.name) ?? '')).map((name) => `${t.name}.${name}`));
    expect(unread).toEqual([]);
  });

  it.each([
    ['snow_flow_subflow_add', { name: 'x', inputs: [{ name: 'a' }] }, 'inputs'], ['snow_flow_flow_action_add', { name: 'x', inputs: [], outputs: [] }, 'outputs'],
    ['snow_ws_uib_page_add', { title: 'x', path: 'x', layout: 'tabbed' }, 'layout'], ['snow_rpt_performance_analytics_read', { widget_sys_id: SYS, time_range: 'last_quarter' }, 'time_range'],
  ])('%s refuses what it does not send, and its description says so', async (name, args, word) => {
    const { error, client } = await attempt(name, args);
    expect(error).toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringContaining(`\`${word}\``) });
    expect(client.calls).toEqual([]);
    expect(collectToolCatalog().find((t) => t.name === name)!.description).toMatch(/(?:empty|only|own time range)/);
  });
});

describe('ARC-09-C121 — every schema says it takes nothing else', () => {
  it('all 400 tools declare additionalProperties: false, and so does an object argument that declares its own properties', () => {
    const tools = collectToolCatalog();
    expect(tools).toHaveLength(400);
    const open: string[] = [];
    for (const t of tools) {
      const schema = t.inputSchema as Schema;
      if (schema.additionalProperties !== false) open.push(t.name);
      for (const [key, prop] of Object.entries(schema.properties ?? {})) {
        if (prop.type === 'object' && prop.properties && prop.additionalProperties !== false) open.push(`${t.name}.${key}`);
        for (const [at, list] of [[key, prop], ...Object.entries(prop.properties ?? {}).map(([k, p]) => [`${key}.${k}`, p] as const)] as const) {
          if (list.type === 'array' && list.items?.properties && list.items.additionalProperties !== false) open.push(`${t.name}.${at}[]`);
        }
      }
    }
    expect(open).toEqual([]);
  });

  it('an object argument that declares no properties is a map, and stays open', () => {
    const tool = collectToolCatalog().find((t) => t.name === 'snow_core_record_add')!;
    const fields = (tool.inputSchema as Schema).properties!.fields!;
    expect(fields.type).toBe('object');
    expect(fields.additionalProperties).not.toBe(false);
  });
});

describe('ARC-09-C121 — the router refuses an undeclared argument before any request', () => {
  it('a mutating tool: an undeclared `active: false` is refused, and nothing is sent', async () => {
    const { error, client } = await attempt('snow_rpt_scheduled_report_add',
      { report_id: SYS, frequency: 'weekly', recipients: 'ops', active: false });

    expect(error?.code).toBe('INVALID_REQUEST');
    expect(error?.message).toContain('takes no `active`');
    expect(error?.message).toContain('it takes report_id, frequency, recipients, day_of_week, day_of_month, format');
    expect(client.calls).toEqual([]);
  });

  it('a read tool: the rc.3 call, `query` on the tests index, is refused by name', async () => {
    const { error, client } = await attempt('snow_atf_atf_tests_index', { query: 'name=Jasmine Successful Test' });

    expect(error?.code).toBe('INVALID_REQUEST');
    expect(error?.message).toBe(
      'snow_atf_atf_tests_index takes no `query`; it takes suite_sys_id, active, limit. Nothing was sent.');
    expect(client.calls).toEqual([]);
  });

  it('the refusal carries its parts in details, exactly: the tool, the undeclared and the declared arguments', async () => {
    const { error } = await attempt('snow_atf_atf_tests_index', { query: 'name=x' });

    expect(error?.details).toEqual(
      { tool: 'snow_atf_atf_tests_index', undeclared: ['query'], declared: ['suite_sys_id', 'active', 'limit'] });
  });

  it('keys are exact: an argument that differs only in case from a declared one is refused, even beside it', async () => {
    const { error, client } = await attempt('snow_atf_atf_test_read', { sys_id: SYS, Sys_id: SYS });

    expect(error?.code).toBe('INVALID_REQUEST');
    expect(error?.message).toContain('takes no `Sys_id`');
    expect(client.calls).toEqual([]);
  });

  it('declared arguments still pass', async () => {
    const { error, client } = await attempt('snow_atf_atf_tests_index', { active: true, limit: 5 });

    expect(error).toBeUndefined();
    expect(client.sequence).toEqual(['query sys_atf_test:active=true']);
  });

  it('a per-call `instance` is refused with its own message, naming this instance and the switch tool', async () => {
    const { error, client } = await attempt('snow_atf_atf_tests_index', { instance: 'prod', active: true });

    expect(error?.code).toBe('INVALID_REQUEST');
    expect(error?.message).toContain('No tool takes `instance`');
    expect(error?.message).toContain('"test"');            // the label tests/setup.ts enters
    expect(error?.message).toContain('snow_core_instance_switch');
    expect(client.calls).toEqual([]);
  });

  it('an object argument that declares its properties is checked one level down', async () => {
    const { error } = await attempt('snow_orch_playbook_exec',
      { playbook: { name: 'p', description: 'd', steps: [], owner: 'x' } });

    expect(error?.code).toBe('INVALID_REQUEST');
    expect(error?.message).toContain('takes no `playbook.owner`');
  });

  it.each([
    ['snow_cfg_set_properties_bulk', { properties: [{ name: 'x.a', value: '1' }, { name: 'x.b', value: '2', type: 'password2' }] }, 'properties[1].type', 'name, value, description'],
    ['snow_fluent_request_batch', { operations: [{ id: '1', method: 'GET', url: '/api/now/table/incident', headers: { a: 'b' } }] }, 'operations[0].headers', 'id, method, url, body'],
  ])('ARC-09-C383 — an item of a list that declares its properties is checked too: %s', async (name, args, word, takes) => {
    const { error, client } = await attempt(name, args);
    expect(error).toMatchObject({ code: 'INVALID_REQUEST' });
    expect(error!.message).toContain(`takes no \`${word}\``);
    expect(error!.message).toContain(`takes ${takes}`);
    expect(error!.message).toMatch(/Nothing was sent\.$/);
    expect(client.calls).toEqual([]);
  });

  it('a map is not checked: any column goes through `fields`', async () => {
    const { error, client } = await attempt('snow_core_record_add', { table: 'incident', fields: { u_anything: 'x' } });

    expect(error).toBeUndefined();
    expect(client.calls.filter((c) => c.op === 'create')).toHaveLength(1);
  });

  it('a tool that needs no instance is checked too, before it runs', async () => {
    const error = await routeToolInvocation(null as never, 'snow_core_capabilities_read', { verbose: true })
      .then(() => undefined, (e: ServiceNowError) => e);

    expect(error?.code).toBe('INVALID_REQUEST');
    expect(error?.message).toBe('snow_core_capabilities_read takes no `verbose`; it takes no arguments. Nothing was sent.');
  });
});

describe('ARC-09-C121 — the two UI Builder modify tools write only what they declare', () => {
  it.each([
    ['snow_ws_uib_page_modify', 'sys_ux_page', { title: 'T' }],
    ['snow_ws_uib_component_modify', 'sys_ux_macroponent', { label: 'L' }],
  ])('%s: a declared field is written alone', async (name, table, fields) => {
    const { error, client } = await attempt(name, { sys_id: SYS, ...fields });

    expect(error).toBeUndefined();
    const update = client.calls.find((c) => c.op === 'update')!;
    expect(update.table).toBe(table);
    expect(update.data).toEqual(fields);
  });

  it.each([['snow_ws_uib_page_modify'], ['snow_ws_uib_component_modify']])(
    '%s: an undeclared field is refused before any request', async (name) => {
      const { error, client } = await attempt(name, { sys_id: SYS, active: false });

      expect(error?.code).toBe('INVALID_REQUEST');
      expect(client.calls).toEqual([]);
    });

  it.each([
    ['snow_ws_uib_page_modify', { title: 'T' }],
    ['snow_ws_uib_component_modify', { label: 'L' }],
  ])('%s: past the router, the handler still writes only its declared fields', async (name, fields) => {
    const client = new FakeRestClient();
    await dispatchWorkspaceAction(client.asClient(), name, { sys_id: SYS, ...fields, active: false });

    expect(client.calls.find((c) => c.op === 'update')!.data).toEqual(fields);
  });
});
