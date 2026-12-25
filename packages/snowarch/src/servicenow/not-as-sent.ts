// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C336 — the stored record against what was sent: a column that the answer does not show, and one that holds
 * another value.
 *
 * ARC-09-C93 finds a string that was cut. The same answer shows two more losses, and nothing looked at them. A name that
 * the table does not have (`assignmentgroup`) stops no write, so nothing says that it went nowhere: that an instance
 * ignores it is assumed (`docs/PLATFORM-NOTES.md` PN-10), and the answer shows it either way. And the Table API stores
 * what it is given "in the database without manipulation" (`markdown/api-reference/rest-apis/c_TableAPI.md`,
 * sysparm_input_display_value), so where another value stands, a rule of the instance set it, or the write to that column
 * was not taken.
 *
 * FALSE ALARMS ARE THE OTHER FAILURE, as in `stored-values.ts`. What an instance keeps in a form of its own is not
 * compared: the type of the column says so when the dictionary was read before the write
 * (`markdown/platform-administration/r_FieldTypes.md`), and without the type the look of the two values does.
 *
 * This module only compares and words it. When it is asked, and what is read to settle a doubt, stands in
 * `stored-values.ts`.
 */

export interface NotAsSentWarning {
  code: 'FIELD_NOT_STORED' | 'VALUE_NOT_AS_SENT';
  operation: 'create' | 'update';
  table: string;
  sys_id?: string;
  field: string;
  message: string;
  /** Set when the write was made by a step of a playbook, as on a `CutValueWarning`. */
  step?: number;
  tool?: string;
}

/** One column whose stored value is not the one that was sent. */
export interface Deviation {
  field: string;
  /**
   * `missing`: the record came back whole and without the column. `empty`: a value was sent and none is there. `kept`: it
   * was to be emptied and holds a value. `other`: it holds another value. `named`: a reference was sent a text and holds a
   * record. `text`: a reference holds the text, which is no sys_id.
   */
  kind: 'missing' | 'empty' | 'kept' | 'other' | 'named' | 'text';
  given: string;
  now: string;
  /** For `named` and `text`: the table that the reference points to. */
  table?: string;
}

/** Nothing that comes back in these can be held against what was sent: an entry, a secret, a file. */
const NOT_COMPARED = new Set(['journal', 'journal_input', 'journal_list', 'password', 'password2', 'glide_var', 'variables',
  'compressed', 'file_attachment', 'image', 'user_image', 'video', 'audio', 'documentation_field', 'related_tags']);
/** What comes back in these has a form of its own. That nothing came back can be told all the same. */
const OTHER_FORM = new Set(['date', 'datetime', 'due_date', 'glide_date', 'glide_date_time', 'glide_time', 'glide_utc_time',
  'glide_precise_time', 'calendar_date_time', 'schedule_date_time', 'integer_date', 'integer_time', 'insert_timestamp', 'time',
  'glide_duration', 'timer', 'html', 'html_script', 'html_template', 'translated_html', 'currency', 'currency2', 'price',
  'phone_number_e164', 'glide_encrypted', 'name_values', 'simple_name_values', 'xml']);

/** Without the type the name has to do: the instance answers a journal field with nothing. */
const JOURNAL = /^(?:comments|work_notes|comments_and_work_notes)$/;
/** A secret comes back hashed or not at all, and no message repeats one. */
const SECRET = /passw|passphrase|secret|token|credential|private_key|api_key/i;
const DATE_OR_TIME = /^\d{4}-\d\d-\d\d(?:[ T]\d\d:\d\d.*)?$|^\d\d:\d\d(?::\d\d)?$/;
const MARKUP = /<[a-z!/][^>]{0,200}>/i;
const MONEY = /^[A-Z]{3};/;
/** What a column holds that was emptied: an empty yes-or-no is false, an empty number, amount or duration is zero. */
const NOTHING = /^(?:|false|(?:[A-Z]{3};)?[0.,]+|1970-01-01 00:00:00)$/;

/** One of these is in every record. An answer that shows none of them is a part of one, and what it lacks says nothing. */
const IN_EVERY_RECORD = ['sys_created_on', 'sys_updated_on', 'sys_mod_count'];

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A value as text. A reference stands for its sys_id, and nothing for ''. */
function textOf(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (isObject(value) && 'value' in value) return textOf(value.value);
  if (typeof value !== 'object') return String(value);
  return Object.keys(value).length === 0 ? '' : JSON.stringify(value);
}

