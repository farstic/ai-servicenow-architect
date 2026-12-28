// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C349 — what stands in a field of a record, read in one way by the tools that make a key, a figure or a verdict from it.
 */
import { ServiceNowError } from './errors.js';

/** The stored value: a reference comes as { link, value }, and with `sysparm_display_value=all` every field as { value, display_value }. */
export function textOf(v: unknown): string {
  if (v === null || v === undefined) return '';
  return typeof v === 'object' ? textOf((v as { value?: unknown }).value) : String(v).trim();
}

/** What a person reads in the field; the stored value when the answer has no other. */
export function shownOf(v: unknown): string {
  const shown = v !== null && typeof v === 'object' ? (v as { display_value?: unknown }).display_value : undefined;
  return typeof shown === 'string' && shown !== '' ? shown : textOf(v);
}

/** The number in a field, or null: an empty field is not 0, and a date is no number. */
export function numberOf(v: unknown): number | null {
  const text = textOf(v);
  return text !== '' && Number.isFinite(Number(text)) ? Number(text) : null;
}

/** Refuses a field that none of the records shows: what is made from it would be made from nothing. */
export function mustShow(records: ReadonlyArray<Record<string, unknown>>, table: string, fields: readonly string[]): void {
  const absent = records.length === 0 ? [] : fields.filter((field) => !records.some((record) => field in record));
  if (absent.length > 0) {
    throw new ServiceNowError(`No record of "${table}" shows ${absent.map((field) => `"${field}"`).join(' and ')}: `
      + 'the table has no such column, or this account may not read it.', 'INVALID_REQUEST');
  }
}
