// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C343: calls every tool of the catalogue against a made-up instance and records what it asks and sends.
 *
 * A tool's own choice (`state=3`, a table, a column) is told from what the caller gave by making the same calls in two
 * worlds, where the caller's words, the ids, the numbers, the clock and the answers all differ: what is the same in
 * both comes from the tool. The words that a tool's own description offers are passed too, and count as its own.
 *
 * No call starts a program or asks the network: the test file stands in for both with no-programs.ts, because `vi.mock`
 * works nowhere else, and without the stand-ins no tool is called.
 */
import { execFile } from 'child_process';
import { vi } from 'vitest';
import { ServiceNowClient } from '../../src/servicenow/client.js';
import { runWithInstance, type InstanceRuntime } from '../../src/servicenow/context.js';
import { snFetch } from '../../src/servicenow/http.js';
import { resetColumnLimits, setDataPolicyCheckForTests } from '../../src/servicenow/stored-values.js';
import { routeToolInvocation } from '../../src/tools/index.js';
import { POINTS_TO } from './points-to.js';
import { schemaCache } from '../../src/tools/schema-cache.js';
import type { ToolDefinition } from '../../src/tools/types.js';
import { ServiceNowError } from '../../src/utils/errors.js';
import { withLogLevel } from '../../src/utils/logging.js';
import { expandPreset } from '../../src/utils/permissions.js';

type Row = Record<string, unknown>;
/** `ownReads`: what the server itself asks of the dictionary before a write is answered and recorded. */
export interface World { mark: string; hex: string; n: number; now: string; ownReads?: boolean }
/** How many records the n-th read of a call finds, from 1. With none an id is unknown and other endpoints refuse. */
export type Finds = (read: number) => number;
/** `asked`: the fields that the request names; when it names none, the columns that the tool took from the answer. */
export interface Sent { method: string; path: string; table?: string; query?: string; asked: string[]; body?: Row }
export interface Call { tool: string; args: Row; sent: Sent[]; result?: unknown; error?: Error & { code?: string } }
/** Per table what a tool writes, filters or sorts by, and reads; a column holds the values that are the tool's own. */
export type Uses = Record<string, Partial<Record<'write' | 'filter' | 'read', Record<string, string[]>>>>;

export const WORLDS: World[] = [
  { mark: 'aa', hex: 'a', n: 2, now: '2026-02-03T04:05:06Z' },
  { mark: 'bb', hex: 'b', n: 3, now: '2027-08-09T10:11:12Z' },
];
/** The table that a caller names: the same in both worlds, and no tool's own. */
const CALLERS_TABLE = 'callers_table';
/** These start the ServiceNow SDK on the machine that runs the server. */
const STARTS_THE_SDK = ['snow_fluent_explain', 'snow_fluent_init', 'snow_fluent_build', 'snow_fluent_validate'];
const INSTANCE = 'https://dev1.service-now.com';
const id = (w: World, last = ''): string => w.hex.repeat(32 - last.length) + last;

/** Columns that a tool looks at before it goes on. */
const LOOKED_AT: Record<string, (w: World, tool: string) => string> = {
  'sys_user_preference.value': (w) => id(w), 'sys_db_object.super_class': (w) => id(w),
  'sys_update_set.state': () => 'in progress', 'sys_data_policy2.conditions': () => '',
  // An approval that waits is answered, a draft is published and a published article is retired.
  'sysapproval_approver.state': () => 'requested', 'kb_knowledge.workflow_state': (_w, tool) => (tool.endsWith('_retire') ? 'published' : 'draft'),
  // Only a new change is submitted for approval.
  'change_request.state': () => '-5', 'change_request.type': () => 'normal',
};

/** One value for a column of a made-up record. */
function made(table: string, column: string, w: World, tool = ''): string {
  const name = column.split('.').at(-1)!;
  const known = LOOKED_AT[`${table}.${name}`];
  if (known) return known(w, tool);
  // A record that is found through the table it extends is one of that table here.
  if (name === 'sys_class_name') return table;
  if (/(^|_)(sys_id|id)$/.test(name)) return id(w);
  if (/^(active|mandatory|inherit)$/.test(name)) return 'true';
  if (/(_on|_at|_date|date|time)$/.test(name)) return w.now.replace('T', ' ').slice(0, 19);
  if (/(^|_)email$/.test(name)) return `${w.mark}@example.com`;
  if (/(count|number_of|percent|price|cost|score|value|order|quantity|total)$/.test(name)) return String(w.n * 100);
  return `${w.mark}_${name}`;
}

