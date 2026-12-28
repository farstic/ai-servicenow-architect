// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { modeCommand } from '../lib/mode.mjs';
import { CLAUDE_ABSENT, CREATED_BY_US, SHIM_UNRESOLVED, flagsChanged, get, isShim, parseGet,
  register, shimTarget, spawnClaude,
  unregister } from '../lib/registration-claude.mjs';
import { EXIT_OK } from '../lib/exit.mjs';
import { remedyFor } from '../lib/remedies.mjs';
import { emptyState, loadState, saveState } from '../lib/state.mjs';
import { tempDir } from './helpers/temp.mjs';
import { makeCheckout, recorder } from './helpers/workspace.mjs';
import { spellings } from '../lib/text.mjs';

/**
 * ARC-07-C31 — the launcher these cases assert, DERIVED from the process.
 *
 * The product lines here render for the terminal in front of them, so the process is the same
 * source they use (rule 1). A POSIX literal would be green on a mac and red on all three Windows
 * cells, which is this row's own "62 expectations across 13 files" trap.
 */
const SPELL = spellings();

/**
 * ARC-06-S12 — the `--register` fallback, driven by a fake `claude`.
 *
 * Everything this story does to `~/.claude.json` goes through the CLI that owns it, so the unit
 * under test is the ARGV: the scope flag, the working directory local scope is keyed on, the
 * environment the child gets, and the fact that the JSON crosses as ONE element. A test that
 * asserted the file's contents instead would be testing Claude Code.
 *
 * The `get` fixtures below are the real 2.1.258 output, captured on 2026-09-09 — the parser has to
 * survive a format nobody here controls, so it is checked against what the CLI actually prints.
 */
const GET_PROJECT = `servicenow:
  Scope: Project config (shared via .mcp.json)
  Status: ⏸ Pending approval (run \`claude\` to approve)
  Type: stdio
  Command: node
  Args: \${CLAUDE_PROJECT_DIR:-.}/packages/snowarch/dist/server.js
  Environment:
    SNOW_STORE=\${SNOW_STORE:-}
    SNOW_LOG_LEVEL=\${SNOW_LOG_LEVEL:-info}
  Timeout: 600000ms

To remove this server, run: claude mcp remove servicenow -s project
`;

const getAt = (scope) => GET_PROJECT
  .replace('Project config (shared via .mcp.json)',
    scope === 'local' ? 'Local config (private to you in this project)'
      : 'User config (available in all your projects)')
  .replace('-s project', `-s ${scope}`);

const ABSENT = 'No MCP server named "servicenow". Configured servers: context-mode\n';

/** A `claude` that records what it was asked and answers from a script. */
function fakeClaude({ addStatus = 0, getAfterAdd = null, removeStatus = 0, getInitial = ABSENT } = {}) {
  const calls = [];
  let added = false;
  let removed = false;
  const exec = (file, args, options) => {
    calls.push({ file, args, cwd: options?.cwd, env: options?.env });
    const sub = args[1];
    if (sub === 'add-json') { added = true; return { status: addStatus, stdout: 'Added\n', stderr: '' }; }
    if (sub === 'remove') { removed = true; return { status: removeStatus, stdout: 'Removed\n', stderr: '' }; }
    if (sub === 'get') {
      if (removed) return { status: 0, stdout: GET_PROJECT, stderr: '' };
      if (added) return { status: 0, stdout: getAfterAdd ?? getAt('local'), stderr: '' };
      return { status: 0, stdout: getInitial, stderr: '' };
    }
    return { status: 0, stdout: '2.1.258 (Claude Code)\n', stderr: '' };
  };
  return { exec, calls, of: (sub) => calls.filter((c) => c.args[1] === sub) };
}

const bootstrapped = (root, patch = {}) => {
  mkdirSync(join(root, '.local'), { recursive: true });
  saveState(root, { ...emptyState({ engineVersion: '0.0.0-test' }), mode: 'design-only', ...patch });
};

/** `mode` with the fake, stopped after the registration by a registry that fails at B00. */
const runRegister = async (root, flags, { fake = fakeClaude(), state = {} } = {}) => {
  bootstrapped(root, state);
  writeFileSync(join(root, '.local', 'instances.json'), '{"defaultInstance":"dev1"}\n');
  const log = recorder();
  const code = await modeCommand({
    root, positional: ['live'], flags: { yes: true, ...flags }, log, env: {}, cwd: root,
    claudePath: '/fake/bin/claude', execClaude: fake.exec,
    registry: [{ id: 'B00', title: 'preflight', needsNode: false, runsWhen: () => true,
      cacheable: false, inputs: () => [], run: async () => ({ status: 'fail', detail: 'stub stop' }) }],
  });
  return { code, log, fake, text: log.lines.join('\n'), state: loadState(root, SPELL) };
};

test('criterion 4 — add-json gets the scope, the cwd, and the entry as ONE argv element', async () => {
  const root = makeCheckout();
  const r = await runRegister(root, { register: 'local' });
  const [add] = r.fake.of('add-json');
  assert.ok(add, 'add-json was never called');
  assert.deepEqual(add.args.slice(0, 3), ['mcp', 'add-json', 'servicenow']);
  assert.deepEqual(add.args.slice(4), ['-s', 'local']);
  assert.equal(add.args.length, 6, `the JSON must be one element: ${JSON.stringify(add.args)}`);
  // Local scope is keyed on the working directory: the same command from elsewhere would register
  // the server for a different project.
  assert.equal(add.cwd, root);
  // The S08 rule — our spawn, so the session variable is SET, never inherited.
  assert.equal(add.env.CLAUDE_PROJECT_DIR, root);
});

