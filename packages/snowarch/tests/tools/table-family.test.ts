// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectToolCatalog, routeToolInvocation } from '../../src/tools/index.js';
import { runWithInstance, type FlagName, type Flags, type InstanceRuntime } from '../../src/servicenow/context.js';
import { expandPreset } from '../../src/utils/permissions.js';
import type { ServiceNowError } from '../../src/utils/errors.js';
import { switchesFor } from '../../src/utils/table-family.js';
import { FakeRestClient } from '../helpers/fake-rest.js';
import { useLicensedSession } from '../helpers/licensed-session.js';

// ARC-11-C6: this file calls the router in its own process, so it runs in a licensed session.
useLicensedSession();

/**
 * ARC-09-C341 - a switch holds on every way.
 *
 * SCRIPTING, CMDB_WRITE, ATF and NOW_ASSIST guarded the tools of their own area. A tool that takes the table from
 * its caller asked for WRITE alone: with SCRIPTING off, `snow_core_record_add` on `sys_script` still wrote a
 * business rule. Here every call goes through the router with one switch off and every other one on, so a refusal
 * says which switch the table belongs to. A case marked (control) was right before as well.
 */
const FLAG = {
  scripting: 'SCRIPTING_ENABLED', cmdb_write: 'CMDB_WRITE_ENABLED', atf: 'ATF_ENABLED', now_assist: 'NOW_ASSIST_ENABLED',
} as const satisfies Record<string, FlagName>;
type Family = keyof typeof FLAG;
const codeOf = (family: Family): string => FLAG[family].replace(/_ENABLED$/, '_NOT_ENABLED');

const without = (family: Family): Flags => ({ ...expandPreset('full'), [FLAG[family]]: 'false' });
const WRITE_ONLY: Flags = { ...expandPreset('read-only'), WRITE_ENABLED: 'true' };
const ID = 'a'.repeat(32);

/** The fake client with the one method that a batch needs. */
class Fake extends FakeRestClient {
  readonly batches: unknown[] = [];

  async batchRequest(operations: unknown): Promise<unknown> {
    this.batches.push(operations);
    return { results: [] };
  }
}

async function call(tool: string, args: Record<string, unknown>, flags: Flags, preset = 'custom') {
  const fake = new Fake({ records: { [`incident/${ID}`]: { sys_id: ID, name: 'x' } } });
  const runtime: InstanceRuntime = {
    label: 'pdi', url: 'https://dev1.service-now.com', environment: 'pdi', preset, flags, effectiveFlags: flags,
    toolPackage: 'full', maxRecords: 100, prodWriteAck: false, client: {} as InstanceRuntime['client'], warnings: [],
  };
  let code = 'RETURNED';
  let message = '';
  await runWithInstance(runtime, async () => {
    try {
      await routeToolInvocation(fake.asClient(), tool, args);
    } catch (e) {
      code = String((e as ServiceNowError).code ?? 'NO_CODE');
      message = (e as Error).message;
    }
  });
  const writes = fake.calls.filter((c) => c.op !== 'get' && c.op !== 'query');
  return { code, message, writes, batches: fake.batches, asked: fake.calls.length + fake.batches.length };
}

const refused = (r: Awaited<ReturnType<typeof call>>, family: Family): void => {
  expect(r.code).toBe(codeOf(family));
  expect(r.asked, 'the instance was asked').toBe(0);
};

const post = (url: string, more: Record<string, unknown> = {}) =>
  ({ id: '1', method: 'POST', url, body: { name: 'x' }, ...more });
const batch = (url: string, flags: Flags, more?: Record<string, unknown>) =>
  call('snow_fluent_request_batch', { operations: [post(url, more)] }, flags);

/** Every tool that writes a table its caller names, with its arguments for one. */
const BY_TABLE: Array<[string, (table: string) => Record<string, unknown>]> = [
  ['snow_core_record_add', (table) => ({ table, fields: { name: 'x' } })],
  ['snow_core_record_modify', (table) => ({ table, sys_id: ID, fields: { name: 'x' } })],
  ['snow_core_record_remove', (table) => ({ table, sys_id: ID })],
  ['snow_fluent_request_batch', (table) => ({ operations: [post(`/api/now/table/${table}`)] })],
  ['snow_deploy_cmdb_data_import', (table) => ({ table, data: [{ name: 'x' }] })],
  ['snow_intg_import_set_row_add', (staging_table) => ({ staging_table, data: { name: 'x' } })],
  ['snow_inc_work_note_annotate', (table) => ({ table, sys_id: ID, note: 'x' })],
  ['snow_inc_comment_annotate', (table) => ({ table, sys_id: ID, comment: 'x' })],
];
const EACH_FAMILY: Array<[Family, string]> = [
  ['scripting', 'sys_script'], ['scripting', 'sys_security_acl'], ['cmdb_write', 'cmdb_ci_server'],
  ['atf', 'sys_atf_test'], ['now_assist', 'sn_aia_agent'],
];

