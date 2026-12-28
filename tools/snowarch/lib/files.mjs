// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * Two things that a file meets on Windows and nowhere else (ARC-09-C392). The server has the same two in `packages/snowarch/src/utils/files.ts`:
 * neither package imports the other's source.
 */
import { renameSync, rmSync } from 'node:fs';

/** What Windows answers to a rename of a file that another program has open. */
const IN_USE = new Set(['EPERM', 'EBUSY', 'EACCES']);
const TRIES = 5;

/**
 * Rename over what is there, and try again for a second while another program, a virus scanner most often, holds one of the two. Only the rename is
 * repeated, so `to` is the old file or the new one at every moment. When it fails for good, `from` is taken away: it is a half-done save, and nobody
 * looks for it. Elsewhere than on Windows a refusal is an answer, and it is given at once. `rename` and `wait` are a test's seams.
 */
export function renameOver(from, to, { platform = process.platform, rename = renameSync,
  wait = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } } = {}) {
  for (let n = 1; ; n += 1) {
    try { rename(from, to); return; } catch (e) {
      if (platform !== 'win32' || n === TRIES || !IN_USE.has(e?.code)) {
        try { rmSync(from, { recursive: true, force: true }); } catch { /* the failure being reported is the first one */ }
        throw e;
      }
    }
    wait(n * 100);
  }
}

/** JSON that a person may have saved: Windows PowerShell 5.1 and an older Notepad put a byte order mark before UTF-8, and `JSON.parse` refuses it. */
export const parseJson = (text) => JSON.parse(text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text);
