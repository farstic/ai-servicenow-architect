// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/** The columns that tools filter by on their own account: printed by a page, or held against the instance (src/servicenow/own-columns.ts). */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { notPrinted, ownColumnsIn } from '../../src/servicenow/own-columns.js';

const read = (name: string): Record<string, any> => JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8'));
const needs = read('table-needs.json');
const printed = read('printed-columns.json') as Record<string, string>;
const used = new Set(Object.values(needs).filter((uses) => typeof uses === 'object').flatMap((uses) => Object.entries(uses as Record<string, { filter?: object }>)
  .flatMap(([table, kinds]) => Object.keys(kinds.filter ?? {}).filter((column) => !column.startsWith('sys_')).map((column) => `${table}.${column.split('.')[0]}`))));
const listed = Object.entries(notPrinted).flatMap(([table, columns]) => columns.map((column) => `${table}.${column}`));

describe('columns that a tool chose itself', () => {
  it('each is printed on a page, or stands in the list and is asked first', () => {
    expect([...used].filter((one) => !(one in printed) && !listed.includes(one)), 'look these up in the documentation: a page goes into printed-columns.json, else the column into own-columns.ts').toEqual([]);
  });

  it('neither list holds one that no tool uses, and none stands in both', () => {
    expect([...Object.keys(printed), ...listed].filter((one) => !used.has(one))).toEqual([]);
    expect(listed.filter((one) => one in printed)).toEqual([]);
  });

  it.each<[string, string | undefined, string[]]>([
    ['sys_cs_message', 'conversation=x^ORDERBYsys_created_on', ['conversation']], ['sys_cs_message', 'text=a^^conversation=x', []], ['sys_cs_message', undefined, []],
    ['sn_hr_core_case', 'active=true^NQsubject_person.user_name=a^ORsubject_person.email=a', ['active', 'subject_person']], ['incident', 'number=1', []],
  ])('%s: %s has %j', (table, query, columns) => { expect(ownColumnsIn(table, query)).toEqual(columns); });
});
