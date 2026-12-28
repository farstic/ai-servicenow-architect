// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C94 — ATF suites run through the CI/CD API, the one way the corpus documents to run tests
 * over REST.
 *
 * The exec tools used to post to `/api/now/atf/runner/run_suite` and `run_test`. No such path is
 * documented, and on the owner's PDI it answered "Requested URI does not represent any resource"
 * (docs/validation/2.0.11-rc.1-live-sitting.md, § ARC-09-C94). What the corpus documents is
 * vendor/ServiceNowDocs/markdown/api-reference/rest-apis/cicd-api.md:
 *
 *   - `POST /api/sn_cicd/testsuite/run` "Starts a specified automated test suite", named by the
 *     `test_suite_sys_id` query parameter, and answers at once: "This API uses an asynchronous
 *     response model", with the progress id in `links.progress.id`.
 *   - `GET /api/sn_cicd/progress/{progress_id}` gives the status — "0: Pending, 1: Running,
 *     2: Successful, 3: Failed, 4: Canceled" — and, for a suite run, `links.results.id`.
 *   - `GET /api/sn_cicd/testsuite/results/{result_id}` gives `test_suite_status`, `test_suite_name`
 *     and the `rolledup_test_*_count` fields; its `links.results.url` is the
 *     `sys_atf_test_suite_result` record, which is where the run's records are.
 *   - "The sn_cicd.sys_ci_automation or admin role is required to use this API."
 *
 * The page documents no call that runs a single test. The test exec therefore runs the one suite that
 * holds the test, says so, and creates nothing to make one (`suitesHolding` below).
 *
 * The suite-membership reads live here too: `suitesHolding` for the test exec, and `testsOfSuite` for
 * `snow_atf_atf_tests_index` (ARC-09-C113).
 */
import type { ServiceNowClient } from '../servicenow/client.js';
import type { CicdResult, ServiceNowRecord } from '../servicenow/types.js';
import { ServiceNowError } from '../utils/errors.js';
import { pageOf } from '../utils/list-page.js';

export const CICD_PAGE = 'vendor/ServiceNowDocs/markdown/api-reference/rest-apis/cicd-api.md';
export const SPOKE_PAGE = 'vendor/ServiceNowDocs/markdown/integrate-applications/integration-hub/cicd-spoke.md';

/** How long a run is waited for when the caller does not say, in seconds. */
export const DEFAULT_BUDGET_SECONDS = 300;
/**
 * The most a caller may ask to wait. Any finite budget ends, but a caller could ask for a day; past
 * half an hour the run is better left to finish on the instance and its result record read later.
 */
export const MAX_BUDGET_SECONDS = 1800;
/** One progress read every five seconds: sixty in the default budget, not one a moment. */
const POLL_INTERVAL_MS = 5000;

/**
 * What the platform answers for a path it does not serve — measured, not documented
 * (docs/PLATFORM-NOTES.md PN-15): 404 to a GET, 400 to a POST, the same message to both. The message,
 * not the status, tells "the API is not here" from "the suite is not here" (a 404 the page documents
 * as "Not found. The requested item wasn't found.").
 */
const ABSENT_PATH = /Requested URI does not represent any resource/i;

const SYS_ID = /^[0-9a-f]{32}$/i;

/** The page's status numbers that end a run. */
const FINISHED = new Set(['2', '3', '4']);
const STATUS_LABEL: Record<string, string> = { 0: 'Pending', 1: 'Running', 2: 'Successful', 3: 'Failed', 4: 'Canceled' };

type Answer = CicdResult;

export interface SuiteRun {
  /** `test_suite_status` when the run finished (the page's example says `success`); otherwise the CI/CD state, lower-cased. */
  outcome: string;
  /** The CI/CD status label the run ended on, or was still in when the budget ran out. */
  status_label: string;
  suite: { sys_id: string; name?: string };
  counts?: { success: number; failure: number; error: number; skipped: number };
  duration?: string;
  /** Where the run's records are. */
  result_record?: { table: 'sys_atf_test_suite_result'; sys_id: string };
  progress_id: string;
  percent_complete?: number;
  budget_seconds: number;
  summary: string;
}

/** A sys_id argument, checked: 32 hexadecimal characters, and anything else is not sent anywhere. */
export function sysIdArg(value: unknown, argument = 'sys_id'): string {
  if (typeof value !== 'string' || !SYS_ID.test(value)) {
    throw new ServiceNowError(`${argument} must be a sys_id, 32 hexadecimal characters; got ${JSON.stringify(value)}`, 'VALIDATION_ERROR');
  }
  return value;
}

