// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
// ARC-09-C254 — the two hook entries B07 writes beside C231's: PostToolUseFailure for Read (a Read of a corpus page that
// is not there is told which page was meant) and Stop (a reply that cites a dead path is sent back once). Both are exec
// form, a loader that is a no-op when the script is gone, as the citation hook's is (ARC-09-C239); both are ours to
// replace and a user's own hooks on the same events are theirs to keep. Every run case spawns exactly the command and
// args read back from the settings file the writer wrote, with `shell: false`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as SL from '../../tools/snowarch/lib/settings-local.mjs';
import { KINDS } from '../../tools/snowarch/lib/docs/grounding-check.mjs';
import { buildNamesIndex, writeNamesIndex } from '../../tools/snowarch/lib/docs/names-index-build.mjs';
import { corpusNamesDir } from '../../tools/snowarch/lib/local-paths.mjs';
import { tempDir } from '../../tools/snowarch/tests/helpers/temp.mjs';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const READ_SCRIPT = 'tools/snowarch/hooks/read-failure.mjs';
const STOP_SCRIPT = 'tools/snowarch/hooks/stop-citations.mjs';

const put = (root, path, text) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};

/** A project with a copy of the engine's hooks and library, so the real scripts run in it, and a corpus of two pages. */
function project(t) {
  const root = tempDir('snowarch-c254-entry-', t);
  // The engine takes the masking of a proxy address from the server's build (ARC-09-C371); package.json says that it is a module.
  for (const dir of ['tools/snowarch/lib', 'tools/snowarch/hooks', 'packages/contract/lib', ...['packages/snowarch/package.json', 'packages/snowarch/dist/servicenow/proxy-values.js']]) {
    cpSync(join(REPO, ...dir.split('/')), join(root, ...dir.split('/')), { recursive: true });
  }
  for (const page of ['markdown/alpha/page-one.md', 'markdown/alpha/deep/folder/page-two.md']) put(root, `vendor/ServiceNowDocs/${page}`, '# page\n');
  return root;
}

/**
 * This project's copy of the classes file, asking about every class. The scenarios that use it drive the written entry with a false
 * absence, a class that the committed data (Phase 0) leaves grader-only: they test the entry, not the measurement.
 */
const askAboutEveryClass = (root) => put(root, 'tools/snowarch/lib/docs/grounding-classes.json', `${JSON.stringify({ blocking: [...KINDS], ubiquityPages: 500 })}\n`);

/** `.claude/settings.local.json` as the writer wrote it into `root`. */
function written(root) {
  mkdirSync(join(root, '.claude'), { recursive: true });
  const r = SL.applyToggles({ root, mode: 'design-only', nodePresent: true, registration: 'project', serverKey: 'servicenow',
    check: () => true });
  assert.equal(r.ok, true, r.reason);
  return JSON.parse(readFileSync(join(root, SL.SETTINGS_LOCAL), 'utf8'));
}

/** Our one hook of `event` in the settings file, found the way the writer finds it. */
function oursIn(local, event, isOurs) {
  const found = (local.hooks?.[event] ?? []).flatMap((g) => g.hooks ?? []).filter((h) => isOurs(h));
  assert.equal(found.length, 1, `the settings file does not hold our ${event} hook exactly once`);
  return found[0];
}

/** The entry run as Claude Code runs an exec-form hook: the executable spawned with its args, no shell. */
const runEntry = (entry, projectDir, input) => spawnSync(entry.command, entry.args, {
  shell: false, input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir },
});

const failedRead = (root, rel) => ({ hook_event_name: 'PostToolUseFailure', tool_name: 'Read',
  tool_input: { file_path: join(root, 'vendor', 'ServiceNowDocs', ...rel.split('/')) }, error: 'File does not exist.', is_interrupt: false });
const stopping = (message, extra = {}) => ({ hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: message, ...extra });