test('...and that element is .mcp.json\'s entry verbatim, placeholders unexpanded', async () => {
  const root = makeCheckout();
  const r = await runRegister(root, { register: 'local' });
  const sent = JSON.parse(r.fake.of('add-json')[0].args[3]);
  const committed = JSON.parse(readFileSync(join(root, '.mcp.json'), 'utf8')).mcpServers.servicenow;
  assert.deepEqual(sent, committed);
  assert.equal(sent.args[0], '${CLAUDE_PROJECT_DIR:-.}/packages/snowarch/dist/server.js');
  // An entry resolved to an absolute path at registration time would break the moment the
  // checkout moved, and it is not the same server the project entry describes.
  assert.equal(sent.args[0].includes(root), false);
});

test('...and it carries no credential-shaped key or value, asserted rather than promised', async () => {
  const root = makeCheckout();
  const r = await runRegister(root, { register: 'local' });
  const json = r.fake.of('add-json')[0].args[3];
  const walk = (v, out = []) => {
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.push(k); walk(x, out); }
    return out;
  };
  const keys = walk(JSON.parse(json));
  assert.deepEqual(keys.filter((k) => /PASSWORD|SECRET|TOKEN/i.test(k)), []);
  assert.equal(/Basic\s|Bearer\s|:\/\/[^/]*@/.test(json), false);
  // Not vacuous — the same check on a credential-bearing entry must fail.
  assert.equal(walk({ env: { SNOW_PASSWORD: 'x' } }).some((k) => /PASSWORD/i.test(k)), true);
});

test('the registration is verified with `get`, and a silent no-op is a failure', async () => {
  const root = makeCheckout();
  // add-json says 0, and the entry is nowhere. The only thing standing between that and a state
  // file claiming `registration: local` is this check.
  const fake = fakeClaude({ getAfterAdd: ABSENT });
  const r = await runRegister(root, { register: 'local' }, { fake });
  assert.notEqual(r.code, EXIT_OK);
  assert.match(r.text, /reported success but claude mcp get servicenow shows nothing/);
  assert.equal(r.state.registration, 'project', 'the state must not record a registration that is not there');
});

test('a scope that is not the one asked for is reported, not recorded', async () => {
  const root = makeCheckout();
  const fake = fakeClaude({ getAfterAdd: getAt('user') });
  const r = await runRegister(root, { register: 'local' }, { fake });
  assert.notEqual(r.code, EXIT_OK);
  assert.match(r.text, /registered at local scope but claude mcp get servicenow reports user/);
});

test('a successful local registration reaches the state, the config and the toggles', async () => {
  const root = makeCheckout();
  const fake = fakeClaude();
  bootstrapped(root);
  writeFileSync(join(root, '.local', 'instances.json'), '{"defaultInstance":"dev1"}\n');
  const log = recorder();
  // The real B07 and B09, because the toggle write is half of criterion 4.
  const code = await modeCommand({
    root, positional: ['design'], flags: { register: 'local' }, log, env: {}, cwd: root,
    claudePath: '/fake/bin/claude', execClaude: fake.exec,
  });
  assert.equal(code, EXIT_OK, log.lines.join('\n'));
  const state = loadState(root, SPELL);
  assert.equal(state.registration, 'local');
  assert.equal(state.registrationReason, CREATED_BY_US);
  const config = JSON.parse(readFileSync(join(root, '.local', 'config.json'), 'utf8'));
  assert.equal(config.registration, 'local');
  const settings = JSON.parse(readFileSync(join(root, '.claude', 'settings.local.json'), 'utf8'));
  // The project entry must be REJECTED, or both would load and a user would see the server twice.
  assert.deepEqual(settings.disabledMcpjsonServers, ['servicenow']);
});

test('criterion 5 — --register project removes the entry this tool created, with -s', async () => {
  const root = makeCheckout();
  const fake = fakeClaude();
  const r = await runRegister(root, { register: 'project' },
    { fake, state: { registration: 'local', registrationReason: CREATED_BY_US } });
  const [remove] = r.fake.of('remove');
  assert.ok(remove, 'remove was never called');
  // WITHOUT `-s`, `claude mcp remove` deletes from whichever scope it finds — which for this key
  // would be the committed project entry. The flag is the whole point of the call.
  assert.deepEqual(remove.args, ['mcp', 'remove', 'servicenow', '-s', 'local']);
  assert.equal(r.state.registration, 'project');
  assert.equal(r.state.registrationReason, 'default');
});

test('...and never one it did not create', async () => {
  const root = makeCheckout();
  const fake = fakeClaude();
  const r = await runRegister(root, { register: 'project' },
    { fake, state: { registration: 'local', registrationReason: 'default' } });
  assert.deepEqual(r.fake.of('remove'), [], 'a legacy entry was removed');
  assert.match(r.text, /was not created by this tool — leaving it alone/);
  // ...and the user is given the command, because that is ARC-08-S03's contract: print it, do not
  // run it.
  assert.match(r.text, /claude mcp remove servicenow -s local/);
  assert.equal(r.state.registration, 'project');
});

test('--register project on a project checkout calls nothing at all', async () => {
  const root = makeCheckout();
  const fake = fakeClaude();
  const r = await runRegister(root, { register: 'project' }, { fake });
  assert.deepEqual(fake.calls, [], 'the default registration must not touch ~/.claude.json');
});