/** `budget_seconds`, checked: from 1 to MAX_BUDGET_SECONDS, DEFAULT_BUDGET_SECONDS when absent. */
export function budgetArg(value: unknown): number {
  if (value === undefined || value === null) return DEFAULT_BUDGET_SECONDS;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1 || value > MAX_BUDGET_SECONDS) {
    throw new ServiceNowError(
      `budget_seconds must be a number of seconds from 1 to ${MAX_BUDGET_SECONDS} (default ${DEFAULT_BUDGET_SECONDS}); `
      + `got ${JSON.stringify(value)}`,
      'VALIDATION_ERROR');
  }
  return value;
}

export const labelOf = (a: Answer): string => String(a.status_label || STATUS_LABEL[String(a.status)] || 'unknown');
export const reasonOf = (a: Answer): string =>
  String(a.error || a.status_message || a.status_detail || `status ${labelOf(a)}, no reason given`);
const count = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** How a CI/CD refusal reads, in the page's terms: shared by every tool that calls the API (ARC-09-C312). */
export type CicdFailureKind = 'absent' | 'forbidden' | 'not_found' | 'inactive' | 'bad_request' | 'other';

/**
 * The kind of refusal a CI/CD call met: `absent` for the platform's answer to a path it does not serve (the message, not the
 * status, tells the API's absence from an item's, PN-15), then the page's own rows: 403 the role, 404 not found, 405 "the
 * functionality is inactive", 400. Every caller words its own remedy; the classes are one. An AUTHENTICATION_FAILED is not
 * classified here: it passes through every caller untouched.
 */
export function classifyCicd(error: ServiceNowError): { kind: CicdFailureKind; status?: number } {
  const status = (error.details as { status?: number } | undefined)?.status;
  if (ABSENT_PATH.test(error.message)) return { kind: 'absent', status };
  if (status === 403) return { kind: 'forbidden', status };
  if (status === 404) return { kind: 'not_found', status };
  if (status === 405) return { kind: 'inactive', status };
  if (status === 400) return { kind: 'bad_request', status };
  return { kind: 'other', status };
}

/**
 * Follow a CI/CD progress until it ends (Successful, Failed or Canceled) or the budget runs out, reading it every
 * POLL_INTERVAL_MS (ARC-09-C94; the batch install follows its progress the same way, ARC-09-C312). Never cancels: when the
 * budget ends first, the last answer comes back with `finished: false`.
 */
export async function followProgress(started: Answer, budgetSeconds: number, read: () => Promise<Answer>):
Promise<{ progress: Answer; finished: boolean }> {
  const deadline = Date.now() + budgetSeconds * 1000;
  let progress = started;
  while (!FINISHED.has(String(progress.status))) {
    const left = deadline - Date.now();
    if (left <= 0) return { progress, finished: false };
    await new Promise<void>((resolve) => { setTimeout(resolve, Math.min(POLL_INTERVAL_MS, left)); });
    progress = await read();
  }
  return { progress, finished: true };
}

/**
 * A CI/CD refusal as the remedy for it, in the terms of the step it stopped at. Before the run is
 * accepted nothing has started; after it, the run goes on whatever this server can read.
 */
