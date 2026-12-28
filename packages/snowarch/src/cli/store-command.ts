// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-S06 — `snowarch store migrate | backups | restore`.
 *
 * The one door through which a store's SHAPE changes, and it is a door a person opens. Nothing
 * here runs on load, on start-up, or as a side effect of anything else: the server refuses to
 * start configured against a schema it does not read and names this command, and that refusal is
 * the whole user interface for "your file is from an older build".
 *
 * Principle 10 all the way through — the plan is printed BEFORE anything is written, every line
 * of it is something a reader can check (which versions, which migrations, where the backup goes,
 * and that credentials are untouched), and `n` leaves the tree exactly as it was.
 *
 * Composition like `instance-command.ts`: every path RETURNS a code and only the CLI entry turns
 * one into `process.exit`, so the whole surface is testable twice in one process.
 */
import { readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';

import { cliSpelling, isYesOrEnter, needCli, promptLine, startedByClaude } from './tty.js';
import { EXIT_OK, EXIT_FAILED, EXIT_USAGE, aclNote } from './instance.js';
import type { AclTools } from '../store/acl.js';
import { loadStore, type StoreAclOutcome } from '../store/index.js';
import {
  accessClause, errnoName, maskPath, pathToGiveBack, projectStorePath, realStorePath, resolveStorePath, standsAt, type StoreCandidate, type StoreResolution,
} from '../store/paths.js';
import { storeRefusalLine2 } from '../store/refusal.js';
import { parseStore } from '../store/schema.js';
import { STORE_SUB_COMMANDS, storeSubCommandLines, storeSubCommandList,
  type StoreSubCommand } from './help-tables.js';
import {
  CURRENT_SCHEMA_VERSION, StoreMigrationError, StoreWriteError, listBackups, migrateStore, restoreBackup, storeFiles,
  type Migration,
} from '../store/migrations/index.js';
import { parseJson } from '../utils/files.js';

export interface StoreIo {
  write(text: string): void;
  error(text: string): void;
  ask(prompt: string): Promise<string>;
  /** ARC-09-C316 — `process.platform` when absent. A test says Windows from a mac, as `deps.platform` does for the instance commands. */
  platform?: NodeJS.Platform;
  /** The environment the launcher is spelled for (`cliSpelling` reads a Git Bash shell from it); `process.env` when absent. */
  env?: NodeJS.ProcessEnv;
  /** The Windows lock tools; the real ones for this process when absent, as `deps.acl` of the instance commands (ARC-09-C323). */
  acl?: AclTools;
}

export const defaultStoreIo = (): StoreIo => ({
  write: (text) => { process.stdout.write(text); },
  error: (text) => { process.stderr.write(text); },
  ask: (prompt) => promptLine(prompt, {}),
});

export const NOTHING_CHANGED = 'store: nothing changed';

// ARC-08-C22 — re-exported from the dependency-free table module, where the generator reads them.
export { STORE_SUB_COMMANDS, storeSubCommandList };
export type { StoreSubCommand };

export function storeHelp(): string {
  return [
    `usage: ${cliSpelling()} store <command> [options]`,
    '',
    ...storeSubCommandLines(),
    '',
    '  A migration and a restore write a 0600 backup first; a migration never changes a credential value.',
    '  Backups are never pruned automatically — delete them yourself when you no longer want them.',
    '',
    'exit codes:',
    `  ${EXIT_OK}  done, or nothing to do`,
    `  ${EXIT_FAILED}  refused — a schema from the future, an unreadable file, or a failed migration`,
    `  ${EXIT_USAGE}  usage — an unknown sub-command or a missing argument`,
  ].join('\n');
}

/** Where the store is, or the reason there is nothing to act on. */
/**
 * ARC-07-C31 slice 3 — `cli` REQUIRED: three callers (lines 90, 141 and 163 below), so the narrow
 * rule this row settled applies — a default only where there is literally one caller and the comment
 * names it. `cliSpelling()` comes from `cli/tty.ts`, the SERVER's own definition: the server never
 * imports the engine, so the two share the semantics and not the code.
 */
function storePath(io: StoreIo, cli: string): string | null {
  needCli(cli, 'storePath');
  const res = resolveStorePath();
  if (res.path === null) {
    io.error(`store: no store found — run ${cli} instance add <label> first\n`);
    return null;
  }
  return res.path;
}

/** `[Y/n]`: Enter, `y` and `yes` go on, and anything else is a no (ARC-09-C364): a typed `q` or `cancel` replaced the store with its passwords. */
async function confirm(io: StoreIo, question: string): Promise<boolean> {
  return isYesOrEnter(await io.ask(`${question} [Y/n]`));
}

/**
 * What `store migrate` and `store restore` print when they cannot go on (ARC-09-C316): the error's own first line, as it was (a file that cannot be
 * read now goes through the loader's error, `CODE — message`, where it printed the system's own sentence with the absolute path), and, when it is the
 * STORE that is wrong, a second line that says what to do for that class, from the same words as every other command. A refusal that is about the
 * migration chain, or about a backup that is being restored, has the first line only: moving the store aside would be the wrong advice for it.
 * A copy or a store that could not be WRITTEN has a sentence of its own, after the command's name (ARC-09-C323).
 */
function refusalLines(command: StoreSubCommand, e: unknown, path: string, cli: string, platform: string): string[] {
  if (e instanceof StoreWriteError) return [`store ${command}: ${e.message}`];
  const err = e as StoreMigrationError;
  const code = err.code ?? 'STORE_UNREADABLE';
  const first = err.ofStore && err.reason === 'cannot-read' ? `${code} — ${err.message}` : `${code}: ${err.message}`;
  if (!err.ofStore) return [first];
  return [first, storeRefusalLine2({ code, reason: err.reason, errno: err.errno },
    { shown: maskPath(path), nothing: 'Nothing changed', cli, platform, chmod: accessClause(path), inClaude: startedByClaude() })];
}

/**
 * Windows only: the copy, or the store that was written, could not be made private. No reason to stop, and never silent (ARC-09-C272); for the
 * store, the sentence that `instance add` has for it.
 */
function sayWhatIsOpen(io: StoreIo, path: string, copyOpen: string | undefined, acl: StoreAclOutcome | undefined): void {
  if (copyOpen !== undefined) {
    io.write(`store: its permissions could not be restricted (${copyOpen}), so other accounts on this computer may be able to read it\n`);
  }
  const note = aclNote(acl, io.platform ?? process.platform, io.env ?? process.env, path === projectStorePath());
  if (note) io.write(`${note}\n`);
}

/**
 * `chain` is the same seam `migrateStore` exposes, passed through rather than re-invented.
 *
 * The shipped registry is empty at v1, so without it the plan screen, the `n` path and `--yes`
 * would have no migration to be about and AC 5 would be asserted against a program that took the
 * "nothing to do" branch every time. A test supplying its own chain exercises the real code with
 * a real pending migration; production passes nothing and gets `MIGRATIONS`.
 */
export async function runStoreMigrate(argv: readonly string[], io: StoreIo = defaultStoreIo(),
  chain: { migrations?: readonly Migration[]; current?: number } = {}): Promise<number> {
  // ARC-07-C31 slice 3 — resolved ONCE for this command and threaded into both `migrateStore` calls,
  // so the plan and the applied run cannot render two different shells in one invocation.
  const platform = io.platform ?? process.platform;
  const cli = cliSpelling(platform, io.env ?? process.env);
  const dryRun = argv.includes('--dry-run');
  const yes = argv.includes('--yes');
  const path = storePath(io, cli);
  if (path === null) return EXIT_FAILED;

  const refused = (e: unknown): number => {
    for (const line of refusalLines('migrate', e, path, cli, platform)) io.error(`${line}\n`);
    return EXIT_FAILED;
  };

  let plan;
  try {
    plan = migrateStore(path, { ...chain, dryRun: true, cli });
  } catch (e) {
    // Every refusal this can produce is a NAMED code with a remedy of its own, and printing the
    // code is what lets a user find it in TROUBLESHOOTING. A stack trace here would be the tool
    // telling a person their credential file crashed it.
    return refused(e);
  }

  if (!plan.dryRun && !plan.migrated && plan.from === plan.to) {
    io.write(`store: schema v${plan.from} is current — nothing to do\n`);
    return EXIT_OK;
  }

  io.write([
    `Store schema v${plan.from} → v${plan.to} · ${plan.steps.length} migration`
      + `${plan.steps.length === 1 ? '' : 's'}:`,
    ...plan.steps.map((s) => `  ${s}`),
    `  backup: ${maskPath(realStorePath(path))}.bak-<timestamp> (0600)`,
    '  credentials: untouched',
    '',
  ].join('\n'));

  if (dryRun) {
    io.write('store: --dry-run, nothing was written\n');
    return EXIT_OK;
  }
  if (!yes && !(await confirm(io, 'Proceed?'))) {
    io.write(`${NOTHING_CHANGED}\n`);
    return EXIT_OK;
  }

  try {
    const result = migrateStore(path, { ...chain, ...(io.acl ? { acl: io.acl } : {}), cli });
    io.write(`store: migrated schema v${result.from} → v${result.to}`
      + `${result.backup ? ` (backup ${pathToGiveBack(result.backup)})` : ''}\n`);
    sayWhatIsOpen(io, path, result.backupOpen, result.acl);
    return EXIT_OK;
  } catch (e) {
    return refused(e);
  }
}

/**
 * The places that were looked at until a store was found: the checkout's alone when its store stands, the checkout's and the global one when
 * only the global store does or none (ARC-09-C323). What lies beside these is what `store backups` lists and `store restore` puts back in its
 * own place, so the two commands speak of the same files.
 */
const lookedAt = (res: StoreResolution): StoreCandidate[] =>
  (res.path === null ? res.candidates : res.candidates.slice(0, res.candidates.findIndex((c) => c.path === res.path) + 1));

/** A folder as the system spells it, or null when it is not there: one folder can have several names. */
const realFolder = (dir: string): string | null => { try { return realpathSync.native(dir); } catch { return null; } };

/**
 * The backups of the store at each of these places, with the place. A folder that cannot be read is told to `unread`, and does not hide the others. Two
 * places can be one folder, when `.local` is a link to the folder of the global store: it is read once, under its first name.
 */
function backupsBeside(places: readonly StoreCandidate[], unread: (dir: string, e: unknown) => void = () => {}) {
  const seen = new Set<string>();
  return places.filter((c) => standsAt(dirname(c.path)).state !== 'missing').flatMap(({ path: place }) => storeFiles(place).flatMap((file) => {
    const itself = join(realFolder(dirname(file)) ?? dirname(file), basename(file));
    if (seen.has(itself)) return [];
    seen.add(itself);
    try {
      return listBackups(file).map((b) => ({ ...b, place }));
    } catch (e) {
      unread(dirname(file), e);
      return [];
    }
  }));
}

/** Is a store with this error of the loader one that holds nothing a reader could use? One of another schema is there and is whole. */
const isDamaged = (code: string): boolean => ['STORE_NOT_FOUND', 'STORE_UNREADABLE', 'STORE_SCHEMA_INVALID'].includes(code);

/** Does a store stand here that a reader could still use? One at the wrong mode is, when its content is whole: the loader asks for the mode first and stops. */
function canBeRead(path: string): boolean {
  const loaded = loadStore(path);
  if ('store' in loaded) return true;
  if (loaded.error.code !== 'STORE_PERMISSIONS_TOO_OPEN') return !isDamaged(loaded.error.code);
  try {
    const inside = parseStore(parseJson(readFileSync(path, 'utf8')));
    return 'store' in inside || !isDamaged(inside.error.code);
  } catch {
    return false;
  }
}

/**
 * The backups, newest first: beside the store, and beside each place where one was looked for before it was found. A store that is gone is the
 * moment the backups are for, and the command used to answer it with "run instance add first".
 */
export function runStoreBackups(io: StoreIo = defaultStoreIo()): number {
  const cli = cliSpelling(io.platform ?? process.platform, io.env ?? process.env);
  const res = resolveStorePath();
  let unread = 0;
  const backups = backupsBeside(lookedAt(res), (dir, e) => {
    unread += 1;
    io.error(`store: ${maskPath(dir)} cannot be read (${errnoName(e)}), so its backups are not listed\n`);
  }).sort((a, b) => b.at.getTime() - a.at.getTime());
  if (backups.length === 0) {
    if (unread > 0) return EXIT_FAILED;
    if (res.path === null) return storePath(io, cli) === null ? EXIT_FAILED : EXIT_OK;
    io.write('store: no backups\n');
    return EXIT_OK;
  }
  for (const b of backups) {
    io.write(`${b.at.toISOString()}  ${String(b.size).padStart(7)} B  ${pathToGiveBack(b.path)}\n`);
  }
  const count = `${backups.length} backup${backups.length === 1 ? '' : 's'}`;
  // Beside how many of them is there no store that can be read? Those are the last copies of one, and nobody is told to delete them, whatever stands elsewhere.
  const last = backups.filter((b) => !canBeRead(b.place)).length;
  const beside = last < backups.length ? `${last} of them` : last === 1 ? 'it' : 'them';
  io.write(last > 0
    ? `\n${count} — no store that can be read stands beside ${beside}; ${cli} store restore with a file name puts one back\n`
    : `\n${count} — never pruned automatically; delete the ones you no longer want\n`);
  return EXIT_OK;
}

/**
 * The file that the argument of `store restore` names (ARC-09-C323): a path, as every command takes it, or a name from the list, as `store backups` prints it
 * or the bare file name. The list's names begin with `.local`, which is a path only in the checkout, or with `~`, which PowerShell hands on as it is.
 */
function namedBackup(given: string): { file: string } | { several: string[] } {
  if (standsAt(given).state !== 'missing') return { file: given };
  const all = backupsBeside(lookedAt(resolveStorePath()));
  // Either separator: the name may come from the list of an older release, or have been typed.
  const named = given.split(sep).join('/');
  const same = all.filter((b) => pathToGiveBack(b.path) === named || basename(b.path) === given);
  return same.length > 1 ? { several: same.map((b) => pathToGiveBack(b.path)) } : { file: same[0]?.path ?? given };
}


/**
 * Where `store restore` puts a file (ARC-09-C323): BACK BESIDE ITSELF when it lies by a place that was looked at and has nothing at it; else over
 * the store in use; else, with no store anywhere, in the checkout, where `instance add` would make one. The first rule holds with a global store
 * present as well: a backup of the checkout's lost store is not something to write over the global one.
 */
function restoreTarget(file: string): string {
  const res = resolveStorePath();
  const folder = realFolder(dirname(file));
  const beside = lookedAt(res).find((c) => !c.exists && c.unreachable === undefined && folder !== null && folder === realFolder(dirname(c.path)));
  return beside?.path ?? res.path ?? projectStorePath();
}

/** What `store restore` says before it asks. Exported so that the user guide's screen is held to it, not to a copy of it. */
export const restorePlan = (file: string, size: number | string, path: string, replaces: boolean, copy = 'beside it, as instances.json'): string =>
  `Restore ${file} (${size} B) ${replaces ? 'over' : 'to'} ${path}.\n`
  + `  ${replaces ? `the current store is kept ${copy}.bak-<time>` : 'no store stands there now'}\n`;

/** Where the copy of the store at this path goes, for that sentence: a link's copy lies beside the file that it leads to. */
function copyOf(path: string): string {
  const [, real] = storeFiles(path);
  return real === undefined ? `beside it, as ${basename(path)}` : `as ${maskPath(real)}`;
}

/** What it says when it is done. The copy holds passwords, and people make copies in a hurry: so it says that, and who deletes it. */
export const restoreDone = (version: number, file: string, kept?: string): string =>
  `store: restored schema v${version} from ${file}\n`
  + `${kept === undefined ? '' : `store: the store that was there is kept as ${kept}; it holds its passwords, delete it when you no longer need it\n`}`;

/**
 * ARC-07-C31 slice 3 — the spelling is resolved ONCE at the top of this command and threaded, the
 * shape `runDocs` uses in the engine: a command is the boundary where reading the process is right,
 * and resolving it once means three lines below cannot render three different shells in one run.
 */
export async function runStoreRestore(argv: readonly string[], io: StoreIo = defaultStoreIo()):
Promise<number> {
  const platform = io.platform ?? process.platform;
  const cli = cliSpelling(platform, io.env ?? process.env);
  const given = argv.find((a) => !a.startsWith('--'));
  if (!given) {
    io.error(`store restore: name a backup file (${cli} store backups lists them)\n`);
    return EXIT_USAGE;
  }
  const named = namedBackup(given);
  if ('several' in named) {
    io.error(`store restore: ${given} lies in more than one place, so name the one you mean: ${named.several.join(' or ')}\n`);
    return EXIT_FAILED;
  }
  const { file } = named;
  if (standsAt(file).state === 'missing') {
    io.error(`store restore: ${maskPath(file)} is not there\n`);
    return EXIT_FAILED;
  }
  const path = restoreTarget(file);
  const refused = (e: unknown): number => {
    for (const line of refusalLines('restore', e, path, cli, platform)) io.error(`${line}\n`);
    return EXIT_FAILED;
  };

  // Everything that can refuse is asked first, as `store migrate` does with its plan: a question whose yes is then refused, or a promise to keep
  // a store that cannot be read, is not put to anybody.
  let plan;
  try {
    plan = restoreBackup(path, file, { dryRun: true });
  } catch (e) {
    return refused(e);
  }
  io.write(`${restorePlan(pathToGiveBack(file), plan.size, maskPath(path), plan.replaces, copyOf(path))}\n`);
  if (!argv.includes('--yes') && !(await confirm(io, 'Proceed?'))) {
    io.write(`${NOTHING_CHANGED}\n`);
    return EXIT_OK;
  }
  try {
    const { version, kept, keptOpen, acl } = restoreBackup(path, file, io.acl ? { acl: io.acl } : {});
    io.write(restoreDone(version, pathToGiveBack(file), kept === undefined ? undefined : pathToGiveBack(kept)));
    sayWhatIsOpen(io, path, keptOpen, acl);
    // Restoring a backup can legitimately put an OLDER schema back — that is what a rescue is —
    // so the next step is named rather than left to be discovered on the next server start.
    if (version !== CURRENT_SCHEMA_VERSION) {
      io.write(`store: schema v${version} is not this build's v${CURRENT_SCHEMA_VERSION} — `
        + `run ${cli} store migrate\n`);
    }
    return EXIT_OK;
  } catch (e) {
    return refused(e);
  }
}

export async function runStore(args: readonly string[], io: StoreIo = defaultStoreIo()):
Promise<number> {
  const [name, ...rest] = args;
  if (!name || name === '--help' || name === 'help') {
    io.write(`${storeHelp()}\n`);
    return name ? EXIT_OK : EXIT_USAGE;
  }
  // `store migrate --help` is a request for HELP, not a migration with a flag it does not know.
  // The help is one screen for the three sub-commands, so it is answered here rather than three
  // times — and answered before dispatch, so no sub-command has to remember to.
  if (rest.includes('--help')) {
    io.write(`${storeHelp()}\n`);
    return EXIT_OK;
  }

  switch (name) {
    case 'migrate': return runStoreMigrate(rest, io);   // the shipped chain, always
    case 'backups': return runStoreBackups(io);
    case 'restore': return runStoreRestore(rest, io);
    default:
      // The list comes from the table, so a sub-command added tomorrow is offered here the day it
      // exists rather than the day somebody notices.
      io.error(`store: unknown command "${name}" — ${storeSubCommandList()}\n`);
      return EXIT_USAGE;
  }
}
