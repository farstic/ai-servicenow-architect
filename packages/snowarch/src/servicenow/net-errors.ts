// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * Turn a network failure into a name, a cause and something to do about it.
 *
 * R-3 exists because the failure a corporate laptop actually produces is `TypeError: fetch
 * failed` with the real reason two `cause` levels down, and that message is indistinguishable
 * between "your instance host name is wrong", "your company intercepts TLS and we do not trust
 * the certificate" and "your proxy is not listening". Those have three different remedies and
 * only one of them is the user's typo, so a first live session that fails with `fetch failed`
 * sends people to the wrong place — usually to their credentials, which are fine.
 */

/** The six codes this classifier can produce, and the one that the client finds in an answer. Registered in `src/errors/codes.ts`. */
import { ERROR_CODES, remedyFor } from '../errors/codes.js';
import { bootstrapSpelling, cliSpelling, npmSpelling, setVarSpelling } from '../cli/tty.js';

export type NetworkErrorCode =
  | 'DNS_FAILURE'
  | 'TLS_CA_UNTRUSTED'
  | 'PROXY_UNREACHABLE'
  | 'CONNECTION_REFUSED'
  | 'CONNECTION_TIMEOUT'
  | 'INSTANCE_SENT_WEB_PAGE'
  | 'NETWORK_ERROR';

export interface NetworkDiagnosis {
  code: NetworkErrorCode;
  /** The underlying system code, e.g. `ENOTFOUND` — kept so a report can be traced back. */
  cause: string | null;
  remedy: string;
}

const DNS = new Set(['ENOTFOUND', 'EAI_AGAIN']);

/**
 * ARC-09-C387 — every name Node gives a certificate it does not trust. THE list: the installer's network check (probe-net.mjs) and its reading
 * of npm's log (npm-failures.mjs) import it from the committed build. Three lists had drifted, and the one without
 * `UNABLE_TO_GET_ISSUER_CERT_LOCALLY`, which is what a gateway gives that sends its certificates without the root, said "are you offline".
 */
