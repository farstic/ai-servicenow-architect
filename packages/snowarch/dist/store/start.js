// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * Which instance a new session starts on (ARC-09-C308): ONE rule, so that what the server does and what the product says it does cannot differ.
 *
 * The rule is the loader's, from ARC-04-S02: the store's default instance when it is one that loads; otherwise the FIRST instance, in the order the
 * store holds them, that loads; otherwise nothing, and the server starts unconfigured. It was written inside `load()`, and two messages said something
 * else: `instance remove` of the default said the server "will start unconfigured until you run set-default" (true only when no instance is left, and then
 * set-default cannot help), and `instance set-default` said the running server picks the new default up after a reload (a reload keeps an open session
 * where it is, ARC-09-C245). The architect's ruling (2026-11-22): the behaviour stays, the messages say it, and the rule has one home that the loader, the
 * commands and the Mode line of the doctor (C309) all ask.
 *
 * NO ZOD, for the reason `label.ts` gives: the Mode line is built where nothing was installed. This module reads the permission rules only.
 *
 * "Loads" is the loader's refusal: a production instance raised above read-only without the acknowledgement does not load (`checkProdPosture`), and neither does one whose address holds a sign-in. The one
 * way an instance can fail to load that this cannot see is a client that will not build, which a store the schema accepted does not do; the test that holds
 * this module to the loader (`tests/store/start-instance.test.ts`) runs both over every shape of store it can generate.
 */
import { cliSpelling } from '../cli/tty.js';
import { applyDependencyRule, checkProdPosture, expandPreset } from '../utils/permissions.js';
/**
 * The label a new session starts on, from the store's default and its instances in store order; `null` when nothing loads. A default that is not in the
 * store, or does not load, is no default.
 */
export function startInstance(defaultInstance, entries) {
    if (defaultInstance && entries.some((e) => e.label === defaultInstance && e.loads))
        return defaultInstance;
    return entries.find((e) => e.loads)?.label ?? null;
}
/**
 * ARC-09-C371 — whether an address holds a user name or a password. No address of an instance has an `@`, and a password with a `/` in it does not parse,
 * so the character decides and not the parser. Such an instance never worked: the fetch library refuses the address, with the address in its message.
 */
export const holdsSignIn = (url) => url.includes('@');
/** An address for a screen or an answer. */
export const shownUrl = (url) => (holdsSignIn(url) ? '(not shown: it holds a user name or a password)' : url);
/** What the loader says of an address in the store that holds a sign-in. */
export const signInRefusal = (label) => 'its address holds a user name or a password, which does not belong there; save it again with '
    + `${cliSpelling()} instance add ${label} --replace --url https://<host>`;
/** The loader's refusal, asked without building a client: an address that holds no sign-in, and the same three steps `registerClient` takes (expand the preset, apply the dependency rule, check the production posture). `null` when it loads. */
export function loadRefusal(label, entry) {
    if (entry.url !== undefined && holdsSignIn(entry.url))
        return `${signInRefusal(label)} (code URL_HAS_CREDENTIALS)`;
    const declared = expandPreset(entry.preset, entry.flags);
    const { effective } = applyDependencyRule(declared, label);
    const posture = checkProdPosture({
        label, environment: entry.environment, preset: entry.preset, effectiveFlags: effective, prodWriteAck: entry.prodWriteAck === true,
    }, cliSpelling());
    return posture.ok ? null : posture.message ?? 'it does not load';
}
export const entryLoads = (label, entry) => loadRefusal(label, entry) === null;
/** What a new session starts on for a whole store, with the environment a message names it by; `null` when nothing loads or nothing is there. */
export function startOfStore(store) {
    const entries = Object.entries(store.instances).map(([label, entry]) => ({ label, loads: entryLoads(label, entry) }));
    const label = startInstance(store.defaultInstance, entries);
    return label === null ? null : { label, environment: store.instances[label].environment };
}
