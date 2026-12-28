// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
// ARC-09-C380 — a picture with a network address is not opened by the two Word converters.
//
// Windows signs in to `\\host\share` by itself with the account of the user, so a Markdown file from somebody else, with one such picture in it, sent the
// proof of the password to a stranger's server. The path is judged AS IT IS WRITTEN: a user whose folder lies on a network drive has ordinary pictures.
//
// No case here names a host. A path with two slashes at its start is a file of this machine on macOS and Linux, and `\\?\` before a drive is one on
// Windows, so the picture is there, and a converter that opened it would put it into the document.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDir } from '../tools/snowarch/tests/helpers/temp.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WINDOWS = process.platform === 'win32';
const python = ['python3', 'python'].find((p) => spawnSync(p, ['--version'], { encoding: 'utf8' }).status === 0) ?? null;

/** The first 24 bytes of a PNG of 10 by 10, which is all that the converters read of it. */
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 10, 0, 0, 0, 10]);

/** How many pictures the converter put into the document. */
function pictures(t, program, args, path) {
  const dir = tempDir('snowarch-docx-', t);
  writeFileSync(join(dir, 'a.png'), PNG);
  // A name that holds the backslashes, where they are ordinary characters.
  if (!WINDOWS) writeFileSync(join(dir, '\\\\share\\a.png'), PNG);
  writeFileSync(join(dir, 'a.md'), `![a](${path(dir)})\n`);
  const [src, out] = args;
  const r = spawnSync(program[0], [...program.slice(1), src, join(dir, 'a.md'), out, join(dir, 'a.docx')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return Number(/(\d+) image\(s\)/.exec(r.stdout)?.[1]);
}

const here = (dir) => join(dir, 'a.png');
const NETWORK = WINDOWS
  ? [(dir) => `\\\\?\\${here(dir)}`, (dir) => `//?/${here(dir)}`, (dir) => `\\??\\${here(dir)}`]
  : [(dir) => `/${here(dir)}`, () => '\\\\share\\a.png'];

function cases(t, program, args) {
  assert.equal(pictures(t, program, args, () => 'a.png'), 1, 'a picture beside the file is not embedded, so the case proves nothing');
  assert.equal(pictures(t, program, args, here), 1, 'a picture with a full path is not embedded');
  for (const [i, path] of NETWORK.entries()) assert.equal(pictures(t, program, args, path), 0, `the network form ${i} was opened`);
}

test('ARC-09-C380 — md-to-docx.py does not open a picture with a network address', { skip: python ? false : 'no Python on this machine' }, (t) => {
  cases(t, [python, join(ROOT, 'scripts', 'md-to-docx.py')], ['--src', '--out']);
});

test('ARC-09-C380 — md-to-docx.ps1 does not either', { skip: WINDOWS ? false : 'Windows PowerShell only' }, (t) => {
  cases(t, ['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(ROOT, 'scripts', 'md-to-docx.ps1')], ['-Src', '-Out']);
});

test('ARC-09-C380 — the two converters have the same rule, asked before the path is joined or looked at', () => {
  const rule = String.raw`^([\\/]{2}|\\\?\?)`;
  for (const [file, opens] of [['md-to-docx.py', 'os.path.exists(abs_path)'], ['md-to-docx.ps1', 'Test-Path -LiteralPath $abs']]) {
    const text = readFileSync(join(ROOT, 'scripts', file), 'utf8');
    const at = text.indexOf(rule);
    assert.ok(at > 0, `${file} has no rule for a network address`);
    assert.ok(at < text.indexOf(opens), `${file} looks at the path before the rule`);
  }
});
