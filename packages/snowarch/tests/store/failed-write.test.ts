// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C323 — a store that could not be written: what is left behind, and what is said.
 *
 * THE DEFECT, in two parts. `saveStore` writes a temporary file beside the store and renames it. When the write or the fsync failed, the disk was
 * full for example, the temporary file stayed: every saved password, under a name that nobody looks for. And when the rename failed, which on
 * Windows is what happens while another program has the store open, `store restore` said that the store could not be written and named the copy
 * it had just made, as if the store were lost. It was as it had been, and each further try left one more copy of the passwords.
 *
 * The system's calls are made to fail here, because no test can fill a disk or hold a Windows file open on every host.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { EXIT_FAILED } from '../../src/cli/instance.js';
import { runStoreRestore, type StoreIo } from '../../src/cli/store-command.js';
import type { AclTools } from '../../src/store/acl.js';
import { projectStorePath, saveStore } from '../../src/store/index.js';
import type { Store } from '../../src/store/schema.js';
import { STORED_PASSWORD, validStore } from '../helpers/broken-stores.js';
import { removeTempDir, trackTempDir } from '../helpers/server-child.js';

/**
 * Which call fails, and with what. `after` lets the rename happen first: a system that did the work and then reported an error. `held` is how many times
 * the removal of a file whose name holds `file` is refused: a scanner that looks at a file which was just written.
 */
const NOTHING = { write: '', fsync: '', rename: '', after: false, half: false, file: '', held: 0 };
const fails = vi.hoisted(() => ({ write: '', fsync: '', rename: '', after: false, half: false, file: '', held: 0 }));

vi.mock('node:fs', async (original) => {
  const real = await original<typeof import('node:fs')>();
  const refuse = (code: string): never => { throw Object.assign(new Error(`${code}: a sentence of the system, rename '/an/absolute/path'`), { code }); };
  const isFd = (target: unknown): target is number => typeof target === 'number';
  const over = {
    writeSync: ((fd: number, text: string) => {
      if (fails.write) refuse(fails.write);
      return real.writeSync(fd, fails.half ? text.slice(0, text.length / 2) : text);
    }) as typeof real.writeSync,
    writeFileSync: ((target: Parameters<typeof real.writeFileSync>[0], data: string, options?: Parameters<typeof real.writeFileSync>[2]) => {
      if (isFd(target) && fails.write) refuse(fails.write);
      real.writeFileSync(target, data, options);
    }) as typeof real.writeFileSync,
    fsyncSync: ((fd: number) => { if (fails.fsync) refuse(fails.fsync); real.fsyncSync(fd); }) as typeof real.fsyncSync,
    renameSync: ((from: string, to: string) => {
      if (fails.rename && fails.after) real.renameSync(from, to);
      if (fails.rename) refuse(fails.rename);
      real.renameSync(from, to);
    }) as typeof real.renameSync,
    rmSync: ((path: string, options?: Parameters<typeof real.rmSync>[1]) => {
      if (fails.held > 0 && fails.file && String(path).includes(fails.file)) { fails.held -= 1; refuse('EBUSY'); }
      real.rmSync(path, options);
    }) as typeof real.rmSync,
  };
  return { ...real, ...over, default: { ...real, ...over } };
});

const KEYS = ['HOME', 'USERPROFILE', 'APPDATA', 'XDG_CONFIG_HOME', 'CLAUDE_PROJECT_DIR', 'SNOW_STORE'] as const;
let saved: Record<string, string | undefined>;
let base: string;
let store: string;
let said: string;
let complained: string;

const textOf = (label: string): string => {
  const v = validStore() as { instances: Record<string, unknown> };
  return `${JSON.stringify({ ...v, defaultInstance: label, instances: { [label]: v.instances.keep } }, null, 2)}\n`;
};
const folder = (): string[] => readdirSync(join(base, 'checkout', '.local')).sort();
/** What is said of a file that could not be removed. */
const stays = (file: string): string => `A file that may hold the saved passwords could not be removed: delete ${join('.local', file)}`;

beforeEach(() => {
  Object.assign(fails, NOTHING);
  saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
  base = trackTempDir(mkdtempSync(join(tmpdir(), 'snowarch-failed-write-')));
  process.env.HOME = join(base, 'home');
  process.env.USERPROFILE = join(base, 'home');
  process.env.APPDATA = join(base, 'home', 'AppData', 'Roaming');
  process.env.CLAUDE_PROJECT_DIR = join(base, 'checkout');
  store = projectStorePath();
  mkdirSync(join(base, 'checkout', '.local'), { recursive: true, mode: 0o700 });
  writeFileSync(store, textOf('first'), { mode: 0o600 });
  said = '';
  complained = '';
});

afterEach(() => {
  Object.assign(fails, NOTHING);
  for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  removeTempDir(base);
});

