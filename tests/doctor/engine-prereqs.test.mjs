// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
// ARC-08-S02 — E-00…E-04. Every probe is INJECTED: no test here spawns `claude`, `git` or `npm`.
//
// The machine running the tests is not the machine being diagnosed, and a test that shelled out
// would assert whatever this laptop happens to have installed — passing here and failing on a CI
// cell for a reason that says nothing about the check. So `exec` is a parameter, and the Windows
// branches are provable from a POSIX machine by naming the platform.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';

import { makeExec } from '../../tools/snowarch/lib/steps/B00.mjs';
import { TIMED_OUT } from '../../tools/snowarch/lib/probe-net.mjs';
import { StateError } from '../../tools/snowarch/lib/state.mjs';
import { capabilityPacks, DRAWIO_CANDIDATES, drawioCandidates, enginePrereqChecks, recordedMode,
  SOFFICE_CANDIDATES } from '../../tools/snowarch/lib/doctor/checks/engine-prereqs.mjs';
import { contextFor, greenTree, runById } from './helpers/tree.mjs';
import { spellings } from '../../tools/snowarch/lib/text.mjs';

/** ARC-07-C37 — any valid spelling: this case is about the THROW, not the rendering. */
const SPELL = spellings();

const checks = enginePrereqChecks();

/** An `exec` that answers from a table, and records what it was asked. */
const execFrom = (table, asked = []) => Object.assign((name, args) => {
  asked.push([name, ...args].join(' '));
  const answer = table[[name, ...args].join(' ')] ?? table[name];
  if (answer === undefined) return { found: false, ok: false, stdout: '', stderr: '' };
  return { found: true, ok: answer.ok !== false, stdout: answer.stdout ?? '', stderr: answer.stderr ?? '' };
}, { asked });

const ctx = (root, over = {}) => contextFor(root, over);

test('E-00 reports the version and the login when Claude Code answers both', async (t) => {
  const root = greenTree(t);
  const exec = execFrom({
    'claude --version': { stdout: '2.9.0 (Claude Code)' },
    'claude --help': { stdout: 'Commands:\n  auth   manage authentication' },
    'claude auth status': { stdout: 'Logged in' },
  });
  const r = await runById(checks, 'E-00', ctx(root, { exec }));
  assert.equal(r.status, 'ok');
  assert.match(r.detail, /login: ok/);
});

test('E-00 fails a Claude Code below the configured floor, quoting the floor', async (t) => {
  const root = greenTree(t);
  const exec = execFrom({ 'claude --version': { stdout: '1.0.0' } });
  const r = await runById(checks, 'E-00', ctx(root, { exec }));
  assert.equal(r.status, 'fail');
  const floor = ctx(root).config.floors.claudeCode;
  assert.match(r.detail, new RegExp(floor.replace(/\./g, '\\.')));
});

test('E-00 says "not verified" rather than guessing when the CLI has no auth sub-command', async (t) => {
  const root = greenTree(t);
  const exec = execFrom({
    'claude --version': { stdout: '2.9.0' },
    'claude --help': { stdout: 'Commands:\n  mcp' },
  });
  const r = await runById(checks, 'E-00', ctx(root, { exec }));
  assert.equal(r.status, 'ok');
  assert.match(r.detail, /login: not verified/);
  assert.equal(exec.asked.includes('claude auth status'), false, 'it probed a sub-command it was told is absent');
});

test('E-01 fails a git below the floor and never reports the floor as a literal', async (t) => {
  const root = greenTree(t);
  const exec = execFrom({ 'git --version': { stdout: 'git version 2.20.1' } });
  const r = await runById(checks, 'E-01', ctx(root, { exec }));
  assert.equal(r.status, 'fail');
  assert.match(r.detail, new RegExp(ctx(root).config.floors.git.replace(/\./g, '\\.')));
});

test('E-01 is in --quick: git is the one child a quick check may spawn', () => {
  const git = checks.find((c) => c.id === 'E-01');
  assert.equal(git.quick, true);
  assert.equal(git.spawns, false);
});

