// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
// ARC-09-C399 — a name that Windows sets is read through `envValue`, in the engine and in the server.
//
// A copy of `process.env` is no longer blind to case. The first case reads the SOURCES, so that the next such read is found where it is written
// and not on a user's computer; the others hold what the helper answers and that its readers take Windows' own spelling.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { cloudSyncProvider } from '../tools/snowarch/lib/cloud-sync.mjs';
import { nativeClaudePath } from '../tools/snowarch/lib/claude-install.mjs';
import { guessShell } from '../tools/snowarch/lib/doctor/prereqs.mjs';
import { envValue } from '../tools/snowarch/lib/env-name.mjs';
import { comSpec } from '../tools/snowarch/lib/spawn-batch.mjs';
import { envValue as serverEnvValue } from '../packages/snowarch/dist/utils/env-name.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The names that Windows or its programs set. The proxy names are not among them: people set those, and they have rules of their own. */
const NAMES = ['PATH', 'PATHEXT', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'SystemRoot', 'SystemDrive', 'windir', 'ProgramFiles', 'ProgramFiles(x86)',
  'ProgramW6432', 'ProgramData', 'ComSpec', 'HOMEDRIVE', 'HOMEPATH', 'TEMP', 'TMP', 'USERNAME', 'USERDOMAIN', 'COMPUTERNAME', 'PSModulePath',
  'OneDrive', 'OneDriveCommercial', 'OneDriveConsumer'];
const any = NAMES.map((n) => n.replace(/[()]/g, '\\$&')).join('|');
/** `env.X`, `ctx.env?.X`, `env['X']`, `inEnv.X`, `(env ?? {}).X`, and `{ X } = env`. `process.env.X` itself is blind to case on Windows, and stays. */
const READS = [
  new RegExp(`(?<!\\bprocess\\.)(?<!\\$)\\b\\w*env(?:\\s*\\?\\?\\s*\\{\\}\\))?(?:\\?\\.|\\.)(?:${any})\\b(?!\\s*=[^=])`, 'i'),
  new RegExp(`(?<!\\bprocess\\.)\\b\\w*env(?:\\s*\\?\\?\\s*\\{\\}\\))?(?:\\?\\.)?\\[\\s*['"\`](?:${any})['"\`]\\s*\\](?!\\s*=[^=])`, 'i'),
  new RegExp(`\\{[^{}]*\\b(?:${any})\\b[^{}]*\\}\\s*=\\s*(?!process\\.env)[\\w.]*env\\b`, 'i'),
];
const readsByName = (line) => !/^\s*(?:\/\/|\/?\*)/.test(line) && READS.some((r) => r.test(line));

test('ARC-09-C399 — no source reads a name of Windows from an environment by itself', () => {
  for (const bad of ['const a = env.PROGRAMFILES;', "env['PROGRAMFILES(X86)']", 'ctx.env.USERPROFILE ?? 0', 'env?.Path', '(ctx.env ?? {}).TEMP', 'const { LOCALAPPDATA } = ctx.env;',
    'inEnv.SystemRoot']) assert.ok(readsByName(bad), `the search does not see: ${bad}`);
  for (const good of ["envValue(env, 'PROGRAMFILES')", 'process.env.PATH', '// env.PATH', 'env.SNOW_STORE', '{ env, path }', '`$env:USERPROFILE`', 'env.HOME']) {
    assert.equal(readsByName(good), false, `the search takes this for a read: ${good}`);
  }
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'tools/snowarch', 'packages/snowarch/src', 'packages/contract', 'scripts'],
    { cwd: ROOT, encoding: 'utf8' }).split('\n').filter((f) => /\.(?:mjs|ts)$/.test(f) && !/(?:^|\/)tests?\//.test(f));
  assert.ok(files.length > 150, `${files.length} files`);
  const found = files.flatMap((file) => readFileSync(join(ROOT, file), 'utf8').split('\n')
    .flatMap((line, i) => (readsByName(line) ? [`${file}:${i + 1}: ${line.trim()}`] : [])));
  assert.deepEqual(found, [], `read these with envValue (tools/snowarch/lib/env-name.mjs):\n${found.join('\n')}`);
});

test('ARC-09-C399 — the helper takes the exact name first, then any case; the server\'s answers the same', () => {
  for (const [env, name, value] of [
    [{ ProgramFiles: 'P' }, 'PROGRAMFILES', 'P'],
    [{ 'ProgramFiles(x86)': 'P86' }, 'PROGRAMFILES(X86)', 'P86'],
    [{ SYSTEMROOT: 'W' }, 'SystemRoot', 'W'],
    [{ Path: 'other', PATH: 'exact' }, 'PATH', 'exact'],
    [{ Path: 'other', PATH: '' }, 'PATH', ''],
    [{ PATH: undefined, Path: 'set' }, 'PATH', 'set'],
    [{ PATHEXT: '.EXE' }, 'PATH', undefined],
    [{}, 'TEMP', undefined],
  ]) for (const read of [envValue, serverEnvValue]) assert.equal(read(env, name), value, `${name} of ${JSON.stringify(env)}`);
});

test('ARC-09-C399 — the readers take the spelling of PowerShell and of Git Bash', () => {
  assert.equal(nativeClaudePath({ env: { UserProfile: 'C:\\Users\\Ana M' }, plat: 'win32' }), 'C:\\Users\\Ana M\\.local\\bin\\claude.exe');
  assert.equal(guessShell({ platform: 'win32', env: { PSMODULEPATH: 'x' } }), 'powershell');
  assert.equal(guessShell({ platform: 'win32', env: { COMSPEC: 'C:\\Windows\\system32\\cmd.exe' } }), 'cmd');
  assert.equal(comSpec({ comspec: 'D:\\cmd.exe' }), 'D:\\cmd.exe');
  assert.equal(cloudSyncProvider('C:\\Data\\Work\\AI-Arch', { env: { ONEDRIVE: 'C:\\Data\\Work' } }), 'OneDrive');
});