describe('a tool that takes the table from its caller asks for the switch of that table', () => {
  const rows = BY_TABLE.flatMap(([tool, args]) => EACH_FAMILY.map(([family, table]) => [tool, table, family, args] as const));

  it.each(rows)('%s on %s is refused without %s, and nothing is sent', async (tool, table, family, args) => {
    refused(await call(tool, args(table), without(family)), family);
  });

  it.each(EACH_FAMILY.filter(([family]) => family !== 'scripting'))('snow_deploy_artifact_clone needs %s for %s, beside SCRIPTING',
    async (family, table) => {
      refused(await call('snow_deploy_artifact_clone', { table, sys_id: ID, new_name: 'y' }, without(family)), family);
    });

  it.each(BY_TABLE)('(control) %s on incident needs WRITE alone', async (tool, args) => {
    const r = await call(tool, args('incident'), WRITE_ONLY);
    expect(r.code, r.message).toBe('RETURNED');
    expect(r.writes.length + r.batches.length).toBe(1);
  });

  it('(control) WRITE is asked for first, also for a table whose own switch does not ask for it', async () => {
    for (const table of ['incident', 'sys_atf_test']) {
      for (const [tool, args] of BY_TABLE) {
        const r = await call(tool, args(table), { ...expandPreset('full'), WRITE_ENABLED: 'false' });
        expect([tool, table, r.code, r.asked]).toEqual([tool, table, 'WRITE_NOT_ENABLED', 0]);
      }
    }
  });

  it.each(['SYS_SCRIPT', 'Sys_Script'])('%s is the same table: the client lets capital letters pass', async (table) => {
    refused(await call('snow_core_record_add', { table, fields: { name: 'x' } }, without('scripting')), 'scripting');
  });

  it('(control) a read is never gated', async () => {
    for (const [, table] of EACH_FAMILY) {
      const r = await call('snow_core_record_read', { table, sys_id: ID }, expandPreset('read-only'), 'read-only');
      expect(Object.values(FLAG).map((f) => f.replace(/_ENABLED$/, '_NOT_ENABLED'))).not.toContain(r.code);
    }
  });

  it('the refusal names the table, the switch and the command', async () => {
    const { message } = await call('snow_core_record_add', { table: 'sys_script', fields: { name: 'x' } }, without('scripting'));
    expect(message).toMatch(/^Table "sys_script" needs SCRIPTING_ENABLED, so nothing was sent\. /);
    expect(message).toContain('for instance "pdi" (preset custom)');
    expect(message).toContain('instance set-flags pdi SCRIPTING=on');
  });
});

/**
 * The table against the tools. Read from the source, as in mutates-audit.test.ts: which tables a tool writes under a
 * literal name, in its `case` and in the functions that the case calls.
 */
