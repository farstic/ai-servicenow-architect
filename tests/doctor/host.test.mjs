// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
// ARC-08-S03 — E-25, E-26, E-27. Every input is injected: no test here reads this machine.
//
// E-27 is the one that could not be tested without a fixture at all — it runs `claude`, and the
// answer it parses is Claude Code's. So the fixture is a fake `claude` on PATH (a POSIX script and
// a `.cmd` twin, because `which` resolves by extension on Windows) printing the exact status lines
// the S-01 spike recorded on two Claude Code versions. What is proved is the RULE, not the
// wording: a wording nobody has seen degrades to a WARN that says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spellings } from '../../tools/snowarch/lib/text.mjs';

/**
 * The launcher these expectations hold — ARC-07-W17.
 *
 * DERIVED, never typed. The doctor's remedies read the spelling from the definitions now, so a POSIX
 * literal here passes on a mac and fails all three Windows cells the moment the renderer is fixed —
 * which is exactly what happened on the head before this one, and on #299 and #308 before that. The
 * rule: an assertion holding a launcher must derive it in the SAME commit as the product change.
 *
 * `env: {}` is not passed, deliberately: with no fixture the mirror rule applies — the case asserts
 * whatever THIS shell renders, which is POSIX on a mac and `.\snowarch.cmd` on the Windows runner.
 */
const SPELLED_CLI = spellings().cli;
const SPELLED_BOOTSTRAP = spellings().bootstrap;

import { which } from '../../tools/snowarch/lib/which.mjs';

import { classifyStatus, hostChecks, inspectCa, PEM_HEADER,
  readVar } from '../../tools/snowarch/lib/doctor/checks/host.mjs';
import { tempDir } from '../../tools/snowarch/tests/helpers/temp.mjs';
import { icloudMachine, icloudRows } from '../../tools/snowarch/tests/helpers/icloud-machine.mjs';
import { bootstrap, contextFor, greenTree, runById } from './helpers/tree.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const checks = hostChecks();
const run = (id, root, over = {}) => runById(checks, id, contextFor(root, over));

// The three lines `docs/spikes/S-01-preseeded-approval/README.md` recorded, character for
// character, on 2.1.214 and 2.1.258 — quoted here as DATA about Claude Code's output.
const REJECTED = '✘ Rejected (see disabledMcpjsonServers in settings)';
const PENDING = '⏸ Pending approval (run `claude` to approve)';
const CONNECTED = '✔ Connected';

/** The transcript a real `claude mcp get` prints, in the S-01 record's exact shape. */
function transcript(statusLine, scope = 'Project config (shared via .mcp.json)') {
  const word = /^(local|user)/i.exec(scope)?.[1].toLowerCase() ?? 'project';
  return ['servicenow:', `  Scope: ${scope}`, `  Status: ${statusLine}`, '  Type: stdio',
    '  Command: node', '', `To remove this server, run: claude mcp remove servicenow -s ${word}`]
    .join('\n');
}

/** A fake `claude` on PATH: the POSIX script and its `.cmd` twin, as a Windows install would have. */
function fakeClaude(t, statusLine, { scope = 'Project config (shared via .mcp.json)' } = {}) {
  const dir = tempDir('snowarch-bin-', t);
  // The trailer's `-s <scope>` agrees with the `Scope:` line, because the real output does and
  // because `parseGet` prefers the trailer — a fixture whose two halves disagreed would be
  // testing the parser's tie-break rather than this check.
  const word = /^local/i.test(scope) ? 'local' : 'project';
  const body = ['servicenow:', `  Scope: ${scope}`, `  Status: ${statusLine}`, '  Type: stdio',
    '  Command: node', '', `To remove this server, run: claude mcp remove servicenow -s ${word}`];
  const script = `#!/bin/sh\ncat <<'OUT'\n${body.join('\n')}\nOUT\n`;
  writeFileSync(join(dir, 'claude'), script);
  chmodSync(join(dir, 'claude'), 0o755);
  writeFileSync(join(dir, 'claude.cmd'), `@echo off\r\n${body.map((l) => `echo ${l}`).join('\r\n')}\r\n`);
  return dir;
}

/**
 * The context for one E-27 case: the recorded mode, and the transcript the CLI would print.
 *
 * The transcript is returned through the `exec` seam rather than by executing a script, on EVERY
 * platform. What this story owns is the RULE — which mode, against which status, produces which
 * verdict — and driving it through a shell makes that rule's coverage depend on cmd.exe's echo
 * semantics and its code page. The execution path itself belongs to `registration-claude.mjs`,
 * which has its own tests, and one POSIX case below still runs the real script end to end.
 */
function withClaude(t, { statusLine, mode = 'design', scope } = {}) {
  const root = greenTree(t, { mode });
  const out = transcript(statusLine, scope);
  return { root, over: { env: {}, claudePath: '/fixture/claude',
    exec: () => ({ status: 0, stdout: out, stderr: '' }) } };
}

