// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * The line of a call that has ended, built here and nowhere else (ARC-09-C342): for a tool call, for a step of a playbook
 * and for an item of a batch. Until then only the call itself had one, so a playbook of ten creates left a single line,
 * without a table and a sys_id, and only when it had ended.
 *
 * What a line may NOT hold is in `writer.ts`. Everything here is a named field: nothing is copied from the arguments but
 * the table, the sys_id and the query.
 */
import { integrityRefusalFields, licenceAuditField, licenceRefusalFields } from '../licence/session.js';
import { codeOfStatus } from '../servicenow/client.js';
import { currentInstance, type InstanceRuntime } from '../servicenow/context.js';
import { carriedWarnings, tableTarget } from '../servicenow/stored-values.js';
import type { ToolDefinition } from '../tools/types.js';
import { ServiceNowError } from '../utils/errors.js';
import { pathOf } from '../utils/table-family.js';
import { summariseWarnings, warningsOfResult } from './warnings.js';
import { appendAudit } from './writer.js';

export interface EndedCall {
  /** The instance that the call ran on; `null` when none was loaded. */
  runtime: InstanceRuntime | null;
  tool: Pick<ToolDefinition, 'name' | 'gate' | 'mutates' | 'sessionMutates' | 'table' | 'recordArgument' | 'sourceArgument'>;
  args: Record<string, unknown>;
  ms: number;
  /** What it ended with: its answer or its error. */
  answer?: unknown;
  error?: unknown;
  /** The cut values of a step: they stand neither on its answer nor on its error. */
  warnings?: unknown[];
  /** For a step and an item: the tool that sent it. */
  calledBy?: string;
  /** Server-side text, never one from the arguments. */
  note?: string;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const SYS_ID = /^[0-9a-f]{32}$/i;

const count = (v: unknown): number => (Array.isArray(v) ? v.length : Number.isInteger(v) ? Number(v) : 0);

/** Of a tool that answers item by item (src/tools/item-by-item.ts). */
const itemByItem = ({ done, failed, not_known: unknown, not_tried: left }: Record<string, unknown>): string | undefined => (
  count(failed) + count(unknown) + count(left) === 0 ? undefined
    : `${count(done)} done, ${count(failed)} failed, ${count(unknown) > 0 ? `${count(unknown)} not known, ` : ''}${count(left)} not tried`);

/**
 * How far a call came that has parts, in numbers only. A playbook that stopped and a batch whose items were refused end without
 * an error, so their line read `ok`; and what stopped a playbook can be a read or a value that was not there, which has no line.
 */
const PARTS: Record<string, (answer: Record<string, unknown>) => string | undefined> = {
  snow_cmdb_reconcile: itemByItem, snow_deploy_cmdb_data_import: itemByItem, snow_cfg_set_properties_bulk: itemByItem, snow_cfg_properties_import: itemByItem,
  snow_orch_playbook_exec: ({ executed, skipped, errors, not_tried: notTried, total_steps: all }) => (count(errors) + count(notTried) === 0 ? undefined
    : `${count(executed)} done, ${count(skipped) > 0 ? `${count(skipped)} skipped, ` : ''}${count(errors)} error${count(errors) === 1 ? '' : 's'}, `
      + `${count(notTried)} not tried of ${count(all)}`),
  snow_deploy_app_batch_install: ({ packages, packages_asked: given, status_label: end, warnings }) => {
    if (count(warnings) === 0) return undefined;
    const listed = count(packages);
    if (listed === 0) return 'not known whether the packages are installed';
    const installed = (packages as Array<{ state?: unknown } | null>).filter((p) => String(p?.state).toLowerCase() === 'installed').length;
    // Against what was asked for: the plan can list fewer. Of the label only the two words that say how it ended.
    const asked = Math.max(count(given), listed);
    const failed = /^(?:failed|cancell?ed)$/i.test(String(end)) ? `, and the install ended ${end}` : '';
    return `${installed} of ${asked} packages installed${asked > listed ? `, ${asked - listed} not known` : ''}${failed}`;
  },
  snow_fluent_request_batch: ({ results, unserviced }) => {
    const refused = Array.isArray(results) ? results.filter((r) => !(Number(r?.status_code) >= 200 && Number(r?.status_code) < 300)).length : 0;
    const said = [...(refused > 0 ? [`${refused} refused`] : []), ...(count(unserviced) > 0 ? [`${count(unserviced)} not processed`] : [])];
    return said.length === 0 ? undefined : `${said.join(', ')} of ${count(results) + count(unserviced)}`;
  },
};

export function auditCall({ runtime, tool, args, ms, answer, error, warnings = [], calledBy, note }: EndedCall): void {
  const ts = new Date().toISOString();
  // The label, never the URL: this file gets pasted into tickets.
  const instance = runtime?.label ?? '(none)';
  const result = error === undefined ? 'ok' : error instanceof ServiceNowError ? error.code : 'ERROR';

  // ARC-11-C1 polish 2 and ARC-11-C141: the router's two refusals, of a read and of a write alike: the call reached no
  // instance, so the line says what was refused and why, and nothing that was given. Only the router raises these codes.
  if (result === 'LICENCE_NOT_VALID') {
    appendAudit({ ts, instance, tool: tool.name, gate: 'licence', result, ...licenceRefusalFields() });
    return;
  }
  if (result === 'INTEGRITY_NOT_VERIFIED') {
    appendAudit({ ts, instance, tool: tool.name, gate: 'integrity', result, ...integrityRefusalFields() });
    return;
  }

  // Only declared mutating tools. `mutates` is the ServiceNow-write claim; `sessionMutates` is snow_core_instance_switch,
  // which writes nothing but redirects where every subsequent write lands: the one line a reviewer most needs when a later
  // entry names a different instance. A read appends nothing at all: a trail that logged everything would be a request log,
  // and nobody reads a request log to answer "was this write approved". A refused write does: "a write was attempted under
  // read-only" is exactly what an after-the-fact reviewer looks for.
  const session = tool.sessionMutates === true;
  if (!tool.mutates && !session) return;

  const ended = (typeof answer === 'object' && answer !== null ? answer : {}) as Record<string, unknown>;
  // The attachment or the membership that was removed is named by no other field, and it is taken only when it is a sys_id.
  const other = tool.recordArgument === undefined ? undefined : args[tool.recordArgument];
  // A tool that wrote and then failed: the failure is the headline, the cut it left is the rest (ARC-09-C101).
  const found = summariseWarnings([...(error === undefined ? warningsOfResult(answer) : carriedWarnings(error)), ...warnings]);
  appendAudit({
    ts,
    instance,
    environment: runtime?.environment ?? '(none)',
    tool: tool.name,
    calledBy,
    gate: tool.gate,
    // The table that the tool declares as the one it writes, else the argument. In this order: for a Business Rule, a report or
    // an attachment the argument `table` is the one that the new record is about, and the line named that one with the sys_id of
    // the rule. Never a guess: a table name invented for an audit record is worse than a null.
    table: session ? null : (tool.table ?? str(args.table)),
    // For a create, the sys_id that the instance gave: the one field of an answer that is read here.
    sysId: session ? null : ((tool.sourceArgument === 'sys_id' ? undefined : str(args.sys_id)) ?? (SYS_ID.test(String(other)) ? String(other) : str(ended.sys_id))),
    // A query is a filter, not a payload. It can carry personal data and is recorded knowingly, see the writer's header
    // and the README.
    query: session ? null : (str(args.query) ?? str(args.sysparm_query)),
    result,
    dryRun: ended.dry_run === true || undefined,
    warnings: found.length > 0 ? found : undefined,
    ms,
    source: 'mcp',
    // Where a switch went is the label that the manager gave back, never `args.name`: the no-secrets sweep passes the payload
    // marker as every argument, and it found the marker in the file through this field. On a refusal nothing is echoed.
    note: session ? (error === undefined ? `switch → ${ended.active_instance}` : 'switch refused')
      : note ?? (ended.dry_run === true ? undefined : PARTS[tool.name]?.(ended)),
    // ARC-11-C1: the licence id, LAST and only from a licence whose signature holds, so a checkout without one writes
    // exactly the line it always wrote.
    ...licenceAuditField(),
  });
}

const WRITES = ['POST', 'PUT', 'PATCH', 'DELETE'];

/**
 * The lines of a batch that was sent: one for each item that writes, with the result of the item, in the order in which they
 * were given. The line of the batch itself says `ok` also when every item in it was refused. An item that the instance did
 * not process, or did not answer, is BATCH_FAILED; when the batch failed as a whole, its items have its error.
 */
export function auditItems(name: string, items: any[], ms: number, { results, error }: { results?: unknown; error?: unknown }): void {
  const answers: any[] = Array.isArray(results) ? [...results] : [];
  for (const item of items) {
    // By the id, and each answer once: two items can have been given the same id.
    const at = answers.findIndex((r) => String(r?.id) === String(item?.id));
    const answer = at < 0 ? undefined : answers.splice(at, 1)[0];
    const method = String(item?.method).toUpperCase();
    if (method === 'GET') continue;

    let ended: { answer?: unknown; error?: unknown };
    const status = Number(answer?.status_code);
    if (error !== undefined) ended = { error };
    else if (answer === undefined) ended = { error: new ServiceNowError('', 'BATCH_FAILED') };
    // An item can go to any API of the instance, so what it calls a sys_id is taken only when it is one.
    else if (status >= 200 && status < 300) ended = { answer: { sys_id: SYS_ID.test(answer.body?.result?.sys_id) ? answer.body.result.sys_id : null } };
    else ended = { error: new ServiceNowError('', codeOfStatus(status, JSON.stringify(answer.body ?? ''))) };

    // An import is named by its import table; what its map wrote, the instance alone knows (ARC-09-C377).
    const target = tableTarget(item?.url) ?? { table: /\/api\/now\/import\/([a-z0-9_]+)\//.exec(pathOf(item?.url))?.[1], sysId: undefined };
    auditCall({
      runtime: currentInstance(), tool: { name, gate: 'write', mutates: true }, args: { table: target.table, sys_id: target.sysId }, ms,
      calledBy: name, note: WRITES.includes(method) ? method : undefined, ...ended,
    });
  }
}