test('E-02 is the floor check, not a presence check', async (t) => {
  const root = greenTree(t);
  const okResult = await runById(checks, 'E-02', ctx(root, { nodeVersion: '22.11.0' }));
  assert.equal(okResult.status, 'ok');
  assert.match(okResult.detail, /floor 20\.0\.0/);
  const low = await runById(checks, 'E-02', ctx(root, { nodeVersion: '18.20.0' }));
  assert.equal(low.status, 'fail');
  assert.match(low.detail, /below the floor/);
});

// The two consequences of one fact.
test('E-03 warns in design-only and fails in live when npm is absent', async (t) => {
  const root = greenTree(t);
  const exec = execFrom({});
  const design = await runById(checks, 'E-03', ctx(root, { exec, mode: 'design' }));
  assert.equal(design.status, 'warn');
  assert.match(design.detail, /needed only for live mode/);
  const live = await runById(checks, 'E-03', ctx(root, { exec, mode: 'live' }));
  assert.equal(live.status, 'fail');
});

/**
 * ARC-07-C37 — THE RETHROW, HELD IN BOTH DIRECTIONS, and this case exists because a control was inert.
 *
 * `recordedMode` wraps its state read in a `catch` so that an unreadable `bootstrap-state.json` is
 * E-11's finding and not reported twice. That also swallowed a `TypeError` from a programming error:
 * when `loadState`'s spelling became required, this call site passed one argument, the `catch` turned
 * the missing one into `null`, and the only symptom was E-03 reporting `warn` where the recorded mode
 * said `fail` — two files away from the defect.
 *
 * ARC-07-C31 added `if (e instanceof TypeError) throw e;` and I claimed a control proved it. IT DID
 * NOT. That control's degradation changed TWO things at once — it removed the rethrow AND dropped the
 * argument — so the red it produced was the dropped argument's. Decomposed on 2026-09-27: removing
 * ONLY the rethrow is INERT across the whole root and engine suite (1266 + 419 cases), and dropping
 * ONLY the argument fails E-03. A compound degradation proves that at least one of its edits matters,
 * and says nothing about which — which is a way for a control to look valid while testing nothing.
 *
 * BOTH HALVES, so the rethrow cannot be widened into swallowing nothing: a `TypeError` propagates, and
 * a read error is still tolerated. The second half is what keeps E-11 the owner of the sentence.
 *
 * ARC-07-C37 DELIVERED changes two things here. The rule moved into `loadStateOrReason`, so the
 * tolerated failure is now precisely the one `loadState` RAISES — a `StateError` — and everything else
 * propagates, which is C31's rethrow generalised rather than repeated at seven sites. And the return is
 * a PAIR, because swallowing was only half the defect: E-03 turns a missing npm into a `warn` in
 * design-only and a `fail` in live, so a mode it could not read is a mode it must not assume.
 *
 * THE OLD FIXTURE FOR THE SECOND HALF WAS UNFAITHFUL, and finding that out is what produced the
 * `loadState` change in this PR: it planted a bare `Error('EACCES: …')`, which `loadState` never
 * throws. Measured — `chmod 000` on a valid state file comes back as a `StateError`, because the read
 * and the parse were inside one `try`, and the sentence said the file `is not valid JSON` when it was
 * intact and merely unreadable. So the fixture here plants what the product actually raises, and the
 * read/parse split gives the unreadable case its own sentence.
 */