test('ARC-09-C254 — PostToolUseFailure is written for Read only, in exec form, with a loader of its own', () => {
  assert.deepEqual(SL.hookEntry().PostToolUseFailure, [{ matcher: 'Read', hooks: [{ type: 'command', command: 'node',
    args: ['-e', SL.READ_FAILURE_LOADER], timeout: 10 }] }]);
  assert.ok(SL.READ_FAILURE_LOADER.includes(`'${READ_SCRIPT}'`), 'the loader does not name the script');
  assert.ok(SL.READ_FAILURE_LOADER.includes('process.env.CLAUDE_PROJECT_DIR'), 'the loader does not read the project path');
});

test('ARC-09-C254 — Stop is written for every turn, in exec form, with a loader of its own', () => {
  assert.deepEqual(SL.hookEntry().Stop, [{ hooks: [{ type: 'command', command: 'node', args: ['-e', SL.STOP_CITATIONS_LOADER], timeout: 10 }] }]);
  assert.ok(SL.STOP_CITATIONS_LOADER.includes(`'${STOP_SCRIPT}'`), 'the loader does not name the script');
  assert.ok(SL.STOP_CITATIONS_LOADER.includes('process.env.CLAUDE_PROJECT_DIR'), 'the loader does not read the project path');
});

test('ARC-09-C254 — the loaders differ only in the script they name, and the citation hook\'s is the one C239 shipped, with the drive of C401', () => {
  const C239 = "try{let d=process.env.CLAUDE_PROJECT_DIR||'';if(process.platform==='win32')d=d.replace(/^\\/([a-z])(?=\\/)/i,'$1:');"
    + "const f=require('path').join(d,'tools/snowarch/hooks/post-write.mjs');process.argv[1]=f;import(require('url').pathToFileURL(f).href).catch(()=>{process.exitCode=0})}catch{}";
  assert.equal(SL.POST_WRITE_LOADER, C239);
  assert.equal(SL.READ_FAILURE_LOADER, C239.replace('post-write.mjs', 'read-failure.mjs'));
  assert.equal(SL.STOP_CITATIONS_LOADER, C239.replace('post-write.mjs', 'stop-citations.mjs'));
});

test('ARC-09-C401 — the loader starts the script when Windows gives the project path as Git Bash writes it, and leaves every other path alone', () => {
  // The loader's own text, with the platform handed in. `import(` is no function, so its one call is given another name.
  const started = (platform, dir) => {
    let at = null;
    const lib = { path: platform === 'win32' ? win32 : posix, url: { pathToFileURL: (f) => ({ href: f }) } };
    const body = SL.STOP_CITATIONS_LOADER.replace('import(', 'load(');
    assert.notEqual(body, SL.STOP_CITATIONS_LOADER);
    // eslint-disable-next-line no-new-func
    new Function('require', 'process', 'load', body)((name) => lib[name], { platform, env: { CLAUDE_PROJECT_DIR: dir }, argv: [] },
      (href) => { at = href; return Promise.resolve(); });
    return at;
  };
  const inWindows = (dir) => `${dir}\\tools\\snowarch\\hooks\\stop-citations.mjs`;
  assert.equal(started('win32', '/c/Users/Ivan Petrov/AI-Arch'), inWindows('c:\\Users\\Ivan Petrov\\AI-Arch'));
  assert.equal(started('win32', 'C:\\Users\\you\\AI-Arch'), inWindows('C:\\Users\\you\\AI-Arch'));
  assert.equal(started('win32', '\\\\server\\share\\AI-Arch'), inWindows('\\\\server\\share\\AI-Arch'));
  assert.equal(started('linux', '/c/work/AI-Arch'), '/c/work/AI-Arch/tools/snowarch/hooks/stop-citations.mjs', 'a folder named c is a folder there');
});