describe('ARC-09-C323 — saveStore leaves nothing behind when a write fails', () => {
  for (const [name, set] of [
    ['the write', { write: 'ENOSPC' }], ['the fsync', { fsync: 'EIO' }], ['the rename', { rename: 'EPERM' }],
  ] as const) {
    it(`${name} fails: the error reaches the caller, no temporary file stays, and the store is as it was`, () => {
      Object.assign(fails, set);
      expect(() => saveStore(store, JSON.parse(textOf('second')) as Store)).toThrow(Object.values(set)[0]);
      expect(folder()).toEqual(['instances.json']);
      expect(readFileSync(store, 'utf8')).toBe(textOf('first'));
    });
  }

  it('another program holds the new file for a moment: its removal is tried again, and it is gone', () => {
    Object.assign(fails, { rename: 'EPERM', file: '.tmp-', held: 2 });
    expect(() => saveStore(store, JSON.parse(textOf('second')) as Store)).toThrow('EPERM');
    expect(fails.held).toBe(0);
    expect(folder()).toEqual(['instances.json']);
  });

  it('the new file cannot be removed: it holds the passwords, so the error names it, without the way to the home folder', () => {
    Object.assign(fails, { rename: 'EPERM', file: '.tmp-', held: 100 });
    let thrown: Error & { code?: string } = new Error('nothing was thrown');
    try { saveStore(store, JSON.parse(textOf('second')) as Store); } catch (e) { thrown = e as Error; }
    const [left] = folder().filter((f) => f.includes('.tmp-'));
    expect(left).toBeDefined();
    expect(thrown.message).toBe(`the store could not be written (EPERM). ${stays(left!)}`);
    expect(thrown.code, 'what failed first').toBe('EPERM');
    expect(JSON.stringify(thrown), 'node prints these beside the message').not.toContain(base);
    expect(readFileSync(store, 'utf8')).toBe(textOf('first'));
  });

  it('the system takes a part of the bytes at a time: the whole of the store is written, never a part of it', () => {
    fails.half = true;
    saveStore(store, JSON.parse(textOf('second')) as Store);
    expect(readFileSync(store, 'utf8')).toBe(textOf('second'));
  });
});

describe('ARC-09-C323 — store restore meets a store that cannot be replaced', () => {
  const tools = (platform: NodeJS.Platform): AclTools => ({ platform, userSid: () => 'S-1-5-21-1-2-3-1001',
    read: () => ({ ok: true, exposure: { who: [], read: false } }), lock: () => ({ ok: true }), ensurePrivate: () => ({ state: 'private' }) });
  const restore = (platform: NodeJS.Platform): Promise<number> => {
    const file = join(base, 'instances.json.copy');
    writeFileSync(file, textOf('second'), { mode: 0o600 });
    const io: StoreIo = { write: (t) => { said += t; }, error: (t) => { complained += t; }, ask: async () => '', platform, env: {}, acl: tools(platform) };
    return runStoreRestore([file, '--yes'], io);
  };

  for (const code of ['EPERM', 'EBUSY', 'EACCES']) {
    it(`Windows, ${code}: the store is as it was, another program most likely has it open, and the copy just made is gone again`, async () => {
      fails.rename = code;
      expect(await restore('win32')).toBe(EXIT_FAILED);
      expect(complained).toBe(`store restore: the store could not be written (${code}) and is as it was: most likely another program has it open. `
        + 'Close that program, then run this again\n');
      expect(folder(), 'a copy of the passwords for nothing').toEqual(['instances.json']);
      expect(readFileSync(store, 'utf8')).toBe(textOf('first'));
    });
  }

  it('Windows, a disk that is full, and any failure elsewhere: the store is as it was, and no program is blamed', async () => {
    for (const [platform, set] of [['win32', { write: '', rename: 'ENOSPC' }], ['linux', { write: '', rename: 'EPERM' }]] as const) {
      Object.assign(fails, set);
      complained = '';
      expect(await restore(platform)).toBe(EXIT_FAILED);
      expect(complained).toBe(`store restore: the store could not be written (${set.rename}) and is as it was\n`);
      expect(folder()).toEqual(['instances.json']);
    }
  });

  it('the new file cannot be removed: what happened is said as before, and then the file is named', async () => {
    Object.assign(fails, { rename: 'EPERM', file: '.tmp-', held: 100 });
    expect(await restore('win32')).toBe(EXIT_FAILED);
    const [left, ...more] = folder().filter((f) => f !== 'instances.json');
    expect(more, 'the copy is gone').toEqual([]);
    expect(complained).toBe('store restore: the store could not be written (EPERM) and is as it was: most likely another program has it open. '
      + `Close that program, then run this again. ${stays(left!)}\n`);
  });

  it('the copy cannot be written, and what there is of it cannot be removed: it is named as well', async () => {
    Object.assign(fails, { write: 'ENOSPC', file: '.bak-', held: 100 });
    expect(await restore('linux')).toBe(EXIT_FAILED);
    const [left] = folder().filter((f) => f.includes('.bak-'));
    expect(complained).toBe(`store restore: a copy of the store could not be written beside it (ENOSPC), so nothing was changed. ${stays(left!)}\n`);
    expect(readFileSync(store, 'utf8')).toBe(textOf('first'));
  });

  it('the store is as it was and its copy cannot be removed: the copy is named, so that nobody has to find it', async () => {
    Object.assign(fails, { rename: 'EPERM', file: '.bak-', held: 100 });
    expect(await restore('linux')).toBe(EXIT_FAILED);
    const [kept] = folder().filter((f) => f.includes('.bak-'));
    expect(complained).toBe(`store restore: the store could not be written (EPERM); the store that was there is kept as ${join('.local', kept!)}\n`);
  });

  it('the store is not as it was: the copy stays, and is named', async () => {
    Object.assign(fails, { rename: 'EIO', after: true });
    expect(await restore('linux')).toBe(EXIT_FAILED);
    expect(folder()).toHaveLength(2);
    const [kept] = folder().filter((f) => f.startsWith('instances.json.bak-'));
    expect(complained).toBe(`store restore: the store could not be written (EIO); the store that was there is kept as ${join('.local', kept!)}\n`);
    expect(readFileSync(join(base, 'checkout', '.local', kept!), 'utf8')).toBe(textOf('first'));
  });

  it('nothing the store held and no absolute path is in what is said', async () => {
    fails.rename = 'EPERM';
    await restore('win32');
    expect(said + complained).not.toContain(STORED_PASSWORD);
    expect(complained).not.toContain(base);
    expect(complained).not.toContain('/an/absolute/path');
    expect(existsSync(store)).toBe(true);
  });
});
