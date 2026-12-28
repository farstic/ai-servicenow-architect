// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C271 — docs/INSTALL-WINDOWS.md is true of the product it describes.
 *
 * The page is for a Windows end user who has nothing installed and follows it from top to bottom, one command at a time. It was written
 * from the first end-to-end install on such a machine (2026-11-12), and a page like that goes wrong in one of two ways: a screen it quotes
 * stops being what the product prints, or a command it tells the reader to type stops being one the product has. This file holds both,
 * and the shape the reader depends on: one command per block, no administrator rights, the licence in place before the installer.
 *
 * WHAT IS DERIVED, AND FROM WHAT. The product's own constants where the product exports them (the plan screen's two orientation lines
 * and its header, the instance sub-command table, the licence file's path); its source text where it does not (the wizard's questions and
 * menus are strings inside functions), so a phrase on the page must occur there verbatim. Nothing here is a copy of the product's text kept
 * for the test: the phrase list names what the PAGE says, and the product is asked whether it still says so.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');
const href = (rel) => pathToFileURL(join(root, rel)).href;
const PAGE = 'docs/INSTALL-WINDOWS.md';
const page = read(PAGE);

/** Whitespace folded, so a sentence wrapped across two source lines is still one sentence. */
const fold = (s) => s.replace(/\s+/g, ' ').trim();

/**
 * The page's fenced blocks, each with the line that introduces it and the heading it sits under.
 * A line ending `Run:` introduces a command; a line starting `On screen` introduces what the reader sees.
 */
function blocksOf(text) {
  const out = [];
  let heading = '';
  let label = '';
  let open = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('```')) {
      if (open) { out.push(open); open = null; } else {
        open = { kind: /(^|\s)Run:$/.test(label) ? 'run' : label.startsWith('On screen') ? 'screen' : 'other', label, heading, lines: [] };
      }
      continue;
    }
    if (open) { open.lines.push(line); continue; }
    if (/^#{1,4} /.test(line)) heading = line.replace(/^#+ /, '');
    if (line.trim() !== '') label = line.trim();
  }
  return out;
}
const blocks = blocksOf(page);
const runs = blocks.filter((b) => b.kind === 'run');
const screens = blocks.filter((b) => b.kind === 'screen');
/** Every command line the page asks for, in order. */
const commands = runs.flatMap((b) => b.lines.filter((l) => l.trim() !== '').map((line) => ({ line, heading: b.heading })));