test('ARC-09-C401 — on a real Windows, exec form, a path of Git Bash runs the script', {
  skip: process.platform === 'win32' ? false : 'the form /c/… is a drive on Windows only; the case above reads the loader with the platform handed in',
}, (t) => {
  const dir = tempDir('snowarch-c401 ', t);
  mkdirSync(join(dir, 'tools', 'snowarch', 'hooks'), { recursive: true });
  writeFileSync(join(dir, 'tools', 'snowarch', 'hooks', 'stop-citations.mjs'), "process.stdout.write('C401-RAN');\n");
  const [entry] = SL.hookEntry().Stop[0].hooks;
  for (const given of [dir, dir.replace(/^([A-Za-z]):/, '/$1').replace(/\\/g, '/')]) {
    const r = spawnSync(entry.command, entry.args, { shell: false, input: '{}', encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: given } });
    assert.equal(r.stdout, 'C401-RAN', `${given}: ${r.stderr}`);
  }
});

test('ARC-09-C254 — which hook is ours: the loader or a shell path of our tree, and no other of the three, and no user\'s', () => {
  const loader = (l) => ({ command: 'node', args: ['-e', l] });
  const shell = (script) => ({ command: `node "\${CLAUDE_PROJECT_DIR}/tools/snowarch/hooks/${script}"` });
  assert.equal(SL.isOurReadFailureHook(loader(SL.READ_FAILURE_LOADER)), true);
  assert.equal(SL.isOurReadFailureHook(shell('read-failure.mjs')), true);
  assert.equal(SL.isOurStopHook(loader(SL.STOP_CITATIONS_LOADER)), true);
  assert.equal(SL.isOurStopHook(shell('stop-citations.mjs')), true);
  // another install's folder, either separator, is ours to replace
  assert.equal(SL.isOurStopHook({ command: 'node C:\\old\\checkout\\tools\\snowarch\\hooks\\stop-citations.mjs' }), true);
  for (const [name, check] of [['read-failure', SL.isOurReadFailureHook], ['stop-citations', SL.isOurStopHook]]) {
    assert.equal(check(loader(SL.POST_WRITE_LOADER)), false, `post-write is not ${name}`);
    assert.equal(check({ command: 'node "${CLAUDE_PROJECT_DIR}/tools/snowarch/hooks/session-start.mjs"' }), false, `session-start is not ${name}`);
    assert.equal(check({ command: `node ~/my-hooks/${name}.mjs` }), false, `a user's ${name}.mjs is theirs`);
    assert.equal(check({ command: `echo ${name}` }), false);
    assert.equal(check(undefined), false);
  }
  assert.equal(SL.isOurReadFailureHook(loader(SL.STOP_CITATIONS_LOADER)), false);
  assert.equal(SL.isOurStopHook(loader(SL.READ_FAILURE_LOADER)), false);
});

test('ARC-09-C254 — the writer puts both in the settings file once, and writing again changes nothing', (t) => {
  const root = tempDir('snowarch-c254-write-', t);
  const first = written(root);
  assert.ok(first.hooks.PostToolUseFailure && first.hooks.Stop, 'the settings file lacks one of the two');
  assert.deepEqual(first.hooks.PostToolUseFailure, SL.hookEntry().PostToolUseFailure);
  assert.deepEqual(first.hooks.Stop, SL.hookEntry().Stop);
  const second = written(root);
  assert.deepEqual(second, first, 'a second write changed the file');
});

test('ARC-09-C254 — with Node absent neither is written, as the citation hook is not', () => {
  const args = { mode: 'design-only', registration: 'project', serverKey: 'servicenow' };
  const with_ = SL.computeSettings({}, { ...args, nodePresent: true });
  assert.ok(with_.hooks?.PostToolUseFailure && with_.hooks?.Stop, 'with Node present they are written');
  const next = SL.computeSettings(with_, { ...args, nodePresent: false });
  assert.equal(next.hooks?.PostToolUseFailure, undefined);
  assert.equal(next.hooks?.Stop, undefined);
});

