// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { fetchListAsync } from '../../src/licence/refresh.js';
import { createAclTools } from '../../src/store/acl.js';
import { takeAway, takeAwayMeanwhile } from '../../src/utils/take-away.js';
import { removeTempDir, trackTempDir } from '../helpers/server-child.js';

/** ARC-09-C391 — how many times a removal below `under` is refused, as Windows refuses one while a scanner or git holds a file. */
const held = vi.hoisted(() => ({ times: 0, under: '\0' }));

vi.mock('node:fs', async (original) => {
  const real = await original<typeof import('node:fs')>();
  const rmSync = ((path: string, options?: Parameters<typeof real.rmSync>[1]) => {
    if (held.times > 0 && String(path).includes(held.under)) { held.times -= 1; throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' }); }
    real.rmSync(path, options);
  }) as typeof real.rmSync;
  return { ...real, rmSync, default: { ...real, rmSync } };
});

const dirs: string[] = [];
const folder = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'snowarch-c391-'));
  trackTempDir(dir); dirs.push(dir);
  mkdirSync(join(dir, 'held', 'inner'), { recursive: true });
  writeFileSync(join(dir, 'held', 'inner', 'pack'), 'x');
  return join(dir, 'held');
};
afterEach(async () => { held.times = 0; held.under = '\0'; for (const d of dirs.splice(0)) await removeTempDir(d); });

describe('ARC-09-C391 — a folder that cannot be removed at once is litter, and no error', () => {
  it('is taken away when it is let go, and left when it is not', () => {
    const a = folder();
    Object.assign(held, { times: 2, under: a });
    expect(takeAway(a, { folder: true })).toBe(true);
    expect(existsSync(a)).toBe(false);
    const b = folder();
    Object.assign(held, { times: 99, under: b });
    expect(takeAway(b, { folder: true })).toBe(false);
    expect(existsSync(b)).toBe(true);
  });

  it('empties no folder that was handed over as a file', () => {
    const a = folder();
    expect(takeAway(a)).toBe(false);
    expect(existsSync(join(a, 'inner', 'pack'))).toBe(true);
  });

  it('the server does not wait for it', async () => {
    const a = folder();
    Object.assign(held, { times: 2, under: a });
    takeAwayMeanwhile(a, { folder: true });
    expect(existsSync(a)).toBe(true);
    await vi.waitFor(() => expect(existsSync(a)).toBe(false), { timeout: 5000 });
  });

  it('the permissions of a file are answered although the temporary file stays', () => {
    const dir = folder();
    Object.assign(held, { times: 99, under: 'snowarch-acl-' });
    const acl = createAclTools({ platform: 'win32', tmpdir: dir, env: {}, run: (file) => (file.endsWith('whoami.exe')
      ? { status: 0, stdout: '"pc\\me","S-1-5-21-1-2-3-1001"\r\n', stderr: '' } : { status: 1, stdout: '', stderr: 'refused' }) });
    expect(acl.read(join(dir, 'x')).ok).toBe(false);
  });

  it('the refresh of the licence list answers although its clone stays', async () => {
    Object.assign(held, { times: 99, under: 'snowarch-licences-' });
    const r = await fetchListAsync({ url: join(folder(), 'no-repository'), budgetMs: 20_000, env: process.env });
    expect(r.status).toBe('unreachable');
  });
});
