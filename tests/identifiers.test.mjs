// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
// ARC-09-C81 — the roster's identifiers against the bundled corpus. Every outcome the check allows
// is planted here once on each side: the excuse that holds, and the same shape that must fail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDir } from '../tools/snowarch/tests/helpers/temp.mjs';
import {
  MARKER, PLATFORM_PREFIXES, PROPOSED, REASONS, checkAllowList, corpusIndex, formatIdentifiers, readAllowList,
  rosterWants, scanRoster, verifyIdentifiers,
} from '../tools/snowarch/lib/docs/identifiers.mjs';
import { SPARSE, sparseOf } from '../tools/snowarch/lib/docs/status.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CORPUS = join(ROOT, 'vendor', 'ServiceNowDocs');
const HAS_CORPUS = existsSync(join(CORPUS, 'markdown'));
// ARC-09-C244 — the guard reads the whole corpus. A sparse checkout holds only the cited areas, so the real-roster
// cases run where the whole corpus is on disk, and say why they did not anywhere else.
const WHOLE_CORPUS = HAS_CORPUS && ![SPARSE.cone, SPARSE.pattern].includes(sparseOf(CORPUS));
const NOT_WHOLE = HAS_CORPUS ? 'the guard reads the whole corpus; this checkout\'s is sparse'
  : 'the plant needs the bundled corpus; this cell has none';

// The allow-list's size by reason. A change here is a decision about the roster, made in review.
// ARC-09-C144 added 15 example-name entries: names an example invents, written as words (a flow, an action, an alias).
// ARC-09-C244 took two payload-key entries out, affected_ci and validation_errors: the whole corpus prints both.
// ARC-09-C324 took one example name out, atlas_api: the Integration Specialist's example no longer writes it.
const EXPECTED = { 'example-field': 9, 'payload-key': 21, 'example-role': 3, 'script-variable': 5, 'example-name': 62, 'script-code': 12 };
// The excuses the real roster rests on, by kind (sites), and the absent names written only in capitals
// or in mixed case. A new member of either is a decision made in review, as a new allow-list entry is:
// the marker covers its whole line, and a platform name retyped in capitals is never looked at.
// ARC-09-C117 moved `tool` from 6 to 18. The live-verification paragraph names `snow_core_records_query` and
// `snow_disco_table_discover` in each of the six gateways' Part 2, the owner having approved its words.
// ARC-09-C166 moved `tool` from 18 to 28 and `marker` from 7 to 8: the Now Assist Specialist's build manifest names
// the two AI Agent Studio build tools and the §2.2 calls (five sites in SKILL.md, five in EXAMPLES.md — Examples 2
// and 4), and its instance model marks `sn_aia_version`, which the corpus does not print (PN-17).
// The 96d3212 corpus bump (2026-11-15) took `glued` from 1 to 0: insurance-application-case-task-layers.md printed
// `sn_ins_siu_task` on its own (line 410), so the one glued entry went stale and `docs verify` refused it. The c85139f bump (2026-11-28) took it
// from 0 back to 1: that page is gone, and the corpus prints the name only glued to its label (`SIU Tasksn\_ins\_siu\_task`, in
// components-installed-personal-lines-claims.md line 302 and components_installed_with_commercial_lines_claims.md line 301), so `docs verify` refused it as unexcused.
// ARC-09-C324 took two marker sites out: the HR skill named `sub_state` six times, two of them only a repetition. The marker still stands where the rule does.
const EXCUSES = { tool: 28, marker: 6, proposed: 4, glob: 5, glued: 1, placeholder: 4, 'script-code': 19 };
const CAPITALS = {
  // ARC-09-C324 took REST_OUT out: the capability of a MID Server is called REST in the documentation.
  // ARC-09-C117 added LICENCE_NOT_VALID: the live-verification paragraph says no read runs under it.
  // ARC-09-C166 added NOW_ASSIST_ENABLED and WRITE_ENABLED: the build manifest names the two preset flags its tools need.
  constant: ['AT_RISK', 'BODY_SHA256', 'CMDB_WRITE', 'FLAG_DEPENDENCY_VIOLATION', 'GET_TICKET', 'LICENCE_NOT_VALID', 'NOW_ASSIST',
    'NOW_ASSIST_ENABLED', 'POST_CLOSE_TICKET', 'POST_TICKET', 'PRESET_FLAGS_MISMATCH', 'PUT_TICKET', 'WAR_ROOM',
    'WRITE_ENABLED'],
  mixed: ['Discovery_Custom', 'System_Ext'],
};
// What the two C104 arms rest on in the real roster. A change is a decision made in review.
// The fill-in (2026-10-14) took the ITSM skill's notifications and auto-close from the corpus: +3 dotted names, each in it.
// ARC-09-C250 (M) took its two assignment notifications from the corpus: +2 dotted names, each in it.
// ARC-09-C250 (M, R17) quotes `current.rfc` from a documented Problem-form example: +1 dotted name, in the corpus.
// ARC-09-C324 (+1 = 33): `change_request.parent` came, a field that the corpus prints.
// ARC-09-C324, the other skills (+2 = 35): names came and went with their sentences; each is printed by the corpus or a variable in example code.
const DOTTED_REAL = { checked: 35, scriptCode: 12 };   // 12 variables in example code, on 19 sites
// ARC-09-C148 put it back to 14: C144's citation c_Business-portal-NotifPref.md had put NotifPref in sight, and a
// backticked corpus path is now unread whole.
// ARC-09-C250 (M2, F8d) names EmployeeWorks, a product the corpus prints on 120 pages: +1 camelcase name.
// ARC-09-C324 (-2 = 13): SolarWinds and CloudWatch stood in one sentence of the ITOM skill on event connectors; it names SCOM and AWS now.
// ARC-09-C324, the other skills (-1 = 12): "OpenAI Direct" was the example of a provider of one's own; it is "an LLM on the client's own keys" now.
// ARC-09-C359 (+2 = 14): GitHub and GitLab, two of the source control systems that the release manager's skill names now; the corpus prints both.
const CAMEL_REAL = { checked: 15, excused: 3 };         // SnSysId, AceGrid, GlobalCo: names an example invents. ARC-09-C411, C412: one came, printed by the corpus
// What the C144 arm rests on: the names written as words, and the 14 an example invents (15 entries; SLA Risk Badge in two files).
// ARC-09-C250 (M, R16) quotes three ITSM Mobile Agent major incident notifications: +3 spaced names, each in the corpus.
// ARC-09-C324 (75 to 73): four names left a quoted place, in four sentences that were reworded, and two came.
// ARC-09-C324, the other skills (73 to 85): 15 names came, each printed by the corpus, and three went with their sentences.
// ARC-09-C358, C359 (85 to 87): Product Idea, Strategy Execution and ServiceNow Otto for FSO came, each printed by the corpus, and ServiceNow Otto alone went.
const SPACED_REAL = { checked: 87, excused: 14 };
const kinds = (r) => r.excused.reduce((a, e) => (e.by === 'allow-list' ? a : { ...a, [e.by]: (a[e.by] ?? 0) + 1 }), {});