test('ARC-09-C254 — a user\'s own hooks on the same events stay, and an older copy of ours is replaced', () => {
  const mine = { hooks: [{ type: 'command', command: 'echo mine' }] };
  const current = { hooks: {
    Stop: [mine, { hooks: [{ type: 'command', command: 'node /old/checkout/tools/snowarch/hooks/stop-citations.mjs' }] }],
    PostToolUseFailure: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo theirs' }] }],
  } };
  const next = SL.computeSettings(current, { mode: 'design-only', nodePresent: true, registration: 'project', serverKey: 'servicenow' });
  assert.deepEqual(next.hooks.Stop, [mine, ...SL.hookEntry().Stop], 'the user\'s Stop hook is lost, or an old copy of ours stays');
  assert.deepEqual(next.hooks.PostToolUseFailure, [current.hooks.PostToolUseFailure[0], ...SL.hookEntry().PostToolUseFailure]);
  const again = SL.computeSettings(next, { mode: 'design-only', nodePresent: true, registration: 'project', serverKey: 'servicenow' });
  assert.deepEqual(again.hooks, next.hooks, 'computing again changed the hooks');
});

test('ARC-09-C254 — the written Read entry, run in a project, names the page that was meant, byte for byte what the script prints', (t) => {
  const root = project(t);
  const entry = oursIn(written(root), 'PostToolUseFailure', SL.isOurReadFailureHook);
  const input = failedRead(root, 'markdown/alpha/page-two.md');
  const r = runEntry(entry, root, input);
  const direct = spawnSync(process.execPath, [join(root, ...READ_SCRIPT.split('/'))], { input: JSON.stringify(input), encoding: 'utf8' });
  assert.deepEqual([r.status, r.stderr], [0, '']);
  assert.equal(r.stdout, direct.stdout);
  assert.equal(r.stdout.split('\n').length, 2, `not one line: ${r.stdout}`);
  const out = JSON.parse(r.stdout);
  assert.equal(out.hookSpecificOutput.hookEventName, 'PostToolUseFailure');
  assert.match(out.hookSpecificOutput.additionalContext, /The page is markdown\/alpha\/deep\/folder\/page-two\.md\./);
});

test('ARC-09-C254 — the written Stop entry, run in a project, sends a dead citation back once and then says nothing', (t) => {
  const root = project(t);
  const entry = oursIn(written(root), 'Stop', SL.isOurStopHook);
  const input = stopping('A claim (citation: markdown/alpha/page-two.md).');
  const r = runEntry(entry, root, input);
  const direct = spawnSync(process.execPath, [join(root, ...STOP_SCRIPT.split('/'))], { input: JSON.stringify(input), encoding: 'utf8' });
  assert.deepEqual([r.status, r.stderr], [0, '']);
  assert.equal(r.stdout, direct.stdout);
  assert.equal(r.stdout.split('\n').length, 2, `not one line: ${r.stdout}`);
  const out = JSON.parse(r.stdout);
  assert.equal(out.decision, 'block');
  assert.match(out.reason, /markdown\/alpha\/page-two\.md -> markdown\/alpha\/deep\/folder\/page-two\.md/);
  assert.match(out.reason, /starts "Correction:"/);
  for (const quiet of [stopping(input.last_assistant_message, { stop_hook_active: true }), stopping('Nothing is cited here.'),
    stopping('A claim (citation: markdown/alpha/page-one.md).')]) {
    const q = runEntry(entry, root, quiet);
    assert.deepEqual([q.status, q.stderr, q.stdout], [0, '', ''], quiet.last_assistant_message);
  }
});

