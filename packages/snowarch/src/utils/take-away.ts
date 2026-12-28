// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * Take a file or a folder away, and say whether it is gone (ARC-09-C323, C391). It never throws.
 *
 * Windows does not remove a file that another program holds open, nor its folder: a scanner looks at what was just written, and git's helpers live on
 * after git was stopped at a time limit. Both let go within moments, so it is tried again, for a second in all. By hand: `rmSync` has a `retryDelay`,
 * but Node 24 cuts it to whole seconds, and 100 ms is no wait at all (measured).
 *
 * A temporary folder that stays is litter, and never the reason why the work it served has failed. The engine imports this from the committed build.
 */
import { rmSync } from 'node:fs';

const TRIES = 5;

/** `folder`: a folder with everything in it. Without it a folder is refused, so that a wrong path to a file cannot empty one. */
export interface TakeAwayOptions { folder?: boolean }

const gone = (path: string, folder: boolean): boolean => {
  try { rmSync(path, { force: true, recursive: folder }); return true; } catch { return false; }
};

export function takeAway(path: string, { folder = false }: TakeAwayOptions = {}): boolean {
  for (let n = 1; ; n += 1) {
    if (gone(path, folder)) return true;
    if (n === TRIES) return false;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, n * 100);
  }
}

/** The same for a server that must not stand still: the first try is made now, the others while it works. A process that ends sooner leaves it. */
export function takeAwayMeanwhile(path: string, { folder = false }: TakeAwayOptions = {}, n = 1): void {
  if (gone(path, folder) || n === TRIES) return;
  setTimeout(() => takeAwayMeanwhile(path, { folder }, n + 1), n * 100).unref();
}