// A fixture corpus small enough to read: two `cmdb_ci_cloud_` names (a family), one `cmdb_ci_lone_`
// name (a family of one), five `sn_demo.` names (a namespace), a glued label, and the tables a
// field is written on.
const PAGE = [
  'The Incident [incident] table and the Users [sys_user] table.',
  'Cloud classes: cmdb_ci_cloud_database and cmdb_ci_cloud_vm. One lone class: cmdb_ci_lone_thing.',
  'Roles: sn_demo.admin, sn_demo.agent, sn_demo.viewer, sn_demo.writer, sn_demo.reader.',
  'Plugin com.snc.real_plugin is required.',
  'SIU Tasksn\\_demo\\_siu\\_task — Stores tasks.',
  'Also present: present_plain_name, incident_state and sys_audit.',
  'The HR Case [hr_case] table; its event hr_case.reopened. The current record.',
  'The Account [customer_account] table, and the ServiceNow platform with GlideRecord.',
].join('\n');
const PREFIXES = ['sn', 'sys', 'cmdb', 'incident'];
const TOOLS = new Set(['snow_core_capabilities_read']);

function fixture(t, skill, { corpus = PAGE, other = null } = {}) {
  const dir = tempDir('c81-ids-', t);
  mkdirSync(join(dir, '.claude', 'skills', 'fx'), { recursive: true });
  writeFileSync(join(dir, '.claude', 'skills', 'fx', 'SKILL.md'), skill);
  if (other !== null) {
    mkdirSync(join(dir, '.claude', 'skills', 'fy'), { recursive: true });
    writeFileSync(join(dir, '.claude', 'skills', 'fy', 'SKILL.md'), other);
  }
  if (corpus !== null) {
    mkdirSync(join(dir, 'vendor', 'ServiceNowDocs', 'markdown', 'area'), { recursive: true });
    writeFileSync(join(dir, 'vendor', 'ServiceNowDocs', 'markdown', 'area', 'page.md'), corpus);
  }
  return dir;
}
const FILE = '.claude/skills/fx/SKILL.md';
const run = (root, opts = {}) => verifyIdentifiers({ root, tools: TOOLS, prefixes: PREFIXES, allow: [], glued: [], ...opts });
const names = (r) => r.unexcused.map((u) => u.identifier);

test('ARC-09-C244 — on a sparse checkout the guard says it did not check, and fails only on its own list', (t) => {
  const dir = fixture(t, 'Use `sys_user` and `sn_invented_table`.\n');
  for (const shape of [SPARSE.cone, SPARSE.pattern]) {
    const r = run(dir, { shape });
    assert.equal(r.status, 'sparse', shape);
    assert.deepEqual(names(r), [], 'nothing is judged against the cited areas alone');
    const f = formatIdentifiers(r);
    assert.match(f.text, /^identifiers: not checked — the corpus is sparse; the guard reads the whole corpus$/m);
    assert.equal(f.code, 0);
  }
  // The list's own errors count whatever the corpus: an entry for a name the roster does not write.
  const listed = run(dir, { shape: SPARSE.cone, allow: [{ file: FILE, identifier: 'never_written_here', reason: 'payload-key' }] });
  assert.ok(listed.allowErrors.length > 0, 'the plant made no list error');
  assert.equal(formatIdentifiers(listed).code, 1);
  // ...and the whole corpus, or a fixture with no checkout, is judged as before.
  assert.deepEqual(names(run(dir, { shape: SPARSE.full })), ['sn_invented_table']);
  assert.deepEqual(names(run(dir)), ['sn_invented_table']);
});

test('a name the corpus has passes; a platform-prefixed name it lacks fails, whatever else is on the line', (t) => {
  const r = run(fixture(t, 'Use `sys_user` and `sn_invented_table`.\n'));
  assert.deepEqual(names(r), ['sn_invented_table']);
  assert.match(formatIdentifiers(r).text, /^UNEXCUSED \.claude\/skills\/fx\/SKILL\.md:1 sn_invented_table — platform-prefixed/m);
  // ARC-09-C361 — `docs lookup` finds a name that a page prints run together with its label; this check knows only the list, so it names it.
  assert.match(formatIdentifiers(r).text, /when `docs lookup` says it is PRINTED run together with its label, a glued entry in identifier-allowlist\.json$/m);
  assert.equal(formatIdentifiers(r).code, 1);
});

test('tier 1: the marker on the line and a contract tool pass; the marker on another line does not', (t) => {
  const ok = run(fixture(t, `Use \`sn_cone_silent\` (${MARKER}).\nCall \`snow_core_capabilities_read\`.\n`));
  assert.deepEqual(names(ok), []);
  const bad = run(fixture(t, `Use \`sn_cone_silent\`.\n(${MARKER})\n`));
  assert.deepEqual(names(bad), ['sn_cone_silent']);
  // The marker covers its line, so a second name rides along; the trace shows it, and the real-tree
  // test holds the count of marker sites.
  const two = run(fixture(t, `Use \`sn_cone_silent\` and \`sn_ride_along\` (${MARKER}).\n`));
  assert.deepEqual(two.excused.filter((e) => e.by === 'marker').map((e) => e.identifier), ['sn_cone_silent', 'sn_ride_along']);
});

