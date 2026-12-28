// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
// The network diagnosis vocabulary, in one module, because two subsystems reach the same internet.
//
// ARC-03-S05 wrote these sentences for git's stderr; ARC-06-S04's preflight reaches github.com over
// `node:https` and hits the same four walls — DNS, an unreachable proxy, a TLS-intercepting gateway,
// a full disk. An operator behind a corporate proxy should not learn two different vocabularies for
// one problem depending on which half of the tool noticed it first, so the sentences live here and
// both callers import them.
//
// What legitimately differs is the KNOB. When git fails, the fix is git's CA setting; when Node
// fails, it is Node's. So the TLS sentence is parameterised by which tool is speaking and names the
// other one second — both knobs, in the order that helps. Everything else is byte-identical.
import { maskProxyValue, maskProxyValues, proxyValues } from '../../../packages/snowarch/dist/servicenow/proxy-values.js';
import { MB, megabytes } from './size.mjs';

export const TOOL = Object.freeze({ git: 'git', node: 'node' });

/**
 * A proxy URL is printed back at the operator — that is the whole point of the message — and their
 * `HTTPS_PROXY` may carry `user:password@`. The password is removed before the sentence exists,
 * not on the way to the terminal, so no later caller can print the unmasked form.
 *
 * One rule for a whole value (ARC-09-C371): everything up to the LAST `@` goes, with a scheme or without. A password with an `@`, a `/` or a
 * `#` in it goes whole, and so does an `@` in a path, because `joe:20/26pw@proxy` parses as a host and a path and nobody can tell the two apart.
 * The server uses the same function.
 */
export function maskProxy(url) {
  if (!url) return null;
  return maskProxyValue(String(url));
}

/** `host:port` from a proxy URL, for the message: masked first and read afterwards. Falls back to the masked URL if it will not parse. */
export function proxyAddress(url) {
  const masked = maskProxy(url);
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(masked) ? masked : `http://${masked}`);
    return u.port ? `${u.hostname}:${u.port}` : u.hostname;
  } catch { return masked; }
}

export const PROXY_NOT_READABLE = 'HTTPS_PROXY (or http.proxy of git) is no address that git can read: write the characters / @ : # ? of the name and the '
  + 'password as %2F %40 %3A %23 %3F';

/**
 * curl's two lines that name a host, with the proxy named as the variable has it. git before 2.46.1 takes a proxy address up to the FIRST `@`, so with an
 * `@` and then a `/`, `#` or `?` in the password curl is given a piece of the password as the host. A name stays when an address of this line or a proxy
 * variable has it as its host. Any other is a piece, or comes from git's own `http.proxy`, whose value is not known here.
 */
