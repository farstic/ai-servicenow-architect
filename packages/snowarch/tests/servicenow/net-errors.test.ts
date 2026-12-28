// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { describe, expect, it } from 'vitest';
import { classifyNetworkError, maskProxiesIn, maskProxyUrl } from '../../src/servicenow/net-errors.js';
import { ERROR_CODES } from '../../src/errors/codes.js';

/**
 * R-3: `TypeError: fetch failed` is the same message for three unrelated problems with three
 * different remedies — a wrong host name, a TLS-intercepting gateway, and a proxy that is not
 * listening. The one people check first, their credentials, is the one that is fine.
 *
 * The errors below are shaped the way undici actually throws them: a `TypeError` whose `cause`
 * carries the system code. A fixture that put `code` on the top-level error would let a
 * classifier that never walked `cause` pass every test here — which is precisely the bug this
 * classifier exists to avoid.
 */
const fetchFailed = (code: string, depth = 1): Error => {
  let cause: unknown = Object.assign(new Error(`${code} raised`), { code });
  for (let i = 1; i < depth; i += 1) cause = Object.assign(new Error('wrapped'), { cause });
  return Object.assign(new TypeError('fetch failed'), { cause });
};

const PROXY = { HTTPS_PROXY: 'http://127.0.0.1:49151' };

describe('DNS', () => {
  it.each(['ENOTFOUND', 'EAI_AGAIN'])('%s is DNS_FAILURE', (code) => {
    const d = classifyNetworkError(fetchFailed(code), {});
    expect(d.code).toBe('DNS_FAILURE');
    expect(d.cause).toBe(code);
    expect(d.remedy).toContain('HTTPS_PROXY');
  });

  it('with a proxy already set, the remedy stops telling you to set one', () => {
    // Otherwise the advice is "set HTTPS_PROXY" to someone who has, which reads as the tool
    // not having noticed — and the real point (a proxy does not resolve names for you) is lost.
    const d = classifyNetworkError(fetchFailed('ENOTFOUND'), PROXY);
    expect(d.code).toBe('DNS_FAILURE');
    // ARC-07-S03 collapsed the remedy onto the registry, so the words are the registry's — the
    // PROPERTY is unchanged and is what this asserts: with a proxy set, the text names it and
    // says what it does not do.
    expect(d.remedy).toContain('does not resolve names for you');
    expect(d.remedy).toContain('HTTPS_PROXY=http://127.0.0.1:49151');
  });
});

