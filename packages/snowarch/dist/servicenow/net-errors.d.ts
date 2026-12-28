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
export type NetworkErrorCode = 'DNS_FAILURE' | 'TLS_CA_UNTRUSTED' | 'PROXY_UNREACHABLE' | 'CONNECTION_REFUSED' | 'CONNECTION_TIMEOUT' | 'INSTANCE_SENT_WEB_PAGE' | 'NETWORK_ERROR';
export interface NetworkDiagnosis {
    code: NetworkErrorCode;
    /** The underlying system code, e.g. `ENOTFOUND` — kept so a report can be traced back. */
    cause: string | null;
    remedy: string;
}
/**
 * ARC-09-C387 — every name Node gives a certificate it does not trust. THE list: the installer's network check (probe-net.mjs) and its reading
 * of npm's log (npm-failures.mjs) import it from the committed build. Three lists had drifted, and the one without
 * `UNABLE_TO_GET_ISSUER_CERT_LOCALLY`, which is what a gateway gives that sends its certificates without the root, said "are you offline".
 */
export declare const TLS_UNTRUSTED: ReadonlySet<string>;
/** Is this code about a certificate? OpenSSL's other verdicts all begin with `CERT_`. */
export declare const isTlsCode: (code: unknown) => boolean;
/** The codes above, for an error that has been classified already. */
export declare const CLASSIFIED: readonly string[];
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
export declare function maskProxyUrl(raw: string | undefined): string;
/**
 * `maskProxyUrl` for a text of another program (ARC-09-C330): the user part of an address becomes `***`, up to the LAST `@` before the first
 * slash, as an address is read, so a password with an `@` in it goes whole. A name without a password goes too: it can be a token. The
 * doctor has the same expression (tools/snowarch/lib/doctor/redact.mjs). The scheme has a bound, so that a long line costs no time.
 */
export declare const maskProxiesIn: (text: string) => string;
/** Walk `cause` to the deepest system code. undici nests the real reason two levels down. */
/** A request that was aborted — by our own deadline, or by a caller's signal. */
export declare function isAbort(err: unknown): boolean;
/**
 * ARC-09-C332 — whether a failed request surely never left for the instance, so that a change may be sent again. What can also happen on an open connection
 * (a reset, a timeout) counts only when it happened while connecting, and an error that nobody here knows does not count.
 */
export declare function neverLeft(err: unknown): boolean;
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
export declare function fillMeaning(code: string, values?: RemedyValues): string;
export declare function fillRemedy(code: string, values?: RemedyValues): string;
/** The certificate issuer, when the error carried one. Best effort: a hint, not a claim. */
export declare function issuerOf(err: unknown): string | undefined;
export declare function classifyNetworkError(err: unknown, env?: NodeJS.ProcessEnv, { host }?: {
    host?: string;
}): NetworkDiagnosis;
