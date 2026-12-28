// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C340 — a call that writes several records says of each what became of it.
 *
 * A loop that throws at its third record loses what it did with the first two, and the reader takes the call for one that changed nothing. A loop
 * that swallows the error goes on with a refused password, record after record, and enough of that locks the account.
 */
import type { ErrorCodeName } from '../errors/codes.js';
import { CLASSIFIED } from '../servicenow/net-errors.js';
import { ServiceNowError, markMayBeDone, mayBeDone } from '../utils/errors.js';

export type Row = Record<string, unknown>;

/** After one of these the next write would fare the same. */
const ENDS_ALL: readonly string[] = ['AUTHENTICATION_FAILED', 'LICENCE_NOT_VALID', 'PROXY_AUTH_REQUIRED', ...CLASSIFIED];

/** The names that a sentence lists. */
const LISTED = 10;
export const listed = (names: readonly string[], most = LISTED): string =>
  `${names.slice(0, most).join(', ')}${names.length > most ? ` and ${names.length - most} more` : ''}`;

/** The words of a list, split so that each part fits into a query, which may have 4,096 characters. */
export function portions(words: readonly string[], room = 3_600): string[][] {
  const parts: string[][] = [];
  let left = 0;
  for (const one of words) {
    if (one.length + 1 > left || parts.length === 0) { parts.push([]); left = room; }
    parts.at(-1)!.push(one);
    left -= one.length + 1;
  }
  return parts;
}

/** Any other `status` of a row is the tool's own word for what it did. */
type NotDone = 'failed' | 'not known' | 'not tried' | 'skipped';

/**
 * The field that a tool found with another value than it sent, from the details of its error. The check behind every write finds the same one, and leaves out
 * what a warning of the tool names by its table and field (`notToldBy`): without them one fault stood there twice.
 */
interface Field { table?: string; field?: string }
function fieldOf({ code, details }: ServiceNowError): Field {
  const { table, field } = (code === 'VALUE_NOT_AS_SENT' ? details ?? {} : {}) as Field;
  return table && field ? { table, field } : {};
}

/** Several writes of one call: what became of each, and whether the next one is worth sending. */
export class Writes {
  private readonly names: Record<NotDone, string[]> = { failed: [], 'not known': [], 'not tried': [], skipped: [] };
  private readonly alike = new Map<string, { code: ErrorCodeName; names: string[]; message: string; at: Field }>();
  private first?: ServiceNowError;
  private ended = false;
  private readonly stopAtFirst: boolean;

  /** `stopAtFirst`: the items belong together, so nothing is sent after one that failed. */
  constructor(stopAtFirst = false) {
    this.stopAtFirst = stopAtFirst;
  }

  /**
   * The row of one item: what `write` says of it, or why it failed, or that it was not tried. `named` is what a sentence calls it. A `write` that found a reason
   * not to write answers with the status `skipped`.
   */
  async one(named: string, item: Row, write: () => Promise<Row>): Promise<Row> {
    if (this.ended) {
      this.names['not tried'].push(named);
      return { ...item, status: 'not tried' };
    }
    try {
      const row: Row = { ...item, status: 'done', ...await write() };
      if (row.status === 'skipped') this.names.skipped.push(named);
      return row;
    } catch (e) {
      const error = e instanceof ServiceNowError ? e : new ServiceNowError(e instanceof Error ? e.message : String(e), 'REQUEST_FAILED');
      return { ...item, status: this.fail(named, error), code: error.code, error: error.message };
    }
  }

  /** Counts a failure, also one that stands in an answer: an operation of a batch, a row of an import. */
  fail(named: string, error: ServiceNowError): NotDone {
    const status = mayBeDone(error) ? 'not known' : 'failed';
    this.names[status].push(named);
    const at = fieldOf(error);
    const kind = [error.code, at.table, at.field].join(' ');
    const same = this.alike.get(kind);
    if (same) same.names.push(named);
    else this.alike.set(kind, { code: error.code, names: [named], message: error.message, at });
    this.first ??= error;
    this.ended ||= this.stopAtFirst || ENDS_ALL.includes(error.code);
    return status;
  }

  /** How many ended in one of these ways. */
  count(...how: NotDone[]): number {
    return how.reduce((sum, status) => sum + this.names[status].length, 0);
  }

  /** One warning for each code, and for each field that was not stored as sent, so that fifty refusals do not stand in front of the answer. The audit counts them by `count`. */
  get warnings(): Array<{ code: ErrorCodeName; count: number; message: string } & Field> {
    return [...this.alike.values()].map(({ code, names, message, at }) => ({ code, count: names.length, ...at,
      message: names.length === 1 ? `${names[0]}: ${message}` : `${names.length} with this answer: ${listed(names)}. The first: ${message}` }));
  }

  /** ` Failed (2): a, b. Not tried (1): c.`, or nothing. */
  get rest(): string {
    const { failed, 'not known': unknown, 'not tried': left, skipped } = this.names;
    return (skipped.length ? ` Skipped (${skipped.length}): ${listed(skipped)}.` : '')
      + (failed.length ? ` Failed (${failed.length}): ${listed(failed)}.` : '')
      + (unknown.length ? ` NOT KNOWN (${unknown.length}): ${listed(unknown)}. Read them before you send them again: they may have been done.` : '')
      + (left.length ? ` Not tried (${left.length}): ${listed(left)}.` : '');
  }

  /** How many of `all` items were done, what became of the others, and the warnings about them. */
  told(all: number): { done: number; failed: number; not_known?: number; not_tried: number; skipped?: number; warnings?: Writes['warnings'] } {
    const [failed, unknown, left, skipped] = [this.count('failed'), this.count('not known'), this.count('not tried'), this.count('skipped')];
    return { done: all - failed - unknown - left - skipped, failed, ...(unknown ? { not_known: unknown } : {}), not_tried: left, ...(skipped ? { skipped } : {}), ...(this.first ? { warnings: this.warnings } : {}) };
  }

  /**
   * What stands in front of the rows: a sentence, the counts and the warnings. When none of the `all` items was done, the first error is thrown with its
   * code, and says how far the call came.
   */
  summed(all: number, what: string): Row {
    const told = this.told(all);
    if (this.first && told.done === 0) throw this.nothingDone();
    return { summary: `${told.done} of ${all} ${what}.${this.rest}`, ...told };
  }

  /** The first error, with what it was about and what it left undone. */
  nothingDone(): ServiceNowError {
    const { code, message, details } = this.first!;
    const untouched = this.count('not known') === 0 && ![...this.alike.values()].some(({ code }) => code === 'VALUE_NOT_AS_SENT');
    return markMayBeDone(new ServiceNowError(`${message.replace(/\.?$/, '.')}${this.rest}${untouched ? ' Nothing was written.' : ''}`, code, details), this.first);
  }
}
