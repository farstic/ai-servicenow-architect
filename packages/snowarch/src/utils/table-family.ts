// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C341 - which switch a table belongs to, whichever tool writes it.
 *
 * SCRIPTING, CMDB_WRITE, ATF and NOW_ASSIST guarded the tools of their own area. A tool that takes the table from
 * its caller asked for WRITE alone, so with SCRIPTING off the generic record tools and the batch still wrote a
 * business rule. Listed here: what the tools behind a switch write, and what a page prints as a script or an access
 * rule. The pages are in `vendor/ServiceNowDocs/markdown/`; a name that neither gives is not guessed.
 */
import { ServiceNowError } from './errors.js';
import { requireAtf, requireCmdbWrite, requireNowAssist, requireScripting, requireWrite } from './permissions.js';

const SWITCHES = {
  scripting: requireScripting, cmdb_write: requireCmdbWrite, atf: requireAtf, now_assist: requireNowAssist,
};
export type Family = keyof typeof SWITCHES;

/** For the description of a tool that takes the table from its caller. */
export const TABLE_SWITCHES = 'A write to a table is refused when its switch is off: SCRIPTING for scripts, widgets '
  + 'and access rules, CMDB_WRITE for cmdb*, ATF for sys_atf_*, NOW_ASSIST for AI agents and skills.';

const PREFIXES: ReadonlyArray<readonly [prefix: string, family: Family]> = [
  // Scripts, and the parts of access control:
  // application-development/servicenow-studio-classic/servicenow-studio-file-navigator-taxonomy.md,
  // platform-security/access-control/r_SecurityJumpStartACLRules.md.
  ['sys_script', 'scripting'], ['sys_security_', 'scripting'],
  // A class made in the global application begins with `u_cmdb_ci`:
  // it-operations-management/cloud-configuration-governance/create-a-ci-class-cloud.md.
  ['cmdb', 'cmdb_write'], ['u_cmdb', 'cmdb_write'],
  ['sys_atf_', 'atf'],
  // intelligent-experiences/aia-refernce-new.md, and the first page above for `sn_nowassist_skill_config`. The last
  // name is the one that src/tools/now-assist-skills.ts writes; no page prints it.
  ['sn_aia_', 'now_assist'], ['sn_nowassist_skill', 'now_assist'], ['sn_now_assist_skill', 'now_assist'],
];

/** The other tables of SCRIPTING. */
const SCRIPTING_TABLES: ReadonlySet<string> = new Set([
  // Written by the tools behind the switch.
  'sys_ui_policy', 'sys_ui_action', 'sys_update_set', 'sys_ux_macroponent', 'sys_ux_data_broker_transform',
  'sys_hub_action_type_definition', 'sysevent_register', 'sysauto_script',
  // Holds the script of a test step: src/tools/atf-author.ts asks for SCRIPTING before it writes one.
  'sys_variable_value',
  // impact/real-time-prevention-monitoring-supported-record-types.md
  'catalog_script_client', 'sys_transform_script', 'sys_ui_list_script_client', 'sys_ui_script',
  'sysevent_script_action',
  // application-development/servicenow-studio-classic/servicenow-studio-file-navigator-taxonomy.md
  'cmn_schedule_page', 'content_block_programmatic', 'ecc_agent_script_file', 'ecc_agent_script_include',
  'sys_web_service', 'sys_ws_definition',
  // application-development/servicenow-studio-classic/sn-studio-file-types.md
  'sys_processor', 'sys_ui_macro', 'sysevent_in_email_action',
  // application-development/app-engine-studio/supported-features-metadata-custom-templates.md
  'sys_ux_client_script', 'sys_ux_client_script_include', 'sys_ux_data_broker_scriptlet',
  // application-development/servicenow-sdk/scripted-rest-api-api-now-ts.md, api-reference/scripts/r_UIPages.md,
  // platform-security/authentication/r_InstallationExits.md
  'sys_ws_operation', 'sys_ui_page', 'sys_installation_exit',
  // The parent of the scheduled jobs, and the queue their scripts run from:
  // platform-administration/time-configuration/t_CreateAScheduledJob.md,
  // it-service-management/service-level-management/t_AddCustomBusinessRulesToSLAs.md
  'sysauto', 'sys_trigger',
  // The parent of every configuration record, and the copies of them in an update set:
  // application-development/c_ApplicationFiles.md, api-reference/rest-apis/cicd-update-set-api.md
  'sys_metadata', 'sys_update_xml', 'sys_remote_update_set',
  // ARC-09-C377: known from the platform, and in no page that was read. A widget runs its server script each time a page opens, a header
  // or footer of a portal is a widget, and a scheduled import has a script for before and one for after.
  'sp_widget', 'sp_header_footer', 'scheduled_import_set',
]);

/** A field of a scheduled job that holds a script: `script`, `pre_script`, `advanced_condition`, and not `description`. */
export const JOB_SCRIPT = /(^|_)script(_|$)|condition/i;