const TERM = new RegExp('^(?:OR|NQ)?(\\W*[a-z][\\w.]*?)(NOT IN|IN|!=|=|NOT LIKE|LIKE|STARTSWITH|ENDSWITH|CONTAINS|ISEMPTY'
  + '|ISNOTEMPTY|BETWEEN|ON|DATEPART|RELATIVE[GL][TE]|SAMEAS|NSAMEAS|[<>]=?)(.*)$');
/** The terms of an encoded query, a sort or a group included; the values of a term that names whole values. */
export function termsOf(query = ''): Array<{ column: string; values: string[]; equal: boolean }> {
  return query.split('^').flatMap((t) => {
    const sort = /^(?:ORDERBYDESC|ORDERBY|GROUPBY)(.+)$/.exec(t);
    if (sort) return [{ column: sort[1]!, values: [], equal: false }];
    const m = TERM.exec(t);
    if (!m) return [];
    const values = /IN$/.test(m[2]!) ? m[3]!.split(',') : /^!?=$/.test(m[2]!) ? [m[3]!] : [];
    return [{ column: m[1]!, values, equal: m[2] === '=' || m[2] === 'IN' }];
  });
}

/** Every text that a caller gave, at any depth. */
const textsIn = (v: unknown): string[] => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(textsIn) : []);
/** The labels that tools look for in the choices of an instance, beside those that their caller names. */
const LABELS = ['Closed Complete', 'Closed Incomplete', 'Closed Skipped', 'Resolved', 'Closed', 'Retired', 'Fix Applied', 'Other'];