describe('TLS', () => {
  it.each([
    'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'SELF_SIGNED_CERT_IN_CHAIN',
    'DEPTH_ZERO_SELF_SIGNED_CERT', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'CERT_HAS_EXPIRED',
  ])('%s is TLS_CA_UNTRUSTED and names NODE_EXTRA_CA_CERTS', (code) => {
    const d = classifyNetworkError(fetchFailed(code), {});
    expect(d.code).toBe('TLS_CA_UNTRUSTED');
    expect(d.remedy).toContain('NODE_EXTRA_CA_CERTS');
  });

  it('never suggests disabling certificate verification', () => {
    // NODE_TLS_REJECT_UNAUTHORIZED=0 is the first search hit for this error and it turns off
    // checking for the whole process — on an intercepting network, that means trusting the
    // interceptor and everything else. Asserted so nobody "helpfully" adds it later.
    const d = classifyNetworkError(fetchFailed('SELF_SIGNED_CERT_IN_CHAIN'), {});
    // The registry text NAMES the variable in order to forbid it, which is stronger than not
    // mentioning it: a reader who has already found it on a search page needs to be told no.
    expect(d.remedy).toContain('Never `NODE_TLS_REJECT_UNAUTHORIZED=0`');
    expect(d.remedy).not.toMatch(/set\s+`?NODE_TLS_REJECT_UNAUTHORIZED/);
  });
});

describe('refused and timed out - the proxy changes the meaning', () => {
  it('ECONNREFUSED with no proxy is CONNECTION_REFUSED, about the instance', () => {
    const d = classifyNetworkError(fetchFailed('ECONNREFUSED'), {});
    expect(d.code).toBe('CONNECTION_REFUSED');
    expect(d.remedy).toContain('instance');
  });

  it('criterion 2 - ECONNREFUSED WITH a proxy is PROXY_UNREACHABLE, naming the proxy', () => {
    // The client never opened a socket to the instance, so reporting CONNECTION_REFUSED would
    // send the user to check a host that was never contacted.
    const d = classifyNetworkError(fetchFailed('ECONNREFUSED'), PROXY);
    expect(d.code).toBe('PROXY_UNREACHABLE');
    expect(d.remedy).toContain('HTTPS_PROXY=http://127.0.0.1:49151');
    expect(d.remedy).toContain('did not connect');
  });

  it.each(['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT'])(
    '%s without a proxy is CONNECTION_TIMEOUT', (code) => {
      expect(classifyNetworkError(fetchFailed(code), {}).code).toBe('CONNECTION_TIMEOUT');
    });

  it('a timeout with a proxy set is also PROXY_UNREACHABLE', () => {
    expect(classifyNetworkError(fetchFailed('ETIMEDOUT'), PROXY).code).toBe('PROXY_UNREACHABLE');
  });

  it('HTTP_PROXY alone is honoured, and the message names THAT variable', () => {
    const d = classifyNetworkError(fetchFailed('ECONNREFUSED'), { HTTP_PROXY: 'http://p:3128' });
    expect(d.remedy).toContain('HTTP_PROXY=http://p:3128');
    expect(d.remedy).not.toContain('HTTPS_PROXY');
  });

  it('lowercase https_proxy is honoured too', () => {
    // The lowercase spellings are the conventional ones on Unix and are what most laptops set.
    expect(classifyNetworkError(fetchFailed('ECONNREFUSED'), { https_proxy: 'http://p:3128' }).code)
      .toBe('PROXY_UNREACHABLE');
  });
});

describe('anything else', () => {
  it('an unknown code is NETWORK_ERROR but still carries the cause', () => {
    const d = classifyNetworkError(fetchFailed('EHOSTUNREACH'), {});
    expect(d.code).toBe('NETWORK_ERROR');
    expect(d.cause).toBe('EHOSTUNREACH');
    expect(d.remedy).toContain('EHOSTUNREACH');
  });

  it('an error with no cause at all does not throw', () => {
    const d = classifyNetworkError(new Error('something'), {});
    expect(d.code).toBe('NETWORK_ERROR');
    expect(d.cause).toBeNull();
  });

  it('the cause is found through several layers of wrapping', () => {
    // undici nests it; a classifier that read only `err.cause.code` would return NETWORK_ERROR
    // for every real failure and look like it was working.
    expect(classifyNetworkError(fetchFailed('ENOTFOUND', 4), {}).code).toBe('DNS_FAILURE');
  });

  it('a cyclic cause chain terminates', () => {
    const a = new Error('a') as Error & { cause?: unknown };
    a.cause = a;
    expect(() => classifyNetworkError(a, {})).not.toThrow();
  });
});

describe('proxy URLs are masked wherever they are printed', () => {
  it('userinfo is replaced, host and port survive', () => {
    expect(maskProxyUrl('http://user:hunter2@proxy.corp:8080'))
      .toBe('http://***@proxy.corp:8080');
  });

  it('and the password is not in the classified remedy either', () => {
    // The end-to-end version of the claim: the remedy is what reaches the user, the log and
    // any bug report pasted from it.
    const d = classifyNetworkError(fetchFailed('ECONNREFUSED'),
      { HTTPS_PROXY: 'http://alice:s3cr3t@proxy.corp:8080' });
    expect(d.remedy).not.toContain('s3cr3t');
    expect(d.remedy).not.toContain('alice');
    expect(d.remedy).toContain('proxy.corp:8080');
  });

  it('ARC-09-C371: a password with a slash in it, and an address with no scheme, are masked up to the last @', () => {
    for (const word of ['20/26pw', 'pa/ss', 'pa#ss', 'p@ss', 'plain']) {
      const user = ['joe', word].join(':');
      expect(maskProxyUrl(`http://${user}@proxy.corp:8080`)).toBe('http://***@proxy.corp:8080');
      expect(maskProxyUrl(`${user}@proxy.corp:8080`)).toBe('***@proxy.corp:8080');
    }
    // What is no address and has no @ is still not repeated: it can be a pasted credential.
    expect(maskProxyUrl('a-token')).toBe('(unparseable)');
  });

  it('a proxy with no credentials is unchanged', () => {
    expect(maskProxyUrl('http://proxy.corp:8080')).toBe('http://proxy.corp:8080');
  });

  it('an unparseable value is not echoed back', () => {
    // Whatever it is, it is not a URL — and an unparseable environment value can be anything,
    // including a pasted credential.
    expect(maskProxyUrl('not a url at all')).toBe('(unparseable)');
    expect(maskProxyUrl(undefined)).toBe('(unset)');
  });
});

describe('the codes are registered', () => {
  it.each(['DNS_FAILURE', 'TLS_CA_UNTRUSTED', 'PROXY_UNREACHABLE', 'CONNECTION_REFUSED',
    'CONNECTION_TIMEOUT', 'NETWORK_ERROR'])('%s is in the error registry with a remedy', (code) => {
    const entry = ERROR_CODES.find((c) => c.code === code);
    expect(entry, `${code} missing from src/errors/codes.ts`).toBeDefined();
    expect(entry!.remedy.length).toBeGreaterThan(0);
  });
});

describe('ARC-09-C330 — the address of a proxy in the text of another program', () => {
  // An address is read up to the LAST `@` before its first slash (the URL standard), so a password with an `@` in it works, and what stands before that one goes.
  it.each([
    ['a name and a password', ['ivan', 'secret'].join(':')],
    ['a password with an @ in it', ['ivan', 'p@ss@w0rd'].join(':')],
    ['a name with an @ in it', ['ivan@corp.example', 'secret'].join(':')],
    ['a name alone, which can be a token', 'a-token'],
  ])('%s is masked whole, and the host stays', (_what, user) => {
    expect(maskProxiesIn(`connect ECONNREFUSED http://${user}@proxy.example:8080/ (HTTPS_PROXY)`))
      .toBe('connect ECONNREFUSED http://***@proxy.example:8080/ (HTTPS_PROXY)');
  });

  it('an address without a user stays as it is, with an @ in its path too', () => {
    const text = 'see https://docs.example/a@b and http://proxy.example:8080, or write to help@docs.example';
    expect(maskProxiesIn(text)).toBe(text);
  });

  it('a long line without an address costs no time', () => {
    const from = performance.now();
    for (const text of ['a'.repeat(40_000), `http://${'a'.repeat(40_000)}`, 'a://'.repeat(10_000), 'http://a@'.repeat(5_000)]) maskProxiesIn(text);
    expect(performance.now() - from).toBeLessThan(1_000);
  });
});
