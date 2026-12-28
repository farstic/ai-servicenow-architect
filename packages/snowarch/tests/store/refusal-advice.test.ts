// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C316 — THE SECOND LINE OF A STORE REFUSAL, CLASS BY CLASS.
 *
 * A command that will not go on over a store that is there and does not load prints two lines. The first is the loader's own sentence (and
 * its code); the second says what to do for THAT class. ARC-09-C307 gave `instance add` and the import one remedy for two problems that have
 * nothing in common: a file that is not JSON, and a file this account cannot read. A backup is the fix for the first and no fix at all for the
 * second, and the schema errors said only "left as it is". The words here are the architect's (2026-12-19), written out in
 * `helpers/refusal-words.ts` and not derived from the function under test.
 *
 * What the product offers is the whole basis of a remedy, so each one is held to it: `store migrate`, `store restore` and the installer's `--instance-file` are the only things that write a
 * backup (`instances.json.bak-<stamp>`), so "restore a backup" is conditional on one being listed; `chmod 600` is the product's own permission
 * command and is never printed on Windows, which has none; and a read that failed for a reason that is not permissions (a folder at the
 * path, a link that points nowhere) is not given a chmod, which would do harm. A link that points nowhere is a store on a drive that is not
 * connected, more often than not, so nobody is told to start an empty one in its place (ARC-09-C323).
 */
import { describe, expect, it } from 'vitest';
import { storeRefusalLine2, storeRefusalWords, type StoreRefusalInput } from '../../src/store/refusal.js';
import type { StoreError } from '../../src/store/schema.js';
import { cliSpelling } from '../../src/cli/tty.js';
import { refusalWords, type Nothing } from '../helpers/refusal-words.js';

const CLI = cliSpelling();
const SHOWN = '<checkout>/.local/instances.json';
const CHMOD = 'from the checkout run chmod 600 .local/instances.json';
const W = refusalWords(CLI, SHOWN, CHMOD);

const line2 = (error: StoreRefusalInput, nothing: Nothing = 'Nothing saved', platform = 'linux'): string =>
  storeRefusalLine2(error, { shown: SHOWN, nothing, cli: CLI, platform, chmod: CHMOD });

const NOTHINGS: readonly Nothing[] = ['Nothing saved', 'Nothing imported', 'Nothing changed', 'Nothing listed'];

