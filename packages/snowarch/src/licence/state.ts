// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-11-C1 — the licence as the checkout holds it, and the one line that says so: the server's copy.
 *
 * The CLI's `tools/snowarch/lib/licence/state.mjs` is the other copy, and
 * `tools/snowarch/tests/licence-parity.test.mjs` holds `licenceLine` and `listSource` to the CLI's
 * output on every case. Two files under the project's `.local/`: `licence.json`, copied in by hand,
 * and `revocations.json`, the last list a fetch brought back and when it was checked. Enforcement is on
 * every build (ARC-11-C6, from 2.0.13), and no variable turns it off.
 */
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { makePrivateDir } from '../store/acl.js';
import { errnoName, standsAt } from '../store/paths.js';
import { join } from 'node:path';
import { checkLicence, readList, type LicenceStatus, type ProductKey, type VerifiedList } from './core.js';
import { PRODUCT_KEYS } from './keys.js';
import { renameOver } from '../utils/files.js';

// The states enforcement refuses, with the commands that run without a licence: one gate for both doors, the
// engine's and this package's CLI (ARC-11-C6, step 4b).
export { REFUSED } from './gate.js';

/** The project directory: Claude Code's `CLAUDE_PROJECT_DIR`, else the working directory — as the store's. */
export const projectRoot = (): string => {
  const dir = process.env.CLAUDE_PROJECT_DIR;
  return dir !== undefined && dir !== '' ? dir : process.cwd();
};

export const licencePath = (root: string): string => join(root, '.local', 'licence.json');
export const revocationsPath = (root: string): string => join(root, '.local', 'revocations.json');

export interface ListCache {
  checkedAt: string;
  source?: string;
  list: unknown;
}

export interface CheckoutStatus extends LicenceStatus {
  enforced: boolean;
  /** The system's code when a licence is there, or the way to it is, and cannot be read; absent otherwise. The state is `missing` then (ARC-09-C323). */
  unreadable?: string;
  list: { version: number; checkedAt: string } | null;
}

export interface ListSource { url: string; ref: string; path: string }

/**
 * What is at the licence's place (ARC-09-C323): its text, or nothing, or something that cannot be read, with the system's code. The third used to be told as
 * the second: with the whole `.local` on a drive that was not connected, every command said "licence missing" to somebody who has one.
 *
 * ONLY WORDS HANG ON IT. The verdict for all three but the first is `missing`, so what is refused, with which exit code, and what runs without a licence is as
 * it was. The CLI's copy is `tools/snowarch/lib/licence/state.mjs`, and the parity test holds the two.
 */
export function readLicence(root: string): { text: string | null; unreadable?: string } {
  const path = licencePath(root);
  const at = standsAt(path);
  if (at.state === 'missing') return { text: null };
  if (at.state === 'unreachable') return { text: null, unreadable: at.errno };
  try { return { text: readFileSync(path, 'utf8') }; } catch (e) { return { text: null, unreadable: errnoName(e) }; }
}

export const readLicenceText = (root: string): string | null => readLicence(root).text;

/** The state as a refusal says it: its own word, or, for a licence that cannot be read, that and the system's code. */
export const stateWords = (s: { state: string; unreadable?: string }): string =>
  (s.unreadable === undefined ? s.state : `cannot be read (${s.unreadable})`);

/** The cache, or `null`. A malformed file is an absent one. */
export function readListCache(root: string): ListCache | null {
  try {
    const raw = JSON.parse(readFileSync(revocationsPath(root), 'utf8')) as ListCache | null;
    return raw && typeof raw === 'object' && typeof raw.checkedAt === 'string' ? raw : null;
  } catch { return null; }
}

/** Written whole, atomically, 0600 — the discipline of every `.local/` file. */
export function writeListCache(root: string, { list, checkedAt, source }: { list: unknown; checkedAt: string; source: string }): void {
  const path = revocationsPath(root);
  makePrivateDir(join(root, '.local'));
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify({ checkedAt, source, list }, null, 2)}\n`, { mode: 0o600 });
  renameOver(tmp, path);
  if (process.platform !== 'win32') chmodSync(path, 0o600);
}

/** The cached list, verified — or `null`, which is what an unverifiable one is. */
export function heldList(cache: ListCache | null, keys: readonly ProductKey[] = PRODUCT_KEYS): VerifiedList | null {
  if (!cache?.list) return null;
  const list = readList(cache.list, { keys });
  return list.ok ? list : null;
}

/**
 * The checkout's licence, judged against the held list. `enforced` is true on every build. `env` is accepted and
 * read by nothing: no variable turns enforcement off, and `licence/unconditional.test.ts` passes every value to show it.
 */
export function licenceStatus(root: string, { keys = PRODUCT_KEYS, now = new Date() }:
  { keys?: readonly ProductKey[]; now?: Date; env?: unknown } = {}): CheckoutStatus {
  const cache = readListCache(root);
  const list = heldList(cache, keys);
  const { text, unreadable } = readLicence(root);
  const status = checkLicence(text, { keys, list, now });
  return { ...status, ...(unreadable === undefined ? {} : { unreadable, reason: `.local/licence.json cannot be read (${unreadable})` }),
    enforced: true, list: list && cache ? { version: list.version, checkedAt: cache.checkedAt } : null };
}

/**
 * The line: the same words as the CLI's banner (the parity test holds them). It begins with the state in every case, for a licence that cannot be read as
 * well: the Architect's own instructions stop at the word `missing`.
 */
export function licenceLine(s: Pick<LicenceStatus, 'state' | 'id' | 'scope' | 'perpetual' | 'validUntil'> & { unreadable?: string }): string {
  const parts = [`Licence: ${s.state}`];
  if (s.unreadable !== undefined) parts.push(stateWords(s));
  if (s.state === 'ok' || s.state === 'expiring') {
    parts.push(String(s.id));
    if (s.scope === 'design-only') parts.push('design-only');
    parts.push(s.perpetual ? 'perpetual' : `until ${s.validUntil}`);
  }
  return parts.join(' · ');
}

/**
 * What is left of the term, in the same words as the CLI's `daysLeftPhrase` (the parity test holds them): the day of
 * `valid_until` counts, until 00:00 UTC of the next, so 0 days left is the last day, named so (ARC-11-C6 step 7).
 */
export function daysLeftPhrase(days: number): string {
  if (days === 0) return 'last day';
  return days === 1 ? '1 day left' : `${days} days left`;
}

const OWNER_NAME = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;

/** `owner/name` is GitHub over HTTPS; anything else is a URL or path, used as written. */
export const repoUrl = (repo: string): string => (OWNER_NAME.test(repo) ? `https://github.com/${repo}.git` : repo);

/** `{ url, ref, path }` from `engine.config.json`'s `licence.revocations`, or `null` when none is configured. */
export function listSource(config: unknown): ListSource | null {
  const r = (config as { licence?: { revocations?: { repo?: unknown; ref?: unknown; path?: unknown } } } | null)
    ?.licence?.revocations;
  if (!r || typeof r !== 'object' || typeof r.repo !== 'string' || r.repo === '') return null;
  return {
    url: repoUrl(r.repo),
    ref: typeof r.ref === 'string' && r.ref !== '' ? r.ref : 'main',
    path: typeof r.path === 'string' && r.path !== '' ? r.path : 'revocations.json',
  };
}
