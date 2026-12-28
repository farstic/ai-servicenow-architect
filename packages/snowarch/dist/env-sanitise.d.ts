/** `proxy.corp.example:8080` with `http://` in front. An address that has a scheme, and one with a space in it, stays as it is. */
export declare const withProxyScheme: (value: string) => string;
/**
 * Exported for the tests, and called once below.
 *
 * Silent by design: an empty variable is not a user error, it is the expected shape of an
 * unset one after `${VAR:-}` expansion, and criterion 5 requires no warning. Returns the names
 * it cleared so a diagnostic can report them without re-deriving the list.
 */
export declare function sanitiseProxyEnv(env?: NodeJS.ProcessEnv): string[];
