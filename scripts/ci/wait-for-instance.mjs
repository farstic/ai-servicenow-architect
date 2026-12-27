#!/usr/bin/env node
// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C360 — the nightly live run waits until the instance answers, before anything signs in.
 *
 * A developer instance sleeps when nobody uses it. The first request of the night met one that woke up slowly, and the run was red for a
 * reason that is no fault of the product. So this asks for one record WITHOUT a user name or a password, which counts as no sign-in and
 * locks no account, until the REST interface itself answers: an instance that is awake refuses the request in JSON, and one that sleeps
 * sends a web page, nothing, or an error of the front end.
 *
 * The address comes from SNOW_E2E_URL and is never printed.
 *
 * Usage: node scripts/ci/wait-for-instance.mjs
 * Exit 0 the instance answers · 1 it did not within five minutes, or no address is set.
 */
import { writeSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleepFor } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

export const LIMIT_MS = 5 * 60_000;
export const PAUSE_MS = 10_000;
export const ONE_TRY_MS = 20_000;

/** Is this the REST interface speaking? A 401 in JSON is the usual answer without a sign-in; a web page or a 5xx is not one. */
export const isAwake = ({ status, contentType }) => status < 500 && /\bjson\b/i.test(contentType ?? '');

/** One request without credentials: what came back, in words that hold no address. */
async function askOnce(url, limit) {
  const answer = await fetch(new URL('/api/now/table/sys_user?sysparm_limit=1&sysparm_fields=sys_id', url),
    { headers: { accept: 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(limit) });
  await answer.body?.cancel();
  return { status: answer.status, contentType: answer.headers.get('content-type') };
}

/** `{ ok, tries, seconds, last }`: asks until the instance is awake, and starts no try that could not end within the limit. */
export async function waitForInstance(url, { ask = askOnce, sleep = sleepFor, now = Date.now, limit = LIMIT_MS } = {}) {
  const start = now();
  const left = () => limit - (now() - start);
  let tries = 0;
  let last = 'nothing';
  for (;;) {
    tries += 1;
    try {
      const answer = await ask(url, Math.min(ONE_TRY_MS, Math.max(1, left())));
      if (isAwake(answer)) return { ok: true, tries, seconds: Math.round((now() - start) / 1000), last: `HTTP ${answer.status}` };
      last = `HTTP ${answer.status}, not from the REST interface`;
    } catch (e) {
      // The code or the name only: the message of a failed request can hold the address.
      last = `no answer (${e?.cause?.code ?? e?.name ?? 'error'})`;
    }
    if (left() <= PAUSE_MS) return { ok: false, tries, seconds: Math.round((now() - start) / 1000), last };
    await sleep(PAUSE_MS);
  }
}

/** The one line a reader of the job sees. */
export const sentence = ({ ok, tries, seconds, last }) => (ok
  ? `the instance answers (${last}) after ${seconds} s, ${tries} ${tries === 1 ? 'try' : 'tries'}`
  : `the instance did not answer within ${Math.round(LIMIT_MS / 60_000)} minutes (${tries} ${tries === 1 ? 'try' : 'tries'}, last: ${last}): it is asleep or not `
    + 'reachable, so nothing was tested and nobody signed in. Wake it at developer.servicenow.com.');

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const url = process.env.SNOW_E2E_URL ?? '';
  if (!URL.canParse(url)) {
    writeSync(1, '::error::SNOW_E2E_URL is not set to an address, so nothing was tested\n');
    process.exit(1);
  }
  const result = await waitForInstance(url);
  writeSync(1, `${result.ok ? '' : '::error::'}${sentence(result)}\n`);
  process.exit(result.ok ? 0 : 1);
}