test('no claude on PATH is a named prerequisite, not a stack trace', async () => {
  const root = makeCheckout();
  bootstrapped(root);
  const log = recorder();
  const code = await modeCommand({ root, positional: ['design'], flags: { register: 'local' },
    log, env: {}, cwd: root, claudePath: null });
  assert.notEqual(code, EXIT_OK);
  assert.equal(log.lines.join('\n').includes(CLAUDE_ABSENT), true);
});

test('ARC-09-C270 — --register with no claude on PATH says so when Claude Code is installed and only its folder is not on PATH', () => {
  // The same fact B00 and the upgrade's floor line report: the native installer puts the program in ~/.local/bin and leaves PATH alone,
  // and "install it, then re-run" sends a reader who has just installed it round again. The file system here is one path.
  const home = '/Users/someone';
  const file = `${home}/.local/bin/claude`;
  const attempt = (exists) => register({ root: '/r', serverKey: 'servicenow', scope: 'local', entry: { type: 'stdio' },
    claudePath: null, env: { HOME: home }, plat: 'darwin', exists });

  const off = attempt((p) => p === file);
  assert.equal(off.ok, false);
  assert.equal(off.reason, `Claude Code is installed at ${file}, but that folder is not on PATH — ${remedyFor('claudeCode', { platform: 'darwin', variant: 'offPath' })}`);
  assert.doesNotMatch(off.reason, /install it from|not on PATH — --register/);

  // Nothing in the native folder: the words it has always had.
  assert.equal(attempt(() => false).reason, CLAUDE_ABSENT);
});

test('a renamed flag is reported as a renamed flag, with the CLI version', () => {
  const exec = (file, args) => (args[0] === '--version'
    ? { status: 0, stdout: '9.9.9 (Claude Code)\n', stderr: '' }
    : { status: 1, stdout: '', stderr: "error: unknown option '-s'\n" });
  const r = register({ root: '/r', serverKey: 'servicenow', scope: 'local', entry: { type: 'stdio' },
    claudePath: '/fake/claude', exec, env: {} });
  assert.equal(r.ok, false);
  assert.equal(r.reason, flagsChanged('add-json', '9.9.9'));
  assert.match(r.reason, /flag spelling has changed/);
});

test('unregister refuses project scope outright — that entry is committed', () => {
  assert.throws(() => unregister({ root: '/r', serverKey: 'servicenow', scope: 'project',
    ownedByUs: true, claudePath: '/fake/claude', exec: () => ({ status: 0 }) }),
  /expects local or user/);
});

test('parseGet reads the real 2.1.258 output, scope from the remove hint', () => {
  const p = parseGet(GET_PROJECT);
  assert.equal(p.found, true);
  assert.equal(p.name, 'servicenow');
  assert.equal(p.scope, 'project');
  assert.equal(p.type, 'stdio');
  assert.equal(p.command, 'node');
  assert.equal(p.args, '${CLAUDE_PROJECT_DIR:-.}/packages/snowarch/dist/server.js');
  assert.deepEqual(p.env, { SNOW_STORE: '${SNOW_STORE:-}', SNOW_LOG_LEVEL: '${SNOW_LOG_LEVEL:-info}' });
  assert.match(p.status, /Pending approval/);
  for (const scope of ['local', 'user']) assert.equal(parseGet(getAt(scope)).scope, scope);
});

test('...and the hint wins over the prose, which is written for a human', () => {
  // If a release rewords `Scope:` — "Local config (private to you…)" is prose, not an API — the
  // command in the remove hint still has to work, so that is what the scope is read from.
  const reworded = GET_PROJECT.replace('Project config (shared via .mcp.json)', 'Shared with the team');
  assert.equal(parseGet(reworded).scope, 'project');
  const noHint = GET_PROJECT.split('To remove')[0];
  assert.equal(parseGet(noHint).scope, 'project', 'the prose must still answer when the hint is gone');
});

test('an absent server is `found: false`, never an exception', () => {
  const r = get('servicenow', { root: '/r', claudePath: '/fake/claude', env: {},
    exec: () => ({ status: 1, stdout: ABSENT, stderr: '' }) });
  assert.equal(r.found, false);
  assert.equal(r.scope, null);
  assert.equal(parseGet('').found, false);
  assert.equal(parseGet(undefined).found, false);
});

/**
 * ARC-08-S04 deliverable 0 — a `.cmd` shim is redirected, never spawned.
 *
 * `claude` installed from npm on Windows IS `claude.cmd`, and `child_process` has refused to spawn
 * one without a shell since the CVE-2024-27980 fix. Every `claude mcp` call on such a machine
 * failed with EINVAL: the S-03 fallback registration, `mode live`, and the doctor's E-27. The
 * repository's rule for this is B04's — resolve the shim's own entry point and run it under this
 * Node — and it is applied here rather than re-invented.
 *
 * The end-to-end case runs on EVERY platform on purpose: the redirect means the extension stops
 * mattering, so what Windows exercises is the same code path this cell just proved.
 */