function hostsSaid(line, values) {
  const bare = (host) => host.replace(/^\[|\]$/g, '').toLowerCase();
  const known = new Set([...values.map(proxyAddress), ...(line.match(/\bhttps?:\/\/[^\s'"]+/gi) ?? [])]
    .map((address) => { try { return bare(new URL(/^https?:/i.test(address) ? address : `http://${address}`).hostname); } catch { return ''; } }));
  // With no variable, no address in the line and no word of a proxy, this is a reader without one: the name is the news.
  if (values.length === 0 && !/https?:\/\/|proxy| via /i.test(line)) return line;
  const holder = values.find((value) => value.includes('@'));
  const instead = holder ? proxyAddress(holder) : '(its name is left out here, look at http.proxy of git)';
  const name = (host, rest = '') => (known.has(bare(host)) ? `${host}${rest}` : instead);
  return line
    .replace(/(Could not resolve proxy:\s*)(\S.*)$/i, (_, lead, host) => `${lead}${name(host.trim())}`)
    .replace(/(Failed to connect to )(.+?)( port \d+)/i, (_, lead, host, port) => `${lead}${name(host, port)}`)
    .replace(/( port \d+ via )(.+?)( after \d)/i, (_, lead, host, after) => `${lead}${name(host)}${after}`);
}

/**
 * What git wrote, fit to be printed (ARC-09-C371). Git quotes a proxy address that it cannot read, whole, and curl the part before the first slash: such a line
 * is replaced. In every other line the value of each proxy variable is masked, wherever it stands.
 */
export function gitSaid(text, env = process.env) {
  const values = proxyValues(env);
  return String(text ?? '').split('\n').map((line) => {
    if (/Invalid proxy URL|Unsupported proxy/i.test(line)) return `${/^\s*fatal:/.test(line) ? 'fatal: ' : ''}${PROXY_NOT_READABLE}`;
    return hostsSaid(maskProxyValues(line, env), values);
  }).join('\n');
}

/** The host a URL points at, for the DNS message. `file://` fixtures have none. */
export function upstreamHost(upstream) {
  try { return new URL(upstream).hostname || null; } catch { return null; }
}

export const proxyUnreachable = (proxy) =>
  `cannot reach proxy ${proxyAddress(proxy)} (HTTPS_PROXY) — fix the proxy address, `
  + 'or unset HTTPS_PROXY / add github.com to NO_PROXY, and re-run';

/**
 * ARC-09-C365 — a proxy that answers 407 was REACHED. The check never handles a password, so with a name in the address it cannot say more than
 * that; without one the way on is the one that `upgrade` gives for git's own 407.
 */
export const proxyWantsSignIn = (proxy) =>
  `proxy ${proxyAddress(proxy)} reached, and it asks for a sign-in: this check signs in nowhere, git and npm use the name and password `
  + 'of HTTPS_PROXY as they stand';
export const PROXY_AUTH_MISSING = 'the proxy demanded authentication (407) — put the credentials in HTTPS_PROXY, or ask for an exception '
  + 'for this host (docs/TROUBLESHOOTING.md#proxy_auth_required)';
/** With a name in the address, a 407 is a refusal of that name and password: they are there already. */
export const PROXY_AUTH_REFUSED = 'the proxy refused the name and password of HTTPS_PROXY (407) — check them, and write characters such as @ : / # in them as '
  + '%40 %3A %2F %23; NTLM and Kerberos proxies are not supported (docs/TROUBLESHOOTING.md#proxy_auth_required)';
export const proxyAuthReason = (proxy) => (proxy && proxyHasName(proxy) ? PROXY_AUTH_REFUSED : PROXY_AUTH_MISSING);

/** Whether a proxy address carries a name to sign in with. The answer is a yes or a no; nothing of the address leaves here. */
export const proxyHasName = (url) => /[^/]@/.test(String(url));

export const dnsFailure = (host) =>
  `cannot reach ${host} (DNS) — check your network and re-run`;

/**
 * What B00 says when it did NOT probe, and why (ARC-09-C29).
 *
 * Sentences rather than constants in `probe-net.mjs`, because all three implementations need them
 * and this module is the one the launcher generator already loads from its `--root`: putting them
 * anywhere else made that generator import a second module that a fixture tree does not have.
 */
export const localUpstream = 'corpus upstream is local — no probe';
export const unprobeableUpstream = (scheme) =>
  `corpus upstream is ${scheme} — not probed (this check speaks HTTPS)`;

export const noRoute = (host) =>
  `no route to ${host} — are you offline, or is a firewall blocking 443?`;

/**
 * The CA sentence. `tool` is who just failed, and its knob comes first; the other is named too,
 * because a corporate bundle is always needed by both and finding that out twice is a bad day.
 *
 * `setVar(name, value)` spells the command for the reader's shell (ARC-09-C387): PowerShell has no `export`. It is
 * handed in, and Node's half has no default, for the reason `unfetchablePin` gives below.
 */
export function tlsIntercepted({ tool = TOOL.git, setVar } = {}) {
  if (tool === TOOL.node && typeof setVar !== 'function') throw new TypeError('tlsIntercepted needs setVar, the way the shell sets a variable');
  return tool === TOOL.node
    ? `TLS interception detected — ${setVar('NODE_EXTRA_CA_CERTS', '<your corporate CA bundle .pem>')} `
      + 'and re-run; git needs the same bundle via git config --global http.sslCAInfo '
      + '(docs/TROUBLESHOOTING.md)'
    : 'TLS interception detected — set GIT_SSL_CAINFO (or git config http.sslCAInfo) to your '
      + 'corporate CA bundle and re-run; the MCP server needs the same bundle via '
      + 'NODE_EXTRA_CA_CERTS (docs/TROUBLESHOOTING.md)';
}

/**
 * ARC-09-C387 — what git's stderr says about a certificate: `'untrusted'`, `'windows'`, `'revocation'`, or `null`. Git for Windows can check certificates with
 * Windows itself (http.sslBackend=schannel), and then the words are Windows', not OpenSSL's: `schannel: … SEC_E_UNTRUSTED_ROOT`. Not every line of
 * schannel's is about a certificate (a handshake that was cut is not), so its codes are named. Windows also asks whether the certificate was
 * withdrawn, and a company network can block that question.
 *
 * `'windows'` is its own answer (ARC-09-C393): git checks with Windows already then, and there it reads no .pem file of its own settings.
 */
export function gitCertificateTrouble(stderr) {
  const text = String(stderr ?? '');
  if (/CRYPT_E_(?:NO_REVOCATION_CHECK|REVOCATION_OFFLINE)|0x800920(?:12|13)\b/i.test(text)) return 'revocation';
  if (/SEC_E_(?:UNTRUSTED_ROOT|CERT_|WRONG_PRINCIPAL)|(?:CERT|CRYPT|TRUST)_E_/i.test(text)) return 'windows';
  return /SSL certificate problem|unable to get local issuer|self[- ]signed certificate/i.test(text) ? 'untrusted' : null;
}

export const REVOCATION_UNCHECKED = 'Windows could not check whether the certificate was withdrawn; some company networks block that check — '
  + 'ask your IT team; the switch for it in git is: git config --global http.schannelCheckRevoke false';

export const UNTRUSTED_BY_WINDOWS = 'Windows itself does not trust the certificate that git was shown — ask your IT team to install the company\'s '
  + 'root certificate in Windows, and re-run';

/** The Remedy line under git's certificate sentence, for the launchers that run without Node. */
export const CERTIFICATE_FOR_GIT = 'ask your IT team for the company root certificate as a .pem file, set it as the line above says, and re-run; '
  + 'on Windows git can trust what Windows trusts instead: git config --global http.sslBackend schannel';

/**
 * ARC-09-C260 — what a full disk costs a docs sync, said as what the corpus takes: a failed sync may have left part of it on disk, and
 * a figure for "free space needed" is one nobody measured. The whole corpus is the default (ARC-09-C244) and a sparse checkout the other
 * answer; both are tree plus `.git` on disk, measured by docs-real on all three platforms (run 41063258542, develop ff2223dd, pin
 * c10276e, 2026-10-30: whole 484, 491 and 489 MB; the sparse one, 29 areas since ARC-09-C324, in run 52195815287, pin 92a1e74, 2026-12-28:
 * 431, 448 and 437), which is what the install page quotes, and
 * tools/snowarch/tests/disk-sentences.test.mjs holds the two within 10 MB of the page's. It names no flag, so it is as true in
 * `docs sync` as in the bootstrap's B02. The npm sentence is npm-failures.mjs's own: that failure fills a different tree.
 */
export const CORPUS_WHOLE = 490 * MB;
export const CORPUS_SPARSE = 440 * MB;
export const noDiskSpaceDocs =
  `insufficient disk space: the whole documentation (the default) takes about ${megabytes(CORPUS_WHOLE)} MB on disk, `
  + `a sparse checkout about ${megabytes(CORPUS_SPARSE)} MB`;

/**
 * ARC-07-C31 — this one takes a `cli` STRING and guards it locally, which is the exception in this
 * engine rather than the pattern.
 *
 * Every other sentence module takes a spellings object and calls the shared `needSpell` from
 * `tools/snowarch/lib/text.mjs`. THIS MODULE MUST NOT IMPORT THAT ONE: `tests/launcher-parity.test.mjs`
 * copies this file alone into a temp tree — with only `remedies.json` and `text.json` beside it —
 * and runs `scripts/gen-launcher-text.mjs` against it, which imports this module by path. An import
 * of a file that is not copied would be a missing module on exactly that path, and the launcher
 * generator is what prints these sentences in a shell that has no Node. The one import this module has
 * is `size.mjs` (ARC-09-C260), which imports nothing and is copied along.
 */
export const unfetchablePin = (pin, cli) => {
  if (typeof cli !== 'string' || cli === '') {
    throw new TypeError('unfetchablePin needs the launcher spelling as its second argument — '
      + 'this module has no default, because it cannot import one');
  }
  return `pin ${String(pin ?? '').slice(0, 7)} not fetchable from upstream (force-push or history `
    + `rewrite?) — maintainer: run ${cli} docs sync --upstream`;
};