const TOOLS_DIR = fileURLToPath(new URL('../../src/tools/', import.meta.url));
const WRITTEN = /(?:\b(?:create|update|delete)Record\(|\bwrite\(client,)\s*'([a-z0-9_]+)'/g;

function tablesByTool(): Map<string, string[]> {
  const functions = new Map<string, string>();
  const cases = new Map<string, string>();
  for (const file of readdirSync(TOOLS_DIR).filter((f) => f.endsWith('.ts'))) {
    const raw = readFileSync(join(TOOLS_DIR, file), 'utf8');
    // atf-author.ts and ai-agents.ts name their tables in constants: write(client, TEST, …).
    const names = new Map([...raw.matchAll(/^const ([A-Z_]+) = '([a-z0-9_]+)';/gm)].map((m) => [m[1]!, m[2]!]));
    const src = raw.replace(/\bwrite\(client, ([A-Z_]+)/g, (all, name: string) =>
      (names.has(name) ? `write(client, '${names.get(name)}'` : all));
    for (const part of src.split(/^(?=(?:export )?(?:async )?function )/m)) {
      const [head, ...tools] = part.split(/\bcase '(snow_[a-z0-9_]+)':/);
      const name = /^(?:export )?(?:async )?function (\w+)/.exec(part)?.[1];
      if (name) functions.set(name, `${functions.get(name) ?? ''}${head}`);
      for (let i = 0; i < tools.length; i += 2) cases.set(tools[i]!, tools[i + 1] ?? '');
    }
  }
  const tablesOf = (text: string, seen: Set<string>): string[] => [
    ...[...text.matchAll(WRITTEN)].map((m) => m[1]!),
    ...[...new Set([...text.matchAll(/\b(\w+)\(/g)].map((m) => m[1]!))].flatMap((name) => {
      if (seen.has(name) || !functions.has(name)) return [];
      seen.add(name);
      return tablesOf(functions.get(name)!, seen);
    }),
  ];
  return new Map([...cases].map(([tool, text]) => [tool, [...new Set(tablesOf(text, new Set()))].sort()]));
}
const TABLES = tablesByTool();

/** A tool that writes a table of another switch, or a table that has none, and why that is right. */
const EXCEPTIONS: Record<string, string> = {
  'snow_atf_atf_step_add sys_variable_value': 'it asks for SCRIPTING itself, when the step runs a server script',
};

describe('the table of switches agrees with the tools of each switch', () => {
  const gates = new Map(collectToolCatalog().map((t) => [t.name, t.gate as string]));
  const written = [...TABLES].flatMap(([tool, tables]) => tables.map((table) => [tool, table] as const))
    .filter(([tool, table]) => !(`${tool} ${table}` in EXCEPTIONS));
  const guarded = written.filter(([tool]) => gates.get(tool)! in FLAG)
    .map(([tool, table]) => [table, gates.get(tool) as Family, tool] as const);
  const open = [...new Set(written.filter(([tool]) => gates.get(tool) === 'write').map(([, table]) => table))].sort();

  it('(control) the scan finds the writers, in a case and in a function that a case calls', () => {
    expect(TABLES.get('snow_scr_acl_add')).toEqual(['sys_security_acl']);
    expect(TABLES.get('snow_cmdb_reconcile')).toEqual(['cmdb_ci', 'cmdb_rel_ci']);
    expect(TABLES.get('snow_atf_atf_step_add')).toEqual(['sys_atf_step', 'sys_variable_value']);
    expect(TABLES.get('snow_ai_ai_agent_add')).toEqual(['sn_aia_agent', 'sn_aia_agent_config', 'sn_aia_agent_tool_m2m']);
    expect(new Set(guarded.map(([, family]) => family)).size).toBe(4);
    expect(open.length).toBeGreaterThan(40);
    for (const row of Object.keys(EXCEPTIONS)) expect(TABLES.get(row.split(' ')[0]!), row).toContain(row.split(' ')[1]);
  });

  it.each(guarded)('%s needs %s, as in %s', async (table, family) => {
    refused(await call('snow_core_record_add', { table, fields: { name: 'x' } }, without(family)), family);
  });

  it('(control) a table that a tool writes with WRITE alone stays with WRITE alone', async () => {
    const refusals = [];
    for (const table of open) {
      const r = await call('snow_core_record_add', { table, fields: { name: 'x' } }, WRITE_ONLY);
      if (r.code !== 'RETURNED') refusals.push(`${table}: ${r.code}`);
    }
    expect(refusals).toEqual([]);
  });
});

/** Tables that a page prints as a script, an access rule or a part of the area. The pages are in table-family.ts. */
const PRINTED: Record<Family, string[]> = {
  scripting: [
    'sys_script_fix', 'sys_script_email', 'sys_script_ajax', 'sys_script_vtable', 'sys_ui_script', 'sys_ui_list_script_client',
    'catalog_script_client', 'sysevent_script_action', 'sysevent_in_email_action', 'sys_transform_script', 'sys_processor',
    'sys_ui_macro', 'sys_ui_page', 'sys_ws_definition', 'sys_ws_operation', 'sys_web_service', 'ecc_agent_script_file',
    'ecc_agent_script_include', 'cmn_schedule_page', 'content_block_programmatic', 'sys_ux_client_script',
    'sys_ux_client_script_include', 'sys_ux_data_broker_scriptlet', 'sys_installation_exit', 'sys_trigger', 'sysauto', 'sysauto_script',
    'sys_security_acl_role', 'sys_security_operation', 'sys_update_xml', 'sys_remote_update_set', 'sys_metadata',
  ],
  cmdb_write: ['cmdb', 'cmdb_rel_ci', 'cmdb_ci_linux_server', 'u_cmdb_ci_laptop'],
  atf: ['sys_atf_test_suite', 'sys_atf_step_config'],
  now_assist: ['sn_aia_tool', 'sn_aia_property', 'sn_nowassist_skill_config'],
};

describe('a table that a page prints as one of the same kind', () => {
  it.each(Object.entries(PRINTED).flatMap(([family, tables]) => tables.map((t) => [t, family as Family] as const)))(
    '%s needs %s', async (table, family) => {
      refused(await call('snow_core_record_add', { table, fields: { name: 'x' } }, without(family)), family);
    });
});

// ARC-09-C377: known from the platform, no page prints them. A header or footer of a portal is a widget too.
it.each(['sp_widget', 'sp_header_footer', 'scheduled_import_set'])('%s holds a server script, so it needs scripting', async (table) => {
  refused(await call('snow_core_record_add', { table, fields: { name: 'x' } }, without('scripting')), 'scripting');
});

it.each(['snow_core_record_add', 'snow_core_record_modify', 'snow_fluent_request_batch'])(
  '%s on sys_variable_value needs scripting: the script of a test step is a row of it', async (tool) => {
    const [, args] = BY_TABLE.find(([name]) => name === tool)!;
    refused(await call(tool, args('sys_variable_value'), without('scripting')), 'scripting');
  });

describe('snow_fluent_request_batch looks at every operation before the first is sent', () => {
  it.each([
    'api/now/table/sys_script', '/api/now/v1/table/sys_script', `/api/now/v2/table/sys_script/${ID}`,
    '/api/now/table/SYS_SCRIPT', '/API/Now/Table/sys_script', '/api/now/table/sys%5Fscript', '/api/now/%74able/sys%5fscript',
    '/api/now/table%2Fsys_script', '/api/now/table/sys%255Fscript', '/api/now/table/sys%25255Fscript',
    '/api/now/table/sys_script/', '//api//now//table//sys_script',
    '/api/now/table/sys_script?sysparm_fields=name', '/api/now/table/sys_script?x=/../incident', '/api/now/table/sys_script#x',
    '/api/now/table/sys_script;x=1', '/api;x=1/now/table/sys_script', '/api/now/table/%20sys_script',
    '/api/now/table/incident/../sys_script', '/api/now/table/incident/%2e%2e/sys_script', '/api/./now/table/sys_script',
    '\\api\\now\\table\\sys_script', 'https://dev1.service-now.com/api/now/table/sys_script', '/api/now/table/sys_script%',
    '/api/now/import/sys_script', '/api/now/v1/import/sys_script/insertMultiple',
  ])('%s leads to the table', async (url) => {
    refused(await batch(url, without('scripting')), 'scripting');
  });

  it.each(['post', 'PUT', 'Patch', 'DELETE', undefined])('method %s is a write', async (method) => {
    refused(await batch(`/api/now/table/sys_script/${ID}`, without('scripting'), { method }), 'scripting');
  });

  it('one operation refuses the whole batch, and the refusal names it', async () => {
    const operations = [
      { id: 'a', method: 'GET', url: '/api/now/table/sys_script?sysparm_limit=1' },
      { id: 'b', method: 'POST', url: '/api/now/table/incident', body: { short_description: 'x' } },
      { id: 'c', method: 'PATCH', url: `/api/now/table/sys_security_acl/${ID}?sysparm_fields=name`, body: { active: false } },
    ];
    const r = await call('snow_fluent_request_batch', { operations }, without('scripting'));
    refused(r, 'scripting');
    expect(r.message).toContain(
      `Operation "c" (PATCH /api/now/table/sys_security_acl/${ID}) needs SCRIPTING_ENABLED, so nothing was sent.`);
  });

  it.each<[string, Family]>([
    ['/api/now/cmdb/instance/cmdb_ci_linux_server', 'cmdb_write'],
    [`/api/now/v1/cmdb/instance/u_robot/${ID}/relation`, 'cmdb_write'],
    ['/api/now/identifyreconcile?sysparm_data_source=x', 'cmdb_write'],
    ['/api/now/v1/identifyreconcile/enhanced', 'cmdb_write'],
    ['/api/sn_cicd/testsuite/run?test_suite_sys_id=x', 'atf'],
    ['/api/sn_cicd/v1/testsuite/run', 'atf'],
    ['/api/now/sn_atf_tg/test_runner', 'atf'],
    [`/api/sn_cicd/update_set/commit/${ID}`, 'scripting'],
    ['/api/sn_cicd/v1/update_set/create', 'scripting'],
    ['/api/sn_assist/skill/invoke', 'now_assist'],
    ['/api/sn_nl_text_to_value/text_query', 'now_assist'],
    ['/api/sn_ml/solution/x/predict', 'now_assist'],
    ['/api/now/ai_search/search?query=x', 'now_assist'],
    [`/api/sn_aia/a2a/v2/agent/id/${ID}`, 'now_assist'],
  ])('%s, which is no table address, needs %s', async (url, family) => {
    refused(await batch(url, without(family)), family);
  });

  it.each(Object.keys(FLAG) as Family[])('a batch inside a batch can hold any write, so it is refused without %s', async (family) => {
    for (const url of ['/api/now/batch', '/api/now/v1/batch?x=1']) refused(await batch(url, without(family)), family);
  });

  // ARC-09-C377: the body of a GraphQL call names its table, and the map of an import table decides which one a row ends in.
  const UNSEEN = ['/api/now/graphql', '/api/now/v1/graphql', '/api/now/import/u_server_load', '/api/now/v1/import/u_server_load/insertMultiple'];

  it.each(['scripting', 'cmdb_write'] as const)('GraphQL and an import do not say which table they write, so they are refused without %s', async (family) => {
    for (const url of UNSEEN) refused(await batch(url, without(family)), family);
  });

  it.each(['atf', 'now_assist'] as const)('...and they go out without %s, as an import under pdi-developer always did, unless the import table itself is one of its own', async (family) => {
    for (const url of UNSEEN) expect((await batch(url, without(family))).code, url).toBe('RETURNED');
    refused(await batch(`/api/now/import/${family === 'atf' ? 'sys_atf_test' : 'sn_aia_agent'}`, without(family)), family);
  });

  it('(control) what is left goes out as it was given, with WRITE alone', async () => {
    const operations = [
      { id: '1', method: 'GET', url: '/api/now/table/sys_script' },
      { id: '2', method: 'get', url: '/api/now/cmdb/instance/cmdb_ci' },
      post('/api/now/table/incident?sysparm_query=u_path=/../sys_script'),
      post(`/api/now/attachment/file?table_name=sys_script&table_sys_id=${ID}`),
      post('/api/now/identifyreconcile/query'),
      post('/api/now/v1/identifyreconcile/queryEnhanced?options=generate_summary:true'),
      post('/api/sn_sc/servicecatalog/items/x/order_now'),
      post('/api/now/ml/solution/x/train'),
    ];
    const r = await call('snow_fluent_request_batch', { operations }, WRITE_ONLY);
    expect(r.code, r.message).toBe('RETURNED');
    expect(r.batches).toEqual([operations]);
  });
});

describe('the tools whose table is known', () => {
  const REL = { parent: ID, child: 'b'.repeat(32), type: 'c'.repeat(32) };
  const JOB = { name: 'x', script: 'gs.info(1);', run_type: 'daily' };
  const gateOf = (tool: string) => collectToolCatalog().find((t) => t.name === tool)!.gate;

  it('a relationship between two CIs needs CMDB_WRITE', async () => {
    expect(gateOf('snow_core_ci_relationship_add')).toBe('cmdb_write');
    refused(await call('snow_core_ci_relationship_add', REL, without('cmdb_write')), 'cmdb_write');
  });

  it('the CMDB import needs CMDB_WRITE, also when no table is given', async () => {
    expect(gateOf('snow_deploy_cmdb_data_import')).toBe('cmdb_write');
    refused(await call('snow_deploy_cmdb_data_import', {}, WRITE_ONLY), 'cmdb_write');
  });

  it('a new scheduled job is a script', async () => {
    expect(gateOf('snow_rpt_scheduled_job_add')).toBe('scripting');
    refused(await call('snow_rpt_scheduled_job_add', JOB, without('scripting')), 'scripting');
  });

  it('a widget is a script (ARC-09-C377)', async () => {
    for (const [tool, args] of [['snow_portal_portal_widget_add', { name: 'x', id: 'x', server_script: 'gs.info(1);' }],
      ['snow_portal_portal_widget_modify', { sys_id: ID, fields: { server_script: 'gs.info(1);' } }]] as const) {
      expect(gateOf(tool)).toBe('scripting');
      refused(await call(tool, args, without('scripting')), 'scripting');
    }
  });

  it.each(['script', 'Script', 'condition', 'pre_script', 'post_script', 'advanced_condition'])('changing the %s of a scheduled job needs SCRIPTING', async (field) => {
    const args = { sys_id: ID, fields: { active: false, [field]: 'gs.info(1);' } };
    refused(await call('snow_rpt_scheduled_job_modify', args, without('scripting')), 'scripting');
  });

  it('(control) changing anything else of a scheduled job needs WRITE alone', async () => {
    const r = await call('snow_rpt_scheduled_job_modify', { sys_id: ID, fields: { active: false, description: 'x' } }, WRITE_ONLY);
    expect(r.code).toBe('RETURNED');
    expect(r.writes).toMatchObject([{ op: 'update', table: 'sysauto', data: { active: false, description: 'x' } }]);
  });
});

describe('what is written about the switches', () => {
  it.each(['packages/snowarch/src/cli/preset-ui.ts', 'packages/contract/gen/protocols.mjs', 'docs/MODES-AND-PRESETS.md'])(
    '%s: which tool writes a test, and what each needs', (file) => {
      const text = readFileSync(join(TOOLS_DIR, '../../../..', file), 'utf8').replace(/\s+/g, ' ');
      expect(text).not.toMatch(/no ATF authoring tool/);
      expect(text).toContain('create tests and steps with the two ATF tools (these need WRITE as well, and SCRIPTING for a step '
        + 'that runs a server script)');
      expect(text).toContain('Changing or deleting an existing test record goes through the generic record tools and needs WRITE and ATF.');
    });

  it('(control) the sentence is what the tools ask for', async () => {
    const gate = (name: string) => collectToolCatalog().find((t) => t.name === name)!.gate;
    for (const [name, args] of [['snow_atf_atf_test_add', { name: 'x' }], ['snow_atf_atf_step_add', { test: ID, step_config: 'x' }]] as const) {
      expect(gate(name)).toBe('atf');
      for (const flag of ['atf', 'WRITE_ENABLED'] as const) {
        const flags: Flags = flag === 'atf' ? without('atf') : { ...expandPreset('full'), WRITE_ENABLED: 'false' };
        const r = await call(name, args, flags);
        expect([name, r.code, r.asked]).toEqual([name, flag === 'atf' ? 'ATF_NOT_ENABLED' : 'WRITE_NOT_ENABLED', 0]);
      }
    }
  });
});

describe('ARC-09-C377 — the plan of a playbook asks as the tool does', () => {
  it.each([['pre_script', ['scripting']], ['description', []]])('a scheduled job, field %s', (field, families) => {
    expect(switchesFor('snow_rpt_scheduled_job_modify', { sys_id: ID, fields: { [field]: 'x' } }).families).toEqual(families);
  });
});

describe('the presets', () => {
  it('pdi-developer has NOW_ASSIST off: its tables are refused, and the command names full', async () => {
    const args = { table: 'sn_aia_agent', fields: { name: 'x' } };
    const r = await call('snow_core_record_add', args, expandPreset('pdi-developer'), 'pdi-developer');
    refused(r, 'now_assist');
    expect(r.message).toContain('instance set-preset pdi full');
  });

  it('(control) the other three switches are on in pdi-developer, and all four in full', async () => {
    for (const preset of ['pdi-developer', 'full'] as const) {
      for (const [family, table] of EACH_FAMILY.filter(([f]) => preset === 'full' || f !== 'now_assist')) {
        const r = await call('snow_core_record_add', { table, fields: { name: 'x' } }, expandPreset(preset), preset);
        expect(r.code, `${preset}: ${table} (${family})`).toBe('RETURNED');
      }
    }
  });

  it.each(['snow_core_record_add', 'snow_core_record_modify', 'snow_core_record_remove', 'snow_fluent_request_batch'])(
    'the description of %s says that a table has a switch, and the gate stays write', (name) => {
      const tool = collectToolCatalog().find((t) => t.name === name)!;
      expect(tool.gate).toBe('write');
      expect(tool.description).toMatch(/refused when its switch is off.*SCRIPTING.*CMDB_WRITE.*ATF.*NOW_ASSIST/);
    });
});