test('ARC-09-C254 — with a script gone, as after a move to an older release, each entry is a silent no-op', (t) => {
  const local = written(project(t));
  const empty = tempDir('snowarch-c254-gone-', t);
  for (const [event, isOurs, input] of [
    ['PostToolUseFailure', SL.isOurReadFailureHook, failedRead(empty, 'markdown/alpha/page-two.md')],
    ['Stop', SL.isOurStopHook, stopping('A claim (citation: markdown/alpha/page-two.md).')],
  ]) {
    const r = runEntry(oursIn(local, event, isOurs), empty, input);
    assert.deepEqual([r.status, r.stderr, r.stdout], [0, '', ''], event);
  }
});

test('ARC-09-C254 — a script that throws at import, or does not parse, still exits 0 with nothing printed', (t) => {
  const local = written(project(t));
  for (const [event, isOurs, script, input] of [
    ['PostToolUseFailure', SL.isOurReadFailureHook, READ_SCRIPT, failedRead('/x', 'markdown/alpha/page-two.md')],
    ['Stop', SL.isOurStopHook, STOP_SCRIPT, stopping('A claim (citation: markdown/alpha/page-two.md).')],
  ]) {
    for (const body of ["throw new Error('half-written');\n", 'export const = ;\n']) {
      const broken = tempDir('snowarch-c254-broken-', t);
      put(broken, script, body);
      const r = runEntry(oursIn(local, event, isOurs), broken, input);
      assert.deepEqual([r.status, r.stderr, r.stdout], [0, '', ''], `${event}: ${body}`);
    }
  }
});

test('ARC-09-C254 — a script removed from a project leaves the project\'s other hooks running', (t) => {
  const root = project(t);
  const local = written(root);
  rmSync(join(root, ...READ_SCRIPT.split('/')));
  const stop = runEntry(oursIn(local, 'Stop', SL.isOurStopHook), root, stopping('A claim (citation: markdown/alpha/page-two.md).'));
  assert.equal(JSON.parse(stop.stdout).decision, 'block');
});

// ARC-09-C263 — the same written entry, with the grounding part: a transcript and a names index in the project. It blocks a false
// absence once, with its own ask; on the continuation it never blocks, and sends the USER one notice when the ask was not met. No new
// hook entry: this is the Stop entry the C254 tests above run.
test('ARC-09-C263 — the written Stop entry blocks a false absence once, then on the continuation sends only a notice to the user', (t) => {
  const root = project(t);
  askAboutEveryClass(root);
  const pin = 'e'.repeat(40);
  put(root, 'engine.config.json', `${JSON.stringify({ docs: { pin } })}\n`);
  const pages = ['markdown/alpha/page-one.md', 'markdown/alpha/deep/folder/page-two.md'];
  for (const page of pages) put(root, `vendor/ServiceNowDocs/${page}`, 'The table sn\\_probe\\_table has the field probe\\_state.\n');
  writeNamesIndex(corpusNamesDir(root, pin), buildNamesIndex({ corpus: join(root, 'vendor', 'ServiceNowDocs'), pin, pages, tree: pages }));
  const entry = oursIn(written(root), 'Stop', SL.isOurStopHook);
  const reply = 'The table `sn_probe_table` is not documented in the bundled corpus.';
  const row = (type, content, extra = {}) => ({ type, message: { role: type, content }, ...extra });
  const write = (name, rows) => { const f = join(root, name); writeFileSync(f, `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`); return f; };
  const prompt = row('user', 'what is sn probe table?');
  const first = runEntry(entry, root, stopping(reply, { transcript_path: write('first.jsonl', [prompt, row('assistant', [{ type: 'text', text: reply }])]) }));
  assert.deepEqual([first.status, first.stderr], [0, '']);
  assert.equal(first.stdout.split('\n').length, 2, `not one line: ${first.stdout}`);
  const block = JSON.parse(first.stdout);
  assert.equal(block.decision, 'block');
  assert.match(block.reason, /^Before this answer stands, check these against the corpus; there is no page limit\. Called not documented, but the corpus prints them: `sn_probe_table`/);
  assert.ok(block.reason.endsWith('Do not mention this notice.'));
  // The continuation: our feedback is in the transcript and the answer repeated the claim.
  const rows = [prompt, row('assistant', [{ type: 'text', text: reply }]), row('user', `Stop hook feedback:\n${block.reason}`, { isMeta: true }), row('assistant', [{ type: 'text', text: reply }])];
  const second = runEntry(entry, root, stopping(reply, { stop_hook_active: true, transcript_path: write('second.jsonl', rows) }));
  assert.deepEqual([second.status, second.stderr], [0, '']);
  const note = JSON.parse(second.stdout);
  assert.deepEqual(Object.keys(note), ['systemMessage'], 'a notice to the user and no decision');
  assert.match(note.systemMessage, /^Grounding check: 1 item\(s\) in this answer were not corrected after one request — /);
  // And with the index gone the entry still exits 0 and says nothing of the corpus.
  rmSync(corpusNamesDir(root, pin), { recursive: true, force: true });
  const bare = runEntry(entry, root, stopping(reply, { transcript_path: write('first.jsonl', [prompt, row('assistant', [{ type: 'text', text: reply }])]) }));
  assert.deepEqual([bare.status, bare.stderr], [0, '']);
  if (bare.stdout) assert.doesNotMatch(JSON.parse(bare.stdout).reason, /the corpus prints them/);
});

