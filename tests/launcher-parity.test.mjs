// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync }
  from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { tempDir } from '../tools/snowarch/tests/helpers/temp.mjs';

/**
 * The launcher prints the same sentences the Node path does — and it runs on machines with no Node
 * to check it, which is exactly where a drifted copy would go unnoticed for a release. So every
 * embedded string is compared against the file it was generated from, and the recipe is asserted to
 * be SOURCED rather than copied.
 */
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { BEGIN, END } = await import(
  pathToFileURL(join(root, 'scripts/gen-launcher-text.mjs')).href);
const launcher = readFileSync(join(root, 'bootstrap.sh'), 'utf8');
const ps1Raw = readFileSync(join(root, 'bootstrap.ps1'), 'utf8');
// The BOM is a byte of the file, not of the text (see the BOM test below for why it is
// there). Stripped once, here, so no other assertion has to know about it.
const ps1 = ps1Raw.replace(/^\uFEFF/, '');
const remedies = JSON.parse(readFileSync(join(root, 'tools/snowarch/lib/remedies.json'), 'utf8'));
const text = JSON.parse(readFileSync(join(root, 'tools/snowarch/lib/text.json'), 'utf8'));
const config = JSON.parse(readFileSync(join(root, 'engine.config.json'), 'utf8'));

/** The value of a single-quoted shell assignment in the generated region. */
function shellVar(name) {
  const m = new RegExp(`^${name}='((?:[^']|'\\\\'')*)'$`, 'm').exec(launcher);
  assert.ok(m, `${name} is not assigned in bootstrap.sh`);
  return m[1].replace(/'\\''/g, "'");
}

/** The same, for PowerShell: `$Name = '…'`, where an embedded quote is doubled. */
function psVar(name) {
  const m = new RegExp(`^\\$${name} = '((?:[^']|'')*)'\\r?$`, 'm').exec(ps1);
  assert.ok(m, `$${name} is not assigned in bootstrap.ps1`);
  // CRLF → LF before comparing. The FILE is CRLF because `.gitattributes` says so, and a
  // multi-line sentence inside it therefore carries CRLF too — that is the file's line endings,
  // not a different sentence. What is compared is the text.
  return m[1].replace(/''/g, "'").replace(/\r\n/g, '\n');
}

test('every embedded sentence equals the file it was generated from', async () => {
  const sentences = await import(
    pathToFileURL(join(root, 'tools/snowarch/lib/net-sentences.mjs')).href);

  assert.equal(shellVar('SERVER_KEY'), config.mcp.serverKey);
  assert.equal(shellVar('MSG_NODE_DARWIN'), remedies.node.darwin);
  assert.equal(shellVar('MSG_NODE_LINUX'), remedies.node.linux);
  assert.equal(shellVar('MSG_GIT_DARWIN'), remedies.git.darwin);
  assert.equal(shellVar('MSG_GIT_LINUX'), remedies.git.linux);
  assert.equal(shellVar('MSG_CLAUDE'), remedies.claudeCode.default);
  // ARC-09-C270 — a Claude Code that is installed and whose folder is not on PATH: the fix for each platform bash can name, and
  // the sentence that says where it is, with the path as a slot (`printf` takes `%s`).
  const claudeInstall = await import(pathToFileURL(join(root, 'tools/snowarch/lib/claude-install.mjs')).href);
  assert.equal(shellVar('MSG_CLAUDE_PATH_DARWIN'), remedies.claudeCode.offPath.darwin);
  assert.equal(shellVar('MSG_CLAUDE_PATH_LINUX'), remedies.claudeCode.offPath.linux);
  assert.equal(shellVar('MSG_CLAUDE_PATH_WIN'), remedies.claudeCode.offPath.win32);
  assert.equal(shellVar('MSG_CLAUDE_PATH_FMT'), claudeInstall.offPathSentence('%s'));
  assert.equal(shellVar('MSG_NET'), remedies.network.default);
  // ARC-03's network vocabulary, not a second phrasing of it. ARC-09-C29: the host is a SLOT, so
  // the launcher fills in whichever corpus remote is configured — `printf` takes `%s`.
  assert.equal(shellVar('MSG_DNS_FMT'), sentences.dnsFailure('%s'));
  assert.equal(shellVar('MSG_UPSTREAM_LOCAL'), sentences.localUpstream);
  assert.equal(shellVar('MSG_UPSTREAM_SCHEME_FMT'), sentences.unprobeableUpstream('%s'));
  assert.equal(shellVar('MSG_TLS'), sentences.tlsIntercepted({ tool: sentences.TOOL.git }));
  // ARC-06-S09's closing block, including the newlines inside it.
  assert.equal(shellVar('MSG_DOCTOR'), text.doctorUnavailable);
  assert.equal(shellVar('MSG_MODE'), text.modeDesign);
  assert.equal(shellVar('MSG_NEXT'), text.posix.nextDesign);
});

test('the generated region is current — the check the generator itself runs', () => {
  const r = spawnSync(process.execPath, [join(root, 'scripts/gen-launcher-text.mjs'), '--check'],
    { encoding: 'utf8', cwd: root });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /region\(s\) current/);
});

test('the recipe is SOURCED, not copied — there is only one copy of those commands', () => {
  assert.match(launcher, /^\. "\$ROOT\/tools\/snowarch\/launcher\/docs-recipe\.sh"$/m);
  // The recipe's own distinctive line must appear in the recipe file and nowhere in the launcher.
  const copies = (launcher.match(/sparse-checkout set/g) ?? []).length;
  assert.equal(copies, 0, 'the launcher carries its own copy of the recipe');
  const recipe = readFileSync(join(root, 'tools/snowarch/launcher/docs-recipe.sh'), 'utf8');
  assert.match(recipe, /sparse-checkout set/);
  // ...and it calls the functions that file defines.
  for (const fn of ['docs_recipe_sparse', 'docs_recipe_full']) {
    assert.ok(launcher.includes(fn), `${fn} is never called`);
    assert.ok(recipe.includes(`${fn}()`), `${fn} is not defined by the recipe file`);
  }
});

test('bash 3.2 — none of the forbidden constructs appears', () => {
  // macOS ships bash 3.2 and always will; every one of these is 4.0+ or a non-POSIX tool, and
  // each would fail on the exact machine this launcher exists for.
  const forbidden = [
    [/\bdeclare -A\b/, 'associative arrays'],
    [/\bmapfile\b|\breadarray\b/, 'mapfile/readarray'],
    [/\$\{[A-Za-z_][A-Za-z0-9_]*,,\}/, '${var,,}'],
    [/\[\[.*=~.*\]\]/, '[[ =~ ]]'],
    [/(^|[^-\w])curl\b/, 'curl'],
    [/(^|[^-\w])jq\b/, 'jq'],
    [/(^|[^-\w])python[0-9]?\b/, 'python'],
    [/(^|[^-\w])timeout\b/, 'timeout'],
    [/\bsort -V\b/, 'sort -V (absent on BSD)'],
  ];
  const body = launcher.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
  for (const [pattern, name] of forbidden) {
    assert.ok(!pattern.test(body), `bootstrap.sh uses ${name}`);
  }
  // Not vacuous: the same scan finds a planted one.
  assert.ok(forbidden[0][0].test('declare -A x'));
});

test('the file is executable, LF-only, and parses under bash', () => {
  assert.ok(!launcher.includes('\r'), 'CRLF line endings');
  assert.equal(launcher.at(-1), '\n');
  if (process.platform !== 'win32') {
    assert.ok((statSync(join(root, 'bootstrap.sh')).mode & 0o111) !== 0, 'the executable bit is not committed');
  }
  // `bash -n` is the parse; the run itself is CI's job, with Node stripped from PATH.
  assert.doesNotThrow(() => execFileSync('bash', ['-n', join(root, 'bootstrap.sh')], { stdio: 'pipe' }));
});