const SYS_ID = /^[0-9a-f]{32}$/i;
const NUMBER = /^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d*)?$|^[+-]?\.\d+$/;
const YES_NO = new Map([['true', true], ['1', true], ['false', false], ['0', false]]);
/** Not one of digits and points alone: that is an address, where the points count. */
const PHONE = /^(?=.*[+()\s-])\+?[\d\s().-]{7,}$/;

const numberIn = (text: string): number | null => (NUMBER.test(text) ? Number(text.replace(/,/g, '')) : null);

/** A list without the blanks at its commas, a condition without its closing mark, JSON without its layout. */
function plainForm(text: string): string {
  if (/^[[{]/.test(text)) {
    try { return JSON.stringify(JSON.parse(text)); } catch { /* it only looks like JSON */ }
  }
  const list = /^[^\s,]+(?:\s*,\s*[^\s,]+)*,?$/.test(text) ? text.replace(/\s+|,$/g, '') : text;
  return list.replace(/^\^|\^EQ$/g, '');
}

/** Whether two texts are one value: `1` for true, `1.50` for 1.5, a sys_id in capitals, the line ends of the platform. */
export function sameValue(given: string, now: string, type?: string): boolean {
  const [a, b] = [given, now].map((text) => text.replace(/\r\n?/g, '\n').trim()) as [string, string];
  if (a === b) return true;
  if ([a, b].some((text) => /^(?:true|false)$/.test(text)) && YES_NO.has(a) && YES_NO.has(b)) return YES_NO.get(a) === YES_NO.get(b);
  if (SYS_ID.test(a)) return a.toLowerCase() === b.toLowerCase();
  // In a text column `007` is not 7.
  if (type !== 'string') {
    const [x, y] = [numberIn(a), numberIn(b)];
    if (x !== null && y !== null) {
      // "Number field with up to two digits after the decimal points" (r_FieldTypes.md): a rounded one is the same.
      const places = b.split('.')[1]?.length ?? 0;
      return x === y || (places >= 2 && Math.abs(x - y) <= 0.5 * 10 ** -places + 1e-9);
    }
  }
  if (PHONE.test(a)) return a.replace(/\D/g, '') === b.replace(/[+()\s.-]/g, '');
  return plainForm(a) === plainForm(b);
}

/** The table of a reference and what stands behind it: `…/table/sys_user/Joe`. A link with `?name=` is one by a name. */
function linkOf(field: unknown): { table?: string; id?: string } {
  const [, table, id] = (isObject(field) && typeof field.link === 'string' && /\/table\/([A-Za-z]\w*)\/([^/?#]+)$/.exec(field.link)) || [];
  return { table, id };
}

export interface Comparison {
  update: boolean;
  /** The type of a column where the dictionary has said it. */
  typeOf: (field: string) => string | undefined;
  /** The columns whose value was cut, by its look: `stored-values.ts` tells those. */
  cut: ReadonlySet<string>;
  /** The answer holds display values, so only a missing column can be told. */
  displayValues?: boolean;
}

/** Every column of `sent` that `stored` does not hold as it was sent, and the column that shows the record to be whole. */
export function deviations(sent: Record<string, unknown>, stored: Record<string, unknown>, { update, typeOf, cut, displayValues }: Comparison):
{ odd: Deviation[]; whole?: string } {
  const whole = IN_EVERY_RECORD.find((column) => Object.hasOwn(stored, column));
  const odd: Deviation[] = [];
  for (const [field, value] of Object.entries(sent)) {
    const type = typeOf(field);
    if (value === undefined || (type ? NOT_COMPARED.has(type) : JOURNAL.test(field))) continue;
    const given = textOf(value);
    if (!Object.hasOwn(stored, field)) {
      if (whole) odd.push({ field, kind: 'missing', given, now: '' });
      continue;
    }
    if (displayValues || SECRET.test(field)) continue;
    const now = textOf(stored[field]);
    const add = (kind: Deviation['kind'], table?: string): void => { odd.push({ field, kind, given, now, ...(table ? { table } : {}) }); };
    // No page gives the form of a list or an object that was sent.
    const comparable = value === null || typeof value !== 'object' || 'value' in value;
    if (given.trim() === '') {
      // A new record may hold the default of the column.
      if (comparable && update && !NOTHING.test(now.trim())) add('kept');
    } else if (now.trim() === '') {
      // Without the type it may be a column that is never shown.
      if (type) add('empty');
    } else if (!comparable || (type ? OTHER_FORM.has(type)
      : cut.has(field) || DATE_OR_TIME.test(now) || MARKUP.test(given) || MARKUP.test(now) || MONEY.test(given))) {
      continue;
    } else {
      const { table, id } = linkOf(stored[field]);
      if (!sameValue(given, now, type)) {
        // "including the scope and script name" (`markdown/api-reference/scripts/c_UIScripts.md`).
        if (field === 'api_name' && now.endsWith(`.${given.trim()}`)) continue;
        if (table && SYS_ID.test(now) && !SYS_ID.test(given.trim())) add('named', table);
        else add('other');
      } else if (table && !SYS_ID.test(now) && now !== 'global' && (id === now || id === encodeURIComponent(now))) {
        // `global` is a sys_id: of a domain (`sys_domain` in the examples of c_TableAPI.md) and of a scope.
        add('text', table);
      }
    }
  }
  return { odd, whole };
}

/** The write that a deviation belongs to. */
export interface OddWrite { operation: 'create' | 'update'; table: string; sysId?: string; live: boolean; columns?: string[] }

/** What was read to settle a doubt. */
export interface Settled {
  /** `none`: the dictionary shows other columns of the table, and not this one. `there`: it shows this one. */
  column?: 'none' | 'there';
  /** Whether a record has the text as its sys_id. */
  record?: 'none' | 'there';
}

const SHORT = 80;

/** Both values, or where two long ones first differ. */
function both(given: string, now: string): string {
  if (given.length <= SHORT && now.length <= SHORT) return `${JSON.stringify(given)} was sent, and the instance stored ${JSON.stringify(now)}`;
  let at = 0;
  while (at < given.length && given[at] === now[at]) at += 1;
  const part = (text: string): string => `${at > 20 ? '…' : ''}${text.slice(Math.max(0, at - 20), at + 40)}${text.length > at + 40 ? '…' : ''}`;
  return `${given.length} characters were sent and ${now.length} are stored. They first differ at character ${at + 1}: `
    + `${JSON.stringify(part(given))} was sent, ${JSON.stringify(part(now))} is stored`;
}

const short = (text: string): string => JSON.stringify(text.length > SHORT ? `${text.slice(0, SHORT)}…` : text);

function sentence({ field, kind, given, now, table }: Deviation, { column, record }: Settled, near: string[]): string {
  const names = near.length > 0 ? ` Its columns with a name like that: ${near.join(', ')}.` : '';
  switch (kind) {
    case 'missing': return column === 'none' ? `the table has no such column, so nothing was stored for it.${names}`
      : column === 'there' ? 'the table has the column and the answer does not show it, so this account may not read it, and what was stored is not known.'
        : `the answer shows no field "${field}": the table has no such column, or this account may not read it.${names}`;
    case 'empty': return `${short(given)} was sent, and the answer shows the field empty: it was not stored, or this account may not read it.`;
    case 'kept': return `it was to be emptied, and the instance still holds ${short(now)}.`;
    case 'named': return `${short(given)} was sent, which is no sys_id, and the reference holds the record ${now} of ${table}: look whether it is the one you mean.`;
    case 'text': return `the reference holds the text ${short(given)}, which is no sys_id${record === 'none' ? ` and names no record of ${table}`
      : `; whether a record of ${table} has it could not be read`}. A reference takes the sys_id of the record.`;
    default: return `${both(given, now)}. A rule of the instance set it, or the write to this field was not taken.`;
  }
}

/** The warning for one deviation. `near`: columns of the record with a name like the one that is missing. */
export function warningOf(write: OddWrite, odd: Deviation, settled: Settled, near: string[]): NotAsSentWarning {
  const { operation, table, sysId, live } = write;
  return {
    code: odd.kind === 'missing' || odd.kind === 'empty' ? 'FIELD_NOT_STORED' : 'VALUE_NOT_AS_SENT',
    operation, table, ...(sysId ? { sys_id: sysId } : {}), field: odd.field,
    message: `${table}.${odd.field}: ${sentence(odd, settled, near)}${operation === 'create'
      ? ' The record exists: correct it with a modify, and do not add it again.' : ' The record was updated all the same: look at it, and correct it with a modify if it matters.'}${
      live ? ' It is active: set active to false until it is corrected, if this changes what it does.' : ''}`,
  };
}