test('a .cmd shim is run through its own entry point, on every platform', (t) => {
  const dir = tempDir('snowarch-shim-', t);
  const modules = join(dir, 'node_modules', 'claude-code');
  mkdirSync(modules, { recursive: true });
  writeFileSync(join(modules, 'cli.js'),
    "process.stdout.write('servicenow:\\n  Scope: Project config (shared via .mcp.json)\\n'\n"
    + "  + '  Status: connected\\n');\n");
  writeFileSync(join(dir, 'claude.cmd'),
    '@ECHO off\r\nnode  "%~dp0\\node_modules\\claude-code\\cli.js" %*\r\n');

  const entry = shimTarget(join(dir, 'claude.cmd'));
  assert.equal(entry, join(modules, 'cli.js'), 'the shim\'s entry point was not resolved');

  const shown = get('servicenow', { root: dir, claudePath: join(dir, 'claude.cmd') });
  assert.equal(shown.found, true, `the shim did not run: ${shown.reason ?? ''}`);
  assert.equal(shown.name, 'servicenow');
  assert.equal(shown.scope, 'project');
});

test('a shim that can be neither parsed NOR run is refused with a sentence, not an errno', (t) => {
  /*
   * ARC-09-C72 — THE PREMISE IS DERIVED NOW, because the old one had quietly become POSIX-only.
   *
   * This case planted a `.cmd` with no parsable entry and expected the refusal. That held while an
   * unparsable shim was never spawned at all; once C72 made the fallback RUN it, the fixture stopped
   * being "cannot be run" on Windows — it is a real batch file, so `cmd.exe` runs it, `something-else`
   * is not a command, and the result carries the shim's own words instead of our sentence. The case was
   * green on macOS and Linux for the wrong reason: there is no `cmd.exe` there, so the spawn failed and
   * the refusal appeared by accident of the platform.
   *
   * So the second half of the premise is MADE TRUE on every OS rather than left to the host: `ComSpec`
   * points at a command processor that is not there, which is what `batchCommand` reads, so the spawn
   * cannot happen anywhere. That is the state the sentence was written for — "we cannot start this" —
   * and it is now the state the case actually creates.
   *
   * The other direction, an unparsable shim that DOES run, is asserted in
   * `C72 — a shim that cannot be parsed is RUN through the command processor, not refused` and in
   * `C72 — a shim that RAN and said no keeps its own words`. Between them the fixture's two futures are
   * both covered, on all three platforms, with no case depending on which machine it woke up on.
   */
  const dir = tempDir('snowarch-shim-', t);
  writeFileSync(join(dir, 'claude.cmd'), '@ECHO off\r\nsomething-else %*\r\n');
  const shown = get('servicenow', { root: dir, claudePath: join(dir, 'claude.cmd'),
    env: { ComSpec: join(dir, 'no-such-command-processor.exe') } });

  assert.equal(shown.found, false);
  assert.match(shown.reason, /command shim whose entry point could not be read/);
  assert.equal(/EINVAL|spawnSync|ENOENT/.test(shown.reason), false, 'an errno reached the sentence');
});

test('shimTarget reads both slash styles, an absolute target, and refuses a guess', () => {
  const exists = (p) => /cli\.js$/.test(p);
  // The expectation is RESOLVED the same way the function resolves it: on Windows `/x` is
  // drive-relative, so `join('/x', …)` is `\\x\\lib\\cli.js` while the answer is `D:\\x\\lib\\cli.js`
  // — a difference about the cell's drive letter rather than about the parser.
  const expected = resolve('/x', 'lib', 'cli.js');
  const posix = shimTarget('/x/claude.cmd',
    { read: () => 'node "%~dp0/lib/cli.js" %*', exists });
  assert.equal(posix, expected);
  const windows = shimTarget('/x/claude.cmd',
    { read: () => 'node "%~dp0\\lib\\cli.js" %*', exists });
  assert.equal(windows, expected);
  // A target that is not there is not a target: a shim naming a file that has been uninstalled
  // must read as unresolved rather than as a path to spawn.
  assert.equal(shimTarget('/x/claude.cmd', { read: () => 'node "%~dp0/lib/cli.js" %*',
    exists: () => false }), null);
  assert.equal(shimTarget('/x/claude.cmd', { read: () => { throw new Error('ENOENT'); } }), null);
});

test('an executable that is not a shim is spawned exactly as before', () => {
  assert.equal(isShim('/usr/local/bin/claude'), false);
  assert.equal(isShim('C:\\Program Files\\claude\\claude.exe'), false);
  assert.equal(isShim('C:\\npm\\claude.CMD'), true);
  assert.equal(isShim('C:\\npm\\claude.bat'), true);
});