// ARC-11-C2 — the two copyright-notice lines every owned source file carries (tests/source-headers.test.mjs) are
// not counted by the budgets below: a budget stops a launcher becoming an application, and a notice is not code.
const NOTICE_LINES = (text) => text.replace(/\r/g, '').split('\n')
  .filter((l) => /^# (Copyright 2026 Cvetomir Grigorov\. |snowarch — AI ServiceNow Architect\. )/.test(l)).length;

test('the launcher is short — it is a launcher, not a second implementation', () => {
  const lines = launcher.split('\n').filter((l, i, a) => !(i === a.length - 1 && l === '')).length - NOTICE_LINES(launcher);
  const generated = launcher.slice(launcher.indexOf('# text-begin'),
    launcher.indexOf('# text-end')).split('\n').length + 1;
  // The story's budget is 180 and assumed the recipe was EMBEDDED; the ruling moved it out to a
  // sourced file, and added a generated region in its place. Hand-written lines are what a reader
  // has to hold in their head, so that is what is measured — with the total reported beside it.
  // Raised 180 → 185 (total 200 → 206) when the S14 ruling made the launcher RECORD the B02
  // duration it already measured: three lines of comment saying that timing a step and caching one
  // are different claims, and one more line to keep the elapsed seconds in a variable rather than
  // calling `date` twice. Same trade as bootstrap.ps1's 250 → 265 — the budget exists to stop a
  // launcher becoming an application, and the measured total is printed either way.
  //
  // Raised 185 → 195 (total 206 → 217) by ARC-09-C29: B00 used to probe one hardcoded URL, and now
  // probes the CONFIGURED corpus remote — which is three outcomes rather than one (probe it; say it
  // is local; say it is a scheme this probe cannot speak). Ten lines for a `case` with three arms
  // and two comments, after the first draft was trimmed from fourteen by using parameter expansion
  // instead of two `sed` subshells. Three more for a `file://` arm the first draft folded into the
  // scheme arm — which reported a local upstream as an unspeakable remote, and the case below
  // caught it in one run. The alternative was a launcher that keeps a check simple by making it
  // untrue, which is the defect C29 exists to remove.
  //
  // Raised 198 → 209 (total 220 → 231) by ARC-03-C1. Eleven lines, seven of them the comment: the
  // recipe's exit status used to be its final `echo`'s, so a transient 408 at the fetch or the
  // checkout was swallowed and `|| die B02` never fired. Fixing that made `|| die` reachable, which
  // made the directory a failed clone leaves behind matter — MSG_NET says "re-run", and a re-run
  // died on "already exists and is not an empty directory". Three lines remember whether the corpus
  // was there BEFORE this run so a failure removes only what this run created. The comment is the
  // part a reader needs: `rm -rf` in a launcher must say who is allowed to run it.
  //
  // Raised 209 → 214 (total 238) by ARC-09-C259. Five lines for the disk check's unit: the launcher printed GiB as "GB" and refused
  // at 1 GiB while the page, the doctor and B00 said gigabytes of 10^9 bytes, so the floor is now a number of bytes with a name
  // (DISK_FLOOR_BYTES, the same bytes as B00.mjs's DISK_SPARSE and bootstrap.ps1's $DiskFloorBytes, which tests/size-unit.test.mjs
  // reads in all three files), a name for the gigabyte it prints, two lines of comment saying so, and one `case` that keeps an
  // empty or non-numeric `df` answer a refusal, as the old `[ … ] 2>/dev/null` made it, now that the number is multiplied first.
  //
  // Raised 214 → 220 (total 238 → 248) by ARC-09-C270. Six hand-written lines and four generated ones for a fact the launcher could not
  // see: a Claude Code the native installer put in ~/.local/bin and PATH does not name was told to "install Claude Code", which the
  // reader had just done. The hand-written lines are two of comment, the file's name (`.exe` on Git Bash), and the `if` that looks for
  // it only when there is no `claude` on PATH at all; the generated ones are the fix for each of the three platforms and the sentence.
  //
  // Raised 220 → 221 (total 248 → 251) by ARC-09-C387: one arm for the certificate that Windows could not check, and two generated lines,
  // its sentence and the Remedy line of a certificate.
  //
  // Raised 221 → 222 (total 251 → 252) by ARC-09-C393: git is asked whether it works in this folder before it is asked what differs.
  // Raised 222 → 225 by ARC-09-C389: a Node.js that is too old is said with its version and its place, not as one that is not there.
  // Raised 225 → 230 by ARC-09-C393: a certificate that Windows itself does not trust, and the exit code of `git diff`, of which only 1 is "it differs".
  assert.ok(lines - generated <= 230,
    `${lines - generated} hand-written lines (${lines} total, ${generated} generated)`);
  // Raised 231 → 233 (total only; the hand-written count is unchanged) by ARC-09-C157: two GENERATED lines, the
  // folder slot MSG_ROOT_SLOT and the Next block's second line, because the line now names the folder `claude`
  // has to start in. The one hand-written line that prints it changed in place.
  // Raised 233 → 238 by ARC-09-C259: the five hand-written lines above. Raised 238 → 248 by ARC-09-C270: its six and four. Raised 248 → 252 by ARC-09-C387 and C393, 252 → 255 by ARC-09-C389, 255 → 261 by ARC-09-C393.
  assert.ok(lines <= 261, `${lines} total lines`);
});

test('the state and the cache bash writes are the ones Node reads', async () => {
  // The launcher writes S03's schema and S08's cache by heredoc. A Node test loads both through the
  // real readers rather than parsing them here: "it is valid JSON" is not the claim — "the module
  // that consumes it accepts it" is.
  const { loadState, assertStorable } = await import(
    pathToFileURL(join(root, 'tools/snowarch/lib/state.mjs')).href);
  const { COMPATIBILITY_KEYS } = await import(
    pathToFileURL(join(root, 'tools/snowarch/lib/doctor-cache.mjs')).href);

  const fixture = JSON.parse(readFileSync(join(root, 'tests/fixtures/bash-written-state.json'), 'utf8'));
  assert.equal(fixture.state.writer, 'bash');
  assert.equal(fixture.state.version, 1);
  assert.doesNotThrow(() => assertStorable(fixture.state), 'the guard rejects what bash wrote');
  for (const key of COMPATIBILITY_KEYS) {
    assert.ok(key in fixture.cache, `the bash cache is missing ${key}`);
  }
  assert.equal(fixture.cache.writer, 'bootstrap');
  assert.equal(typeof loadState, 'function');
});

test('the Windows launcher carries the same sentences, in PowerShell syntax', async () => {
  const sentences = await import(
    pathToFileURL(join(root, 'tools/snowarch/lib/net-sentences.mjs')).href);

  assert.equal(psVar('SERVER_KEY'), config.mcp.serverKey);
  // ARC-09-C389 — the wrong folder is said before the hand-over to Node, so the launcher's own words are the ones a Windows user reads.
  assert.equal(psVar('MSG_ROOT_WIN'), remedies.root.win32);
  assert.match(ps1, /Die 'B00' 'not at the repository root' \$MSG_ROOT_WIN\.Replace\(\$MSG_ROOT_SLOT, \$Root\) 3/);
  assert.equal(psVar('MSG_NODE_WIN'), remedies.node.win32);
  assert.equal(psVar('MSG_GIT_WIN'), remedies.git.win32);
  assert.equal(psVar('MSG_CLAUDE'), remedies.claudeCode.default);
  // ARC-09-C270 — the Windows fix for an installed Claude Code whose folder is not on PATH, and the sentence with the path as a slot.
  const claudeInstall = await import(pathToFileURL(join(root, 'tools/snowarch/lib/claude-install.mjs')).href);
  assert.equal(psVar('MSG_CLAUDE_PATH_WIN'), remedies.claudeCode.offPath.win32);
  assert.equal(psVar('MSG_CLAUDE_PATH_FMT'), claudeInstall.offPathSentence('{0}'));
  assert.equal(psVar('MSG_NET'), remedies.network.default);
  // PowerShell's `-f` takes `{0}` where printf takes `%s`: one sentence, two placeholder spellings.
  assert.equal(psVar('MSG_DNS_FMT'), sentences.dnsFailure('{0}'));
  assert.equal(psVar('MSG_UPSTREAM_LOCAL'), sentences.localUpstream);
  assert.equal(psVar('MSG_UPSTREAM_SCHEME_FMT'), sentences.unprobeableUpstream('{0}'));
  assert.equal(psVar('MSG_TLS'), sentences.tlsIntercepted({ tool: sentences.TOOL.git }));
  assert.equal(psVar('MSG_REVOKED'), sentences.REVOCATION_UNCHECKED);
  assert.equal(psVar('MSG_WINDOWS_CERT'), sentences.UNTRUSTED_BY_WINDOWS);
  assert.equal(psVar('MSG_CERT'), sentences.CERTIFICATE_FOR_GIT);
  assert.equal(psVar('MSG_DOCTOR'), text.doctorUnavailable);
  assert.equal(psVar('MSG_MODE'), text.modeDesign);
  // The WINDOWS spellings, because this launcher runs where `.\bootstrap.cmd` is what works.
  assert.equal(psVar('MSG_NEXT'), text.windows.nextDesign);
  assert.match(psVar('MSG_NEXT'), /snowarch\.cmd mode live/);
  // ...and the two launchers agree on everything that is not a spelling.
  assert.equal(psVar('MSG_DOCTOR'), shellVar('MSG_DOCTOR'));
  // The two placeholder spellings differ BY DESIGN; what must match is the sentence around them.
  const slotless = (v) => v.replace('{0}', '<host>').replace('%s', '<host>');
  assert.equal(slotless(psVar('MSG_DNS_FMT')), slotless(shellVar('MSG_DNS_FMT')));
  assert.equal(psVar('MSG_UPSTREAM_LOCAL'), shellVar('MSG_UPSTREAM_LOCAL'));
  assert.equal(slotless(psVar('MSG_UPSTREAM_SCHEME_FMT')), slotless(shellVar('MSG_UPSTREAM_SCHEME_FMT')));
});

test('the PowerShell recipe is dot-sourced, not copied', () => {
  assert.match(ps1, /^\. "\$Root\\tools\\snowarch\\launcher\\docs-recipe\.ps1"\r?$/m);
  assert.equal((ps1.match(/sparse-checkout set/g) ?? []).length, 0,
    'the Windows launcher carries its own copy of the recipe');
  const recipe = readFileSync(join(root, 'tools/snowarch/launcher/docs-recipe.ps1'), 'utf8');
  for (const fn of ['Invoke-DocsRecipeSparse', 'Invoke-DocsRecipeFull']) {
    assert.ok(ps1.includes(fn), `${fn} is never called`);
    assert.ok(recipe.includes(`function ${fn}`), `${fn} is not defined by the recipe file`);
  }
});

test('PowerShell 5.1 — none of the 7-only constructs appears', () => {
  // Every one of these is PowerShell 7 and would fail on the exact machine this file exists for:
  // Windows 10/11 ships 5.1 and nothing else is guaranteed.
  const body = ps1.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
  const forbidden = [
    [/\?\?/, 'the ?? operator'],
    [/\)\s*\?\s*[^:\n]+:\s/, 'the ternary operator'],
    [/-AsHashtable/, '-AsHashtable'],
    [/\bpwsh\b/, 'pwsh (5.1 is what Windows has)'],
    [/\bConvertFrom-Json\b[^\n]*-Depth/, 'ConvertFrom-Json -Depth (7 only)'],
  ];
  for (const [pattern, name] of forbidden) {
    assert.ok(!pattern.test(body), `bootstrap.ps1 uses ${name}`);
  }
  // Not vacuous.
  assert.ok(forbidden[0][0].test('$x = $a ?? $b'));
  assert.ok(forbidden[3][0].test('pwsh -File x.ps1'));
  // ...and it declares the mode it was written for.
  assert.match(ps1, /Set-StrictMode -Version 2\.0/);
  assert.match(ps1, /\$ErrorActionPreference = 'Stop'/);
});

