// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C345 — a record that is asked for by its name is that one, or the caller gets the candidates.
 *
 * A name is no key. Each scope has an update set called "Default" (`markdown/application-development/system-update-sets/default-update-sets.md:23`),
 * and "Incident Approval" stands in the name of "Major Incident Approval" too. A reader that takes the first row answers with the script, the
 * switch or the address of another record, and nothing in the answer says that there were others.
 */
import { inQuery } from '../utils/query-value.js';
import type { ServiceNowClient } from '../servicenow/client.js';
import type { ServiceNowRecord } from '../servicenow/types.js';
import { ServiceNowError } from '../utils/errors.js';
import { nothingCame } from '../utils/list-page.js';
import { shownOf, textOf } from '../utils/record-values.js';

export const SYS_ID = /^[0-9a-f]{32}$/i;
/** The account that has signed in, where a user is meant (`markdown/api-reference/rest-apis/c_TableAPI.md`, sysparm_query). */
export const ME = 'javascript:gs.getUserID()';

/** How a kind of record is named, and what tells two with the same name apart. */
export interface Named {
  table: string;
  /** What a reader calls it, in the singular: "update set". */
  what: string;
  /** The columns that hold its name. Any of them counts. */
  by: string[];
  /** More columns to look into for records near a name that none has: a person's full name is no name to go by. */
  near?: string[];
  /** Columns that a candidate is shown with, beside its sys_id and its name. One that the table does not have stays away. */
  apart: string[];
}

/** The most candidates that a refusal lists. */
const LISTED = 10;

/**
 * ARC-09-C339 — the record with this number, or with this sys_id. A class gives a number once, so the first row is the one, if it carries it: an instance
 * leaves out a condition that it cannot read (`markdown/api-reference/rest-apis/c_TableAPI.md:347`), and then the first row is any record of the table.
 */
export async function oneByNumber(client: ServiceNowClient, table: string, what: string, asked: unknown, end = 'Nothing was opened.'): Promise<ServiceNowRecord> {
  const number = String(asked).trim();
  if (SYS_ID.test(number)) return await client.getRecord(table, number);
  if (number.includes('^')) throw new ServiceNowError(`"${number}" is no number of a ${what}: ^ separates conditions. ${end}`, 'INVALID_REQUEST');
  const page = await client.queryRecords({ table, query: `number=${inQuery(number)}`, limit: 1 });
  const [record] = page.records;
  if (!record) throw nothingCame(page, `There is no ${what} ${number} that this account can see. ${end}`);
  const has = textOf(record.number);
  if (has.toLowerCase() !== number.toLowerCase()) {
    throw new ServiceNowError(`Asked for the ${what} ${number}, the instance answered with ${has ? `${has}, another one` : 'a record that shows no number'}, so it did not look for `
      + `the number in "${table}". ${end}`, 'INVALID_REQUEST');
  }
  return record;
}

/** `<sys_id> (Default, Global, In progress)`, one after the other, as the instance shows them. */
export async function candidates(client: ServiceNowClient, table: string, query: string, columns: string[]): Promise<{ count: number; list: string }> {
  const { records, total } = await client.queryRecords({ table, query, fields: ['sys_id', ...columns].join(','), displayValue: 'all', limit: LISTED });
  const count = total ?? records.length;
  const one = (record: ServiceNowRecord): string => `${textOf(record.sys_id)} (${columns.map((c) => shownOf(record[c])).filter(Boolean).join(', ')})`;
  return { count, list: `${records.map(one).join('; ')}${count > records.length ? `; and ${count - records.length} more` : ''}` };
}

/** An argument that takes a sys_id and nothing else, as it stands in a condition: a name would find nothing, and that reads as "there is none" (ARC-09-C338). */
export function onlySysId(given: unknown, argument: string, end = 'Nothing was read.'): string {
  const id = String(given).trim();
  if (!SYS_ID.test(id)) throw new ServiceNowError(`${argument} takes a sys_id (got "${id.slice(0, 80)}"). ${end}`, 'INVALID_REQUEST');
  return id;
}

/** The sys_id of the record with this name, or with this number: one that is a sys_id already goes on as it is, without a request. */
export async function idByName(client: ServiceNowClient, asked: unknown, kind: Named, end: string): Promise<string> {
  const id = String(asked).trim();
  return SYS_ID.test(id) ? id : textOf((await oneByName(client, asked, kind, end, ['sys_id', ...kind.by].join(','))).sys_id);
}
export async function idByNumber(client: ServiceNowClient, table: string, what: string, asked: unknown, end: string): Promise<string> {
  const id = String(asked).trim();
  return SYS_ID.test(id) ? id : textOf((await oneByNumber(client, table, what, asked, end)).sys_id);
}