test('ARC-07-C37 — recordedMode rethrows a TypeError and still tolerates a StateError', () => {
  const programmingError = () => { throw new TypeError('loadState needs a spellings object — …'); };
  assert.throws(() => recordedMode('/nonexistent', SPELL, { load: programmingError }),
    { name: 'TypeError', message: /needs a spellings object/ },
    'a TypeError was swallowed — a finding about this code became a silent null');

  // ...and the half that must NOT change: an unreadable state file is E-11's to report. It is
  // TOLERATED — no throw — and the reason comes back so a caller in another section can say something
  // instead of inventing a default. A `StateError`, because that is what `loadState` raises for every
  // file-level failure: measured on `chmod 000` (EACCES) and on a directory in its place (EISDIR).
  const unreadable = () => {
    throw new StateError('.local/bootstrap-state.json could not be read (EACCES: permission denied)');
  };
  const read = recordedMode('/nonexistent', SPELL, { load: unreadable });
  assert.equal(read.mode, null, 'a read error now propagates — E-11 owns that sentence, not E-03');
  assert.match(read.reason, /could not be read \(EACCES/,
    'the reason was discarded — a caller outside E-11\'s section then has nothing to say');

  // A third: a state file with no mode is not an error at all, so there is no reason to report.
  assert.deepEqual(recordedMode('/nonexistent', SPELL, { load: () => ({ steps: {} }) }),
    { mode: null, reason: null });
});

test('E-03 reads the mode from the recorded state when the caller does not name one', async (t) => {
  const root = greenTree(t, { mode: 'live' });
  const r = await runById(checks, 'E-03', ctx(root, { exec: execFrom({}) }));
  assert.equal(r.status, 'fail', 'the live tree\'s recorded mode was not read');
  assert.equal(r.data.mode, 'live');
});

test('E-04 is info: it can never warn or fail, whatever is missing', async (t) => {
  const root = greenTree(t);
  assert.equal(checks.find((c) => c.id === 'E-04').severity, 'info');
  const r = await runById(checks, 'E-04',
    ctx(root, { env: { PATH: '' }, platform: 'linux', exists: () => false }));
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.data.missing, ['docx', 'pdf', 'drawio', 'mermaid']);
  assert.match(r.detail, /drawio no/);
});

test('E-04 finds draw.io at the paths the renderer itself looks in', () => {
  const seen = [];
  const packs = capabilityPacks({
    env: { PATH: '' },
    platform: 'darwin',
    exists: (p) => { seen.push(p); return p === DRAWIO_CANDIDATES.posix[1]; },
  });
  assert.equal(packs.drawio.how, DRAWIO_CANDIDATES.posix[1]);
  for (const candidate of DRAWIO_CANDIDATES.posix.slice(0, 2)) assert.ok(seen.includes(candidate));
  assert.ok(seen.includes(SOFFICE_CANDIDATES[0]));
});

test('ARC-09-C273 — E-04 finds draw.io on Windows where the renderer does: the zip, the per-user installer, Program Files', () => {
  const env = { PATH: '', LOCALAPPDATA: 'C:\\Users\\Test User\\AppData\\Local', PROGRAMFILES: 'C:\\Program Files' };
  const places = [
    'C:\\Users\\Test User\\AppData\\Local\\Programs\\drawio\\draw.io.exe',
    'C:\\Users\\Test User\\AppData\\Local\\Programs\\draw.io\\draw.io.exe',
    'C:\\Program Files\\draw.io\\draw.io.exe',
  ];
  assert.deepEqual(drawioCandidates({ platform: 'win32', env }).slice(0, 3), places);
  for (const place of places) {
    assert.equal(capabilityPacks({ env, platform: 'win32', exists: (p) => p === place }).drawio.how, place);
  }
  assert.equal(capabilityPacks({ env, platform: 'win32', exists: () => false }).drawio.how, null);
  // The fixed places are still tried after them, and a variable that is unset or empty adds none.
  assert.deepEqual(drawioCandidates({ platform: 'win32', env: { PATH: '' } }), DRAWIO_CANDIDATES.win32);
  assert.deepEqual(drawioCandidates({ platform: 'win32', env: { LOCALAPPDATA: '', PROGRAMFILES: '' } }), DRAWIO_CANDIDATES.win32);
  // Another platform never reads them.
  assert.deepEqual(drawioCandidates({ platform: 'linux', env }), DRAWIO_CANDIDATES.posix);
  assert.deepEqual(drawioCandidates({ platform: 'darwin', env }), DRAWIO_CANDIDATES.posix);
});

/**
 * ARC-09-C301 — the user's own Applications folder on a Mac: where draw.io and LibreOffice go when the person copying them has no
 * administrator rights, and where the renderers (scripts/render-drawio.sh, scripts/render-pdf.sh) now look. The doctor asks the same places in
 * the same order: the Mac's own /Applications first, so that a Mac which found an app before finds the same one, and the user's folder after.
 */