/** Addresses of a batch that name no table: the ones a tool of the switch calls, or a page gives for its records. */
const ADDRESSES: ReadonlyArray<readonly [address: RegExp, family: Family]> = [
  // api-reference/rest-apis/cmdb-instance-api.md, c_IdentifyReconcileAPI.md: `query` and `queryEnhanced` only simulate.
  [/\/api\/now\/(?:cmdb|identifyreconcile(?!\/query))\//, 'cmdb_write'],
  // api-reference/rest-apis/cicd-update-set-api.md
  [/\/api\/sn_cicd\/update_set\//, 'scripting'],
  // api-reference/rest-apis/cicd-api.md, cloudrunner-testrunner-api.md
  [/\/api\/(?:sn_cicd\/testsuite|now\/sn_atf_tg)\//, 'atf'],
  // src/tools/now-assist.ts; intelligent-experiences/secondary-agent.md for `sn_aia`
  [/\/api\/(?:sn_assist|sn_nl_text_to_value|sn_ml|sn_aia|now\/ai_search)\//, 'now_assist'],
];

function familyOf(table: unknown): Family | undefined {
  const name = String(table).toLowerCase();
  return SCRIPTING_TABLES.has(name) ? 'scripting' : PREFIXES.find(([prefix]) => name.startsWith(prefix))?.[1];
}

/** The refusal of the switch itself, with the table or the operation named in front of it. */
function requireFamily(family: Family | undefined, what: string): void {
  try {
    if (family) SWITCHES[family]();
  } catch (error) {
    const { code, message } = error as ServiceNowError;
    const flag = code.replace('_NOT_', '_');
    throw new ServiceNowError(`${what} needs ${flag}, so nothing was sent. ${message}`, code);
  }
}

/** For a tool that writes a table its caller names: WRITE, and the switch that the table belongs to. */
export function requireForTable(table: unknown): void {
  requireWrite();
  requireFamily(familyOf(table), `Table "${String(table)}"`);
}

/** An address as `/api/now/table/x/`: without query, encoding, `..`, version, capital letters and spare slashes. */
export function pathOf(url: unknown): string {
  let path = String(url).split(/[?#]/)[0]!;
  // Three times: a gateway and the instance may each decode once, and a stray `%` stays as it is.
  for (let pass = 0; pass < 3; pass += 1) {
    path = path.replace(/%([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  }
  const parts: string[] = [];
  for (const segment of path.toLowerCase().split(/[\\/]+/)) {
    const part = segment.replace(/;.*/, '').trim();
    if (part === '..') parts.pop();
    else if (part !== '' && part !== '.') parts.push(part);
  }
  return `/${parts.join('/')}/`.replace(/(\/api\/\w+)\/v\d+\//, '$1/');
}

/**
 * Addresses whose table is not in them (ARC-09-C377): GraphQL has it in its body, and an import in the transform map of its table. They ask for the two
 * switches that keep the most: configuration items and scripts. Not for all, because `pdi-developer` has NOW_ASSIST off and imports rows.
 */
const TABLE_UNSEEN = /\/api\/now\/(?:graphql|import)\//;

/** The switches of an address. A batch inside a batch can hold any write, so it needs all of them. */
function familiesOf(url: unknown): ReadonlyArray<Family | undefined> {
  const path = pathOf(url);
  if (path.includes('/api/now/batch/')) return Object.keys(SWITCHES) as Family[];
  const table = /\/api\/now\/(?:table|import)\/([a-z0-9_]+)/.exec(path)?.[1];
  const own = table ? familyOf(table) : ADDRESSES.find(([address]) => address.test(path))?.[1];
  return TABLE_UNSEEN.test(path) ? ['scripting', 'cmdb_write', own] : [own];
}

/** For a batch, after `requireWrite()`: every operation is looked at before the first is sent. */
export function requireForBatch(operations: ReadonlyArray<{ id?: unknown; method?: unknown; url?: unknown }>): void {
  for (const op of operations) {
    if (String(op?.method).toUpperCase() === 'GET') continue;
    const what = `Operation "${String(op?.id)}" (${String(op?.method)} ${String(op?.url).split('?')[0]})`;
    for (const family of familiesOf(op?.url)) requireFamily(family, what);
  }
}

/** The tools that ask for the switch of the table that their caller names, and the argument that names it. A test holds this list against the source. */
export const BY_TABLE: Readonly<Record<string, string>> = {
  snow_core_record_add: 'table', snow_core_record_modify: 'table', snow_core_record_remove: 'table', snow_deploy_artifact_clone: 'table', snow_deploy_cmdb_data_import: 'table',
  snow_intg_import_set_row_add: 'staging_table', snow_inc_work_note_annotate: 'table', snow_inc_comment_annotate: 'table',
};

/** The switches that these arguments need beside the gate of the tool; `later` when the table or the address is known only once an earlier step has run. */
export function switchesFor(tool: string, args: Record<string, unknown>): { families: Family[]; later: boolean } {
  const isLater = (v: unknown): boolean => typeof v === 'string' && v.includes('{{');
  const known = (list: ReadonlyArray<Family | undefined>): Family[] => [...new Set(list.filter((f): f is Family => f !== undefined))];
  if (tool === 'snow_fluent_request_batch') {
    const writes = (Array.isArray(args.operations) ? args.operations as Array<Record<string, unknown> | null> : []).filter((op) => String(op?.method).toUpperCase() !== 'GET');
    return { families: known(writes.filter((op) => !isLater(op?.url)).flatMap((op) => familiesOf(op?.url))), later: isLater(args.operations) || writes.some((op) => isLater(op?.url) || isLater(op?.method)) };
  }
  if (tool === 'snow_rpt_scheduled_job_modify') {
    return { families: Object.keys((args.fields ?? {}) as object).some((field) => JOB_SCRIPT.test(field)) ? ['scripting'] : [], later: isLater(args.fields) };
  }
  if (tool === 'snow_atf_atf_step_add') {
    // The step that runs a server script asks for SCRIPTING; by a sys_id only the instance says which step it is.
    const config = String(args.step_config ?? '').trim();
    return { families: /^run server side script$/i.test(config) ? ['scripting'] : [], later: isLater(args.step_config) || /^[0-9a-f]{32}$/i.test(config) };
  }
  const table = BY_TABLE[tool] === undefined ? undefined : args[BY_TABLE[tool]];
  return isLater(table) ? { families: [], later: true } : { families: table === undefined ? [] : known([familyOf(table)]), later: false };
}
