// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C323 — a licence that is there and cannot be read is not called missing to the reader, and is still `missing` to every rule.
 *
 * THE DEFECT. The licence is the first thing that every command reads. With the whole `.local` out of reach, on a drive that is not connected for
 * example, `./snowarch instance list` said "licence missing", and its reader went looking for a licence file that they have.
 *
 * ONLY THE TEXT CHANGES. The state stays `missing`: the gate refuses the same commands with the same exit code, a session refuses the same tools, and
 * the `Licence:` line keeps the word that the Architect's own instructions stop at. The reason stands beside it.
 */
import { chmodSync, mkdirSync, rmdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { assertLicensed, initLicence, resetLicenceForTests, takeLicenceNotice } from '../../src/licence/session.js';
import { licenceLine, licenceStatus, readLicenceText, REFUSED } from '../../src/licence/state.js';
import type { ServiceNowError } from '../../src/utils/errors.js';
import { IS_ROOT, IS_WINDOWS } from '../helpers/broken-stores.js';
import { checkout, keysOf, licence, licenceText, pair, removeFixtureDirs } from './fixtures.js';

const primary = pair();
const KEYS = keysOf(primary, pair());
let undo: Array<() => void> = [];

afterEach(() => {
  for (const f of undo) f();
  undo = [];
  resetLicenceForTests();
  removeFixtureDirs();
});

/** A checkout with a licence in force, of which this makes something that cannot be read. */
const STOPS: ReadonlyArray<{ name: string; errno: string; can: boolean; make: (root: string) => void }> = [
  { name: 'a .local that is a link to a drive that is not connected', errno: 'ENOENT', can: true, make: (root) => {
    rmdirSync(join(root, '.local'));
    symlinkSync(join(root, 'not-connected'), join(root, '.local'), 'junction');
  } },
  { name: 'a .local that this account may not search', errno: 'EACCES', can: !IS_WINDOWS && !IS_ROOT, make: (root) => {
    writeFileSync(join(root, '.local', 'licence.json'), licenceText(licence(), primary));
    chmodSync(join(root, '.local'), 0o000);
    undo.push(() => chmodSync(join(root, '.local'), 0o700));
  } },
  { name: 'a licence file that this account may not read', errno: 'EACCES', can: !IS_WINDOWS && !IS_ROOT, make: (root) => {
    writeFileSync(join(root, '.local', 'licence.json'), licenceText(licence(), primary), { mode: 0o000 });
  } },
  { name: 'a folder in the licence\'s place', errno: 'EISDIR', can: !IS_WINDOWS, make: (root) => { mkdirSync(join(root, '.local', 'licence.json')); } },
];

for (const s of STOPS) {
  describe.skipIf(!s.can)(`ARC-09-C323 — the licence cannot be read: ${s.name}${s.can ? '' : ' (skipped: this host cannot make one)'}`, () => {
    it('the state is `missing`, as it was, and the status says why, with the system\'s code and no absolute path', () => {
      const root = checkout();
      s.make(root);
      const got = licenceStatus(root, { keys: KEYS });
      expect(got).toMatchObject({ state: 'missing', enforced: true, signatureValid: false, unreadable: s.errno, reason: `.local/licence.json cannot be read (${s.errno})` });
      expect(REFUSED).toContain(got.state);
      expect(readLicenceText(root)).toBeNull();
      expect(licenceLine(got)).toBe(`Licence: missing · cannot be read (${s.errno})`);
      expect(JSON.stringify(got)).not.toContain(root);
    });

    it('a session refuses with the same code and remedy, says that it cannot be read, and tells it once', () => {
      const root = checkout();
      s.make(root);
      initLicence({ root, keys: KEYS });
      let refused: ServiceNowError | null = null;
      try { assertLicensed(); } catch (e) { refused = e as ServiceNowError; }
      expect(refused?.code).toBe('LICENCE_NOT_VALID');
      expect(refused?.message).toMatch(new RegExp(`^licence cannot be read \\(${s.errno}\\) — no tool runs without a valid licence\\. Run .+ licence check to see why`));
      expect(takeLicenceNotice()).toMatch(new RegExp(`^Licence: missing · cannot be read \\(${s.errno}\\) — the licence file is out of reach\\. Run `));
      expect(takeLicenceNotice()).toBeNull();
    });
  });
}

it('ARC-09-C323 — no licence at all, and a licence in force, are said as before', () => {
  const none = licenceStatus(checkout(), { keys: KEYS });
  expect(none).toMatchObject({ state: 'missing', reason: 'no licence is installed' });
  expect(none).not.toHaveProperty('unreadable');
  expect(licenceLine(none)).toBe('Licence: missing');
  const root = checkout();
  writeFileSync(join(root, '.local', 'licence.json'), licenceText(licence(), primary));
  const ok = licenceStatus(root, { keys: KEYS });
  expect(ok.state).toBe('ok');
  expect(ok).not.toHaveProperty('unreadable');
});