test('the cmd wrappers are exactly the story\'s, and they call powershell not pwsh', () => {
  const cmd = readFileSync(join(root, 'bootstrap.cmd'), 'utf8');
  const sn = readFileSync(join(root, 'snowarch.cmd'), 'utf8');

  assert.match(cmd, /powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0bootstrap\.ps1" %\*/);
  // `-ExecutionPolicy Bypass` is what makes a double-click work under the default Restricted
  // policy; without it the .ps1 cannot run at all on a stock Windows machine.
  assert.match(cmd, /set "RC=%ERRORLEVEL%"/);
  // The pause fires only on a double-click with no arguments — otherwise the window would close
  // before anyone could read the summary.
  assert.match(cmd, /echo %CMDCMDLINE% \| find \/i "%~nx0" >nul && if "%~1"=="" pause/);
  assert.match(cmd, /endlocal & exit \/b %RC%/);

  // ARC-09-C389 — with Node.js 20 or later no PowerShell is started, so a script policy of the company does not stop the installer; everything
  // else falls to the PowerShell line, and both ways meet before the exit code is read. The number is the floor of engine.config.json.
  const floor = Number(config.floors.node.split('.')[0]);
  const lines = cmd.split(/\r?\n/);
  const at = (start) => { const i = lines.findIndex((l) => l.startsWith(start)); assert.ok(i >= 0, `bootstrap.cmd has no line "${start}"`); return i; };
  assert.equal(lines[at('node.exe -e')], `node.exe -e "process.exit(+process.versions.node.split('.')[0]>=${floor}?0:1)" >nul 2>nul || goto :powershell`);
  assert.equal(lines[at('where node.exe')], 'where node.exe >nul 2>nul || goto :powershell');
  assert.equal(lines[at('node.exe "')], 'node.exe "%~dp0tools\\snowarch\\bin\\snowarch.mjs" bootstrap %* & goto :done');
  assert.deepEqual(['where node.exe', 'node.exe -e', 'node.exe "', ':powershell', 'powershell -NoProfile', ':done', 'set "RC='].map(at),
    [...['where node.exe', 'node.exe -e', 'node.exe "', ':powershell', 'powershell -NoProfile', ':done', 'set "RC='].map(at)].sort((a, b) => a - b));

  assert.match(sn, /where node >nul 2>nul \|\|/);
  // ARC-09-C194 — node and the exit on ONE line: cmd has read the exit before node runs, so an upgrade that replaces
  // this file cannot leave cmd reading a second line from the new file at the old offset. The exit is the one form the
  // Windows cells measured handing back node's code under `cmd /c`: `exit /b` and `goto :eof` gave 0 there, and a
  // `%ERRORLEVEL%` read on the same line expands before node runs.
  assert.match(sn, /^node "%~dp0tools\\snowarch\\bin\\snowarch\.mjs" %\* & call exit \/b %%ERRORLEVEL%%\r?$/m);
  assert.equal(/^exit \/b %ERRORLEVEL%/m.test(sn), false, 'the exit is on a line of its own again');

  // A missing Node is exit 3, and this asserts the CODE PATH rather than the sentence.
  //
  // It used to be `assert.match(sn, /exit \/b 3\)/)`, which matched
  // `(echo … ^& exit /b 3)` — and inside a parenthesised block that `^&` is ESCAPED, so
  // "exit /b 3" was part of the echoed TEXT. The launcher printed the words and fell through to
  // `node`, which is not there, and returned cmd's 9009. The test passed for three ARCs because it
  // was reading a message, and the CI cell that would have caught it was dead code — invoked
  // without `call`, so the assertion on the next line never ran (ARC-09-S04).
  const branch = sn.slice(sn.indexOf('where node'));
  assert.match(branch, /\|\| goto :no_node/, 'the no-Node branch must LEAVE, not fall through');
  assert.match(sn, /^:no_node$/m);
  const label = sn.slice(sn.indexOf('\n:no_node'));
  assert.match(label, /^exit \/b 3$/m, 'the no-Node path does not exit 3');
  // ARC-09-C389 — and it says how to get Node.js, in the words of the table, as the POSIX launcher does.
  assert.ok(label.split(/\r?\n/).includes(`echo   ${remedies.node.win32}`), 'no way to get Node.js on Windows');
  // ...and the code is not inside the message, which is the mistake that hid for three ARCs.
  const echoed = /^echo snowarch: .*$/m.exec(label)?.[0] ?? '';
  assert.equal(/exit \/b/.test(echoed), false, 'the exit code is part of the printed sentence again');

  for (const [name, body] of [['bootstrap.cmd', cmd], ['snowarch.cmd', sn]]) {
    assert.ok(!/\bpwsh\b/.test(body), `${name} reaches for pwsh`);
  }
});

test('the Windows files arrive CRLF in every checkout', () => {
  // `git ls-files --eol` is the authority, and what it must say is `w/crlf` — the WORKING TREE,
  // which is what actually runs. A lone LF in a `.cmd` is a batch file that stops at the first
  // line, on a machine with no other launcher to fall back to.
  //
  // The story's criterion 8 also expects `i/crlf`, and that one cannot hold: `text eol=crlf` — the
  // attribute ARC-01-S07 chose — normalises to LF in the INDEX and converts on checkout, which is
  // the whole point of it. `i/crlf` would require `-text`, which turns normalisation off entirely
  // and is a worse choice for a repository three platforms clone. So the assertion is on the
  // property that matters and on the attribute that produces it.
  const out = execFileSync('git', ['ls-files', '--eol', 'bootstrap.ps1', 'bootstrap.cmd', 'snowarch.cmd'],
    { cwd: root, encoding: 'utf8' });
  const rows = out.split('\n').filter(Boolean);
  assert.equal(rows.length, 3, out);
  for (const row of rows) {
    assert.match(row, /w\/crlf/, `${row} does not reach a checkout as CRLF`);
    assert.match(row, /attr\/text eol=crlf/, `${row} is missing the attribute that makes it so`);
  }
  const attrs = readFileSync(join(root, '.gitattributes'), 'utf8');
  assert.match(attrs, /\*\.ps1 text eol=crlf/);
  assert.match(attrs, /\*\.cmd text eol=crlf/);
  // ...and bootstrap.sh is LF for the same reason, from the other side.
  const sh = execFileSync('git', ['ls-files', '--eol', 'bootstrap.sh'], { cwd: root, encoding: 'utf8' });
  assert.match(sh, /w\/lf/, 'the POSIX launcher must not arrive CRLF');
});

test('Git Bash gets the Windows remedies, and the region followed it back', () => {
  // ARC-06-S12's ruling (4): `platform()` answered `linux` for MINGW/MSYS, so a Windows user
  // running the POSIX launcher was told to `apt install git`. The arm is the fix; the interesting
  // half is that the generated region needed NO edit — S11's derivation rule saw the two new
  // references and put the sentences back on the next generate.
  assert.match(launcher, /MINGW\*\|MSYS\*\|CYGWIN\*\) echo win32/);
  assert.match(launcher, /^MSG_NODE_WIN=/m);
  assert.match(launcher, /^MSG_GIT_WIN=/m);
  assert.equal(shellVar('MSG_NODE_WIN'), remedies.node.win32);
  assert.equal(shellVar('MSG_GIT_WIN'), remedies.git.win32);
  // ...and the three arms each pick a different pair, rather than one arm shadowing the rest.
  const arms = launcher.match(/^\s*(darwin|win32|\*)\)\s+NODE_REMEDY="\$(\w+)" ; GIT_REMEDY="\$(\w+)"/gm) ?? [];
  assert.equal(arms.length, 3, `expected three platform arms, found ${arms.length}`);
  assert.equal(new Set(arms.map((a) => a.split('NODE_REMEDY=')[1])).size, 3);
  // ARC-09-C270 — and the same three arms pick the Claude Code PATH fix, one each.
  const claudeArms = launcher.match(/^\s*(?:darwin|win32|\*)\)[^\n]*CLAUDE_PATH_REMEDY="\$(MSG_CLAUDE_PATH_\w+)"/gm) ?? [];
  assert.deepEqual(claudeArms.map((a) => a.match(/\$(MSG_CLAUDE_PATH_\w+)"/)[1]),
    ['MSG_CLAUDE_PATH_DARWIN', 'MSG_CLAUDE_PATH_WIN', 'MSG_CLAUDE_PATH_LINUX']);
});

