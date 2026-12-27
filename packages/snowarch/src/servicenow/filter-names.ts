// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C344 — the names of columns in an encoded query, and what is said of one that the instance does not have.
 *
 * Nothing here decides whether a name is right: the instance does, by a count (`checkFilter` in client.ts). A part that is not
 * understood here is never refused either; the answer names it as not checked.
 */

/**
 * A name, then an operator (`markdown/platform-user-interface/r_OpAvailableFiltersQueries.md`; the last line holds those of other pages). Some
 * compare with a second column, whose name ends at an `@`. A name may begin with a capital, as on that page, and hold a space, so that
 * `Short description=x` is asked about; `JOIN…`, `RLQUERY…` and `123TEXTQUERY321` are no names.
 */
const TERM = new RegExp('^([A-Z]?[a-z][\\w. ]*?)(?:'
  + '(?:N?SAMEAS|[GL]T_(?:OR_EQUALS_)?FIELD|MORETHAN|LESSTHAN)([\\w.]+)(?:@.*)?$'
  + '|!=|[=<>]|(?:NOT )?(?:LIKE|IN)|STARTSWITH|ENDSWITH|IS(?:NOT)?EMPTY|EMPTYSTRING|ANYTHING|BETWEEN|(?:NOT)?ON|DATEPART|DYNAMIC|RELATIVE[GLE][TE]'
  + '|CONTAINS|DOES NOT CONTAIN|VALCHANGES|CHANGES(?:FROM|TO)|MATCH_(?:PAT|RGX))', 's');
const NAME = /^[A-Z]?[a-z][\w. ]*$/;
/** `variables.<sys_id>` and `sys_tags.<sys_id>`: a sys_id is no name of a column. */
const HOLDS_ID = /(?:^|\.)[0-9a-f]{32}(?:\.|$)/;
const SHOWN = 80;

/** The names in a query, the sort included, and the parts that are not understood. `more` are lists of names (`-priority,number`). */
export function namesIn(query: string, more: Array<string | undefined> = []): { names: string[]; unread: string[] } {
  const names = new Set<string>();
  const unread = new Set<string>();
  const skip = (part: string): void => { unread.add(part.length > SHOWN ? `${part.slice(0, SHOWN - 1)}…` : part); };
  const take = (name: string, part: string): void => {
    if (!NAME.test(name)) skip(part);
    else if (HOLDS_ID.test(name)) skip(name);
    // No page says whether the instance takes a blank behind the name off, and the count would vouch for another name than the one that was sent.
    else if (/\s$/.test(name)) skip(part);
    // Every table has it.
    else if (name !== 'sys_id') names.add(name.trim());
  };
  // The conditions between these two are on the records of another table.
  const own = query.replace(/RLQUERY.*?\^ENDRLQUERY/gs, (part) => { skip(part); return ''; });
  for (const term of own.match(/(?:\^\^|[^^])+/g) ?? []) {
    const sort = /^(?:ORDERBYDESC|ORDERBY|GROUPBY)(.*)$/s.exec(term);
    if (sort) { take(sort[1]!, term); continue; }
    if (term === 'EQ') continue;
    const [, name, second] = TERM.exec(term.replace(/^(?:OR|NQ)/, '')) ?? [];
    take(name ?? '', term);
    if (second) take(second, term);
  }
  for (const name of more.flatMap((list) => String(list ?? '').split(','))) {
    const plain = name.trim().replace(/^-/, '');
    if (plain) take(plain, plain);
  }
  return { names: [...names], unread: [...unread] };
}

/** How many letters differ (Levenshtein). */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) next.push(Math.min(next[j - 1]! + 1, row[j]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    row = next;
  }
  return row[b.length]!;
}

/** At most three columns that look like the name: a slip in the spelling first, then those that share all their words with it. */
export function nearest(name: string, columns: string[]): string[] {
  const plain = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]/g, '');
  const words = (text: string): string[] => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const asked = plain(name);
  const slip = Math.min(asked.length - 1, Math.max(2, Math.floor(asked.length / 3)));
  const within = (part: string[], whole: string[]): boolean => part.length > 0 && part.every((word) => whole.includes(word));
  return columns.map((column) => {
    const far = distance(asked, plain(column));
    const shares = within(words(column), words(name)) || within(words(name), words(column));
    return { column, far: far <= slip ? far : shares ? asked.length + far : Infinity };
  }).filter(({ far }) => far !== Infinity).sort((a, b) => a.far - b.far).slice(0, 3).map(({ column }) => column);
}

/** A name that is refused, the columns near it, and whether the table shows a column of that name all the same. */
export interface WrongName { name: string; near: string[]; shown?: boolean }

/** The refusal. `noRows`: the answer was empty, so the instance has the property that makes it answer with nothing. */
export function refusal(table: string, wrong: WrongName[], noRows: boolean): string {
  const quoted = wrong.map(({ name }) => `"${name}"`);
  const all = quoted.length > 1 ? `${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1)}` : quoted[0];
  const many = wrong.length > 1;
  const why = wrong.every(({ shown }) => shown) ? `, although the table shows ${many ? 'those columns' : 'that column'}`
    : `: the table has no such column${many ? 's' : ''}, or this account may not filter by ${many ? 'them' : 'it'}`;
  const would = noRows ? 'The instance answers a filter that it cannot read with no rows, as if there were none.'
    : 'The instance would have left this part out and answered with the rest.';
  const near = wrong.filter((w) => w.near.length > 0).map((w) => `Near "${w.name}": ${w.near.join(', ')}.`);
  return `The instance does not filter "${table}" by ${all}${why}. ${would} `
    + (near.length > 0 ? near.join(' ') : 'snow_disco_table_discover lists the columns of a table.');
}
