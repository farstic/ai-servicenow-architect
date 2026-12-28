// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-07-C1 (opened rc.3, closed by W7) — the Windows spelling, kept.
 *
 * PowerShell does not resolve a command from the current directory, and nothing in the bootstrap puts
 * the checkout on PATH — so a bare `snowarch.cmd` is the one spelling PowerShell refuses, and `cd /d`
 * with `&&` is cmd.exe syntax that PowerShell 5.1 cannot parse. C1 found both and was left open for
 * two releases while the count grew.
 *
 * WHAT THIS FILE CLAIMS, AND WHAT IT DOES NOT. Every assertion here is about OUR OUTPUT: what the
 * renderers produce for a Windows shell, and what the user-facing pages say. **The refusal itself is
 * not measured** — `command -v pwsh` finds no PowerShell on this machine, which is exactly what C1
 * recorded when it was opened — so the evidence for the rule is PowerShell's documented behaviour,
 * `spellings()`'s own `.\\bootstrap.cmd` (right beside the `cli` that lacked it), and the sixteen
 * `.\snowarch.cmd` spellings `docs/MIGRATION.md` already used. The S08 Windows sitting is the live
 * check, and its record quotes the first command a PowerShell 5.1 user copies.
 *
 * THE FIXTURE IS `{ platform: 'win32', env: {} }`, AND THE EMPTY ENV IS LOAD-BEARING. `isWindowsShell`
 * is `platform === 'win32' && !env.SHELL && !env.MSYSTEM` — deliberately, so Git Bash on Windows keeps
 * the POSIX spellings — and `env` defaults to `process.env`. So `spellings({ platform: 'win32' })`
 * returns the POSIX strings on any machine with `SHELL` set, and a case written that way asserts the
 * POSIX spelling and **passes against the unfixed product**. It bit once during this row for real: the
 * `noTtyMessage` call sites passed `platform` and not `env`, so a win32 message rendered `./snowarch`.
 */
import { test } from 'node:test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { spellings } from '../tools/snowarch/lib/text.mjs';
import { POSIX } from '../tools/snowarch/lib/launcher-spelling.mjs';
// The markers come from the generator that WRITES them — ARC-07-C31. A copy here would be a
// second declaration of the region's shape, and the guard would go quietly blind the day the
// generator changed it.
import { BEGIN as HELP_BEGIN, END as HELP_END } from '../scripts/gen-cli-help.mjs';
import { tempDir } from '../tools/snowarch/tests/helpers/temp.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

/**
 * A bare `snowarch.cmd` that is being INVOKED — not merely named.
 *
 * One definition, two readers (the sweep and its negative), so the rule cannot be stated twice and
 * drift. The verb list is explicit rather than `\w+`: a sentence like "`snowarch.cmd` is the CLI
 * wrapper" must not match, and a pattern loose enough to catch every invocation would catch that too.
 */
const BARE_INVOCATION =
  /(?<!\.\\)snowarch\.cmd\s+(?:…|--|status|doctor|mode|instance|upgrade|store|version|docs|help)/;

/**
 * ARC-09-C389 — the same for the installer: `bootstrap.cmd` as something to type. "double-click `bootstrap.cmd`" and a list of files name the file.
 */
