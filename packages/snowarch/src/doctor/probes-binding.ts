// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * The doctor's probes: ARC-07-S03's implementation, adapted to ARC-04-S12's declaration.
 *
 * Two signatures existed for one job — the doctor declared `runAll(instanceLabel)` before the
 * probes were written, and the probes landed as `probeAll(client, options)`. Adapting them in ONE
 * place is the whole point of this file: a check that built its own client would be a second
 * answer to "how do we authenticate a probe", and the first thing such an answer loses is
 * `maxRetries: 0` — the rule that stops a 401 becoming three.
 *
 * WHAT THIS NEVER DOES IS WRITE. The wizard records `lastProbe` in the store; the doctor reads and
 * reports. A doctor that wrote its findings would change the file it is diagnosing, and a user
 * comparing two runs could not tell which changes were theirs.
 */
import { probeClientFor, probeOptionsFor } from '../servicenow/probe-client.js';
import { probeAll, toLastProbe } from '../servicenow/probes.js';
import { releaseWords } from '../servicenow/release.js';
import { withLogLevel } from '../utils/logging.js';
import type { ProbeClient, ProbeAll } from '../servicenow/probes.js';
import type { StoreInstance } from '../store/schema.js';
import { storeEntry } from './store-entry.js';
import type { CheckStatus, Probes } from './types.js';
import { cliSpelling } from '../cli/tty.js';

/** `auth ok · write ok · scripting role missing (…)` — one line, statuses only. */
export function describeProbes(result: ProbeAll): string {
  // ARC-09-C322 — an error says which one: its remedy is "the message carries that response", and this line is the message.
  const { status, detail } = result.auth;
  const parts = [`auth ${status}${status === 'error' && detail ? ` (${detail})` : ''}`];
  for (const c of result.capabilities) {
    if (c.status === 'skipped') continue;
    // The flag's own name, lower-cased and without the suffix every flag shares: the line is read
    // at a glance and `WRITE_ENABLED ok · CMDB_WRITE_ENABLED ok` is six words of noise.
    parts.push(`${c.flag.replace(/_ENABLED$/, '').toLowerCase()} ${c.status}`);
  }
  if (result.release !== undefined) parts.push(`release ${releaseWords(result.release)}`);
  return parts.join(' · ');
}

/** The worst status wins, and only `ok` is ok. A probe that could not run is a `warn`, not a pass. */
export function statusOf(result: ProbeAll): CheckStatus {
  if (result.auth.status === 'auth failed') return 'fail';
  if (result.auth.status !== 'ok') return 'warn';
  return result.capabilities.some((c) => c.status === 'error' || c.status === 'unreachable')
    ? 'warn'
    : 'ok';
}

export interface ProbeBindingDeps {
  probe?: typeof probeAll;
  makeClient?: (entry: Parameters<typeof probeClientFor>[0]) => ProbeClient;
  env?: NodeJS.ProcessEnv;
  /** ARC-07-C38 — beside the `env` this already took, for the remedy below. */
  platform?: NodeJS.Platform;
  /** The store, injected: a test supplies an entry without writing credentials to a disk. */
  readEntry?: (label: string) => StoreInstance | undefined;
}


/**
 * The real probes, bound to the store.
 *
 * `stubProbes` stays the answer for "no instance configured" — that is a real state and `skip` is
 * its honest report — so this returns the same shape and the caller chooses between them by
 * whether an entry exists.
 */
export { storeEntry };

export function makeProbes(deps: ProbeBindingDeps = {}): Probes {
  const probe = deps.probe ?? probeAll;
  const makeClient = deps.makeClient ?? probeClientFor;
  const env = deps.env ?? process.env;
  const platform = deps.platform ?? process.platform;
  const readEntry = deps.readEntry ?? storeEntry;
  return {
    async runAll(label: string) {
      const entry = readEntry(label);
      if (!entry) {
        return {
          status: 'skip' as CheckStatus,
          detail: `no store entry for "${label}" — nothing to probe`,
          // ARC-07-C38 — from the shell the doctor was told about, threaded in when the probes were
          // bound. The comment this replaces said `CheckContext` carries no platform; now it does.
          remedy: `add one with ${cliSpelling(platform, env)} instance add`,
        };
      }
      const client = makeClient({ url: entry.url, auth: entry.auth });
      // ARC-07-C44 — QUIET. The probe drives the ordinary query path, which logs a line per table
      // at INFO, and the operator's terminal showed all seven of them during `doctor` and again
      // during B08 verify. The statuses are reported by `describeProbes` below; the query log is
      // the server's, not the report's. `error` is the level the handshake child is already given.
      const result = await withLogLevel('error',
        () => probe(client, probeOptionsFor(entry.auth, env)));
      const status = statusOf(result);
      const detail = `${label}: ${describeProbes(result)}`;
      // ARC-09-C313 — `signIn`: how the account signed in. A refused Basic sign-in has a note in the contract, and the engine's runner adds it to the remedy.
      const data = { label, auth: result.auth.status, signIn: entry.auth.method,
        capabilities: Object.fromEntries(result.capabilities.map((c) => [c.flag, c.status])),
        // ARC-09-C322 — the same answer in the store's shape, statuses only. The doctor writes nothing; B08 stores it for an instance that did not answer,
        // in place of asking that instance once more.
        lastProbe: toLastProbe(result) };
      // A CODE beats a hint: `OAUTH_ROPC_DISABLED` has a remedy in the contract, and the registry's
      // is the one `docs/TROUBLESHOOTING.md` prints. Never both — the runner refuses a result that
      // carries a code and a remedy, because that is two answers to one question.
      if (result.auth.code) {
        return { status, detail, code: result.auth.code, data };
      }
      const remedy = result.auth.status === 'ok' ? undefined : result.auth.hint;
      return { status, detail, ...(remedy ? { remedy } : {}), data };
    },
  };
}