describe('ARC-09-C316 — the second line of a store refusal, class by class', () => {
  it('STORE_UNREADABLE, not JSON: restore a backup only if one is listed (store migrate, store restore and --instance-file write them), else move the file aside and add the instances again', () => {
    for (const n of NOTHINGS) {
      expect(line2({ code: 'STORE_UNREADABLE', reason: 'not-json' }, n)).toBe(W.notJson(n));
      expect(line2({ code: 'STORE_UNREADABLE', reason: 'not-json' }, n, 'win32')).toBe(W.notJson(n));
    }
  });

  it('STORE_UNREADABLE, this account cannot read it (EACCES, EPERM), on macOS and Linux: the chmod, and a backup is not the fix', () => {
    for (const platform of ['linux', 'darwin']) for (const errno of ['EACCES', 'EPERM']) {
      for (const n of NOTHINGS) expect(line2({ code: 'STORE_UNREADABLE', reason: 'cannot-read', errno }, n, platform), `${platform} ${errno}`).toBe(W.cannotRead(n));
    }
    // a caller that says only "cannot read" (it predates the errno) is told the permissions remedy, which is what a read that fails nearly always is
    expect(line2({ code: 'STORE_UNREADABLE', reason: 'cannot-read' })).toBe(W.cannotRead('Nothing saved'));
  });

  it('...and on Windows the same class is told to give this account read access, and no command that is not Windows\'s', () => {
    for (const errno of ['EACCES', 'EPERM']) {
      for (const n of NOTHINGS) {
        const said = line2({ code: 'STORE_UNREADABLE', reason: 'cannot-read', errno }, n, 'win32');
        expect(said, errno).toBe(W.cannotReadWindows(n));
        expect(said, errno).not.toMatch(/chmod|chown|\bsudo\b/);
      }
    }
  });

  it('ARC-09-C323 — STORE_UNREADABLE with ENOENT, a link to a place that is not there now: connect the drive or repair the link, and never an empty store', () => {
    for (const platform of ['linux', 'darwin', 'win32']) for (const n of NOTHINGS) {
      const said = line2({ code: 'STORE_UNREADABLE', reason: 'cannot-read', errno: 'ENOENT' }, n, platform);
      expect(said, platform).toBe(W.linkToNowhere(n));
      expect(said, platform).not.toMatch(/chmod|chown|\bsudo\b|empty store|instance add|\bmove\b/);
    }
  });

  it('STORE_UNREADABLE, a read that failed for another reason that is not permissions (a folder at the path): no chmod, on any platform', () => {
    for (const platform of ['linux', 'darwin', 'win32']) for (const errno of ['EISDIR', 'ENOTDIR', 'ELOOP', 'EIO']) {
      const said = line2({ code: 'STORE_UNREADABLE', reason: 'cannot-read', errno }, 'Nothing saved', platform);
      expect(said, `${platform} ${errno}`).toBe(W.cannotReadOther('Nothing saved', errno));
      expect(said, `${platform} ${errno}`).not.toMatch(/chmod|chown|\bsudo\b/);
    }
  });

  it('STORE_SCHEMA_INVALID: correct the field the first line names, restore a backup if one is listed, or move the file aside and add the instances again', () => {
    for (const n of NOTHINGS) expect(line2({ code: 'STORE_SCHEMA_INVALID' }, n)).toBe(W.invalid(n));
  });

  it('STORE_PERMISSIONS_TOO_OPEN: the first line holds the chmod, as it did; the second says to run it and run this again', () => {
    for (const n of NOTHINGS) expect(line2({ code: 'STORE_PERMISSIONS_TOO_OPEN' }, n)).toBe(W.tooOpen(n));
  });

  it('STORE_SCHEMA_NEWER: upgrade snowarch, then run this again; never "correct the field"', () => {
    for (const n of NOTHINGS) expect(line2({ code: 'STORE_SCHEMA_NEWER' }, n)).toBe(W.newer(n));
    expect(line2({ code: 'STORE_SCHEMA_NEWER' })).not.toMatch(/correct it|field/);
  });

  it('STORE_SCHEMA_OUTDATED: store migrate, which keeps a backup, then run this again', () => {
    for (const n of NOTHINGS) expect(line2({ code: 'STORE_SCHEMA_OUTDATED' }, n)).toBe(W.outdated(n));
  });

  it('store migrate meeting a store it has no migration for: restore a backup if one is listed, or move the file aside and add the instances again', () => {
    expect(line2({ code: 'STORE_SCHEMA_OUTDATED', reason: 'no-migration' }, 'Nothing changed')).toBe(W.noMigration('Nothing changed'));
  });

  it('a code this build does not know: the generic line, which is what it has always said', () => {
    for (const n of NOTHINGS) expect(line2({ code: 'SOMETHING_ELSE' }, n)).toBe(W.unknown(n));
  });

  it('the line begins with the command\'s own word for "it did not do what it was for", whatever the class', () => {
    for (const code of ['STORE_UNREADABLE', 'STORE_SCHEMA_INVALID', 'STORE_PERMISSIONS_TOO_OPEN', 'STORE_SCHEMA_NEWER', 'STORE_SCHEMA_OUTDATED']) {
      for (const n of NOTHINGS) expect(line2({ code }, n).startsWith(`${n}: `), `${code} ${n}`).toBe(true);
    }
  });

  it('nothing the file held and no absolute path is in any of them (the line is built from a masked path, the launcher and fixed words)', () => {
    for (const code of ['STORE_UNREADABLE', 'STORE_SCHEMA_INVALID', 'STORE_PERMISSIONS_TOO_OPEN', 'STORE_SCHEMA_NEWER', 'STORE_SCHEMA_OUTDATED']) {
      for (const reason of [undefined, 'not-json', 'cannot-read'] as const) {
        expect(line2({ code, ...(reason ? { reason } : {}) }), `${code} ${reason}`).not.toMatch(/\/Users\/|\/home\/|[A-Z]:\\/);
      }
    }
  });
});

