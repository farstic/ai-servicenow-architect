// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createServer as createHttpsServer } from 'node:https';
import { createServer as createTcpServer } from 'node:net';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { bypassesProxy, classifyNetFailure, probeNetwork, proxyFor } from '../lib/probe-net.mjs';
import { fetchFailLine } from '../lib/commands/upgrade.mjs';
import { checkNetwork } from '../lib/steps/B00.mjs';
import { classifyGitFailure } from '../lib/docs/sync.mjs';
import { gitFetchReason } from '../lib/commands/upgrade.mjs';
import { TLS_UNTRUSTED } from '../../../packages/snowarch/dist/servicenow/net-errors.js';
import * as SENTENCE from '../lib/net-sentences.mjs';
import { redact } from '../lib/redact.mjs';
import { childEnv, withProxyScheme } from '../lib/spawn-env.mjs';
import { spellings } from '../lib/text.mjs';
import { withProxyScheme as serverWithProxyScheme } from '../../../packages/snowarch/dist/env-sanitise.js';
import { tempDir } from './helpers/temp.mjs';

/**
 * ARC-07-C31 — the launcher these cases assert, DERIVED from the process.
 *
 * The product lines here render for the terminal in front of them, so the process is the same
 * source they use (rule 1). A POSIX literal would be green on a mac and red on all three Windows
 * cells, which is this row's own "62 expectations across 13 files" trap.
 */
const SPELL = spellings();

/**
 * No real network in any of these.
 *
 * A closed loopback port for "unreachable" — never `.invalid` or a privileged port, both of which
 * behave differently on the three runners and on a machine behind a captive portal. DNS failures
 * are injected through the classifier rather than resolved, for the same reason: a corporate DNS
 * that answers for every name would make an `.invalid` test pass while proving nothing.
 */

/** A port with nothing listening: bind, read the port, close. Racy in theory, reliable in practice. */
async function closedPort() {
  const server = createTcpServer();
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  const { port } = server.address();
  await new Promise((res) => server.close(res));
  return port;
}

test('one vocabulary: git and the probe say the same sentence for the same wall', () => {
  const proxy = 'http://proxy.example:8080';
  const gitSaid = classifyGitFailure('fatal: unable to access: Could not resolve proxy: proxy.example',
    { upstream: 'https://github.com/x/y', spell: SPELL, env: { HTTPS_PROXY: proxy } });
  const probeSaid = classifyNetFailure({ code: 'ECONNREFUSED' }, { host: 'github.com', proxy });
  assert.equal(gitSaid, probeSaid, 'two transports, two sentences — that is the drift this prevents');

  // DNS, likewise.
  assert.equal(
    classifyGitFailure('fatal: could not resolve host: github.com',
      { upstream: 'https://github.com/', spell: SPELL }),
    classifyNetFailure({ code: 'ENOTFOUND' }, { host: 'github.com' }));
});

test('the TLS sentence names the failing tool\'s knob first, and the other second', () => {
  // The one place the two callers legitimately differ: when git fails the fix is git's CA setting,
  // when Node fails it is Node's. Both are named either way — finding out you needed the second
  // one after fixing the first is a bad afternoon.
  const fromGit = classifyGitFailure('fatal: SSL certificate problem: self signed certificate',
    { upstream: 'https://github.com/', spell: SPELL });
  const fromNode = classifyNetFailure({ code: 'SELF_SIGNED_CERT_IN_CHAIN' }, { host: 'github.com', platform: 'darwin', env: {} });
  assert.notEqual(fromGit, fromNode);
  assert.match(fromGit, /^TLS interception detected — set GIT_SSL_CAINFO/);
  assert.match(fromNode, /^TLS interception detected — export NODE_EXTRA_CA_CERTS/);
  for (const s of [fromGit, fromNode]) {
    assert.match(s, /NODE_EXTRA_CA_CERTS/);
    assert.match(s, /sslCAInfo/);
  }
});

