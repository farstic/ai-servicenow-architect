// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { describe, expect, it, vi } from 'vitest';
import { ERROR_CODES } from '../../src/errors/codes.js';
import { ServiceNowClient } from '../../src/servicenow/client.js';
import type { ServiceNowConfig } from '../../src/servicenow/types.js';
import { routeToolInvocation } from '../../src/tools/index.js';
import type { ServiceNowError } from '../../src/utils/errors.js';
import { reject, resetFetchMock, respond, type SnFetchState } from '../helpers/fetch-mock.js';
import { useLicensedSession } from '../helpers/licensed-session.js';
import { withPreset } from '../helpers/preset.js';

const http = vi.hoisted<SnFetchState>(() => ({ calls: [], queue: [] }));
vi.mock('../../src/servicenow/http.js', async () => (await import('../helpers/fetch-mock.js')).snFetchMockModule(http));

useLicensedSession();
withPreset('full');

/**
 * ARC-09-C342: an upload stores the file that was handed over, or it says so.
 *
 * Before: a data URL and a plain text were decoded as they came, so the record got a damaged file and the answer was
 * "Uploaded attachment"; the size that the instance stored was not looked at; and the request went past the client's own
 * request function, without its time limit, its impersonation header and its error codes: a refused sign-in was a failed upload.
 */
const RECORD = 'a'.repeat(32);
const FILE = 'f'.repeat(32);
const HELLO = 'aGVsbG8=';

/** An answer of the instance, as `fetch` hands it over. */
const answer = (status: number, body: unknown) => {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return { ok: status < 300, status, statusText: 'said', headers: { get: () => null }, text: async () => text, json: async () => JSON.parse(text) };
};
const stored = (over: Record<string, unknown> = {}) => answer(201, { result: { sys_id: FILE, file_name: 'a.txt', size_bytes: '5', ...over } });
const refusal = (status: number, message: string) => answer(status, { error: { message } });

function given(answers: unknown[], config: Partial<ServiceNowConfig> = {}): ServiceNowClient {
  resetFetchMock(http);
  for (const a of answers) (a instanceof Error ? reject : respond)(http, a);
  return new ServiceNowClient({
    instanceUrl: 'https://dev1.service-now.com', authMethod: 'basic', basic: { username: 'u', password: 'p' }, maxRetries: 2, retryDelayMs: 0, ...config,
  });
}
const file = (content: unknown = HELLO, more: Record<string, unknown> = {}) =>
  ({ table: 'incident', record_sys_id: RECORD, file_name: 'a.txt', content_type: 'text/plain', content_base64: content, ...more });

async function upload(content: unknown, answers: unknown[] = [stored()], config: Partial<ServiceNowConfig> = {}) {
  let result: Record<string, any> = {}; let error: ServiceNowError | undefined;
  try { result = await routeToolInvocation(given(answers, config), 'snow_ntf_attachment_upload', file(content)); } catch (e) { error = e as ServiceNowError; }
  return { result, error };
}
const received = () => http.calls.map((c) => Buffer.from(c.init.body as Uint8Array).toString('utf8'));

describe('ARC-09-C342: what is sent is the file', () => {
  it.each([
    ['base64 (the control)', HELLO],
    ['base64 in lines (the control)', 'aGVs\r\nbG8=\n'],
    ['a data URL', `data:text/plain;base64,${HELLO}`],
    ['a data URL with a parameter', `data:text/plain;charset=utf-8;base64,${HELLO}`],
    ['a data URL in other letters', `DATA:Text/Plain;BASE64,${HELLO}`],
    ['a data URL that names no type', `data:;base64,${HELLO}`],
    ['a data URL in lines', ' data:text/plain;base64,\n aGVs\n bG8= \n'],
  ])('%s: the instance gets the bytes of the file', async (_what, content) => {
    const { result, error } = await upload(content);
    expect(error).toBeUndefined();
    expect(received()).toEqual(['hello']);
    expect(result).toEqual({ sys_id: FILE, file_name: 'a.txt', size_bytes: '5', summary: `Uploaded attachment "a.txt" to incident:${RECORD}` });
  });

  it.each<[string, unknown, RegExp]>([
    ['a text', 'hello world', /is not base64/],
    ['the path of a file', '/home/me/a.txt', /is not base64/],
    ['base64 for a web address', '-_-_', /is not base64/],
    ['base64 without its last character', 'aGVsbG8', /is not base64/],
    ['base64 with something behind it', `${HELLO}!`, /is not base64/],
    ['a list', [HELLO], /is not a text/],
    ['a data URL that is not base64', 'data:text/plain,hello', /is a data URL without ;base64/],
    ['a data URL without a file', 'data:text/plain;base64,', /is empty/],
    ['nothing but white space', ' \n', /is empty/],
  ])('%s: refused before the sign-in, and nothing is sent', async (_what, content, says) => {
    const { error } = await upload(content, [answer(200, { access_token: 't', expires_in: 1800 }), stored()],
      { authMethod: 'oauth', oauth: { clientId: 'c', clientSecret: 's', username: 'u', password: 'p' } });
    expect(http.calls.map((c) => c.url)).toEqual([]);
    expect(error?.code).toBe('INVALID_REQUEST');
    expect(error?.message).toMatch(says);
    expect(error?.message).toMatch(/^content_base64 .* Nothing was sent\.$/);
  });
});

