// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C335 — whom a message goes to: the people behind the sys_ids of users and groups, and the e-mail to them.
 *
 * An e-mail record takes addresses (`markdown/api-reference/rest-apis/email-api.md`), and an instance skips one without
 * (`markdown/platform-administration/r_EmailLogs.md`). The emergency message sent the sys_ids themselves and was reported as sent.
 */
import { MAX_PAGE, type ServiceNowClient } from '../servicenow/client.js';
import { markMayBeDone, mayBeDone, ServiceNowError } from '../utils/errors.js';
import { plain } from './atf-author.js';

type Row = Record<string, unknown>;
/** `why` is the reason why nobody can write to this person. */
interface Person { sys_id?: string; name: string; email: string; why?: string }
interface NotReached { sys_id?: string; name: string; reason: string }

const SYS_ID = /^[0-9a-f]{32}$/i;
const ADDRESS = /^[^\s,;@]+@[^\s,;@]+$/;
/** Sys_ids in one query, which may have 4,096 characters. */
const PER_QUERY = 100;
/** Addresses in one e-mail: as many as the instance puts into one of its own (`markdown/platform-administration/t_CreateANotification.md`). */
const PER_MAIL = 100;

/** Refused before anything was written. */
export const nothingSent = (why: string): ServiceNowError => new ServiceNowError(`${why} Nothing was sent.`, 'INVALID_REQUEST');

/** The entries of a comma-separated argument. */
export const listOf = (value: unknown): string[] => String(value ?? '').split(',').map((v) => v.trim()).filter(Boolean);

