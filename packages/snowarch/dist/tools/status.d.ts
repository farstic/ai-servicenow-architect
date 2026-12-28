/**
 * The three tools that describe the SERVER rather than a ServiceNow instance.
 *
 * They exist because an unconfigured checkout used to show a crashed MCP server: the
 * process called `process.exit(1)` when it found no instance, so the one moment a user most
 * needs the server to explain itself was the moment it was not running (P-21). These need
 * no instance, so they stay callable in that state.
 *
 * Nothing here returns a credential. `snow_core_capabilities_read` in particular is what the
 * ARC-08 doctor diffs against the store, so it names each field explicitly rather than
 * spreading an object that happens to carry an auth block.
 */
import { type LoadReport } from '../servicenow/instances.js';
import type { ErrorCodeName } from '../errors/codes.js';
/** The five tools a session has when nothing is configured. `instance_switch` is NOT among
 *  them: there is nothing to switch to, and offering it would invite an error instead of a
 *  remedy. */
export declare const CORE_TOOLS_UNCONFIGURED: readonly ["snow_core_instances_index", "snow_core_instances_reload", "snow_core_current_instance_read", "snow_core_capabilities_read", "snow_core_status_read"];
export { NO_INSTANCE_MESSAGE } from '../no-instance.js';
/**
 * Why an instance tool is refusing, in the words of the ACTUAL reason.
 *
 * ARC-09-S06. "No instance is configured" is true whenever nothing loaded, and for a store whose
 * schema this build does not read it is the least useful true thing that can be said: the user has
 * instances, they are in the file, and the remedy is one command that the generic sentence does not
 * name. A schema `configError` therefore speaks for itself — its own code, its own message — and
 * everything else keeps the sentence it always had.
 *
 * ARC-09-C323 — a store that cannot be read does so too. Its message has no remedy of its own, because there are
 * several, so it names the command that prints the one for the case.
 *
 * ARC-09-C376 — and so does an instance that is configured and was refused: a pipeline that worked must read why it stopped.
 */
export declare const STORE_ERRORS_THAT_SPEAK: readonly ["STORE_SCHEMA_OUTDATED", "STORE_SCHEMA_NEWER", "STORE_UNREADABLE"];
export declare function unconfiguredRefusal(report: Pick<LoadReport, 'source' | 'configErrors' | 'notLoaded'>): {
    code: ErrorCodeName;
    message: string;
};
export declare function setAdvertisedCount(n: number): void;
export declare function getAdvertisedCount(): number;
export declare function setToolListChangedNotifier(fn: (() => void) | null): void;
/**
 * The precedence as a reader needs to see it: the override, then the two file locations. All three, whatever is set: with SNOW_STORE,
 * `resolveStorePath` reports only it, and the other two are still the places that would have been tried.
 *
 * `unreachable` stands beside `exists: false` for a place that could not be looked at, with the system's code (ARC-09-C323).
 */
export declare function storeCandidates(): Array<{
    source: string;
    path: string | null;
    exists: boolean;
    unreachable?: string;
}>;
export declare function serverStatus(): Record<string, unknown>;
export declare function assertInstanceConfirmed(): void;
/** For the first answer that comes from an instance: which one it was, where nothing has said it yet. */
export declare function takeInstanceNotice(label: string): string | null;
/**
 * ARC-09-C374 — the store, read again before a change: a permission that was taken back in the terminal holds for the next change,
 * whether or not the capabilities were read in between. The tool then runs on what `current()` gives. When the session's instance is
 * gone the reload has moved it to the default already, so the change is refused here and does not go there.
 */
export declare function readStoreBeforeChange(): void;
export declare function currentCapabilities(): Record<string, unknown>;
/**
 * Re-read the store. The path is RE-RESOLVED, not remembered: the common case is a user who
 * ran `./snowarch instance add` in another terminal, so the store often did not exist when
 * the server started.
 *
 * `list_changed` is sent only when the advertised SET changed size (5 ↔ full). Sending it on
 * every reload would make a client re-fetch the catalogue for nothing.
 */
export declare function reloadInstances(): Record<string, unknown>;
export declare function setFullCatalogueSize(n: number): void;
export declare function fullCatalogueSize(): number;
