// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C322 — a web page in place of an answer.
 *
 * "A developer or demo instance is hibernating, or the instance returned a web page instead of a response"
 * (`markdown/intelligent-experiences/troubleshoot-arc.md`). The client gave such a page to its caller as if it were the answer: a list ended in a
 * JavaScript error, and a delete was reported as done.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetFetchMock, respond, snFetchMockModule, type SnFetchState } from '../helpers/fetch-mock.js';

const http = vi.hoisted<SnFetchState>(() => ({ calls: [], queue: [] }));
vi.mock('../../src/servicenow/http.js', async () => snFetchMockModule(http));

import { ServiceNowClient } from '../../src/servicenow/client.js';

const ID = 'a'.repeat(32);
const answer = (body: string, type?: string) => ({
  ok: true, status: 200, statusText: 'OK', headers: { get: (name: string) => (type && /content-type/i.test(name) ? type : null) },
  text: async () => body, json: async () => JSON.parse(body),
});
const PAGE = '<!DOCTYPE html>\n<html lang="en"><body>Your instance is currently offline</body></html>';
const client = (host = 'test') => new ServiceNowClient({
  instanceUrl: `https://${host}.service-now.com`, authMethod: 'basic', basic: { username: 'u', password: ['p', 'w'].join('') }, maxRetries: 3, retryDelayMs: 0,
});
const failure = async (work: Promise<unknown>) => {
  const error = await work.then(() => null, (e: unknown) => e as { code: string; message: string });
  expect(error, 'the page was taken for an answer').not.toBeNull();
  return error!;
};

beforeEach(() => { resetFetchMock(http); process.env.LOG_LEVEL = 'error'; });

describe('ARC-09-C322 — a web page in place of an answer', () => {
  it.each([
    ['by its first words', PAGE, undefined],
    ['by its content type', 'Your instance is currently offline', 'text/html;charset=UTF-8'],
    ['after a comment', `<!-- a comment -->\n${PAGE}`, undefined],
  ])('is an error of its own, known %s, with what to do, and is not asked for again', async (_what, body, type) => {
    respond(http, answer(body, type));
    const error = await failure(client().queryRecords({ table: 'incident', limit: 1 }));
    expect(error.code).toBe('INSTANCE_SENT_WEB_PAGE');
    expect(error.message).toMatch(/^The instance answered with a web page and not with data \(HTTP 200\)/);
    expect(error.message).toContain('`test.service-now.com`');
    expect(error.message, 'the address of an instance that is asleep does not wake it').toContain('a developer instance wakes when you sign in at developer.servicenow.com');
    expect(error.message).not.toMatch(/offline|<|Read the record/);
    expect(http.calls).toHaveLength(1);
  });

  it.each([
    ['create', () => client().createRecord('incident', { short_description: 'x' })],
    ['update', () => client().updateRecord('incident', ID, { short_description: 'x' })],
    ['delete', () => client().deleteRecord('incident', ID)],
    ['delete, on a host whose name holds "acl",', () => client('test-acl').deleteRecord('incident', ID)],
  ])('a %s answered with a page is not done, and the caller reads the record before it is sent again', async (_what, write) => {
    respond(http, answer(PAGE));
    const error = await failure(write());
    expect(error.code).toBe('INSTANCE_SENT_WEB_PAGE');
    expect(error.message).toMatch(/Read the record before you send this again/);
    expect(http.calls).toHaveLength(1);
  });

  it.each([['nothing at all', ''], ['plain text', 'The service is starting'], ['JSON without a list', '{}']])('a list that is answered with %s is an error with the status, and no sentence of JavaScript', async (_what, body) => {
    respond(http, answer(body, 'text/plain'));
    const error = await failure(client().queryRecords({ table: 'incident', limit: 1 }));
    expect(error.code).toBe('REQUEST_FAILED');
    expect(error.message).toBe('Failed to query records: the instance answered without data (HTTP 200)');
    expect(http.calls).toHaveLength(1);
  });

  it('data that holds a page is data', async () => {
    respond(http, answer(JSON.stringify({ result: [{ sys_id: ID, html: PAGE }] }), 'application/json'));
    expect((await client().queryRecords({ table: 'sys_ui_page', limit: 1 })).records).toEqual([{ sys_id: ID, html: PAGE }]);
  });
});

describe('ARC-09-C322 — the answer to an OAuth sign-in that is no JSON', () => {
  const signIn = () => new ServiceNowClient({
    instanceUrl: 'https://test.service-now.com', authMethod: 'oauth', maxRetries: 3, retryDelayMs: 0,
    oauth: { clientId: 'c', clientSecret: ['c', 's'].join(''), username: 'u', password: ['p', 'w'].join('') },
  }).queryRecords({ table: 'incident', limit: 1 });

  it.each([['by its first words', PAGE, undefined], ['by its content type', 'offline', 'text/html']])('a web page is one, known %s', async (_what, body, type) => {
    respond(http, answer(body, type));
    expect((await failure(signIn())).code).toBe('INSTANCE_SENT_WEB_PAGE');
    expect(http.calls).toHaveLength(1);
  });

  it.each([['nothing at all', ''], ['plain text', 'The service is starting']])('%s is no web page, and nobody is sent to a browser for it', async (_what, body) => {
    respond(http, answer(body, 'text/plain'));
    const error = await failure(signIn());
    expect(error.code).toBe('REQUEST_FAILED');
    expect(error.message).toBe('OAuth authentication failed: the answer to the sign-in was no JSON (HTTP 200)');
    expect(http.calls).toHaveLength(1);
  });
});