test('every CERT_ code is a TLS diagnosis, not a generic one', () => {
  for (const code of ['CERT_HAS_EXPIRED', 'CERT_UNTRUSTED', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
    'SELF_SIGNED_CERT_IN_CHAIN', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'ERR_TLS_CERT_ALTNAME_INVALID',
    // ARC-09-C387: a gateway that sends its certificates without the root. It was told as "are you offline".
    'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'UNABLE_TO_GET_ISSUER_CERT']) {
    assert.match(classifyNetFailure({ code }, { host: 'github.com' }), /TLS interception detected/,
      `${code} was not classified as TLS`);
  }
});

test('ARC-09-C387 — one list: what the server calls a certificate, the network check calls one too', () => {
  assert.ok(TLS_UNTRUSTED.size >= 7);
  for (const code of TLS_UNTRUSTED) {
    assert.match(classifyNetFailure({ code }, { host: 'github.com' }), /TLS interception detected/, code);
  }
});

test('ARC-09-C387 — the certificate command is the one the shell has, and the Remedy line speaks of the certificate', async () => {
  const answer = (plat, env) => checkNetwork({ env, plat, upstream: 'https://github.com/x/y', sleep: async () => {},
    probe: async (o) => ({ ok: false, status: null, code: 'SELF_SIGNED_CERT_IN_CHAIN', tls: true,
      detail: classifyNetFailure({ code: 'SELF_SIGNED_CERT_IN_CHAIN' }, { host: 'github.com', platform: o.platform, env: o.env }) }) });
  const windows = await answer('win32', {});
  assert.ok(windows.detail.includes('in PowerShell: $env:NODE_EXTRA_CA_CERTS = "<your corporate CA bundle .pem>"'), windows.detail);
  assert.doesNotMatch(windows.detail, /\bexport /);
  assert.match((await answer('win32', { SHELL: '/usr/bin/bash' })).detail, / export NODE_EXTRA_CA_CERTS=</);
  for (const plat of ['win32', 'darwin', 'linux']) {
    const r = await answer(plat, {});
    assert.match(r.remedy, /root certificate/);
    // The runner prints it again at the end of the run, far from the line that holds the command.
    assert.doesNotMatch(r.remedy, /line above/);
    assert.match(r.remedy, /NODE_EXTRA_CA_CERTS to its path/);
    assert.doesNotMatch(r.remedy, /check your network/);
  }
});

test('ARC-09-C387 — git\'s certificate errors in Windows\' own words are certificate errors, for the docs step and for the upgrade', () => {
  const url = "fatal: unable to access 'https://github.com/x/y/': ";
  const untrusted = `${url}schannel: next InitializeSecurityContext failed: SEC_E_UNTRUSTED_ROOT (0x80090325) - not trusted.`;
  const revoked = `${url}schannel: next InitializeSecurityContext failed: CRYPT_E_NO_REVOCATION_CHECK (0x80092012) - The revocation function was unable to check revocation for the certificate.`;
  // Not about a certificate: a connection that was cut in the handshake.
  const cut = `${url}schannel: failed to receive handshake, SSL/TLS connection failed`;
  const docs = (text) => classifyGitFailure(text, { upstream: 'https://github.com/', spell: SPELL, env: {} });
  // With Windows' own check a .pem file and `http.sslBackend schannel` change nothing: the certificate has to be in Windows.
  const byHost = `${url}schannel: SNI or certificate check failed: SEC_E_WRONG_PRINCIPAL (0x80090322)`;
  for (const said of [docs(untrusted), gitFetchReason(untrusted, { env: {} }).reason, docs(byHost)]) {
    assert.match(said, /^Windows itself does not trust the certificate that git was shown — ask your IT team to install .* in Windows/);
    assert.doesNotMatch(said, /sslCAInfo|GIT_SSL_CAINFO|schannel/);
  }
  assert.equal(gitFetchReason(untrusted, { env: {} }).kind, 'tls');
  const openssl = `${url}SSL certificate problem: unable to get local issuer certificate`;
  assert.match(docs(openssl), /^TLS interception detected.*http\.sslCAInfo/);
  for (const said of [docs(revoked), gitFetchReason(revoked, { env: {} }).reason]) assert.match(said, /http\.schannelCheckRevoke false$/);
  assert.match(docs(cut), /^git failed: /);
  assert.equal(gitFetchReason(cut, { env: {} }).kind, 'proxy');
});

test('a proxy password never reaches a sentence, through either path', () => {
  const proxy = 'http://someone:hunter2@proxy.example:8080';
  const sentence = classifyNetFailure({ code: 'ECONNREFUSED' }, { host: 'github.com', proxy });
  assert.ok(!sentence.includes('hunter2'), sentence);
  assert.match(sentence, /proxy\.example:8080/, 'the address is the point of the message');
  // And the redactor agrees: the sentence is already safe before it is printed, and printing it
  // does not change it. Two layers, and the assertion is that they do not disagree.
  assert.equal(redact(sentence), sentence);
  assert.equal(SENTENCE.maskProxy(proxy), 'http://***@proxy.example:8080');
});

test('NO_PROXY is honoured, with the rules every other tool uses', () => {
  assert.equal(bypassesProxy('github.com', '*'), true);
  assert.equal(bypassesProxy('github.com', 'github.com'), true);
  assert.equal(bypassesProxy('api.github.com', '.github.com'), true);
  assert.equal(bypassesProxy('api.github.com', 'github.com'), true);
  assert.equal(bypassesProxy('github.com', 'example.org'), false);
  assert.equal(bypassesProxy('notgithub.com', 'github.com'), false, 'a suffix is not a substring');

  const env = { HTTPS_PROXY: 'http://p:8080' };
  assert.equal(proxyFor('github.com', env), 'http://p:8080');
  assert.equal(proxyFor('github.com', { ...env, NO_PROXY: 'github.com' }), null);
  assert.equal(proxyFor('github.com', { https_proxy: 'http://lower:3128' }), 'http://lower:3128');
  assert.equal(proxyFor('github.com', {}), null);
});

test('AC 4 — an unreachable proxy is named as the proxy, not as being offline', async () => {
  const port = await closedPort();
  const proxy = `http://127.0.0.1:${port}`;
  const r = await probeNetwork({ env: { HTTPS_PROXY: proxy }, timeoutMs: 2000 });
  assert.equal(r.ok, false);
  assert.match(r.detail, new RegExp(`cannot reach proxy 127\\.0\\.0\\.1:${port} \\(HTTPS_PROXY\\)`));
  assert.match(r.detail, /unset HTTPS_PROXY \/ add github\.com to NO_PROXY/);
  assert.ok(!/offline/.test(r.detail), 'with a proxy set, "are you offline" is the wrong question');
});

test('AC 4 — a TLS-intercepting server gets the CA remedy, not a DNS one', { skip:
  spawnSync('openssl', ['version'], { stdio: 'ignore' }).status === 0
    ? false : 'openssl is not on PATH to make a fixture certificate' }, async (t) => {
  // A real handshake against a real untrusted certificate, generated here and never committed:
  // a private key in the repository would be a credential-shaped file in a repository whose whole
  // discipline is not having one.
  const dir = tempDir('snowarch-tls-', t);
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes',
      '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'), '-days', '1',
      '-subj', '/CN=localhost'], { stdio: 'ignore' });
    const server = createHttpsServer(
      { key: readFileSync(join(dir, 'k.pem')), cert: readFileSync(join(dir, 'c.pem')) },
      (req, res) => { res.writeHead(200); res.end(); });
    await new Promise((res) => server.listen(0, '127.0.0.1', res));
    const { port } = server.address();
    try {
      const r = await probeNetwork({ target: `https://127.0.0.1:${port}/`, env: {}, platform: 'linux', timeoutMs: 4000 });
      assert.equal(r.ok, false);
      assert.equal(r.tls, true, 'the Remedy line is chosen by this');
      assert.match(r.detail, /^TLS interception detected — export NODE_EXTRA_CA_CERTS/);
    } finally {
      await new Promise((res) => server.close(res));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('AC 4 — a DNS failure, injected rather than resolved', () => {
  // Injected through the seam on purpose: a corporate resolver that answers for every name would
  // make a `.invalid` hostname resolve, and the test would pass while proving nothing.
  assert.equal(classifyNetFailure({ code: 'ENOTFOUND' }, { host: 'github.com' }),
    'cannot reach github.com (DNS) — check your network and re-run');
  assert.equal(classifyNetFailure({ code: 'EAI_AGAIN' }, { host: 'github.com' }),
    'cannot reach github.com (DNS) — check your network and re-run');
});

test('with no proxy, an unreachable host asks the question that fits', async () => {
  const port = await closedPort();
  const r = await probeNetwork({ target: `https://127.0.0.1:${port}/`, env: {}, timeoutMs: 2000 });
  assert.equal(r.ok, false);
  assert.match(r.detail, /^no route to 127\.0\.0\.1 — are you offline, or is a firewall blocking 443\?$/);
});

test('any 2xx or 3xx is a pass — this asks whether the wall is there, not what the page says', async () => {
  const fake = (options, cb) => {
    const res = { statusCode: options.__status, resume() {} };
    queueMicrotask(() => cb(res));
    return { on() {}, end() {}, destroy() {} };
  };
  for (const status of [200, 204, 301, 302, 308]) {
    const r = await probeNetwork({ env: {}, request: (o, cb) => fake({ ...o, __status: status }, cb) });
    assert.equal(r.ok, true, `HTTP ${status} should pass`);
  }
  const bad = await probeNetwork({ env: {}, request: (o, cb) => fake({ ...o, __status: 503 }, cb) });
  assert.equal(bad.ok, false);
  assert.match(bad.detail, /answered HTTP 503/);
});

test('the CONNECT request carries no credentials, ever', async () => {
  // A proxy that needs authentication is a case this reports rather than solves: assembling a
  // header from the operator's environment would mean this module handling a password.
  const seen = [];
  const server = createTcpServer((socket) => {
    socket.on('data', (c) => { seen.push(c.toString('latin1')); socket.destroy(); });
  });
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  const { port } = server.address();
  try {
    await probeNetwork({ env: { HTTPS_PROXY: `http://user:secretpw@127.0.0.1:${port}` },
      timeoutMs: 2000 });
  } finally {
    await new Promise((res) => server.close(res));
  }
  assert.ok(seen.length > 0, 'the proxy fixture saw nothing — this test proved nothing');
  const request = seen.join('');
  assert.match(request, /^CONNECT github\.com:443 HTTP\/1\.1/);
  assert.ok(!/secretpw/.test(request), request);
  assert.ok(!/Authorization/i.test(request), 'no credentials are sent, so no header is built');
});

/** A stand-in proxy that wants a sign-in. */
async function proxy407(t) {
  const server = createTcpServer((socket) => {
    socket.on('error', () => {});
    socket.once('data', () => socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="x"\r\n\r\n'));
  });
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  t.after(() => new Promise((res) => server.close(res)));
  return server.address().port;
}

test('ARC-09-C365 — a proxy that asks for a sign-in was reached: a warning with a name in its address, a failure without', async (t) => {
  const port = await proxy407(t);
  const word = ['fix', 'ture', '-8821'].join('');
  const check = (address) => checkNetwork({ env: { HTTPS_PROXY: address }, plat: 'darwin', upstream: 'https://github.com/x/y',
    sleep: () => { throw new Error('a 407 was tried again'); } });

  for (const address of [`http://user:${word}@127.0.0.1:${port}`, `user:${word}@127.0.0.1:${port}`]) {
    const named = await check(address);
    assert.equal(named.status, 'warn', JSON.stringify(named));
    assert.match(named.detail, new RegExp(`^proxy 127\\.0\\.0\\.1:${port} reached, and it asks for a sign-in`));
    assert.ok(!JSON.stringify(named).includes(word), 'the password of the proxy is in the result');
  }

  const bare = await check(`http://127.0.0.1:${port}`);
  assert.equal(bare.status, 'fail');
  assert.equal(bare.detail, SENTENCE.PROXY_AUTH_MISSING);
  assert.doesNotMatch(bare.detail, /cannot reach proxy/);
});

test('ARC-09-C365 — git\'s own 407 has the same words, and an address that does not parse shows no password', () => {
  assert.equal(classifyGitFailure('fatal: unable to access: Received HTTP code 407 from proxy after CONNECT',
    { upstream: 'https://github.com/x/y', spell: SPELL, env: { HTTPS_PROXY: 'http://proxy.example:8080' } }), SENTENCE.PROXY_AUTH_MISSING);
  assert.equal(classifyGitFailure('fatal: unable to access: Received HTTP code 407 from proxy after CONNECT',
    { upstream: 'https://github.com/x/y', spell: SPELL, env: { HTTPS_PROXY: 'http://user:pw@proxy.example:8080' } }), SENTENCE.PROXY_AUTH_REFUSED);
  for (const address of ['http://user:pa/ss@proxy.example:8080', 'user:pa#ss@proxy.example:8080', 'http://user:p@ss@proxy.example:8080']) {
    assert.doesNotMatch(SENTENCE.proxyUnreachable(address), /pa\/ss|pa#ss|p@ss|user/, address);
    assert.equal(SENTENCE.proxyHasName(address), true, address);
  }
});

test('ARC-09-C371 — a slash in the password, or no scheme: the address is read after it is masked', () => {
  // `joe:20/26pw@…` parses, with `joe` as the host and 20 as the port, so the masked text is what is read.
  for (const word of ['20/26pw', 'pa/ss', 'pa#ss', 'pa?ss', 'p@ss']) {
    for (const scheme of ['http://', '']) {
      const address = `${scheme}${['joe', word].join(':')}@proxy:8080`;
      assert.equal(SENTENCE.proxyAddress(address), 'proxy:8080', `${scheme}${word.length}`);
      assert.equal(SENTENCE.proxyHasName(address), true);
    }
  }
  assert.equal(SENTENCE.proxyAddress('http://proxy.example:8080'), 'proxy.example:8080');
  assert.equal(SENTENCE.proxyHasName('http://proxy.example:8080'), false);
});

test('ARC-09-C396 — a proxy address without http:// is given it once, for git, npm and the server, and by the server itself', () => {
  const secret = ['jo', 'e:', 'pw/', '1'].join('');
  for (const [set, read] of [
    ['proxy.corp.example:8080', 'http://proxy.corp.example:8080'],
    ['10.1.2.3:8080', 'http://10.1.2.3:8080'],
    [`${secret}@proxy.corp.example:8080`, `http://${secret}@proxy.corp.example:8080`],
    ['http://proxy.corp.example:8080', 'http://proxy.corp.example:8080'],
    ['HTTPS://proxy.corp.example', 'HTTPS://proxy.corp.example'],
    ['socks5://proxy.corp.example', 'socks5://proxy.corp.example'],
    ['', ''], [' ', ' '],
  ]) {
    assert.ok(withProxyScheme(set) === read && serverWithProxyScheme(set) === read, `the address of ${set.length} characters`);
    // The name in any case: a copy of Windows' environment is an object, and its names are what they were set as.
    for (const name of ['HTTPS_PROXY', 'https_proxy', 'Http_Proxy']) assert.ok(childEnv('/r', {}, { [name]: set })[name] === read);
  }
  assert.equal(childEnv('/r', {}, { NO_PROXY: 'host:80' }).NO_PROXY, 'host:80');
  // What npm and Node do with the short form, which is why it must not reach them.
  assert.equal(new URL('proxy.corp.example:8080').host, '');
  assert.throws(() => new URL('10.1.2.3:8080'));
});

test('ARC-09-C371 — what git says of a proxy carries no part of its password, through every way that prints it', () => {
  const word = ['Win', '/ter', '2026'].join('');
  const env = { HTTPS_PROXY: `http://joe:${word}@proxy.example:8080` };
  const said = [`fatal: Invalid proxy URL '${env.HTTPS_PROXY}': only SOCKS proxies support paths`,
    `fatal: unable to access 'https://github.com/x/y/': Unsupported proxy syntax in 'joe:Win'`,
    `fatal: something new about ${env.HTTPS_PROXY} that nobody foresaw`];
  for (const line of said) {
    for (const [way, out] of [['the function', SENTENCE.gitSaid(line, env)], ['upgrade', fetchFailLine(line, { env })],
      ['docs sync', classifyGitFailure(line, { upstream: 'https://github.com/x/y', spell: SPELL, env })]]) {
      assert.ok(!/joe:|Win|ter2026/.test(out), `${way} shows a part of the password`);
    }
  }
  assert.match(SENTENCE.gitSaid(said[0], env), /%2F %40 %3A %23 %3F/);
  assert.equal(SENTENCE.gitSaid('fatal: not our ref', env), 'fatal: not our ref', 'a line that names no proxy stays git\'s own');
});

test('ARC-09-C371 — git before 2.46.1 reads a proxy address up to the first @, and curl names a piece of the password as the proxy', () => {
  const url = "fatal: unable to access 'https://github.com/x/y/': ";
  const env = { HTTPS_PROXY: `http://joe:${['p@ss', 'w0rd'].join('/')}@proxy.example:8080` };
  const said = (line, e) => SENTENCE.gitSaid(`${url}${line}`, e).slice(url.length);
  assert.equal(said('Could not resolve proxy: ss', env), 'Could not resolve proxy: proxy.example:8080');
  assert.equal(said("Failed to connect to ss port 1080 after 3 ms: Couldn't connect to server", env),
    "Failed to connect to proxy.example:8080 after 3 ms: Couldn't connect to server");
  assert.equal(said('Failed to connect to github.com port 443 via ss after 3 ms: Could not connect to server', env),
    'Failed to connect to github.com port 443 via proxy.example:8080 after 3 ms: Could not connect to server');
  // The proxy of git's own configuration: nobody here knows its value, so the name is left out.
  for (const line of ['Could not resolve proxy: ss', 'Failed to connect to ss port 1080 after 3 ms']) assert.doesNotMatch(said(line, {}), /\bss\b/, line);
  assert.equal(SENTENCE.gitSaid('Failed to connect to git.example port 443 after 3 ms', {}), 'Failed to connect to git.example port 443 after 3 ms');
  // A name that is no piece of a password stays.
  for (const [line, e] of [['Could not resolve proxy: proxy.example', env], ['Could not resolve proxy: proxy.example', { https_proxy: 'http://proxy.example:8080' }],
    ['Failed to connect to github.com port 443 after 75002 ms: Timeout was reached', {}], ['Failed to connect to github.com port 443 after 3 ms', env]]) {
    assert.equal(said(line, e), line);
  }
});
