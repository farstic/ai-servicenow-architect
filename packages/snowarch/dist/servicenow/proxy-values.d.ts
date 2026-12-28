/**
 * The proxy variables of this process, taken out of a text that another program wrote (ARC-09-C371). One function for git's words, in the
 * engine (tools/snowarch/lib/net-sentences.mjs), and for those of the ServiceNow SDK, in the server. It imports nothing.
 *
 * By the value and not by the shape of an address: `http://joe:Win/ter@proxy:8080` parses as a host and a path, so no expression over the text
 * can tell where the password ends. The variable says it.
 */
type Env = Record<string, string | undefined>;
/** The values that are set, as they stand. */
export declare const proxyValues: (env?: Env) => string[];
/** Everything up to the LAST `@` goes, with a scheme or without. */
export declare const maskProxyValue: (value: string) => string;
/** `text` with the value of each proxy variable masked, wherever it stands. */
export declare const maskProxyValues: (text: string, env?: Env) => string;
export {};
