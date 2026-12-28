export type StoreSource = 'env' | 'project' | 'global' | 'none';
export interface StoreCandidate {
    path: string;
    /** A store is there and can be looked at. */
    exists: boolean;
    /** The place cannot be looked at, and the system's code for why (ARC-09-C323); absent when it can. */
    unreachable?: string;
}
export interface StoreResolution {
    path: string | null;
    source: StoreSource;
    candidates: StoreCandidate[];
}
/**
 * The code of a failed system call (`EACCES`) and nothing else of it. The system's own sentence carries the path, unmasked, and a store's
 * path under a home folder names the account (ARC-09-C307).
 */
export declare function errnoName(e: unknown): string;
/** What stands at a path. Three answers, because "the system would not say" is not "nothing". */
export type Standing = {
    state: 'there';
} | {
    state: 'missing';
} | {
    state: 'unreachable';
    errno: string;
};
/**
 * What stands at this path (ARC-09-C323): the one question that the lookup, the loader and the writers ask.
 *
 * THE DEFECT THIS CLOSES. They asked `existsSync`, which says no for a file that is not there and for one the system will not show: a link that
 * points nowhere, a folder this account may not search. A checkout whose own store could not be reached therefore took the GLOBAL store,
 * without a word, and the session loaded another instance than the one the checkout was set up for.
 *
 * `missing` is ENOENT from `lstat`, so that a link is something whatever it points at. One ENOENT is not nothing: a folder on the way that is
 * itself a link to nowhere (a `.local` put on a volume that is not mounted). So the nearest thing on the way up that is there is asked whether
 * it leads anywhere.
 */
export declare function standsAt(path: string): Standing;
/**
 * The file that a write replaces (ARC-09-C323): the path itself, or what the link at it leads to.
 *
 * Somebody who keeps the store on an encrypted volume links `.local/instances.json` to it. A rename over the path put a local file with every password in
 * the place of the link, and the file on the volume stayed as it was. When only the file is gone, its place is still known, and a restore writes there. A
 * link whose folder is away is the system's error, thrown: a store that is not there now is not written anew somewhere else.
 */
export declare function realStorePath(path: string): string;
/**
 * The file that the link at this path names, followed link by link, each from the folder where it really lies; the path itself when it is no link
 * (ARC-09-C323). `realpath` has no answer once that file is gone, and that is when somebody looks for its copies.
 */
export declare function namedByLink(path: string): string;
/** One place of the store, as the lookup and the status tool list it. */
export declare function candidateAt(path: string): StoreCandidate;
/**
 * An environment variable is "set" only when it is present AND non-empty.
 *
 * `.mcp.json` passes `${SNOW_STORE:-}` (01 §5), so an unset variable arrives as an
 * empty string. Treating `""` as a value would resolve the store to the current
 * directory and load whatever happened to be there.
 */
export declare function envPath(name: string): string | undefined;
/**
 * The per-user global store, per OS.
 *
 * `XDG_CONFIG_HOME` is honoured (ARC-07-S07): `01` §7 names `~/.config/snowarch/instances.json`,
 * and on a machine where that variable is set, `~/.config` is not where a user's configuration
 * lives — writing there anyway would put the credential store somewhere they do not look and
 * somewhere their backup rules do not cover. Windows keeps `%APPDATA%` with ARC-04-S02's fallback.
 */
export declare function globalStorePath(): string;
/** The per-checkout store. `CLAUDE_PROJECT_DIR` is set by Claude Code; cwd is the fallback. */
export declare function projectStorePath(): string;
/**
 * The precedence: explicit override, then per-checkout, then global. First existing wins;
 * they are never merged, because a merge makes "which file set this value" unanswerable.
 *
 * `SNOW_STORE` is the exception: it is explicit, so a missing file is an ERROR rather than
 * a reason to try the next candidate. Falling back would mean a typo in the override
 * silently loads a different instance than the one asked for.
 *
 * THE CHECKOUT'S PLACE, WHEN IT CANNOT BE REACHED, IS CHOSEN (ARC-09-C323), and the loader
 * refuses it with the reason: the global store never steps in for a store that is somewhere
 * and cannot be seen. The global place, when it cannot be reached, is not chosen: on a machine
 * whose `~/.config` may not be searched, `instance add` goes on making the checkout's store,
 * and the candidate says why the other place was passed over.
 */
