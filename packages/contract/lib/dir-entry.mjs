// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C386 — what an entry of a folder listing IS, also in a folder that OneDrive manages.
 *
 * Windows marks every file and folder that OneDrive, Teams or SharePoint has taken over as a "reparse point", and Node's
 * `readdir(…, { withFileTypes: true })` calls every reparse point a link: `isDirectory()` and `isFile()` are both false.
 * `lstat` answers rightly. So "the listing calls it a link, `lstat` calls it a folder" is a cloud placeholder, and a walk
 * enters it as the folder it is. A real link (a junction too) is a link for `lstat` as well, and stays one here.
 *
 * `path` is the entry's full path. `node:` modules only: the session hooks import this before anything is installed.
 * The server's twin is `packages/snowarch/src/store/cloud-files.ts`; one test holds the two to each other.
 */
import { lstatSync } from 'node:fs';

const behind = (entry, path, lstat) => {
  if (!entry.isSymbolicLink?.()) return entry;
  try { return lstat(path); } catch { return entry; }
};

/** Is this entry a folder: a plain one, or a cloud placeholder of one? */
export const isFolder = (entry, path, lstat = lstatSync) => behind(entry, path, lstat).isDirectory();

/** Is this entry a file: a plain one, or a cloud placeholder of one? */
export const isPlainFile = (entry, path, lstat = lstatSync) => behind(entry, path, lstat).isFile();

/** Is this entry a link to something else, and not a cloud placeholder? */
export const isRealLink = (entry, path, lstat = lstatSync) => entry.isSymbolicLink() && behind(entry, path, lstat).isSymbolicLink();