test('the fake is what a PATH lookup would find on either platform', (t) => {
  const dir = fakeClaude(t, REJECTED);
  // `PATHEXT` is given rather than defaulted: the default list is upper-case, and a case-sensitive
  // filesystem — every Linux cell — has no `claude.CMD`. What is being proved is that a Windows
  // lookup finds the twin, not that a Linux disk is case-insensitive.
  assert.equal(which('claude', { env: { PATH: dir, PATHEXT: '.cmd' }, platform: 'win32' }),
    join(dir, 'claude.cmd'));
  if (process.platform !== 'win32') {
    assert.equal(which('claude', { env: { PATH: dir }, platform: process.platform }),
      join(dir, 'claude'));
  }
});

test('E-27 reads a real `claude` process end to end (POSIX)',
  { skip: process.platform === 'win32' && 'the .cmd twin is covered by the PATH lookup above' },
  async (t) => {
    const root = greenTree(t, { mode: 'design' });
    const dir = fakeClaude(t, REJECTED);
    // PREPENDED, not replaced: the fake shells out to `cat`, and a PATH holding only the fixture
    // has no `cat` — the script would then fail with 127 and the test would prove the error path.
    const PATH = `${dir}${delimiter}${process.env.PATH ?? ''}`;
    const r = await run('E-27', root, { env: { ...process.env, PATH } });
    assert.equal(r.status, 'ok');
    assert.match(r.data.statusLine, /Rejected/);
    assert.equal(r.data.approved, false);
  });

// E-25 reads ONE thing — the path — so its cases are paths. A checkout is not built for them: a
// directory that does not exist is exactly what a user's synced folder looks like to this check.
const atPath = (root) => runById(checks, 'E-25',
  { root, platform: process.platform, env: {}, config: {}, home: '' });

// AC 5.
test('E-25 names the provider, and is quiet outside a synced tree', async (t) => {
  const plain = greenTree(t);
  assert.equal((await run('E-25', plain)).status, 'ok');

  const parent = tempDir('snowarch-OneDrive-', t);
  const synced = join(parent, 'OneDrive', 'repo');
  const r = await atPath(synced);
  assert.equal(r.status, 'warn');
  assert.match(r.detail, /OneDrive/);
  assert.equal(r.data.provider, 'OneDrive');
});

test('E-25 answers to the same provider list as the server and the bootstrap', async (t) => {
  // ARC-07-S07 AC 3, acceptance item B07-02. This case used to carry THREE hand-written segments
  // while claiming to answer to the shared list — the claim was true of those three and unchecked
  // for the rest. The fixture is the list: the server's `detectCloudSync()`, the bootstrap's
  // `cloudSyncProvider()` and this check all answer to it, and three tables that merely look alike
  // would drift exactly when it mattered.
  const fixture = JSON.parse(readFileSync(
    join(repoRoot, 'packages/snowarch/tests/fixtures/cloud-sync-paths.json'), 'utf8'));
  assert.ok(fixture.synced.length > 5, 'the fixture is not empty — every loop below depends on it');
  assert.ok(fixture.quiet.length > 3, 'the fixture has no quiet rows — half the table is missing');

  for (const { path, provider, why } of fixture.synced) {
    const r = await atPath(path);
    assert.equal(r.status, 'warn', `${path} — ${why}`);
    // WHETHER is the shared answer and is asserted exactly. WHICH is asserted except where the
    // fixture itself says the provider is unknown — the engine names the mount where the server
    // names the vendor, and the warning reads correctly either way.
    if (provider !== 'CloudStorage (unknown provider)') {
      assert.equal(r.data.provider, provider, `${path} — ${why}`);
    } else {
      assert.ok(r.data.provider, `${path}: detected but with no provider — ${why}`);
    }
  }

  for (const { path, why } of fixture.quiet) {
    const r = await atPath(path);
    assert.equal(r.status, 'ok', `${path} — ${why}`);
    assert.equal(r.data.provider, null, `${path} — ${why}`);
  }
});