const BARE_BOOTSTRAP = /(?<!\.\\)\bbootstrap\.cmd\s+--|\b(?:Windows: |run `?)bootstrap\.cmd\b/;

/** The Windows shell, stated rather than inherited. */
const WIN = { platform: 'win32', env: {} };

test('the launcher is spelled the way Windows can run it, in both packages', async () => {
  const win = spellings(WIN);
  assert.equal(win.cli, '.\\snowarch.cmd');
  assert.equal(win.bootstrap, '.\\bootstrap.cmd');

  // THE SERVER'S COPY AGREES WITH THE ENGINE'S. They cannot be one function: the engine may import
  // the server's `dist/` (`cloud-sync.mjs` does) and the server must never import the engine, so the
  // rule is re-stated — and a re-statement with nothing holding it to the original is how two
  // surfaces come to spell one command differently. Four shells, both copies, same answers.
  const { cliSpelling, npmSpelling, setVarSpelling } = await import('../packages/snowarch/dist/cli/tty.js');
  for (const [where, expected, npm] of [
    [WIN, '.\\snowarch.cmd', 'npm.cmd'],
    [{ platform: 'win32', env: { SHELL: '/bin/bash' } }, './snowarch', 'npm.cmd'],   // Git Bash on Windows
    [{ platform: 'win32', env: { MSYSTEM: 'MINGW64' } }, './snowarch', 'npm.cmd'],   // …and MSYS
    [{ platform: 'darwin', env: {} }, './snowarch', 'npm'],
  ]) {
    assert.equal(spellings(where).cli, expected, `engine: ${JSON.stringify(where.env)}`);
    assert.equal(cliSpelling(where.platform, where.env), expected,
      `server: ${JSON.stringify(where.env)}`);
    // ARC-09-C311 — the one other command that a Windows shell wants spelled its own way; by the system alone since ARC-09-C398, because `npm.cmd` runs in
    // Git Bash too, and a line that Claude shows from there is typed into PowerShell.
    assert.equal(spellings(where).npm, npm, `engine, npm: ${JSON.stringify(where.env)}`);
    assert.equal(npmSpelling(where.platform), npm, `server, npm: ${JSON.stringify(where.env)}`);
    // ARC-09-C387 — and how a variable is set.
    assert.equal(spellings(where).setVar, expected.startsWith('.\\') ? '$env:NAME = "VALUE"' : 'export NAME=VALUE');
    assert.equal(setVarSpelling(where.platform, where.env), spellings(where).setVar);
  }
});

/**
 * ARC-07-W17 — THE LAUNCHER IS NEVER SPELLED EXCEPT BY THE DEFINITIONS.
 *
 * ARC-07-C1 named four sources. ARC-07-C21 found the same defect in four more it never reached and
 * built the guard below over a hand-kept list of renderers — which is an allow-list by another name:
 * ARC-07-W14 added `plan.mjs` to it and the guard immediately found an eighty-ninth site that had sat
 * in the Node-free branch since it was written. A list somebody has to remember to extend is a guard
 * that finds what its author already knew.
 *
 * So this reads EVERY shipped source file instead, and the two definitions are the only exemptions.
 * The first measurement of it found **164 non-definition sites across 48 files** — against the 79 in
 * 19 that my own first inventory reported, because that inventory's pattern required a quote
 * immediately before the path and so saw only launchers that START a string. The instrument
 * under-reported by more than half, which is why the guard is a guard and not a list.
 */
const LAUNCHER_PATTERNS = Object.freeze([
  [/\.\/snowarch\b/, 'a literal ./snowarch'],
  [/\.\/bootstrap\.sh\b/, 'a literal ./bootstrap.sh'],
  // TWO LOOKBEHINDS, and the second is the one my own negative case caught. In a DOC the correct
  // spelling is `.\snowarch.cmd` — one backslash — but in SOURCE it is written `'.\\snowarch.cmd'`,
  // and this guard reads source. A single `(?<!\.\\)` therefore FIRED on the correct spelling, which
  // would have made the sweep replace right answers with right answers forever. ARC-07-C21 recorded
  // the same shape from the other side: the correct spelling CONTAINS the wrong one.
  [/(?<!\.\\)(?<!\.\\\\)\bsnowarch\.cmd\b/, 'a BARE snowarch.cmd — PowerShell refuses it'],
  [/(?<!\.\\)(?<!\.\\\\)\bbootstrap\.cmd\b/, 'a BARE bootstrap.cmd — PowerShell refuses it'],
  [/usage: snowarch\b/, 'a BARE `usage: snowarch` — the name is never on PATH'],
]);

/**
 * The two files that ARE the definitions, and the only ones allowed to spell a launcher.
 *
 * EXEMPT FOR WHAT THEY DEFINE, NOT FOR WHAT THEY SAY — and that distinction cost this row two rounds
 * to make TRUE rather than merely written down. `text.mjs` was on this list, and it carried SIX
 * messages with the launcher spelled by hand on top of the definition: BANNER's `upgrade`,
 * `staleRegistration` and `doctorFail`, the `staleSuffix`, and `MODE_VARIANTS`' `timedOut` and
 * `failed`. A Windows reader was shown a spelling their shell refuses in all six, and this guard
 * structurally could not see them, because reading that file is what an exemption prevents.
 *
 * C31's first slice fixed the six and rewrote the comment above to say the exemption covered only the
 * definition. The BEHAVIOUR still skipped all five hundred lines, and the architect's review proved it
 * with two controls the guard survived 9/9 green: appending a fresh `export const CONTROL_316 =
 * './snowarch x';` to the file, and reverting `BANNER.upgrade` to its hand-spelled form. A comment is
 * not an exemption. So the definition MOVED, to `launcher-spelling.mjs`, which is four lines of
 * strings and nothing else — `text.mjs` is now read like every other file in the tree, and both of
 * those controls fail.
 *
 * `tty.ts` is the server's own copy, deliberate and documented in its own header: the server must
 * never import the engine, so the two share the semantics and not the code.
 */
const DEFINITIONS = Object.freeze([
  'tools/snowarch/lib/launcher-spelling.mjs',
  'packages/snowarch/src/cli/tty.ts',
]);

/**
 * THE DATA EXEMPTION IS GONE — ARC-07-C32, and this comment is its record.
 *
 * `packages/snowarch/src/errors/codes.ts` was exempt because it sources a GENERATED, COMMITTED page
 * that cannot know its reader's shell, so the table held POSIX literals and every runtime reader
 * printed them to whoever was looking — a Windows user meeting `STORE_SCHEMA_NEWER` was told
 * `run ./snowarch upgrade`. C32 gave the table `<cli>`/`<bootstrap>` placeholders and every reader a
 * substitution point: the generators fill with a pinned POSIX spelling, the server and the engine's
 * doctor fill with the shell in front of them. With no literal left there is no reason to exempt it,
 * and `tests/contract/launcher-placeholder.test.mjs` is what stops the exemption coming back.
 *
 * The guard now has ONE exemption class: the two DEFINITIONS above.
 */

/**
 * THE SWEEP REMAINDER IS GONE — ARC-07-C31, closed 2026-09-27, and this comment is its record.
 *
 * It was a frozen `Map` of 34 files and 163 sites, asserted EQUAL per file so it could only shrink.
 * Four slices took it to zero: the definition itself, the engine's non-trigger files, the server's
 * thirty, and the e2e-trigger files with the three scripts. There is no exemption left but the two
 * DEFINITIONS above — `codes.ts` left with ARC-07-C32, which gave the contract a
 * substitution point.
 *
 * WHY THE LIST IS WORTH REMEMBERING RATHER THAN JUST DELETING: it was asserted EQUAL and never
 * `<=`, which meant a count coming DOWN failed too. Every slice had to shrink it deliberately, and
 * three times it caught a miscount of mine — `tools/snowarch/lib/docs/status.mjs` reported 0 against a listed 1 because
 * one sentence swept two sites, and twice a file I thought I had finished still held one. A list that
 * only fails upward would have let each of those pass.
 */

/**
 * Comments stripped: prose ABOUT the defect is not the defect.
 *
 * BLOCK COMMENTS ARE BLANKED, NOT REMOVED, and that distinction is the whole reason this helper has a
 * comment. Deleting a block comment deletes its NEWLINES, so every line number after the first one
 * shifts — and a guard whose message tells a maintainer `engine-docs.mjs:54` when the site is at 59
 * sends them to the wrong line, which for a 163-site sweep is most of the cost of using it. The counts
 * were right the whole time, which is exactly why it went unnoticed until the numbers were read back
 * against the file. The same bug was in the sweeper I wrote to fix these sites, caught there first.
 */
const blankLines = (block) => '\n'.repeat((block.match(/\n/g) ?? []).length);

/**
 * A GENERATED REGION IS NOT THE FILE'S LINE — ARC-07-C31, and it is blanked rather than read.
 *
 * `instance.mjs` and `store.mjs` each carry a `help-begin`/`help-end` region written by
 * `scripts/gen-cli-help.mjs`. The `usage:` line inside it spells the launcher POSIX, and editing it in
 * the product file is undone by the next `gen:check` — so blaming the frame for it sends a maintainer
 * to a line they must not change. The literal's owner is the generator, which is held to the pinned
 * spelling by the `no generator can render a launcher for the machine it runs on` case AND by the
 * `a generated region holds the pinned POSIX rendering` case below.
 *
 * BLANKED BEFORE THE COMMENTS ARE, because the markers are themselves `//` comments: stripping first
 * would leave two blank lines and nothing to find. Line-count preserving, for the reason the block
 * comment above is — a guard that reports the wrong line number is most of the cost of using it.
 */
const withoutGeneratedRegions = (text) => {
  const pattern = new RegExp(`${HELP_BEGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?`
    + `${HELP_END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'g');
  return text.replace(pattern, blankLines);
};

const codeOf = (text) => withoutGeneratedRegions(text)
  .replace(/\/\*[\s\S]*?\*\//g, blankLines)
  .split('\n')
  .map((line) => line.replace(/(^|[^:])\/\/.*$/, '$1'))
  .join('\n');

test('ARC-07-W17 — no shipped file spells the launcher except the two definitions', () => {
  const files = execFileSync('git',
    ['ls-files', 'tools/snowarch/lib', 'tools/snowarch/bin', 'packages/snowarch/src', 'scripts'],
    { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
    .split('\n')
    .filter((f) => /\.(mjs|ts|js)$/.test(f) && !/\.test\./.test(f) && !/\.d\.ts$/.test(f))
    .filter((f) => !DEFINITIONS.includes(f));

  const offences = [];
  for (const rel of files) {
    const here = [];
    codeOf(read(rel)).split('\n').forEach((line, i) => {
      for (const [pattern, why] of LAUNCHER_PATTERNS) {
        if (pattern.test(line)) here.push(`${rel}:${i + 1}: ${why}`);
      }
    });
    offences.push(...here);
  }
  assert.deepEqual(offences, [],
    `${offences.length} site(s) spell a launcher instead of reading it:\n  ${offences.join('\n  ')}`);

  // NOTHING LEFT TO COUNT. The per-file exemption is gone, so the assertion above is the whole rule:
  // no shipped file spells a launcher except the two definitions, and `codes.ts` until C32.
});

test('...and the negative: the widened guard sees a planted spelling in any shipped file', () => {
  // The instrument is tested, because a guard that cannot see is indistinguishable from a clean tree.
  const seen = (line) => LAUNCHER_PATTERNS.some(([p]) => p.test(line));
  assert.equal(seen("  remedy: './snowarch upgrade',"), true);
  assert.equal(seen("  remedy: './bootstrap.sh',"), true);
  assert.equal(seen("  const launcher = 'snowarch.cmd';"), true);
  assert.equal(seen("  win32 ? 'bootstrap.cmd' : x"), true);
  assert.equal(seen("  'usage: snowarch instance <command>',"), true);
  // ...and the correct forms are NOT reported: the definitions' own output, and a derived spelling.
  assert.equal(seen('  remedy: `${SPELL.cli} upgrade`,'), false);
  assert.equal(seen("  remedy: `${cliSpelling()} upgrade`,"), false);
  assert.equal(seen("  win32 ? '.\\\\bootstrap.cmd' : x"), false, 'the correct Windows spelling');
  assert.equal(seen('  `usage: ${cli} instance <command>`,'), false);
});

test('ARC-07-W17 — a MODE_VARIANT with no spelling THROWS rather than printing one', async () => {
  // THE SECOND TIME THIS ROW LEARNED THE SAME RULE. Making these variants read `spellings()` from the
  // PROCESS satisfied the SessionStart hook and broke the other two consumers across TWELVE Windows
  // cells: `gen-doctor-docs.mjs` rendered `.\snowarch.cmd` into a committed page, so `gen:check` went
  // stale and failed `lint`, `contract`, the release rehearsal and E-21 in the doctor itself.
  //
  // Three consumers, three different shells — the doctor's ctx, a pinned POSIX page, the person at the
  // terminal — so there is no default that can be right, and the miss must be loud.
  const { BANNER, MODE_VARIANTS } = await import('../tools/snowarch/lib/text.mjs');
  for (const name of ['unconfigured', 'noInstanceLoaded', 'notBootstrapped']) {
    assert.throws(() => MODE_VARIANTS[name](), { name: 'TypeError', message: /needs a spellings object/ },
      `${name} accepted no spelling`);
  }
  assert.throws(() => MODE_VARIANTS.serverDisabled('pdi'), { name: 'TypeError' });

  // EVERY BANNER MEMBER TOO, and the architect's review is why: this case iterated `MODE_VARIANTS`
  // alone, so ARC-07-C31's slice 1 gave seven new members the same requirement with nothing holding
  // them to it. Including the two that take a leading argument, where the spelling is the SECOND
  // parameter and passing it first is the slip — the same shape as `summaryLine`'s options landing in
  // the `checks` slot, which cost three Windows cells.
  for (const name of ['firstRun', 'staleRegistration', 'staleSuffix', 'timedOut']) {
    assert.throws(() => BANNER[name](), { name: 'TypeError', message: /needs a spellings object/ },
      `BANNER.${name} accepted no spelling`);
  }
  assert.throws(() => BANNER.upgrade('v9.9.9'), { name: 'TypeError' }, 'BANNER.upgrade, tag only');
  assert.throws(() => BANNER.doctorFail(2), { name: 'TypeError' }, 'BANNER.doctorFail, count only');
  assert.throws(() => BANNER.failed('Error'), { name: 'TypeError' }, 'BANNER.failed, class only');
  // ...and the message names the OWNER, so a reader is sent to the right object. It said MODE_VARIANTS
  // for a BANNER member once and sent me to the wrong file.
  assert.throws(() => BANNER.timedOut(), { message: /^BANNER\.timedOut/ });
  assert.throws(() => MODE_VARIANTS.unconfigured(), { message: /^MODE_VARIANTS\.unconfigured/ });
  // ...and the positive direction, so the guard is not merely refusing everything.
  const win = { cli: '.\\snowarch.cmd', bootstrap: '.\\bootstrap.cmd' };
  assert.match(MODE_VARIANTS.notBootstrapped(win), /\.\\bootstrap\.cmd$/);
  assert.match(MODE_VARIANTS.unconfigured(win), /\.\\snowarch\.cmd mode live/);
});

test('no renderer builds a CLI command out of a literal path', () => {
  // THE C60 SHAPE: the fix is one thing, and this is what stops the eighty-ninth arriving. A literal
  // `./snowarch` inside a string that a renderer prints is the defect C1 named; a literal in a COMMENT
  // is prose about the defect and is allowed, which is why the comments are stripped first.
  const renderers = [
    'tools/snowarch/lib/text.mjs',
    'tools/snowarch/lib/steps/B06.mjs',
    // ARC-07-W14 — the plan screen started spelling a command (`docs sync`, in the `skip` meaning),
    // so it joins the list the moment it does. ARC-07-C21's whole lesson was that C1 named four
    // sources and the same defect sat in four more it never reached; a renderer added to this list
    // when it gains its first command is how a fifth does not arrive later.
    'tools/snowarch/lib/plan.mjs',
    'packages/snowarch/src/cli/tty.ts',
    'packages/snowarch/src/cli/preset-ui.ts',
  ];
  const offences = [];
  for (const rel of renderers) {
    const code = read(rel)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('\n')
      .map((line) => line.replace(/\/\/.*$/, ''))
      .join('\n');
    // The two definitions are allowed to spell both forms: they ARE the definitions.
    const isDefinition = rel.endsWith('text.mjs') || rel.endsWith('tty.ts');
    if (isDefinition) continue;
    for (const bad of ['./snowarch', 'snowarch.cmd']) {
      if (code.includes(bad)) offences.push(`${rel} spells ${bad} instead of reading the spelling`);
    }
  }
  assert.deepEqual(offences, [], offences.join('\n'));
});

test('no user-facing page tells a Windows reader to type a command their shell refuses', () => {
  // TRACKED FILES ONLY, and `docs/plans/**` is exempt: those are records of what was true when they
  // were written, and rewriting one to match today's code destroys the finding it holds.
  const tracked = execFileSync('git', ['ls-files', 'docs', 'README.md', '.claude'],
    { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
    .split('\n').filter((f) => f.endsWith('.md') || f.endsWith('.txt'));

  const offences = [];
  for (const rel of tracked) {
    if (rel.startsWith('docs/plans/') || rel.startsWith('docs/validation/')
      || rel.startsWith('docs/spikes/') || rel === 'docs/CHANGELOG.md') continue;
    read(rel).split('\n').forEach((line, i) => {
      // TWO CONDITIONS, AND THE SECOND IS THE ONE THAT TOOK THE WORK. A bare `snowarch.cmd` is one
      // not preceded by `.\` — the lookbehind matters because the correct spelling CONTAINS the wrong
      // one, so `includes` would report all 104. But a bare name is only WRONG when it is being
      // INVOKED: `docs/ARCHITECTURE.md`'s file tree, its component table and two sentences about what
      // the wrapper does all name `snowarch.cmd` as a FILE, and `.\snowarch.cmd` would be wrong there
      // — that is the file's name. `docs/PLATFORM-NOTES.md` names the artifact S-04 tested. So the
      // rule fires only when a subcommand or a flag follows, which is what makes it a command
      // somebody types. The first version of this check reported all five of those as defects.
      if (BARE_INVOCATION.test(line)) {
        offences.push(`${rel}:${i + 1}: bare snowarch.cmd — PowerShell refuses it`);
      }
      if (BARE_BOOTSTRAP.test(line)) offences.push(`${rel}:${i + 1}: bare bootstrap.cmd — PowerShell refuses it`);
      if (line.includes('cd /d ')) {
        offences.push(`${rel}:${i + 1}: cd /d is cmd.exe syntax; PowerShell 5.1 cannot parse it`);
      }
    });
  }
  assert.deepEqual(offences, [], `${offences.length} bare spelling(s):\n  ${offences.join('\n  ')}`);
});

test('...and the negative: the check sees a planted bare spelling', () => {
  // The instrument is tested, because a guard that cannot see is indistinguishable from a tree that
  // is clean — the defect this programme keeps finding in checks that cannot tell absence from
  // failure. Both patterns, and the correct spelling must NOT be reported.
  const bare = (line) => BARE_INVOCATION.test(line);
  assert.equal(bare('run snowarch.cmd doctor'), true, 'a bare invocation must be seen');
  assert.equal(bare('run .\\snowarch.cmd doctor'), false, 'the correct spelling must not be reported');
  assert.equal(bare('(Windows: snowarch.cmd mode live)'), true);
  assert.equal(bare('snowarch.cmd instance add <label>'), true);
  assert.equal(bare('snowarch.cmd --help'), true);
  // ...AND THE OTHER DIRECTION, which is the half that needed measuring: naming the FILE is not a
  // defect, and a check that flagged it would have had five false positives and an allow-list.
  assert.equal(bare('├── snowarch · snowarch.cmd    post-install launcher'), false, 'a file tree');
  assert.equal(bare('`snowarch.cmd` is the CLI wrapper, and prints the Node sentence'), false,
    'a sentence about the file');
  assert.equal(bare('`bootstrap.cmd` · `snowarch` · `snowarch.cmd` · `.mcp.json`'), false, 'a list');
  assert.equal('cd /d "{root}" && .\\bootstrap.cmd'.includes('cd /d '), true);
  // ARC-09-C389 — the installer's name, in both directions.
  const installer = (line) => BARE_BOOTSTRAP.test(line);
  assert.equal(installer('run ./bootstrap.sh (Windows: bootstrap.cmd)'), true);
  assert.equal(installer('`bootstrap.cmd --docs full` stopped'), true);
  assert.equal(installer('run ./bootstrap.sh (Windows: .\\bootstrap.cmd)'), false);
  assert.equal(installer('`.\\bootstrap.cmd --docs full` stopped'), false);
  assert.equal(installer('or double-click `bootstrap.cmd` in the folder'), false, 'a file in a window of the Explorer');
});

/**
 * ARC-09-C389 — the .ps1 and .cmd files print commands too, and the sweep above reads pages only: bootstrap.ps1 told every Windows user who
 * started it from another folder to type `cd /d "…" && .\bootstrap.cmd`, two versions after the table of remedies had been repaired.
 * `&&` is cmd.exe's own word, so it is an offence in a .ps1 only; a comment about the defect is not the defect.
 */
function launcherOffences(rel, text) {
  const comment = rel.endsWith('.ps1') ? /^\s*#/ : /^\s*rem\b/i;
  return text.split(/\r?\n/).flatMap((line, i) => {
    if (comment.test(line)) return [];
    const why = [];
    if (/\bcd \/d /.test(line)) why.push('cd /d is cmd.exe syntax');
    if (rel.endsWith('.ps1') && line.includes('&&')) why.push('PowerShell 5.1 has no &&');
    if (/\.\/(?:snowarch|bootstrap\.sh)\b/.test(line)) why.push('the POSIX spelling of a launcher');
    if (BARE_INVOCATION.test(line) || BARE_BOOTSTRAP.test(line)) why.push('a bare launcher name');
    return why.map((w) => `${rel}:${i + 1}: ${w}`);
  });
}

test('ARC-09-C389 — no .ps1 or .cmd file prints a command that Windows PowerShell 5.1 refuses', () => {
  const files = execFileSync('git', ['ls-files', '*.ps1', '*.cmd'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
  for (const must of ['bootstrap.ps1', 'bootstrap.cmd', 'snowarch.cmd']) assert.ok(files.includes(must), `${must} is not swept`);
  const offences = files.flatMap((rel) => launcherOffences(rel, read(rel)));
  assert.deepEqual(offences, [], `\n  ${offences.join('\n  ')}`);
  // The instrument: the line that was there, and the POSIX name of the CLI.
  assert.equal(launcherOffences('x.ps1', `Die 'B00' 'x' ('cd /d "' + $Root + '" && .\\bootstrap.cmd') 3`).length, 2);
  assert.equal(launcherOffences('x.ps1', `Say 'run ./snowarch docs sync'`).length, 1);
  assert.equal(launcherOffences('x.cmd', 'echo x | find "y" >nul && pause').length, 0, 'cmd.exe has &&');
});

/**
 * The pair to `withoutGeneratedRegions` — ARC-07-C31, and without it that blanking IS a blind spot.
 *
 * The sweep skips a `help-begin`/`help-end` region because its literal belongs to the generator. That
 * is only honest while the region actually holds what the generator pins, so this reads the committed
 * regions back and asserts exactly that. Together the two are the whole rule: the frame is not blamed
 * for a line it must not edit, and nobody may hand-write a different launcher inside the markers and
 * have it skipped.
 *
 * READ FROM THE PRODUCT FILES, not from the generator's output in memory: `gen:check` already proves
 * the generator and the files agree, and a case that re-ran the generator would prove the same thing
 * twice while proving nothing about what is committed.
 */
test('ARC-07-C31 — a generated help region holds the PINNED POSIX rendering', () => {
  const regions = [
    ['tools/snowarch/lib/instance.mjs', 'instance'],
    ['tools/snowarch/lib/store.mjs', 'store'],
  ];
  for (const [rel, word] of regions) {
    const text = read(rel);
    const from = text.indexOf(HELP_BEGIN);
    const to = text.indexOf(HELP_END, from);
    assert.ok(from !== -1 && to !== -1,
      `${rel} has no ${HELP_BEGIN} / ${HELP_END} region — has the generator's marker changed?`);
    const body = text.slice(from, to);
    assert.ok(body.includes(`usage: ${POSIX.cli} ${word} <command> [options]`),
      `${rel}'s generated region is not the pinned POSIX rendering:\n${body}`);
    // And the Windows spelling is NOT in it, which is the direction that fails if a Windows runner
    // ever regenerates and commits: the assertion above would still pass on a second usage line.
    assert.equal(body.includes('snowarch.cmd'), false,
      `${rel}'s generated region carries a Windows spelling — it is committed, so it must be POSIX`);
  }
});

test('ARC-07-W17 — no generator can render a launcher for the machine it runs on', () => {
  // EVERY GENERATED TARGET IS COMMITTED, so its bytes must be identical on every runner or `gen:check`
  // fails on one of them — and that failure is not cosmetic: on the twelve red Windows cells it took
  // down `lint`, `contract`, the release rehearsal and E-21 in the doctor, because all four read the
  // generated tree. The cause was one generator calling a spelling that read the PROCESS.
  //
  // So the rule is checked rather than remembered: a generator that spells a launcher must PIN the
  // shell it is spelling for. `spellings({ platform: 'linux', env: {} })` says which rendering it means;
  // a bare `spellings()` or `cliSpelling()` means "whatever this machine is", which for a committed file
  // is never right. I cannot force `process.platform` locally — ARC-07 measured that as unusable, since
  // `win32.resolve` on POSIX paths fails everything — so the property is asserted structurally instead.
  //
  // ...AND `scripts/` IS NOT ALL GENERATORS, which ARC-07-C35 found by tripping over it. The rule's
  // reason — "a generated file would differ per runner" — applies to a script that WRITES a committed
  // file. `scripts/ci/assert-state-readable.mjs` writes nothing: it is the assertion two `ci.yml` steps
  // make, and one of those steps exists precisely to check what PowerShell wrote, so the runner's own
  // shell is the answer it must render. Pinning it would make the Windows step assert the POSIX
  // spelling, which is the opposite of its purpose.
  //
  // THE EXEMPTION IS FALSIFIABLE rather than asserted: each listed file must perform no filesystem
  // write. That is what "not a generator" MEANS here, so the list cannot quietly grow to cover a file
  // that does generate — the day one of these writes a file, this fails and the exemption has to be
  // argued again.
  const NOT_GENERATORS = Object.freeze(['scripts/ci/assert-state-readable.mjs',
    // ARC-07-C31 slice 4 — a release PREFLIGHT: it answers `{ ok, message }` and writes nothing, so
    // its message is a maintainer's terminal line and derives. The `WRITES` assertion below is what
    // holds that claim rather than this comment.
    'scripts/lib/release/preflight.mjs']);

  /**
   * ...AND ONE SCRIPT THAT DOES BOTH — ARC-07-C31 slice 4, and the pair above could not cover it.
   *
   * `scripts/ci/doctor-snapshot.mjs` WRITES a release asset, so it cannot claim "not a generator",
   * and two of its lines are `die()` messages read by the maintainer running the capture, so pinning
   * them would hand a Windows reader a command their shell refuses — the defect this row exists for.
   * Nothing it spells reaches the asset.
   *
   * THE CLAIM IS CHECKED IN THE CODE, not taken from a comment: the file's unpinned spelling must be
   * assigned to a constant named `TERMINAL_CLI`, and the count is exact. A second unpinned call, or
   * one that is not named for its audience, fails here.
   */
  const TERMINAL_IN_GENERATOR = Object.freeze(new Map([['scripts/ci/doctor-snapshot.mjs', 1]]));
  const WRITES = /\b(writeFileSync|appendFileSync|mkdirSync|rmSync|renameSync|copyFileSync|createWriteStream)\b/;

  const all = execFileSync('git', ['ls-files', 'scripts', 'packages/contract/gen'],
    { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
    .split('\n').filter((f) => /\.mjs$/.test(f) && !/\.test\./.test(f));

  const notGenerators = [];
  for (const rel of NOT_GENERATORS) {
    assert.ok(all.includes(rel), `${rel} is exempt but is not a tracked script — has it moved?`);
    const writes = codeOf(read(rel)).match(WRITES);
    if (writes) notGenerators.push(`${rel}: exempt as "not a generator" but calls ${writes[0]}`);
  }
  assert.deepEqual(notGenerators, [],
    `the exemption no longer holds:\n  ${notGenerators.join('\n  ')}`);

  const terminalOnly = [];
  for (const [rel, expected] of TERMINAL_IN_GENERATOR) {
    assert.ok(all.includes(rel), `${rel} is exempt but is not a tracked script — has it moved?`);
    const code = codeOf(read(rel));
    const unpinned = code.match(/\b(spellings|cliSpelling|bootstrapSpelling|npmSpelling)\(\s*\)/g) ?? [];
    const named = code.match(/const TERMINAL_CLI = (spellings|cliSpelling)\(\s*\)/g) ?? [];
    if (unpinned.length !== expected) {
      terminalOnly.push(`${rel}: ${unpinned.length} unpinned call(s), the exemption says ${expected}`);
    } else if (named.length !== expected) {
      terminalOnly.push(`${rel}: ${named.length} of ${expected} unpinned call(s) are named `
        + 'TERMINAL_CLI — an unpinned spelling here is exempt only when it says so in its name');
    }
  }
  assert.deepEqual(terminalOnly, [],
    `the terminal-only exemption no longer holds:\n  ${terminalOnly.join('\n  ')}`);

  const generators = all
    .filter((f) => !NOT_GENERATORS.includes(f) && !TERMINAL_IN_GENERATOR.has(f));

  const offences = [];
  for (const rel of generators) {
    codeOf(read(rel)).split('\n').forEach((line, i) => {
      // A call with no argument at all, or with a platform that is not pinned to a literal.
      if (/\b(spellings|cliSpelling|bootstrapSpelling|npmSpelling)\(\s*\)/.test(line)) {
        offences.push(`${rel}:${i + 1}: an unpinned spelling — a generated file would differ per runner`);
      }
    });
  }
  assert.deepEqual(offences, [],
    `${offences.length} generator line(s) spell a launcher for the running machine:\n  `
    + offences.join('\n  '));
});

test('...and the negative: the generator check sees an unpinned call', () => {
  const unpinned = (line) => /\b(spellings|cliSpelling|bootstrapSpelling|npmSpelling)\(\s*\)/.test(line);
  assert.equal(unpinned('  const cli = spellings().cli;'), true);
  assert.equal(unpinned('  cliSpelling()'), true);
  assert.equal(unpinned('  npmSpelling()'), true);
  assert.equal(unpinned("  spellings({ platform: 'linux', env: {} }).cli"), false, 'a pinned call');
  assert.equal(unpinned("  spellings({ platform, env })"), false, 'a threaded call is the caller\'s');
});

test('ARC-07-C31 — every banner message renders the Windows spelling on a Windows shell', async () => {
  // THE GAP THE ARCHITECT'S REVIEW FOUND. Slice 1 made six messages take the spelling, and the only
  // thing holding them was the SOURCE-level guard — which proves no literal remains and says nothing
  // about what a Windows reader is shown. This drives each one and reads the output, which is the
  // property: `tests/doctor/win32-remedies.test.mjs` does the same for the doctor's remedies.
  //
  // `env: {}` is load-bearing, for the reason that file writes out at length: `isWindowsShell` reads
  // SHELL and MSYSTEM and `env` defaults to `process.env`, so `{ platform: 'win32' }` alone renders
  // POSIX on any machine with SHELL set — a case written that way asserts POSIX while believing it
  // asked about Windows.
  const { BANNER, spellings } = await import('../tools/snowarch/lib/text.mjs');
  const win = spellings({ platform: 'win32', env: {} });
  assert.equal(win.cli, '.\\snowarch.cmd', 'the premise moved: win32 no longer spells it this way');

  const rendered = {
    upgrade: BANNER.upgrade('v9.9.9', win),
    staleRegistration: BANNER.staleRegistration(win),
    doctorFail: BANNER.doctorFail(3, win),
    staleSuffix: BANNER.staleSuffix(win),
    timedOut: BANNER.timedOut(win),
    failed: BANNER.failed('TypeError', win),
  };
  for (const [name, line] of Object.entries(rendered)) {
    assert.ok(line.includes(win.cli), `BANNER.${name} does not render ${win.cli}: ${line}`);
    // ...and not the POSIX one, which is what a Windows reader was shown before this slice.
    assert.doesNotMatch(line, /(?<!\.\\snowarch)\.\/snowarch/, `a POSIX launcher survived: ${line}`);
    // A BARE name is the spelling PowerShell refuses — ARC-07-C1's whole finding.
    assert.doesNotMatch(line, /(?<!\.\\)\bsnowarch\.cmd\b/, `a bare snowarch.cmd: ${line}`);
  }

  // `firstRun` names a slash command and no launcher: it must render neither spelling, which is why it
  // is asserted separately rather than left out — "it has none" is a claim worth holding.
  const firstRun = BANNER.firstRun(win);
  assert.doesNotMatch(firstRun, /snowarch\.cmd|\.\/snowarch/, firstRun);
  assert.match(firstRun, /\/snowarch setup-instance/);

  // ...and the POSIX direction, so a member that hard-coded the WINDOWS spelling would not pass above.
  const posix = spellings({ platform: 'linux', env: {} });
  assert.match(BANNER.upgrade('v9.9.9', posix), /\.\/snowarch upgrade\.$/);
  assert.doesNotMatch(BANNER.timedOut(posix), /snowarch\.cmd/);
});

/**
 * ARC-07-C31 slice 2 — THE SENTENCES, DRIVEN, not merely swept.
 *
 * The sweep above proves no literal remains. It says nothing about what a Windows reader is SHOWN,
 * which is the gap the architect's review of slice 1 found: six messages had been repaired and the
 * only thing holding them was a source-level guard that could not read the file they were in.
 *
 * So each helper slice 2 changed is rendered with a win32 spelling and read. `env: {}` is load-bearing
 * — `isWindowsShell` is `platform === 'win32' && !env.SHELL && !env.MSYSTEM` and `env` defaults to
 * `process.env`, so `{ platform: 'win32' }` alone renders POSIX on any machine whose SHELL is set.
 *
 * WHAT IS NOT COVERED HERE, said plainly: `planFamilySwitch` and `syncUpstream` each throw their
 * sentence from inside a network branch — `ls-remote` and `fetch` against the real upstream — so
 * driving them would mean a network fixture, and they are held by the sweep alone for now. Both take
 * a `spell` parameter, so a case can reach them the day one of those fixtures exists.
 */
test('ARC-07-C31 — every sentence slice 2 changed renders the Windows spelling', async () => {
  const WIN = { platform: 'win32', env: {} };
  const win = spellings(WIN);
  const posix = spellings({ platform: 'linux', env: {} });

  const { NOT_BOOTSTRAPPED } = await import('../tools/snowarch/lib/mode.mjs');
  const { NOT_INSTALLED } = await import('../tools/snowarch/lib/instance.mjs');
  const { E12_ABSENT, formatStatus } = await import('../tools/snowarch/lib/docs/status.mjs');
  const { unfetchablePin } = await import('../tools/snowarch/lib/net-sentences.mjs');
  const { formatResult } = await import('../tools/snowarch/lib/docs/verify.mjs');
  const { formatPlan } = await import('../tools/snowarch/lib/docs/family.mjs');

  // [name, windows rendering, posix rendering] — one table, so a helper cannot be covered in one
  // direction only. The POSIX half is what would catch a helper that hard-coded the Windows form.
  const rendered = [
    ['NOT_BOOTSTRAPPED', NOT_BOOTSTRAPPED(win), NOT_BOOTSTRAPPED(posix)],
    ['NOT_INSTALLED', NOT_INSTALLED(win), NOT_INSTALLED(posix)],
    ['E12_ABSENT', E12_ABSENT('skip', win), E12_ABSENT('skip', posix)],
    ['unfetchablePin', unfetchablePin('abc1234', win.cli), unfetchablePin('abc1234', posix.cli)],
    ['formatStatus', formatStatus({ present: false, mode: 'skip' }, win).text,
      formatStatus({ present: false, mode: 'skip' }, posix).text],
    ['formatResult', formatResult({ status: 'missing', allowMissing: false }, win).text,
      formatResult({ status: 'missing', allowMissing: false }, posix).text],
    ['formatPlan', formatPlan({ from: 'a', to: 'b', tip: 'deadbeefcafe', edits: [], review: [] },
      { spell: win }).text,
      formatPlan({ from: 'a', to: 'b', tip: 'deadbeefcafe', edits: [], review: [] },
        { spell: posix }).text],
  ];

  for (const [name, w, p] of rendered) {
    assert.doesNotMatch(w, /\.\/snowarch|\.\/bootstrap\.sh/,
      `${name} renders a POSIX launcher on a Windows shell:\n${w}`);
    assert.equal(/\.\\snowarch\.cmd|\.\\bootstrap\.cmd/.test(w), true,
      `${name} renders no Windows launcher at all:\n${w}`);
    assert.doesNotMatch(p, /snowarch\.cmd|bootstrap\.cmd/,
      `${name} renders a Windows launcher on a POSIX shell:\n${p}`);
  }

  // `renderVersion` needs a whole info object, so it is driven separately rather than shoehorned
  // into the table above.
  const { renderVersion } = await import('../tools/snowarch/lib/version-info.mjs');
  const info = { version: '1.0.0', releaseTag: 'v1.0.0', commit: 'abc1234', contractSha: 'aaaa',
    builtContractSha: 'aaaa', contractMatches: true, floors: {}, docsPin: 'deadbeefcafe',
    docsFamily: 'zurich', docsPinMatches: false, docsPinGitlink: 'feedfacedead' };
  // JOINED: `renderVersion` returns the LINES, not a string — its caller joins them. Matching the
  // array coerces it through `String()`, which joins on commas and would match by accident.
  const vWin = renderVersion(info, win).join('\n');
  assert.match(vWin, /\.\\snowarch\.cmd docs verify/, `renderVersion:\n${vWin}`);
  assert.doesNotMatch(vWin, /\.\/snowarch/, 'a POSIX launcher on a Windows shell');
  assert.match(renderVersion(info, posix).join('\n'), /\.\/snowarch docs verify/);
});

/**
 * ...and the ones whose spelling is REQUIRED refuse to render without it — ARC-07-C31 slice 2.
 *
 * `NOT_BOOTSTRAPPED` and `NOT_INSTALLED` were `const`s handed to `refuse()` and `log.fail()`, so the
 * failure worth preventing is a caller that drops the parentheses and prints the function's source.
 * `E12_ABSENT` is required because TWO consumers render it for two different shells. `unfetchablePin`
 * cannot import the shared guard — `tests/launcher-parity.test.mjs` copies that file alone — so it
 * carries its own, and this case holds that the refusal is still a named TypeError rather than an
 * `undefined` in a sentence whose whole job is to say what to type.
 */
test('ARC-07-C31 — a sentence with a required spelling THROWS rather than printing one', async () => {
  const { NOT_BOOTSTRAPPED } = await import('../tools/snowarch/lib/mode.mjs');
  const { NOT_INSTALLED } = await import('../tools/snowarch/lib/instance.mjs');
  const { E12_ABSENT } = await import('../tools/snowarch/lib/docs/status.mjs');
  const { unfetchablePin } = await import('../tools/snowarch/lib/net-sentences.mjs');

  assert.throws(() => NOT_BOOTSTRAPPED(), { name: 'TypeError', message: /^NOT_BOOTSTRAPPED needs/ });
  assert.throws(() => NOT_INSTALLED(), { name: 'TypeError', message: /^NOT_INSTALLED needs/ });
  // The spelling is the SECOND argument here, which is the slip that cost three Windows cells when
  // `summaryLine`'s options landed in its `checks` slot.
  assert.throws(() => E12_ABSENT('skip'), { name: 'TypeError', message: /^E12_ABSENT needs/ });
  assert.throws(() => unfetchablePin('abc1234'),
    { name: 'TypeError', message: /^unfetchablePin needs the launcher spelling/ });
});

/**
 * ...and so do the six that became required when the rule narrowed — ARC-07-C31.
 *
 * THIS CASE EXISTS BECAUSE A CONTROL WAS INERT. Degrading `loadState` to `spell = spellings()` broke
 * nothing: every caller passes one, so the default was unreachable and no test noticed the guarantee
 * had gone. A rule held only by review is a rule that returns the day someone adds the eleventh
 * caller — and the eleventh caller is exactly what this row already tripped over, `recordedMode`
 * calling through an injected default where a grep could not see it.
 *
 * So each one is called with NO spelling and must refuse. `loadState` is the one that matters most:
 * seven of its callers hold a ctx, and a default would hand each of them the process.
 */
test('ARC-07-C31 — the six that became required refuse to render without a spelling', async () => {
  const { loadState } = await import('../tools/snowarch/lib/state.mjs');
  const { syncUpstream } = await import('../tools/snowarch/lib/docs/upstream.mjs');
  const { formatPlan, applyFamilySwitch } = await import('../tools/snowarch/lib/docs/family.mjs');
  const { formatResult } = await import('../tools/snowarch/lib/docs/verify.mjs');
  const { classifyGitFailure } = await import('../tools/snowarch/lib/docs/sync.mjs');

  const PLAN = { from: 'a', to: 'b', tip: 'deadbeefcafe', edits: [], review: [] };
  // Each refuses BEFORE it does anything — `syncUpstream` and `applyFamilySwitch` would otherwise
  // reach the network and the working tree, so a refusal that came later would be a test that runs a
  // git fetch to prove an argument check.
  for (const [name, call] of [
    ['loadState', () => loadState('/nonexistent')],
    ['syncUpstream', () => syncUpstream({ root: '/nonexistent', config: { docs: {} } })],
    ['formatPlan', () => formatPlan(PLAN)],
    ['formatResult', () => formatResult({ status: 'missing', allowMissing: false })],
    ['classifyGitFailure', () => classifyGitFailure('fatal: nope', { upstream: 'u', pin: 'p' })],
    ['applyFamilySwitch', () => applyFamilySwitch(PLAN, { root: '/nonexistent', config: { docs: {} } })],
  ]) {
    assert.throws(call, { name: 'TypeError', message: new RegExp(`^${name} needs a spellings object`) },
      `${name} rendered without a spelling instead of refusing`);
  }
});

/**
 * ARC-07-C31 slice 4 — the STEPS' sentences, driven, and one refusal a control asked for.
 *
 * The refusal half exists because a control was INERT: putting `failureBlock`'s POSIX default back broke
 * nothing, since its one caller passes a launcher either way. A default only bites the caller that
 * forgets, so the property to hold is that forgetting REFUSES — and `failureBlock` is the case that
 * earned it, because the caller which never passed one is exactly how a Windows reader resuming an
 * install was shown `./bootstrap.sh`.
 */
test('ARC-07-C31 — the steps\' sentences render the reader\'s shell, and refuse without one', async () => {
  const WIN = { platform: 'win32', env: {} };
  const win = spellings(WIN);
  const posix = spellings({ platform: 'linux', env: {} });

  const { failureBlock, CORPUS_TEXT } = await import('../tools/snowarch/lib/steps/format.mjs');
  const { mapSyncFailure } = await import('../tools/snowarch/lib/steps/B02.mjs');
  const { nextText } = await import('../tools/snowarch/lib/bootstrap.mjs');

  const rendered = [
    ['failureBlock', failureBlock({ id: 'B04', cause: 'x', remedy: null, launcher: win.bootstrap })
      .join('\n'),
    failureBlock({ id: 'B04', cause: 'x', remedy: null, launcher: posix.bootstrap }).join('\n')],
    ['CORPUS_TEXT.skipConsequence', CORPUS_TEXT.skipConsequence(win), CORPUS_TEXT.skipConsequence(posix)],
    ['CORPUS_TEXT.areaMissing', CORPUS_TEXT.areaMissing('itsm', win), CORPUS_TEXT.areaMissing('itsm', posix)],
    ['mapSyncFailure', mapSyncFailure({ code: 999, message: 'x' }, win).remedy,
      mapSyncFailure({ code: 999, message: 'x' }, posix).remedy],
    ['nextText', nextText({ stoppedAt: 'B02' }, { mode: 'design-only' }, win),
      nextText({ stoppedAt: 'B02' }, { mode: 'design-only' }, posix)],
  ];
  for (const [name, w, p] of rendered) {
    assert.doesNotMatch(w, /\.\/snowarch|\.\/bootstrap\.sh/,
      `${name} renders a POSIX launcher on a Windows shell:\n${w}`);
    assert.equal(/\.\\snowarch\.cmd|\.\\bootstrap\.cmd/.test(w), true,
      `${name} renders no Windows launcher at all:\n${w}`);
    assert.doesNotMatch(p, /snowarch\.cmd|bootstrap\.cmd/,
      `${name} renders a Windows launcher on a POSIX shell:\n${p}`);
  }

  // ...and the refusals. `failureBlock` takes a plain string rather than a spellings object, so its
  // message is its own; the other two carry `needSpell`'s.
  assert.throws(() => failureBlock({ id: 'B04', cause: 'x', remedy: null }),
    { name: 'TypeError', message: /^failureBlock needs a launcher spelling/ });
  assert.throws(() => CORPUS_TEXT.areaMissing('itsm'),
    { name: 'TypeError', message: /^CORPUS_TEXT\.areaMissing needs/ });
  assert.throws(() => mapSyncFailure({ code: 999, message: 'x' }),
    { name: 'TypeError', message: /^mapSyncFailure needs/ });
  assert.throws(() => nextText({ stoppedAt: 'B02' }, { mode: 'design-only' }),
    { name: 'TypeError', message: /^nextText needs/ });
});

/**
 * ARC-07-C31 slice 4 — the three sites a case reaches through a SEAM, driven by argument.
 *
 * The row claimed a case drives each of slice 4's derivations. Control AA showed that was not true of
 * `runSteps`'s threading, and auditing the rest found three more: `finish`'s two sentences, `interrupt`'s
 * resume line, and `storePlan`'s unreadable-store line. Each takes its dependencies as parameters, so
 * each can be driven with a win32 shell and read — no fixture beyond a temp directory.
 *
 * What is NOT here is said in the row rather than implied: `B02.run`'s and `B04.run`'s inline remedies
 * need a corpus and an `npm ci` to reach, so they are held by the source sweep and by `mapSyncFailure`,
 * which IS driven, rather than by a case of their own.
 */
test('ARC-07-C31 — finish, interrupt and storePlan spell the shell they are told', async () => {
  const WIN = { platform: 'win32', env: {} };
  const win = spellings(WIN);
  const posixSpell = spellings({ platform: 'linux', env: {} });

  const { finish } = await import('../tools/snowarch/lib/commands/upgrade.mjs');
  const { interrupt } = await import('../tools/snowarch/lib/steps/index.mjs');

  // `finish`: its `run` is a seam, so a non-zero bootstrap is one stub away.
  const said = [];
  const log = { step: (l) => said.push(l), fail: (l) => said.push(l), ok: (l) => said.push(l),
    warn: (l) => said.push(l), note: (l) => said.push(l), debug: () => {} };
  await finish({ root: '/nonexistent', env: {}, platform: 'win32', log,
    run: () => ({ status: 1 }), target: 'v9.9.9', latest: 'v9.9.9', remote: 'origin',
    now: () => new Date(0), state: { mode: 'design' } });
  const finished = said.join('\n');
  assert.match(finished, /\.\\snowarch\.cmd upgrade/, `finish did not spell win32:\n${finished}`);
  assert.match(finished, /\.\\bootstrap\.cmd/, `finish's bootstrap spelling:\n${finished}`);
  assert.doesNotMatch(finished, /\.\/snowarch|\.\/bootstrap\.sh/, finished);

  // `interrupt`: every dependency is a parameter, including the platform it already took and the env
  // slice 4 added beside it.
  const interrupted = [];
  interrupt({ root: '/nonexistent', state: { steps: {} }, live: { step: 'B04' },
    onLine: (l) => interrupted.push(l), now: () => new Date(0), save: () => {},
    platform: 'win32', env: {}, spawn: () => ({}) });
  assert.match(interrupted.join('\n'), /re-run \.\\bootstrap\.cmd to resume at B04/);

  // ...and the POSIX direction for both, so a site that hard-coded the Windows form could not pass.
  const posixSaid = [];
  const plog = { ...log, step: (l) => posixSaid.push(l), fail: (l) => posixSaid.push(l) };
  await finish({ root: '/nonexistent', env: {}, platform: 'linux', log: plog,
    run: () => ({ status: 1 }), target: 'v9.9.9', latest: 'v9.9.9', remote: 'origin',
    now: () => new Date(0), state: { mode: 'design' } });
  assert.doesNotMatch(posixSaid.join('\n'), /snowarch\.cmd|bootstrap\.cmd/);
  const posixInterrupt = [];
  interrupt({ root: '/nonexistent', state: { steps: {} }, live: { step: 'B04' },
    onLine: (l) => posixInterrupt.push(l), now: () => new Date(0), save: () => {},
    platform: 'linux', env: {}, spawn: () => ({}) });
  assert.match(posixInterrupt.join('\n'), /re-run \.\/bootstrap\.sh to resume at B04/);

  // `storePlan` reads the store from disk rather than through a seam, so this one costs a temp
  // directory — which is still cheaper than leaving the site to the sweep alone.
  const { storePlan } = await import('../tools/snowarch/lib/commands/upgrade.mjs');
  const dir = tempDir('c31-storeplan-');
  try {
    mkdirSync(join(dir, '.local'), { recursive: true });
    writeFileSync(join(dir, '.local', 'instances.json'), '{ not json');
    assert.match(storePlan(dir, 'v9.9.9', { spell: win }).line, /\.\\snowarch\.cmd store migrate/);
    assert.match(storePlan(dir, 'v9.9.9', { spell: posixSpell }).line, /\.\/snowarch store migrate/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
