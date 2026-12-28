export interface StartCandidate {
    label: string;
    /** Whether the loader registers it. */
    loads: boolean;
}
/**
 * The label a new session starts on, from the store's default and its instances in store order; `null` when nothing loads. A default that is not in the
 * store, or does not load, is no default.
 */
export declare function startInstance(defaultInstance: string | null | undefined, entries: readonly StartCandidate[]): string | null;
/** What the loader reads of a store entry to decide whether it loads. */
export interface LoadableEntry {
    url?: string;
    environment: string;
    preset: string;
    flags?: Partial<Record<string, string>>;
    prodWriteAck?: boolean;
}
/**
 * ARC-09-C371 — whether an address holds a user name or a password. No address of an instance has an `@`, and a password with a `/` in it does not parse,
 * so the character decides and not the parser. Such an instance never worked: the fetch library refuses the address, with the address in its message.
 */
export declare const holdsSignIn: (url: string) => boolean;
/** An address for a screen or an answer. */
export declare const shownUrl: (url: string) => string;
/** What the loader says of an address in the store that holds a sign-in. */
export declare const signInRefusal: (label: string) => string;
/** The loader's refusal, asked without building a client: an address that holds no sign-in, and the same three steps `registerClient` takes (expand the preset, apply the dependency rule, check the production posture). `null` when it loads. */
export declare function loadRefusal(label: string, entry: LoadableEntry): string | null;
export declare const entryLoads: (label: string, entry: LoadableEntry) => boolean;
export interface StartsOn {
    label: string;
    environment: string;
}
/** What a new session starts on for a whole store, with the environment a message names it by; `null` when nothing loads or nothing is there. */
export declare function startOfStore(store: {
    defaultInstance?: string | null;
    instances: Readonly<Record<string, LoadableEntry>>;
}): StartsOn | null;