export declare function resolveStorePath({ global }?: {
    global?: boolean;
}): StoreResolution;
/**
 * A path fit for a log line: the home directory becomes `~`, the checkout becomes
 * `<checkout>`. Absolute paths carry the account name, and a log is the one place a
 * username reaches a screen share, a bug report or a support ticket.
 */
/**
 * Is `path` the prefix, or under it? The remainder if so, `null` if not.
 *
 * ARC-08-C23 — BOTH SEPARATORS, and this is the second masker in this product to need it. #229
 * taught `homeValues` in `doctor/json-boundary.mjs` the lesson: on Windows `git rev-parse
 * --show-toplevel` answers with FORWARD slashes, and a HOME or `CLAUDE_PROJECT_DIR` set by a bash
 * shell arrives the same way, so a path under home spelled with `/` is a spelling the product
 * itself produces. `maskPath` compared with the platform separator alone, so on Windows
 * `C:\Users\someone/checkout/.local/instances.json` matched nothing and the account name printed.
 * I fixed the first masker and did not look for a second; the Windows cell found it.
 *
 * Normalised for COMPARISON only — the remainder is returned exactly as it was given, because a
 * remedy or a log line should read the way the caller wrote it. The replacement is 1:1 in length,
 * which is what makes slicing by the original prefix's length correct.
 *
 * ANY CASE on Windows (ARC-09-C397): the folder is `c:\users\ivan` when it was typed so, PowerShell hands it on as it was typed, and the account name
 * stood in the report that is made to be sent.
 *
 * ONE DIRECTION, as in #229: `\` is a legal filename character on POSIX, so the two are treated as
 * interchangeable only where the platform says they are.
 */
export declare function underPrefix(path: string, prefix: string, sepChar?: string): string | null;
export declare function maskPath(p: string, { sepChar }?: {
    sepChar?: string;
}): string;
/**
 * `maskPath` for a text of another program (ARC-09-C330): the home folder becomes `~` wherever it stands in it. Both homes, as there; on Windows
 * either separator and any case, because the program spells the path its own way, and the drive also as Git Bash writes it, `/c`; and in an
 * address (`file://`), where Node percent-encodes a space and a letter outside ASCII. A folder whose name only begins like the home is left alone.
 */
export declare function maskHome(text: string, { sepChar, homes }?: Partial<{
    sepChar: string;
    homes: string[];
}>): string;
/**
 * A file beside the store, as the reader can give it back to a command (ARC-09-C323): from the checkout, `.local/instances.json.bak-…`. The `<checkout>/…` of
 * `maskPath` is for prose: to a shell it is a redirection, and to a command no path. With `/` on every system (ARC-09-C398): each shell of Windows takes it, and
 * Git Bash takes an unquoted backslash away, so the name of a backup came back as `.localinstances.json.bak-…`.
 */
export declare function pathToGiveBack(path: string, { sepChar }?: {
    sepChar?: string;
}): string;
/**
 * A path fit for a REMEDY the reader will paste into a shell: home becomes `~`, which a
 * shell expands, and the checkout is left alone because `<checkout>` is not a path.
 *
 * `maskPath` is for prose and log lines; this is for the text after `Run:`. A remedy that
 * has been prettified into something unrunnable is worse than one that was never offered.
 */
export declare function maskPathForShell(p: string, { sepChar }?: {
    sepChar?: string;
}): string;
/**
 * The whole `Run:` clause for a remedy, phrased so it is BOTH pasteable and free of an
 * absolute path. Which of the three it is depends on where the file actually lives:
 *
 *  - inside the checkout  → a checkout-relative path, with "from the checkout" said out
 *    loud. This is the case `maskPathForShell` alone could not handle: a checkout on a
 *    second volume, under /srv, in a sandbox or on a CI runner is not under HOME, so
 *    there was no `~` to substitute and the absolute path was echoed.
 *  - under HOME           → `~/…`, which a shell expands.
 *  - anywhere else        → as given. The user chose that path explicitly (SNOW_STORE),
 *    and rewriting it would make the remedy point somewhere they did not name.
 */
export declare function shellRemedy(command: string, target: string, { sepChar }?: {
    sepChar?: string;
}): string;
/**
 * `shellRemedy` as a clause inside a sentence (ARC-09-C316): `from the checkout run chmod 600 .local/instances.json`, or
 * `run chmod 600 ~/.config/snowarch/instances.json`. The path is rendered by `shellRemedy`, so it carries no absolute path under a home folder.
 */