/** The product's source text: every place a screen's words are written. Unescaped, so a `—` in a string is the dash on the page. */
function productText() {
  const walk = (dir, accept, out = []) => {
    for (const name of readdirSync(join(root, dir))) {
      const rel = `${dir}/${name}`;
      if (statSync(join(root, rel)).isDirectory()) walk(rel, accept, out); else if (accept.test(name)) out.push(rel);
    }
    return out;
  };
  const files = [
    ...walk('packages/snowarch/src/cli', /\.ts$/), ...walk('packages/snowarch/src/licence', /\.ts$/),
    ...walk('tools/snowarch/lib', /\.(mjs|json)$/),
  ];
  return fold(files.map(read).join('\n')
    .replace(/\\u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\'/g, "'").replace(/\\"/g, '"')
    // A sentence the source writes as two literals joined with `+` is one sentence on the screen.
    .replace(/['"`]\s*\+\s*['"`]/g, ''));
}

test('ARC-09-C271 — the page has the steps it is read in, and the product points at two of them', () => {
  for (const heading of ['Step 1 · Open PowerShell the normal way', 'Step 2 · Install the programs', '2a · Git for Windows', '2b · Node.js',
    '2c · Claude Code', '2d · Tell Windows where Claude Code is', '2e · Open a fresh window and check', '2f · draw.io Desktop (for the diagrams)',
    'Step 3 · Sign in to Claude Code', 'Step 4 · Download the AI Architect', 'Step 5 · Add your licence', 'Step 6 · Run the installer',
    'Step 7 · Check your licence', 'Step 8 · Start the AI Architect', 'Change settings later', 'Licence renewal', 'New releases',
    'If something goes wrong', 'Uninstall', 'Your data and safety']) {
    assert.match(page, new RegExp(`^#{2,3} ${heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'), `no heading "${heading}"`);
  }
  // remedies.json sends a reader whose git or Node.js is missing to "docs/INSTALL-WINDOWS.md, step 2a" and "step 2b".
  const remedies = JSON.parse(read('tools/snowarch/lib/remedies.json'));
  for (const id of ['git', 'node']) {
    const m = /docs\/INSTALL-WINDOWS\.md, step (\d[a-z])/.exec(remedies[id].win32);
    assert.ok(m, `the Windows ${id} remedy no longer names a step of the page: ${remedies[id].win32}`);
    assert.match(page, new RegExp(`^### ${m[1]} · `, 'm'), `the ${id} remedy names step ${m[1]}, which the page does not have`);
  }
});

test('ARC-09-C271 — every command block holds exactly one command', () => {
  assert.ok(runs.length >= 40, `only ${runs.length} command blocks found: the parser lost some`);
  const bad = runs.filter((b) => b.lines.filter((l) => l.trim() !== '').length !== 1);
  assert.deepEqual(bad.map((b) => `${b.heading}: ${b.lines.join(' / ')}`), [],
    'a pasted block of several lines arrived broken on the first end-to-end install, and PowerShell asked a question nobody expected');
});

test('ARC-09-C271 — no command needs administrator rights, changes the machine, or has a hole in it', () => {
  for (const { line, heading } of commands) {
    assert.doesNotMatch(line, /\bwinget\b|msiexec|-Verb\s+RunAs|Set-ExecutionPolicy|\bHKLM\b|\bschtasks\b|\bsc\.exe\b|\bsudo\b/i,
      `${heading}: ${line}`);
    // A PATH change is the user's, never the machine's.
    if (/SetEnvironmentVariable\(/.test(line)) assert.match(line, /, "User"\)$/, `${heading}: this changes more than the user's PATH: ${line}`);
    // Paste-ready: the last time a placeholder was pasted it went into a prompt that stored it.
    assert.doesNotMatch(line, /<[A-Za-z][^>]*>/, `${heading}: a placeholder in a command: ${line}`);
  }
});

test('ARC-09-C271 — a normal window, checked: Win + R, and the one command that reads the integrity level', () => {
  assert.match(page, /Press \*\*Win \+ R\*\*/);
  assert.match(page, /Do not press Ctrl\+Shift\+Enter, and do not choose \*Run as administrator\*/);
  assert.ok(commands.some((c) => c.line === 'whoami /groups | findstr Level'), 'the check of the window\'s level is gone');
  assert.match(page, /`Medium Mandatory Level` means a normal window/);
  assert.match(page, /`High Mandatory Level` means an administrator window/);
});

test('ARC-09-C271 — the licence is in place before the installer, under the name the product reads', async () => {
  const at = (pred) => commands.findIndex(pred);
  const mkdir = at((c) => c.line === 'mkdir .local -Force');
  const copy = at((c) => /^Copy-Item "\$HOME\\Downloads\\LIC-[\d-]+\.json" \.local\\licence\.json$/.test(c.line));
  const boot = at((c) => c.line === '.\\bootstrap.cmd');
  assert.ok(mkdir >= 0 && copy >= 0 && boot >= 0, 'one of the three commands is gone');
  assert.ok(mkdir < copy && copy < boot, 'the folder, then the licence, then the installer');
  // ...and `.local\licence.json` is the file the product reads, spelled the British way.
  const { licencePath } = await import(href('packages/snowarch/dist/licence/state.js'));
  const base = join(root, 'x');
  const rel = licencePath(base).slice(base.length + 1).replaceAll('/', '\\');
  assert.equal(rel, '.local\\licence.json');
  assert.match(page, /spelled with a \*\*c\*\*, the British way/);
  // The renewal puts the new file over the old one with the same command shape.
  assert.ok(commands.filter((c) => /\.local\\licence\.json$/.test(c.line)).length >= 2, 'the renewal command is gone');
});

test('ARC-09-C271 — step 2d is the line the installer prints when it finds Claude Code off PATH', () => {
  // ARC-09-C270: when `claude` is not on PATH and the native installer's file is there, B00 prints the fix for the platform, and the
  // fix ends the line. The page tells the reader the same command in the main steps, so the reader is not sent to a failure to meet it.
  const fix = JSON.parse(read('tools/snowarch/lib/remedies.json')).claudeCode.offPath.win32;
  const command = fix.slice(fix.indexOf('[Environment]::'));
  assert.ok(command.startsWith('[Environment]::SetEnvironmentVariable('), `the product's fix no longer ends in the PowerShell line: ${fix}`);
  assert.equal(commands.filter((c) => c.line === command).length, 1, 'the page does not give the command the installer prints, once');
  assert.match(page, /The installer prints this same command if it ever finds Claude Code installed but its folder not on PATH\./);
});

test('ARC-09-C271 — the plan screen is the product\'s: its two lines, its header, its keys', async () => {
  const { ORIENTATION, HEADER, ackLine } = await import(href('tools/snowarch/lib/plan.mjs'));
  const text = fold(screens.flatMap((b) => b.lines).join('\n'));
  for (const line of [...ORIENTATION, HEADER]) assert.ok(text.includes(fold(line)), `the plan screen on the page lacks: ${line}`);
  // Type 1, Enter; type 2, Enter; Enter. The acknowledgement after the second key is the product's sentence for it.
  assert.ok(text.includes(fold(ackLine({ label: 'Mode', to: 'live', key: '1' }))), 'the screen after choosing live is not the product\'s');
  assert.match(page, /1\. Type `1` and press \*\*Enter\*\*\./);
  assert.match(page, /2\. Type `2` and press \*\*Enter\*\*\./);
  assert.match(page, /3\. Press \*\*Enter\*\* once more\./);
});

/**
 * What the page says on a screen and the product must still say. One phrase per line of a screen that the product writes whole; the
 * lines it assembles from parts (a step number, a count, a path) are matched by their fixed part. Each must be on the page AND in the
 * product's source, so changing either side without the other fails here.
 */
const SCREEN_PHRASES = [
  // The wizard's frame and its seven steps.
  'Instance wizard — seven steps (six questions and a login check).',
  'Have ready: the instance URL and a username + password for it. Nothing is saved until the end.',
  'a short name you will type in commands, e.g. pdi, acme-dev',
  'Instance URL (https://<host>, no path)',
  'What is this instance?',
  'your personal developer instance (devNNNNNN.service-now.com)',
  'a shared development instance',
  'a test / UAT instance',
  'real users; the wizard saves it read-only',
  'Authentication?',
  'username + password (recommended for PDI; no instance-side setup)',
  'OAuth password grant (legacy; needs client id + secret AND a user password;',
  'Username (a ServiceNow user on this instance — admin on a PDI)',
  'Password (nothing is shown while you type):',
  'Checking the login and what this account may do (read-only, a few seconds)',
  // The product writes the label and the environment as values: the page shows an example, the product its template.
  ['Permissions for instance "pdi" (environment pdi) — what Claude\'s tools may do there.',
    'Permissions for instance "${label}" (environment ${environment}) — what Claude\'s tools may do there.'],
  'Enter = apply as shown · a number opens that flag · "preset <name>" switches · "?" explains',
  // The plan screen's menus.
  'works from the ServiceNow docs and the specialist skills; no instance',
  'also connects one ServiceNow instance (the wizard asks for URL and login)',
  'live needs a ServiceNow instance (wizard runs in this terminal)',
  'full = whole corpus · skip = none (the doctor will report FAIL)',
  // The end of the install.
  'Health check (quick):',
  'more run with',
  'Next: run',
  // The wizard's line when the store could not be locked (ARC-09-C272); the troubleshooting table quotes its start.
  'Its permissions could not be restricted',
];

test('ARC-09-C271 — the words on the screens are the product\'s, in both directions', () => {
  const product = productText();
  const onPage = fold(page);
  for (const entry of SCREEN_PHRASES) {
    const [shown, written] = Array.isArray(entry) ? entry : [entry, entry];
    assert.ok(onPage.includes(fold(shown)), `the page lacks: ${shown}`);
    assert.ok(product.includes(fold(written)), `the product no longer says (the page still does): ${written}`);
  }
});

test('ARC-09-C271 — the store line of question 7 is the one `storeLine` builds, and the doctor has the check and the repair the page names', async () => {
  // ARC-09-C272: on Windows the wizard says who can read the store from what the save DID, and `storeLine` builds that sentence. The screen of
  // question 7 quotes it, so the page is asked of the function and not of a copy of its words. The store is the checkout's own
  // (`.local\instances.json` in the folder the install runs in), which is where this guide puts it. `{}` is the environment: the second line of
  // a failed lock is spelled for the shell, and an empty one is Windows PowerShell whatever runs the test.
  const { storeLine } = await import(href('packages/snowarch/dist/cli/instance.js'));
  // The launcher the page types in Windows PowerShell is the product's own spelling of it, not a copy kept here.
  const { cliSpelling } = await import(href('packages/snowarch/dist/cli/tty.js'));
  const cli = cliSpelling('win32', {});
  const store = 'C:\\Users\\you\\AI-Arch\\.local\\instances.json';
  const lineOf = (acl) => storeLine(store, 'win32', store, acl, {});
  const screen = fold(screens.flatMap((b) => b.lines).join('\n'));
  const private_ = lineOf({ state: 'created' }).split('\n')[0];
  assert.equal(private_, 'Saved to .local\\instances.json in this folder — readable only by you.');
  assert.ok(screen.includes(fold(private_)), `the screen of question 7 on the page lacks the product's line: ${private_}`);
  // The three ways a save ends with a store only the account can read begin with that sentence; the last adds a line saying what it changed,
  // which Step 4 of the page explains in words.
  for (const acl of [{ state: 'private' }, { state: 'locked', was: null }]) assert.equal(lineOf(acl).split('\n')[0], private_, acl.state);
  assert.match(page, /the wizard adds a line saying who could, and that the permissions were changed just now/);
  // A lock that failed does not say "readable only by you", and it names the repair that the troubleshooting table gives.
  const failed = fold(lineOf({ state: 'failed', reason: 'Access is denied.' }));
  assert.ok(!failed.includes('readable only by you'), 'a lock that failed was reported as private');
  assert.ok(failed.includes(`${cli} doctor --fix tries again`), `the failed line no longer names the doctor's repair: ${failed}`);
  assert.ok(page.includes(`Run ${cli} doctor --fix. It shows what it will change and changes it when you press Enter.`), 'the troubleshooting row lost the repair');
  assert.ok(page.includes(`\`${cli} doctor --fix\` repairs it after showing what it will change`), 'the safety list lost the repair');
  // ...and the doctor has what the page names: SV-02 reads the store's permissions, `--fix` is its flag, F9 is the repair that locks the folder.
  assert.match(read('packages/snowarch/src/doctor/checks.ts'), /id: 'SV-02',\s*title: 'store'/);
  const { COMMANDS } = await import(href('tools/snowarch/lib/cli.mjs'));
  assert.match(String(COMMANDS.doctor.usage({})), /\[--fix\]/);
  assert.match(read('tools/snowarch/lib/doctor/fix.mjs'), /id: 'F9', kind: 'store-acl'/);
  // The lock is to the account and SYSTEM; the doctor also accepts the administrators, because they can take a file over, and the page says both.
  assert.match(page, /so that only your account and the system can read them \(the computer's administrators can always take a file over\)/);
  assert.match(read('packages/snowarch/src/doctor/checks.ts'), /readable only by you \(and SYSTEM and Administrators\)/);
});

test('ARC-09-C271 — the settings commands are the product\'s: each sub-command, with the arguments it takes', async () => {
  const { SUB_COMMANDS } = await import(href('packages/snowarch/dist/cli/help-tables.js'));
  const seen = new Set();
  for (const { line } of commands.filter((c) => c.line.startsWith('.\\snowarch.cmd instance '))) {
    const words = line.split(/\s+/).slice(2);          // after `.\snowarch.cmd instance`
    const [sub, ...rest] = words;
    seen.add(sub);
    assert.ok(sub in SUB_COMMANDS, `the page uses "instance ${sub}", which the product does not have: ${line}`);
    const { positionals } = SUB_COMMANDS[sub];
    const flags = rest.filter((w) => /^[A-Z_]+=(on|off)$/.test(w));
    const plain = rest.filter((w) => !flags.includes(w));
    if (positionals >= 0) assert.equal(plain.length, positionals, `"instance ${sub}" takes ${positionals} argument(s): ${line}`);
    else assert.ok(plain.length === 1 && flags.length >= 1, `"instance ${sub}" takes a label and FLAG=on|off pairs: ${line}`);
  }
  for (const sub of ['set-credentials', 'set-preset', 'set-flags', 'test', 'list', 'remove']) assert.ok(seen.has(sub), `the page no longer shows instance ${sub}`);
  // The permission names the page uses are the six the wizard lists.
  for (const flag of ['WRITE', 'CMDB_WRITE', 'SCRIPTING', 'ATF', 'NOW_ASSIST', 'FLUENT']) assert.match(page, new RegExp(`\\| ${flag} \\|`));
});

test('ARC-09-C271 — the other commands exist: mode, doctor, licence check, upgrade, version', async () => {
  const lines = commands.map((c) => c.line);
  for (const expected of ['.\\snowarch.cmd mode design', '.\\snowarch.cmd mode live', '.\\snowarch.cmd doctor', '.\\snowarch.cmd licence check',
    '.\\snowarch.cmd upgrade --check', '.\\snowarch.cmd upgrade', '.\\snowarch.cmd version']) {
    assert.ok(lines.includes(expected), `the page lacks: ${expected}`);
  }
  // Every `.\snowarch.cmd <verb>` on the page is a verb of the CLI's own table.
  const { COMMANDS } = await import(href('tools/snowarch/lib/cli.mjs'));
  const used = new Set(commands.filter((c) => c.line.startsWith('.\\snowarch.cmd ')).map((c) => c.line.split(/\s+/)[1]));
  for (const verb of used) assert.ok(verb in COMMANDS, `the page uses "${verb}", which the CLI does not have`);
  for (const verb of ['version', 'mode', 'doctor', 'instance', 'upgrade', 'licence']) assert.ok(used.has(verb), `the page no longer uses ${verb}`);
  // The arguments: `upgrade --check` is upgrade's own flag; `mode live|design` are mode's; `licence check` is a licence sub-command.
  assert.match(String(COMMANDS.upgrade.usage({})), /--check/);
  assert.match(String(COMMANDS.mode.usage({})), /\[live\|design\]/);
  assert.match(read('tools/snowarch/lib/commands/licence.mjs'), /check/);
  // The licence states the page explains are the product's, no more and no fewer: the table under Step 7 has one row for each.
  const union = /export type LicenceState = ([^;]+);/.exec(read('packages/snowarch/src/licence/core.ts'));
  assert.ok(union, 'the product no longer declares LicenceState where it did');
  const states = [...union[1].matchAll(/'(\w+)'/g)].map((m) => m[1]);
  const rows = [...page.matchAll(/^\| (ok|expiring|expired|missing|invalid|revoked) \| /gm)].map((m) => m[1]);
  assert.deepEqual([...rows].sort(), [...states].sort(), 'the licence table on the page and the product\'s states disagree');
});

test('ARC-09-C271 — what a reader is told about Node.js is what CI runs', () => {
  const node = /\| Node\.js \| ([^|]*) \|/.exec(page);
  assert.ok(node, 'the version table has no Node.js row');
  // ARC-09-C300 — 26 has a cell on macOS now, because the macOS guide installs Node.js 26 there, so all four versions are tested on all three systems.
  assert.match(node[1], /tested with Node\.js 20, 22, 24 and 26 on Windows, macOS and Linux\.$/);
  const ci = JSON.parse(read('tests/fixtures/required-contexts.json')).contexts;
  for (const os of ['ubuntu-latest', 'macos-latest', 'windows-latest']) {
    for (const v of [20, 22, 24, 26]) assert.ok(ci.includes(`test (${os}, node ${v})`), `test (${os}, node ${v}) is not a context CI produces`);
  }
  // ...and the README and the install page say the same, in the same words.
  for (const rel of ['README.md', 'docs/INSTALL.md']) {
    assert.match(read(rel), /Node\.js ≥ \*\*20\*\* \(22 LTS recommended; 20, 22, 24 and 26 tested on Linux, macOS and Windows\)/, rel);
  }
});

test('ARC-09-C271 — each program the page downloads is one version: in the download, on PATH, on the check screen and in the record', () => {
  // The first version of the page downloaded Node.js 22.23.5 and recorded an end-to-end run on 26.13.0 (the architect's review of #578): the Node.js a
  // reader installed was not the one that had been run. The record (the closing paragraph) is what the run used, so each download the page pins must
  // name the same version, and Node.js must name it in the places a reader meets it: the URL, the folder step 2b puts on PATH, and the check in 2e.
  const record = page.split('\n').find((l) => l.startsWith('Tested end to end on ')) ?? '';
  assert.ok(record, 'the page lost its record of the end-to-end run');
  const one = (re, what) => {
    const found = commands.filter((c) => re.test(c.line));
    assert.equal(found.length, 1, `${what}: expected one command, found ${found.length}`);
    return found[0].line;
  };
  // Node.js: `…/dist/v<V>/node-v<V>-win-x64.zip`, unpacked into Programs (the zip's top folder is named for the file), that folder added to PATH.
  const download = one(/nodejs\.org\/dist\//, 'the Node.js download');
  const n = /nodejs\.org\/dist\/v(\d+\.\d+\.\d+)\/node-v(\d+\.\d+\.\d+)-win-x64\.zip /.exec(download);
  assert.ok(n && n[1] === n[2], `the Node.js download is not one versioned win-x64 zip: ${download}`);
  const node = n[1];
  const onPath = one(/^\[Environment\]::SetEnvironmentVariable\("Path", .*\\Programs\\node-v/, 'the Node.js folder on PATH');
  assert.ok(onPath.includes(`\\Programs\\node-v${node}-win-x64;`), `the folder on PATH is not the one the download unpacks (node-v${node}-win-x64): ${onPath}`);
  assert.ok(screens.some((b) => b.lines.includes(`v${node}`)), `the check in 2e does not show v${node}`);
  assert.ok(record.includes(`Node.js ${node} `), `the record of the run does not name Node.js ${node}`);
  // The size beside the download was measured on that version's zip (nodejs.org/dist, 2026-11-12: 41,157,375 bytes); a new version is measured again.
  const MEASURED_MB = { '26.13.0': 41 };
  assert.ok(node in MEASURED_MB, `measure node-v${node}-win-x64.zip (nodejs.org/dist/v${node}/) and add its size here`);
  assert.match(page, new RegExp(`This is the zip version \\(${MEASURED_MB[node]} MB\\)`));
  // Git and draw.io: the version in the download is the version in the record.
  const git = /releases\/download\/v(\d+\.\d+\.\d+)\.windows\.1\/Git-(\d+\.\d+\.\d+)-64-bit\.exe/.exec(one(/git-for-windows\/git\/releases\/download\//, 'the Git download'));
  assert.ok(git && git[1] === git[2], 'the Git download is not one versioned installer');
  assert.ok(record.includes(`Git ${git[1]} `), `the record does not name Git ${git[1]}`);
  const drawio = /drawio-desktop\/releases\/download\/v(\d+\.\d+\.\d+)\/draw\.io-(\d+\.\d+\.\d+)-windows\.zip/.exec(one(/jgraph\/drawio-desktop\/releases\/download\//, 'the draw.io download'));
  assert.ok(drawio && drawio[1] === drawio[2], 'the draw.io download is not one versioned zip');
  assert.ok(record.includes(`draw.io ${drawio[1]} `), `the record does not name draw.io ${drawio[1]}`);
  // The record also names what was on the machine and the page does not install: PowerShell 7. It says so, and no command of the page needs it, so a
  // reader is not sent to look for a step (the architect's review of #578).
  assert.ok(record.includes('PowerShell 7.7.0 (zip; present on the test machine, not needed by this guide)'), 'the record names PowerShell 7 without saying that the guide does not need it');
  assert.equal(commands.some((c) => /\bpwsh\b|PowerShell-7/i.test(c.line)), false, 'a command of the page runs in PowerShell 7, so the record cannot say that the guide does not need it');
});

test('ARC-09-C271 — the page is linked from where a Windows reader starts, and carries a release tag the release writes', () => {
  assert.match(read('README.md'), /\]\(docs\/INSTALL-WINDOWS\.md\)/);
  assert.match(read('docs/INSTALL.md'), /\]\(INSTALL-WINDOWS\.md\)/);
  // One clone command, pinned to a release; the release's writer owns the tag (scripts/lib/release/writers.mjs).
  assert.equal(commands.filter((c) => /^git -c advice\.detachedHead=false clone --branch v\d+\.\d+\.\d+ https:\/\/github\.com\/farstic\/snowarch\.git AI-Arch$/.test(c.line)).length, 1);
  // No other release number is written on the page by hand outside the examples the page says are examples.
  assert.match(page, /The screens in this guide are examples\./);
});

test('ARC-09-C271 — the three no-administrator messages are on the page and on the troubleshooting page, in the same words', () => {
  const troubleshooting = read('docs/TROUBLESHOOTING.md');
  for (const message of ['0x8a15000f : Data required by the source is missing', 'The operation was canceled by the user', 'is not recognized']) {
    assert.ok(page.includes(message), `the page lacks: ${message}`);
    assert.ok(troubleshooting.includes(message), `the troubleshooting page lacks: ${message}`);
  }
  // ...and the one command that reloads PATH in the current window is the same on both.
  const reload = '$env:Path = [Environment]::GetEnvironmentVariable("Path", "User") + ";" + [Environment]::GetEnvironmentVariable("Path", "Machine")';
  assert.ok(commands.some((c) => c.line === reload), 'the page lacks the command that reloads PATH');
  assert.ok(troubleshooting.includes(reload), 'the troubleshooting page lacks the command that reloads PATH');
});

test('ARC-09-C271 — now-sdk needs npm\'s global folder on PATH: the page puts it there and the modes page says why', () => {
  assert.ok(commands.some((c) => /^\[Environment\]::SetEnvironmentVariable\("Path", .* \+ ";[^"]*;\$env:APPDATA\\npm", "User"\)$/.test(c.line)),
    'step 2b no longer adds %APPDATA%\\npm to the user PATH');
  assert.match(read('docs/MODES-AND-PRESETS.md'), /On Windows npm puts a global tool in `%APPDATA%\\npm`/);
});

test('ARC-09-C271 — the Word converter is run under the PowerShell every Windows has, in every example', () => {
  for (const [rel, script] of [['scripts/README.md', 'md-to-docx'], ['scripts/md-to-docx.ps1', 'md-to-docx'], ['scripts/render-diagrams.ps1', 'render-diagrams']]) {
    const text = read(rel);
    assert.equal(/^\s*pwsh\s+scripts/m.test(text), false, `${rel} still runs a script under pwsh`);
    assert.match(text, new RegExp(`powershell -NoProfile -ExecutionPolicy Bypass -File scripts[\\\\/]${script}\\.ps1 `), `${rel} lacks the Windows PowerShell form`);
  }
  // ARC-09-C399 — the page renderer takes a PDF and a folder, both by name; the line gave it a .docx, and the page said three times that it starts Word.
  const readme = fold(read('scripts/README.md'));
  assert.match(readme, /render-pdf-pages\.ps1 -Pdf clients\/<client>\/designs\/MyDesign\.pdf -OutDir clients\/<client>\/designs/);
  assert.doesNotMatch(readme, /render-pdf-pages\.ps1 clients|PDF via Word/);
  assert.match(readme, /`render-pdf-pages\.ps1` does not convert a Word file/);
  assert.match(read('scripts/render-pdf-pages.ps1'), /^\s*powershell -NoProfile -ExecutionPolicy Bypass -File scripts\\render-pdf-pages\.ps1 /m);
});

test('ARC-09-C396 — Every day: the proxy comes before the commands, so that claude is not started without it', () => {
  const day = page.slice(page.indexOf('\n## Every day\n'), page.indexOf('\n## Change settings later\n'));
  const proxy = day.indexOf('Behind a company proxy');
  assert.ok(proxy > 0 && proxy < day.indexOf('```'), 'the sentence about the proxy stands after a command');
});

test('ARC-09-C386 — an older release that takes the product\'s folders for extra files has its row: they are not moved', () => {
  const row = page.split('\n').find((l) => l.startsWith('| ') && l.includes('not in its signed file list'));
  assert.ok(row, 'no row');
  assert.match(row, /Do not move them/);
  assert.match(row, /outside OneDrive/);
  assert.match(row, /`?\.local`?/);
});

// ── ARC-09-C310: Windows PowerShell takes npm.ps1 for the bare name npm, and the default policy blocks every script ───────────────────────────────
// A reader followed this page in Windows PowerShell 5.1 and `npm --version` of step 2e answered `npm.ps1 cannot be loaded because running scripts is disabled
// on this system`. The Node.js zip puts `npm.ps1` beside `npm.cmd`, and so does `npm install -g` for a tool it installs. The page types the `.cmd` names; the
// guard over all three guides is tests/windows-npm-shims.test.mjs, and the words below are the ones the architect approved (2026-11-23).
const BLOCKED = 'npm.ps1 cannot be loaded because running scripts is disabled on this system';
const BLOCKED_FIX = 'Windows blocks PowerShell scripts by default, and PowerShell took the script `npm.ps1` for `npm`. Type `npm.cmd` in place of `npm` (for example `npm.cmd --version`), '
  + 'and `now-sdk.cmd` in place of `now-sdk`: no setting needs to change. If you want `npm` itself to run, type `Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned` '
  + 'and open a new window. If your company sets the policy with Group Policy, that command has no effect, and `npm.cmd` is the way.';

/** The text of a heading's section: from its line to the next heading of the same level or above. */
function sectionOf(level, heading) {
  const lines = page.split('\n');
  const start = lines.findIndex((l) => l === `${'#'.repeat(level)} ${heading}`);
  assert.ok(start >= 0, `no heading "${heading}"`);
  const end = lines.findIndex((l, i) => i > start && new RegExp(`^#{1,${level}} `).test(l));
  return lines.slice(start + 1, end < 0 ? undefined : end).join('\n');
}
/** The rows of the Markdown tables in a text, as trimmed cells (the page writes no pipe inside a cell). */
const tableRows = (text) => text.split('\n').filter((l) => /^\|.*\|$/.test(l) && !/^\|[\s|:-]+\|$/.test(l)).map((l) => l.slice(1, -1).split(' | ').map((c) => c.trim()));

test('ARC-09-C310 — step 2e checks npm with npm.cmd and says why in one sentence, and sends a reader who meets the error to the rows of problems', () => {
  assert.deepEqual(runs.filter((b) => b.heading.startsWith('2e · ')).map((b) => b.lines.join('').trim()),
    ['claude --version', 'git --version', 'node --version', 'npm.cmd --version'], 'the four checks of 2e, in order, the last by the name that has no script beside it');
  const s2e = fold(sectionOf(3, '2e · Open a fresh window and check'));
  assert.ok(s2e.includes('The last one is `npm.cmd` and not `npm`, because PowerShell would pick `npm.ps1`, which Windows blocks by default, while `npm.cmd` needs no change to that setting.'));
  assert.ok(s2e.includes('If one of them answers *is not recognized*, or npm answers *cannot be loaded because running scripts is disabled*, see "If something goes wrong".'));
});

test('ARC-09-C310 — the SDK step types the .cmd names of npm and of the tool it installs, for the reason given in 2e', () => {
  assert.deepEqual(runs.filter((b) => b.heading === 'ServiceNow SDK').map((b) => b.lines.join('').trim()).slice(0, 2), ['npm.cmd install -g @servicenow/sdk', 'now-sdk.cmd --version']);
  assert.ok(fold(sectionOf(3, 'ServiceNow SDK')).includes('Type `npm.cmd` and `now-sdk.cmd` with the `.cmd`, for the reason given in 2e.'));
});

test('ARC-09-C310 — "If something goes wrong" has the row of the blocked script, and the troubleshooting page says it in the same words', () => {
  const rows = tableRows(sectionOf(2, 'If something goes wrong'));
  // PowerShell prints the name that was typed, and the page no longer types the bare one.
  assert.ok(rows.some((r) => r[0] === "'git', 'node', 'npm.cmd' or 'now-sdk.cmd' is not recognized"), 'the row of the missing programs names a command the reader no longer types');
  const row = rows.find((r) => r[0] === BLOCKED);
  assert.ok(row, 'no row for the blocked script');
  assert.equal(row[1], BLOCKED_FIX);
  // The policy change is the reader's option, in a sentence; it is never a step (the test of the commands refuses the cmdlet in a block).
  assert.equal(commands.some((c) => /Set-ExecutionPolicy/.test(c.line)), false);
  // The troubleshooting page, beside the other messages of installing on Windows.
  const troubleshooting = fold(read('docs/TROUBLESHOOTING.md'));
  assert.ok(troubleshooting.includes(BLOCKED), 'the troubleshooting page lacks the message');
  assert.ok(troubleshooting.includes(BLOCKED_FIX), 'the troubleshooting page says another fix');
  // ARC-09-C389 — the page said "The product is not affected", and Group Policy stops bootstrap.ps1 all the same.
  assert.doesNotMatch(troubleshooting, /The product is not affected/);
  assert.ok(troubleshooting.includes('starts no PowerShell script.'));
  const stopped = rows.find((r) => r[0].startsWith('bootstrap.ps1 cannot be loaded because running scripts is disabled'));
  assert.ok(stopped, 'no row for the installer that a company policy stops');
  assert.match(stopped[1], /Node\.js 20 or later .*Step 2b.* Git Bash /);
  // ... and the Node.js of all users, which Windows looks at before the one from Step 2b.
  const old = rows.find((r) => r[0].startsWith('node --version still shows an old version'));
  assert.ok(old, 'no row for an older Node.js that comes first on PATH');
  assert.match(old[1], /"Reloading PATH in the current window"/);
  assert.ok(troubleshooting.includes("`'git' is not recognized` (or `'node'`, `'npm.cmd'`, `'now-sdk.cmd'`)"), 'the page of messages names the bare commands');
});

test('ARC-09-C310 — the record says that the .cmd names rest on something other than a run: both installs typed npm and now-sdk', () => {
  const record = sectionOf(2, 'What has not been tested');
  assert.ok(fold(record).includes('Five things in it rest on something other than a run:'));
  const bullets = record.split('\n').filter((l) => l.startsWith('- '));
  assert.equal(bullets.length, 5);
  assert.equal(bullets[4], '- **`npm.cmd` and `now-sdk.cmd`** (step 2e, Optional tools). The two installs typed `npm` and `now-sdk`, which ran on those computers. '
    + 'A reader whose PowerShell blocked scripts reported the failure, and the `.cmd` names are the ones that need no change to that setting.');
});

test('the Node.js that step 2b installs is above the floor of engine.config.json, and one of the versions CI tests on Windows', () => {
  const [, version] = /nodejs\.org\/dist\/v(\d+\.\d+\.\d+)\//.exec(page) ?? [];
  assert.ok(version, 'the page downloads no Node.js');
  const parts = (v) => v.split('.').map(Number);
  const floor = JSON.parse(read('engine.config.json')).floors.node;
  const [a, b] = [parts(version), parts(floor)];
  assert.ok((a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) >= 0, `the guide installs ${version}, below the floor ${floor}`);
  assert.ok(JSON.stringify(JSON.parse(read('tests/fixtures/required-contexts.json'))).includes(`test (windows-latest, node ${a[0]})`), `no CI cell tests Node.js ${a[0]} on Windows`);
});

test('ARC-09-C384 — where the lock on the password file is described, the page says where the folder belongs', () => {
  // The installer locks `.local`, not the folder with the program: directly under the drive any account may change what the user starts there.
  const said = 'Choose a folder inside your user folder. In a folder made directly under C:\\ every account of this computer can change the program, '
    + 'and a changed program can read the password.';
  for (const file of ['INSTALL-WINDOWS.md', 'AI-Architect-Windows-Install-Guide.html']) {
    const text = readFileSync(join(root, 'docs', file), 'utf8').replace(/<[^>]+>|`/g, '');
    const locks = text.split('\n').filter((line) => line.includes('so that only your account and the system can read them'));
    assert.equal(locks.length, 2, `${file} describes the lock in ${locks.length} places`);
    for (const line of locks) assert.ok(line.includes(said), `${file}: ${line.slice(0, 80)}`);
  }
});