test('ARC-09-C270 — bootstrap.sh tells a Claude Code that is installed and not on PATH from one that is not there, and leaves one that is on PATH alone', {
  // bootstrap.sh is the POSIX launcher; the .ps1 twin is proved by the Windows step in ci.yml, which runs the real file.
  skip: process.platform === 'win32' ? 'POSIX launcher; the .ps1 is proved in CI' : false,
}, () => {
  const dir = tempDir('launcher-c270-');
  const bin = join(dir, 'bin');
  const home = join(dir, 'home');
  const nativeFolder = join(home, '.local', 'bin');
  const run = (path) => spawnSync('bash', [join(dir, 'bootstrap.sh'), '--mode', 'design', '--yes', '--docs', 'skip'],
    { cwd: dir, encoding: 'utf8', env: { PATH: path, HOME: home, TERM: 'dumb' } });
  const bare = `${bin}:/usr/bin:/bin`;
  try {
    mkdirSync(join(dir, 'tools/snowarch/launcher'), { recursive: true });
    mkdirSync(bin, { recursive: true });
    mkdirSync(home, { recursive: true });
    for (const f of ['bootstrap.sh', 'engine.config.json']) copyFileSync(join(root, f), join(dir, f));
    copyFileSync(join(root, 'tools/snowarch/launcher/docs-recipe.sh'), join(dir, 'tools/snowarch/launcher/docs-recipe.sh'));
    writeFileSync(join(bin, 'git'), '#!/bin/sh\necho "git version 2.44.0"\n', { mode: 0o755 });
    // What both halves rest on: with this PATH there is no claude, and no node to hand the run over to.
    for (const tool of ['claude', 'node']) {
      assert.notEqual(spawnSync('sh', ['-c', `command -v ${tool}`], { env: { PATH: bare } }).status, 0, `a ${tool} on this PATH makes the case measure nothing`);
    }
    const plat = process.platform === 'darwin' ? 'darwin' : 'linux';

    // Nothing in ~/.local/bin: the words the launcher has always had.
    const none = run(bare);
    assert.equal(none.status, 3, none.stdout + none.stderr);
    assert.match(none.stdout, /^FAIL B00: Claude Code not found on PATH$/m);
    assert.ok(none.stdout.includes(`Remedy: ${remedies.claudeCode.default}`), none.stdout);

    // The native install is there and its folder is not on PATH.
    mkdirSync(nativeFolder, { recursive: true });
    writeFileSync(join(nativeFolder, 'claude'), '#!/bin/sh\necho "2.1.300 (Claude Code)"\n', { mode: 0o755 });
    const off = run(bare);
    assert.equal(off.status, 3, off.stdout + off.stderr);
    assert.ok(off.stdout.includes(`FAIL B00: Claude Code is installed at ${join(nativeFolder, 'claude')}, but that folder is not on PATH`), off.stdout);
    assert.ok(off.stdout.includes(`Remedy: ${remedies.claudeCode.offPath[plat]}`), off.stdout);
    assert.doesNotMatch(off.stdout, /install Claude Code|not found on PATH/);

    // With the folder on PATH it is Claude Code, and the launcher reads its version as it always did.
    const on = run(`${nativeFolder}:${bare}`);
    assert.match(on.stdout, /^ok B00 claudeCode: 2\.1\.300$/m, on.stdout + on.stderr);
    assert.doesNotMatch(on.stdout, /folder is not on PATH/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('each launcher declares the sentences it uses, and only those', () => {
  // Both linters call an assigned-never-read variable a defect — shellcheck SC2034 and
  // PSScriptAnalyzer PSUseDeclaredVarsMoreThanAssignments — and the first version of this
  // generator wrote every sentence into both files, so `bootstrap.sh` declared the `winget`
  // remedies it can never print and `bootstrap.ps1` the `brew` ones. Six findings, one cause.
  // The region is now derived from each file's own references, which is why this holds.
  // `bootstrap.sh` DOES carry the Windows remedies now — S12 gave it a Git Bash arm that prints
  // them, and the region followed. The rule is unchanged: declared iff used.
  assert.ok(!/^\$MSG_NODE_DARWIN = /m.test(ps1), 'bootstrap.ps1 declares a macOS remedy it never prints');
  assert.ok(!/^\$MSG_GIT_LINUX = /m.test(ps1), 'bootstrap.ps1 declares a Linux remedy it never prints');

  // The other half, and the one that matters: everything a file DOES mention is defined. A
  // generator that simply wrote fewer lines would pass the four assertions above.
  for (const [name, doc, assign] of [['bash', launcher, (n) => new RegExp(`^${n}=`, 'm')],
    ['powershell', ps1, (n) => new RegExp(`^\\$${n} = `, 'm')]]) {
    const used = new Set([...doc.matchAll(/\$\{?(MSG_[A-Z_]+|SERVER_KEY)\}?/g)].map((m) => m[1]));
    assert.ok(used.size >= 6, `${name}: only ${used.size} sentences referenced — is the regex right?`);
    for (const n of used) assert.match(doc, assign(n), `${name}: ${n} is used but never assigned`);
  }
});

/**
 * The installer puts an edited product file back before it does anything else, bootstrap.cmd too, while cmd is in the middle of it. cmd goes on at the
 * byte where it was: with `chcp 65001` on top (12 bytes with its line end) that was the `:powershell` line, and the installer ran a second time.
 */
test('ARC-09-C389 — bootstrap.cmd that is replaced while it runs ends once, with the exit code of Node',
  { skip: process.platform === 'win32' ? false : 'needs cmd.exe' }, () => {
    const dir = tempDir('bootstrap-replaced-');
    try {
      const shipped = readFileSync(join(root, 'bootstrap.cmd'), 'utf8').replace(/\r?\n/g, '\r\n');
      mkdirSync(join(dir, 'tools/snowarch/bin'), { recursive: true });
      writeFileSync(join(dir, 'shipped.cmd'), shipped);
      writeFileSync(join(dir, 'tools/snowarch/bin/snowarch.mjs'),
        `import { copyFileSync } from 'node:fs';\nconsole.log('NODE RAN');\ncopyFileSync('shipped.cmd', 'bootstrap.cmd');\nprocess.exitCode = 7;\n`);
      writeFileSync(join(dir, 'bootstrap.ps1'), "Write-Output 'POWERSHELL RAN'\r\nexit 0\r\n");
      for (const own of ['chcp 65001\r\n', 'set HTTPS_PROXY=http://proxy.corp.example:8080\r\n']) {
        writeFileSync(join(dir, 'bootstrap.cmd'), own + shipped);
        // unlicensed start: a stand-in for the installer in a folder of its own; only the batch file is the product's
        const r = spawnSync('cmd.exe', ['/d', '/c', '.\\bootstrap.cmd', '--mode', 'design'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
        assert.match(r.stdout, /NODE RAN/, own);
        assert.doesNotMatch(r.stdout, /POWERSHELL RAN/, own);
        assert.doesNotMatch(r.stderr, /not recognized/, own);
        assert.equal(r.status, 7, own + r.stdout + r.stderr);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

test('a launcher that names a sentence the generator does not have is an error, not a silence', () => {
  // The failure this guards: a typo'd `$MSG_NET_WORK` would simply not be written, and the
  // launcher would print an empty remedy on the one machine that needed it.
  const dir = tempDir('launcher-gen-');
  try {
    mkdirSync(join(dir, 'tools/snowarch/lib'), { recursive: true });
    // ARC-09-C270: claude-install.mjs is the generator's fifth input, the sentence for a Claude Code whose folder is not on PATH.
    for (const f of ['net-sentences.mjs', 'size.mjs', 'remedies.json', 'text.json', 'claude-install.mjs', 'env-name.mjs']) {
      copyFileSync(join(root, 'tools/snowarch/lib', f), join(dir, 'tools/snowarch/lib', f));
    }
    // The engine takes the masking of a proxy address from the server's build (ARC-09-C371); package.json says that it is a module.
    mkdirSync(join(dir, 'packages/snowarch/dist/servicenow'), { recursive: true });
    for (const f of ['packages/snowarch/package.json', 'packages/snowarch/dist/servicenow/proxy-values.js']) copyFileSync(join(root, f), join(dir, f));
    copyFileSync(join(root, 'engine.config.json'), join(dir, 'engine.config.json'));
    writeFileSync(join(dir, 'bootstrap.sh'),
      `#!/usr/bin/env bash\n${BEGIN}\n${END}\necho "$MSG_NET_WORK"\n`);
    const r = spawnSync(process.execPath, [join(root, 'scripts/gen-launcher-text.mjs'), '--root', dir],
      { encoding: 'utf8' });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /MSG_NET_WORK/);
    // And the same tree without the typo generates cleanly — so the exit 2 was the typo.
    writeFileSync(join(dir, 'bootstrap.sh'),
      `#!/usr/bin/env bash\n${BEGIN}\n${END}\necho "$MSG_NET"\n`);
    const ok = spawnSync(process.execPath, [join(root, 'scripts/gen-launcher-text.mjs'), '--root', dir],
      { encoding: 'utf8' });
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    assert.match(readFileSync(join(dir, 'bootstrap.sh'), 'utf8'), /^MSG_NET=/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the network probe believes git\'s exit code, and says which failure it was', {
  // bootstrap.sh is the POSIX launcher and the stub is a `#!/bin/sh` script; the Windows
  // twin of this assertion is the windows-launcher job, which runs the real .ps1.
  skip: process.platform === 'win32' ? 'POSIX launcher; the .ps1 is proved in CI' : false,
}, () => {
  // The bug this pins, found by the Windows job: `ls-remote --exit-code -h <url> HEAD` matches no
  // HEAD ref, so git exits 2 and prints NOTHING. bash read only stderr and called that reachable;
  // the PowerShell port read only the exit code and called a working network unreachable. Same
  // command, two answers — which is exactly the drift a shared launcher is supposed to prevent.
  // Run against a stubbed git, so the assertion is about the launcher and not about the network.
  const dir = tempDir('launcher-net-');
  const run = (gitExit, gitStderr) => {
    const bin = join(dir, 'bin');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'git'), ['#!/bin/sh',
      'case "$1" in --version) echo "git version 2.44.0" ; exit 0 ;; esac',
      `[ -n "${gitStderr}" ] && echo "${gitStderr}" >&2`,
      `exit ${gitExit}`].join('\n'), { mode: 0o755 });
    return spawnSync('bash', [join(dir, 'bootstrap.sh'),
      '--mode', 'design', '--yes', '--docs', 'skip', '--skip-claude-check'],
    { cwd: dir, encoding: 'utf8', env: { PATH: `${bin}:/usr/bin:/bin`, HOME: dir, TERM: 'dumb' } });
  };
  try {
    mkdirSync(join(dir, 'tools/snowarch/launcher'), { recursive: true });
    for (const f of ['bootstrap.sh', 'engine.config.json']) copyFileSync(join(root, f), join(dir, f));
    copyFileSync(join(root, 'tools/snowarch/launcher/docs-recipe.sh'),
      join(dir, 'tools/snowarch/launcher/docs-recipe.sh'));

    // Silent non-zero: the case the old `-n "$NET"` test could not see at all.
    const silent = run(2, '');
    assert.equal(silent.status, 3, silent.stdout + silent.stderr);
    assert.match(silent.stdout + silent.stderr, /cannot reach github\.com/);
    // The two classified failures still pick their own sentence, from stderr.
    const dns = run(128, 'fatal: could not resolve host: github.com');
    assert.match(dns.stdout + dns.stderr, /\(DNS\)/);
    const tls = run(128, 'fatal: unable to access: SSL certificate problem: self signed certificate');
    assert.match(tls.stdout + tls.stderr, /TLS interception detected/);
    // ARC-09-C387 — in Windows' words (Git Bash runs this launcher too), and a Remedy line that speaks of the certificate.
    const windows = run(128, 'fatal: unable to access: schannel: failed: SEC_E_UNTRUSTED_ROOT (0x80090325)');
    assert.match(windows.stdout + windows.stderr, /Windows itself does not trust the certificate[\s\S]*root certificate/);
    assert.doesNotMatch(windows.stdout + windows.stderr, /sslCAInfo|sslBackend/);
    const revoked = run(128, 'fatal: unable to access: schannel: failed: CRYPT_E_NO_REVOCATION_CHECK (0x80092012)');
    assert.match(revoked.stdout + revoked.stderr, /could not check whether the certificate was withdrawn/);
    // ...and a reachable network is not reported as a failure — the half that proves the rest.
    const ok = run(0, '');
    assert.match(ok.stdout, /ok B00 network: github\.com reachable/, ok.stdout + ok.stderr);

    // ARC-09-C29 — a LOCAL corpus upstream is not probed, and says so. This is the half that makes
    // the fixture suites hermetic: ten `bootstrapUser` call sites used to need DNS for a host they
    // never contacted, and one network blip took the run with it.
    const config = JSON.parse(readFileSync(join(dir, 'engine.config.json'), 'utf8'));
    const rewrite = (upstream) => writeFileSync(join(dir, 'engine.config.json'),
      `${JSON.stringify({ ...config, docs: { ...config.docs, upstream } }, null, 2)}\n`);

    // `git` here EXITS 1 on any probe: if the launcher probed at all, B00 would FAIL. The
    // assertion is on B00's line rather than on the exit code, because this fixture has no
    // `.mcp.json` and B01 stops the run afterwards for a reason that is not what is being tested.
    rewrite('file:///srv/corpus.git');
    const local = run(1, 'fatal: could not resolve host: example.invalid');
    assert.match(local.stdout, /ok B00 network: corpus upstream is local — no probe/);
    assert.equal(/FAIL B00/.test(local.stdout + local.stderr), false, local.stdout + local.stderr);

    // A scheme this probe cannot speak is remote, and must not claim to be local.
    rewrite('ssh://git@git.corp.example/corpus.git');
    const ssh = run(1, 'fatal: could not resolve host: git.corp.example');
    assert.match(ssh.stdout, /ok B00 network: corpus upstream is ssh — not probed/);
    assert.equal(/FAIL B00/.test(ssh.stdout + ssh.stderr), false, ssh.stdout + ssh.stderr);

    // ...and a MIRROR is probed, and named. The old check passed on github.com and said nothing
    // about the host B02 would actually fetch from.
    rewrite('https://git.corp.example/mirror/ServiceNowDocs.git');
    const mirrorOk = run(0, '');
    assert.match(mirrorOk.stdout, /ok B00 network: git\.corp\.example reachable/);
    const mirrorDns = run(128, 'fatal: could not resolve host: git.corp.example');
    assert.equal(mirrorDns.status, 3, 'a DNS failure on the configured host is still a B00 refusal');
    assert.match(mirrorDns.stdout + mirrorDns.stderr,
      /cannot reach git\.corp\.example \(DNS\)/, 'the DNS sentence names the configured host');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('and the Windows launcher runs the same probe, with the same flags', () => {
  // CI runs it; this is what stops the two from parting company between runs.
  const flags = /ls-remote --exit-code (-h )?/;
  const sh = flags.exec(launcher);
  const ps = flags.exec(ps1);
  assert.ok(sh && ps, 'one of the launchers no longer probes with ls-remote');
  assert.equal(sh[1], undefined, 'bootstrap.sh passes -h, which makes --exit-code meaningless');
  assert.equal(ps[1], undefined, 'bootstrap.ps1 passes -h, which makes --exit-code meaningless');
  for (const doc of [launcher, ps1]) {
    assert.match(doc, /http\.lowSpeedLimit=1000/);
    assert.match(doc, /GIT_TERMINAL_PROMPT/);
  }
});

test('no argument to a native command carries an embedded double quote', () => {
  // PowerShell 5.1 rewrites native-command arguments cmd-style on the way out, and a `"` inside
  // one does not survive: `node -p 'process.versions.node.split(".")[0]'` reached node as
  // `split(.)[0]`, so the launcher decided Node was unusable on a machine that had it. Found by
  // CI on the run WITH Node — the Node-free cells could never have shown it.
  const calls = [...ps1.matchAll(/^\s*(?:\$\w+ = )?(?:\(|Native \{ )?& (node|git|claude)\b([^\r\n]*)/gm)];
  assert.ok(calls.length >= 3, `only ${calls.length} native calls found — is the regex right?`);
  for (const [line, cmd, args] of calls) {
    assert.ok(!/'[^']*"[^']*'/.test(args), `${cmd}: an argument embeds a double quote — ${line.trim()}`);
  }
  // Not vacuous: the shape it is looking for is exactly the one that broke.
  assert.ok(/'[^']*"[^']*'/.test(`& node -p 'process.versions.node.split(".")[0]'`));
});

test('the Windows path never reaches for bash', () => {
  // The CI job rebuilds PATH without Git Bash to prove this from the outside; this proves it from
  // the inside, where no runner is needed. `C:\\Windows\\System32\\bash.exe` (the WSL stub) is on every
  // Windows machine, so the environment can never assert the absence of `bash` itself — only that
  // the launcher does not depend on the Git one.
  const cmd = readFileSync(join(root, 'bootstrap.cmd'), 'utf8');
  const sn = readFileSync(join(root, 'snowarch.cmd'), 'utf8');
  for (const [name, doc] of [['bootstrap.ps1', ps1], ['bootstrap.cmd', cmd], ['snowarch.cmd', sn]]) {
    const body = doc.split('\n').filter((l) => !/^\s*(#|rem )/i.test(l)).join('\n');
    assert.ok(!/\b(bash|sh\.exe|bootstrap\.sh)\b/.test(body), `${name} invokes a POSIX shell`);
  }
});

test('bootstrap.ps1 carries a UTF-8 BOM, because 5.1 reads a file without one as ANSI', () => {
  const bytes = readFileSync(join(root, 'bootstrap.ps1'));
  assert.deepEqual([...bytes.subarray(0, 3)], [0xEF, 0xBB, 0xBF],
    'no BOM — PowerShell 5.1 would decode the non-ASCII sentences as the ANSI code page');
  // Not a ritual: the file genuinely contains characters that mojibake without it. If this ever
  // fails, the BOM is no longer needed and the assertion above should go with it.
  assert.ok(/[^\u0000-\u007F]/.test(ps1), 'bootstrap.ps1 is pure ASCII — the BOM has no subject');
  // ...and the console side of the same problem is handled too, with a catch that says something.
  assert.match(ps1, /\[Console\]::OutputEncoding = \[Text\.Encoding\]::UTF8/);
});

test('every file bootstrap.ps1 dot-sources carries a UTF-8 BOM too: 5.1 decodes each file on its own', () => {
  // ARC-09-C244 — docs-recipe.ps1 had none. 5.1 read its em dash as `â€”`, and PowerShell takes the last of those
  // characters for a double quote: the attribution string ended early, and `function Invoke-DocsRecipeFull` fell
  // inside a string ("The term 'Invoke-DocsRecipeFull' is not recognized", the Windows no-node cell). The sparse
  // function still ran, so nothing failed until the whole corpus became the default.
  const sourced = [...ps1.matchAll(/^\. "\$Root\\(.+?)"\r?$/gm)].map((m) => m[1].split('\\').join('/'));
  assert.ok(sourced.length > 0, 'bootstrap.ps1 dot-sources nothing — the test has no subject');
  for (const rel of sourced) {
    assert.deepEqual([...readFileSync(join(root, rel)).subarray(0, 3)], [0xEF, 0xBB, 0xBF], `${rel} has no BOM`);
  }
  assert.ok(!/catch \{ \}/.test(ps1), 'an empty catch block (PSAvoidUsingEmptyCatchBlock)');
  // The BOM is declared where the tooling reads it, not just left in the bytes.
  assert.match(readFileSync(join(root, '.editorconfig'), 'utf8'),
    /\[bootstrap\.ps1\]\ncharset = utf-8-bom/);
});

test('the Windows launcher is a launcher too — the budget, with the region reported', () => {
  const lines = ps1.replace(/\r/g, '').split('\n').filter((l, i, a) => !(i === a.length - 1 && l === '')).length
    - NOTICE_LINES(ps1);
  const generated = ps1.replace(/\r/g, '').slice(ps1.replace(/\r/g, '').indexOf('# text-begin'),
    ps1.replace(/\r/g, '').indexOf('# text-end')).split('\n').length + 1;
  // PowerShell is wordier than bash for the same work — `[ordered]@{}` state, typed parameters, a
  // `switch -Regex` — so the budget is its own rather than bash's 180. The total is reported so the
  // number is a measurement rather than a target to game.
  // Raised from 250 to 265 when the one JSON writer landed (`Set-Content -Encoding UTF8` is
  // BOM'd on 5.1, which Node then refuses): eight lines, five of them the comment that records
  // why. Deleting the explanation to hold a number would be the wrong trade — the budget exists
  // to stop a launcher becoming an application, and the total is printed either way.
  // Raised 265 → 278 by ARC-09-C29, for the same probe as bootstrap.sh's 185 → 198.
  // Raised 278 → 298 by ARC-03-C1, for bootstrap.sh's 198 → 209 plus nine lines PowerShell costs
  // for the same work: `$LASTEXITCODE` was never a sound check here — the recipe's two `submodule`
  // steps are allowed to fail, so their exit code condemned a good install, and a fatal step now
  // throws, which no exit-code check sees — so the call moved into `try/catch` (seven lines where
  // bash needs a `|| { … }`), and `Remove-Item -Recurse -Force` with its guard takes three where
  // `rm -rf` takes one.
  // Raised 298 → 302 (total 322) by ARC-09-C259, for bootstrap.sh's 209 → 214 less the `case` PowerShell does not need: two lines of
  // comment, the floor as a named number of bytes and the gigabyte it prints, in place of 1073741824 written twice.
  // Raised 302 → 307 by ARC-09-C270, for bootstrap.sh's 214 → 220: two lines of comment, the one that names the file (`$env:USERPROFILE` may
  // be unset, so the path is made only when it is), the `if` that looks for it only when there is no `claude` on PATH at all, and the
  // line that used to be one `if` and is now two because the command it finds is kept for the second look.
  // Raised 307 → 308 by ARC-09-C387, for bootstrap.sh's 220 → 221.
  // Raised 308 → 310 by ARC-09-C393, for bootstrap.sh's 221 → 222: PowerShell reads the exit code on a line of its own.
  // Raised 310 → 323 by ARC-09-C389: the function that runs a program whose error output is read (four lines and their four of comment; 5.1 ended
  // the script at the first such line, so the network sentences could not come), and the version and place of a Node.js that is too old.
  assert.ok(lines - generated <= 323,
    `${lines - generated} hand-written lines (${lines} total, ${generated} generated)`);
});

/**
 * ARC-03-C1 — a failed corpus checkout leaves nothing behind, so "re-run" is a true instruction.
 *
 * The recipe's first step is `git clone … vendor/ServiceNowDocs`, and a clone refuses a directory
 * that exists and is not empty. Before this, a run that died halfway left the directory there and
 * MSG_NET's "re-run" walked the operator into "already exists and is not an empty directory". The
 * rule is narrow on purpose: remove a directory THIS RUN created, never one that was already there,
 * whatever state it is in. Someone else's checkout is not ours to delete.
 */
test('a failed recipe removes the corpus THIS run created, and dies with B02 — not the doctor\'s wording', {
  skip: process.platform === 'win32' ? 'POSIX launcher; the real .ps1 runs in the no-node, windows-latest cell' : false,
}, () => {
  const dir = tempDir('launcher-b02-');
  // A git that gets the bootstrap to B02, creates the corpus directory at the clone as the real one
  // would, and then fails the FETCH — the step the 408 landed on in the run that started this.
  const stub = (failVerb) => [
    '#!/bin/sh',
    'case "$1" in --version) echo "git version 2.44.0" ; exit 0 ;; esac',
    'for a in "$@" ; do case "$a" in',
    '  clone) mkdir -p vendor/ServiceNowDocs/.git ; exit 0 ;;',
    `  ${failVerb}) echo "error: RPC failed; HTTP 408 curl 22 The requested URL returned error: 408" >&2 ; exit 128 ;;`,
    'esac ; done',
    'exit 0',
  ].join('\n');
  const run = () => {
    const bin = join(dir, 'bin');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'git'), stub('fetch'), { mode: 0o755 });
    return spawnSync('bash', [join(dir, 'bootstrap.sh'),
      '--mode', 'design', '--yes', '--docs', 'sparse', '--skip-claude-check'],
    { cwd: dir, encoding: 'utf8', env: { PATH: `${bin}:/usr/bin:/bin`, HOME: dir, TERM: 'dumb' } });
  };
  try {
    mkdirSync(join(dir, 'tools/snowarch/launcher'), { recursive: true });
    mkdirSync(join(dir, 'vendor'), { recursive: true });
    for (const f of ['bootstrap.sh', 'engine.config.json']) copyFileSync(join(root, f), join(dir, f));
    copyFileSync(join(root, 'tools/snowarch/launcher/docs-recipe.sh'),
      join(dir, 'tools/snowarch/launcher/docs-recipe.sh'));
    copyFileSync(join(root, 'vendor/docs-areas.txt'), join(dir, 'vendor/docs-areas.txt'));

    const r = run();
    const out = r.stdout + r.stderr;
    // B02, with the NETWORK remedy. Before this fix the recipe returned 0, bootstrap carried on,
    // and the failure surfaced three steps later as the doctor's "area missing" — the symptom.
    assert.match(out, /B02/, out);
    assert.match(out, /the corpus checkout failed/, out);
    assert.match(out, /check your network/, out);
    assert.doesNotMatch(out, /area .* missing/, 'it reported the symptom, not the cause');
    assert.notEqual(r.status, 0, 'a failed checkout exited 0');
    // And the directory this run created is gone, so the re-run it just advised can clone.
    assert.ok(!existsSync(join(dir, 'vendor/ServiceNowDocs')),
      'the failed run left a directory that the re-run\'s clone will refuse');

    // The other direction, and it is the one that protects the operator: a corpus that was ALREADY
    // there is not ours to delete, however the run ends.
    mkdirSync(join(dir, 'vendor/ServiceNowDocs'), { recursive: true });
    writeFileSync(join(dir, 'vendor/ServiceNowDocs/MINE'), 'not the bootstrap\'s to delete');
    const second = run();
    assert.notEqual(second.status, 0, 'the second run should still fail');
    assert.ok(existsSync(join(dir, 'vendor/ServiceNowDocs/MINE')),
      'bootstrap deleted a corpus directory it did not create');

    // THE CONTROL. Same fixture, same stub, same failing fetch — with the pre-C1 recipe, whose
    // steps ran in sequence with no joiner. This is what the `no-node, macos-latest` cell did on
    // 89bb06f: the function's exit status was its final `echo`'s, `|| die` never fired, and the
    // failure surfaced as the doctor's "area missing" three steps later. Without this control the
    // assertions above would also pass on a recipe that swallows the failure and happens to leave
    // no directory behind, which is a different bug wearing this one's clothes.
    rmSync(join(dir, 'vendor/ServiceNowDocs'), { recursive: true, force: true });
    const joined = readFileSync(join(dir, 'tools/snowarch/launcher/docs-recipe.sh'), 'utf8');
    assert.ok(joined.includes(' && \\\n'), 'fixture: the recipe under test carries no joiner at all');
    writeFileSync(join(dir, 'tools/snowarch/launcher/docs-recipe.sh'),
      joined.replace(/ && \\\n/g, '\n').replace(/\{ (.*) \|\| true ; \}/g, '$1'));
    const swallowed = run();
    const swallowedOut = swallowed.stdout + swallowed.stderr;
    assert.match(swallowedOut, /area .* missing/,
      'the control did not reproduce the swallow — this test proves nothing about the joiner');
    assert.doesNotMatch(swallowedOut, /the corpus checkout failed/,
      'the control reported the cause, so the joiner is not what produced it above');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the Windows launcher carries the same two rulings, in PowerShell', () => {
  // Static, like every other assertion about the .ps1 in this file: the dynamic proof is the
  // `no-node, windows-latest` CI cell, which runs the real launcher end to end on every push.
  // $LASTEXITCODE is NOT the check any more, and that is the point — the recipe's two `submodule`
  // steps are allowed to fail, so their exit code condemned a good install, and a fatal step now
  // throws, which no exit-code check ever sees.
  const b02 = ps1.slice(ps1.indexOf('$corpusPre'), ps1.indexOf("Record 'B02' 'ok'"));
  assert.ok(b02.length > 0, 'no B02 region found in bootstrap.ps1');
  assert.match(b02, /\$corpusPre = Test-Path/, 'it does not record whether the corpus pre-existed');
  assert.match(b02, /try \{/, 'the recipe call is not wrapped — a thrown step would escape as a PowerShell error');
  assert.match(b02, /catch \{/);
  assert.match(b02, /if \(-not \$corpusPre\) \{[\s\S]*?Remove-Item -Recurse -Force/,
    'it removes the corpus without asking whether this run created it');
  assert.match(b02, /Die 'B02' 'the corpus checkout failed' \$MSG_NET 1/);
  // Both directions on the check that was wrong: the region must no longer consult $LASTEXITCODE
  // for the recipe's outcome.
  assert.doesNotMatch(b02, /if \(\$LASTEXITCODE -ne 0\) \{ Die 'B02'/,
    '$LASTEXITCODE is back as the recipe check, and the tolerated submodule steps will condemn a good install');
});

test('the recipe is idempotent — a second bootstrap succeeds, with .git left as a FILE', {
  skip: process.platform === 'win32' ? 'POSIX launcher; the real .ps1 runs in the no-node, windows-latest cell' : false,
}, () => {
  // Written by CI. The rendered recipe is the FRESH-checkout list and a launcher runs it on every
  // bootstrap, so its first step meets a directory that is already there — and `git clone` refuses
  // a non-empty target. Until the fail-fast joiner landed, that failure was swallowed with all the
  // others and the rest of the recipe reconciled the existing checkout, so the recipe had never
  // been idempotent and nothing had noticed. All three `no-node` cells went red on the second run.
  //
  // The stub reproduces the two behaviours that matter: a clone REFUSES a non-empty target, and
  // `submodule absorbgitdirs` leaves `.git` as a FILE. The second is why the guard asks whether
  // `.git` EXISTS rather than whether it is a directory — `-d` is false on exactly the tree the
  // guard exists for, and a fixture that left a directory behind would have passed a broken guard.
  const dir = tempDir('launcher-idem-');
  const calls = join(dir, 'calls');
  const stub = [
    '#!/bin/sh',
    'case "$1" in --version) echo "git version 2.44.0" ; exit 0 ;; esac',
    // Every invocation is recorded, so the test can assert WHERE the chain stopped rather than
    // inferring it from what bootstrap printed.
    `echo "$*" >> "${calls}"`,
    'for a in "$@" ; do case "$a" in',
    '  clone)',
    '    if [ -n "$(ls -A vendor/ServiceNowDocs 2>/dev/null)" ] ; then',
    "      echo \"fatal: destination path 'vendor/ServiceNowDocs' already exists and is not an empty directory.\" >&2",
    '      exit 128',
    '    fi',
    '    mkdir -p vendor/ServiceNowDocs && echo "gitdir: ../../.git/modules/vendor/ServiceNowDocs" > vendor/ServiceNowDocs/.git',
    '    for d in $(cat vendor/docs-areas.txt) ; do mkdir -p "vendor/ServiceNowDocs/$d" ; done',
    '    exit 0 ;;',
    'esac ; done',
    'exit 0',
  ].join('\n');
  const run = () => {
    const bin = join(dir, 'bin');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'git'), stub, { mode: 0o755 });
    return spawnSync('bash', [join(dir, 'bootstrap.sh'),
      '--mode', 'design', '--yes', '--docs', 'sparse', '--skip-claude-check'],
    { cwd: dir, encoding: 'utf8', env: { PATH: `${bin}:/usr/bin:/bin`, HOME: dir, TERM: 'dumb' } });
  };
  try {
    mkdirSync(join(dir, 'tools/snowarch/launcher'), { recursive: true });
    mkdirSync(join(dir, 'vendor'), { recursive: true });
    for (const f of ['bootstrap.sh', 'engine.config.json']) copyFileSync(join(root, f), join(dir, f));
    copyFileSync(join(root, 'tools/snowarch/launcher/docs-recipe.sh'),
      join(dir, 'tools/snowarch/launcher/docs-recipe.sh'));
    copyFileSync(join(root, 'vendor/docs-areas.txt'), join(dir, 'vendor/docs-areas.txt'));

    const first = run();
    assert.equal(first.status, 0, `first run: ${first.stdout}${first.stderr}`);
    assert.match(first.stdout + first.stderr, /\[B02\/09\] docs … ok/, 'the first run did not finish B02');
    // The state the guard has to survive: `.git` is a FILE, not a directory.
    assert.ok(statSync(join(dir, 'vendor/ServiceNowDocs/.git')).isFile(),
      'fixture: .git is not a file, so this does not test the absorbgitdirs state at all');

    writeFileSync(calls, '');
    const second = run();
    assert.equal(second.status, 0,
      `the second bootstrap failed — the recipe is not idempotent: ${second.stdout}${second.stderr}`);
    // The POSITIVE direction, so "nothing ran after the clone" below cannot pass by the recipe
    // doing nothing at all: with the guard, the clone is SKIPPED and every later step still runs.
    const secondCalls = readFileSync(calls, 'utf8').split('\n').filter(Boolean);
    assert.ok(!secondCalls.some((l) => /(^| )clone( |$)/.test(l)),
      `the guarded second run still cloned: ${secondCalls.join(' | ')}`);
    for (const verb of ['sparse-checkout', 'fetch', 'checkout']) {
      assert.ok(secondCalls.some((l) => new RegExp(`(^| )${verb}( |$)`).test(l)),
        `the guarded second run skipped \`${verb}\` too — it reconciles nothing: ${secondCalls.join(' | ')}`);
    }
    assert.doesNotMatch(second.stdout + second.stderr, /already exists and is not an empty directory/,
      'the second run re-ran the clone over an existing checkout');
    assert.doesNotMatch(second.stdout + second.stderr, /the corpus checkout failed/, second.stdout);

    // THE CONTROL: strip the precondition from the fixture's recipe and the second run must break
    // exactly as CI broke. Without it this test would pass on a recipe whose clone is guarded by
    // nothing, so long as something else happened to make the second run succeed.
    const guarded = readFileSync(join(dir, 'tools/snowarch/launcher/docs-recipe.sh'), 'utf8');
    assert.ok(guarded.includes('[ -e vendor/ServiceNowDocs/.git ] || git clone'),
      'fixture: the recipe under test has no clone precondition to strip');
    writeFileSync(join(dir, 'tools/snowarch/launcher/docs-recipe.sh'),
      guarded.replace(/\{ \[ -e vendor\/ServiceNowDocs\/\.git \] \|\| (git clone[^\n]*?) ; \}/g, '$1'));
    writeFileSync(calls, '');
    const unguarded = run();
    assert.notEqual(unguarded.status, 0, 'the control did not reproduce the CI failure');
    assert.match(unguarded.stdout + unguarded.stderr, /already exists and is not an empty directory/,
      'the control failed for some other reason than the unguarded clone');
    assert.match(unguarded.stdout + unguarded.stderr, /the corpus checkout failed/,
      'and the joiner must still report it as the corpus step, not leave it to the doctor');

    // WHERE the chain stopped, and this is the hazard the joiner actually closes. Before ARC-03-C1
    // the refused clone was swallowed and the next step ran anyway:
    //   git -C vendor/ServiceNowDocs sparse-checkout set --cone <19 areas> legal
    // `git -C` on a directory that is NOT a repository walks up and finds the SUPERPROJECT, so that
    // step sparsified the product checkout itself. Measured on a product-shaped fixture: exit 0,
    // `core.sparseCheckout=true` set on the superproject, and `tools/`, `tests/` and `docs/` gone
    // from the working tree — with `git status --porcelain` reporting ZERO deletions, because
    // sparse-checkout marks them skip-worktree. Source directories vanish and git calls the tree
    // clean. With the chain, nothing runs after the clone fails, and this asserts exactly that.
    const made = readFileSync(calls, 'utf8').split('\n').filter(Boolean);
    assert.ok(made.length > 0, 'the stub recorded no calls at all — the recording is broken');
    // The recorded line is the argument list, so the verb can be the FIRST word — `includes(' clone ')`
    // found nothing and the assertion below said so rather than passing vacuously.
    const cloneAt = made.findIndex((l) => /(^| )clone( |$)/.test(l));
    assert.notEqual(cloneAt, -1, 'the control never reached the clone');
    const after = made.slice(cloneAt + 1);
    for (const verb of ['sparse-checkout', 'fetch', 'checkout', 'submodule']) {
      assert.ok(!after.some((l) => new RegExp(`(^| )${verb}( |$)`).test(l)),
        `the chain did not stop: \`${verb}\` ran after the clone was refused — ${after.join(' | ')}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('B09-02 — the Windows git remedy is the constant the CI step can only assert loosely', () => {
  // The CI step (ARC-09 acceptance, B09-02) runs the launcher with no `git.exe` on PATH and
  // asserts `Remedy: winget install` in its output. It cannot assert the full literal: the runner
  // MASKS part of it — the log reads `Remedy: winget install G***.G***` — so a match on the exact
  // string fails for a reason that has nothing to do with the launcher. Masking is a property of
  // the log, not of the source, so the exact constant is asserted here instead, and the two
  // together are the whole claim: the right sentence exists, and it is the one that gets printed.
  // ARC-09-C271: the sentence goes on after the command (the way that needs no administrator rights), so the constant is the table's whole sentence,
  // and it still STARTS with the command, which is what the CI step asserts.
  assert.ok(ps1.split(/\r?\n/).includes(`$MSG_GIT_WIN = '${remedies.git.win32}'`), 'the launcher does not declare the table\'s Windows git sentence');
  assert.match(remedies.git.win32, /^winget install Git\.Git(?:,| |$)/);
  // …and it is what the git branches actually pass, rather than a constant nothing uses.
  assert.match(ps1, /Die 'B00' 'git not found' \$MSG_GIT_WIN 3/);
  assert.match(ps1, /Die 'B00' \("git \$GitV found, >= " \+ \(Floor 'git'\) \+ ' required'\) \$MSG_GIT_WIN 3/);
  // The criterion said "git ≥ 2.25"; the floor is read from the config and is not that.
  const floor = JSON.parse(readFileSync(join(root, 'engine.config.json'), 'utf8')).floors.git;
  assert.equal(floor, '2.34.1', 'the git floor moved — B09-02 quotes it in its row');
  assert.notEqual(floor, '2.25');
});

// ── ARC-09-C194 — snowarch.cmd hands back node's exit code once, though the run replaces the launcher ─────────────────
//
// cmd.exe reads a batch file one line at a time, by byte offset, and goes back to the file after each command. With
// `node …` and `exit /b` on two lines, an `upgrade` that replaced snowarch.cmd under the running launcher left cmd
// reading the NEW file at the OLD offset: any later release that changed a byte before that line would make a 2.2.1
// Windows install run a fragment of a line, or the CLI a second time, after its upgrade. On one line, cmd has already
// read the `exit /b` when node starts. A stand-in CLI records each run, rewrites the launcher as an upgrade does, and
// exits with the code it is given.
const CMD_CLI = [
  "import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';",
  "import { dirname, join } from 'node:path';",
  "import { fileURLToPath } from 'node:url';",
  "const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');",
  "appendFileSync(join(root, 'runs.txt'), JSON.stringify(process.argv.slice(2)) + '\\n');",
  'const [code, how] = process.argv.slice(2);',
  "const cmd = join(root, 'snowarch.cmd');",
  "const text = readFileSync(cmd, 'latin1');",
  // Every byte before the exec line moves: 200 more, or one comment line fewer.
  "if (how === 'grow') writeFileSync(cmd, text.replace('\\r\\n', '\\r\\nrem ' + 'x'.repeat(200) + '\\r\\n'), 'latin1');",
  "if (how === 'shrink') writeFileSync(cmd, text.replace(/\\r\\nrem [^\\r\\n]+\\r\\n/, '\\r\\n'), 'latin1');",
  'process.exit(Number(code));',
].join('\n');

test('ARC-09-C194 — snowarch.cmd returns node\'s exit code once, even when the run replaces the launcher', {
  skip: process.platform === 'win32' ? false : 'cmd.exe re-reads a batch file by offset; only a Windows cell can show it',
}, (t) => {
  const dir = tempDir('snowarch-cmd-', t);
  mkdirSync(join(dir, 'tools', 'snowarch', 'bin'), { recursive: true });
  writeFileSync(join(dir, 'tools', 'snowarch', 'bin', 'snowarch.mjs'), `${CMD_CLI}\n`);
  const runs = join(dir, 'runs.txt');
  const launch = (args, path = null) => {
    copyFileSync(join(root, 'snowarch.cmd'), join(dir, 'snowarch.cmd'));
    rmSync(runs, { force: true });
    // One PATH key: a spread `process.env` keeps Windows' `Path`, and a second `PATH` beside it is ambiguous.
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PATH'));
    env.Path = path ?? (process.env.Path ?? process.env.PATH);
    // unlicensed start: the launcher runs a stand-in CLI this case wrote, which reads no licence and starts nothing
    const r = spawnSync('cmd.exe', ['/d', '/c', 'snowarch.cmd', ...args], { cwd: dir, encoding: 'utf8', env });
    const ran = existsSync(runs) ? readFileSync(runs, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
    return { status: r.status, text: `${r.stdout}${r.stderr}`, ran };
  };
  for (const code of [0, 1, 2, 3]) {
    const r = launch([String(code)]);
    assert.equal(r.status, code, `exit ${code} came back as ${r.status}: ${r.text}`);
    assert.equal(r.ran.length, 1, `exit ${code}: the CLI ran ${r.ran.length} times`);
  }
  // Replaced under the running cmd, larger and smaller: one run, node's code, and no fragment of the new file.
  for (const how of ['grow', 'shrink']) {
    const replaced = launch(['2', how]);
    assert.equal(replaced.ran.length, 1, `${how}: the replaced launcher ran the CLI ${replaced.ran.length} times: ${replaced.text}`);
    assert.equal(replaced.status, 2, `${how}: the replaced launcher's exit was ${replaced.status}: ${replaced.text}`);
    assert.doesNotMatch(replaced.text, /is not recognized|was unexpected at this time/, `${how}: cmd ran a fragment of the replaced file`);
  }
  // An argument reaches the CLI as given. (A `^` is cmd's own to strip from `%*`, as today's launcher does: measured.)
  assert.deepEqual(launch(['0', 'x!y%z']).ran, [['0', 'x!y%z']], 'an argument was changed on its way through');
  // Node absent is still 3, the code the engine reserves for a missing prerequisite.
  const noNode = launch(['0'], join(process.env.SystemRoot ?? 'C:\\Windows', 'System32'));
  assert.equal(noNode.status, 3, noNode.text);
  assert.match(noNode.text, /Node\.js 20\+ is required/);
  assert.deepEqual(noNode.ran, [], 'the CLI ran with no node on PATH');
});

test('the launcher and the setup skill say the macOS and Windows remedies for Node.js in the words of remedies.json, the ways without administrator rights included', () => {
  const at = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
  const { darwin, win32 } = JSON.parse(at('tools/snowarch/lib/remedies.json')).node;
  for (const way of [darwin, win32]) assert.match(way, /without administrator rights/);
  // The launcher says it twice: for a Node.js that is missing, and for one that is too old.
  assert.equal(at('snowarch').split(`macOS: ${darwin} · Windows: ${win32} · Linux`).length - 1, 2);
  const skill = at('.claude/skills/snowarch/SKILL.md').replace(/\r?\n\s*>\s*/g, ' ');
  assert.ok(skill.includes(`macOS: ${darwin} · Windows: ${win32} · Linux`), 'the skill says another way to get Node.js');
});

// ── ARC-09-C389 — the two Windows launchers say what is wrong ─────────────────────────────────────────────────────────

test('ARC-09-C389 — bootstrap.ps1 reads the error output of a program only inside the function that lets it go on', () => {
  // Windows PowerShell 5.1 turns a line on a redirected stderr into an error record, and under 'Stop' the first one ends the script.
  const code = ps1.split(/\r?\n/).filter((l) => !l.trim().startsWith('#'));
  const redirected = (lines) => lines.filter((l) => /& (?:node|git|claude)\b.*2>/.test(l));
  assert.ok(redirected(code).length >= 4, 'the redirected calls are not found: is the reading right?');
  assert.deepEqual(redirected(code).filter((l) => !/Native \{ & (?:node|git|claude)\b[^}]*2>[^}]*\}/.test(l)), []);
  const native = ps1.slice(ps1.indexOf('function Native('), ps1.indexOf('function Floor('));
  assert.match(native, /\$ErrorActionPreference = 'Continue'/);
  assert.match(native, /ForEach-Object \{ "\$_" \}\) -join "`n"/, 'the lines are joined as they are');
  assert.equal(code.some((l) => /Out-String/.test(l)), false, 'Out-String breaks a sentence at the width of the window');
});

test('ARC-09-C389 — bootstrap.ps1 under the Windows PowerShell every Windows has: no network, an old Node.js, the wrong folder', {
  skip: process.platform === 'win32' ? false : 'bootstrap.ps1 needs Windows PowerShell 5.1; the Windows cells run it',
}, (t) => {
  // The twin of the bash case above, with a `git.cmd` and a `node.cmd` in the place of the real ones. The folder has a space, as an account's can.
  const dir = join(tempDir('launcher ps1 ', t), 'my folder');
  const bin = join(dir, 'bin');
  mkdirSync(join(dir, 'tools', 'snowarch', 'launcher'), { recursive: true });
  mkdirSync(join(dir, 'docs'), { recursive: true });
  mkdirSync(bin, { recursive: true });
  for (const f of ['bootstrap.ps1', 'bootstrap.cmd', 'engine.config.json', 'tools/snowarch/launcher/docs-recipe.ps1']) copyFileSync(join(root, f), join(dir, f));
  const system = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(PATH|HTTPS?_PROXY)$/i.test(k)));
  env.Path = [bin, system, join(system, 'WindowsPowerShell', 'v1.0')].join(';');
  const run = ({ git = 0, says = '', node = null, cwd = dir, args = [] }) => {
    writeFileSync(join(bin, 'git.cmd'), ['@echo off', 'if "%~1"=="--version" (', '  echo git version 2.44.0', '  exit /b 0', ')',
      ...(says ? [`echo ${says} 1>&2`] : []), `exit /b ${git}`].join('\r\n'));
    rmSync(join(bin, 'node.cmd'), { force: true });
    if (node) writeFileSync(join(bin, 'node.cmd'), ['@echo off', `echo ${node}`].join('\r\n'));
    const r = spawnSync('cmd.exe', ['/d', '/c', cwd === dir ? '.\\bootstrap.cmd' : '..\\bootstrap.cmd', '--mode', 'design', '--yes', '--docs', 'skip', '--skip-claude-check', ...args],
      { cwd, encoding: 'utf8', env });
    return { status: r.status, text: `${r.stdout}${r.stderr}` };
  };
  const stopped = (r, words) => {
    assert.equal(r.status, 3, r.text);
    assert.match(r.text, words);
    assert.doesNotMatch(r.text, /NativeCommandError|At .*bootstrap\.ps1:/, 'a raw PowerShell error');
  };
  stopped(run({ git: 128, says: "fatal: unable to access 'https://github.com/x.git/': Could not resolve host: github.com" }), /FAIL B00: cannot reach github\.com \(DNS\)/);
  stopped(run({ git: 128, says: "fatal: unable to access 'https://github.com/x.git/': SSL certificate problem: self signed certificate" }), /FAIL B00: TLS interception detected/);
  stopped(run({ git: 128, says: 'fatal: Failed to connect to 127.0.0.1 port 9' }), /FAIL B00: cannot reach github\.com\r?\n/);
  stopped(run({ git: 2 }), /FAIL B00: cannot reach github\.com\r?\n/);
  // A git that only warns, and answers: the install goes on past the network.
  const warned = run({ git: 0, says: 'warning: certificate checks are switched off' });
  assert.match(warned.text, /ok B00 network: github\.com reachable/, warned.text);
  assert.match(warned.text, /ok B00 node: note: Node\.js not found/, warned.text);
  // An old Node.js is said with its version and its place.
  assert.match(run({ node: '18.12.1' }).text, /ok B00 node: note: Node\.js 18\.12\.1 found at .*node\.cmd, too old/);
  const live = run({ node: '18.12.1', args: ['--mode', 'live'] });
  stopped(live, /FAIL B00: live mode needs Node\.js 20\+ \(Node\.js 18\.12\.1 found at .*node\.cmd, too old\)/);
  // The wrong folder: the two lines of the table, which PowerShell and cmd.exe both read.
  const elsewhere = run({ cwd: join(dir, 'docs') });
  stopped(elsewhere, /FAIL B00: not at the repository root/);
  const said = elsewhere.text.split(/\r?\n/);
  const first = said.findIndex((l) => /^Remedy: pushd ".*my folder"$/.test(l));
  assert.ok(first >= 0, elsewhere.text);
  assert.equal(said[first + 1], remedies.root.win32.split('\n')[1]);
  assert.doesNotMatch(elsewhere.text, /&&|cd \/d/);
});

test('ARC-09-C389 — bootstrap.sh says the version and the place of a Node.js that is too old', {
  skip: process.platform === 'win32' ? 'POSIX launcher; the case above runs the .ps1' : false,
}, (t) => {
  const dir = tempDir('launcher-old-node-', t);
  const bin = join(dir, 'bin');
  mkdirSync(join(dir, 'tools/snowarch/launcher'), { recursive: true });
  mkdirSync(bin, { recursive: true });
  for (const f of ['bootstrap.sh', 'engine.config.json', 'tools/snowarch/launcher/docs-recipe.sh']) copyFileSync(join(root, f), join(dir, f));
  writeFileSync(join(bin, 'node'), '#!/bin/sh\necho 18.12.1\n', { mode: 0o755 });
  writeFileSync(join(bin, 'git'), '#!/bin/sh\n[ "$1" = --version ] && echo "git version 2.44.0"\nexit 0\n', { mode: 0o755 });
  const run = (...args) => spawnSync('bash', [join(dir, 'bootstrap.sh'), '--yes', '--docs', 'skip', '--skip-claude-check', ...args],
    { cwd: dir, encoding: 'utf8', env: { PATH: `${bin}:/usr/bin:/bin`, HOME: dir, TERM: 'dumb' } });
  assert.ok(run('--mode', 'design').stdout.includes(`ok B00 node: note: Node.js 18.12.1 found at ${join(bin, 'node')}, too old — design-only only`));
  const live = run('--mode', 'live');
  assert.equal(live.status, 3);
  assert.ok(live.stdout.includes(`FAIL B00: live mode needs Node.js 20+ (Node.js 18.12.1 found at ${join(bin, 'node')}, too old)`), live.stdout);
});