test('E-25 reads the Windows environment roots — the only detector Known Folder Move has', async () => {
  // ARC-08-C2, and this case is the one the recorded gap was written to become. It stood here as
  // `E-25 does NOT read the Windows environment roots — a recorded gap, not a passing case`,
  // asserting the miss with the message "make this a passing case", and it failed the moment the
  // detector learned `env` — which is what a pinned gap is for. It is the passing case now.
  //
  // `env[]` is enterprise Known Folder Move: the policy redirects Documents into OneDrive, the word
  // OneDrive appears nowhere in the path, and `%OneDrive%` is — in the fixture's own words — "the
  // only detector there is". The server's `detectCloudSync(path, { env })` has always read it; the
  // bootstrap's `cloudSyncProvider` did not, so E-25 could not.
  const fixture = JSON.parse(readFileSync(
    join(repoRoot, 'packages/snowarch/tests/fixtures/cloud-sync-paths.json'), 'utf8'));
  assert.ok(fixture.env.length > 2, 'the fixture lost its environment rows');

  // THE SECTION CARRIES ITS OWN NEGATIVE, and reading it rather than assuming is the point: row 3
  // is `C:\Users\me\work\x` with `%OneDrive%` set to a DIFFERENT folder — "a set variable is not
  // a blanket yes". A loop that expected three warns would have demanded exactly the bug where a
  // set variable syncs the whole disk. So each row is asserted against ITS OWN expected provider.
  const positive = fixture.env.filter((r) => r.provider !== null);
  assert.ok(positive.length >= 2, 'the fixture lost its positive environment rows');
  assert.ok(fixture.env.some((r) => r.provider === null), 'the fixture lost its negative row');

  for (const { path, set, provider, why } of fixture.env) {
    const r = await runById(checks, 'E-25',
      { root: path, platform: 'win32', env: set, config: {}, home: '' });
    if (provider === null) {
      assert.equal(r.status, 'ok', `${path} — ${why}`);
      assert.equal(r.data.provider, null, `${path} — ${why}`);
    } else {
      assert.equal(r.status, 'warn', `${path} — ${why}`);
      assert.equal(r.data.provider, provider, `${path} — ${why}`);
      assert.match(r.detail, /cloud-sync folder/);
    }
  }

  // BOTH DIRECTIONS on the positives: the SAME paths with the variable UNSET are not synced.
  // Without this, a detector that warned about every Windows path would pass the loop above.
  for (const { path, why } of positive) {
    const r = await runById(checks, 'E-25',
      { root: path, platform: 'win32', env: {}, config: {}, home: '' });
    assert.equal(r.status, 'ok', `${path} warns with no %OneDrive% set — ${why}`);
    assert.equal(r.data.provider, null);
  }
});

test('ARC-08-C2 — the bootstrap\'s two halves agree about a redirected folder', async () => {
  // The disagreement this closes, and the reason it went unnoticed. `lib/cloud-sync.mjs` imports
  // the server's `isUnderCloudSyncFolder` precisely so the two "cannot disagree about a path
  // exactly when it mattered" — its own words. But that function delegates to `detectCloudSync`
  // with DEFAULT options, so it read the ambient environment and answered TRUE, while
  // `cloudSyncProvider` had no env at all and answered null. Measured before the fix:
  //
  //   isUnderCloudSyncFolder("C:/Users/me/Documents/work/x")  → true
  //   cloudSyncProvider(same)                                 → null
  //   cloudSyncWarning(same)                                  → null   ← the bootstrap said nothing
  //
  // The fixture's `env[]` rows were read by nobody, which is why nothing caught it.
  const { cloudSyncProvider, cloudSyncWarning } = await import('../../tools/snowarch/lib/cloud-sync.mjs');
  const { detectCloudSync } = await import('../../packages/snowarch/dist/store/paths.js');
  const fixture = JSON.parse(readFileSync(
    join(repoRoot, 'packages/snowarch/tests/fixtures/cloud-sync-paths.json'), 'utf8'));

  for (const { path, set, provider, why } of fixture.env) {
    assert.equal(cloudSyncProvider(path, { env: set }), provider, `${path} — ${why}`);
    // The warning follows the provider, in both directions — including the row where the variable
    // is set and the path is not under it, which must stay silent.
    assert.equal(Boolean(cloudSyncWarning(path, { env: set })), provider !== null,
      `${path}: the warning disagrees with the provider — ${why}`);
    // ...and both agree with the server, which is the invariant the module exists to hold.
    assert.equal(detectCloudSync(path, { env: set, realpath: (x) => x })?.provider ?? null, provider,
      `${path}: the two detectors disagree`);
  }

  // The env is a PARAMETER, defaulting to the ambient one — so every existing caller gains the
  // case without being changed, and a test can still say what it means without touching
  // `process.env`. Asserted rather than assumed: an injected empty env overrides the ambient one.
  const row = fixture.env.find((r) => r.provider !== null);
  assert.equal(cloudSyncProvider(row.path, { env: {} }), null);
});

// ARC-09-C305 — E-34, E-25's twin for the one cloud-sync folder no path can show: iCloud Drive's "Desktop & Documents Folders". Its cases are the rows of
// `icloudFolders[]` in the same fixture the server's rule answers to (packages/snowarch/tests/store/icloud.test.ts), through the stand-in machine of each row; none of them
// reads this machine, and none starts `defaults`.
const E34_DETAIL = (folder) => `checkout is under a cloud-sync folder (iCloud Drive, which copies ${folder} while Desktop & Documents Folders is on) — `
  + '.local/instances.json (0600) will still be synced; move the checkout outside the synced tree or keep this instance read-only';

