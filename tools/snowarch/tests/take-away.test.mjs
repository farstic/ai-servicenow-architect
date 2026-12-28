// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C391 — a temporary folder that cannot be removed leaves the answer as it was. The clone of the licence list and the worktree of the upgrade's
 * plan both ended the run with a raw EBUSY, although the work was done.
 *
 * The folder is really held. On Windows by a process that has its current folder in it, which is what git's helpers do after git was stopped; elsewhere
 * by a folder that nobody may write in. Not as root, which may write anywhere.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { planSteps } from '../lib/commands/upgrade.mjs';
import { fetchList } from '../lib/licence/fetch.mjs';
import { loadConfig } from '../lib/config.mjs';
import { tempDir } from './helpers/temp.mjs';

const isWindows = process.platform === 'win32';
const skip = process.getuid?.() === 0 ? 'root may remove a file from a folder that nobody may write in' : false;

/** Holds `dir`, a folder made here, until the test ends. */
function hold(t, dir) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'pack'), 'x');
  if (isWindows) {
    // It says from inside that it stands there, by a file beside the folder: on a busy machine the folder was gone before the process had started.
    const there = join(tempDir('snowarch-c391-there-', t), 'there');
    const child = spawn(process.execPath, ['-e', "require('fs').writeFileSync(process.argv[1], ''); setTimeout(() => {}, 60000)", there], { cwd: dir, stdio: 'ignore' });
    t.after(() => new Promise((done) => { child.on('exit', done); child.kill(); }));
    const end = Date.now() + 30_000;
    while (!existsSync(there) && Date.now() < end) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    assert.ok(existsSync(there), 'the control: the process that holds the folder never started');
  } else {
    chmodSync(dir, 0o500);
    t.after(() => { if (existsSync(dir)) chmodSync(dir, 0o700); });
  }
}

/** The temp folder of the product goes into one of the test's, so that what is left behind goes with it. */
function ownTemp(t) {
  const dir = tempDir('snowarch-c391-', t);
  const names = isWindows ? ['TEMP', 'TMP'] : ['TMPDIR'];
  const was = names.map((n) => process.env[n]);
  names.forEach((n) => { process.env[n] = dir; });
  t.after(() => names.forEach((n, i) => { if (was[i] === undefined) delete process.env[n]; else process.env[n] = was[i]; }));
  return dir;
}

test('ARC-09-C391 — the licence list: git ran out of time and something holds its clone, and the answer is still "unreachable"', { skip }, (t) => {
  ownTemp(t);
  let left = null;
  let asked = [];
  const run = (cmd, args) => {
    if (args.includes('ls-remote')) return { status: 0, stdout: `${'a'.repeat(40)}\trefs/heads/main\n`, stderr: '' };
    asked = args;
    left = args.at(-1);
    hold(t, left);
    return { status: null, stdout: '', stderr: 'the clone was stopped' };
  };
  assert.deepEqual(fetchList({ url: 'https://example.invalid/list.git', run }), { status: 'unreachable', detail: 'the clone was stopped' });
  assert.ok(existsSync(left), 'the control: the folder was held');
  // git ends a transfer that stalls itself: the time limit reaches only the starter on Windows.
  assert.ok(asked.includes('http.lowSpeedLimit=1000') && asked.includes('http.lowSpeedTime=10'));
});

test('ARC-09-C391 — the upgrade: a worktree that cannot be made or removed leaves an estimate, not an error', { skip }, (t) => {
  ownTemp(t);
  const root = tempDir('snowarch-c391-root-', t);
  let left = null;
  const run = (cmd, args) => {
    if (args[0] === 'worktree' && args[1] === 'add') { left = args.at(-2); assert.equal(basename(left), 'at-tag'); hold(t, left); }
    return { status: 1, stdout: '', stderr: '' };
  };
  const plan = planSteps(root, 'v9.2.0', { ctx: { root, config: loadConfig(dirname(dirname(dirname(import.meta.dirname)))) }, state: null, run });
  assert.equal(plan.estimate, true);
  assert.ok(existsSync(left), 'the control: the folder was held');
});
