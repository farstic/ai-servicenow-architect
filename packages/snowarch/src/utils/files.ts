// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * Two things that a file meets on Windows and nowhere else (ARC-09-C392). The engine has the same two in `tools/snowarch/lib/files.mjs`: neither
 * package imports the other's source.
 */
import { renameSync } from 'node:fs';

/** What Windows answers to a rename, or a removal, of a file that another program has open. */
export const IN_USE: ReadonlySet<string> = new Set(['EPERM', 'EBUSY', 'EACCES']);

/** The tries, and the wait after each: a second in all. A scanner that looks at a file which was just written holds it for less. */
export const TRIES = 5;
export const waitAfter = (n: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, n * 100); };

/**
 * Rename over what is there, and try again while another program holds one of the two files. Only the rename is repeated: `from` is whole and is not
 * written again, and `to` is the old file or the new one at every moment. Elsewhere than on Windows a refusal is an answer, and it is given at once.
 */
export function renameOver(from: string, to: string, platform: NodeJS.Platform = process.platform): void {
  for (let n = 1; ; n += 1) {
    try { renameSync(from, to); return; } catch (e) {
      if (platform !== 'win32' || n === TRIES || !IN_USE.has(String((e as NodeJS.ErrnoException).code))) throw e;
    }
    waitAfter(n);
  }
}

/** JSON that a person may have saved: Windows PowerShell 5.1 and an older Notepad put a byte order mark before UTF-8, and `JSON.parse` refuses it. */
export const parseJson = (text: string): unknown => JSON.parse(text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text);