function refusal(error: unknown, step: 'run' | 'progress' | 'results', suite: string, progressId?: string): unknown {
  if (!(error instanceof ServiceNowError)) return error;
  // A failed sign-in has its own remedy in the always-loaded rule file; it passes through untouched.
  if (error.code === 'AUTHENTICATION_FAILED') return error;
  const { kind } = classifyCicd(error);
  const after = step === 'run'
    ? 'Nothing was run.'
    : `The run of test suite ${suite} was started (CI/CD progress id ${progressId}) and is not cancelled; `
      + `its ${step} could not be read.`;

  if (kind === 'absent') {
    return new ServiceNowError(
      `The CI/CD API is not served on this instance: /api/sn_cicd answered "${error.message}". The corpus documents `
      + `the CICD REST API as "a ServiceNow AI Platform feature active by default" (${SPOKE_PAGE}) and names no plugin `
      + `that provides it, so ask the instance administrator why /api/sn_cicd is not available here. ${after}`,
      'NOT_FOUND', error.details);
  }
  if (kind === 'forbidden') {
    return new ServiceNowError(
      `The CI/CD API refused this account (HTTP 403: ${error.message}). "The sn_cicd.sys_ci_automation or admin role `
      + `is required to use this API" (${CICD_PAGE}): ask the instance administrator to grant sn_cicd.sys_ci_automation `
      + `to the account this server signs in as. ${after}`,
      'INSUFFICIENT_PRIVILEGES', error.details);
  }
  if (kind === 'not_found') {
    return new ServiceNowError(step === 'run'
      ? `The CI/CD API found no test suite ${suite} (HTTP 404: ${error.message}); check the sys_id with `
        + `snow_atf_atf_suites_index. ${after}`
      : `The CI/CD API found no ${step} for the run (HTTP 404: ${error.message}). ${after}`,
    'NOT_FOUND', error.details);
  }
  if (kind === 'inactive') {
    return new ServiceNowError(
      `The CI/CD API answered HTTP 405 (${error.message}), which ${CICD_PAGE} documents as "Invalid method. The `
      + `functionality is inactive." Ask the instance administrator which CI/CD functionality is inactive here. ${after}`,
      'REQUEST_FAILED', error.details);
  }
  if (step === 'run' && kind === 'bad_request') {
    return new ServiceNowError(
      `The CI/CD API rejected the run of test suite ${suite} (HTTP 400: ${error.message}). ${after}`,
      'INVALID_REQUEST', error.details);
  }
  if (step === 'run') {
    // No answer that says what happened: the run may have started. It was sent once (`callCicd`
    // with no retries), so at most one run exists, and the caller is told where it would be.
    return new ServiceNowError(
      `${error.message} — the run of test suite ${suite} was sent once and not retried, because a second request `
      + `could start the suite twice; before running it again, look for a new sys_atf_test_suite_result record `
      + `for the suite.`,
      error.code, error.details);
  }
  return new ServiceNowError(`${error.message} — ${after}`, error.code, error.details);
}

async function cicd(send: () => Promise<Answer>, step: 'run' | 'progress' | 'results', suite: string, progressId?: string):
Promise<Answer> {
  try {
    return await send();
  } catch (error) {
    throw refusal(error, step, suite, progressId);
  }
}

/**
 * Start the suite, follow its progress until it finishes or the budget runs out, and read its results.
 * Never waits past the budget, and never cancels: a run still going when the budget ends is reported
 * as such, with its ids.
 */
export async function runSuite(client: ServiceNowClient, suite: string, budgetSeconds: number): Promise<SuiteRun> {
  // `retries` 0: the POST that starts a run is sent once (see `callCicd`).
  const started = await cicd(() => client.callCicd('POST', 'testsuite/run', { test_suite_sys_id: suite }, 0), 'run', suite);
  // The page's failure example is a run refused at the start: status 3, and an `error` naming the
  // property that stopped it (`sn_atf.schedule.enabled`). A Failed answer to the run is no run at all.
  if (String(started.status) === '3') {
    throw new ServiceNowError(`The CI/CD API did not start test suite ${suite}: ${reasonOf(started)}. Nothing was run.`, 'REQUEST_FAILED');
  }
  const progressId: unknown = started.links?.progress?.id;
  if (typeof progressId !== 'string' || !progressId) {
    throw new ServiceNowError(
      `The CI/CD API answered the run of test suite ${suite} with no progress id, so the run cannot be followed `
      + `(status ${labelOf(started)}). If it started, its result is a new sys_atf_test_suite_result record for the suite.`,
      'REQUEST_FAILED');
  }

  const followed = await followProgress(started, budgetSeconds,
    () => cicd(() => client.callCicd('GET', `progress/${encodeURIComponent(progressId)}`), 'progress', suite, progressId));
  if (!followed.finished) return unfinished(suite, progressId, followed.progress, budgetSeconds);
  const progress = followed.progress;

  const resultId: unknown = progress.links?.results?.id;
  if (typeof resultId !== 'string' || !resultId) {
    if (String(progress.status) === '3') {
      throw new ServiceNowError(
        `The run of test suite ${suite} failed with no result to read: ${reasonOf(progress)} (CI/CD progress id ${progressId}).`,
        'REQUEST_FAILED');
    }
    const label = labelOf(progress);
    return {
      outcome: label.toLowerCase(), status_label: label, suite: { sys_id: suite }, progress_id: progressId,
      budget_seconds: budgetSeconds,
      summary: `The run of test suite ${suite} ended ${label} with no results link, so there are no counts to report `
        + `(CI/CD progress id ${progressId}).`,
    };
  }

  const results = await cicd(() => client.callCicd('GET', `testsuite/results/${encodeURIComponent(resultId)}`), 'results', suite, progressId);
  const name = typeof results.test_suite_name === 'string' && results.test_suite_name ? results.test_suite_name : undefined;
  const counts = {
    success: count(results.rolledup_test_success_count),
    failure: count(results.rolledup_test_failure_count),
    error: count(results.rolledup_test_error_count),
    skipped: count(results.rolledup_test_skip_count),
  };
  const outcome = String(results.test_suite_status || labelOf(progress)).toLowerCase();
  return {
    outcome,
    status_label: labelOf(progress),
    suite: { sys_id: suite, name },
    counts,
    duration: typeof results.test_suite_duration === 'string' ? results.test_suite_duration : undefined,
    result_record: { table: 'sys_atf_test_suite_result', sys_id: resultId },
    progress_id: progressId,
    budget_seconds: budgetSeconds,
    summary: `Test suite ${name ?? suite} ran: ${outcome} — ${counts.success} passed, ${counts.failure} failed, `
      + `${counts.error} with errors, ${counts.skipped} skipped. The run's records are under sys_atf_test_suite_result `
      + `${resultId}; read it with snow_atf_atf_suite_result_read.`,
  };
}