const portions = <T>(list: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** Every row whose field is one of these ids, page by page, and how many more match that this account is not shown. */
async function rowsOf(client: ServiceNowClient, table: string, field: string, ids: readonly string[], fields: string) {
  const rows: Row[] = []; let unread = 0;
  for (const some of portions(ids, PER_QUERY)) {
    const before = rows.length;
    for (let offset = 0; ; offset += MAX_PAGE) {
      const { records, total } = await client.queryRecords({ table, query: `${field}IN${some.join(',')}`, fields, orderBy: 'sys_id', limit: MAX_PAGE, offset });
      rows.push(...records);
      // A short page is no last page: rows that this account may not read are taken out of it. Without a total only an empty one is.
      if (total == null ? records.length : offset + MAX_PAGE < total) continue;
      unread += Math.max(0, (total ?? 0) - (rows.length - before));
      break;
    }
  }
  return { rows, unread };
}

/** A field that this account may not read comes back empty or not at all, so only `active` that reads false makes somebody inactive. */
const personOf = (row: Row, id: string, at = ''): Person => {
  const [name, login, email, active] = ['name', 'user_name', 'email', 'active'].map((field) => plain(row[`${at}${field}`])?.trim() ?? '');
  return { sys_id: id, name: name || login || id, email: email!,
    why: active === 'false' ? 'not active' : ADDRESS.test(email!) ? undefined
      : name || login || email || active ? 'no e-mail address is shown' : 'this account may not read the user\'s record' };
};

/** The people behind these sys_ids, each once: a user, and the members of a group. A sys_id of neither is refused. */
async function peopleBehind(client: ServiceNowClient, named: readonly string[]) {
  const odd = named.filter((id) => !SYS_ID.test(id));
  if (odd.length) throw nothingSent(`${odd.map((id) => `"${id}"`).join(', ')} is no sys_id of a user or a group, and no e-mail address.`);
  const ids = [...new Set(named.map((id) => id.toLowerCase()))];
  const people = new Map<string, Person>();
  for (const row of (await rowsOf(client, 'sys_user', 'sys_id', ids, 'sys_id,name,user_name,email,active')).rows) {
    const id = String(plain(row.sys_id)); people.set(id, personOf(row, id));
  }
  const others = ids.filter((id) => !people.has(id));
  const groups = (await rowsOf(client, 'sys_user_group', 'sys_id', others, 'sys_id,name')).rows
    .map((row) => ({ sys_id: String(plain(row.sys_id)), name: plain(row.name) || String(plain(row.sys_id)), members: 0 }));
  const unknown = others.filter((id) => !groups.some((g) => g.sys_id === id));
  if (unknown.length) throw nothingSent(`${unknown.join(', ')} is no user and no group that this account can read.`);
  const members = await rowsOf(client, 'sys_user_grmember', 'group', groups.map((g) => g.sys_id), 'group,user,user.name,user.user_name,user.email,user.active');
  for (const row of members.rows) {
    const id = plain(row.user); const group = groups.find((g) => g.sys_id === plain(row.group));
    if (!id) continue;
    if (group) group.members++;
    if (!people.has(id)) people.set(id, personOf(row, id, 'user.'));
  }
  return { people: [...people.values()], groups, unread: members.unread };
}

const byName = (who: readonly NotReached[], list = 'not_reached'): string => who.slice(0, 10).map((p) => `${p.name} (${p.reason})`).join(', ')
  + (who.length > 10 ? ` and ${who.length - 10} more, see ${list}` : '');

/** Queues one message for everybody who can be reached. Whoever cannot be does not hold up the others, and is named. */
export async function queueMail(client: ServiceNowClient, named: readonly string[], message: Row) {
  if (!named.length) throw nothingSent('recipients names nobody.');
  const { people, groups, unread } = await peopleBehind(client, named.filter((entry) => !ADDRESS.test(entry)));
  const notReached: NotReached[] = []; const notKnown: NotReached[] = []; const addresses = new Map<string, Person>();
  const leftOut = (who: readonly Person[], reason: string, list = notReached) => list.push(...who.map((p) => ({ sys_id: p.sys_id, name: p.name, reason })));
  for (const p of people) {
    const address = p.email.toLowerCase();
    if (p.why) leftOut([p], p.why);
    else if (!addresses.has(address)) addresses.set(address, p);
  }
  // A duty number outside or a distribution list has no user record, so an address goes along as it is.
  for (const entry of named) if (ADDRESS.test(entry) && !addresses.has(entry.toLowerCase())) addresses.set(entry.toLowerCase(), { name: entry, email: entry });
  for (const g of groups) if (!g.members) notReached.push({ sys_id: g.sys_id, name: `group ${g.name}`, reason: 'no members' });
  if (unread) notReached.push({ name: `${unread} group members`, reason: 'this account may not read them' });
  if (!addresses.size) throw nothingSent(`Nobody can be reached: ${byName(notReached)}.`);

  const emails: Array<{ sys_id?: string; addresses: number }> = [];
  let failed: ServiceNowError | undefined; let unanswered: ServiceNowError | undefined;
  for (const some of portions([...addresses.values()], PER_MAIL)) {
    if (failed?.code === 'AUTHENTICATION_FAILED') { leftOut(some, 'not tried'); continue; }
    try {
      const recipients = some.map((p) => p.email).join(',');
      const stored = await client.createRecord('sys_email', { ...message, recipients });
      const kept = listOf((plain(stored.recipients) ?? recipients).toLowerCase());
      const lost = some.filter((p) => !kept.includes(p.email.toLowerCase()));
      leftOut(lost, 'the instance did not keep the address');
      emails.push({ sys_id: plain(stored.sys_id), addresses: some.length - lost.length });
    } catch (e) {
      // ARC-09-C332: the instance may have taken it, and then a second one reaches the same people again.
      if (mayBeDone(e)) { unanswered = e as ServiceNowError; leftOut(some, 'no answer: it may have gone out', notKnown); continue; }
      failed = e as ServiceNowError; leftOut(some, 'the e-mail failed');
    }
  }
  const lookFirst = notKnown.length ? ` NOT KNOWN (${notKnown.length}): ${byName(notKnown, 'not_known')}. Look for the subject in System Mailboxes `
    + 'before you send it to them again.' : '';
  if (!emails.length && unanswered) {
    throw markMayBeDone(new ServiceNowError(`${unanswered.message}${lookFirst}`
      + (notReached.length ? ` NOT reached (${notReached.length}): ${byName(notReached)}.` : ''), unanswered.code, unanswered.details));
  }
  if (!emails.length) throw failed;
  const count = emails.reduce((sum, e) => sum + e.addresses, 0);
  return {
    summary: `Queued for ${count} address${count === 1 ? '' : 'es'}${emails.length > 1 ? `, in ${emails.length} e-mails` : ''}.`
      + (notReached.length ? ` NOT reached (${notReached.length}): ${byName(notReached)}.` : '')
      + (failed ? ` The instance answered: ${failed.message} Send it again only to those in not_reached whose reason is "the e-mail failed" or "not tried"; `
        + `the others have it already${notKnown.length ? ' or may have it' : ''}.` : '')
      + lookFirst
      + ' This tool does not see whether it arrives: look into System Mailboxes.',
    action: 'queued', emails, not_reached: notReached, ...(notKnown.length ? { not_known: notKnown } : {}),
  };
}
