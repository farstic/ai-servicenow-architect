// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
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
import { instanceManager, type LoadReport } from '../servicenow/instances.js';
import { candidateAt, envPath, globalStorePath, maskPath, projectStorePath } from '../store/index.js';
import { getPackageVersion } from '../utils/version.js';
import type { ErrorCodeName } from '../errors/codes.js';
import { ServiceNowError } from '../utils/errors.js';

/** The five tools a session has when nothing is configured. `instance_switch` is NOT among
 *  them: there is nothing to switch to, and offering it would invite an error instead of a
 *  remedy. */
export const CORE_TOOLS_UNCONFIGURED = [
  'snow_core_instances_index',
  'snow_core_instances_reload',
  'snow_core_current_instance_read',
  'snow_core_capabilities_read',
  'snow_core_status_read',
] as const;

export { NO_INSTANCE_MESSAGE } from '../no-instance.js';
import { NO_INSTANCE_MESSAGE } from '../no-instance.js';
import { cliSpelling } from '../cli/tty.js';

/** What to do where instances are configured and none loaded. */
const refusedRemedy = (report: Pick<LoadReport, 'source'>): string => (report.source === 'env-instances'
  ? 'correct the variable where this server gets it, and start the server again'
  : `read the reason in ${cliSpelling()} instance list`);

/**
 * Why an instance tool is refusing, in the words of the ACTUAL reason.
 *
 * ARC-09-S06. "No instance is configured" is true whenever nothing loaded, and for a store whose
 * schema this build does not read it is the least useful true thing that can be said: the user has
 * instances, they are in the file, and the remedy is one command that the generic sentence does not
 * name. A `configError` therefore speaks for itself — its own code, its own message — and only where
 * there is none does the sentence stand that it always had.
 *
 * ARC-09-C323 — a store that cannot be read does so too. Its message has no remedy of its own, because there are
 * several, so it names the command that prints the one for the case.
 *
 * ARC-09-C376 — and so does an instance that is configured and was refused: a pipeline that worked must read why it stopped.
 */
const NAMES_ITS_COMMAND: readonly string[] = ['STORE_SCHEMA_OUTDATED', 'STORE_SCHEMA_NEWER'];
/** A reading does not read the store again, and neither does the refusal of one: this call does. */
const THEN_READ = ' When that is repaired, call snow_core_capabilities_read.';

export function unconfiguredRefusal(report: Pick<LoadReport, 'source' | 'configErrors' | 'notLoaded'>):
{ code: ErrorCodeName; message: string } {
  const own = report.configErrors[0];
  if (!own && report.notLoaded.length > 0) {
    const reasons = report.notLoaded.map((n) => `Instance "${n.label}" is not loaded — ${n.message}`).join('; ');
    const remedy = refusedRemedy(report);
    return { code: report.notLoaded[0]!.code as ErrorCodeName, message: `${reasons}. ${remedy[0]!.toUpperCase()}${remedy.slice(1)}.${report.source === 'env-instances' ? '' : THEN_READ}` };
  }
  if (!own) return { code: 'NO_INSTANCE_CONFIGURED', message: NO_INSTANCE_MESSAGE(cliSpelling()) };
  const more = NAMES_ITS_COMMAND.includes(own.code) ? '' : ` — run ${cliSpelling()} instance list in a terminal: it says what to do`;
  return { code: own.code as ErrorCodeName, message: `${`${own.message}${more}`.replace(/\.$/, '')}.${THEN_READ}` };
}

/** Set by the server so the status tool can report the real number without importing it. */
let advertisedCount: number = CORE_TOOLS_UNCONFIGURED.length;
export function setAdvertisedCount(n: number): void { advertisedCount = n; }
export function getAdvertisedCount(): number { return advertisedCount; }

/** Set by the server; called after a reload changes the advertised set. */
let notifyToolListChanged: (() => void) | null = null;
export function setToolListChangedNotifier(fn: (() => void) | null): void { notifyToolListChanged = fn; }

/**
 * The precedence as a reader needs to see it: the override, then the two file locations. All three, whatever is set: with SNOW_STORE,
 * `resolveStorePath` reports only it, and the other two are still the places that would have been tried.
 *
 * `unreachable` stands beside `exists: false` for a place that could not be looked at, with the system's code (ARC-09-C323).
 */
export function storeCandidates(): Array<{ source: string; path: string | null; exists: boolean; unreachable?: string }> {
  const override = envPath('SNOW_STORE');
  const shown = (source: string, path: string) => ({ source, ...candidateAt(path), path: maskPath(path) });
  return [
    override ? shown('env', override) : { source: 'env', path: null, exists: false },
    shown('project', projectStorePath()),
    shown('global', globalStorePath()),
  ];
}

