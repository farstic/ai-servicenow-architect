// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C392 — a file of `.local` that another program holds for a moment, and a JSON file that was saved with a byte order mark.
 *
 * Every one of these files was renamed into place once, and one refusal, which a virus scanner or OneDrive gives on Windows for the tenth of a second in
 * which it looks at a new file, stopped the install. And of all the readers only the one of the state file took off the mark that Windows PowerShell 5.1
 * writes. `packages/snowarch/tests/store/held-store.test.ts` has the same for the store.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { engineRepoChecks } from '../lib/doctor/checks/engine-repo.mjs';
import { serverEnabled } from '../lib/doctor/index.mjs';
import { parseJson, renameOver } from '../lib/files.mjs';
import { storeVersion } from '../lib/inputs.mjs';
import { checkLicence } from '../lib/licence/core.mjs';
import { storeHostValues } from '../lib/mask-values.mjs';
import { INVALID_JSON, SETTINGS_LOCAL, applyToggles } from '../lib/settings-local.mjs';
import { readInstanceFile } from '../lib/instance-file.mjs';
import { keyPair, licence, licenceText, productKeys } from './helpers/licence.mjs';
import { tempDir } from './helpers/temp.mjs';
import { runById } from '../../../tests/doctor/helpers/tree.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const MARK = String.fromCharCode(0xFEFF);

/** A rename that is refused `times` times, and the waits it was given. */
function refusing(code, times) {
  const seen = { tries: 0, waits: [] };
  return { seen, wait: (ms) => { seen.waits.push(ms); },
    rename: () => { seen.tries += 1; if (seen.tries <= times) throw Object.assign(new Error(`${code}: refused`), { code }); } };
}

test('a rename that Windows refuses for a moment is tried again, for a second in all', (t) => {
  const from = join(tempDir('files-', t), 'new.tmp');
  writeFileSync(from, 'x');
  for (const code of ['EPERM', 'EBUSY', 'EACCES']) {
    const r = refusing(code, 4);
    renameOver(from, 'to', { platform: 'win32', ...r });
    assert.deepEqual(r.seen, { tries: 5, waits: [100, 200, 300, 400] }, code);
  }
  assert.ok(existsSync(from), 'a rename that went through leaves the taking away to the system');
});

test('a rename that stays refused gives the first error, and the half-done file is taken away; a folder too', (t) => {
  const dir = tempDir('files-', t);
  const file = join(dir, 'state.json.tmp-1');
  writeFileSync(file, 'x');
  const r = refusing('EPERM', 99);
  assert.throws(() => renameOver(file, 'to', { platform: 'win32', ...r }), { code: 'EPERM' });
  assert.equal(r.seen.tries, 5);
  const folder = join(dir, 'index.tmp-1');
  mkdirSync(folder);
  writeFileSync(join(folder, 'names'), 'x');
  assert.throws(() => renameOver(folder, 'to', { platform: 'win32', ...refusing('EBUSY', 99) }), { code: 'EBUSY' });
  assert.deepEqual(readdirSync(dir), []);
});

test('a refusal that waiting does not change is given at once', (t) => {
  const from = join(tempDir('files-', t), 'new.tmp');
  for (const [platform, code] of [['linux', 'EACCES'], ['darwin', 'EPERM'], ['win32', 'ENOSPC']]) {
    writeFileSync(from, 'x');
    const r = refusing(code, 99);
    assert.throws(() => renameOver(from, 'to', { platform, ...r }), { code });
    assert.equal(r.seen.tries, 1, platform);
  }
});

test('no file of the engine is renamed into place without the second try', () => {
  // `renameSync` in the product is this module's; whoever writes a new file of `.local` gets the tries by using it.
  const files = execFileSync('git', ['ls-files', 'tools/snowarch/lib', 'tools/snowarch/hooks'], { cwd: REPO, encoding: 'utf8' }).split('\n').filter((f) => f.endsWith('.mjs'));
  assert.ok(files.length > 50);
  assert.deepEqual(files.filter((f) => existsSync(join(REPO, f)) && /\brenameSync\b/.test(readFileSync(join(REPO, f), 'utf8'))), ['tools/snowarch/lib/files.mjs']);
});