/** A real client whose requests end here: each is noted in `call` and answered from the world `w`. */
function clientOf(w: World, call: Call, finds: Finds): ServiceNowClient {
  let reads = 0;
  const answer = (method: string, url: URL, body?: Row): unknown => {
    const p = url.searchParams;
    const [, kind, table = '', sysId] = /^\/api\/now(?:\/v\d)?\/(table|stats)\/([^/]+)(?:\/([^/]+))?$/.exec(url.pathname) ?? [];
    const asked = ['fields', 'group_by', 'sum_fields', 'avg_fields', 'min_fields', 'max_fields']
      .flatMap((k) => (p.get(`sysparm_${k}`) ?? '').split(',')).map((f) => f.trim()).filter(Boolean);
    const query = p.get('sysparm_query') ?? undefined;
    // The server's own look at the columns before a write (stored-values.ts) belongs to no tool.
    if (!w.ownReads && table === 'sys_dictionary' && asked.join() === 'element,max_length,internal_type') {
      throw new ServiceNowError('refused', 'INSUFFICIENT_PRIVILEGES', { status: 403 });
    }
    // Nor does the client's question, once for a session, what this instance does with a name that no table has: it leaves it out.
    if (query?.includes('snowarch_no_such_column')) return { result: { stats: { count: String(w.n) } } };
    call.sent.push({ method, path: url.pathname, table, query, body, asked });
    const found = finds(method === 'GET' ? ++reads : 0);
    if (!kind) {
      if (found === 0) throw new ServiceNowError('refused', 'NOT_FOUND', { status: 404 });
      if (url.pathname.endsWith('/pa/scorecards')) return { result: [{ name: `${w.mark}_name`, scores: [{ start_at: '2026-01-01', value: w.n }] }] };
      const links = { progress: { id: id(w) }, results: { id: id(w) } };
      return { result: { status: '2', status_label: 'Successful', links } };
    }
    if (kind === 'stats') {
      // No record is empty and filled at once: the client asks that to see whether a column exists.
      const nothing = found === 0 || /ISEMPTY\^[^^]+ISNOTEMPTY$/.test(query?.replace(/\^OR.*/, '') ?? '');
      // A merge refuses when fewer relationships come than are counted, and one approval is one.
      const stats = { count: nothing ? '0' : String(['cmdb_rel_ci', 'sysapproval_approver'].includes(table) ? found : w.n) };
      const by = p.get('sysparm_group_by');
      return { result: by ? [{ stats, groupby_fields: [{ field: by, value: `${w.mark}_group` }] }] : { stats } };
    }
    if (method === 'DELETE') return undefined;
    // A request that names no fields is answered with every column.
    const record = (own: Row): Row => (p.has('sysparm_fields') ? own : new Proxy(own, {
      get: (target, name) => {
        // `then` is what `await` asks of any object.
        if (typeof name !== 'string' || name in target || name === 'then') return Reflect.get(target, name);
        asked.push(name);
        return made(table, name, w, call.tool);
      },
    }));
    if (method !== 'GET') return { result: record({ ...body, sys_id: sysId ?? id(w) }) };
    const filled = (of: World): Row => Object.fromEntries(asked.map((f) => [f, made(table, f, of, call.tool)]));
    // The record that a copy is made of shows its title.
    const titled = table === CALLERS_TABLE ? { name: `${w.mark}_name` } : {};
    if (sysId) {
      if (found === 0) throw new ServiceNowError('No Record found', 'NOT_FOUND', { status: 404 });
      return { result: record({ ...titled, ...filled(w), sys_id: sysId }) };
    }
    // What stands behind an OR need not hold for the same row.
    const equal = termsOf(query?.replace(/\^OR(?!DERBY)[^^]*/g, '')).filter((t) => t.equal);
    // The n-th row has the n-th of the values that the query names: whoever asks for two records by their sys_ids gets both.
    const own = (n: number): Row => Object.fromEntries(equal.map((t) => [t.column, t.values[Math.min(n, t.values.length - 1)]]));
    if (table === 'sys_choice' && found > 0) {
      const labels = [...new Set([...LABELS, ...textsIn(call.args)])];
      return { result: labels.map((label) => record({ sys_id: id(w), ...own(0), label, value: `${w.mark}_${String(own(0).element)}` })) };
    }
    // Which column of a link table points where stands in the dictionary alone.
    const linked = table === 'sys_dictionary' && found > 0 ? POINTS_TO[/^name=(\w+)\^internal_type=reference$/.exec(query ?? '')?.[1] ?? ''] : undefined;
    if (linked) return { result: linked.map((to) => record({ sys_id: id(w), element: `${w.mark}_of_${to}`, reference: to })) };
    const byId = Math.max(0, ...equal.filter((t) => t.column === 'sys_id').map((t) => t.values.length));
    const rows = [filled(w), { ...filled({ ...w, mark: `${w.mark}2`, n: w.n + 1 }), sys_id: id(w, '2') }];
    const cut = rows.slice(0, Math.min(found === 0 ? 0 : Math.max(found, byId), Number(p.get('sysparm_limit') ?? 2)));
    return { result: cut.map((row, n) => record({ sys_id: id(w), ...row, ...own(n) })) };
  };
  const basic = { username: `${w.mark}_user_name`, password: 'made-up' };
  const client = new ServiceNowClient({ instanceUrl: INSTANCE, authMethod: 'basic', basic });
  type Init = { method?: string; body?: string };
  Object.assign(client, {
    request: async (url: string, { method = 'GET', body }: Init = {}, _retries?: number, seen?: (r: unknown) => void) => {
      const out = answer(method, new URL(url), body === undefined ? undefined : JSON.parse(body));
      const rows = (out as { result?: unknown } | undefined)?.result;
      seen?.({ status: 200, headers: { get: () => (Array.isArray(rows) ? String(rows.length) : null) } });
      return out;
    },
    uploadAttachment: async () => answer('POST', new URL(`${INSTANCE}/api/now/attachment/file`)),
  });
  return client;
}

interface Schema {
  type?: string; enum?: unknown[]; description?: string; required?: string[]; items?: Schema; properties?: Record<string, Schema>;
}