test('ARC-09-C301 — E-04 looks in the home folder\'s Applications on a Mac, after the Mac\'s own, for draw.io and for LibreOffice', () => {
  const home = '/Users/Test User';
  const env = { PATH: '', HOME: home };
  const drawio = [`${home}/Applications/draw.io.app/Contents/MacOS/draw.io`, `${home}/Applications/drawio.app/Contents/MacOS/drawio`];
  const soffice = `${home}/Applications/LibreOffice.app/Contents/MacOS/soffice`;
  assert.deepEqual(drawioCandidates({ platform: 'darwin', env }), [...DRAWIO_CANDIDATES.posix, ...drawio]);
  for (const place of drawio) assert.equal(capabilityPacks({ env, platform: 'darwin', exists: (p) => p === place }).drawio.how, place, place);
  assert.equal(capabilityPacks({ env, platform: 'darwin', exists: (p) => p === soffice }).pdf.how, soffice);
  // The order of what is asked, seen from the probe: the fixed places, then the user's.
  const seen = [];
  capabilityPacks({ env, platform: 'darwin', exists: (p) => { seen.push(p); return false; } });
  assert.deepEqual(seen.filter((p) => /soffice$/.test(p)), [...SOFFICE_CANDIDATES, soffice]);
  assert.deepEqual(seen.filter((p) => /draw\.?io$/.test(p)), [...DRAWIO_CANDIDATES.posix, ...drawio]);
  // Both copies present: the Mac's own one answers, as it did before this place was looked in.
  const both = capabilityPacks({ env, platform: 'darwin', exists: () => true });
  assert.equal(both.drawio.how, DRAWIO_CANDIDATES.posix[0]);
  assert.equal(both.pdf.how, SOFFICE_CANDIDATES[0]);
});

test('ARC-09-C301 — E-04: a HOME that is unset or empty adds no place, and Linux and Windows never read one', () => {
  const places = (env, platform) => {
    const seen = [];
    capabilityPacks({ env, platform, exists: (p) => { seen.push(p); return false; } });
    return seen;
  };
  const fixed = places({ PATH: '' }, 'darwin');
  assert.deepEqual(fixed.filter((p) => /soffice$/.test(p)), SOFFICE_CANDIDATES);
  assert.deepEqual(places({ PATH: '', HOME: '' }, 'darwin'), fixed);
  assert.equal(fixed.some((p) => p.includes('Applications') && !p.startsWith('/Applications/')), false, fixed.join(' '));
  // Another platform never reads the folder, whatever its HOME.
  assert.deepEqual(places({ PATH: '', HOME: '/home/test' }, 'linux'), fixed);
  assert.deepEqual(drawioCandidates({ platform: 'linux', env: { PATH: '', HOME: '/home/test' } }), DRAWIO_CANDIDATES.posix);
  assert.equal(places({ PATH: '', HOME: 'C:\\Users\\Test' }, 'win32').some((p) => /Applications/.test(p)), false);
});

test('ARC-09-C301 — E-04 reports the app it found in the home folder\'s Applications, in its line and in its data', async (t) => {
  const root = greenTree(t);
  const home = '/Users/Test User';
  const place = `${home}/Applications/draw.io.app/Contents/MacOS/draw.io`;
  const r = await runById(checks, 'E-04', ctx(root, { env: { PATH: '', HOME: home }, platform: 'darwin', exists: (p) => p === place }));
  assert.equal(r.status, 'ok');
  assert.match(r.detail, /drawio yes/);
  assert.equal(r.data.packs.drawio.how, place);
  assert.deepEqual(r.data.missing, ['docx', 'pdf', 'mermaid']);
});