test('ARC-09-C305 — E-34 is a check of the full doctor: it starts a process, so it is not quick, and E-25 stays the path-only check it was', () => {
  const e34 = checks.find((c) => c.id === 'E-34');
  const e25 = checks.find((c) => c.id === 'E-25');
  assert.ok(e34, 'the host section has no E-34');
  assert.deepEqual([e34.section, e34.severity, e34.quick, e34.network, e34.spawns, e34.fixable], ['host', 'warn', false, false, true, false]);
  assert.equal(e34.title, 'cloud folder the path does not show');
  // E-25 is unchanged: quick, and it starts nothing (a quick check may not: runner.mjs).
  assert.deepEqual([e25.quick, e25.spawns], [true, false]);
  // It comes right after E-25, because the registry's order is the report's.
  const ids = checks.map((c) => c.id);
  assert.equal(ids.indexOf('E-34'), ids.indexOf('E-25') + 1);
});

test('ARC-09-C305 — E-34 answers every row of the shared fixture, and asks the reader for exactly the keys the row names', async () => {
  const rows = icloudRows();
  assert.ok(rows.length > 20, 'the fixture has no iCloud rows: every loop below depends on it');
  assert.ok(rows.filter((r) => r.folder !== null).length >= 6 && rows.filter((r) => r.folder === null).length >= 15, 'the rows lost their hits or their quiet cases');
  for (const row of rows) {
    const { seams, asked } = icloudMachine(row);
    const r = await runById(checks, 'E-34', { root: row.path, platform: row.platform, env: {}, config: {}, home: row.home, icloud: seams });
    const say = `${row.path} — ${row.why}`;
    if (row.platform !== 'darwin') {
      // `ok` and not `skip`: the snapshots hold every platform to one answer for the same install, and a system without the setting has nothing to warn about.
      assert.equal(r.status, 'ok', say);
      assert.equal(r.detail, row.platform === 'win32' ? 'OneDrive names no other folder' : 'only a Mac has Desktop & Documents Folders', say);
      assert.equal(r.data.provider, null, say);
    } else if (row.folder === null) {
      assert.equal(r.status, 'ok', say);
      assert.equal(r.detail, 'not in a folder iCloud Drive copies', say);
      assert.equal(r.data.provider, null, say);
    } else {
      assert.equal(r.status, 'warn', say);
      assert.equal(r.detail, E34_DETAIL(row.folder), say);
      assert.equal(r.remedy, 'move the checkout to a local path such as ~/work/', say);
      assert.deepEqual(r.data, { provider: 'iCloud Drive', folder: row.folder }, say);
    }
    assert.deepEqual(asked, row.asked, `the reader was asked for the wrong keys — ${say}`);
  }
});

test('ARC-09-C305 — E-34 gives the reader the same way out as E-25, and is the iCloud rule alone: a vendor folder inside Documents is E-25\'s for the vendor and E-34\'s for iCloud', async () => {
  const row = icloudRows().find((r) => r.folder === 'Documents');
  const { seams } = icloudMachine(row);
  const iCloud = await runById(checks, 'E-34', { root: row.path, platform: 'darwin', env: {}, config: {}, home: row.home, icloud: seams });
  const vendor = await runById(checks, 'E-25', { root: '/Users/x/Dropbox/repo', platform: 'darwin', env: {}, config: {}, home: '' });
  assert.equal(iCloud.remedy, vendor.remedy, 'the two checks give the reader two different ways out of the same problem');
  // Both are true of a Dropbox folder inside Documents while iCloud copies Documents, so both warn: E-25 names Dropbox from the path, E-34 reads the setting.
  const asked = [];
  const icloud = { platform: 'darwin', euid: 501, realpath: (p) => p, isDirectory: () => true, read: (k) => { asked.push(k); return '1\n'; } };
  const root = '/Users/me/Documents/Dropbox/repo';
  const named = await runById(checks, 'E-25', { root, platform: 'darwin', env: {}, config: {}, home: '/Users/me' });
  const copied = await runById(checks, 'E-34', { root, platform: 'darwin', env: {}, config: {}, home: '/Users/me', icloud });
  assert.deepEqual([named.status, named.data.provider], ['warn', 'Dropbox']);
  assert.deepEqual([copied.status, copied.data.provider, copied.data.folder], ['warn', 'iCloud Drive', 'Documents']);
  assert.deepEqual(asked, ['FXICloudDriveDocuments'], 'E-25 reads no setting: only E-34 asks the reader, once');
});