/**
 * A list by a name that came back empty: is there anything that is called so? Only "there is none" is thrown, with the candidates. Several of one name are lawful for a
 * list, and what cannot be looked up leaves the empty list as it is.
 */
export async function nameOrNone(client: ServiceNowClient, page: { count: number; total?: number | null; rows_left_out?: true }, asked: unknown, kind: Named): Promise<void> {
  if (['', ME].includes(String(asked ?? '').trim()) || page.count > 0 || page.total || page.rows_left_out || SYS_ID.test(String(asked).trim())) return;
  try { await oneByName(client, asked, kind, 'Nothing was listed.', ['sys_id', ...kind.by].join(',')); } catch (e) {
    if (!(e instanceof ServiceNowError) || e.code === 'NOT_FOUND' || e.code === 'AUTHENTICATION_FAILED') throw e;
  }
}

/** The application that a record belongs to (its `sys_scope`), by its scope (`x_acme_app`) or by its name. */
export const APPLICATION: Named = { table: 'sys_scope', what: 'application', by: ['scope', 'name'], apart: [] };
/** The records of that application, for a list. */
export const inApplication = (asked: unknown): string => {
  const scope = String(asked).trim();
  return SYS_ID.test(scope) ? `sys_scope=${scope}` : APPLICATION.by.map((column) => `sys_scope.${column}=${inQuery(scope)}`).join('^OR');
};

/**
 * The record with this sys_id or with exactly this name. None or several is an error that lists the candidates, and `end` says what was not done.
 * `fields` are the columns that come with it: all of them, unless it is looked up only to be pointed to.
 */
export async function oneByName(client: ServiceNowClient, asked: unknown, { table, what, by, near = [], apart }: Named,
  end = 'Nothing was opened.', fields?: string): Promise<ServiceNowRecord> {
  const name = String(asked).trim();
  if (SYS_ID.test(name)) return await client.getRecord(table, name, fields);
  if (name.includes('^')) {
    throw new ServiceNowError(`"${name}" cannot be looked up as a name, because ^ separates conditions: pass the sys_id. ${end}`, 'INVALID_REQUEST');
  }
  const either = (operator: string, columns = by): string => columns.map((column) => `${column}${operator}${name}`).join('^OR');
  const page = await client.queryRecords({ table, query: either('='), limit: 2, ...(fields ? { fields } : {}) });
  const { records } = page;
  // One that the instance counts and does not hand over exists: that is no "not found", and no reason to look for names near it.
  if (records.length === 0 && page.rows_left_out) {
    const hidden = nothingCame(page, '');
    throw new ServiceNowError(`${hidden.message} ${end}`, hidden.code);
  }
  if (records.length > 0 && !records.some((record) => by.some((column) => column in record))) {
    throw new ServiceNowError(`A ${what} came for "${name}", but it does not show ${by.join(' or ')}, so it is not certain that it is the one: `
      + `pass the sys_id. ${end}`, 'INVALID_REQUEST');
  }
  // The instance leaves out a condition that it cannot read, and then any record comes (markdown/api-reference/rest-apis/c_TableAPI.md, sysparm_query).
  const same = records.filter((record) => by.some((column) => textOf(record[column]).toLowerCase() === name.toLowerCase()));
  if (same.length === 1 && records.length === 1) {
    if (page.rows_left_out) {
      throw new ServiceNowError(`The instance counts ${page.total} ${what}s called "${name}" and shows this account one: ${textOf(same[0]!.sys_id)}. Pass the sys_id if that is the one. ${end}`,
        'INSUFFICIENT_PRIVILEGES');
    }
    return same[0]!;
  }
  if (same.length > 0) {
    const { count, list } = await candidates(client, table, either('='), [...by, ...apart]);
    throw new ServiceNowError(`${count} ${what}s are called "${name}": ${list}. ${end} Pass the sys_id of the one you mean.`, 'INVALID_REQUEST');
  }
  const { count, list } = await candidates(client, table, either('CONTAINS', [...by, ...near]), [...by, ...apart]);
  throw new ServiceNowError(count === 0 ? `There is no ${what} called "${name}" that this account can see, and none with these words in its name. ${end}`
    : `There is no ${what} called "${name}" that this account can see. With these words in the name: ${list}. ${end} `
      + 'Pass the exact name or the sys_id.', 'NOT_FOUND');
}