test('E-04 looks for the Windows tooling when the platform is Windows', () => {
  const packs = capabilityPacks({ env: { PATH: '' }, platform: 'win32', exists: () => false });
  assert.match(packs.docx.need, /PowerShell/);
  assert.match(packs.pdf.need, /Word/);
  // ARC-09-C399 — PowerShell is on every Windows, and `pdf yes` was said of a computer without Word.
  const env = { PATH: '', PROGRAMFILES: 'C:\\Program Files', 'PROGRAMFILES(X86)': 'C:\\Program Files (x86)' };
  assert.equal(capabilityPacks({ env, platform: 'win32', exists: (p) => !/WINWORD/i.test(p) }).pdf.how, null);
  for (const place of ['C:\\Program Files\\Microsoft Office\\root\\Office16\\WINWORD.EXE', 'C:\\Program Files (x86)\\Microsoft Office\\Office15\\WINWORD.EXE']) {
    assert.equal(capabilityPacks({ env, platform: 'win32', exists: (p) => p === place }).pdf.how, place);
  }
  // The names as Windows itself writes them: the check gets a copy of the environment, and a copy is not blind to case.
  const own = { Path: '', LocalAppData: 'D:\\Local', ProgramFiles: 'D:\\Programs', 'ProgramFiles(x86)': 'D:\\Programs (x86)' };
  for (const place of ['D:\\Programs\\Microsoft Office\\root\\Office16\\WINWORD.EXE', 'D:\\Programs (x86)\\Microsoft Office\\Office16\\WINWORD.EXE']) {
    assert.equal(capabilityPacks({ env: own, platform: 'win32', exists: (p) => p === place }).pdf.how, place);
  }
  for (const place of ['D:\\Local\\Programs\\drawio\\draw.io.exe', 'D:\\Programs\\draw.io\\draw.io.exe']) {
    assert.ok(drawioCandidates({ platform: 'win32', env: own }).includes(place), place);
  }
  // With no variable at all the two usual folders are still asked.
  const usual = 'C:\\Program Files (x86)\\Microsoft Office\\root\\Office16\\WINWORD.EXE';
  assert.equal(capabilityPacks({ env: { PATH: '' }, platform: 'win32', exists: (p) => p === usual }).pdf.how, usual);
});

test('E-00, E-03 and E-04 declare that they spawn, so --quick never runs them', () => {
  for (const id of ['E-00', 'E-03', 'E-04']) {
    assert.equal(checks.find((c) => c.id === id).spawns, true, `${id} does not declare its spawn`);
  }
});

/**
 * ARC-08-S11 — the Windows batch-file spawn, found by the first CI run of E-03 on Windows.
 *
 * Node closed CVE-2024-27980 by refusing to exec a `.cmd` or `.bat` without a shell, and the
 * refusal arrives as EINVAL from `spawnSync`. `npm` on Windows IS `npm.CMD`, so E-03 reported "npm
 * found but did not answer --version" on every Windows machine, and had since the check was
 * written — nothing ran it there until the doctor joined the bootstrap cells.
 *
 * Asserted on the OPTIONS rather than by spawning: a real `.cmd` cannot be run on the POSIX
 * machines where this suite mostly runs, and the property under test is which options `makeExec`
 * chooses, which is knowable everywhere.
 */