export const TLS_UNTRUSTED: ReadonlySet<string> = new Set([
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'CERT_HAS_EXPIRED',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

/** Is this code about a certificate? OpenSSL's other verdicts all begin with `CERT_`. */
export const isTlsCode = (code: unknown): boolean => typeof code === 'string' && (code.startsWith('CERT_') || TLS_UNTRUSTED.has(code));

const TIMEOUT = new Set([
  'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT',
]);

/** The codes above, for an error that has been classified already. */
export const CLASSIFIED: readonly string[] = [
  'DNS_FAILURE', 'TLS_CA_UNTRUSTED', 'PROXY_UNREACHABLE', 'CONNECTION_REFUSED', 'CONNECTION_TIMEOUT', 'INSTANCE_SENT_WEB_PAGE', 'NETWORK_ERROR',
] satisfies NetworkErrorCode[];

/**
 * A proxy URL with its userinfo removed.
 *
 * `http://user:pass@proxy:8080` is a perfectly ordinary value of `HTTPS_PROXY`, and every
 * message here names the proxy so the user can see which one was tried. Printing it whole would
 * put a password in an error string, a log line and — through the classifier's remedy — in the
 * audit trail's neighbourhood. The host and port are what identifies the proxy; the credentials
 * identify the user.
 *
 * Masked first and read afterwards (ARC-09-C371): everything up to the LAST `@` goes, with a scheme or without, so a password with a slash in
 * it goes whole. The engine has the same expression in tools/snowarch/lib/net-sentences.mjs.
 */
export function maskProxyUrl(raw: string | undefined): string {
  if (!raw) return '(unset)';
  const masked = raw.replace(/^([a-z][a-z0-9+.-]*:\/\/)?.*@/is, (_whole, scheme?: string) => `${scheme ?? ''}***@`);
  try {
    // `***@host:port` has no scheme to be read with. What has neither a scheme nor an `@` is read as it is.
    if (masked.startsWith('***@')) return new URL(`http://${masked}`).toString().slice('http://'.length).replace(/\/$/, '');
    // `URL` keeps `***@`, host, port and protocol intact.
    return new URL(masked).toString().replace(/\/$/, '');
  } catch {
    // Not a URL at all — which is itself worth surfacing, but not by echoing whatever it was:
    // an unparseable value can be anything, including a pasted credential.
    return '(unparseable)';
  }
}

/**
 * `maskProxyUrl` for a text of another program (ARC-09-C330): the user part of an address becomes `***`, up to the LAST `@` before the first
 * slash, as an address is read, so a password with an `@` in it goes whole. A name without a password goes too: it can be a token. The
 * doctor has the same expression (tools/snowarch/lib/doctor/redact.mjs). The scheme has a bound, so that a long line costs no time.
 */
export const maskProxiesIn = (text: string): string => text.replace(/\b([a-z][a-z0-9+.-]{0,20}:\/\/)[^/\s]+@/gi, '$1***@');

/** Walk `cause` to the deepest system code. undici nests the real reason two levels down. */
/** A request that was aborted — by our own deadline, or by a caller's signal. */
export function isAbort(err: unknown): boolean {
  const seen = new Set<unknown>();
  let node: unknown = err;
  while (node && typeof node === 'object' && !seen.has(node)) {
    seen.add(node);
    const name = (node as { name?: unknown }).name;
    if (name === 'TimeoutError' || name === 'AbortError') return true;
    node = (node as { cause?: unknown }).cause;
  }
  return false;
}

/** No name, no connection, no trust. A certificate is refused before the first byte of a request. */
const NEVER_LEFT = new Set([...DNS, 'ECONNREFUSED', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_PRX_TLS']);

/**
 * ARC-09-C332 — whether a failed request surely never left for the instance, so that a change may be sent again. What can also happen on an open connection
 * (a reset, a timeout) counts only when it happened while connecting, and an error that nobody here knows does not count.
 */
export function neverLeft(err: unknown): boolean {
  let node = err as { code?: unknown; syscall?: unknown; message?: unknown; errors?: unknown; cause?: unknown } | undefined;
  for (let depth = 0; node && depth < 8; depth += 1) {
    if (Array.isArray(node.errors) && node.errors.length > 0) return node.errors.every(neverLeft); // one for each address of the host
    if (node.syscall === 'connect' || node.syscall === 'getaddrinfo') return true;
    if (NEVER_LEFT.has(String(node.code)) || isTlsCode(node.code)) return true;
    if (/ when HTTP Tunneling$/.test(String(node.message))) return true; // the proxy did not open the way
    node = node.cause as typeof node;
  }
  return false;
}

function deepestCode(err: unknown): string | null {
  let current: unknown = err;
  let found: string | null = null;
  for (let depth = 0; current && depth < 8; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string') found = code;
    current = (current as { cause?: unknown }).cause;
  }
  return found;
}

/**
 * Classify a thrown fetch error.
 *
 * `env` is a parameter so the tests can classify against a chosen proxy setting without
 * mutating the process — and so the remedy names the variable the SERVER read, not whatever
 * the environment happens to hold when the message is finally rendered.
 */
/**
 * The registry template, instantiated — the ONE place a network remedy is written.
 *
 * Until ARC-07-S03 this file carried its own remedy strings and `ERROR_CODES` carried others, so
 * one condition had two texts: the server said one thing and the wizard another, and the contract
 * published the second. A remedy repeated in two places is one to correct and one that will not
 * be. `<issuer>` is dropped with its parenthesis when the certificate did not say — "(issuer: )"
 * invites a reader to look for something that is not there — and `<host>` falls back to "the
 * instance" for a caller that has no URL to hand.
 */
export interface RemedyValues {
  host?: string | undefined;
  proxy?: string | undefined;
  proxyVar?: string | undefined;
  issuer?: string | undefined;
  /** ARC-07-C32 — the shell the launcher placeholders are filled for; the process when absent. */
  platform?: NodeJS.Platform | undefined;
  env?: NodeJS.ProcessEnv | undefined;
  /** ARC-07-S07's three, for `STORE_IN_CLOUD_SYNC_FOLDER`. */
  provider?: string | undefined;
  root?: string | undefined;
  global?: string | undefined;
}

/**
 * The registry's MEANING, instantiated the same way its remedy is.
 *
 * `STORE_IN_CLOUD_SYNC_FOLDER` is the first code whose meaning carries values — the provider and
 * the folder — and a second filler for the other half of the same entry would be two places to
 * change a placeholder's name. One substitution, both halves.
 */
export function fillMeaning(code: string, values: RemedyValues = {}): string {
  const entry = ERROR_CODES.find((e) => (e.code as string) === code);
  return substitute(entry?.meaning ?? '', values);
}

const substitute = (text: string, { provider, root, global: globalStore }: RemedyValues): string =>
  text.replaceAll('<provider>', provider ?? 'a cloud provider')
    .replaceAll('<root>', root ?? 'the synced folder')
    .replaceAll('<global>', globalStore ?? 'the global store');

export function fillRemedy(code: string, values: RemedyValues = {}): string {
  const { host, proxy, proxyVar, issuer } = values;
  // ARC-07-C32 — this reads the table directly rather than through `remedyFor`, so it fills the
  // launcher placeholders itself. `<cli>` joins `<host>`, `<proxy>` and `<issuer>` as a token the CODE
  // substitutes, rather than `<label>` and `<preset>`, which survive for the reader to fill in.
  // ARC-07-C32 — this file RESOLVES the shell and hands `remedyFor` the strings, because the
  // registry may not import anything (see its header: `probe-auth` loads it before B04 has run).
  const entry = remedyFor(code, {
    cli: cliSpelling(values.platform, values.env),
    bootstrap: bootstrapSpelling(values.platform, values.env),
    npm: npmSpelling(values.platform, values.env),
    setVar: setVarSpelling(values.platform, values.env),
  });
  let text = substitute(entry?.remedy ?? '', values);

  // A PARENTHETICAL whose subject is absent goes with it. `(a proxy is configured — …)` reads as
  // a fact when one is, and as noise when none is; `(issuer: )` invites a reader to look for
  // something that was never there. Dropping the whole clause is the only rendering of "we do not
  // know this" that a sentence survives.
  text = proxy
    ? text.replaceAll('<proxyVar>', proxyVar ?? 'HTTPS_PROXY')
      .replaceAll('<proxy>', maskProxyUrl(proxy))
    : dropParenthetical(text, '<proxy>')
      .replaceAll('<proxyVar>', proxyVar ?? 'HTTPS_PROXY')
      .replaceAll('<proxy>', 'the configured proxy');
  text = issuer ? text.replaceAll('<issuer>', issuer) : dropParenthetical(text, '<issuer>');
  return text.replaceAll('<host>', host ?? 'the instance');
}

/** Remove the `(…)` clause containing `token`, and the space before it. */
function dropParenthetical(text: string, token: string): string {
  const at = text.indexOf(token);
  if (at === -1) return text;
  const open = text.lastIndexOf('(', at);
  const close = text.indexOf(')', at);
  if (open === -1 || close === -1) return text;
  return `${text.slice(0, open).replace(/\s+$/, '')}${text.slice(close + 1)}`;
}

/** The certificate issuer, when the error carried one. Best effort: a hint, not a claim. */
export function issuerOf(err: unknown): string | undefined {
  const seen = new Set<unknown>();
  let node: unknown = err;
  while (node && typeof node === 'object' && !seen.has(node)) {
    seen.add(node);
    const cert = (node as { cert?: { issuer?: { CN?: string } } }).cert;
    if (cert?.issuer?.CN) return cert.issuer.CN;
    node = (node as { cause?: unknown }).cause;
  }
  return undefined;
}

export function classifyNetworkError(
  err: unknown,
  env: NodeJS.ProcessEnv = process.env,
  { host }: { host?: string } = {},
): NetworkDiagnosis {
  const cause = deepestCode(err);
  const proxy = env.HTTPS_PROXY ?? env.https_proxy ?? env.HTTP_PROXY ?? env.http_proxy;
  const proxyVar = (env.HTTPS_PROXY ?? env.https_proxy) ? 'HTTPS_PROXY' : 'HTTP_PROXY';

  const remedyFor = (code: string, issuer?: string) =>
    fillRemedy(code, { host, proxy, proxyVar, issuer });

  // ARC-09-C322 — the client throws its error with one of these codes, and the probes classify what the client threw. Read as a system code it was unknown,
  // so a refused connection and a name that does not resolve both reached the user as `NETWORK_ERROR`, "the system code was CONNECTION_REFUSED".
  if (cause && CLASSIFIED.includes(cause)) {
    return { code: cause as NetworkErrorCode, cause: null, remedy: remedyFor(cause) };
  }

  if (cause && DNS.has(cause)) {
    return { code: 'DNS_FAILURE', cause, remedy: remedyFor('DNS_FAILURE') };
  }

  if (cause && isTlsCode(cause)) {
    // The registry text is the one that says never `NODE_TLS_REJECT_UNAUTHORIZED=0` — the first
    // thing people reach for, and the one that means trusting the interceptor and everything else.
    return {
      code: 'TLS_CA_UNTRUSTED',
      cause,
      remedy: remedyFor('TLS_CA_UNTRUSTED', issuerOf(err)),
    };
  }

  if (cause === 'ECONNREFUSED') {
    // A refused connection when a proxy is set is almost always the PROXY refusing, not the
    // instance: the client never opens a socket to the instance at all. Reporting
    // CONNECTION_REFUSED there would send the user to check a host that was never contacted.
    return proxy
      ? { code: 'PROXY_UNREACHABLE', cause, remedy: remedyFor('PROXY_UNREACHABLE') }
      : { code: 'CONNECTION_REFUSED', cause, remedy: remedyFor('CONNECTION_REFUSED') };
  }

  // An ABORTED request is a timeout too, and it carries no `code` at all: `AbortSignal.timeout`
  // rejects with a `TimeoutError` DOMException, so `deepestCode` finds nothing and the request
  // would have been classified `NETWORK_ERROR` — "run the doctor" — for the one failure whose
  // remedy is the most specific of the six. Added by ARC-07-S02, whose probe sets its own
  // deadline; every other caller that passes a signal gets it as well.
  const aborted = isAbort(err);

  if (aborted || (cause && TIMEOUT.has(cause))) {
    return proxy
      ? { code: 'PROXY_UNREACHABLE', cause, remedy: remedyFor('PROXY_UNREACHABLE') }
      : { code: 'CONNECTION_TIMEOUT', cause, remedy: remedyFor('CONNECTION_TIMEOUT') };
  }

  // The unclassified case keeps the raw code in the text, because "the request failed" with no
  // system code is a sentence nobody can act on — and the registry entry cannot know it.
  return {
    code: 'NETWORK_ERROR',
    cause,
    remedy: cause ? `${remedyFor('NETWORK_ERROR')} (the system code was ${cause})`
      : remedyFor('NETWORK_ERROR'),
  };
}
