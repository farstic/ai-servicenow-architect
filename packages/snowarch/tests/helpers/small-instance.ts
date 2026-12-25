// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * A small instance behind the one HTTP seam (`src/servicenow/http.ts`): records in tables, read and counted by an encoded query, and written.
 *
 * A case holds what stands in the tables and what the tool says about it, and not which requests it sent. The instance does what the pages
 * say: a condition on a column that the table does not have is left out, or empties the answer with the property
 * (`markdown/api-reference/rest-apis/c_TableAPI.md`, sysparm_query); the total comes in X-Total-Count; a reference comes as { link, value }.
 *
 *   const instance = vi.hoisted(() => ({ calls: [], tables: {} }) as SmallInstance);
 *   vi.mock('../../src/servicenow/http.js', async () => (await import('../helpers/small-instance.js')).smallInstance(instance));
 */
export interface Reference { to: string; value: string; text: string }

export interface SmallInstance {
  calls: URL[];
  /** Table → its records. The columns of a table are those that one of its records has. */
  tables: Record<string, Array<Record<string, string | Reference>>>;
  /** `glide.invalid_query.returns_no_rows`. */
  strict?: boolean;
  /**
   * The status of an answer, by a part of its method, address and query (decoded), such as `PATCH /api/now/table/x`; a function looks at what was sent.
   * 0: the connection is lost, and no answer comes.
   */
  refuses?: Record<string, number | ((body: any) => number | undefined)>;
  /** What an address answers that is no table, by its method and path. What it gives back is the body; an error status goes into `status`. */
  answers?: Record<string, (asked: { url: URL; body: any }) => { status?: number; [key: string]: unknown }>;
  /** A business rule of the instance: it has a record after each write to it, and what it changes is what is stored. */
  rule?: (table: string, record: Record<string, string | Reference>) => void;
  /** How many of the records that match this account may not read, in every table or by table: they are counted and do not come. */
  hidden?: number | Record<string, number>;
  /** The instance does not say how many records match (no X-Total-Count). */
  noTotal?: boolean;
  /** Columns that this account may not read: they are filtered by and do not come. */
  unreadable?: string[];
  /** Whether capitals count in a condition. Two pages contradict each other, so a case that depends on it runs both ways; an instance decides (C343). */
  capitals?: boolean;
  /** The sys_id of the account that has signed in, for `javascript:gs.getUserID()` in a query. */
  me?: string;
  /** What was sent to be stored, in order. A create adds a record to its table and a change goes into the one it names, both as they were sent. */
  written?: Array<{ table: string; sys_id?: string; body: Record<string, unknown> }>;
}

export const ref = (to: string, value: string, text = value): Reference => ({ to, value, text });
const raw = (v: string | Reference | undefined): string => (typeof v === 'object' ? v.value : v ?? '');
const shown = (v: string | Reference | undefined): string => (typeof v === 'object' ? v.text : v ?? '');

const CONDITION = /^([a-z][a-z0-9_.]*?)(ISNOTEMPTY|ISEMPTY|NOT IN|IN|LIKE|CONTAINS|STARTSWITH|!=|>=|<=|=|<|>)(.*)$/s;

function holds(row: Record<string, string | Reference>, column: string, operator: string, value: string, capitals = false): boolean {
  const has = raw(row[column]);
  // A comparison reads the date that a script gives; a reference is searched by its text (r_OpAvailableFiltersQueries.md).
  const days = /^javascript:gs\.daysAgo\((\d+)\)$/.exec(value)?.[1];
  const than = days ? new Date(Date.now() - Number(days) * 86_400_000).toISOString().slice(0, 19).replace('T', ' ') : value;
  const as = (v: string): string => (capitals ? v : v.toLowerCase());
  const text = as(shown(row[column]));
  switch (operator) {
    case 'ISEMPTY': return has === '';
    case 'ISNOTEMPTY': return has !== '';
    case 'IN': return as(value).split(',').includes(as(has));
    case 'NOT IN': return !as(value).split(',').includes(as(has));
    case 'LIKE': case 'CONTAINS': return text.includes(as(value));
    case 'STARTSWITH': return text.startsWith(as(value));
    case '!=': return as(has) !== as(value);
    case '>=': return has >= than;
    case '<=': return has <= than;
    case '<': return has < than;
    case '>': return has > than;
    default: return as(has) === as(value);
  }
}

/** Stands for a caret in a value while a query is taken apart: no query holds a NUL. */
const CARET = String.fromCharCode(0);

/** The records of a table that a query matches, in its order. */
function matching(instance: SmallInstance, table: string, query: string): Array<Record<string, string | Reference>> {
  const rows = instance.tables[table] ?? [];
  const columns = new Set(rows.flatMap((row) => Object.keys(row)));
  const sort: Array<[string, number]> = [];
  let unread = false;
  // `^^` is a caret in a value (GlideStringUtilScopedAPI.md:145-166) and separates nothing; an empty condition is one that cannot be read.
  const parts = query.replaceAll('^^', CARET).split('^NQ').map((part) => {
    // a^ORb^c is (a or b) and c.
    const all: Array<Array<[string, string, string]>> = [];
    for (const escaped of query === '' ? [] : part.split('^')) {
      const term = escaped.replaceAll(CARET, '^');
      if (term === 'EQ') continue;
      const by = /^ORDERBY(DESC)?(.+)$/.exec(term);
      if (by) { if (columns.has(by[2]!)) sort.push([by[2]!, by[1] ? -1 : 1]); continue; }
      const or = term.startsWith('OR');
      const [, column, operator, value] = CONDITION.exec(or ? term.slice(2) : term) ?? [];
      if (!column || !columns.has(column)) { unread = true; continue; }
      const is = value === 'javascript:gs.getUserID()' ? instance.me ?? '' : value!;
      if (or && all.length > 0) all.at(-1)!.push([column, operator!, is]);
      else all.push([[column, operator!, is]]);
    }
    return all;
  });
  if (unread && instance.strict) return [];
  const found = rows.filter((row) => parts.some((all) => all.every((either) => either.some(([c, o, v]) => holds(row, c, o, v, instance.capitals)))));
  return sort.length === 0 ? found : [...found].sort((a, b) => {
    for (const [column, way] of sort) {
      const [x, y] = [shown(a[column]), shown(b[column])];
      if (x !== y) return x < y ? -way : way;
    }
    return 0;
  });
}