export function serverStatus(): Record<string, unknown> {
  const report = instanceManager.getReport();
  const configured = instanceManager.loadedCount() > 0;
  return {
    product: 'snowarch',
    version: getPackageVersion(),
    mode: configured ? 'configured' : 'unconfigured',
    store: {
      source: report.source,
      path: report.path,
      // All THREE places, always — including SNOW_STORE when it is unset. `resolveStorePath`
      // reports only the paths it actually probes, which is right for resolution and wrong
      // for a status read: a reader looking at "none of these exist" needs to see the whole
      // precedence, not the part of it that happened to have a path today.
      candidates: storeCandidates(),
    },
    instances: {
      loaded: report.loaded,
      notLoaded: report.notLoaded.map((n) => ({ label: n.label, code: n.code, message: n.message })),
    },
    configErrors: report.configErrors.map((e) => ({ code: e.code, message: e.message })),
    configWarnings: report.warnings,
    toolsAdvertised: advertisedCount,
    node: process.version,
    pid: process.pid,
    uptimeSeconds: Math.round(process.uptime()),
    // ARC-04-S10 introduces the audit writer; until then there is no file to name, and
    // reporting a path that does not exist would be worse than reporting none.
    auditFile: null,
  };
}

/**
 * ARC-09-C375 — whether this process has said on which instance it stands, in an answer to `snow_core_capabilities_read`.
 *
 * A switch lives in the memory of its process. After a restart or a /mcp reconnect the server stands on the store's default, and the
 * "write approved" to a question that was still open went there: to the other client, or to production. So with several instances a new
 * process sends no change until the capabilities have been read once in it. That read comes before every change anyway, and the write
 * question quotes it. With one instance there is nothing to mix up. One that did not load counts too: it can be the one that was meant,
 * and the session then stands on the other.
 */
let standing: 'new' | 'moved' | 'said' = 'new';
/** `moved` (ARC-09-C374): the session's instance went out of the store or has another address, so also where one is left it is not the approved one. */
const toBeSaid = (): boolean => standing === 'moved' || (standing === 'new'
  && instanceManager.loadedCount() + instanceManager.getReport().notLoaded.length > 1);

/** The instances that did not load, each with its code: the one that was meant can be among them. */
function notLoadedSentence(): string {
  const refused = instanceManager.getReport().notLoaded.map((n) => `"${n.label}" (${n.code})`);
  return refused.length === 0 ? '' : ` Not loaded: ${refused.join(', ')}.`;
}

export function assertInstanceConfirmed(): void {
  if (!toBeSaid()) return;
  throw new ServiceNowError(`This server process is new, or its instance is gone, and it stands on "${instanceManager.getCurrentName()}" now. `
    + 'Nothing was sent. An approval that was given before does not hold for it: call snow_core_capabilities_read, and ask the write '
    + 'question again with the instance that it names.' + notLoadedSentence(), 'INSTANCE_NOT_CONFIRMED');
}

let noticeTaken = false;
/** For the first answer that comes from an instance: which one it was, where nothing has said it yet. */
export function takeInstanceNotice(label: string): string | null {
  if (noticeTaken) return null;
  noticeTaken = true;
  return toBeSaid()
    ? `This server process is new, or its instance is gone: this answer comes from instance "${label}".${notLoadedSentence()}` : null;
}

/**
 * ARC-09-C374 — the store, read again before a change: a permission that was taken back in the terminal holds for the next change,
 * whether or not the capabilities were read in between. The tool then runs on what `current()` gives. When the session's instance is
 * gone the reload has moved it to the default already, so the change is refused here and does not go there.
 */
export function readStoreBeforeChange(): void {
  const { changed } = reloadKeepingSession();
  if (!changed) return;
  const what = changed.from === changed.to
    ? `is another one now: ${changed.reason}` : `is not loaded: ${changed.reason.replace(/\.$/, '')}`;
  throw new ServiceNowError(`Instance "${changed.from}", on which this session stood, ${what}. Nothing was sent, and an approval that was `
    + 'given before does not hold any more. '
    + (changed.to === null ? 'No instance is loaded now. When that is repaired, read snow_core_capabilities_read and ask the write question again.'
      : `The session is on "${changed.to}" now: read snow_core_capabilities_read before you ask for a change there.`),
  'INSTANCE_NOT_LOADED');
}

/** ARC-09-C245 — the instance a session was on, when a reload could not keep it there, and why. */
interface InstanceChange { from: string; to: string | null; reason: string }

/**
 * The instance that the session stood on when nothing loaded any more. A store that cannot be read for a moment (a typo, a volume that is not
 * mounted) clears all of them, and the next reload would start on the store's default as if the session had never been anywhere else.
 */
let lost: { label: string; url: string } | null = null;

/**
 * ARC-09-C245 — a reload that keeps the session where it was.
 *
 * `reload()` is `load()`, which puts the session on the store's default instance: right at startup, wrong in the
 * middle of a session. The capabilities read reloaded without coming back, so the §2.0 pre-flight read that comes
 * before every write undid `snow_core_instance_switch` with nothing said, and the write went to the default. Both
 * reads that reload come through here. When the session's instance no longer loads, `changed` names where it was,
 * where it is now and why, instead of the session moving in silence; a label that was not loaded before (the
 * placeholder an unconfigured server holds) is no change. The same label with another address is one: the approved
 * change was meant for the old address.
 */
