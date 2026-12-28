/**
 * ARC-09-C386 — FOLDERS THAT A SYNC PROGRAM OF WINDOWS MANAGES (OneDrive, and what Teams and SharePoint sync through it).
 *
 * Two questions with one cause. Windows marks every file and folder such a program has taken over as a "reparse point", and Node's folder
 * listing calls every reparse point a link, so `isDirectory()` is false for a folder that is one. `lstat` answers rightly. An entry the
 * listing calls a link and `lstat` calls a folder is therefore a CLOUD PLACEHOLDER:
 *
 *   1. a walk must enter it (`isFolder`): the integrity check took the product's own folders for strangers and moved them away;
 *   2. a checkout below one is synchronised (`detectWindowsSync`), also when its path names no provider. A library synced from Teams or
 *      SharePoint lies in `%USERPROFILE%\<organisation>\<site> - <library>`, outside every folder the `%OneDrive%` variables name.
 *
 * The registry is asked as well, because a placeholder is only there with "Files On-Demand" on: OneDrive lists each folder it synchronises
 * as `MountPoint` under `HKCU\Software\SyncEngines\Providers\OneDrive\<id>`, which a normal account may read. `reg.exe` writes in the
 * console's code page, so a folder name outside ASCII may not match there; the listing does not have that limit.
 *
 * NOT measured on a machine with OneDrive: both rules are from what Node and the OneDrive client are known to do.
 */
import { execFileSync } from 'node:child_process';
import type { CloudSyncHit } from './paths.js';
/** What a folder listing and `lstat` both say of an entry. */
export interface EntryKind {
    isDirectory(): boolean;
    isSymbolicLink(): boolean;
}
export interface ListedEntry extends EntryKind {
    name: string;
}
export type Lstat = (path: string) => EntryKind;
/** Is this entry a folder: a plain one, or a cloud placeholder of one? A real link (a junction too) is a link for `lstat` as well: no. */
export declare function isFolder(entry: EntryKind, path: string, lstat?: Lstat): boolean;
/** Everything the rule asks the machine, as functions, so that a case answers without being Windows. Each defaults to the real one. */
export interface WindowsSyncSeams {
    /** Default: this process's platform. Anything but `win32` has no such folders. */
    platform?: NodeJS.Platform;
    realpath?: (p: string) => string;
    readdir?: (dir: string) => ListedEntry[];
    lstat?: Lstat;
    /** The folders OneDrive says it synchronises. `null`: do not ask (a check that may start no process). */
    mountPoints?: (() => string[]) | null;
}
/** The `MountPoint` values in the text of `reg query … /s /v MountPoint`: one per line, the path after the type. */
export declare const mountPointsIn: (text: string) => string[];
/** The reader of the real machine. No key (OneDrive was never set up), no `reg.exe`, a timeout: an empty list. */
export declare function mountPointReader(run?: typeof execFileSync, env?: NodeJS.ProcessEnv): () => string[];
/**
 * The synchronised folder of Windows this path is in, or `null`. OneDrive's own list first, because it names the provider and the folder;
 * then the topmost folder on the way down to `absPath` that is a cloud placeholder. A folder that is not there yet, or may not be listed,
 * is passed over: `.local/` may be asked about before it is made.
 */
export declare function detectWindowsSync(absPath: string, seams?: WindowsSyncSeams): CloudSyncHit | null;
