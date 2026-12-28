// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C343: which tables, columns and values each tool uses (tests/fixtures/table-needs.json, found by calling the
 * tool), and whether an instance has them (tests/fixtures/table-facts.json, read once by scripts/read-table-facts.mjs).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { beforeAll, expect, it, vi } from 'vitest';
import { collectToolCatalog } from '../../src/tools/index.js';
import { useLicensedSession } from '../helpers/licensed-session.js';
import { refused } from '../helpers/no-programs.js';
import { needsOf, needsOfEveryWrite, written, type Uses } from '../helpers/tool-harness.js';

// A tool that starts a program of this machine, or asks the network past the harness, is refused and noted.
vi.mock('node:child_process', async () => (await import('../helpers/no-programs.js')).noPrograms());
vi.mock('../../src/servicenow/http.js', async () => (await import('../helpers/no-programs.js')).refusing('snFetch', 'resetHttpDispatcher', 'proxyConfigured'));

useLicensedSession();
const NEEDS = new URL('../fixtures/table-needs.json', import.meta.url);
const FACTS = new URL('../fixtures/table-facts.json', import.meta.url);
const now: Record<string, Uses | string> = {};

beforeAll(async () => {
  now['before every write'] = await needsOfEveryWrite();
  for (const tool of collectToolCatalog()) {
    const uses = await needsOf(tool);
    now[tool.name] = refused.length > 0 ? `tries ${[...new Set(refused.splice(0))].join(', ')}` : uses;
  }
}, 120_000);

it('table-needs.json says what every tool uses', () => {
  const lines = Object.entries(now).map(([tool, uses]) => `${JSON.stringify(tool)}: ${JSON.stringify(uses)}`);
  if (process.env.RENEW_TABLE_NEEDS) writeFileSync(NEEDS, `{\n${lines.join(',\n')}\n}\n`);
  const kept = JSON.parse(readFileSync(NEEDS, 'utf8'));
  const stale = [...new Set([...Object.keys(kept), ...Object.keys(now)])].filter((t) => JSON.stringify(kept[t]) !== JSON.stringify(now[t]));
  expect(stale, 'these tools use other tables, columns or values than the file says: renew it with RENEW_TABLE_NEEDS=1 in '
    + 'the environment of this test, and read the change').toEqual([]);
});

it('tells the choice of a tool from the words of the caller', () => {
  expect(now.snow_cmdb_reconcile).toMatchObject({
    cmdb_ci: { write: { install_status: ['7'], operational_status: ['6'] } },
    cmdb_rel_ci: { filter: { child: [], parent: [] }, read: { child: [], parent: [], type: [] }, write: { parent: [] } },
  });
  expect(now.snow_us_active_update_set_ensure).toMatchObject({ sys_update_set: { filter: { state: ['in progress'], sys_created_by: [] } } });
  expect(now.snow_core_record_add).toBe('only the table that the caller names');
});

it('a tool that writes one table of its own says which: the line of the change record takes it from there', () => {
  const wrong = collectToolCatalog().filter((t) => t.mutates && !t.unsupported).flatMap((t) => {
    const tables = written[t.name] ?? [];
    const own = tables.length === 1 && tables[0] !== 'callers_table' ? tables[0] : undefined;
    return t.table === own ? [] : [`${t.name} declares ${t.table ?? 'none'} and writes ${tables.join(', ') || 'through another endpoint'}`];
  });
  expect(wrong).toEqual(['snow_ntf_attachment_upload declares sys_attachment and writes through another endpoint',
    'snow_deploy_app_batch_install declares sys_batch_install_plan and writes through another endpoint']);
});

it('gets through every tool but these', () => {
  const refused = Object.entries(now).filter(([, uses]) => /^(refuses|never|tries)/.test(String(uses)));
  expect(Object.fromEntries(refused)).toEqual({
    snow_core_natural_language_modify: 'refuses every call: NOT_IMPLEMENTED',
    snow_core_instance_switch: 'refuses every call: UNKNOWN_INSTANCE',
    // The steps are the tools that the caller names, and there is none that is called like a made-up word.
    snow_orch_playbook_add: 'refuses every call: INVALID_REQUEST',
    snow_orch_playbook_exec: 'refuses every call: INVALID_REQUEST',
    ...Object.fromEntries(collectToolCatalog().filter((t) => t.unsupported).map((t) => [t.name, 'refuses every call: UNSUPPORTED_ON_THIS_INSTANCE'])),
    ...Object.fromEntries(['explain', 'init', 'build', 'validate'].map((x) => [`snow_fluent_${x}`, 'never called here: it starts the ServiceNow SDK on this machine'])),
  });
});

/**
 * Tables that a page names, of products that a developer instance may not get: "Many ServiceNow® Store applications cannot be installed to PDIs"
 * (`markdown/application-development/activating_a_pdi_plugin_from_the_developer_site.md`). A name that stands on no page is not accepted here:
 * `sn_vul_scan_request` and `sn_devops_deploy_task` stay missing until an instance has them.
 */
const ABSENT: Record<string, string[]> = {
  // markdown/security-management/vulnerability-response/installed-with-vr.md:1644, :1960
  'Vulnerability Response': ['sn_vul_entry', 'sn_vul_vulnerable_item'],
  // markdown/it-service-management/devops-change-velocity/devops-cloning.md
  'DevOps Change Velocity': ['sn_devops_pipeline'],
};

it('an absence is accepted by the name of a table that a tool uses', () => {
  const used = new Set(Object.values(now).flatMap((uses) => (typeof uses === 'string' ? [] : Object.keys(uses))));
  expect(Object.values(ABSENT).flat().filter((table) => !used.has(table))).toEqual([]);
});

const waits = existsSync(FACTS) ? '' : ' (skipped: waits for table-facts.json, which the owner reads once from a developer instance)';
it.skipIf(waits)(`an instance has every table, column and choice value that a tool uses${waits}`, async () => {
  const { missing } = await import(new URL('../../scripts/read-table-facts.mjs', import.meta.url).href);
  expect(missing(now, JSON.parse(readFileSync(FACTS, 'utf8')), Object.values(ABSENT).flat()).missing).toEqual([]);
});