test('ARC-09-C67/C68 — a Windows .cmd goes through cmd.exe, quoted, and never `shell: true`', () => {
  const seen = [];
  const spy = (bin, args, options) => { seen.push({ bin, args, options }); return '10.9.2\n'; };

  /*
   * THE DEPRECATION AND THE SPACE ARE ONE DEFECT, and this case is written so either regression fails
   * it. Node 24 warns `DEP0190` for `shell: true` WITH an args array — printed on every launcher run
   * on the colleague's machine — and the same option concatenates arguments without quoting, so a
   * resolved `C:\Program Files\nodejs\npm.cmd` reached cmd as three tokens and E-03 reported
   * `'C:\Program' is not recognized` on a machine whose npm was fine.
   *
   * Asserted on the ARGV rather than by spawning: a `.cmd` cannot run on the POSIX machines this suite
   * mostly runs on, and what is under test is the command line `makeExec` builds — knowable anywhere.
   */
  const spaced = 'C:\\Program Files\\nodejs\\npm.cmd';
  const win = makeExec({ plat: 'win32', env: { ComSpec: 'C:\\Windows\\system32\\cmd.exe' },
    resolve: () => spaced, exec: spy });
  const r = win('npm', ['--version']);

  const call = seen.at(-1);
  assert.equal(call.bin, 'C:\\Windows\\system32\\cmd.exe', 'the batch file was not run through cmd.exe');
  assert.deepEqual(call.args.slice(0, 3), ['/d', '/s', '/c'],
    '/d skips registry AutoRun, /s plus the outer quotes is what makes the inner quoting ours');
  assert.equal(call.args[3], `"\"${spaced}\" --version"`,
    'the path with a space is not one quoted token — this is the `C:\\Program` defect');
  assert.equal(call.options.windowsVerbatimArguments, true,
    'without it Node re-quotes the argv we just quoted, and cmd sees the escaping twice');
  assert.equal(call.options.shell, undefined, 'DEP0190: `shell: true` with an args array is deprecated');
  assert.equal(r.ok, true);
  assert.equal(r.bin, spaced, 'the resolved path is still reported, for the remedy to name');

  const winExe = makeExec({ plat: 'win32', env: {}, resolve: () => 'C:\\x\\git.exe', exec: spy });
  winExe('git', ['--version']);
  assert.equal(seen.at(-1).bin, 'C:\\x\\git.exe', 'an .exe needs no command processor');
  assert.equal(seen.at(-1).options.shell, undefined);

  const posix = makeExec({ plat: 'linux', env: {}, resolve: () => '/usr/bin/npm', exec: spy });
  posix('npm', ['--version']);
  assert.equal(seen.at(-1).bin, '/usr/bin/npm', 'nothing on POSIX is a batch file');
  assert.equal(seen.at(-1).options.shell, undefined);
});

/**
 * ARC-09-C269 — `makeExec` says WHY a tool that is on PATH did not answer. A Windows end user's first `upgrade` printed
 * `installed: not found — install Claude Code` for a Claude Code that answered `--version` 0.18 s later: the call had overrun the 10 s
 * budget, and `found && !ok` carried no reason, so every caller worded it as absent. The three shapes below are Node's own for a
 * sync child (measured: a child killed at the budget has code ETIMEDOUT, signal SIGTERM and no status; one that exits has a status and
 * no code; a file that cannot be started has a code, no status, and no stdout or stderr).
 */
test('ARC-09-C269 — makeExec reports a call that overran its budget, one that exited with a status and one that could not start', () => {
  const bin = resolve('/', 'tools', 'bin', 'claude');
  const thrown = (props) => () => { throw Object.assign(new Error('failed'), props); };
  const ask = (props) => makeExec({ plat: 'linux', env: {}, resolve: () => bin, exec: thrown(props) })('claude', ['--version']);

  const silent = ask({ code: TIMED_OUT, signal: 'SIGTERM', status: null, stdout: '', stderr: '' });
  assert.equal(silent.found, true);
  assert.equal(silent.ok, false);
  assert.equal(silent.timedOut, true, 'the overrun is the one fact the callers need');
  assert.equal(silent.status, null);
  assert.equal(silent.bin, bin);

  const exited = ask({ status: 1, signal: null, stdout: 'out', stderr: 'bad\nworse\n' });
  assert.equal(exited.timedOut, false);
  assert.equal(exited.status, 1);
  assert.equal(exited.stderr, 'bad\nworse\n');
  assert.equal(exited.stdout, 'out');
  assert.equal(exited.bin, bin);

  // Node gives a file that cannot be started a code and nothing else: no status, and no stdout or stderr to read.
  const refused = ask({ code: 'EACCES', status: null, signal: null });
  assert.equal(refused.timedOut, false);
  assert.equal(refused.status, null);
  assert.equal(refused.code, 'EACCES');
  assert.equal(refused.found, true);
  assert.equal(refused.ok, false);

  // What did not change: the budget, the answer of a call that worked, and the answer for a tool that is not on PATH.
  let options;
  const worked = makeExec({ plat: 'linux', env: {}, resolve: () => bin, exec: (_file, _args, o) => { options = o; return '2.1.319\n'; } })('claude', ['--version']);
  assert.deepEqual(worked, { found: true, ok: true, stdout: '2.1.319\n', stderr: '', bin });
  assert.equal(options.timeout, 10_000, 'the budget stays 10 s');
  const absent = makeExec({ plat: 'linux', env: {}, resolve: () => null, exec: () => { throw new Error('spawned a tool that is not on PATH'); } })('claude', ['--version']);
  assert.deepEqual(absent, { found: false, ok: false, stdout: '', stderr: '' });
});

