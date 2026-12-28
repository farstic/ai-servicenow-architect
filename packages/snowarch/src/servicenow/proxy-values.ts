// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * The proxy variables of this process, taken out of a text that another program wrote (ARC-09-C371). One function for git's words, in the
 * engine (tools/snowarch/lib/net-sentences.mjs), and for those of the ServiceNow SDK, in the server. It imports nothing.
 *
 * By the value and not by the shape of an address: `http://joe:Win/ter@proxy:8080` parses as a host and a path, so no expression over the text
 * can tell where the password ends. The variable says it.
 */

/** Every variable that git, curl and npm take a proxy from. */
const PROXY_VARIABLES = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy'];

type Env = Record<string, string | undefined>;

/** The values that are set, as they stand. */
export const proxyValues = (env: Env = process.env): string[] =>
  PROXY_VARIABLES.map((name) => env[name]).filter((value): value is string => Boolean(value));

/** Everything up to the LAST `@` goes, with a scheme or without. */
export const maskProxyValue = (value: string): string =>
  value.replace(/^([a-z][a-z0-9+.-]*:\/\/)?.*@/is, (_whole, scheme?: string) => `${scheme ?? ''}***@`);

/** `text` with the value of each proxy variable masked, wherever it stands. */
export const maskProxyValues = (text: string, env: Env = process.env): string =>
  proxyValues(env).reduce((said, value) => said.split(value).join(maskProxyValue(value)), text);
