// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C392 — a store that another program holds for a moment, and a store that was saved with a byte order mark.
 *
 * THE DEFECT, in two parts. A virus scanner, a backup or OneDrive has the store open for a moment, and Windows refuses the rename of the new file over
 * it. It was tried once: `instance add` ended in a stack trace, and the seven answers and the password were lost. And Windows PowerShell 5.1 writes UTF-8
 * with three bytes before it, which `JSON.parse` refuses: a store that was right was called broken, with the advice to put it aside.
 *
 * THE STORE HOLDS PASSWORDS, so what lies in the folder is looked at in the middle of every try: the old store whole, and one new file, whole and private.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { EXIT_FAILED, EXIT_OK, resumeLines, runAdd, runTest, type AddIo, type ManageDeps } from '../../src/cli/instance.js';
import { runInstance } from '../../src/cli/instance-command.js';
import { cliSpelling } from '../../src/cli/tty.js';
import type { AclTools } from '../../src/store/acl.js';
import { loadStore, saveStore, StoreNotWritten } from '../../src/store/index.js';
import { readDefaultLabel, readDefaultSummary, readStoreSummaries } from '../../src/store/label.js';
import { migrateStore } from '../../src/store/migrations/index.js';
import type { Store } from '../../src/store/schema.js';
import { fakeRest } from '../helpers/fake-rest.js';
import { validStore } from '../helpers/broken-stores.js';
import { removeTempDir, trackTempDir } from '../helpers/server-child.js';

const IS_WINDOWS = process.platform === 'win32';
const PASSWORD = ['pw', 'typed', '5120'].join('-');
const URL_NEW = 'https://dev12345.service-now.com';

/** What the rename answers: `code` for the first `times` tries, and what is looked at in the middle of each. */
const held = vi.hoisted(() => ({ code: '', times: 0, tries: 0, look: (() => {}) as (from: string, to: string) => void }));
vi.mock('node:fs', async (original) => {
  const real = await original<typeof import('node:fs')>();
  const over = {
    renameSync: ((from: string, to: string) => {
      held.tries += 1;
      held.look(from, to);
      if (held.tries <= held.times) throw Object.assign(new Error(`${held.code}: operation not permitted, rename '${from}' -> '${to}'`), { code: held.code });
      real.renameSync(from, to);
    }) as typeof real.renameSync,
  };
  return { ...real, ...over, default: { ...real, ...over } };
});

const storeOf = (label: string): Store => {
  const v = validStore() as { instances: Record<string, unknown> };
  return { ...v, defaultInstance: label, instances: { [label]: v.instances.keep } } as unknown as Store;
};
const textOf = (label: string): string => `${JSON.stringify(storeOf(label), null, 2)}\n`;
const acl = (platform: NodeJS.Platform, locks: Array<{ path: string; bytes: number }> = []): AclTools => ({ platform, userSid: () => 'S-1-5-21-1-2-3-1001',
  read: () => ({ ok: true, exposure: { who: [], read: false } }),
  lock: (path) => { locks.push({ path, bytes: statSync(path).size }); return { ok: true }; },
  ensurePrivate: () => ({ state: 'private' }) });

const KEYS = ['HOME', 'USERPROFILE', 'CLAUDE_PROJECT_DIR', 'SNOW_STORE', 'SNOW_AUDIT_FILE'] as const;
let saved: Record<string, string | undefined>;
let base: string;
let dir: string;
let store: string;

beforeEach(() => {
  saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  base = trackTempDir(mkdtempSync(join(tmpdir(), 'snowarch-held-store-')));
  dir = join(base, '.local');
  mkdirSync(dir, { mode: 0o700 });
  store = join(dir, 'instances.json');
  writeFileSync(store, textOf('first'), { mode: 0o600 });
  process.env.HOME = join(base, 'home');
  process.env.USERPROFILE = join(base, 'home');
  process.env.CLAUDE_PROJECT_DIR = base;
  process.env.SNOW_AUDIT_FILE = join(base, 'audit.jsonl');
  delete process.env.SNOW_STORE;
  Object.assign(held, { code: '', times: 0, tries: 0, look: () => {} });
});
afterEach(() => {
  Object.assign(held, { code: '', times: 0, tries: 0, look: () => {} });
  for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  removeTempDir(base);
});

