// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C305 — SV-02 asks the same question about a cloud-sync folder as the wizard, the installer and E-34 do. It asked the older
 * one, which reads the path alone, so a store in `~/Documents` with iCloud's "Desktop & Documents Folders" on was healthy here and
 * warned about there. The machine's answers come through `ctx.icloud`, so no case starts `defaults`.
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { svStore } from '../../src/doctor/checks.js';
import { stubProbesFor, type CheckContext } from '../../src/doctor/types.js';
import { saveStore } from '../../src/store/index.js';
import type { Store } from '../../src/store/schema.js';
import { trackTempDir } from '../helpers/server-child.js';

const STORE = {
  version: 1, defaultInstance: 'pdi',
  instances: { pdi: { url: 'https://dev12345.service-now.com', environment: 'pdi', auth: { method: 'basic', username: 'admin', password: 'secret' },
    preset: 'read-only', toolPackage: 'full', maxRecords: 100, prodWriteAck: false } },
} as unknown as Store;

const KEYS = ['SNOW_STORE', 'CLAUDE_PROJECT_DIR'] as const;
let saved: Record<string, string | undefined>;
let home: string;
beforeEach(() => {
  saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
  home = trackTempDir(mkdtempSync(join(tmpdir(), 'sv02-icloud-')));
});
afterEach(() => {
  for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(home, { recursive: true, force: true });
});

const sv02 = async (setting: string | null, folder = 'Documents') => {
  const root = join(home, folder, 'AI-Arch');
  mkdirSync(join(root, '.local'), { recursive: true, mode: 0o700 });
  process.env.CLAUDE_PROJECT_DIR = root;
  saveStore(join(root, '.local', 'instances.json'), STORE);
  const asked: string[] = [];
  const ctx: CheckContext = { noNetwork: true, cwd: root, platform: 'darwin', env: {}, probes: stubProbesFor({ platform: 'darwin', env: {} }),
    fluent: () => ({ installed: false }),
    icloud: { platform: 'darwin', home, euid: 501, read: (key) => { asked.push(key); return setting; } } };
  return { result: await svStore.run(ctx), asked };
};

// The mode of a file is asked on POSIX only; on Windows this rule has no answer by itself, and the fixture has no such permissions.
describe.skipIf(process.platform === 'win32')('ARC-09-C305 — SV-02 and iCloud Drive\'s Desktop and Documents folders', () => {
  it('a store in Documents is a warning that names iCloud Drive and the folder, while the setting is on', async () => {
    const { result, asked } = await sv02('1\n');
    expect(asked).toEqual(['FXICloudDriveDocuments']);
    expect(result.status).toBe('warn');
    expect(result.detail).toMatch(/the store is under iCloud Drive \(.*Documents\)/);
    expect(result.remedy).toBe('move the store outside the synced folder, or use --global');
  });

  it('with the setting off it is ok, and a store elsewhere asks for no setting at all', async () => {
    expect((await sv02(null)).result.status).toBe('ok');
    const elsewhere = await sv02('1\n', 'work');
    expect(elsewhere.result.status).toBe('ok');
    expect(elsewhere.asked).toEqual([]);
  });
});
