// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C360 — the nightly live run asks the instance without a password until it answers, and runs one system after the other.
 *
 * The run was red for reasons that are no faults of the product: an instance that woke up slowly, and three systems that each tried
 * three wrong passwords at the same time and locked the account. No case here starts a request: the clock and the answers are given.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { isAwake, LIMIT_MS, sentence, waitForInstance } from '../scripts/ci/wait-for-instance.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HOST = 'instance-under-test';
const JSON_401 = { status: 401, contentType: 'application/json;charset=UTF-8' };
const SLEEPING = { status: 200, contentType: 'text/html' };

/** A clock that only the pauses and the tries move, and an instance that gives these answers, the last one for ever. */
function world(answers, { tryMs = 1_000 } = {}) {
  let at = 0;
  let n = 0;
  return { now: () => at, sleep: async (ms) => { at += ms; }, asked: () => n,
    ask: async () => {
      const a = answers[Math.min(n, answers.length - 1)];
      n += 1;
      at += tryMs;
      if (a instanceof Error) throw a;
      return a;
    } };
}

test('ARC-09-C360 — awake is the REST interface speaking, not a web page and not an error of the front end', () => {
  assert.equal(isAwake(JSON_401), true);
  assert.equal(isAwake({ status: 200, contentType: 'application/json' }), true);
  for (const no of [SLEEPING, { status: 503, contentType: 'application/json' }, { status: 302, contentType: null }, { status: 401, contentType: 'text/html' }]) {
    assert.equal(isAwake(no), false, JSON.stringify(no));
  }
});

test('ARC-09-C360 — it waits while the instance wakes up, and goes on at the first answer', async () => {
  const w = world([Object.assign(new Error('x'), { name: 'TimeoutError' }), SLEEPING, JSON_401]);
  const r = await waitForInstance(`https://${HOST}.invalid`, w);
  assert.deepEqual(r, { ok: true, tries: 3, seconds: 23, last: 'HTTP 401' });
  assert.equal(sentence(r), 'the instance answers (HTTP 401) after 23 s, 3 tries');
});

test('ARC-09-C360 — it ends within five minutes, with one line that says nothing was tested and does not name the instance', async () => {
  const w = world([Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(`getaddrinfo ENOTFOUND ${HOST}.invalid`), { code: 'ENOTFOUND' }) })],
    { tryMs: 20_000 });
  const r = await waitForInstance(`https://${HOST}.invalid`, w);
  assert.equal(r.ok, false);
  assert.ok(r.seconds * 1000 <= LIMIT_MS, `${r.seconds} s`);
  assert.equal(r.last, 'no answer (ENOTFOUND)');
  const line = sentence(r);
  assert.match(line, /^the instance did not answer within 5 minutes \(\d+ tries, last: no answer \(ENOTFOUND\)\).*nothing was tested and nobody signed in/);
  assert.equal(line.includes(HOST), false, line);
  assert.equal(line.includes('\n'), false, line);
});

test('ARC-09-C360 — the workflow asks before the suite, gives the step no name and no password, and runs one system at a time', () => {
  const text = readFileSync(join(root, '.github/workflows/e2e-live.yml'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(text, /\n {6}max-parallel: 1 /);
  const at = text.indexOf('- name: The instance answers');
  assert.ok(at > 0 && at < text.indexOf('- name: The suite') && at < text.indexOf('npm ci'), 'the wait is not in front of the suite and the install');
  const step = text.slice(at, text.indexOf('\n      - ', at));
  assert.match(step, /run: node scripts\/ci\/wait-for-instance\.mjs/);
  assert.match(step, /SNOW_E2E_URL: \$\{\{ secrets\.SNOW_E2E_URL \}\}/);
  assert.doesNotMatch(step, /USERNAME|PASSWORD|CLIENT/, 'the step that asks without a sign-in was given one');
  assert.doesNotMatch(step, /continue-on-error|if:/);
});