test('nothing under lib/ opens ~/.claude.json, or anything else in the home directory', () => {
  // `fileURLToPath`, never `.pathname` — the repo-wide rule, and `/C:/…` is not a path.
  const dir = fileURLToPath(new URL('../lib/', import.meta.url));
  const files = [];
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.mjs')) files.push(p);
    }
  };
  walk(dir);
  assert.ok(files.length > 20, `only ${files.length} modules scanned — is the walk right?`);

  const FS_VERB = /readFileSync|writeFileSync|existsSync|openSync|rmSync|appendFileSync|join\(|resolve\(/;
  const WRITE_VERB = /writeFileSync|appendFileSync|rmSync|unlinkSync|renameSync|openSync/;
  /**
   * ARC-06-C1. Every source scan strips comments (`docs/CONTRIBUTING.md`), and this one did not.
   *
   * A COMMENT naming either environment variable was a build failure, which is backwards: the file
   * most likely to name what it must not read is the file explaining why it must not read it. Found
   * exactly that way at ARC-08-C1's second pass — the guard fired on a paragraph documenting this
   * rule before it ever fired on a line of code, and the paragraph had to be reworded around it.
   *
   * The RULE does not move an inch. `lib/` still may not read the home directory; only the scan
   * learns the difference between prose and code, and the control below asserts both sides of it.
   */
  const stripComments = (src) => src
    .replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1');
  /**
   * The one file allowed to READ it, and never to write it.
   *
   * ARC-08-S03's E-23 is a detector: its whole subject is the stale registrations the old
   * installers left in `~/.claude.json`, and a detector that may not read what it detects cannot
   * exist. The rule this exception belongs to is about OWNERSHIP — the file is the claude CLI's,
   * so nothing here may change it — and that half is asserted more strictly for this file than
   * for the others: no write verb at all, anywhere in it.
   */
  const READ_ONLY_DETECTOR = 'doctor/checks/legacy.mjs';
  /**
   * ARC-09-C270 — the one other file that names a home variable, and what it may do with it.
   *
   * Claude Code's native installer puts the program at `%USERPROFILE%\.local\bin\claude.exe` or `~/.local/bin/claude`, and "installed, but PATH
   * does not name its folder" can only be told from "not installed" by asking whether that one file is there. So this file builds that one path
   * from the environment its caller hands in and asks `existsSync` about it, and the rule's other half holds for it as strictly as for the
   * detector: it never calls `homedir()`, never reads, lists, opens or writes anything, never mentions `.claude.json`, and `existsSync` is
   * the only file-system function in it.
   *
   * "The only file-system function" is checked from the IMPORTS, not only from the calls. A scan for `*Sync` names cannot see the async API
   * (`import { stat } from 'node:fs/promises'`, or `readFile` from 'node:fs'), a namespace import reached as `fs.` or a dynamic `import()`
   * or `require()`, and a later edit that added any of them would have passed it. So the module's imports from the file system are exactly
   * `{ existsSync }`, it has no `fs/promises` import, no `fs.` member access, and no dynamic import or require; `fsImportsOf` is the reader
   * of the first, and the control below proves it can see each shape the rule is about.
   */
  const NATIVE_INSTALL_FINDER = 'claude-install.mjs';
  assert.ok(files.some((f) => f.split('\\').join('/').endsWith(NATIVE_INSTALL_FINDER)), 'the finder is not among the scanned modules');
  /** What each static import from `fs` or `node:fs` (or their `/promises`) brings in, as written, whitespace folded. */
  const fsImportsOf = (src) => [...src.matchAll(/\bimport\b([^;]*?)\bfrom\s*['"](?:node:)?fs(\/promises)?['"]/g)]
    .map((m) => `${m[1].replace(/\s+/g, ' ').trim()}${m[2] ?? ''}`);
  assert.deepEqual(fsImportsOf("import { existsSync } from 'node:fs';\nimport { posix } from 'node:path';"), ['{ existsSync }']);
  assert.deepEqual(fsImportsOf("import { existsSync, readFile } from 'node:fs';"), ['{ existsSync, readFile }'], 'the exactness would catch a second name');
  assert.deepEqual(fsImportsOf("import { stat } from 'node:fs/promises';"), ['{ stat }/promises'], 'and the async API');
  assert.deepEqual(fsImportsOf("import fs from 'fs';"), ['fs'], 'and a default import');
  assert.deepEqual(fsImportsOf("import * as fs from 'node:fs';"), ['* as fs'], 'and a namespace import');

  for (const file of files) {
    const text = stripComments(readFileSync(file, 'utf8'))
      .replaceAll('%USERPROFILE%', '');   // ARC-09-C398 — a folder written for the reader of a message, for cmd and Explorer to fill in: no look at the variable
    if (file.split('\\').join('/').endsWith(NATIVE_INSTALL_FINDER)) {
      assert.equal(WRITE_VERB.test(text), false, `${file} is the native-install finder and it writes something`);
      assert.equal(/\bhomedir\b|\.claude\.json|readFileSync|readdirSync|opendirSync|createReadStream/.test(text), false,
        `${file} is the native-install finder and it reads more than the one file's existence`);
      assert.deepEqual([...new Set(text.match(/\b\w+Sync\b/g) ?? [])], ['existsSync'], `${file} uses a file-system call other than existsSync`);
      assert.deepEqual(fsImportsOf(text), ['{ existsSync }'], `${file} imports something from the file system besides existsSync`);
      assert.equal(/['"](?:node:)?fs\/promises['"]/.test(text), false, `${file} imports the async file-system API`);
      assert.equal(/\bfs\./.test(text), false, `${file} reaches the file system as a member of a namespace`);
      assert.equal(/\bimport\s*\(|\brequire\s*\(/.test(text), false, `${file} loads a module dynamically, which no import scan can see`);
      continue;
    }
    if (file.split('\\').join('/').endsWith(READ_ONLY_DETECTOR)) {
      assert.equal(WRITE_VERB.test(text), false,
        `${file} is the read-only detector and it writes something`);
      assert.equal(/\bhomedir\b|USERPROFILE/.test(text), false,
        `${file} reaches into the home directory instead of taking it from ctx`);
      continue;
    }
    assert.equal(/\bhomedir\b|USERPROFILE/.test(text), false, `${file} reaches into the home directory`);
    for (const [i, line] of text.split('\n').entries()) {
      if (!line.includes('.claude.json')) continue;
      const isComment = /^\s*(\/\/|\*|\/\*)/.test(line);
      assert.ok(isComment || !FS_VERB.test(line),
        `${file}:${i + 1} builds a path to .claude.json — it belongs to the claude CLI`);
    }
  }
  // Not vacuous: this is the shape the loop is looking for.
  assert.equal(FS_VERB.test("readFileSync(join(homedir(), '.claude.json'))"), true);

  // ARC-06-C1, both directions. Prose that NAMES the variable is not a finding; a line that READS
  // it still is. Asserted through `stripComments` on the two shapes a source file actually uses —
  // the block comment above a function and the trailing comment on a line — because a scan that
  // stopped firing on code would pass this test silently if only the first half were checked.
  const HOME_ENV = /\bhomedir\b|USERPROFILE/;
  for (const prose of [
    '/**\n * Read at call time; never from the environment.\n */\nexport function f(home) {}',
    'const h = ctx.home;   // not homedir(), and never USERPROFILE — the entry point supplies it',
    '// homedir()',
  ]) {
    assert.equal(HOME_ENV.test(stripComments(prose)), false,
      `a comment naming the variable is still a finding:\n${prose}`);
  }
  for (const code of [
    "import { homedir } from 'node:os';",
    'const h = process.env.USERPROFILE;',
    'const h = homedir();   // the entry point does this, lib/ may not',
  ]) {
    assert.equal(HOME_ENV.test(stripComments(code)), true, `a real read stopped being a finding: ${code}`);
  }

  // And the stripper does not eat a URL, which is the classic way this rewrite goes wrong.
  assert.match(stripComments("const u = 'https://example.com/docs';"), /https:\/\/example\.com\/docs/);
});

/**
 * ARC-06 (Sitting A) — `mode design` must make design-only TRUE OF THE MACHINE.
 *
 * The owner's sequence: `mode live --register user --ack-user-scope`, then `mode design`. The mode
 * line said design-only and `/mcp` still listed `servicenow ✔ connected · 5 tools` under User MCPs,
 * in every project. `disabledMcpjsonServers` governs `.mcp.json` entries and nothing else, so the
 * toggles B07 writes never reached that entry, and nothing mentioned it.
 */
const runDesign = async (root, { fake = fakeClaude(), state = {} } = {}) => {
  bootstrapped(root, state);
  const log = recorder();
  const code = await modeCommand({
    root, positional: ['design'], flags: { yes: true }, log, env: {}, cwd: root,
    claudePath: '/fake/bin/claude', execClaude: fake.exec,
    registry: [{ id: 'B00', title: 'preflight', needsNode: false, runsWhen: () => true,
      cacheable: false, inputs: () => [], run: async () => ({ status: 'fail', detail: 'stub stop' }) }],
  });
  return { code, log, fake, text: log.lines.join('\n'), state: loadState(root, SPELL) };
};

test('ARC-06 — mode design REMOVES a user-scope entry snowarch created, and says so', async () => {
  const root = makeCheckout();
  const r = await runDesign(root, {
    state: { registration: 'user', registrationReason: CREATED_BY_US },
  });

  const [removed] = r.fake.of('remove');
  assert.ok(removed, 'design-only left the user-scope entry in place — /mcp would still load it');
  assert.ok(removed.args.includes('-s') && removed.args.includes('user'),
    `the removal must name the scope: ${removed.args.join(' ')}`);
  assert.match(r.text, /removed the user-scope entry/);
  assert.equal(r.state.registration, 'project');
});

test('ARC-06 — an entry snowarch did NOT create is reported loudly and left alone', async () => {
  // The rule from changeRegistration is kept: a tool that deletes configuration it did not create
  // is a tool nobody runs twice. What changes is that we no longer stay silent about it.
  const root = makeCheckout();
  const r = await runDesign(root, {
    state: { registration: 'user', registrationReason: 'found' },
  });

  assert.equal(r.fake.of('remove').length, 0, 'it must not delete an entry it did not create');
  assert.match(r.text, /design-only is NOT in force/);
  assert.match(r.text, /claude mcp remove .* -s user/, 'the command the user must run is named');
  assert.match(r.text, /every project/, 'user scope affects every project — say it');

  // ...and the recorded registration is LEFT ALONE. Calling it `project` while a user entry still
  // loads the server would be the same false claim one layer down.
  assert.equal(r.state.registration, 'user');
});

test('ARC-06 — a project registration in design mode needs no removal at all', async () => {
  // Both directions: the toggle DOES cover `.mcp.json`, so nothing is spawned and nothing is said.
  const root = makeCheckout();
  const r = await runDesign(root, { state: { registration: 'project' } });

  assert.equal(r.fake.of('remove').length, 0);
  assert.doesNotMatch(r.text, /design-only is NOT in force/);
  assert.equal(r.state.registration, 'project');
});

/**
 * ARC-06-C14 — a switch that did not happen leaves no registration behind.
 *
 * The owner ran `./snowarch mode live --register local` on rc.4. B06 stopped with "needs a label",
 * the mode stayed design-only, and the local-scope entry — written before the steps, by design —
 * stayed too. The next `./snowarch doctor` said `E-27 FAIL … design-only is not in force: a
 * local-scope entry keeps the server loaded`, which was correct and which the owner had to clear
 * by hand with a second command.
 *
 * The ordering is NOT the defect and is not what changed: `mode.mjs` settles the registration
 * before the steps because B07 writes the toggles from `state.registration`, and an entry made
 * after B07 would leave the project entry enabled so both load. What was missing is the other half
 * of that decision — the entry is recorded as OURS precisely so it can be taken back, and nothing
 * took it back.
 */

/** `mode live --register local` against a registry whose LAST step fails — the owner's shape. */
const runToFailure = async (root, { fake = fakeClaude(), steps } = {}) => {
  bootstrapped(root);
  writeFileSync(join(root, '.local', 'instances.json'), '{"defaultInstance":"dev1"}\n');
  const log = recorder();
  const stub = (id, status, detail) => ({ id, title: id, needsNode: false, runsWhen: () => true,
    cacheable: false, inputs: () => [], run: async () => ({ status, detail }) });
  const code = await modeCommand({
    root, positional: ['live'], flags: { yes: true, register: 'local' }, log, env: {}, cwd: root,
    claudePath: '/fake/bin/claude', execClaude: fake.exec,
    registry: steps ?? [stub('B00', 'ok'), stub('B06', 'fail', 'needs a label')],
  });
  return { code, log, fake, text: log.lines.join('\n'), state: loadState(root, SPELL) };
};

test('ARC-06-C14 — the wizard fails, and the local entry it was registered for is taken back', async () => {
  const root = makeCheckout();
  const r = await runToFailure(root);

  assert.notEqual(r.code, EXIT_OK, 'the run was supposed to fail — this test proves nothing green');

  // THE DEFECT. `claude mcp remove -s local` is the thing that never happened.
  const [removed] = r.fake.of('remove');
  assert.ok(removed, `the entry was left on the machine after a failed switch:\n${r.text}`);
  assert.deepEqual(removed.args, ['mcp', 'remove', 'servicenow', '-s', 'local']);

  // And the record says what the machine says. A state still reading `local` would send the next
  // doctor looking for an entry that is gone; one reading `project` while the entry remained would
  // disown it, which is the orphan `mode.mjs` already refuses to create.
  assert.equal(r.state.registration, 'project');
  assert.equal(r.state.registrationReason, 'default');

  // It says so, in its own words rather than design-only's: nothing here switched to design-only.
  assert.match(r.text, /rolled back to project — the local-scope entry was removed because the mode switch it was made for did not complete/);
  assert.doesNotMatch(r.text, /design-only does not reach/);
});

test('ARC-06-C14 — the preflight is the other way out, and it rolls back too', async () => {
  // Two exits follow the registration and they were added at different times: this one is named in
  // `mode.mjs`'s own comment ("if B00 then fails — no network, Node gone"). A rollback covering
  // only the later one would be the half-fix that reads as done.
  const root = makeCheckout();
  const stub = (id, status, detail) => ({ id, title: id, needsNode: false, runsWhen: () => true,
    cacheable: false, inputs: () => [], run: async () => ({ status, detail }) });
  const r = await runToFailure(root, { steps: [stub('B00', 'fail', 'no network')] });

  assert.notEqual(r.code, EXIT_OK);
  assert.ok(r.fake.of('remove')[0], `B00 failed and the entry stayed:\n${r.text}`);
  assert.equal(r.state.registration, 'project');
});

test('ARC-06-C14 control — a run that SUCCEEDS keeps its registration', async () => {
  // NON-VACUITY, and the direction that matters most: a rollback that fired on success would undo
  // every working install, and every assertion above would still pass.
  const root = makeCheckout();
  const stub = (id) => ({ id, title: id, needsNode: false, runsWhen: () => true,
    cacheable: false, inputs: () => [], run: async () => ({ status: 'ok' }) });
  const r = await runToFailure(root, { steps: [stub('B00'), stub('B06')] });

  assert.equal(r.code, EXIT_OK, r.text);
  assert.deepEqual(r.fake.of('remove'), [], 'a successful switch removed its own registration');
  assert.equal(r.state.registration, 'local');
  assert.equal(r.state.registrationReason, CREATED_BY_US);
  assert.doesNotMatch(r.text, /rolled back/);
});

test('ARC-06-C14 — an entry that cannot be removed is reported, not disowned', async () => {
  // The rollback's own failure path. Rewriting the state to `project` while the entry is still on
  // the machine is the disowning this file refuses everywhere else — and it would leave the next
  // doctor with nothing to find it by, which is how the original leftover went unexplained.
  const root = makeCheckout();
  const fake = fakeClaude({ removeStatus: 1 });
  const r = await runToFailure(root, { fake });

  assert.notEqual(r.code, EXIT_OK);
  assert.ok(r.fake.of('remove')[0], 'the removal was never attempted');
  assert.equal(r.state.registration, 'local', 'the entry is still there and the state disowned it');
  assert.equal(r.state.registrationReason, CREATED_BY_US);
  assert.match(r.text, /could not be removed after the switch failed/);
  assert.match(r.text, /claude mcp remove servicenow -s local/);
});


/*
 * ARC-09-C72 — E-27 called a working installation broken, because our reader could not parse its shim.
 *
 * From the colleague's Windows sitting: `could not read registration status: …\claude.CMD is a command
 * shim whose entry point could not be read — run claude once by hand, or reinstall Claude Code`, on a
 * machine where B00 had just run `claude --version` successfully and Claude Code was connected with 397
 * tools. Claude Code 2.1.282's shim does not carry the `%~dp0…js` shape the reader looks for.
 *
 * "I could not parse your launcher" is a fact about our reader. "Reinstall Claude Code" is advice to a
 * user whose installation is fine. The three branches below are the fix, in order.
 */
test('C72 — a shim whose entry point parses is still run under this Node, untouched', () => {
  const seen = [];
  const r = spawnClaude('C:\\npm\\claude.CMD', ['mcp', 'add-json', 'servicenow', '{"a":1}'], {},
    { target: () => 'C:\\npm\\node_modules\\claude\\cli.js',
      spawn: (file, args, options) => { seen.push({ file, args, options }); return { status: 0, stdout: 'ok' }; } });

  assert.equal(r.status, 0);
  assert.equal(seen[0].file, process.execPath, 'the parsed entry runs under THIS Node, not a shell');
  assert.deepEqual(seen[0].args,
    ['C:\\npm\\node_modules\\claude\\cli.js', 'mcp', 'add-json', 'servicenow', '{"a":1}']);
  // THE REASON THIS BRANCH IS FIRST: `add-json` passes a JSON document as ONE argument, and no command
  // processor touches it here, so nothing can reshape it.
  assert.equal(seen[0].args.at(-1), '{"a":1}');
  assert.equal(seen[0].options.shell, undefined);
});

test('C72 — a shim that cannot be parsed is RUN through the command processor, not refused', () => {
  const seen = [];
  const r = spawnClaude('C:\\npm\\claude.CMD', ['mcp', 'get', 'servicenow'], {},
    { target: () => null,   // the 2.1.282 shape, as the colleague's machine had it
      spawn: (file, args, options) => { seen.push({ file, args, options }); return { status: 0, stdout: 'servicenow: connected' }; } });

  assert.equal(r.status, 0, 'a shim that runs perfectly well was being refused');
  assert.equal(r.stdout, 'servicenow: connected');
  assert.match(seen[0].file, /cmd\.exe$/i, 'the fallback is what B00 already does for npm.cmd');
  assert.deepEqual(seen[0].args.slice(0, 3), ['/d', '/s', '/c']);
  // No space in this path, so `quoteForCmd` leaves it bare and the outer pair is cmd's own.
  assert.equal(seen[0].args[3], '"C:\\npm\\claude.CMD mcp get servicenow"');
  assert.equal(seen[0].options.windowsVerbatimArguments, true);
  assert.equal(seen[0].options.shell, undefined, 'DEP0190 — never a shell with an args array');
});

test('C72 — the refusal survives for a shim that can be neither parsed NOR run', () => {
  const file = 'C:\\npm\\claude.CMD';
  const r = spawnClaude(file, ['mcp', 'get', 'servicenow'], {},
    { target: () => null,
      spawn: () => ({ status: null, stdout: '', stderr: '', error: new Error('spawn cmd.exe ENOENT') }) });

  // "We cannot start this" is still worth saying plainly rather than as an errno — that is what the
  // sentence was written for, and it keeps exactly that case.
  assert.equal(r.stderr, SHIM_UNRESOLVED(file));
  assert.equal(r.status, null);
});

test('C72 — a shim that RAN and said no keeps its own words', () => {
  const r = spawnClaude('C:\\npm\\claude.CMD', ['mcp', 'get', 'servicenow'], {},
    { target: () => null,
      spawn: () => ({ status: 1, stdout: '', stderr: 'No MCP server found with name: servicenow' }) });

  // The distinction the old code could not draw: this is the CLI's answer, not our failure to launch it,
  // and `run()` prefers the CLI's words to anything we could write.
  assert.equal(r.status, 1);
  assert.equal(r.stderr, 'No MCP server found with name: servicenow');
  assert.notEqual(r.stderr, SHIM_UNRESOLVED('C:\\npm\\claude.CMD'));
});

test('C72 — an argument cmd would rewrite is named, never sent', () => {
  // `batchCommand` refuses a `%`, which cmd expands even inside quotes. Naming it beats sending a
  // corrupted command and reporting whatever came back.
  const file = 'C:\\odd%name\\claude.CMD';
  const r = spawnClaude(file, ['mcp', 'get', 'servicenow'], {},
    { target: () => null, spawn: () => { throw new Error('must not be spawned'); } });
  assert.match(r.stderr, /expanded by the command processor/);
  assert.ok(r.stderr.startsWith(SHIM_UNRESOLVED(file)), 'the sentence still leads, the reason follows');
});

test('C72 — a real executable is untouched by any of this', () => {
  const seen = [];
  spawnClaude('/usr/local/bin/claude', ['mcp', 'get', 'servicenow'], { cwd: '/x' },
    { target: () => { throw new Error('a non-shim must not be parsed'); },
      spawn: (file, args, options) => { seen.push({ file, args, options }); return { status: 0 }; } });
  assert.equal(seen[0].file, '/usr/local/bin/claude');
  assert.deepEqual(seen[0].args, ['mcp', 'get', 'servicenow']);
  assert.equal(seen[0].options.cwd, '/x');
});

test('C72 — a shim under a profile path WITH A SPACE survives, which is the common Windows case', () => {
  /*
   * The colleague's shim lives under the user profile — `~\AppData\Roaming\npm\claude.CMD` — and a
   * Windows profile called `John Smith` is not unusual. That is the same class as ARC-09-C68's
   * `'C:\Program' is not recognized`, and this is the check most likely to meet it, because npm puts its
   * shims under the profile by default.
   */
  const seen = [];
  const file = 'C:\\Users\\John Smith\\AppData\\Roaming\\npm\\claude.CMD';
  spawnClaude(file, ['mcp', 'get', 'servicenow'], {},
    { target: () => null,
      spawn: (f, args) => { seen.push({ f, args }); return { status: 0, stdout: 'ok' }; } });

  assert.equal(seen[0].args[3], `""${file}" mcp get servicenow"`,
    'the path with a space must be ONE quoted token — otherwise cmd sees C:\\Users\\John');
  // And stripping cmd's outer pair leaves a line Windows can actually run.
  assert.equal(seen[0].args[3].slice(1, -1), `"${file}" mcp get servicenow`);
});