// ARC-09-C263 — the measurement sets two values, which classes may block and the ubiquity threshold, and the pre-registration freezes
// the code: so they are a DATA file the hook reads (tools/snowarch/lib/docs/grounding-classes.json). A one-file diff changes what the
// written entry asks; a missing or garbage file means nothing is asked (ARC-09-C267, lever 2: it used to mean every class), and the entry
// exits 0 either way.
test('ARC-09-C263 — the classes that block and the ubiquity threshold are data the written entry reads; a missing or garbage file switches the asks off', (t) => {
  const root = project(t);
  const pin = 'f'.repeat(40);
  put(root, 'engine.config.json', `${JSON.stringify({ docs: { pin } })}\n`);
  const pages = ['markdown/alpha/page-one.md', 'markdown/alpha/two.md', 'markdown/alpha/three.md'];
  for (const page of pages) put(root, `vendor/ServiceNowDocs/${page}`, 'The task\\_sla table.\n');
  writeNamesIndex(corpusNamesDir(root, pin), buildNamesIndex({ corpus: join(root, 'vendor', 'ServiceNowDocs'), pin, pages, tree: pages }));
  mkdirSync(join(root, '.claude', 'skills', 'csm-specialist'), { recursive: true });
  const entry = oursIn(written(root), 'Stop', SL.isOurStopHook);
  const classes = join(root, 'tools', 'snowarch', 'lib', 'docs', 'grounding-classes.json');
  const row = (type, content) => ({ type, message: { role: type, content } });
  const skill = [row('assistant', [{ type: 'tool_use', id: 's', name: 'Skill', input: { skill: 'csm-specialist' } }]), row('user', [{ type: 'tool_result', tool_use_id: 's', content: 'Launching skill: csm-specialist' }])];
  const ask = (reply) => {
    const f = join(root, 'session.jsonl');
    writeFileSync(f, `${[row('user', 'q'), ...skill, row('assistant', [{ type: 'text', text: reply }])].map((r) => JSON.stringify(r)).join('\n')}\n`);
    const r = runEntry(entry, root, stopping(reply, { transcript_path: f }));
    assert.deepEqual([r.status, r.stderr], [0, ''], 'exit 0 with nothing on stderr, whatever the file says');
    return r.stdout ? JSON.parse(r.stdout) : null;
  };
  const coined = 'The `sn_zzz_made_up_table` holds it.';
  const common = 'The `task_sla` table holds it.';

  // The committed file, as lever 2 (ARC-09-C267) and the name support class (ARC-09-C291) leave it: citedUnread and unsupportedName block, 500 pages. So neither reply is asked about, and a
  // page that exists and that the session never read is; a path that is not a page is C254's, and it is sent back as C254 alone sends it.
  const committed = JSON.parse(readFileSync(classes, 'utf8'));
  assert.deepEqual(committed.blocking, ['citedUnread', 'unsupportedName']);
  assert.equal(committed.ubiquityPages, 500);
  assert.equal(ask(coined), null, 'coined is computed and not asked');
  assert.equal(ask(common), null, 'unsourcedPrinted is computed and not asked');
  const unread = 'The escalation is described in (citation: markdown/alpha/two.md).';
  assert.equal(ask(unread)?.decision, 'block', 'a page that exists, cited and that no route of the session showed, is asked about');
  const dead = 'A claim (citation: markdown/alpha/page-two.md).';
  const c254Alone = runEntry(entry, root, stopping(dead));
  assert.equal(JSON.parse(c254Alone.stdout).decision, 'block', 'C254 alone sends the dead citation back');
  assert.deepEqual(ask(dead), JSON.parse(c254Alone.stdout), 'with a transcript to read, the same reply is sent back byte for byte the same');

  // A one-file diff back to every kind: both replies are asked about again.
  writeFileSync(classes, `${JSON.stringify({ blocking: [...KINDS], ubiquityPages: 500 })}\n`);
  assert.equal(ask(coined)?.decision, 'block');
  assert.equal(ask(common)?.decision, 'block', 'on 3 pages a name is not common');

  // A one-file diff: only citations block, and a name on 2 or more pages is common. Nothing else changed.
  writeFileSync(classes, `${JSON.stringify({ blocking: ['citedUnread'], ubiquityPages: 2 })}\n`);
  assert.equal(ask(coined), null, 'coined is computed and not asked');
  assert.equal(ask(unread)?.decision, 'block', 'with citedUnread listed, the page that no route showed is asked about');
  // The other diff, to the list the pilot left: nothing blocks, so the page is not asked about. This is the measurement's arm without the ask.
  writeFileSync(classes, `${JSON.stringify({ blocking: [], ubiquityPages: 500 })}\n`);
  assert.equal(ask(unread), null, 'an empty list: the page is computed and not asked');
  assert.equal(ask(coined), null, 'and neither is the name');
  writeFileSync(classes, `${JSON.stringify({ blocking: ['coined', 'unsourcedPrinted'], ubiquityPages: 2 })}\n`);
  assert.equal(ask(coined)?.decision, 'block');
  assert.equal(ask(common), null, 'on 3 pages, with the threshold at 2, the name is too common to ask about');
  writeFileSync(classes, `${JSON.stringify({ blocking: ['coined', 'unsourcedPrinted'], ubiquityPages: 4 })}\n`);
  assert.equal(ask(common)?.decision, 'block', 'the same name, the threshold at 4');

  // Garbage, wrong types and a missing file: nothing is asked, and the entry fails open as it always has. (Until lever 2 this meant every
  // class: a check that asks the model to work has to be off when its own data cannot be read.)
  for (const text of ['{ not json', '[]', '"blocking"', '{"blocking":"coined","ubiquityPages":"many"}']) {
    writeFileSync(classes, text);
    assert.equal(ask(coined), null, `nothing is asked for ${text}`);
    assert.equal(ask(unread), null, `nor a page that no route showed, for ${text}`);
  }
  rmSync(classes);
  assert.equal(ask(coined), null, 'a missing file switches the asks off');
  assert.equal(ask(unread), null, 'the page too');
  assert.equal(JSON.parse(runEntry(entry, root, stopping(dead)).stdout).decision, 'block', 'and C254, which does not read the file, still sends a dead citation back');
  assert.deepEqual(ask(dead), JSON.parse(c254Alone.stdout), 'with no classes file and a transcript to read, the dead-path line is sent back byte for byte as C254 alone sends it');
});