test('ARC-09-C305 — E-34 starts its one process through the context\'s own exec, and only for a checkout in Documents or Desktop', async () => {
  // A run that stubs every process stubs this one too: no `ctx.icloud.read`, and the context's `exec` is what the reader is built on.
  const calls = [];
  const exec = (file, args) => { calls.push([file, ...args]); return '1\n'; };
  const base = { platform: 'darwin', euid: 501, realpath: (p) => p, isDirectory: () => true };
  const inDocuments = await runById(checks, 'E-34', { root: '/Users/me/Documents/work/repo', platform: 'darwin', env: {}, config: {}, home: '/Users/me', exec, icloud: base });
  assert.equal(inDocuments.status, 'warn');
  assert.deepEqual(calls, [['/usr/bin/defaults', 'read', 'com.apple.finder', 'FXICloudDriveDocuments']]);
  calls.length = 0;
  const elsewhere = await runById(checks, 'E-34', { root: '/Users/me/work/repo', platform: 'darwin', env: {}, config: {}, home: '/Users/me', exec, icloud: base });
  assert.equal(elsewhere.status, 'ok');
  assert.deepEqual(calls, [], 'a checkout that is not in Documents or Desktop started a process');
  // And with no home folder told (a caller that is not given one) there is no answer, and nothing is started.
  const noHome = await runById(checks, 'E-34', { root: '/Users/me/Documents/work/repo', platform: 'darwin', env: {}, config: {}, home: '', exec, icloud: base });
  assert.equal(noHome.status, 'ok');
  assert.deepEqual(calls, []);
});

// AC 6.
test('E-26 masks the proxy credential and warns about a CA file that is not one', async (t) => {
  const root = greenTree(t);
  // Assembled: a test file that spells a credential becomes a hit in the credential sweep that
  // reads this very file.
  const user = 'someone';
  const secret = ['hunter', '2', 'hunter', '2'].join('');
  const env = {
    HTTPS_PROXY: `http://${user}:${secret}@proxy.corp.example:8080`,
    NODE_EXTRA_CA_CERTS: join(root, 'nonexistent.pem'),
  };
  const r = await run('E-26', root, { env });
  assert.equal(r.status, 'warn');
  const text = `${r.detail}\n${r.remedy}\n${JSON.stringify(r.data)}`;
  assert.equal(text.includes(secret), false, 'the proxy password reached the output');
  assert.equal(text.includes(`${user}:`), false, 'the proxy username reached the output');
  assert.match(r.data.vars.HTTPS_PROXY, /http:\/\/\*\*\*@proxy\.corp\.example:8080/);
  assert.match(r.detail, /NODE_EXTRA_CA_CERTS points at a file where the file does not exist/);
  assert.match(r.detail, /as seen by this shell/);
  // ARC-09-C185a: the page it names ships; packages/snowarch/README.md does not.
  assert.match(r.detail, /see "Corporate networks" in docs\/MODES-AND-PRESETS\.md/);
});

test('ARC-09-C371 — E-26 masks a password with a slash in it, and an address with no scheme', async (t) => {
  const root = greenTree(t);
  const word = ['Win', '/ter', '-8821'].join('');
  for (const scheme of ['http://', '']) {
    const r = await run('E-26', root, { env: { HTTPS_PROXY: `${scheme}joe:${word}@proxy:8080` } });
    assert.equal(r.data.vars.HTTPS_PROXY, `${scheme}***@proxy:8080`);
    assert.ok(!JSON.stringify(r).includes(word.slice(4)), 'the password of the proxy is in the result');
  }
});

test('E-26 warns about a variable set to an empty string', async (t) => {
  const root = greenTree(t);
  const r = await run('E-26', root, { env: { HTTPS_PROXY: '' } });
  assert.equal(r.status, 'warn');
  assert.match(r.detail, /HTTPS_PROXY is set to an empty string — treated as unset/);
});

test('E-26 accepts a real PEM and reads the lowercase spelling too', async (t) => {
  const root = greenTree(t);
  const pem = join(root, 'corp.pem');
  writeFileSync(pem, `${PEM_HEADER}\nMIIB\n-----END CERTIFICATE-----\n`);
  const r = await run('E-26', root, { env: { https_proxy: 'http://proxy.corp.example:8080',
    NODE_EXTRA_CA_CERTS: pem } });
  assert.equal(r.status, 'ok');
  assert.match(r.detail, /https_proxy=http:\/\/proxy\.corp\.example:8080/);
  assert.equal(inspectCa(pem).ok, true);
  assert.deepEqual(readVar({ https_proxy: 'x' }, 'HTTPS_PROXY'), { key: 'https_proxy', value: 'x' });
});

test('E-26 is ok and says so when nothing is set', async (t) => {
  const root = greenTree(t);
  const r = await run('E-26', root, { env: {} });
  assert.equal(r.status, 'ok');
  assert.equal(r.detail, 'no proxy configured');
});

test('E-26 echoes a live probe\'s code with the contract\'s own remedy', async (t) => {
  const root = greenTree(t);
  const contract = { errorCodes: [{ code: 'PROXY_UNREACHABLE', remedy: 'fix the proxy address' }] };
  const r = await run('E-26', root, { env: {}, contract, networkCode: 'PROXY_UNREACHABLE' });
  assert.equal(r.status, 'warn');
  assert.match(r.detail, /the live probe reported PROXY_UNREACHABLE — fix the proxy address/);
});

// AC 8.
test('E-27 is ok when a design-only install is rejected, which is what disabled looks like', async (t) => {
  const { root, over } = withClaude(t, { statusLine: REJECTED, mode: 'design' });
  const r = await run('E-27', root, over);
  assert.equal(r.status, 'ok');
  assert.equal(r.data.approved, false);
  assert.match(r.data.statusLine, /Rejected/);
});