function reloadKeepingSession(): { report: LoadReport; changed: InstanceChange | null } {
  const stood = instanceManager.getEntry();
  const from = stood ? { label: stood.label, url: stood.url } : lost;
  const report = instanceManager.reload();
  if (!from) return { report, changed: null };
  lost = instanceManager.loadedCount() === 0 ? from : null;

  let reason: string;
  if (report.loaded.includes(from.label)) {
    instanceManager.switch(from.label);
    if (instanceManager.getCurrentUrl() === from.url) return { report, changed: null };
    reason = 'its address in the store is another one now';
  } else {
    const refused = report.notLoaded.find((n) => n.label === from.label) ?? report.configErrors[0];
    reason = refused ? `${refused.code}: ${refused.message}` : 'no longer in the store';
  }
  standing = 'moved';
  noticeTaken = false;
  return { report, changed: { from: from.label, to: lost ? null : instanceManager.getCurrentName(), reason } };
}

export function currentCapabilities(): Record<string, unknown> {
  // ARC-07-C3 — RE-READ THE STORE FIRST. This is the call a session makes to confirm its state
  // after the user says "done" to a credential fix, and it reported the credentials this process
  // read at startup. So `set-credentials` succeeded in the terminal, the confirm said fine, and
  // the retry was a SECOND failed login against an account the AUTHENTICATION_FAILED remedy warns
  // can be locked by repeated failures. A confirm that reports a state the server is no longer in
  // is worse than no confirm: it is the sentence that authorises the retry.
  //
  // The reload is cheap and already exists — `load()` is idempotent and the store is a small 0600
  // file — and `reloadInstances()` is not used here because that one also re-advertises the tool
  // catalogue and notifies the client; this call only needs the credentials to be current. It
  // keeps the session on its instance (ARC-09-C245), and says so when it cannot.
  const { changed } = reloadKeepingSession();
  const moved = changed ? { instanceChanged: changed } : {};
  const report = instanceManager.getReport();
  if (instanceManager.loadedCount() === 0) {
    return {
      instance: null,
      mode: 'unconfigured',
      ...(report.notLoaded.length === 0 ? { remedy: '/snowarch setup-instance' } : {
        remedy: refusedRemedy(report),
        notLoaded: report.notLoaded.map((n) => ({ label: n.label, code: n.code, message: n.message })),
      }),
      storePath: report.path,
      configErrors: report.configErrors.map((e) => ({ code: e.code, message: e.message })),
      ...moved,
    };
  }
  const rt = instanceManager.current();
  standing = 'said';
  // Field by field, deliberately. The runtime holds a constructed client, and a spread here
  // would be one refactor away from carrying the config that built it.
  return {
    instance: rt.label,
    url: rt.url,
    environment: rt.environment,
    preset: rt.preset,
    flags: { ...rt.flags },
    effectiveFlags: { ...rt.effectiveFlags },
    toolPackage: rt.toolPackage,
    maxRecords: rt.maxRecords,
    prodWriteAck: rt.prodWriteAck,
    storePath: report.path,
    configError: report.configErrors[0]
      ? { code: report.configErrors[0].code, message: report.configErrors[0].message }
      : null,
    configWarnings: rt.warnings,
    ...(report.notLoaded.length === 0 ? {} : { notLoaded: report.notLoaded.map((n) => ({ label: n.label, code: n.code })) }),
    ...moved,
  };
}

/**
 * Re-read the store. The path is RE-RESOLVED, not remembered: the common case is a user who
 * ran `./snowarch instance add` in another terminal, so the store often did not exist when
 * the server started.
 *
 * `list_changed` is sent only when the advertised SET changed size (5 ↔ full). Sending it on
 * every reload would make a client re-fetch the catalogue for nothing.
 */
export function reloadInstances(): Record<string, unknown> {
  const before = advertisedCount;

  // Keep the caller where they were if that instance still exists; otherwise the store's
  // own default, which `load()` has already applied, and `changed` says so (ARC-09-C245).
  const { report, changed } = reloadKeepingSession();

  const after = instanceManager.loadedCount() === 0
    ? CORE_TOOLS_UNCONFIGURED.length
    : fullCatalogueSize();
  setAdvertisedCount(after);

  let listChangedSent = false;
  if (before !== after && notifyToolListChanged) {
    notifyToolListChanged();
    listChangedSent = true;
  }

  return {
    action: 'reloaded',
    source: report.source,
    path: report.path,
    loaded: report.loaded,
    notLoaded: report.notLoaded.map((n) => ({ label: n.label, code: n.code, message: n.message })),
    configErrors: report.configErrors.map((e) => ({ code: e.code, message: e.message })),
    configWarnings: report.warnings,
    toolsAdvertised: after,
    listChangedSent,
    ...(changed ? { instanceChanged: changed } : {}),
  };
}

/** Injected by the server to avoid a cycle: tools/index.ts imports this module. */
let fullSize = 0;
export function setFullCatalogueSize(n: number): void { fullSize = n; }
export function fullCatalogueSize(): number { return fullSize; }