test('capitalised and mixed-case absent names are listed by spelling, not looked at as platform claims', (t) => {
  const r = run(fixture(t, 'Flags `SN_DEMO_SHOUTED` and `Sn_Demo_Mixed`, and the corpus name `SYS_USER`.\n'));
  assert.deepEqual(names(r), []);
  assert.deepEqual(r.capitals, { constant: ['SN_DEMO_SHOUTED'], mixed: ['Sn_Demo_Mixed'] });
});

test('tier 1: a name declared PROPOSED once covers its file; no phrase, no pass', (t) => {
  const declared = `Proposed table: \`sn_demo_new_table\` (${PROPOSED}).\nIts columns live on \`sn_demo_new_table\`.\n`;
  const r = run(fixture(t, declared, { other: 'Elsewhere: `sn_demo_new_table`.\n' }));
  assert.deepEqual(r.unexcused.map((u) => `${u.file}:${u.line} ${u.identifier}`), ['.claude/skills/fy/SKILL.md:1 sn_demo_new_table'],
    'the declaration covers its own file and no other');
  assert.deepEqual(names(run(fixture(t, 'Proposed table: `sn_demo_new_table` (proposed).\n'))), ['sn_demo_new_table'], 'the phrase is exact');
  // It declares the name it is attached to, and no other name on its line.
  const after = run(fixture(t, `Proposed: \`sn_demo_new_table\` (${PROPOSED}; supersedes \`sn_demo_wrong_table\`).\n`));
  assert.deepEqual(names(after), ['sn_demo_wrong_table']);
  const before = run(fixture(t, `\`sn_demo_wrong_table\` is replaced by \`sn_demo_new_table\` (${PROPOSED}).\n`));
  assert.deepEqual(names(before), ['sn_demo_wrong_table']);
});

test('an example-field entry may name a table its file declares PROPOSED, and no other platform table', (t) => {
  const dir = fixture(t, `Proposed table: \`sn_demo_new_table\` (${PROPOSED}), with \`new_column\`; see also \`sn_demo_other\`.\n`);
  const entry = (table) => ({ file: FILE, identifier: 'new_column', reason: 'example-field', table });
  assert.deepEqual(run(dir, { allow: [entry('sn_demo_new_table')] }).allowErrors, []);
  assert.match(run(dir, { allow: [entry('sn_demo_unknown')] }).allowErrors[0].why, /declared proposed in that file/);
});

test('tier 1 has no allow-list: an entry for a platform-prefixed name is itself an error', (t) => {
  const dir = fixture(t, 'Use `sn_invented_table`.\n');
  const r = run(dir, { allow: [{ file: FILE, identifier: 'sn_invented_table', reason: 'example-name' }] });
  assert.deepEqual(names(r), ['sn_invented_table']);
  assert.match(r.allowErrors[0].why, /platform-prefixed name has no allow-list/);
});

test('tier 2: each of the six reasons excuses its name, and an unlisted one fails', (t) => {
  const dir = fixture(t, [
    'The `x_acme_app_ledger` table has `ledger_status`.',
    'The payload carries `order_ref`; the example role is `gsc_operator`.',
    '```javascript\nvar row_count = 0;\n```',
    'The index is `idx_ledger_status`; also `unlisted_name`.',
    'The step sets `current.approval` after `current.u_flag_x`.',
  ].join('\n'));
  const allow = [
    { file: FILE, identifier: 'ledger_status', reason: 'example-field', table: 'x_acme_app_ledger' },
    { file: FILE, identifier: 'order_ref', reason: 'payload-key' },
    { file: FILE, identifier: 'gsc_operator', reason: 'example-role' },
    { file: FILE, identifier: 'row_count', reason: 'script-variable' },
    { file: FILE, identifier: 'idx_ledger_status', reason: 'example-name' },
    { file: FILE, identifier: 'current.approval', reason: 'script-code' },
  ];
  assert.deepEqual(Object.keys(REASONS).sort(), [...new Set(allow.map((e) => e.reason))].sort(), 'one plant per reason');
  const r = run(dir, { allow });
  assert.deepEqual(names(r), ['unlisted_name']);
  assert.deepEqual(r.allowErrors, []);
});