/** The words that a description offers for its argument: quoted, `2=Medium`, or a list after a colon or in brackets. */
function offered(text = ''): string[] {
  const words = [...text.matchAll(/"([^"]{1,120})"|(-?\b\d+)=[A-Z]/g)].map((m) => m[1] ?? m[2]!);
  // Without what stands in the one or the other brackets: `COUNT (default), SUM, AVG`, `condition [a script], order`.
  for (const plain of [text.replace(/\s*\([^)]*\)/g, ''), text.replace(/\s*\[[^\]]*\]/g, '')]) {
    for (const [, list] of plain.matchAll(/(?:[:(]|e\.g\.,?)\s*([^:().]+)/g)) {
      const items = list!.split(/,|\/|\||\bor\b/).map((s) => s.replace(/["'\s]+/g, ' ').trim()).filter((s) => s && s !== 'etc');
      const end = items.findIndex((s) => !/^\w+(?: \w+)?$/.test(s));
      if (end !== 0 && end !== 1 && items.length > 1) words.push(...(end < 0 ? items : items.slice(0, end)));
    }
  }
  return [...new Set(words)];
}

/** The values worth a call of their own, the ordinary one first. */
function valuesOf(name: string, s: Schema, w: World): unknown[] {
  const text = `${w.mark}_${name}`;
  const about = s.description ?? '';
  const words = s.enum ?? offered(about);
  if (s.type === 'boolean') return [true, false];
  if (s.type === 'number' || s.type === 'integer') return [w.n, ...words.filter((x) => /^-?\d+$/.test(String(x))).map(Number)];
  if (s.type === 'array') {
    if (s.items?.type === 'array') return [[[`${w.mark}_field`, '=', text]]];
    const [first, ...others] = valuesOf(name.replace(/s$/, ''), { ...s.items, description: s.items?.description ?? about }, w);
    return [[first, first === id(w) ? id(w, '2') : first], ...others.map((x) => [x])];
  }
  if (s.type === 'object') {
    const each = Object.entries(s.properties ?? {}).map(([k, v]) => [k, valuesOf(k, v, w)] as const);
    const first = Object.fromEntries(each.map(([k, v]) => [k, v[0]]));
    if (each.length > 0) return [first, ...each.flatMap(([k, v]) => v.slice(1).map((x) => ({ ...first, [k]: x })))];
    // The caller names the keys: one of its own, those of an example, and the words of the description that look like one.
    const example = /\{"[^{}]*\}/.exec(about)?.[0];
    return [{ [`${w.mark}_element`]: text }, ...(example ? [JSON.parse(example)] : []),
      ...offered(about).filter((x) => /^[a-z][a-z_]+$/.test(x)).map((x) => ({ [x]: text }))];
  }
  if (s.enum) return words;
  if (/(^|_)tables?$|_class$/.test(name)) return [CALLERS_TABLE];
  const isId = /sys_?ids?$/.test(name) || /sys_id|System ID/.test(about);
  return [...(isId ? [id(w), text] : [text, id(w)]), ...(/\bthe number\b/.test(about) ? [String(w.n)] : []), ...words];
}

/** Every set of arguments worth a call: the required ones, all, all with every switch off, then each value on these. */
function casesOf(tool: ToolDefinition, w: World): Row[] {
  const { properties = {}, required = [] } = tool.inputSchema as Schema;
  const values = Object.entries(properties).map(([k, s]) => [k, valuesOf(k, s, w)] as const);
  const all = Object.fromEntries(values.map(([k, v]) => [k, v[0]]));
  const off = Object.fromEntries(values.map(([k, v]) => [k, v[0] === true ? false : v[0]]));
  const bases = [Object.fromEntries(required.map((k) => [k, all[k]])), all, off];
  return [...bases, ...bases.flatMap((base) => values.flatMap(([k, v]) => v.map((x) => ({ ...base, [k]: x }))))];
}

export async function callTool(tool: string, args: Row, w: World, finds: Finds = () => 1): Promise<Call> {
  if (!vi.isMockFunction(execFile) || !vi.isMockFunction(snFetch)) throw new Error('stand in for child_process and http.js: see no-programs.ts');
  const call: Call = { tool, args, sent: [] };
  const flags = expandPreset('full');
  const client = clientOf(w, call, finds);
  const instance: InstanceRuntime = {
    label: 'dev1', url: INSTANCE, environment: 'pdi', preset: 'full', flags, effectiveFlags: flags, toolPackage: 'full',
    maxRecords: 100, prodWriteAck: false, client, warnings: [],
  };
  // What an earlier call learnt of the tables spares this one no request.
  resetColumnLimits();
  schemaCache.clear();
  vi.setSystemTime(new Date(w.now));
  // Two tools ask for "my" records by the name in the environment.
  vi.stubEnv('SERVICENOW_USERNAME', `${w.mark}_user_name`);
  try {
    call.result = await withLogLevel('error', () => runWithInstance(instance, () => routeToolInvocation(client, tool, args)));
  } catch (error) {
    call.error = error as Call['error'];
  } finally {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  }
  return call;
}

/** What the calls of one world use, one line per use; `sys_id` stands in every table and is left out. */
function usesIn(calls: Call[]): Set<string> {
  const out = new Set<string>();
  const add = (table: string, kind: string, column: string, values: unknown[] = []): void => {
    if (table === CALLERS_TABLE) return;
    out.add(JSON.stringify([table]));
    if (column === 'sys_id') return;
    out.add(JSON.stringify([table, kind, column]));
    // A switch, a script, a query and a long text are no value of a choice list, and the caller's table is the caller's.
    for (const v of values.map(String)) {
      if (/^(?!true$|false$|javascript:|callers_table)[^=^\n]{1,40}$/.test(v)) out.add(JSON.stringify([table, kind, column, v]));
    }
  };
  for (const { table, query, asked, body = {} } of calls.flatMap((c) => c.sent)) {
    if (!table) continue;
    add(table, 'read', 'sys_id');
    for (const [k, v] of Object.entries(body)) add(table, 'write', k, typeof v === 'object' ? [] : [v]);
    for (const t of termsOf(query)) add(table, 'filter', t.column, t.values);
    for (const f of asked) add(table, 'read', f);
  }
  return out;
}

function ownUses(worlds: Call[][]): Uses {
  const [first, second] = worlds.map(usesIn);
  const uses: Uses = {};
  for (const line of [...first!].filter((x) => second!.has(x)).sort()) {
    const [table, kind, column, value] = JSON.parse(line) as [string, ('write' | 'filter' | 'read')?, string?, string?];
    const kinds = (uses[table] ??= {});
    if (kind) ((kinds[kind] ??= {})[column!] ??= []).push(...(value === undefined ? [] : [value]));
  }
  return uses;
}

/** Every call worth making of a tool in one world: each set of arguments, and the first three with one read empty. */
export async function callsOf(tool: ToolDefinition, w: World): Promise<Call[]> {
  const calls: Call[] = [];
  const cases = casesOf(tool, w);
  for (const found of [1, 2, 0]) for (const args of cases) calls.push(await callTool(tool.name, args, w, () => found));
  for (const { args, sent } of calls.slice(0, 3)) {
    for (let empty = sent.filter((s) => s.method === 'GET').length; empty > 0; empty--) {
      calls.push(await callTool(tool.name, args, w, (read) => (read === empty ? 0 : 1)));
    }
  }
  return calls;
}

/** The tables that each tool was seen to write, once `needsOf` has called it; the one that its caller names is `callers_table`. */
export const written: Record<string, string[]> = {};

/** What a tool uses, or the sentence that says why no table is known for it. */
export async function needsOf(tool: ToolDefinition): Promise<Uses | string> {
  if (STARTS_THE_SDK.includes(tool.name)) return 'never called here: it starts the ServiceNow SDK on this machine';
  const worlds = [await callsOf(tool, WORLDS[0]!), await callsOf(tool, WORLDS[1]!)];
  const calls = worlds[0]!;
  written[tool.name] = [...new Set(calls.flatMap((c) => c.sent).filter((s) => s.table && s.method !== 'GET').map((s) => s.table!))].sort();
  if (calls.every((c) => c.error)) return `refuses every call: ${calls[0]!.error!.code}`;
  const uses = ownUses(worlds);
  if (Object.keys(uses).length > 0) return uses;
  const sent = calls.flatMap((c) => c.sent);
  if (sent.length === 0) return 'asks the instance nothing';
  const others = new Set(sent.filter((s) => !s.table).map((s) => s.path.replace(/\/aa\w*/g, '/<id>')));
  return others.size > 0 ? `only other endpoints: ${[...others].join(', ')}` : 'only the table that the caller names';
}

/** What the server itself asks before each write, with the check of the data policies on. */
export async function needsOfEveryWrite(): Promise<Uses> {
  setDataPolicyCheckForTests(true);
  const worlds: Call[][] = [];
  for (const w of WORLDS) {
    const args = { table: CALLERS_TABLE, fields: { [`${w.mark}_element`]: w.mark } };
    worlds.push([await callTool('snow_core_record_add', args, { ...w, ownReads: true })]);
  }
  setDataPolicyCheckForTests(false);
  return ownUses(worlds);
}