test('nor of the server, but for the audit trail: it is rotated during a tool call, which may not stand still for a second', () => {
  const files = execFileSync('git', ['ls-files', 'packages/snowarch/src'], { cwd: REPO, encoding: 'utf8' }).split('\n').filter((f) => f.endsWith('.ts'));
  assert.ok(files.length > 50);
  const code = (f) => readFileSync(join(REPO, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.deepEqual(files.filter((f) => existsSync(join(REPO, f)) && /\brenameSync\b/.test(code(f))),
    ['packages/snowarch/src/audit/writer.ts', 'packages/snowarch/src/utils/files.ts']);
});

test('JSON with a byte order mark is read by every reader of a file that a person may write', async (t) => {
  assert.deepEqual(parseJson(`${MARK}{"a":1}`), { a: 1 });
  assert.throws(() => parseJson(`${MARK}${MARK}{}`), SyntaxError, 'one mark, and no more');
  const root = tempDir('files-mark-', t);
  mkdirSync(join(root, '.local'));
  mkdirSync(join(root, '.claude'));

  // The store: its version, and the hosts that a report masks. A store that could not be read masked nothing.
  const store = join(root, '.local', 'instances.json');
  writeFileSync(store, `${MARK}${JSON.stringify({ version: 1, instances: { acme: { url: 'https://dev12345.service-now.com' } } })}`);
  assert.equal(storeVersion(root), '1');
  assert.deepEqual([storeHostValues(store).read, storeHostValues(store).hosts], [true, ['dev12345.service-now.com']]);

  // The doctor's readers of the same file: the Mode line, the hook (E-08), a password in the wrong place (E-09), the toggles (E-10).
  const config = { mcp: { serverKey: 'servicenow' } };
  writeFileSync(join(root, SETTINGS_LOCAL), `${MARK}${JSON.stringify({ disabledMcpjsonServers: ['servicenow'], env: { SERVICENOW_PASSWORD: ['not', 'one'].join('-') } })}`);
  writeFileSync(join(root, '.mcp.json'), '{}');
  writeFileSync(join(root, '.claude', 'settings.json'), `${MARK}{ "env": { "MCP_TIMEOUT": "1" } }`);
  assert.equal(serverEnabled(root, config), false);
  const ask = (id) => runById(engineRepoChecks(), id, { root, config, env: {}, platform: process.platform, exec: () => ({ found: false, ok: false, stdout: '', stderr: '' }) });
  assert.equal((await ask('E-08')).status, 'ok', 'settings.json was not read');
  assert.match((await ask('E-09')).detail, /settings\.local\.json: key .*SERVICENOW_PASSWORD/);
  assert.doesNotMatch((await ask('E-10')).detail, /valid JSON/);

  // The settings: what the user has in them stays.
  writeFileSync(join(root, SETTINGS_LOCAL), `${MARK}{ "model": "x" }`);
  const applied = applyToggles({ root, mode: 'design-only', nodePresent: true, serverKey: 'servicenow', check: () => true });
  assert.notEqual(applied.reason, INVALID_JSON);
  assert.equal(JSON.parse(readFileSync(join(root, SETTINGS_LOCAL), 'utf8')).model, 'x');

  // The licence: signed over what it says, so the mark changes nothing.
  const primary = keyPair();
  const keys = productKeys(primary, keyPair());
  const now = new Date('2026-10-10T12:00:00Z');
  const text = licenceText(licence(), primary);
  assert.equal(checkLicence(`${MARK}${text}`, { keys, now }).state, checkLicence(text, { keys, now }).state);
  assert.notEqual(checkLicence(text, { keys, now }).state, 'invalid');

  // The file for `--instance-file`: refused for what it lacks, no longer for the mark.
  const file = join(tempDir('files-if-', t), 'pdi.json');
  writeFileSync(file, `${MARK}{ "version": 1 }`);
  if (process.platform !== 'win32') chmodSync(file, 0o600);
  const r = await readInstanceFile(file, { root, contract: {}, gitRun: () => ({ status: 128, stdout: '' }) });
  assert.match(r.reason, /it has no "instances" object/);
});