describe('ARC-09-C392 — a save that is refused for a moment is tried again', () => {
  for (const code of ['EPERM', 'EBUSY', 'EACCES']) {
    it(`Windows, ${code}, three times: saved, and at every try the folder holds the old store whole and one new file, whole and private`, () => {
      const seen: string[][] = [];
      const locks: Array<{ path: string; bytes: number }> = [];
      Object.assign(held, { code, times: 3, look: (from: string, to: string) => {
        seen.push(readdirSync(dir).sort());
        expect(to).toBe(store);
        expect(readFileSync(to, 'utf8'), 'the store in the middle of a save').toBe(textOf('first'));
        expect(readFileSync(from, 'utf8'), 'the new file is whole before it is given the name').toBe(textOf('second'));
        if (!IS_WINDOWS) expect(statSync(from).mode & 0o777).toBe(0o600);
      } });
      saveStore(store, storeOf('second'), { acl: acl('win32', locks) });
      expect(held.tries).toBe(4);
      expect(new Set(seen.map((names) => names.join())).size, 'a second copy of the passwords').toBe(1);
      expect(seen[0]).toHaveLength(2);
      expect(locks.map((l) => l.bytes), 'locked once, while it was empty').toEqual([0]);
      expect(readdirSync(dir)).toEqual(['instances.json']);
      expect(readFileSync(store, 'utf8')).toBe(textOf('second'));
    });
  }

  it('Windows, and it is never let go: five tries, no new file stays, the store is as it was, and the error holds no path', () => {
    Object.assign(held, { code: 'EPERM', times: 100 });
    let thrown: unknown;
    try { saveStore(store, storeOf('second'), { acl: acl('win32') }); } catch (e) { thrown = e; }
    expect(held.tries).toBe(5);
    expect(thrown).toBeInstanceOf(StoreNotWritten);
    const e = thrown as StoreNotWritten;
    expect(e.code).toBe('EPERM');
    expect(e.sentence('win32')).toBe('the store could not be written (EPERM). Most likely another program has it open: a virus scanner, a backup, '
      + 'a program that syncs the folder, or an editor.');
    expect(e.sentence('linux')).toBe('the store could not be written (EPERM).');
    expect(`${e.message}${JSON.stringify(e)}`).not.toContain(base);
    expect(readdirSync(dir)).toEqual(['instances.json']);
    expect(readFileSync(store, 'utf8')).toBe(textOf('first'));
  });

  it('a refusal that waiting does not change is given at once: elsewhere than on Windows, and a full disk there', () => {
    for (const [platform, code] of [['linux', 'EACCES'], ['win32', 'ENOSPC']] as const) {
      Object.assign(held, { code, times: 100, tries: 0 });
      expect(() => saveStore(store, storeOf('second'), { acl: acl(platform) })).toThrow(code);
      expect(held.tries, platform).toBe(1);
    }
  });

  it.skipIf(!IS_WINDOWS)('a real Windows: a program that has the store open without sharing its deletion lets go after a moment, and the save goes through', async () => {
    const quoted = store.replace(/'/g, "''");
    const holder = spawn('powershell.exe', ['-NoProfile', '-Command',
      `$f = [IO.File]::Open('${quoted}', 'Open', 'Read', 'Read'); [Console]::Out.WriteLine('held'); Start-Sleep -Milliseconds 400; $f.Close()`], { stdio: ['ignore', 'pipe', 'inherit'] });
    const ended = new Promise((done) => { holder.on('exit', done); });
    await new Promise<void>((ready, failed) => {
      holder.stdout.on('data', (d: Buffer) => { if (String(d).includes('held')) ready(); });
      holder.on('exit', () => failed(new Error('the holder ended before it held the file')));
    });
    const other = join(dir, 'probe.json');
    writeFileSync(other, '{}');
    expect(() => renameSync(other, store), 'the instrument: one rename is refused').toThrow(/EPERM|EBUSY|EACCES/);
    saveStore(store, storeOf('second'), { acl: acl('win32') });
    expect(readFileSync(store, 'utf8')).toBe(textOf('second'));
    await ended;
  });
});

describe('ARC-09-C392 — a save that fails for good: the command says it, and the answers are not lost', () => {
  const said: string[] = [];
  const io = (): AddIo => ({ ask: async () => '', secret: async () => PASSWORD, write: (t) => { said.push(t); } });
  const answers = { sys_user: { status: 200 }, sys_user_has_role: { status: 200, records: [{ 'role.name': 'admin' }] }, sys_update_set: { status: 200 },
    sys_script_include: { status: 200 }, cmdb_ci: { status: 200 }, sys_atf_test: { status: 200 }, sys_properties: { status: 200, records: [{ sys_id: 'x' }] } };
  const deps = (): ManageDeps => ({ storePath: store, env: {}, platform: 'win32', acl: acl('win32'),
    makeClient: (() => fakeRest(answers)) as unknown as ManageDeps['makeClient'],
    reachability: async () => ({ ok: true as const, status: 200, latencyMs: 1 }) } as ManageDeps);
  beforeEach(() => { said.length = 0; });

  it('instance add: the sentence, then the command with every answer but the password, and exit 1', async () => {
    Object.assign(held, { code: 'EBUSY', times: 100 });
    const r = await runAdd({ label: 'pdi', url: URL_NEW, environment: 'pdi', auth: 'basic', username: 'svc.snowarch', preset: 'pdi-developer', makeDefault: true, yes: true }, io(), deps());
    expect([r.saved, r.exitCode]).toEqual([false, EXIT_FAILED]);
    const text = said.join('');
    expect(text).toContain('the store could not be written (EBUSY). Most likely another program has it open');
    expect(text).toContain('Nothing saved.');
    expect(text).toContain(resumeLines({ label: 'pdi', url: URL_NEW, environment: 'pdi', auth: 'basic', username: 'svc.snowarch', preset: 'pdi-developer', makeDefault: true }));
    expect(text).toContain(' --username svc.snowarch --preset pdi-developer --default\n');
    expect(text).not.toContain(PASSWORD);
    expect(text).not.toContain(base);
    expect(readFileSync(store, 'utf8')).toBe(textOf('first'));
  });

  it('instance test: the instance has answered, so its answer is told, with the reason why it is not kept', async () => {
    Object.assign(held, { code: 'EPERM', times: 100 });
    // No lock tools here: the save asks the machine this runs on, and one refusal is enough elsewhere than on Windows.
    expect(await runTest({ label: 'first' }, io(), deps())).toBe(EXIT_OK);
    const text = said.join('');
    expect(text).toContain('auth: ok');
    expect(text).toContain('The result is not kept: the store could not be written (EPERM).');
    expect(text).not.toContain(base);
  });

  it('the other commands end with the sentence and exit 1, and not with a stack trace', async () => {
    Object.assign(held, { code: 'EPERM', times: 100 });
    expect(await runInstance(['remove', 'first', '--yes', '--confirm-label', 'first'], io())).toBe(EXIT_FAILED);
    expect(said.join('')).toMatch(/the store could not be written \(EPERM\)\..* Nothing saved\. Close that program or wait a moment, then run this again\.\n$/);
    expect(said.join('')).not.toContain(base);
  });
});

describe('ARC-09-C392 — a store that Windows PowerShell 5.1 or an older Notepad saved is read', () => {
  const MARK = Buffer.from([0xEF, 0xBB, 0xBF]);
  it('the loader, the readers of the label and the migration read it as the same store', () => {
    writeFileSync(store, Buffer.concat([MARK, Buffer.from(textOf('first'))]), { mode: 0o600 });
    const loaded = loadStore(store);
    expect('store' in loaded && Object.keys(loaded.store.instances)).toEqual(['first']);
    expect(readDefaultLabel(store)).toEqual({ label: 'first' });
    expect(readDefaultSummary(store)?.label).toBe('first');
    expect(readStoreSummaries(store).map((s) => s.label)).toEqual(['first']);
    expect(migrateStore(store, { cli: cliSpelling() } as Parameters<typeof migrateStore>[1])).toMatchObject({ migrated: false });
  });

  it('a mark is no pardon: text that is not JSON after it is refused as before', () => {
    writeFileSync(store, Buffer.concat([MARK, Buffer.from('{ "version": 1,')]), { mode: 0o600 });
    expect(loadStore(store)).toMatchObject({ error: { code: 'STORE_UNREADABLE', reason: 'not-json' } });
  });
});