test('an example-field entry names an x_/u_ table that its file writes', (t) => {
  const dir = fixture(t, 'The `x_acme_app_ledger` table has `ledger_status`.\n');
  const errs = (table) => run(dir, { allow: [{ file: FILE, identifier: 'ledger_status', reason: 'example-field', ...(table ? { table } : {}) }] })
    .allowErrors.map((e) => e.why);
  assert.deepEqual(errs('x_acme_app_ledger'), []);
  assert.match(errs(null)[0], /names the example's own table/);
  assert.match(errs('incident')[0], /names the example's own table/);
  assert.match(errs('x_acme_other_table')[0], /does not write the table x_acme_other_table/);
});

test('rule 4: a field written on a corpus name takes no example reason, even an example-field entry', (t) => {
  const dir = fixture(t, 'The flag `incident.assigned_late` and `x_acme_app_ledger`.\n');
  const allow = [{ file: FILE, identifier: 'assigned_late', reason: 'example-field', table: 'x_acme_app_ledger' }];
  const r = run(dir, { allow });
  assert.deepEqual(names(r), ['assigned_late']);
  assert.match(r.unexcused[0].why, /written on incident/);
  assert.deepEqual(names(run(fixture(t, `The flag \`incident.assigned_late\` (${MARKER}).\n`))), [], 'the marker answers it');
  assert.deepEqual(names(run(fixture(t, 'The flag `incident.u_assigned_late`.\n'))), [], 'a custom field is custom');
});

test('qualified names are looked up whole: a wrong com. id fails; x_ and placeholder names are custom as a whole', (t) => {
  assert.deepEqual(names(run(fixture(t, 'Activate `com.snc.real_plugin`.\n'))), []);
  assert.deepEqual(names(run(fixture(t, 'Activate `com.snc.wrong_plugin`.\n'))), ['com.snc.wrong_plugin']);
  assert.deepEqual(names(run(fixture(t, 'Give `sn_demo.agent`.\n'))), []);
  assert.deepEqual(names(run(fixture(t, 'Give `sn_demo.ghost_role`.\n'))), ['sn_demo.ghost_role'], 'both halves may exist; the pair does not');
  assert.deepEqual(names(run(fixture(t, 'Set `x_acme_app.some_property_name`.\n'))), []);
  assert.deepEqual(names(run(fixture(t, 'Scoped: `x_<vendor>_<app>_business_severity`.\n'))), [], 'adjacent to the placeholder');
  assert.deepEqual(names(run(fixture(t, 'Scoped: `x_<vendor>_<app>_x` and later `business_severity`.\n'))), ['business_severity'],
    'a bare fragment elsewhere needs its own excuse');
});

test('a <stem>_* glob passes over a family of two or more; a family of one, none, or a bare stem fails', (t) => {
  assert.deepEqual(names(run(fixture(t, 'The `cmdb_ci_cloud_*` classes.\n'))), []);
  assert.deepEqual(names(run(fixture(t, 'The `cmdb_ci_lone_*` classes.\n'))), ['cmdb_ci_lone_*'], 'a family of one is a name');
  assert.deepEqual(names(run(fixture(t, 'The `cmdb_ci_ghost_*` classes.\n'))), ['cmdb_ci_ghost_*'], 'an empty family');
  assert.deepEqual(names(run(fixture(t, 'The `cmdb_ci_cloud` classes.\n'))), ['cmdb_ci_cloud'], 'the asterisk must be at the site');
});

test('a declared glued name passes while the page prints it glued, and is stale once it does not', (t) => {
  const glued = [{ identifier: 'sn_demo_siu_task', glued: 'tasksn_demo_siu_task', page: 'markdown/area/page.md' }];
  const ok = run(fixture(t, 'Table `sn_demo_siu_task`.\n'), { glued });
  assert.deepEqual([names(ok), ok.stale], [[], []]);
  const fixed = run(fixture(t, 'Table `sn_demo_siu_task`.\n', { corpus: PAGE.replace('Tasksn\\_demo', 'Task sn\\_demo') }), { glued });
  assert.deepEqual(names(fixed), [], 'upstream un-glued it: the name is now found');
  assert.match(fixed.stale[0].why, /corpus has the name itself now/);
  const gone = run(fixture(t, 'Table `sn_demo_siu_task`.\n', { corpus: PAGE.replace(/SIU Task.*\n/, '') }), { glued });
  assert.deepEqual(names(gone), ['sn_demo_siu_task']);
  assert.match(gone.stale[0].why, /no longer prints "tasksn_demo_siu_task"/);
});

test('an allow-listed name the corpus has is stale, and so is a declared prefix that begins no corpus name', (t) => {
  const r = run(fixture(t, 'Use `present_plain_name` and `ordinary_name`.\n'),
    { allow: [{ file: FILE, identifier: 'ordinary_name', reason: 'example-name' }, { file: FILE, identifier: 'present_plain_name', reason: 'example-name' }] });
  assert.deepEqual(r.stale.map((x) => x.identifier), ['present_plain_name']);
  assert.match(r.stale[0].why, /corpus has this name/);
  const p = run(fixture(t, 'Nothing here.\n'), { prefixes: [...PREFIXES, 'zzz'] });
  assert.deepEqual(p.deadPrefixes, ['zzz']);
  assert.match(formatIdentifiers(p).text, /^PREFIX zzz — begins no corpus name/m);
});

test('with no corpus the check examines nothing, says so, and still checks the allow-list against the roster', (t) => {
  const dir = fixture(t, 'Use `sn_invented_table`.\n', { corpus: null });
  const r = run(dir, { allow: [{ file: FILE, identifier: 'not_written_here', reason: 'example-name' }] });
  assert.equal(r.status, 'missing');
  assert.equal(r.checked, 0);
  assert.deepEqual(r.unexcused, []);
  const { text, code } = formatIdentifiers(r);
  assert.match(text, /identifiers: examined nothing — the corpus is absent/);
  assert.match(text, /^ALLOW \.claude\/skills\/fx\/SKILL\.md not_written_here — the file does not write this name/m);
  assert.equal(code, 1);
});

test('every excuse is reported with its kind and its site', (t) => {
  const dir = fixture(t, [
    'Call `snow_core_capabilities_read`.',
    `Use \`sn_cone_silent\` (${MARKER}).`,
    'The `cmdb_ci_cloud_*` classes.',
    'Table `sn_demo_siu_task`.',
    `Proposed table: \`sn_demo_new_table\` (${PROPOSED}).`,
    'Scoped: `x_<vendor>_<app>_business_severity`.',
    'Example index `idx_ledger_status`.',
  ].join('\n'));
  const r = run(dir, {
    glued: [{ identifier: 'sn_demo_siu_task', glued: 'tasksn_demo_siu_task', page: 'markdown/area/page.md' }],
    allow: [{ file: FILE, identifier: 'idx_ledger_status', reason: 'example-name' }],
  });
  assert.deepEqual(r.unexcused, []);
  assert.deepEqual(r.excused.map((e) => `${e.line} ${e.by} ${e.identifier}`).sort(), [
    '1 tool snow_core_capabilities_read', '2 marker sn_cone_silent', '3 glob cmdb_ci_cloud_*', '4 glued sn_demo_siu_task',
    '5 proposed sn_demo_new_table', '6 placeholder business_severity', '7 allow-list idx_ledger_status',
  ]);
});

test('the real allow-list holds against the real roster, on every cell, with the corpus or without it', () => {
  const { allow, glued } = readAllowList();
  assert.deepEqual(checkAllowList(allow, scanRoster(ROOT), { glued }), []);
  const counts = Object.fromEntries(Object.keys(REASONS).map((k) => [k, allow.filter((e) => e.reason === k).length]));
  assert.deepEqual(counts, EXPECTED);
  assert.equal(allow.length, Object.values(EXPECTED).reduce((a, b) => a + b, 0));
});

// ARC-09-C144's plant: an invented baseline notification. The one real-corpus index asks for it too, so the
// plant reads the corpus once with everything else.
const PLANTED = 'Major Incident Escalated to Duty Manager';
let realIndex;
const realIndexOnce = () => (realIndex ??= (() => {
  const wants = rosterWants(scanRoster(ROOT));
  return corpusIndex(CORPUS, { ...wants, spaced: new Set([...(wants.spaced ?? []), PLANTED]) });
})());

test('the real roster against the bundled corpus: nothing unexcused, nothing stale, every prefix live', () => {
  const r = verifyIdentifiers({ root: ROOT, ...(WHOLE_CORPUS ? { index: realIndexOnce() } : {}) });
  if (HAS_CORPUS && !WHOLE_CORPUS) {
    // ARC-09-C244 — a sparse checkout is not judged: the guard says so and passes on its own list's errors.
    assert.equal(r.status, 'sparse');
    assert.match(formatIdentifiers(r).text, /^identifiers: not checked — the corpus is sparse; the guard reads the whole corpus$/m);
    return;
  }
  if (!HAS_CORPUS) {
    // A cell without the corpus examines nothing and must say so; CI's release rehearsal runs the
    // real check through `docs verify` after it syncs the corpus.
    assert.equal(r.status, 'missing');
    assert.match(formatIdentifiers(r).text, /examined nothing/);
    return;
  }
  assert.deepEqual(r.unexcused, []);
  assert.deepEqual(r.stale, []);
  assert.deepEqual(r.deadPrefixes, []);
  assert.equal(r.status, 'ok');
  assert.match(formatIdentifiers(r).text, /^identifiers: checked \d+ \| unexcused 0$/m);
  assert.equal(PLATFORM_PREFIXES.length, 36);
  assert.deepEqual(kinds(r), EXCUSES);
  assert.deepEqual(r.capitals, CAPITALS);
});

test('a ride-along on a marker line, and a platform name retyped in capitals, each move what the real-tree test holds', (t) => {
  if (!WHOLE_CORPUS) { t.skip(NOT_WHOLE); return; }
  const dir = tempDir('c81-ride-', t);
  cpSync(join(ROOT, '.claude'), join(dir, '.claude'), { recursive: true });
  const hr = join(dir, '.claude', 'skills', 'hrsd-specialist', 'SKILL.md');
  const text = readFileSync(hr, 'utf8');
  assert.ok(text.includes('- `employment_status` — not documented'), 'the marker line this plant edits');
  writeFileSync(hr, text.replace('- `employment_status` — not documented',
    '- `employment_status` and `sn_hr_core_wrong_table_y` — not documented'));
  const csm = join(dir, '.claude', 'skills', 'csm-specialist', 'SKILL.md');
  writeFileSync(csm, `${readFileSync(csm, 'utf8')}\nAlso \`SN_CUSTOMERSERVICE_CONTRACT\` and \`Sn_Entitlement_Condition\`.\n`);
  const r = verifyIdentifiers({ root: dir, corpusDir: CORPUS, index: realIndexOnce() });
  assert.deepEqual(r.unexcused, [], 'the guard alone lets all three through');
  assert.deepEqual(kinds(r), { ...EXCUSES, marker: EXCUSES.marker + 1 }, 'the ride-along is one more marker site');
  assert.deepEqual(r.capitals, {
    constant: [...CAPITALS.constant, 'SN_CUSTOMERSERVICE_CONTRACT'].sort(),
    mixed: [...CAPITALS.mixed, 'Sn_Entitlement_Condition'].sort(),
  });
});

test('the regression this guards: `sn_customerservice_contract` back in the CSM skill fails', (t) => {
  if (!WHOLE_CORPUS) { t.skip(NOT_WHOLE); return; }
  const dir = tempDir('c81-plant-', t);
  cpSync(join(ROOT, '.claude'), join(dir, '.claude'), { recursive: true });
  const skill = join(dir, '.claude', 'skills', 'csm-specialist', 'SKILL.md');
  writeFileSync(skill, `${readFileSync(skill, 'utf8')}\nContracts live in \`sn_customerservice_contract\`.\n`);
  const r = verifyIdentifiers({ root: dir, corpusDir: CORPUS, index: realIndexOnce() });
  assert.deepEqual(r.unexcused.map((u) => `${u.file} ${u.identifier}`),
    ['.claude/skills/csm-specialist/SKILL.md sn_customerservice_contract']);
});

// ── ARC-09-C104 — the two shapes the guard could not see ─────────────────────────────────────────
// A dotted name whose right half has no underscore (`hr_case.opened`) and a CamelCase name
// (`ChangeSchedule`) were never looked up: the guard tokenises on underscores. Each arm below is
// planted on both sides — the claim that must fail, and the near-miss that must not.

const dottedNames = (r) => r.dotted.unexcused.map((u) => u.identifier);
const camelNames = (r) => r.camel.unexcused.map((u) => u.identifier);

test('dotted arm: a table.word the corpus does not print fails; the marker or the corpus answers it', (t) => {
  const bad = run(fixture(t, 'Baseline notification `hr_case.opened` fires on creation.\n'));
  assert.deepEqual(dottedNames(bad), ['hr_case.opened']);
  assert.deepEqual(names(bad), [], 'the underscore check has nothing to say about it');
  assert.equal(bad.status, 'fail');
  assert.match(formatIdentifiers(bad).text, /^UNEXCUSED \.claude\/skills\/fx\/SKILL\.md:1 hr_case\.opened — a dotted name the corpus does not print/m);
  assert.equal(formatIdentifiers(bad).code, 1);
  assert.deepEqual(dottedNames(run(fixture(t, `Baseline notification \`hr_case.opened\` (${MARKER}).\n`))), []);
  assert.deepEqual(dottedNames(run(fixture(t, 'The event `hr_case.reopened` fires.\n'))), [], 'the corpus prints this one');
  assert.deepEqual(dottedNames(run(fixture(t, `(${MARKER})\nBaseline notification \`hr_case.opened\`.\n`))), ['hr_case.opened'], 'another line');
});

test('dotted arm: a left half the corpus does not name, a fence, a path and a number are not looked at', (t) => {
  const r = run(fixture(t, [
    'Call `acme.widget` and `gs.info` in the script.',
    '```javascript\nhr_case.opened = true;\n```',
    'See `hr_case.md`, `elsewhere/hr_case.opened` and version 9.1.4.',
  ].join('\n')));
  assert.deepEqual(dottedNames(r), []);
  assert.equal(r.dotted.checked, 0, 'nothing in that text is a candidate');
});

test('dotted arm: example code takes a script-code entry, and only a variable can', (t) => {
  const text = 'The step sets `current.approval` after `current.u_flag_x`, beside `hr_case.opened`.\n';
  const dir = fixture(t, text);
  const entry = (identifier) => ({ file: FILE, identifier, reason: 'script-code' });
  const r = run(dir, { allow: [entry('current.approval')] });
  assert.deepEqual(dottedNames(r), ['hr_case.opened'], 'the entry excuses its own name and no other');
  assert.equal(r.dotted.scriptCode, 1);
  assert.ok(r.excused.some((e) => e.by === 'script-code' && e.identifier === 'current.approval'));
  assert.deepEqual(r.allowErrors, []);
  // a table written with a word is a claim about the table: no entry covers it
  const claim = run(dir, { allow: [entry('hr_case.opened')] });
  assert.match(claim.allowErrors[0].why, /script-code entry names a variable/);
  assert.ok(dottedNames(claim).includes('hr_case.opened'), 'and it excuses nothing');
  // an entry the file no longer earns, and one the corpus now answers
  assert.match(run(dir, { allow: [entry('current.gone')] }).allowErrors[0].why, /does not write this name/);
  const stale = run(fixture(t, 'The step sets `current.approval` after `current.u_flag_x`.\n', { corpus: `${PAGE}\ncurrent.approval is printed.\n` }),
    { allow: [entry('current.approval')] });
  assert.match(stale.stale[0].why, /corpus has this name/);
});

test('camelcase arm: an absent name on a line that says baseline fails; the corpus, the marker or a declaration answers it', (t) => {
  const line = '`ChangeSchedule` is a baseline Script Include.\n';
  const bad = run(fixture(t, line));
  assert.deepEqual(camelNames(bad), ['ChangeSchedule']);
  assert.equal(bad.status, 'fail');
  assert.match(formatIdentifiers(bad).text, /^UNEXCUSED \.claude\/skills\/fx\/SKILL\.md:1 ChangeSchedule — a CamelCase name on a line that claims baseline/m);
  assert.deepEqual(camelNames(run(fixture(t, line, { corpus: `${PAGE}\nThe ChangeSchedule class.\n` }))), []);
  assert.deepEqual(camelNames(run(fixture(t, `${line.trim()} (${MARKER})\n`))), []);
  assert.deepEqual(camelNames(run(fixture(t, '`ChangeSchedule` (proposed — not baseline) is baseline-shaped.\n'))), [], 'a declared proposal');
  for (const word of ['out-of-the-box', 'OOB', 'ships', 'built-in']) {
    assert.deepEqual(camelNames(run(fixture(t, `The ${word} \`ChangeSchedule\` helper.\n`))), ['ChangeSchedule'], word);
  }
});

test('camelcase arm: a brand the corpus holds, a name off a claim line, a fence, one hump and a path are not looked at', (t) => {
  const r = run(fixture(t, [
    'ServiceNow ships a baseline `GlideRecord` for this.',
    'AceGrid is the client product; BankCo owns it.',
    '```javascript\nChangeSchedule is baseline here\n```',
    'The baseline `Account` and `Contact` ship together; see [page](elsewhere/PageName.md) on the baseline.',
  ].join('\n')));
  assert.deepEqual(camelNames(r), []);
  assert.equal(r.camel.checked, 2, 'GlideRecord and ServiceNow share the one claim line that names a CamelCase word, and the corpus holds both');
});

test('camelcase arm: every segment of a backticked corpus path is unread, and a name beside the path is still read', (t) => {
  // ARC-09-C148 — `c_Business-portal-NotifPref.md` put NotifPref in the arm's sight: it skipped a segment only after `/`.
  const cite = '*(citation: `markdown/area/c_Business-portal-NotifZzz.md`)*';
  const r = run(fixture(t, `**Baseline notifications** ${cite}.\n`));
  assert.deepEqual(camelNames(r), [], 'a path segment the corpus does not print is not a claim');
  assert.equal(r.camel.checked, 0);
  assert.deepEqual(camelNames(run(fixture(t, `The baseline \`ChangeSchedule\` ${cite}.\n`))), ['ChangeSchedule'], 'beside the path');
});

test('camelcase arm: an invented name takes an ordinary entry, and the entry is checked', (t) => {
  const text = 'The baseline cluster class, and the client product `AceGrid` beside it.\n';
  const dir = fixture(t, text);
  const entry = (extra = {}) => ({ file: FILE, identifier: 'AceGrid', reason: 'example-name', ...extra });
  const ok = run(dir, { allow: [entry()] });
  assert.deepEqual(camelNames(ok), []);
  assert.deepEqual(ok.allowErrors, []);
  assert.ok(ok.excused.some((e) => e.by === 'allow-list' && e.identifier === 'AceGrid'));
  assert.deepEqual(camelNames(run(dir)), ['AceGrid'], 'without it the name fails');
  assert.match(run(fixture(t, 'The client product `AceGrid`, no claim here.\n'), { allow: [entry()] }).allowErrors[0].why, /does not write this name on a line that claims baseline/);
  assert.match(run(dir, { allow: [entry({ reason: 'example-field' })] }).allowErrors[0].why, /needs a table|names the example's own table/);
  const stale = run(fixture(t, text, { corpus: `${PAGE}\nAceGrid is printed.\n` }), { allow: [entry()] });
  assert.match(stale.stale[0].why, /corpus has this name/);
});

test('both arms print their own counts beside the existing line, and the existing line does not move', (t) => {
  const r = run(fixture(t, [
    'Use `sys_user`. The event `hr_case.reopened` and `current.approval` after `current.u_flag_x`.',
    'The baseline `GlideRecord` and `ServiceNow`.',
  ].join('\n')), { allow: [{ file: FILE, identifier: 'current.approval', reason: 'script-code' }] });
  const text = formatIdentifiers(r).text;
  assert.match(text, /^identifiers: checked \d+ \| unexcused 0$/m);
  assert.match(text, /^dotted names: checked 2 \| unexcused 0 \| script-code 1$/m);
  assert.match(text, /^camelcase names: checked 2 \| unexcused 0 \| excused 0$/m);
  assert.equal(r.status, 'ok');
});

test('an index built without the roster\'s names refuses to answer for them, rather than reading "not asked" as "not there"', (t) => {
  const dir = fixture(t, 'Baseline notification `hr_case.reopened` and the baseline `GlideRecord`.\n');
  const blind = corpusIndex(join(dir, 'vendor', 'ServiceNowDocs'), {});
  assert.throws(() => run(dir, { index: blind }), /corpus index was built without 2 name\(s\)/);
  const asked = corpusIndex(join(dir, 'vendor', 'ServiceNowDocs'), rosterWants(scanRoster(dir)));
  assert.equal(run(dir, { index: asked }).status, 'ok', 'the same roster, asked properly, is clean');
});

// ── ARC-09-C144 — a name written as words ────────────────────────────────────────────────────────
// "Major Incident Communication" was a baseline notification the corpus does not print, read by a model as
// a fact, and no arm could see it: it has no underscore, no dot and no humps. The spaced arm looks a quoted,
// italic or backticked Title-Case name of two or more words up whole, case and all, in the corpus.

const spacedNames = (r) => r.spaced.unexcused.map((u) => u.identifier);

test('spaced arm: a quoted, italic or backticked name the corpus does not print fails; the corpus or the marker answers it', (t) => {
  const line = '**Baseline notifications:** "Major Incident Communication".\n';
  const bad = run(fixture(t, line));
  assert.deepEqual(spacedNames(bad), ['Major Incident Communication']);
  assert.equal(bad.status, 'fail');
  assert.match(formatIdentifiers(bad).text,
    /^UNEXCUSED \.claude\/skills\/fx\/SKILL\.md:1 Major Incident Communication — a name the corpus does not print/m);
  assert.equal(formatIdentifiers(bad).code, 1);
  for (const shape of ['*Major Incident Communication*', '_Major Incident Communication_', '`Major Incident Communication`',
    '“Major Incident Communication”']) {
    assert.deepEqual(spacedNames(run(fixture(t, `The notification ${shape} fires.\n`))), ['Major Incident Communication'], shape);
  }
  assert.deepEqual(spacedNames(run(fixture(t, line, { corpus: `${PAGE}\nThe **Major Incident Communication** notification.\n` }))), [],
    'the corpus prints it');
  assert.deepEqual(spacedNames(run(fixture(t, `${line.trim()} (${MARKER})\n`))), [], 'the marker on its line');
  assert.deepEqual(spacedNames(run(fixture(t, `(${MARKER})\n${line}`))), ['Major Incident Communication'], 'the marker on another line');
  assert.deepEqual(spacedNames(run(fixture(t, line, { corpus: `${PAGE}\nA major incident communication plan.\n` }))),
    ['Major Incident Communication'], 'the phrase in lower case is not the name');
});

test('spaced arm: one word, all capitals, bold, a fence and a phrase in plain prose are not looked at', (t) => {
  const r = run(fixture(t, [
    'The "Incident" table, and the `OPEN QUESTIONS` block.',
    '**Baseline Notifications** below, and Major Incident Communication in plain prose.',
    '```\n"Major Incident Communication"\n```',
  ].join('\n')));
  assert.deepEqual(spacedNames(r), []);
  assert.equal(r.spaced.checked, 0, 'nothing in that text is a candidate');
});

test('spaced arm: an example\'s own name takes an example-name entry, and the entry is checked', (t) => {
  const text = 'Flow name: `Daily Feedback Request Sweep`.\n';
  const dir = fixture(t, text);
  const entry = (extra = {}) => ({ file: FILE, identifier: 'Daily Feedback Request Sweep', reason: 'example-name', ...extra });
  const ok = run(dir, { allow: [entry()] });
  assert.deepEqual(spacedNames(ok), []);
  assert.deepEqual(ok.allowErrors, []);
  assert.ok(ok.excused.some((e) => e.by === 'allow-list' && e.identifier === 'Daily Feedback Request Sweep'));
  assert.equal(ok.spaced.excused, 1);
  assert.deepEqual(spacedNames(run(dir)), ['Daily Feedback Request Sweep'], 'without it the name fails');
  assert.match(run(fixture(t, 'No name here.\n'), { allow: [entry()] }).allowErrors[0].why, /does not write this name/);
  assert.match(run(dir, { allow: [entry({ reason: 'script-variable' })] }).allowErrors[0].why, /a name written as words takes example-name/);
  const stale = run(fixture(t, text, { corpus: `${PAGE}\nDaily Feedback Request Sweep is printed.\n` }), { allow: [entry()] });
  assert.match(stale.stale[0].why, /corpus has this name/);
});

test('spaced arm: its counts follow the other two lines, and an index built without its names refuses', (t) => {
  const dir = fixture(t, 'Use `sys_user`, and the "Incident Resolved Notice".\n',
    { corpus: `${PAGE}\nThe Incident Resolved Notice is sent.\n` });
  const text = formatIdentifiers(run(dir)).text;
  assert.match(text, /^camelcase names: checked \d+ \| unexcused 0 \| excused 0\nspaced names: checked 1 \| unexcused 0 \| excused 0$/m);
  assert.throws(() => run(dir, { index: corpusIndex(join(dir, 'vendor', 'ServiceNowDocs'), {}) }),
    /corpus index was built without 1 name\(s\) this roster asks about \(Incident Resolved Notice\)/);
});

test('the regression this guards: an invented baseline notification in the ITSM skill fails', (t) => {
  if (!WHOLE_CORPUS) { t.skip(NOT_WHOLE); return; }
  const dir = tempDir('c144-plant-', t);
  cpSync(join(ROOT, '.claude'), join(dir, '.claude'), { recursive: true });
  const skill = join(dir, '.claude', 'skills', 'itsm-specialist', 'SKILL.md');
  writeFileSync(skill, `${readFileSync(skill, 'utf8')}\n**Baseline notifications:** "${PLANTED}".\n`);
  const r = verifyIdentifiers({ root: dir, corpusDir: CORPUS, index: realIndexOnce() });
  assert.deepEqual(r.spaced.unexcused.map((u) => `${u.file} ${u.identifier}`), [`.claude/skills/itsm-specialist/SKILL.md ${PLANTED}`]);
});

test('the real roster: the three arms hold, and what they rest on is pinned', (t) => {
  if (!WHOLE_CORPUS) { t.skip(NOT_WHOLE); return; }   // it passed without a word, and two pins were red only on GitHub
  const r = verifyIdentifiers({ root: ROOT, index: realIndexOnce() });
  assert.deepEqual(r.dotted.unexcused, []);
  assert.deepEqual(r.camel.unexcused, []);
  assert.deepEqual(r.spaced.unexcused, []);
  assert.deepEqual({ checked: r.dotted.checked, scriptCode: r.dotted.scriptCode }, DOTTED_REAL);
  assert.deepEqual({ checked: r.camel.checked, excused: r.camel.excused }, CAMEL_REAL);
  assert.deepEqual({ checked: r.spaced.checked, excused: r.spaced.excused }, SPACED_REAL);
});

// ARC-09-C263 (M6) — the roster must not CALL "not documented" a name the corpus prints: the text a model reads must not teach a false
// absence. Strict attribution: the phrase follows the name's closing mark (or the name heads a table row that carries it). Planted on
// the fixture corpus above, each outcome once on each side.
const strictOf = (t, skill) => run(fixture(t, skill));

test('ARC-09-C263 M6 — a roster line that marks a name the corpus prints as not documented fails, and says which line', (t) => {
  const r = strictOf(t, 'The table `present_plain_name` — not documented in the bundled corpus — verify on the instance.\n');
  assert.deepEqual(r.strict.printed.map((p) => [p.file, p.line, p.identifier]), [[FILE, 1, 'present_plain_name']]);
  assert.equal(r.status, 'fail');
  const f = formatIdentifiers(r);
  assert.equal(f.code, 1);
  assert.match(f.text, /^STRICT \.claude\/skills\/fx\/SKILL\.md:1 present_plain_name — the roster calls it not documented, and the corpus prints it/m);
  assert.match(f.text, /^strict marker subjects: checked 1 \| printed by the corpus 1$/m);
});

test('ARC-09-C263 M6 — the other side: words between the name and the phrase, a name the corpus does not print, and a fence mark nothing', (t) => {
  // The phrase is about something later in the sentence, not about the name.
  assert.deepEqual(strictOf(t, 'The table `present_plain_name` holds names; the field below is not documented in the bundled corpus.\n').strict, { checked: 0, printed: [] });
  // A name the corpus really lacks, marked: that is what the marker is for.
  const lacks = strictOf(t, 'Uses `sn_invented_table` — not documented in the bundled corpus — verify on the instance.\n');
  assert.deepEqual(lacks.strict, { checked: 1, printed: [] });
  assert.equal(lacks.status, 'ok');
  // Inside a fence it is a transcript, not a claim.
  assert.deepEqual(strictOf(t, '```\n`present_plain_name` is not documented\n```\n').strict, { checked: 0, printed: [] });
  // A bare "verify on the instance" is a deferral, not an absence.
  assert.deepEqual(strictOf(t, '`present_plain_name` — verify on the instance.\n').strict, { checked: 0, printed: [] });
});

test('ARC-09-C263 M6 — a table row\'s first cell is its subject; a name in a later cell is not', (t) => {
  const row = strictOf(t, '| `present_plain_name` | baseline | not documented in the bundled corpus |\n');
  assert.deepEqual(row.strict.printed.map((p) => p.identifier), ['present_plain_name']);
  const later = strictOf(t, '| table | note |\n| --- | --- |\n| plain | `present_plain_name` is baseline | not documented here |\n');
  assert.deepEqual(later.strict, { checked: 0, printed: [] });
});

test('ARC-09-C263 M6 — a dotted name in a namespace is looked up whole; a table written with a field is not checked here', (t) => {
  // sn_demo. has five names in the fixture corpus: a namespace.
  const printed = strictOf(t, '`sn_demo.admin` is not documented in the bundled corpus.\n');
  assert.deepEqual(printed.strict.printed.map((p) => p.identifier), ['sn_demo.admin']);
  const absent = strictOf(t, '`sn_demo.nobody` is not documented in the bundled corpus.\n');
  assert.deepEqual(absent.strict, { checked: 1, printed: [] });
  // hr_case. has one dotted name: a table with a field, looked up by its parts, which the corpus index does not hold per page.
  const byParts = strictOf(t, '`hr_case.reopened` is not documented in the bundled corpus.\n');
  assert.deepEqual(byParts.strict, { checked: 0, printed: [] });
});

test('ARC-09-C263 M6 — custom names are the customer\'s: never looked up', (t) => {
  assert.deepEqual(strictOf(t, '`x_acme_present_plain_name` is not documented in the bundled corpus.\n').strict, { checked: 0, printed: [] });
});

test('ARC-09-C263 M6 — the real roster: every strict subject is a name the corpus really lacks', { skip: WHOLE_CORPUS ? false : 'needs the whole corpus' }, () => {
  const r = verifyIdentifiers({ root: ROOT, index: realIndexOnce() });
  assert.deepEqual(r.strict.printed, []);
  // Two tokens, `employment_status` and `sn_aia_version`; `sub_state` stands only by its parts now, as `sn_hr_core_case.sub_state` (ARC-09-C324).
  // A change here is a decision made in review, like the counts above.
  assert.equal(r.strict.checked, 2);
});
