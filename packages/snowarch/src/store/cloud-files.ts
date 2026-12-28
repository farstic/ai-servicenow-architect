// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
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
 * A disk or a server's folder that is mounted into a folder gives the same two answers, and nothing in it is synchronised. It lies on another
 * volume than the folder it is in, and a placeholder does not, so `detectWindowsSync` compares the two.
 *
 * NOT measured on a machine with OneDrive: the rules are from what Node and the OneDrive client are known to do. So the wizard warns of a
 * placeholder, and does not stop (`UNKNOWN_WINDOWS_SYNC`).
 */
import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { win32 } from 'node:path';
import { envValue } from '../utils/env-name.js';
import type { CloudSyncHit } from './paths.js';

/** What a folder listing and `lstat` both say of an entry. */
export interface EntryKind { isDirectory(): boolean; isSymbolicLink(): boolean }
export interface ListedEntry extends EntryKind { name: string }
export type Lstat = (path: string) => EntryKind & { dev?: number };

/** The provider of a hit that rests on the placeholder alone. */
export const UNKNOWN_WINDOWS_SYNC = 'a synced folder of Windows (unknown provider)' as const;

/**
 * Is this entry a folder: a plain one, a cloud placeholder of one, or a disk that is mounted there? A real link, and a junction to a folder on a
 * lettered drive, is a link for `lstat` as well: no.
 */
export function isFolder(entry: EntryKind, path: string, lstat: Lstat = lstatSync): boolean {
  return entry.isDirectory() || isCloudPlaceholder(entry, path, lstat);
}

/** The listing calls it a link and `lstat` calls it a folder. */
function isCloudPlaceholder(entry: EntryKind, path: string, lstat: Lstat): boolean {
  if (!entry.isSymbolicLink()) return false;
  try { return lstat(path).isDirectory(); } catch { return false; }
}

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

const ENGINES = 'HKCU\\Software\\SyncEngines\\Providers\\OneDrive';
const REG_TIMEOUT_MS = 2000;

/** The `MountPoint` values in the text of `reg query … /s /v MountPoint`: one per line, the path after the type. */
export const mountPointsIn = (text: string): string[] => text.split(/\r?\n/)
  .map((l) => /^\s+MountPoint\s+REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/.exec(l)?.[1])
  .filter((p): p is string => p !== undefined);

/** The reader of the real machine. No key (OneDrive was never set up), no `reg.exe`, a timeout: an empty list. */
export function mountPointReader(run: typeof execFileSync = execFileSync, env: NodeJS.ProcessEnv = process.env): () => string[] {
  return () => {
    try {
      const reg = win32.join(envValue(env, 'SystemRoot') ?? 'C:\\Windows', 'System32', 'reg.exe');
      const out = run(reg, ['query', ENGINES, '/s', '/v', 'MountPoint'],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: REG_TIMEOUT_MS, windowsHide: true });
      return typeof out === 'string' ? mountPointsIn(out) : [];
    } catch {
      return [];
    }
  };
}

const safeRealpath = (p: string): string => { try { return realpathSync.native(p); } catch { return p; } };

const segmentsOf = (p: string): string[] => p.split(/[\\/]/).filter(Boolean).map((s) => s.toLowerCase());

const within = (inner: string, outer: string): boolean => {
  const [a, b] = [segmentsOf(inner), segmentsOf(outer)];
  return b.length > 0 && b.every((s, i) => a[i] === s);
};

/** Is `path` on another volume than `parent`? What cannot be asked, or gives no volume, is not known to be. */
function mountedHere(path: string, parent: string, lstat: Lstat): boolean {
  try {
    const [own, around] = [lstat(path).dev, lstat(parent).dev];
    return own !== undefined && around !== undefined && own !== around;
  } catch { return false; }
}

/**
 * The synchronised folder of Windows this path is in, or `null`. OneDrive's own list first, because it names the provider and the folder;
 * then the topmost folder on the way down to `absPath` that is a cloud placeholder. A folder that is not there yet, or may not be listed,
 * is passed over: `.local/` may be asked about before it is made.
 */
export function detectWindowsSync(absPath: string, seams: WindowsSyncSeams = {}): CloudSyncHit | null {
  if ((seams.platform ?? process.platform) !== 'win32' || !absPath) return null;
  const realpath = seams.realpath ?? safeRealpath;
  const path = realpath(absPath);

  if (seams.mountPoints !== null) {
    for (const mount of (seams.mountPoints ?? mountPointReader())()) {
      if (within(path, realpath(mount))) return { provider: 'OneDrive', root: mount };
    }
  }

  const readdir = seams.readdir ?? ((dir: string): ListedEntry[] => readdirSync(dir, { withFileTypes: true }));
  const lstat = seams.lstat ?? lstatSync;
  let top: string | null = null;
  for (let at = path, parent = win32.dirname(at); parent !== at; at = parent, parent = win32.dirname(at)) {
    const name = win32.basename(at).toLowerCase();
    let entry: ListedEntry | undefined;
    try { entry = readdir(parent).find((e) => e.name.toLowerCase() === name); } catch { continue; }
    if (entry && isCloudPlaceholder(entry, at, lstat) && !mountedHere(at, parent, lstat)) top = at;
  }
  return top === null ? null : { provider: UNKNOWN_WINDOWS_SYNC, root: top };
}