function unfinished(suite: string, progressId: string, progress: Answer, budgetSeconds: number): SuiteRun {
  const label = labelOf(progress);
  const resultId: unknown = progress.links?.results?.id;
  const known = typeof resultId === 'string' && resultId !== '';
  return {
    outcome: label.toLowerCase(),
    status_label: label,
    suite: { sys_id: suite },
    ...(known ? { result_record: { table: 'sys_atf_test_suite_result' as const, sys_id: resultId } } : {}),
    progress_id: progressId,
    percent_complete: typeof progress.percent_complete === 'number' ? progress.percent_complete : undefined,
    budget_seconds: budgetSeconds,
    summary: `Test suite ${suite} was started and is still ${label} after ${budgetSeconds} s, the budget, so its outcome `
      + 'is not known yet. The run was not cancelled: it continues on the instance, and '
      + (known
        ? `read its result later with snow_atf_atf_suite_result_read (sys_atf_test_suite_result ${resultId}).`
        : `its result will be a new sys_atf_test_suite_result record for the suite (CI/CD progress id ${progressId}).`),
  };
}

/** A reference field as the Table API returns it: a plain value, or `{ link, value }`. */
const refValue = (field: unknown): string | undefined => {
  if (typeof field === 'string') return field;
  const value = (field as { value?: unknown } | null)?.value;
  return typeof value === 'string' ? value : undefined;
};

/**
 * The suites that hold a test, read from `sys_atf_test_suite_test`, the "Test Suite Test" table
 * (vendor/ServiceNowDocs/markdown/build-workflows/workflow-studio/activate-process-automation-designer-for-app-engine.md)
 * behind a suite's "Test Suite Tests" related list, whose rows have a Test field
 * (vendor/ServiceNowDocs/markdown/application-development/automated-test-framework-atf/atf-add-test-to-suite.md).
 *
 * The column names `test` and `test_suite` are NOT in the corpus; the live README's after-the-fix run
 * reads them. A query naming a column that does not exist is not refused — "the instance ignores the
 * invalid part" and returns rows (vendor/ServiceNowDocs/markdown/api-reference/rest-apis/c_TableAPI.md) —
 * so a row counts only when the test it carries IS this test. A wrong column name then finds no suite
 * and the tool refuses; it can never pick a suite the test is not in.
 */
export async function suitesHolding(client: ServiceNowClient, test: string): Promise<string[]> {
  const resp = await client.queryRecords({ table: 'sys_atf_test_suite_test', query: `test=${test}`, fields: 'test,test_suite', limit: 100 });
  const suites = resp.records
    .filter((row) => refValue(row.test) === test)
    .map((row) => refValue(row.test_suite))
    .filter((s): s is string => typeof s === 'string' && s !== '');
  return [...new Set(suites)];
}

/** The most membership rows read for one suite: the client's largest page. */
const SUITE_ROWS = 1000;
/**
 * Test ids per `sys_atf_test` query: `sys_idIN` and a hundred sys_ids come to about 3,300 characters,
 * inside the 4,096 the client allows a query (`validateQuery` in client.ts).
 */
const IDS_PER_QUERY = 100;