export function smallInstance(instance: SmallInstance): Record<string, unknown> {
  return {
    snFetch: async (address: string | URL, { method = 'GET', body: sent }: { method?: string; body?: string } = {}) => {
      const url = new URL(String(address));
      const other = instance.answers?.[`${method} ${url.pathname}`];
      if (other) {
        instance.calls.push(url);
        const { status = 200, ...body } = other({ url, body: sent === undefined ? undefined : JSON.parse(sent) });
        return { ok: status === 200, status, statusText: '', json: async () => body, text: async () => JSON.stringify(body), headers: { get: () => null } };
      }
      const [, kind, table = '', sysId] = /^\/api\/now\/(table|stats)\/([^/]+)(?:\/([^/]+))?$/.exec(url.pathname) ?? [];
      const given = (name: string): string => url.searchParams.get(`sysparm_${name}`) ?? '';
      // The client's own question, what this instance does with a name that no table has, belongs to no case; every instance has users.
      const learns = given('query').includes('snowarch_no_such_column');
      if (learns || (kind === 'stats' && table === 'sys_user' && !(table in instance.tables))) {
        const body = { result: { stats: { count: learns && instance.strict ? '0' : '1' } } };
        return { ok: true, status: 200, statusText: '', json: async () => body, text: async () => JSON.stringify(body), headers: { get: () => null } };
      }
      instance.calls.push(url);
      const asked = `${method} ${url.pathname}?${given('query')}`;
      const refused = Object.entries(instance.refuses ?? {}).filter(([part]) => asked.includes(part))
        .map(([, how]) => (typeof how === 'function' ? how(JSON.parse(sent ?? '{}')) : how)).find((how) => how !== undefined);
      if (refused === 0) throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) });
      const status = !(table in instance.tables) ? 400 : refused ?? 0;
      const all = given('display_value') === 'all';
      const cell = (v: string | Reference): unknown => {
        const link = typeof v === 'object' && v.value ? { link: `https://dummy.service-now.com/api/now/table/${v.to}/${v.value}` } : {};
        return all ? { display_value: shown(v), value: raw(v), ...link } : typeof v === 'object' && v.value ? { ...link, value: raw(v) } : raw(v);
      };
      const names = given('fields').split(',').filter(Boolean);
      const show = (row: Record<string, string | Reference>): Record<string, unknown> => Object.fromEntries(
        Object.entries(row).filter(([name]) => (names.length === 0 || names.includes(name)) && !instance.unreadable?.includes(name)).map(([name, v]) => [name, cell(v)]));

      const found = matching(instance, table, given('query'));
      let result: unknown;
      if (method !== 'GET' && !status) {
        const data = JSON.parse(sent ?? '{}') as Record<string, unknown>;
        (instance.written ??= []).push({ table, ...(sysId ? { sys_id: sysId } : {}), body: data });
        const stored = Object.fromEntries(Object.entries(data).map(([name, v]) => [name, typeof v === 'object' ? JSON.stringify(v) : String(v)]));
        const rows = instance.tables[table]!;
        let row = rows.find((one) => raw(one.sys_id) === sysId);
        if (row) Object.assign(row, stored);
        else if (!sysId) rows.push(row = { sys_id: `${rows.length + 1}`.padStart(32, 'f'), ...stored });
        if (row) instance.rule?.(table, row);
        if (row) result = show(row);
      } else if (sysId !== undefined) {
        const one = (instance.tables[table] ?? []).find((row) => raw(row.sys_id) === sysId);
        if (one) result = show(one);
      } else if (kind === 'stats') {
        const by = given('group_by');
        const groups = new Map<string, number>();
        for (const row of by ? found : []) groups.set(raw(row[by]), (groups.get(raw(row[by])) ?? 0) + 1);
        result = by ? [...groups].map(([value, n]) => ({ stats: { count: String(n) }, groupby_fields: [{ field: by, value }] }))
          : { stats: { count: String(found.length) } };
      } else {
        const from = Number(given('offset') || 0);
        const hidden = typeof instance.hidden === 'object' ? instance.hidden[table] ?? 0 : instance.hidden ?? 0;
        // The limit comes before the access rules (`markdown/api-reference/rest-apis/c_TableAPI.md:276`): a page with hidden rows is short.
        result = found.map((row, n) => [row, n] as const).slice(from, from + Number(given('limit') || 10_000)).filter(([, n]) => n >= hidden).map(([row]) => show(row));
      }
      const missing = result === undefined;
      const code = status || (missing ? 404 : 200);
      const body = code === 200 ? { result }
        : { error: { message: table in instance.tables ? (missing ? 'No Record found' : 'refused') : `Invalid table ${table}`, detail: '' }, status: 'failure' };
      return {
        ok: code === 200, status: code, statusText: '', json: async () => body, text: async () => JSON.stringify(body),
        headers: { get: (name: string) => (kind === 'table' && sysId === undefined && !instance.noTotal
          && name.toLowerCase() === 'x-total-count' ? String(found.length) : null) },
      };
    },
    resetHttpDispatcher: () => {},
    proxyConfigured: () => false,
  };
}