export declare function shellClause(command: string, target: string, opts?: {
    sepChar?: string;
}): string;
/**
 * The chmod that gives this account a store it cannot read, as a clause: the file's mode, or the folder's when a folder on the way may not be
 * searched (ARC-09-C323). For that one `chmod 600 .local/instances.json` fails with the same "permission denied" that it is meant to cure.
 */
export declare function accessClause(path: string): string;
/** `someone@corp.example.com` → `s***@corp.example.com`; `admin` → `a***`. Never the whole name. */
export declare function maskUsername(u: string): string;
/**
 * The provider names this repository uses, in the words a user would recognise.
 *
 * `CloudStorage (unknown provider)` is the fifth, and it is not padding: macOS mounts every
 * provider under `~/Library/CloudStorage/<Provider>-<tenant>`, so a mount whose vendor is not in
 * the table is still a synced folder — and saying "synced, and I cannot tell you by whom" is more
 * use than saying nothing. ARC-06-S05's engine module already worded it that way.
 */
export type CloudProvider = 'OneDrive' | 'Dropbox' | 'iCloud Drive' | 'Google Drive' | 'CloudStorage (unknown provider)' | 'a synced folder of Windows (unknown provider)';
export interface CloudSyncHit {
    provider: CloudProvider;
    /** The ancestor directory that matched — the folder to move the checkout OUT of. */
    root: string;
}
/**
 * THE provider list, as data.
 *
 * Three implementations must agree about it — this one, the bootstrap's stdlib re-implementation
 * (ARC-06-S05's `lib/cloud-sync.mjs`, for a checkout that has never run `npm ci`) and the doctor's
 * E-25 (ARC-08-S03). They agree by satisfying ONE fixture,
 * `packages/snowarch/tests/fixtures/cloud-sync-paths.json`, rather than by three tables that look
 * alike today. Order matters: `Mobile Documents` and `com~apple~CloudDocs` are how macOS spells
 * iCloud, and no user calls it either of those.
 */
export declare const CLOUD_SYNC_SEGMENTS: ReadonlyArray<{
    pattern: RegExp;
    provider: CloudProvider;
}>;
/** The Windows variables the OneDrive client sets. Checked BEFORE the name patterns. */
export declare const ONEDRIVE_ENV_ROOTS: readonly ["OneDrive", "OneDriveCommercial", "OneDriveConsumer"];
/**
 * Which cloud provider synchronises this path, and from which folder — or `null`.
 *
 * It matters because 0600 is a LOCAL permission: the sync client runs as the same user, so the
 * mode does not stop the file leaving the machine. The wizard warns and asks (D-04), the doctor
 * reports it, the server logs it.
 *
 * THE ENVIRONMENT ROOTS COME FIRST, and they are the only detector for the case that matters most:
 * enterprise "Known Folder Move" redirects `Documents` and `Desktop` into OneDrive without the word
 * OneDrive appearing anywhere in the path the user sees. `%OneDrive%` still points at it. macOS has
 * no equivalent for a sync client: a `~/Documents` that a client redirected is undetectable here, and
 * that is a documented limit rather than an oversight. iCloud Drive's own "Desktop & Documents
 * Folders" is the exception, and it is not in the path either: `store/icloud.ts` (ARC-09-C305) reads
 * that setting from Finder's preferences, and `findCloudSync` asks it after this function, which is
 * left as it is. A library synced from Teams or SharePoint is outside `%OneDrive%` as well, and
 * `store/cloud-files.ts` (ARC-09-C386) finds it, asked in the same place.
 *
 * Symlinks are resolved first, because a link into a synced folder is a path into a synced folder.
 * A path that does not exist — every path in the unit tests, and any path being planned rather than
 * visited — is matched as given: `realpathSync` throws on those, and refusing to answer would make
 * the check useless exactly where it is cheapest to run.
 */
export declare function detectCloudSync(absPath: string, { env, realpath }?: {
    env?: NodeJS.ProcessEnv;
    realpath?: (p: string) => string;
}): CloudSyncHit | null;
/** ARC-04-S02's boolean, now one question asked of one detector. */
export declare const isUnderCloudSyncFolder: (p: string) => boolean;