/**
 * The tests a suite holds, read from its `sys_atf_test_suite_test` rows (ARC-09-C113), in the order the
 * rows came and each test once. A row counts only when the suite it carries IS this suite — the guard
 * `suitesHolding` has, for the same reason. `page` says whether the read stopped at SUITE_ROWS rows.
 */
export async function testsOfSuite(client: ServiceNowClient, suite: string): Promise<{ tests: string[]; page: ReturnType<typeof pageOf> }> {
  const resp = await client.queryRecords({
    table: 'sys_atf_test_suite_test', query: `test_suite=${suite}`, fields: 'test,test_suite', limit: SUITE_ROWS,
  });
  const tests = resp.records
    .filter((row) => refValue(row.test_suite) === suite)
    .map((row) => refValue(row.test))
    .filter((t): t is string => typeof t === 'string' && t !== '');
  return { tests: [...new Set(tests)], page: pageOf(resp) };
}

/**
 * `snow_atf_atf_tests_index` for one suite (ARC-09-C113). It used to query `sys_atf_test` on
 * `test_suite`, a column the corpus does not put there, and a condition on a column that does not
 * exist is ignored rather than refused (c_TableAPI.md), so the suite filter could drop out and list
 * every active test as the suite's. Now: the suite's tests from its membership rows, then those
 * tests from `sys_atf_test` by `sys_idIN` — "fieldINvalue1,value2,value3"
 * (vendor/ServiceNowDocs/markdown/platform-user-interface/c_EncodedQueryStrings.md) — IDS_PER_QUERY at
 * a time, with the `active` filter the tool always had, up to `limit`. A suite with no rows lists
 * nothing; it never falls back to every test.
 */
export async function listSuiteTests(client: ServiceNowClient, suite: string, activeOnly: boolean, limit: number, unasked: string[] = []):
Promise<{ count: number; suite_tests_read: ReturnType<typeof pageOf>; condition_left_out?: string[]; tests: ServiceNowRecord[]; summary: string }> {
  const { tests: ids, page } = await testsOfSuite(client, suite);
  if (ids.length === 0) {
    const none = page.rows_left_out || page.total === null ? `: ${page.summary}` : ' holds no tests: no sys_atf_test_suite_test row names it';
    return { count: 0, suite_tests_read: page, tests: [], summary: `Test suite ${suite}${none}.` };
  }
  const tests: ServiceNowRecord[] = [];
  let hidden = false;
  let leftOut: string[] | undefined;
  for (let i = 0; i < ids.length && tests.length < limit; i += IDS_PER_QUERY) {
    const batch = ids.slice(i, i + IDS_PER_QUERY);
    const query = `${activeOnly ? 'active=true^' : ''}sys_idIN${batch.join(',')}`;
    const resp = await client.queryRecords({ table: 'sys_atf_test', query, unasked, limit: limit - tests.length });
    leftOut ??= resp.condition_left_out;
    hidden ||= resp.rows_left_out === true;
    tests.push(...resp.records);
  }
  return {
    count: tests.length,
    suite_tests_read: page,
    ...(leftOut ? { condition_left_out: leftOut } : {}),
    tests,
    summary: `Test suite ${suite} holds ${ids.length} test(s)${page.truncated ?? page.count >= SUITE_ROWS ? ` in its first ${SUITE_ROWS} rows` : ''}, read from `
      + `its sys_atf_test_suite_test rows; ${tests.length} listed${activeOnly && !leftOut ? ', active only' : ''}`
      + `${tests.length >= limit ? `, up to the limit of ${limit}` : ''}.${hidden ? ' Not every one of them came: this account may not read some.' : ''}`
      + (leftOut ? ` ${leftOut.join(', ')} was left out: the instance does not filter sys_atf_test by it, so inactive tests may be among these.` : ''),
  };
}

/** Names for a list of suites, for a refusal that asks the caller to pick one. */
export async function suiteNames(client: ServiceNowClient, suites: string[]): Promise<Array<{ sys_id: string; name?: string }>> {
  const resp = await client.queryRecords({
    table: 'sys_atf_test_suite', query: suites.map((s) => `sys_id=${s}`).join('^OR'), fields: 'sys_id,name', limit: suites.length,
  });
  const byId = new Map(resp.records.map((r) => [String(r.sys_id), typeof r.name === 'string' ? r.name : undefined]));
  return suites.map((s) => ({ sys_id: s, name: byId.get(s) }));
}