test('ARC-09-C269 — a real child that outlives the budget, and one that exits, come back in the shapes above on this platform', () => {
  // Not a `claude`: the test runner's own node, so the shape is measured on every OS the CI runs, Windows included. The seam
  // `timeoutMs` shortens the budget for the child that never answers; the default is what the product uses.
  const hung = makeExec({ resolve: () => process.execPath, timeoutMs: 300 })('node', ['-e', 'setTimeout(() => {}, 20000)']);
  assert.equal(hung.found, true);
  assert.equal(hung.ok, false);
  assert.equal(hung.timedOut, true, JSON.stringify({ ...hung, stdout: '', stderr: '' }));
  assert.equal(hung.status, null);
  assert.equal(hung.bin, process.execPath);

  const failed = makeExec({ resolve: () => process.execPath })('node', ['-e', 'console.error("first line\\nsecond"); process.exitCode = 3']);
  assert.equal(failed.ok, false);
  assert.equal(failed.timedOut, false);
  assert.equal(failed.status, 3);
  assert.match(failed.stderr, /^first line/);
});

test('ARC-09-C269 — E-00 on a Claude Code that is there and did not answer names the path and the budget, and never says to install it', async (t) => {
  const root = greenTree(t);
  const asked = [];
  const bin = resolve('/', 'tools', 'bin', 'claude');
  const exec = (name, args) => {
    asked.push(`${name} ${args.join(' ')}`);
    return { found: true, ok: false, stdout: '', stderr: '', bin, timedOut: true, status: null };
  };
  const r = await runById(checks, 'E-00', ctx(root, { exec }));
  assert.equal(r.status, 'fail');
  assert.match(r.detail, /found at /);
  assert.match(r.detail, /\b10 s\b/);
  assert.match(r.detail, /twice/);
  assert.equal(r.remedy, 'run `claude --version` once, then re-run');
  assert.doesNotMatch(`${r.detail}\n${r.remedy}`, /\binstall\b|not found|\bPATH\b/i);
  assert.deepEqual(asked, ['claude --version', 'claude --version'], 'the doctor asks twice too, through the same check');
  // The absent case is the doctor's old sentence, unchanged.
  const gone = await runById(checks, 'E-00', ctx(root, { exec: execFrom({}) }));
  assert.equal(gone.status, 'fail');
  assert.match(gone.detail, /^Claude Code not found on PATH — install it from /);
});

test('ARC-09-C68 — E-03 does not tell a machine with a working npm to reinstall Node', async (t) => {
  const root = greenTree(t);
  const bin = 'C:\\Program Files\\nodejs\\npm.cmd';

  /*
   * THE SENTENCE A HEALTHY MACHINE WAS GIVEN. On the colleague's Windows 11 run E-03 said
   * `'C:\Program' is not recognized as an internal or external command` — C67's quoting defect, ours —
   * and told them to install Node.js, on a machine where B00 had reported `npm present` and B04's
   * `npm ci` had already succeeded. "npm is missing" and "our call to npm failed" are different facts.
   */
  const brokenCall = Object.assign(() => ({ found: true, ok: false, stdout: '',
    stderr: "'C:\\Program' is not recognized as an internal or external command", bin }), { asked: [] });
  const found = await runById(checks, 'E-03', ctx(root, { exec: brokenCall, mode: 'design' }));
  assert.match(found.detail, /did not answer --version/);
  assert.doesNotMatch(found.remedy, /install Node\.js/,
    'npm answered for B00 and for `npm ci` — telling this reader to reinstall Node blames the machine');
  assert.ok(found.remedy.includes(bin),
    'the remedy does not name the command the reader can run to tell the two causes apart');

  // An npm that is really absent still says how to get one.
  const absent = await runById(checks, 'E-03', ctx(root, { exec: execFrom({}), mode: 'design' }));
  assert.match(absent.detail, /not found on PATH/);
  assert.match(absent.remedy, /install Node\.js/);
});