test('E-27 warns when the recorded mode is live but Claude Code has rejected the server', async (t) => {
  const { root, over } = withClaude(t, { statusLine: REJECTED, mode: 'live' });
  const r = await run('E-27', root, over);
  assert.equal(r.status, 'warn');
  assert.match(r.detail, /rejected in Claude Code although the recorded mode is live/);
  assert.equal(r.command, `${SPELLED_CLI} mode live`);
});

test('E-27 warns when the recorded mode is design-only but the server is not disabled', async (t) => {
  const { root, over } = withClaude(t, { statusLine: CONNECTED, mode: 'design' });
  const r = await run('E-27', root, over);
  assert.equal(r.status, 'warn');
  assert.match(r.detail, /not disabled in Claude Code although the recorded mode is design-only/);
  assert.equal(r.remedy, `${SPELLED_CLI} mode design`);
  assert.equal(r.data.approved, true);
  // Sitting A: the remedy used to be duplicated into `command`, and the report prints both — so the
  // same line arrived twice. One remedy, said once.
  assert.equal(r.command, undefined, 'the remedy must not be printed twice');
});

test('E-27 — a live LOCAL entry in design mode is a FAIL, with a remedy that can clear it', async (t) => {
  // Two Sitting A findings meet here. First: `./snowarch mode design` could not help, because
  // `--register` defaults to "unchanged" — the owner followed that remedy twice with no effect.
  // Second, and the reason this is now a FAIL rather than a warning: `disabledMcpjsonServers`
  // governs `.mcp.json` only, so a local- or user-scope entry keeps the server CONNECTED while the
  // Mode line says design-only. `/mcp` listed `servicenow ✔ connected · 5 tools` after `mode
  // design` reported success. Reporting that as a warning is asserting a state nobody verified.
  const { root, over } = withClaude(t, { statusLine: CONNECTED, mode: 'design', scope: 'local' });
  const r = await run('E-27', root, over);
  assert.equal(r.status, 'fail', 'design-only is not in force, so this is not a warning');
  assert.match(r.detail, /design-only is not in force/);
  assert.match(r.remedy, /mode design/, '`mode design` removes an entry snowarch created now');
  assert.match(r.remedy, /claude mcp remove .* -s local/, '...and the direct alternative is named');
  assert.equal(r.command, undefined);

  // Both directions: a project registration keeps the plain remedy, which does work for it.
  // Both directions: a PROJECT entry in the same state stays a WARN. The toggle does cover it, so
  // something local went wrong — the mode is not untrue of the machine the way user scope makes it.
  const project = withClaude(t, { statusLine: CONNECTED, mode: 'design', scope: 'project' });
  const p = await run('E-27', project.root, project.over);
  assert.equal(p.status, 'warn', 'a project entry is covered by the toggle — not the same defect');
  assert.equal(p.remedy, `${SPELLED_CLI} mode design`,
    'a project registration must NOT be sent to --register project — it is already there');
});

test('E-27 treats pending approval in design-only as the toggle not being in force', async (t) => {
  const { root, over } = withClaude(t, { statusLine: PENDING, mode: 'design' });
  const r = await run('E-27', root, over);
  assert.equal(r.status, 'warn');
  assert.equal(r.data.approved, false);
});

// ARC-09-C266 — a fresh install, before `claude` has been started in the folder. Claude Code's own word for that state is
// `Pending approval (run \`claude\` to approve)`, in both modes, and the remedy the doctor printed for it could not clear it:
// `mode design` and `mode live` write the toggles, which Claude Code does not read before it has been started in the folder.
test('ARC-09-C266 — claude not started here yet, design-only: the remedy is to start claude and answer No, not to run mode design again', async (t) => {
  const { root, over } = withClaude(t, { statusLine: PENDING, mode: 'design' });
  const r = await run('E-27', root, over);
  assert.equal(r.status, 'warn');
  assert.match(r.detail, /not disabled in Claude Code although the recorded mode is design-only/);
  assert.equal(r.remedy, `start claude in this folder once and answer No to its question about the project's MCP server, then run ${SPELLED_CLI} doctor again`);
  assert.doesNotMatch(r.remedy, /mode design/, 'a command that cannot change this state must not be the remedy');
  assert.equal(r.command, undefined);
  assert.match(r.data.statusLine, /Pending approval/, 'the raw status survives in --json');
});

test('ARC-09-C266 — claude not started here yet, live: the remedy is to start claude and answer Yes, not to run mode live again', async (t) => {
  const { root, over } = withClaude(t, { statusLine: PENDING, mode: 'live' });
  const r = await run('E-27', root, over);
  assert.equal(r.status, 'warn');
  assert.match(r.detail, /unapproved in Claude Code although the recorded mode is live/);
  assert.equal(r.remedy, `start claude in this folder once and answer Yes to its question about the project's MCP server, then run ${SPELLED_CLI} doctor again`);
  assert.doesNotMatch(r.remedy, /mode live/);
  assert.equal(r.command, undefined, 'there is no command that clears a pending approval');
});

