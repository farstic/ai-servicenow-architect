/**
 * ARC-09-C305 — A CHECKOUT IN `~/Documents` OR `~/Desktop`, WITH ICLOUD'S "DESKTOP & DOCUMENTS FOLDERS" ON.
 *
 * The path of such a checkout says nothing (`/Users/me/Documents/AI-Arch`), so the named-vendor rules of `detectCloudSync` cannot see it,
 * and `paths.ts` recorded that as a limit. The setting is not in the path; macOS keeps it in the preferences of Finder. So this rule
 * asks the path first and the setting only on a hit, and it never spawns anything for a checkout that is somewhere else:
 *
 *   1. darwin only, and never as root: `defaults` reads the preferences of the account that runs it, and root's are not the user's;
 *   2. the real path of the checkout is inside `<home>/Desktop` or `<home>/Documents`, by whole segments, case ignored. This step is
 *      pure: no process, no file read beyond `realpath`;
 *   3. that folder is a real directory (`lstat`: not a link, not missing). Turning the setting off makes macOS create NEW local folders
 *      of those names, and a folder that someone moved elsewhere and left a link to is managed by who knows what: both are quiet;
 *   4. only then `defaults read com.apple.finder FXICloudDrive<Folder>`, for THAT folder. ON is exactly `1`; anything else, an absent
 *      key (exit 1), an error, a timeout, `true`, is OFF. The keys are not documented by Apple, so a rename degrades to the silence
 *      that was there before this rule, and never to a false warning.
 *
 * Measured on macOS 26.5.2 with the setting on: the three keys `FXICloudDriveDesktop`, `FXICloudDriveDocuments` and
 * `FXICloudDriveEnabled` read `1`; an absent key exits 1; a read costs about 5 ms; `defaults` ignores `HOME` (an empty one still printed
 * `1`), which is why the reader is a seam and no test of the rule reads the real one. NOT measured: the values when the setting is off,
 * macOS before 26, a signed-out account.
 *
 * The cases are not written in the tests: they are `icloudFolders[]` in `tests/fixtures/cloud-sync-paths.json`, the file the engine's
 * E-34 and B01 read as well. `detectCloudSync` is not changed: the named vendors are answered first (`findCloudSync`).
 */
import { execFileSync } from 'node:child_process';
import { type WindowsSyncSeams } from './cloud-files.js';
import { type CloudSyncHit } from './paths.js';
/** The two folders macOS can keep in iCloud Drive under "Desktop & Documents Folders". */
export type IcloudFolder = 'Desktop' | 'Documents';
/** The Finder key that says whether that folder is in iCloud Drive: `FXICloudDriveDesktop`, `FXICloudDriveDocuments`. */
export declare const icloudKey: (folder: IcloudFolder) => string;
/** Everything the rule asks the machine, as functions, so that a case answers without being a Mac. Each defaults to the real one. */
export interface IcloudSeams {
    /** Default: this process's platform. Anything but `darwin` has no such setting. */
    platform?: NodeJS.Platform;
    /** The home folder the two folders are in. Default: the account's. An empty string means there is none, and the rule is quiet. */
    home?: string;
    /** The effective user id; `null` where there is none (Windows). Default: this process's own, asked when the rule runs. */
    euid?: number | null;
    /** The real path of a path; one that is not there is matched as written. */
    realpath?: (p: string) => string;
    /** Is this path a real directory, not a link? */
    isDirectory?: (p: string) => boolean;
    /** The raw answer of `defaults read com.apple.finder <key>`, or `null` when it gave none. */
    read?: (key: string) => string | null;
}
export interface IcloudHit extends CloudSyncHit {
    provider: 'iCloud Drive';
    /** The folder that is in iCloud Drive, in its own spelling. */
    folder: IcloudFolder;
}
/**
 * The reader of the real machine: one key of Finder's preferences, as the raw text `defaults` printed, or `null` when it printed none
 * (an absent key exits 1; no such program, a timeout and any other failure end the same way). No shell, no input, no error text kept.
 */
export declare function finderKeyReader(run?: typeof execFileSync): (key: string) => string | null;
/**
 * Is this checkout in a folder that iCloud Drive copies because of "Desktop & Documents Folders"? The hit names the folder to move it out
 * of (`<home>/Documents`), or `null`. See the top of this file for the order; the reader is called for a folder only after the path is
 * in it and the folder is a real directory, so a run that is not in `Desktop` or `Documents` starts nothing.
 *
 * The two folders are judged one by one: a link in place of `Desktop` does not stop `Documents` from being asked about.
 */
export declare function detectIcloudFolders(absPath: string, seams?: IcloudSeams): IcloudHit | null;
/**
 * Which cloud-sync folder is this path in: what `detectCloudSync` says whenever it says anything (the named vendors, the mounts under
 * `Library/CloudStorage`), and otherwise whether it is in a folder iCloud Drive copies under "Desktop & Documents Folders", or in one that
 * a sync program of Windows manages without its path saying so (ARC-09-C386: a library synced from Teams or SharePoint).
 * This is the question the wizard's gate and the server's start-up line ask; the doctor and the installer ask the engine's twin of it.
 */
export declare function findCloudSync(absPath: string, { env, realpath, icloud, windows }?: {
    env?: NodeJS.ProcessEnv;
    realpath?: (p: string) => string;
    icloud?: IcloudSeams;
    windows?: WindowsSyncSeams;
}): CloudSyncHit | null;
