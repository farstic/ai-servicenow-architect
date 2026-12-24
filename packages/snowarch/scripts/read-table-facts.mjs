#!/usr/bin/env node
// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C343: the facts of the tables that the tools use, read once from a developer instance.
 *
 * Reads `sys_db_object`, `sys_dictionary` and `sys_choice` (GET only) for every table of
 * tests/fixtures/table-needs.json, for its parents and for the tables that its dot-walks lead to, and writes
 * tests/fixtures/table-facts.json. That file is committed, so it names no instance, account, address or record.
 * tests/tools/table-needs.test.ts holds every tool against it.
 *
 * Usage: node packages/snowarch/scripts/read-table-facts.mjs <label> [<second label>]
 *   <label>         a developer instance of the store (environment pdi), with an account that sees every table
 *   <second label>  the same instance with an account that does not: only such an account shows what an access rule
 *                   leaves of an answer
 * Exit: 0 written · 1 the instance refused or did not answer, nothing is written · 2 usage, or no developer instance
 */
import { readFileSync, writeFileSync, writeSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const FIXTURES = new URL('../tests/fixtures/', import.meta.url);
const PAGE = 1000;
/** A query of the client holds 4,096 characters at most. */
const QUERY = 3000;
/** The documentation names these where a tool asks for another table. */
const ALSO = ['sys_atf_test_result', 'sys_cs_message', 'sysauto_pa'];
/** Tables of which an account may see a part of the rows. */
const COUNTED = ['sys_dictionary', 'sys_choice', 'sys_properties', 'sys_ui_action', 'sys_metadata', 'sys_email', 'syslog'];

const plain = (v) => String((v !== null && typeof v === 'object' ? v.value : v) ?? '');
/** Columns that somebody made on this instance are nobody's baseline, and their names can be private. */
const baseline = (row) => plain(row.element) !== '' && !/^[ux]_/.test(plain(row.element));

/** The choices of a column: those of the nearest table, going up its parents, that has any. */
function choicesOf(facts, table, name) {
  for (let at = facts.tables[table]; at; at = facts.tables[at.parent]) if (at.choices[name]) return at.choices[name];
  return undefined;
}

/**
 * A column, looked for in a table and its parents, and through the reference of a dot-walk: `{ choices }`, or `{ why }`
 * when it stands nowhere, or `{ unread }`, the table that would have to be read to say so.
 */
function find(facts, table, path) {
  const [name, ...rest] = path.split('.');
  for (let at = table; at; at = facts.tables[at].parent) {
    if (facts.not_there.includes(at)) return { why: `no table ${at}` };
    if (!facts.tables[at]) return { unread: at };
    const column = facts.tables[at].columns[name];
    if (column && rest.length === 0) return { choices: choicesOf(facts, table, name) };
    if (column?.reference) return find(facts, column.reference, rest.join('.'));
    if (column) return { why: `${at}.${name} is no reference` };
  }
  return { why: `no column ${name}` };
}

/** What the tools use and the instance does not have, one sentence each, and apart from it what the facts cannot say. */
export function missing(needs, facts) {
  const out = { missing: [], not_known: [] };
  const check = (what, kind, table, path, values) => {
    const { unread, why, choices } = find(facts, table, path);
    if (unread) out.not_known.push(`${what}: ${unread} could not be read`);
    if (why) out.missing.push(`${what}: ${why}`);
    for (const value of choices ? values : []) {
      if (!choices[value]) out.missing.push(`${what}: no choice ${value} (${Object.keys(choices).join(', ')})`);
      // An old record may hold a value that is no longer offered, so a filter may name it.
      else if (choices[value].inactive && kind === 'write') out.missing.push(`${what}: choice ${value} is inactive`);
    }
  };
  for (const [tool, uses] of Object.entries(needs)) {
    for (const [table, kinds] of Object.entries(typeof uses === 'string' ? {} : uses)) {
      if (facts.not_there.includes(table)) out.missing.push(`${tool}: no table ${table}`);
      else if (!facts.tables[table]) out.not_known.push(`${tool}: ${table} could not be read`);
      else for (const [kind, columns] of Object.entries(kinds)) {
        for (const [path, values] of Object.entries(columns)) check(`${tool}: ${kind} ${table}.${path}`, kind, table, path, values);
      }
    }
  }
  return out;
}

/** Every row of a query. An access rule shortens a page (c_TableAPI.md, sysparm_limit), so the total says when it ends. */
async function rowsOf(client, facts, table, query, fields) {
  const rows = [];
  let total = 1;
  for (let offset = 0; offset < total; offset += PAGE) {
    const page = await client.queryRecords({ table, query, fields, orderBy: 'name,sys_id', limit: PAGE, offset });
    if (page.total === null) throw new Error(`the answer for ${table} has no X-Total-Count`);
    rows.push(...page.records);
    total = page.total;
  }
  const read = facts.answers.read[table] ??= { rows: 0, total: 0 };
  read.rows += rows.length;
  read.total += total;
  return Object.assign(rows, { hidden: rows.length < total });
}

/** Reads the named tables into `facts`. */
async function readTables(client, names, facts) {
  const query = `nameIN${names.join(',')}`;
  const objects = await rowsOf(client, facts, 'sys_db_object', query, 'name,super_class.name');
  const columns = await rowsOf(client, facts, 'sys_dictionary', query, 'name,element,internal_type,max_length,reference');
  const choices = await rowsOf(client, facts, 'sys_choice', `${query}^language=en`, 'name,element,value,label,inactive');
  for (const name of names) {
    const object = objects.find((r) => plain(r.name) === name);
    const own = columns.filter((r) => plain(r.name) === name);
    if (!object && own.length === 0 && !objects.hidden) facts.not_there.push(name);
    // The dictionary has a row for every table itself (table-extension-and-classes.md): none means that it is not shown.
    else if (!object || own.length === 0) facts.not_readable.push(name);
    else {
      const table = facts.tables[name] = { parent: plain(object['super_class.name']) || undefined, columns: {}, choices: {} };
      for (const r of own.filter(baseline)) {
        const [type, length, reference] = [r.internal_type, r.max_length, r.reference].map(plain);
        table.columns[plain(r.element)] = { type, length: Number(length) || undefined, reference: reference || undefined };
      }
      for (const r of choices.filter((c) => plain(c.name) === name && baseline(c))) {
        const list = table.choices[plain(r.element)] ??= {};
        // The same value can stand once for each value of the column that it depends on.
        if (plain(r.inactive) !== 'true') list[plain(r.value)] = { label: plain(r.label) };
        else list[plain(r.value)] ??= { label: plain(r.label), inactive: true };
      }
    }
  }
}

/** What an account is told of a table: how many of 100 rows came, beside the total of the answer; or the code of the refusal. */
async function told(client, table) {
  try {
    const { count, total } = await client.queryRecords({ table, fields: 'sys_id', limit: 100, retries: 0 });
    return { asked: 100, rows: count, total };
  } catch (error) {
    // Not once more with these credentials: failed sign-ins can lock the account.
    if (!error.code || error.code === 'AUTHENTICATION_FAILED') throw error;
    return error.code;
  }
}

/** The facts. Any refusal of a table that is read for them ends the reading: a file with holes would pass for the instance. */
export async function readFacts(client, needs, second) {
  const war = { table: 'sys_properties', query: 'name=glide.war', fields: 'value', limit: 1 };
  const release = plain((await client.queryRecords(war)).records[0]?.value);
  const facts = { release, answers: { read: {} }, not_there: [], not_readable: [], tables: {} };
  // Before the long reading, so that a refused sign-in of the second account costs none of it.
  for (const [who, account] of Object.entries({ first_account: client, second_account: second })) {
    facts.answers[who] = account ? {} : 'not asked';
    if (account) for (const table of COUNTED) facts.answers[who][table] = await told(account, table);
  }
  const uses = Object.values(needs).filter((u) => typeof u !== 'string').flatMap((u) => Object.entries(u));
  const paths = uses.flatMap(([table, kinds]) => Object.values(kinds).flatMap((k) => Object.keys(k)).map((p) => [table, p]));
  let next = [...uses.map(([table]) => table), ...ALSO];
  while (next.length > 0) {
    const batch = [];
    for (const name of new Set(next)) if (batch.join().length + name.length < QUERY) batch.push(name);
    await readTables(client, batch, facts);
    const parents = Object.values(facts.tables).map((t) => t.parent);
    const known = new Set([undefined, ...Object.keys(facts.tables), ...facts.not_there, ...facts.not_readable]);
    next = [...next, ...parents, ...paths.map(([table, p]) => find(facts, table, p).unread)].filter((name) => !known.has(name));
  }
  return facts;
}

/** The text of the file: what holds an address, an e-mail, a sys_id or one of `names` is left out, key or value. */
export function textOf(facts, names) {
  const named = names.map((n) => new RegExp(`\\b${n.replace(/\W/g, '\\$&')}\\b`, 'i'));
  const tells = (s) => /[0-9a-f]{32}|:\/\/|@/i.test(s) || named.some((n) => n.test(s));
  const clean = (x) => {
    if (typeof x === 'string') return tells(x) ? '(left out)' : x;
    if (Array.isArray(x)) return x.map(clean);
    if (x === null || typeof x !== 'object') return x;
    const kept = Object.entries(x).filter(([k]) => !tells(k)).sort(([a], [b]) => (a < b ? -1 : 1));
    return Object.fromEntries(kept.map(([k, v]) => [k, clean(v)]));
  };
  const { tables, ...head } = clean(facts);
  const lines = Object.entries(tables).map(([name, t]) => `  ${JSON.stringify(name)}: ${JSON.stringify(t)}`);
  return `${JSON.stringify(head, null, 2).slice(0, -2)},\n  "tables": {\n${lines.join(',\n')}\n  }\n}\n`;
}

/** Why these entries of the store are not read, or null. */
export function refusal(entries) {
  const other = entries.find((e) => e.environment !== 'pdi');
  if (other) return `"${other.label}" is stored as ${other.environment}: only a developer instance (pdi) is read`;
  if (entries.every((e) => e.url === entries[0].url)) return null;
  return 'the two labels are two instances: the second is another account of the first';
}

async function main(labels) {
  const stop = (code, why) => { writeSync(2, `read-table-facts: ${why}\n`); process.exit(code); };
  if (labels.length < 1 || labels.length > 2) stop(2, 'usage: read-table-facts.mjs <label> [<second label>]');
  const { instanceManager } = await import('../dist/servicenow/instances.js');
  const entries = labels.map((label) => instanceManager.getEntry(label) ?? stop(2, `the store has no instance "${label}"`));
  const why = refusal(entries);
  if (why) stop(2, why);
  const needs = JSON.parse(readFileSync(new URL('table-needs.json', FIXTURES), 'utf8'));
  const facts = await readFacts(entries[0].client, needs, entries[1]?.client)
    .catch((e) => stop(1, `${e.code ?? e.name}: ${e.message}. Nothing was written.`));
  // `admin` is the first account of every developer instance and a word of many labels: it tells nobody anything.
  const accounts = entries.map((e) => e.client.getAuthUsername()).filter((name) => name && name !== 'admin');
  writeFileSync(new URL('table-facts.json', FIXTURES), textOf(facts, [new URL(entries[0].url).hostname.split('.')[0], ...accounts]));
  const { tables, not_there, not_readable, answers } = facts;
  writeSync(1, `table-facts.json: ${Object.keys(tables).length} tables; not there: ${not_there.join(', ') || 'none'}; `
    + `not readable: ${not_readable.join(', ') || 'none'}\n`
    // Rows that this account was not shown are holes in the file: read it again with an account that sees them.
    + Object.entries(answers.read).map(([table, { rows, total }]) => `${table}: ${rows} of ${total} rows\n`).join(''));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2));