/**
 * THE RULE, WITH A NAME. Every error the loader can answer, but "not found" (which is not a refusal: nothing is there, and a new store is
 * right), has words that say what to do. `Record<..., StoreRefusalInput[]>` is keyed by the loader's own union: a code added to it without
 * an entry here is a type error in `npm run type-check`, and a code with an entry and no words fails the test below. A new error cannot
 * reach a person with its first line alone because nobody remembered the second.
 */
const EVERY_ERROR_OF_THE_LOADER: Record<Exclude<StoreError['code'], 'STORE_NOT_FOUND'>, StoreRefusalInput[]> = {
  STORE_UNREADABLE: [
    { code: 'STORE_UNREADABLE', reason: 'not-json' },
    { code: 'STORE_UNREADABLE', reason: 'cannot-read', errno: 'EACCES' },
    { code: 'STORE_UNREADABLE', reason: 'cannot-read', errno: 'EISDIR' },
    { code: 'STORE_UNREADABLE', reason: 'cannot-read', errno: 'ENOENT' },
  ],
  STORE_SCHEMA_INVALID: [{ code: 'STORE_SCHEMA_INVALID' }],
  STORE_SCHEMA_OUTDATED: [{ code: 'STORE_SCHEMA_OUTDATED' }, { code: 'STORE_SCHEMA_OUTDATED', reason: 'no-migration' }],
  STORE_SCHEMA_NEWER: [{ code: 'STORE_SCHEMA_NEWER' }],
  STORE_PERMISSIONS_TOO_OPEN: [{ code: 'STORE_PERMISSIONS_TOO_OPEN' }],
};

describe('ARC-09-C316 — no error of the store\'s loader reaches a person with its first line alone', () => {
  it('every error the loader can answer has a second line that says what to do, on every platform', () => {
    for (const [code, inputs] of Object.entries(EVERY_ERROR_OF_THE_LOADER)) {
      expect(inputs.length, code).toBeGreaterThan(0);
      for (const input of inputs) for (const platform of ['linux', 'darwin', 'win32']) for (const n of NOTHINGS) {
        const said = line2(input, n, platform);
        const label = `${code} ${JSON.stringify(input)} ${platform} ${n}`;
        expect(said, label).not.toBe(W.unknown(n));                                     // more than "left as it is"
        expect(said, label).toMatch(/\b(Run|run|restore|move|give|correct|look)\b/);    // and an instruction in it
        if (platform === 'win32') expect(said, label).not.toMatch(/chmod|chown|\bsudo\b/);
      }
    }
  });
});

describe('ARC-09-C372 — a store that a command started by Claude Code may not open', () => {
  const refused = { code: 'STORE_UNREADABLE', reason: 'cannot-read', errno: 'EPERM' } as const;
  const options = { shown: SHOWN, nothing: 'Nothing listed' as const, cli: CLI, chmod: CHMOD, inClaude: true };

  it('is told to run in the terminal of the user first: a sandbox refuses what the file itself allows', () => {
    for (const platform of ['linux', 'darwin', 'win32']) {
      const said = storeRefusalLine2(refused, { ...options, platform });
      expect(said).toMatch(/^Nothing listed: .*its sandbox may keep the file closed: run the command in your own terminal\./);
      expect(said).not.toContain('chmod');
      expect(storeRefusalWords(refused.code, CLI, 'store.json', { ...refused, platform, inClaude: true, again: 'run it again' }).remedy)
        .toMatch(/^run it in your own terminal/);
    }
  });

  it('and another fault of the store has the words that it always had', () => {
    const other = { code: 'STORE_UNREADABLE', reason: 'not-json' } as const;
    expect(storeRefusalLine2(other, { ...options, platform: 'linux' })).toBe(W.notJson('Nothing listed'));
  });
});