describe('ARC-09-C342: the upload is a request like the others', () => {
  it('every byte arrives, under the type of the file, for the user it is sent for, and with a time limit', async () => {
    const all = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
    await upload(all.toString('base64'), [stored({ size_bytes: '256' })], { authMode: 'impersonation', impersonateUserSysId: RECORD });
    expect(http.calls).toHaveLength(1);
    const { url, init } = http.calls[0]!;
    expect(url).toBe(`https://dev1.service-now.com/api/now/attachment/file?table_name=incident&table_sys_id=${RECORD}&file_name=a.txt`);
    expect(init.method).toBe('POST');
    expect(all.equals(init.body as Uint8Array)).toBe(true);
    expect(init.headers).toMatchObject({ 'Content-Type': 'text/plain', 'X-Sn-Impersonate': RECORD });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    [401, 'User Not Authenticated', 'AUTHENTICATION_FAILED'],
    [403, 'ACL Exception Insert Failed due to security constraints', 'INSUFFICIENT_PRIVILEGES'],
    [404, 'Invalid table incidnet', 'NOT_FOUND'],
    [400, 'Invalid request', 'INVALID_REQUEST'],
  ])('HTTP %i (%s) is %s, and the words are the instance\'s', async (status, message, code) => {
    const { error } = await upload(HELLO, [refusal(status, message)]);
    expect(error).toMatchObject({ code, message });
    expect(http.calls).toHaveLength(1);
  });

  it('a refused sign-in ends a playbook, whatever on_error says', async () => {
    const step = { tool_name: 'snow_ntf_attachment_upload', args_template: file(), on_error: 'continue' };
    const result = await routeToolInvocation(given([refusal(401, 'User Not Authenticated')]), 'snow_orch_playbook_exec', { playbook: { name: 'p', steps: [step, step] }, dry_run: false });
    expect(http.calls).toHaveLength(1);
    expect(result).toMatchObject({ halted_at_step: 0, not_tried: [{ step_index: 1 }] });
  });

  it.each<[string, unknown, string]>([
    ['HTTP 503', refusal(503, 'down'), 'RATE_LIMITED'],
    ['HTTP 500', refusal(500, 'broken'), 'REQUEST_FAILED'],
    ['a connection that broke', Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) }), 'NETWORK_ERROR'],
    ['no answer in time', Object.assign(new Error('This operation was aborted'), { name: 'AbortError' }), 'CONNECTION_TIMEOUT'],
    ['a web page', answer(200, '<html><title>Log in</title></html>'), 'INSTANCE_SENT_WEB_PAGE'],
    ['an answer without a record', answer(201, { result: {} }), 'ATTACHMENT_UPLOAD_FAILED'],
    ['an empty answer', answer(201, ''), 'ATTACHMENT_UPLOAD_FAILED'],
  ])('%s: sent once, and the error says where to look before it is sent again', async (what, said, code) => {
    const { error, result } = await upload(HELLO, [said, stored()]);
    expect(http.calls).toHaveLength(1);
    expect(result).toEqual({});
    expect(error?.code).toBe(code);
    // A 503 puts the upload off; after the others nobody knows whether the file is there.
    expect((error as { mayBeDone?: boolean }).mayBeDone).toBe(what === 'HTTP 503' ? undefined : true);
    expect(error?.message).toMatch(/Look in sys_attachment before you send the file again: a second upload makes a second attachment\.$/);
  });

  it('the page of the code says the same: it is not known whether the file is there', () => {
    const { meaning, remedy } = ERROR_CODES.find((c) => c.code === 'ATTACHMENT_UPLOAD_FAILED')!;
    expect(meaning).toMatch(/did not confirm/);
    expect(remedy).toMatch(/^look in sys_attachment before you send the file again/);
  });

  it('an answer without a record shows its status and how it begins', async () => {
    const { error } = await upload(HELLO, [answer(201, { result: { note: 'x'.repeat(500) } })]);
    expect(String(error?.message)).toMatch(/\(HTTP 201\); body: \{"result":\{"note":"x{100,200}\. Look/);
  });
});

describe('ARC-09-C342: the answer says what is stored', () => {
  it.each<[string, unknown, RegExp]>([
    ['another size', '3', /size_bytes is 3, and 5 bytes were sent/],
    ['no size', undefined, /size_bytes is not shown in the answer, and 5 bytes were sent/],
    ['an empty size', '', /size_bytes is not shown in the answer, and 5 bytes were sent/],
  ])('%s: a warning on the result', async (_what, size, says) => {
    const { result, error } = await upload(HELLO, [stored({ size_bytes: size })]);
    expect(error).toBeUndefined();
    expect(result.sys_id).toBe(FILE);
    expect(result.warnings).toEqual([{ code: 'VALUE_NOT_AS_SENT', table: 'sys_attachment', sys_id: FILE, field: 'size_bytes', message: expect.stringMatching(says) }]);
    expect(result.warnings[0].message).toMatch(/remove it and upload the file again: a second upload does not replace the first\.$/);
  });

  it('a size that is a number is the same size, and the summary has the name that the instance gave the file', async () => {
    const { result } = await upload(HELLO, [stored({ size_bytes: 5, file_name: 'a_1.txt' })]);
    expect(result.warnings).toBeUndefined();
    expect(result.summary).toBe(`Uploaded attachment "a_1.txt" to incident:${RECORD}`);
  });
});