// Every state E-27 can be in, with its verdict and its remedy, in ONE table: the mode the install records, what Claude Code says
// about the server, and the scope of the entry. Only the two `pending` rows differ from what this check said before C266; the rest
// pin what it still says. (The three states outside the matrix follow the table.)
test('ARC-09-C266 — E-27, every state: its verdict, its detail and its remedy', async (t) => {
  const KEY = JSON.parse(readFileSync(join(repoRoot, 'engine.config.json'), 'utf8')).mcp.serverKey;
  const CLI = SPELLED_CLI;
  const START = (answer) => `start claude in this folder once and answer ${answer} to its question about the project's MCP server, then run ${CLI} doctor again`;
  const NOT_DISABLED = 'server is not disabled in Claude Code although the recorded mode is design-only';
  const rows = [
    // design-only
    ['design · rejected · project', { mode: 'design', statusLine: REJECTED }, { status: 'ok', detail: /^project entry present, disabled in design mode \(expected\) · read by running claude/ }],
    ['design · connected · project', { mode: 'design', statusLine: CONNECTED }, { status: 'warn', detail: NOT_DISABLED, remedy: `${CLI} mode design` }],
    ['design · connected · local', { mode: 'design', statusLine: CONNECTED, scope: 'local' }, { status: 'fail', detail: 'design-only is not in force: a local-scope entry keeps the server loaded',
      remedy: `${CLI} mode design   (removes an entry snowarch created), or: claude mcp remove ${KEY} -s local` }],
    ['design · connected · user', { mode: 'design', statusLine: CONNECTED, scope: 'user' }, { status: 'fail', detail: 'design-only is not in force: a user-scope entry keeps the server loaded in every project on this machine',
      remedy: `${CLI} mode design   (removes an entry snowarch created), or: claude mcp remove ${KEY} -s user` }],
    ['design · pending · project  (claude not started here yet)', { mode: 'design', statusLine: PENDING }, { status: 'warn', detail: NOT_DISABLED, remedy: START('No') }],
    ['design · pending · local  (unchanged: still the failure)', { mode: 'design', statusLine: PENDING, scope: 'local' }, { status: 'fail', detail: 'design-only is not in force: a local-scope entry keeps the server loaded',
      remedy: `${CLI} mode design   (removes an entry snowarch created), or: claude mcp remove ${KEY} -s local` }],
    // live
    ['live · connected · project', { mode: 'live', statusLine: CONNECTED }, { status: 'ok', detail: /^✔ Connected · read by running claude/ }],
    ['live · connected · local', { mode: 'live', statusLine: CONNECTED, scope: 'local' }, { status: 'ok', detail: /^✔ Connected · scope local \(/ }],
    ['live · rejected · project', { mode: 'live', statusLine: REJECTED }, { status: 'warn', detail: 'server is rejected in Claude Code although the recorded mode is live',
      remedy: `${CLI} mode live, then answer Yes once in claude (S-01)`, command: `${CLI} mode live` }],
    ['live · pending · project  (claude not started here yet)', { mode: 'live', statusLine: PENDING }, { status: 'warn', detail: 'server is unapproved in Claude Code although the recorded mode is live', remedy: START('Yes') }],
  ];
  for (const [name, input, want] of rows) {
    const { root, over } = withClaude(t, input);
    const r = await run('E-27', root, over);
    assert.equal(r.status, want.status, `${name}: ${r.status} — ${r.detail}`);
    if (want.detail instanceof RegExp) assert.match(r.detail, want.detail, name); else assert.equal(r.detail, want.detail, name);
    assert.equal(r.remedy, want.remedy, `${name}: remedy`);
    assert.equal(r.command, want.command, `${name}: command`);
  }
  // ...and the three states outside the matrix.
  assert.equal((await run('E-27', greenTree(t, { mode: 'design' }), { claudePath: null })).status, 'skip', 'claude is not installed');
  const unknown = withClaude(t, { statusLine: 'Status: a wording nobody has seen', mode: 'design' });
  const u = await run('E-27', unknown.root, unknown.over);
  assert.equal(u.status, 'warn');
  assert.equal(u.remedy, `check it by hand: claude mcp get ${KEY}`);
  const unreadable = withClaude(t, { statusLine: PENDING, mode: 'live' });
  writeFileSync(join(unreadable.root, '.local', 'bootstrap-state.json'), '{ this is not json');
  const x = await run('E-27', unreadable.root, unreadable.over);
  assert.equal(x.status, 'warn');
  assert.match(x.remedy, /bootstrap --reset/, 'a mode that cannot be read is the state file\'s problem, not the registration\'s, even when the status is pending');
});

test('E-27 reports a wording nobody has seen as "could not read", never as a failure', async (t) => {
  const { root, over } = withClaude(t, { statusLine: '☂ Something new in a later release',
    mode: 'design' });
  const r = await run('E-27', root, over);
  assert.equal(r.status, 'warn');
  assert.match(r.detail, /could not read registration status/);
  assert.equal(r.data.approved, null);
  assert.equal(checks.find((c) => c.id === 'E-27').severity, 'warn', 'E-27 can fail a run');
});

test('E-27 skips when claude is not on PATH, and points at the check that owns that', async (t) => {
  const root = greenTree(t);
  const r = await run('E-27', root, { claudePath: null });
  assert.equal(r.status, 'skip');
  assert.equal(r.detail, 'claude CLI not found (see E-00)');
});

test('E-27 records a local-scope registration beside what the state says', async (t) => {
  const { root, over } = withClaude(t, { statusLine: REJECTED, mode: 'design',
    scope: 'Local config' });
  bootstrap(root, { mode: 'design', state: { registration: 'local (S-03 fallback)' } });
  const r = await run('E-27', root, over);
  assert.equal(r.status, 'ok');
  assert.equal(r.data.scope, 'local');
  assert.match(r.detail, /scope local \(local \(S-03 fallback\)\)/);
});

test('E-27 declares its spawn, so --quick never runs it', () => {
  const e27 = checks.find((c) => c.id === 'E-27');
  assert.equal(e27.spawns, true);
  assert.equal(e27.fixable, false);
});

test('the status table is the S-01 record\'s, and an empty status is not an approval', () => {
  assert.deepEqual(classifyStatus(REJECTED), { kind: 'rejected', approved: false });
  assert.deepEqual(classifyStatus(PENDING), { kind: 'pending', approved: false });
  assert.deepEqual(classifyStatus(CONNECTED), { kind: 'approved', approved: true });
  assert.deepEqual(classifyStatus(''), { kind: 'unknown', approved: null });
  assert.deepEqual(classifyStatus(null), { kind: 'unknown', approved: null });
});

test('ARC-08 — E-27\'s ok line describes the state in OUR words, not Claude\'s ✘', async (t) => {
  // It used to read: `✘ Rejected (see disabledMcpjsonServers in settings)` — inside an `ok`. A
  // failure symbol reported as a success is a line people stop trusting in both directions.
  const { root, over } = withClaude(t, { statusLine: REJECTED, mode: 'design' });
  const r = await run('E-27', root, over);

  assert.equal(r.status, 'ok');
  assert.doesNotMatch(r.detail, /✘/, 'an ok line must not carry a failure symbol');
  assert.match(r.detail, /disabled in design mode \(expected\)/, 'say what it means, in our words');

  // Claude's raw answer is kept where a machine reads it and a person does not.
  assert.match(String(r.data.statusLine), /Rejected/, 'the raw status must survive in --json');
});

test('ARC-09-C386 — a library synced from Teams or SharePoint: E-25 sees its folders and starts nothing, E-34 asks OneDrive\'s own list', async () => {
  const root = 'C:\\Users\\maria\\Contoso\\Project X - Documents\\AI-Arch';
  const library = root.slice(0, root.lastIndexOf('\\'));
  const machine = (listed) => ({
    platform: 'win32', realpath: (p) => p,
    readdir: () => ['Project X - Documents', 'AI-Arch'].map((name) => ({ name, isDirectory: () => !listed, isSymbolicLink: () => listed })),
    lstat: () => ({ isDirectory: () => true, isSymbolicLink: () => false }),
  });
  let started = 0;
  const exec = () => { started += 1; return `\r\n    MountPoint    REG_SZ    ${library}\r\n`; };
  const ask = (id, listed) => runById(checks, id, { root, platform: 'win32', env: {}, config: {}, home: '', windowsSync: machine(listed), exec });

  const seen = await ask('E-25', true);
  assert.deepEqual([seen.status, seen.data.provider], ['warn', 'a synced folder of Windows (unknown provider)']);
  assert.equal((await ask('E-34', true)).status, 'ok', 'one folder, one warning');
  assert.equal((await ask('E-25', false)).status, 'ok');
  assert.equal(started, 0, 'a process was started for what a listing answers');
  const told = await ask('E-34', false);
  assert.deepEqual([told.status, told.data.provider, started], ['warn', 'OneDrive', 1]);
  assert.equal(told.remedy, 'move the checkout to a local path such as %USERPROFILE%\\AI-Arch');
});

test('ARC-09-C396 — E-26 says that a proxy address without http:// is read with it', async () => {
  const ask = (address) => runById(checks, 'E-26', { root: '/r', platform: 'win32', env: { HTTPS_PROXY: address }, config: {}, home: '' });
  const short = await ask('proxy.corp.example:8080');
  assert.equal(short.status, 'ok');
  assert.match(short.detail, /HTTPS_PROXY=proxy\.corp\.example:8080 \(read as http:\/\/…;/);
  assert.doesNotMatch((await ask('http://proxy.corp.example:8080')).detail, /read as/);
});
