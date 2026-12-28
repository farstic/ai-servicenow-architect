// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { describe, expect, it } from 'vitest';

import { detectWindowsSync, isFolder, mountPointReader, mountPointsIn, type ListedEntry } from '../../src/store/cloud-files.js';
import { findCloudSync } from '../../src/store/icloud.js';

/**
 * ARC-09-C386 — a folder that OneDrive manages, on a machine that is described and not there. Windows lists such a folder as a link, and
 * `lstat` calls it a folder; a real link is a link for both. Whether a real OneDrive folder answers like this only a Windows computer with
 * OneDrive shows: GitHub's machines have none.
 */
type Kind = 'folder' | 'placeholder' | 'link';
const entry = (name: string, kind: Kind): ListedEntry => ({ name, isDirectory: () => kind === 'folder', isSymbolicLink: () => kind !== 'folder' });

/** A disk: each folder's full path and what it is. */
const disk = (folders: Record<string, Kind>) => ({
  platform: 'win32' as const,
  realpath: (p: string) => p,
  readdir: (dir: string) => Object.entries(folders).filter(([p]) => p.slice(0, p.lastIndexOf('\\') + 1).replace(/(?<!:)\\$/, '') === dir)
    .map(([p, kind]) => entry(p.slice(p.lastIndexOf('\\') + 1), kind)),
  lstat: (p: string) => entry(p, folders[p] === 'link' ? 'link' : 'folder'),
  mountPoints: () => [] as string[],
});
const LIBRARY = 'C:\\Users\\maria\\Contoso\\Project X - Documents';
const teams = (kind: Kind) => disk({ 'C:\\Users': 'folder', 'C:\\Users\\maria': 'folder', 'C:\\Users\\maria\\Contoso': 'folder',
  [LIBRARY]: kind, [`${LIBRARY}\\AI-Arch`]: kind });

describe('ARC-09-C386 — a folder that a sync program of Windows manages', () => {
  it('is a folder, and a real link is not', () => {
    expect(isFolder(entry('a', 'folder'), 'a', () => { throw new Error('not asked'); })).toBe(true);
    expect(isFolder(entry('a', 'placeholder'), 'a', () => entry('a', 'folder'))).toBe(true);
    expect(isFolder(entry('a', 'link'), 'a', () => entry('a', 'link'))).toBe(false);
    expect(isFolder(entry('a', 'link'), 'a', () => { throw new Error('EPERM'); })).toBe(false);
  });

  it('a library synced from Teams or SharePoint is found by its folders, the topmost named', () => {
    const hit = detectWindowsSync(`${LIBRARY}\\AI-Arch\\.local`, teams('placeholder'));
    expect(hit).toEqual({ provider: 'a synced folder of Windows (unknown provider)', root: LIBRARY });
  });

  it('is found by OneDrive\'s own list when no folder is a placeholder', () => {
    const machine = { ...teams('folder'), mountPoints: () => ['C:\\Users\\maria\\OneDrive - Contoso', LIBRARY.toUpperCase()] };
    expect(detectWindowsSync(`${LIBRARY}\\AI-Arch`, machine)).toEqual({ provider: 'OneDrive', root: LIBRARY.toUpperCase() });
    expect(detectWindowsSync(`${LIBRARY} 2\\AI-Arch`, machine)).toBeNull();
    expect(detectWindowsSync(`${LIBRARY}\\AI-Arch`, { ...machine, mountPoints: null })).toBeNull();
  });

  it('is quiet for plain folders, for a real link, and off Windows', () => {
    expect(detectWindowsSync(`${LIBRARY}\\AI-Arch`, teams('folder'))).toBeNull();
    expect(detectWindowsSync(`${LIBRARY}\\AI-Arch`, teams('link'))).toBeNull();
    expect(detectWindowsSync('/Users/me/work/x', { ...teams('placeholder'), platform: 'darwin' })).toBeNull();
  });

  it('a disk that is mounted into a folder is no cloud: it lies on another volume than the folder it is in', () => {
    const DATA = 'C:\\Data';
    const machine = (dev: number) => ({ ...disk({ [DATA]: 'placeholder', [`${DATA}\\AI-Arch`]: 'folder' }),
      lstat: (p: string) => ({ ...entry(p, 'folder'), dev: p.startsWith(DATA) ? dev : 1 }) });
    expect(detectWindowsSync(`${DATA}\\AI-Arch`, machine(2))).toBeNull();
    expect(detectWindowsSync(`${DATA}\\AI-Arch`, machine(1))?.root).toBe(DATA);
    // A walk still enters it: the product's files can be there.
    expect(isFolder(entry('Data', 'placeholder'), DATA, machine(2).lstat)).toBe(true);
  });

  it('findCloudSync asks it, after the providers a path names', () => {
    expect(findCloudSync(`${LIBRARY}\\AI-Arch`, { env: {}, windows: teams('placeholder') })?.root).toBe(LIBRARY);
    expect(findCloudSync('C:\\Users\\maria\\OneDrive\\AI-Arch', { env: {}, windows: teams('placeholder') })?.provider).toBe('OneDrive');
  });

  it('reads the folders out of reg.exe, called by its full path, and a failure is an empty list', () => {
    const text = `\r\nHKEY_CURRENT_USER\\Software\\SyncEngines\\Providers\\OneDrive\\ab\r\n    MountPoint    REG_SZ    ${LIBRARY}\r\n\r\nEnd of search: 1 match(es) found.\r\n`;
    expect(mountPointsIn(text)).toEqual([LIBRARY]);
    const asked: unknown[] = [];
    const run = ((file: string) => { asked.push(file); return text; }) as never;
    expect(mountPointReader(run, { SystemRoot: 'C:\\Windows' })()).toEqual([LIBRARY]);
    expect(asked).toEqual(['C:\\Windows\\System32\\reg.exe']);
    expect(mountPointReader((() => { throw new Error('exit 1'); }) as never, {})()).toEqual([]);
  });

  it.skipIf(process.platform !== 'win32')('the real reg.exe answers with a list (Windows only: there is no registry elsewhere)', () => {
    expect(Array.isArray(mountPointReader()())).toBe(true);
    expect(detectWindowsSync(process.env.SystemRoot ?? 'C:\\Windows')).toBeNull();
  });
});
