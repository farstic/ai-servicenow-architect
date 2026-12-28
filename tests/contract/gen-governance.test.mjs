// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fillLauncher } from '../../packages/contract/lib/contract.mjs';
import { spellings } from '../../tools/snowarch/lib/text.mjs';
import { tempDir } from '../../tools/snowarch/tests/helpers/temp.mjs';
import { ruleAllows } from '../helpers/permission-rule.mjs';

import { APPROVAL_PER_RECORD, APPROVAL_WITH_CAPTURE, CAPTURE_OBJECTS, PREFLIGHT_STOP, PREFLIGHT_UNKNOWN_GATE }
  from '../../packages/contract/gen/rule-file.mjs';

/**
 * `scripts/gen-governance.mjs`, driven through the CLI.
 *
 * The point of this generator is that the rule a session obeys names what the server actually has.
 * So almost every case here renders against a FIXTURE contract that differs from the real one — a
 * different protocol, a seventh flag, three mutating tools, another server key — and asserts the
 * output followed. A test that only rendered the real contract would pass just as well against a
 * renderer with the answers typed into it, which is the defect this story exists to remove.
 */
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = join(root, 'scripts', 'gen-governance.mjs');
const RULE = '.claude/rules/00-mode-and-mcp-gate.md';
const PAGE = 'docs/MODES-AND-PRESETS.md';

const realContract = () => JSON.parse(readFileSync(join(root, 'packages/snowarch/dist/contract.json'), 'utf8'));

function tree(mutate = () => {}) {
  const dir = tempDir('gen-gov-');
  const write = (rel, body) => {
    mkdirSync(join(dir, dirname(rel)), { recursive: true });
    writeFileSync(join(dir, rel), body);
  };
  const contract = realContract();
  const config = { mcp: { serverKey: 'servicenow', permissions: { allowStyle: 'explicit', askStyle: 'ask' } } };
  const state = { contract, config, write, dir };
  mutate(state);
  write('packages/snowarch/dist/contract.json', `${JSON.stringify(state.contract, null, 2)}\n`);
  write('engine.config.json', `${JSON.stringify(state.config, null, 2)}\n`);
  // The page is a block target, so it must exist with its markers before the generator runs.
  write(PAGE, readFileSync(join(root, PAGE), 'utf8'));
  // The pin is an input too since ARC-05-S06: `protocols.mjs` joins it with the contract, and the
  // CLI reads it before dispatching, so a tree without it cannot run at all.
  write('packages/contract/required-tools.json', readFileSync(join(root, 'packages/contract/required-tools.json'), 'utf8'));
  // And the retired names: `permissions.mjs` recognises an entry for a tool the server used to
  // have as one of its own, so a rename does not strand a dead rule.
  write('packages/contract/retired-names.json', readFileSync(join(root, 'packages/contract/retired-names.json'), 'utf8'));
  // A settings file is optional: `permissions.mjs` builds one from `{ permissions: {} }` when
  // there is none, which is how it was created in the first place.
  return dir;
}

function run(dir, args = []) {
  try {
    return { code: 0, out: execFileSync(process.execPath, [CLI, '--root', dir, ...args], { encoding: 'utf8', stdio: 'pipe' }) };
  } catch (e) {
    return { code: e.status ?? -1, out: e.stdout ?? '', err: e.stderr ?? '' };
  }
}

const ruleOf = (dir) => readFileSync(join(dir, RULE), 'utf8');
const cleanup = (dir) => rmSync(dir, { recursive: true, force: true });

test('criterion 1 — the rule file is written, is short, and has no frontmatter', () => {
  const dir = tree();
  try {
    assert.equal(run(dir).code, 0);
    const text = ruleOf(dir);
    // `.claude/rules/*.md` without `paths:` frontmatter loads at launch (`00` §9). A file that
    // opened with `---` would load conditionally, which for this file means not at all.
    assert.ok(!text.startsWith('---'), 'frontmatter would make it conditional');
    assert.ok(!/^paths:/m.test(text));
    // 45 until ARC-08-S10, which finished the runtime section: the network family (DNS, TLS, both
    // proxy codes, the timeout) and `INSTANCE_NOT_LOADED` became rule-visible, because a session
    // that meets one of them mid-task must hand over exactly as it does for a wrong password, and
    // the instruction paragraph and the placeholder sentence came with them. Six code lines and
    // four of prose is +9, and there is no version of this section that is both complete and
    // shorter than the file was. The cap moved to where the finished section sits plus a little,
    // NOT to wherever the file happens to be: 52 today, so prose creep still fails here.
    //
    // ARC-05-S12 moved it again, to 64, for §2.0 — the capabilities pre-flight (ADR-0010, owner
    // 2026-09-23). Six lines: a numbered step each for the read, the gate resolution, the stop and
    // the continue, plus the stop sentence on its own line because it is text a session prints
    // VERBATIM and a wrapped one is a paraphrased one. The section cannot be shorter and still say
    // what happens to a gate the contract does not define, which is the half of the rule that a
    // reader would otherwise resolve by guessing. Same principle as the move above: the cap sits at
    // the finished section plus two, so prose creep still fails here.
    //
    // ARC-05-S13 costs two more (the §2.1 granularity bullet and the §2.2-pair bullet, Sitting D1),
    // and the file landed EXACTLY on 64 — which is the cap doing nothing, since the next honest
    // line would fail it. Moved to 66 on the same principle as both moves above: the finished
    // section plus two, so there is room for one correction and none for prose.
    //
    // ARC-09-C101 costs five more (the warnings heading, the owner's one rule sentence and a line for
    // each of the two warning codes, plus the blank line before it): 71. The owner ruled the cap at
    // 72 — the finished section plus one — so a correction fits and a paragraph does not.
    //
    // ARC-09-C105 costs that one line (the engagement question before a session's first instance write,
    // approved by the owner as one bullet in §2.1): 72. The file now stands ON the cap, so the next line
    // added to it needs a ruling on the cap and not a quiet move of it.
    //
    // ARC-09-C182 is that line (INSTANCE_REFUSED's remedy): 73. Owner's ruling 2026-10-17: cap 80 with headroom,
    // so one new code does not stall a release; the architect spends it with measurement, each new line a ruling
    // of the architect's, and the owner resets it at 80.
    const lines = text.trimEnd().split('\n').length;
    assert.ok(lines <= 80, `${lines} lines, budget 80`);
    console.log(`    rule file: ${lines} lines`);
  } finally { cleanup(dir); }
});

test('criterion 2 — the prefix appears exactly once and comes from engine.config.json', () => {
  const dir = tree();
  try {
    run(dir);
    assert.equal(ruleOf(dir).match(/mcp__servicenow__/g).length, 1);

    // The same tree with a different server key. If the prefix were a literal this passes anyway,
    // so the assertion that matters is the OLD one being gone.
    const other = tree((s) => { s.config.mcp.serverKey = 'snow'; });
    try {
      run(other);
      const text = ruleOf(other);
      assert.equal(text.match(/mcp__snow__/g).length, 1);
      assert.ok(!text.includes('mcp__servicenow__'), 'the old prefix survived a key change');
    } finally { cleanup(other); }
  } finally { cleanup(dir); }
});

test('criterion 3 — the capture steps come from the contract, not from the prose', () => {
  // The fourth step is whatever the protocol's last entry says, even when that is absurd.
  const dir = tree((s) => {
    s.contract.protocols.updateSetCapture = [
      'snow_us_active_update_set_ensure', 'snow_us_capture_target_set', '<write>', 'snow_core_records_query',
    ];
  });
  try {
    run(dir);
    const text = ruleOf(dir);
    assert.match(text, /4\. Verify: `snow_core_records_query`/);
    assert.ok(!text.includes('snow_us_update_set_preview'), 'the real name was typed in somewhere');
  } finally { cleanup(dir); }

  const real = tree();
  try {
    run(real);
    const text = ruleOf(real);
    assert.match(text, /1\. `snow_us_active_update_set_ensure`/);
    assert.match(text, /2\. `snow_us_capture_target_set`/);
    assert.match(text, /4\. Verify: `snow_us_update_set_preview`/);
    // The retired vocabulary of the four-places-two-generations era (P-33).
    for (const dead of ['create_update_set', 'switch_update_set', 'query_records', 'updateSetSysId']) {
      assert.ok(!text.includes(dead), `${dead} is in the rule file`);
    }
  } finally { cleanup(real); }
});

test('criterion 4 — a seventh flag adds a row, with no renderer change', () => {
  const dir = tree((s) => {
    s.contract.flags.push({ name: 'TIME_TRAVEL_ENABLED', exactString: 'true', absentMeans: false, requires: ['WRITE_ENABLED'] });
  });
  try {
    run(dir);
    const text = ruleOf(dir);
    assert.match(text, /\| `TIME_TRAVEL_ENABLED` \| `TIME_TRAVEL_NOT_ENABLED` \| `WRITE_ENABLED` \|/);
    const rows = text.split('\n').filter((l) => /^\| `[A-Z_]+` \| `[A-Z_]+_NOT_ENABLED`/.test(l));
    assert.equal(rows.length, 7);
  } finally { cleanup(dir); }
});

test('criterion 5 — the ask count is the union of mutates and sessionMutates', () => {
  // Two mutating tools and one session-mutating one is THREE, not two: switching instance changes
  // no record and decides where every later write lands (ARC-04-S10's ruling).
  const dir = tree((s) => {
    s.contract.tools = [
      { name: 'snow_a_add', gate: 'write', mutates: true },
      { name: 'snow_b_modify', gate: 'write', mutates: true },
      { name: 'snow_c_switch', gate: 'none', mutates: false, sessionMutates: true },
      { name: 'snow_d_read', gate: 'none', mutates: false },
      // Every real contract has at least one, and the rule file refuses to render without one —
      // its "not a substitute" sentence would otherwise name nothing.
      { name: 'snow_e_exec', gate: 'scripting', mutates: true, unsupported: true, runsServerScript: true },
    ];
  });
  try {
    run(dir);
    assert.match(ruleOf(dir), /— 4 tools;/);   // three mutating plus the unsupported stub, which also mutates
  } finally { cleanup(dir); }

  const real = tree();
  try {
    run(real);
    const c = realContract();
    const expected = c.tools.filter((t) => t.mutates === true || t.sessionMutates === true).length;
    assert.match(ruleOf(real), new RegExp(`— ${expected} tools;`));
    console.log(`    ask list: ${expected} tools (mutates ∪ sessionMutates)`);
  } finally { cleanup(real); }
});

test('criterion 4a — the block replaces only itself, and missing markers cannot run', () => {
  const dir = tree();
  try {
    const before = readFileSync(join(dir, PAGE), 'utf8');
    assert.equal(run(dir, ['--only', 'presets']).code, 0);
    const after = readFileSync(join(dir, PAGE), 'utf8');

    // Everything outside the markers is byte-identical — the page's prose is hand-written and the
    // generator has no business in it.
    const split = (t) => {
      const lines = t.split('\n');
      const b = lines.findIndex((l) => l.startsWith('<!-- PRESETS:BEGIN'));
      const e = lines.findIndex((l) => l === '<!-- PRESETS:END -->');
      return { head: lines.slice(0, b + 1).join('\n'), tail: lines.slice(e).join('\n'), body: lines.slice(b + 1, e) };
    };
    assert.equal(split(after).head, split(before).head);
    assert.equal(split(after).tail, split(before).tail);
    // And on the first run it changed nothing at all: ARC-02-S09 hand-copied this table from
    // `01` §6.3, so a rendered table that differed would mean one of the two is wrong about the
    // server rather than that the generator has taken over.
    assert.equal(after, before);

    const body = split(after).body;
    assert.equal(body.length, 6, body.join('\n'));
    assert.match(body[0], /^\| Preset \| WRITE \| CMDB_WRITE \| SCRIPTING \| ATF \| NOW_ASSIST \| FLUENT \| Use it when… \|$/);
    assert.match(body[2], /^\| `read-only` \| false \| false \| false \| false \| false \| false \|/);
    assert.match(body[3], /^\| `pdi-developer` \| true \| true \| true \| true \| false \| false \|/);
    assert.match(body[4], /^\| `full` \| true \| true \| true \| true \| true \| true \|/);
    assert.match(body[5], /^\| `custom` \| six explicit toggles \|/);
  } finally { cleanup(dir); }

  const noMarkers = tree();
  try {
    writeFileSync(join(noMarkers, PAGE), '# Page\n\nNo markers here.\n');
    const r = run(noMarkers, ['--only', 'presets']);
    // Exit 2, not 1: the target could not be located, which is not the same as being out of date.
    assert.equal(r.code, 2);
    assert.match(r.err, /presets: markers not found in docs\/MODES-AND-PRESETS\.md — see ARC-02 S09/);
  } finally { cleanup(noMarkers); }
});

test('criterion 6 — --check is green after a run and names the line after an edit', () => {
  const dir = tree();
  try {
    run(dir);
    const clean = run(dir, ['--check']);
    assert.equal(clean.code, 0);
    assert.match(clean.out, /5 target\(s\) current \(contract [0-9a-f]{12}\)/);

    const p = join(dir, RULE);
    writeFileSync(p, readFileSync(p, 'utf8').replace('never infer mode', 'sometimes infer mode'));
    const dirty = run(dir, ['--check']);
    assert.equal(dirty.code, 1);
    assert.match(dirty.out, /^-.*sometimes infer mode/m);
    assert.match(dirty.out, /^\+.*never infer mode/m);
    assert.match(dirty.out, /run npm run gen and commit the result/);
  } finally { cleanup(dir); }
});

test('the header carries the contract sha, so any contract change is a diff', () => {
  const a = tree();
  const b = tree((s) => { s.contract.maxRecordsDefault = 99; });
  try {
    run(a); run(b);
    const shaOf = (dir) => ruleOf(dir).match(/sha256 ([0-9a-f]{12})/)[1];
    assert.notEqual(shaOf(a), shaOf(b), 'the header did not follow the contract');
    // And the header names the module to edit, because the first instinct is to edit the output.
    assert.match(ruleOf(a), /edit packages\/contract\/gen\/rule-file\.mjs and run npm run gen/);
  } finally { cleanup(a); cleanup(b); }
});

test('rendering is deterministic', () => {
  const dir = tree();
  try {
    run(dir);
    const first = ruleOf(dir);
    run(dir);
    assert.equal(ruleOf(dir), first);
    assert.match(run(dir).out, /already current/);
  } finally { cleanup(dir); }
});

test('the runtime remedies are the registry\'s, not a second copy', () => {
  const dir = tree((s) => {
    const e = s.contract.errorCodes.find((x) => x.code === 'NO_INSTANCE_CONFIGURED');
    e.remedy = 'run the wizard, obviously';
  });
  try {
    run(dir);
    assert.match(ruleOf(dir), /`NO_INSTANCE_CONFIGURED` → run the wizard, obviously —/);
  } finally { cleanup(dir); }
});

test('the wildcard line\'s code is required, and its absence cannot pass silently', () => {
  // Which codes the rule file lists is now the registry's `showInRule`, so a code that leaves the
  // registry simply leaves the file — self-consistent, and nothing to assert. One code is still
  // named directly: `WRITE_NOT_ENABLED` supplies the `*_NOT_ENABLED` wildcard line's remedy. Losing
  // it would drop the remedy for the six most common refusals, and silently rendering a shorter
  // file is the failure worth catching.
  const dir = tree((s) => {
    s.contract.errorCodes = s.contract.errorCodes.filter((e) => e.code !== 'WRITE_NOT_ENABLED');
  });
  try {
    const r = run(dir);
    assert.equal(r.code, 2);
    assert.match(r.err, /WRITE_NOT_ENABLED is not in contract\.errorCodes/);
  } finally { cleanup(dir); }
});

test('every tool the rule file names in prose is a real tool in the contract', () => {
  // The claim about them (they refuse with UNSUPPORTED_ON_THIS_INSTANCE) is not in the contract —
  // no field marks a stub — so the names are a literal in the renderer. What can be enforced is
  // that they are names the server still answers: a rule file telling a reader not to use a tool
  // that no longer exists is noise, and one naming a tool that was renamed is wrong.
  const names = new Set(realContract().tools.map((t) => t.name));
  // ARC-08-S10 added the fourth: the runtime section tells a session to call it before continuing
  // from an interrupted step, which is an instruction to make a call — the worst kind of name to
  // let rot.
  for (const n of ['snow_deploy_background_script_exec', 'snow_fluent_script_exec',
    'snow_us_update_set_switch', 'snow_core_capabilities_read']) {
    assert.ok(names.has(n), `${n} is not in the contract`);
    assert.ok(readFileSync(join(root, RULE), 'utf8').includes(n), `${n} is not named in the rule file`);
  }
});

test("ARC-05-S06 criterion 3 — one remedy string, three documents", () => {
  // The whole reason the registry exists. Asserted on the exact bytes, not on "both mention the
  // command": a paraphrase in one of the three is how a user ends up following the older advice.
  const contract = realContract();
  const auth = contract.errorCodes.find((e) => e.code === 'AUTHENTICATION_FAILED');
  assert.ok(auth?.remedy, 'AUTHENTICATION_FAILED left the registry');
  // ARC-07-C32 — IN THE PAGE'S RENDERING. The registry holds `<cli>` now and every committed page fills
  // it with the pinned POSIX spelling, so "the exact bytes" means the registry's value AFTER that fill.
  // Comparing to the raw value would assert that these pages do NOT substitute, which is the opposite of
  // the property — and would be satisfied only by shipping a placeholder to a reader.
  const onPage = (t) => fillLauncher(t, spellings({ platform: 'linux', env: {} }));
  for (const f of [RULE, 'docs/TROUBLESHOOTING.md', 'governance/mcp-protocols.md']) {
    assert.ok(readFileSync(join(root, f), 'utf8').includes(onPage(auth.remedy)),
      `${f} paraphrases the remedy`);
  }
  console.log(`    one remedy string in three documents: ${JSON.stringify(auth.remedy).slice(0, 56)}…`);
});

test('ARC-05-S06 criterion 2 — one section per code, each with a remedy', () => {
  const doc = readFileSync(join(root, 'docs/TROUBLESHOOTING.md'), 'utf8');
  const codes = realContract().errorCodes;
  const headings = doc.split('\n').filter((l) => l.startsWith('### '));
  assert.equal(headings.length, codes.length);
  for (const e of codes) {
    assert.ok(doc.includes(`### ${e.code}\n`), `${e.code} has no section`);
    assert.ok(e.remedy.trim().length > 0, `${e.code} has an empty remedy`);
  }
});

test('ARC-09-C313 — the note on Basic authentication is on the troubleshooting page, and the file every session loads does not change by it', () => {
  // The rule file and the protocols page carry the hash of the contract in their first line, so a new field moves that line. Every other byte must stay: the
  // rule is read by every session, and its remedy for a refused sign-in is addressed to the model, not to the person whose account is blocked.
  const noted = (c) => c.errorCodes.filter((e) => e.basicNote);
  const codes = noted(realContract()).map((e) => e.code);
  assert.deepEqual([...codes].sort(), ['AUTHENTICATION_FAILED', 'INSUFFICIENT_PRIVILEGES']);
  const withNote = tree();
  const without = tree(({ contract }) => { for (const e of noted(contract)) delete e.basicNote; });
  try {
    assert.equal(run(withNote).code, 0);
    assert.equal(run(without).code, 0);
    const lines = (dir, rel) => readFileSync(join(dir, rel), 'utf8').split('\n');
    for (const rel of [RULE, 'governance/mcp-protocols.md']) {
      const [a, b] = [lines(withNote, rel), lines(without, rel)];
      assert.notEqual(a[0], b[0], `${rel}: the header does not carry the contract's hash`);
      assert.deepEqual(a.slice(1), b.slice(1), `${rel} changed below its header`);
    }
    // The page: one paragraph under each of the two codes, after the remedy, and nowhere else.
    const page = readFileSync(join(withNote, 'docs/TROUBLESHOOTING.md'), 'utf8');
    for (const e of noted(realContract())) {
      const section = page.slice(page.indexOf(`### ${e.code}\n`)).split('\n### ')[0];
      const at = section.indexOf(`**When a Basic sign-in is refused.** ${e.basicNote}`);
      assert.ok(at > section.indexOf('**Remedy.**') && at < section.indexOf('**Also reported by:**'), `${e.code}: the note is not between the remedy and the last line`);
    }
    assert.equal(page.split('**When a Basic sign-in is refused.**').length - 1, codes.length);
    assert.equal(readFileSync(join(without, 'docs/TROUBLESHOOTING.md'), 'utf8').includes('When a Basic sign-in is refused'), false);
  } finally { cleanup(withNote); cleanup(without); }
});

test('ARC-05-S06 criteria 4 and 5 — the tool table, and no retired vocabulary', () => {
  const doc = readFileSync(join(root, 'governance/mcp-protocols.md'), 'utf8');
  const pin = JSON.parse(readFileSync(join(root, 'packages/contract/required-tools.json'), 'utf8'));
  const rows = doc.split('\n').filter((l) => /^\| `snow_[a-z0-9_]+` \|/.test(l));
  assert.equal(rows.length, pin.tools.length);
  const live = new Set(realContract().tools.map((t) => t.name));
  for (const t of pin.tools) {
    assert.ok(doc.includes(`| \`${t.name}\` |`), `${t.name} has no row`);
    assert.ok(live.has(t.name), `${t.name} is pinned but not in the contract`);
  }
  // The retired capture vocabulary, from the fixture rather than spelled here.
  const vocab = JSON.parse(readFileSync(join(root, 'tools/snowarch/lib/lint-data/retired-vocabulary.json'), 'utf8'))
    .tokens.map((t) => t.pattern);
  const banned = [...vocab, ...vocab.map((v) => v.replace(/^mcp__/, '').replace(/__$/, ''))];
  assert.deepEqual(banned.filter((v) => new RegExp(v).test(doc)), []);
});

test('the two unsupported stubs come from the contract, not from a literal', () => {
  // ARC-05-S06 added `unsupported` to the tool entry precisely so this sentence stops being a
  // claim about the server made from outside the contract. A fixture that marks a THIRD tool
  // proves the renderer reads the flag rather than remembering the two names.
  // ARC-09-C335: both sentences are about a script that would write past the capture. A tool that refuses and runs no
  // script, such as one that starts a discovery, is no substitute anybody would think of, and is not named in them.
  const dir = tree((s) => {
    const of = (name) => s.contract.tools.find((t) => t.name === name);
    Object.assign(of('snow_core_records_query'), { unsupported: true, runsServerScript: true });
    Object.assign(of('snow_core_record_add'), { unsupported: true });
  });
  try {
    run(dir);
    const sentences = [ruleOf(dir).match(/^Not a substitute: .*$/m), readFileSync(join(dir, 'governance/mcp-protocols.md'), 'utf8').match(/^\*\*Not substitutes\.[\s\S]*?\n\n/m)];
    for (const [sentence] of sentences) {
      assert.match(sentence, /`snow_core_records_query`/);
      assert.doesNotMatch(sentence, /`snow_core_record_add`/);
    }
  } finally { cleanup(dir); }

  const none = tree((s) => { for (const t of s.contract.tools) delete t.unsupported; });
  try {
    const r = run(none);
    assert.equal(r.code, 2);
    assert.match(r.err, /no tool is marked unsupported in the contract/);
  } finally { cleanup(none); }
});

const SETTINGS = '.claude/settings.json';
const settingsOf = (dir) => JSON.parse(readFileSync(join(dir, SETTINGS), 'utf8'));

test('ARC-05-S07 criterion 1 — every read tool allowed, every mutating tool asked, no overlap', () => {
  const dir = tree();
  try {
    run(dir, ['--only', 'permissions']);
    // ARC-09-C268: the product's own `docs lookup` pair heads the generated entries and has its own test below; this one is
    // about the tools of the contract, so it reads the MCP entries.
    const { allow: allowAll, ask: askAll } = settingsOf(dir).permissions;
    const [allow, ask] = [allowAll, askAll].map((list) => list.filter((e) => e.startsWith('mcp__')));
    const c = realContract();
    const reads = c.tools.filter((t) => !t.mutates && !t.sessionMutates);
    const writes = c.tools.filter((t) => t.mutates || t.sessionMutates);
    assert.equal(allow.length, reads.length);
    assert.equal(ask.length, writes.length);
    assert.deepEqual(allow.filter((e) => ask.includes(e)), [], 'a tool is both allowed and asked');
    assert.deepEqual(allow, [...allow].sort());
    assert.deepEqual(ask, [...ask].sort());

    // `sessionMutates` is why this is not `mutates` alone. Switching instance changes no record and
    // redirects where every later write lands; unprompted, it silently moves the target of the
    // prompts that follow.
    assert.ok(ask.includes('mcp__servicenow__snow_core_instance_switch'));
    // And the five tools an unconfigured server advertises must never prompt, or the wizard's own
    // resume path would ask permission to look at itself.
    for (const n of ['snow_core_instances_index', 'snow_core_instances_reload',
      'snow_core_current_instance_read', 'snow_core_capabilities_read', 'snow_core_status_read']) {
      assert.ok(allow.includes(`mcp__servicenow__${n}`), `${n} is not pre-approved`);
    }
    console.log(`    permissions: allow ${allow.length} · ask ${ask.length} · overlap 0`);
  } finally { cleanup(dir); }
});

test('ARC-05-S07 criterion 2 — everything that is not ours survives byte for byte', () => {
  // The file belongs to ARC-06 as much as to this renderer: `env`, `hooks`, the Bash allows, and a
  // rule for somebody else's MCP server. A renderer that rebuilt the whole file would delete them,
  // and the deletion would look like a generated diff.
  const dir = tree(({ write }) => {
    write(SETTINGS, `${JSON.stringify({
      env: { SNOW_STORE: '' },
      permissions: {
        allow: ['Bash(./snowarch doctor*)', 'mcp__other__thing',
          // A tool this server used to have (it is in `retired-names.json`) — ours, and removed.
          'mcp__servicenow__snow_rpt_report_generate',
          // A name under our prefix that is neither current nor retired. NOT ours: nothing
          // distinguishes it from another server's tool, and guessing would delete a stranger's
          // rule. It survives, and that boundary is the reason ownership is by name.
          'mcp__servicenow__not_a_tool_of_ours'],
        ask: ['Bash(rm *)', 'mcp__servicenow__add_comment'],
        deny: ['Bash(curl *)'],
      },
      hooks: { SessionStart: [{ matcher: '*', hooks: [] }] },
    }, null, 2)}\n`);
  });
  try {
    run(dir, ['--only', 'permissions']);
    const after = settingsOf(dir);
    assert.deepEqual(after.env, { SNOW_STORE: '' });
    assert.deepEqual(after.hooks, { SessionStart: [{ matcher: '*', hooks: [] }] });
    // A user's own deny entry keeps its place at the head; ARC-09-C123's web tools follow it.
    assert.deepEqual(after.permissions.deny, ['Bash(curl *)', ...DENIED]);
    // Non-MCP rules and another server's rules keep their place at the head of each list.
    assert.equal(after.permissions.allow[0], 'Bash(./snowarch doctor*)');
    assert.equal(after.permissions.allow[1], 'mcp__other__thing');
    assert.equal(after.permissions.ask[0], 'Bash(rm *)');
    // A retired tool's rule is ours and goes; an unrecognised name under our prefix stays.
    assert.ok(!after.permissions.allow.includes('mcp__servicenow__snow_rpt_report_generate'));
    assert.ok(!after.permissions.ask.includes('mcp__servicenow__add_comment'));
    assert.ok(after.permissions.allow.includes('mcp__servicenow__not_a_tool_of_ours'));
  } finally { cleanup(dir); }
});

// ARC-09-C372 — beside the web tools stand the files with the saved passwords, their backups included. Spelled out: a list that is computed proves nothing.
const DENIED = ['WebFetch', 'WebSearch', 'Read(/.local/instances.json*)', 'Edit(/.local/instances.json*)', 'Read(~/.config/snowarch/instances.json*)',
  'Edit(~/.config/snowarch/instances.json*)', 'Read(~/AppData/Roaming/snowarch/instances.json*)', 'Edit(~/AppData/Roaming/snowarch/instances.json*)',
  'Read(~/.config/servicenow-mcp/instances.json*)', 'Edit(~/.config/servicenow-mcp/instances.json*)'];

test('ARC-09-C123 — the web tools are denied to every session, once, after a user\'s own deny entries', () => {
  // C115 took WebFetch off the sub-agents; the main thread could still fetch, because nothing denied it. The
  // generator writes the deny beside the ask list, so it cannot be dropped by a regeneration.
  const fresh = tree();
  try {
    run(fresh, ['--only', 'permissions']);
    assert.deepEqual(settingsOf(fresh).permissions.deny, DENIED);
  } finally { cleanup(fresh); }

  const owned = tree(({ write }) => {
    write(SETTINGS, `${JSON.stringify({ permissions: { allow: [], ask: [], deny: ['WebSearch', 'Bash(curl *)', 'WebFetch'] } }, null, 2)}\n`);
  });
  try {
    run(owned, ['--only', 'permissions']);
    assert.deepEqual(settingsOf(owned).permissions.deny, ['Bash(curl *)', ...DENIED],
      'a user\'s entry kept at the head, the web tools written once, after it');
  } finally { cleanup(owned); }

  // And the committed file says so, so a session in this checkout has no web tool at all.
  const committed = JSON.parse(readFileSync(join(root, SETTINGS), 'utf8'));
  assert.deepEqual(committed.permissions.deny, DENIED);
});

// ARC-09-C268 phase B and ARC-09-C288 — the product's non-MCP allow entries: the read-only commands of the launcher that the instructions tell a SESSION to
// run. In design-only mode there is no tool to read the corpus with but the shell, and the gateways tell a session to run `docs lookup` before it calls a
// construct absent; a prompt on each lookup would sit in the middle of grounding. CLAUDE.md §2 tells it to run `status` when the user types Status, which
// no entry covered (the snowarch skill's own `allowed-tools` apply only while the skill is active). The entries are generated, one pair for each command
// (Bash, then PowerShell), and these cases read what the generator wrote.
const READ_ONLY_COMMANDS = ['docs lookup', 'status'];
const LOOKUP_RULES = () => {
  const posix = spellings({ platform: 'linux', env: {} });
  const windows = spellings({ platform: 'win32', env: {} });
  // ARC-09-C379 — in PowerShell the bare status alone: words after a batch file reach cmd.exe, which runs what follows an `&`.
  const want = [...READ_ONLY_COMMANDS.map((command) => `Bash(${posix.cli} ${command} *)`), `PowerShell(${windows.cli} status)`];
  // ARC-09-C373 — asked whoever types them.
  const asked = ['instance set-preset', 'instance set-flags', 'instance add', 'instance import', 'instance remove', 'instance set-default', 'instance set-credentials',
    'mode live', 'mode design', 'store restore', 'store migrate', 'upgrade', 'doctor --fix']
    .flatMap((command) => [`Bash(${posix.cli} ${command} *)`, `PowerShell(${windows.cli} ${command} *)`]);
  return { posix, windows, want, asked };
};
const notMcp = (list) => list.filter((e) => !e.startsWith('mcp__'));

test('ARC-09-C268 and C288 — the generator writes the entries of the lookup and of status for each shell, once, after a user\'s own entries, and a hand edit is found', () => {
  const { want, asked, windows } = LOOKUP_RULES();
  assert.equal(want.length, 3, 'two commands for Bash, one for PowerShell');

  // A fresh file carries the three entries and no other command.
  const fresh = tree();
  try {
    run(fresh, ['--only', 'permissions']);
    const { allow, ask, deny } = settingsOf(fresh).permissions;
    assert.deepEqual(notMcp(allow), want);
    assert.deepEqual(notMcp(ask), asked);
    assert.deepEqual(deny, DENIED);
    // Over its own output the entries are not written twice, and the check says the file is current.
    run(fresh, ['--only', 'permissions']);
    assert.deepEqual(notMcp(settingsOf(fresh).permissions.allow), want);
    assert.equal(run(fresh, ['--check', '--only', 'permissions']).code, 0);
  } finally { cleanup(fresh); }

  // A user's own entries keep the head of the list. A file that already has some of the entries, in another place and the other way round, ends
  // with all of them once, after them, and without the one that an earlier release allowed. (`Bash(git status)` is the user's own, and is not ours.)
  const owned = tree(({ write }) => {
    write(SETTINGS, `${JSON.stringify({ permissions: { allow: [want[2], want[1], 'Bash(git status)', want[0], `PowerShell(${windows.cli} docs lookup *)`, 'mcp__other__thing'], ask: [asked[1]], deny: [DENIED[3]] } }, null, 2)}\n`);
  });
  try {
    run(owned, ['--only', 'permissions']);
    assert.deepEqual(notMcp(settingsOf(owned).permissions.allow), ['Bash(git status)', ...want]);
    assert.deepEqual(notMcp(settingsOf(owned).permissions.ask), asked);
    assert.deepEqual(settingsOf(owned).permissions.deny, DENIED);
    assert.equal(settingsOf(owned).permissions.allow[1], 'mcp__other__thing', 'a stranger\'s MCP rule kept its place at the head');
  } finally { cleanup(owned); }

  // The committed file with one of the entries cut out is stale, and the diff names the entry.
  for (const [i, entry] of want.entries()) {
    const edited = tree(({ write }) => {
      const committed = JSON.parse(readFileSync(join(root, SETTINGS), 'utf8'));
      committed.permissions.allow = committed.permissions.allow.filter((e) => e !== want[i]);
      write(SETTINGS, `${JSON.stringify(committed, null, 2)}\n`);
    });
    try {
      const r = run(edited, ['--check', '--only', 'permissions']);
      assert.equal(r.code, 1, `a settings file without ${entry} was called current`);
      assert.ok(r.out.split('\n').some((l) => l.startsWith('+') && l.includes(JSON.stringify(entry))), `the diff does not name ${entry}:\n${r.out}`);
    } finally { cleanup(edited); }
  }
});

test('ARC-09-C268 and C288 — the committed settings allow the lookup and status and only them, for the launcher each shell types', () => {
  const { posix, windows, want, asked } = LOOKUP_RULES();
  const { allow, ask, deny } = JSON.parse(readFileSync(join(root, SETTINGS), 'utf8')).permissions;
  assert.deepEqual(notMcp(allow), want, 'the committed settings file does not carry the generated entries: run npm run gen');
  assert.deepEqual(notMcp(ask), asked);
  assert.deepEqual(deny, DENIED);

  const [bash, statusBash, statusPowershell] = want;
  // ARC-09-C379 — what a name in a document can hold must not run: in PowerShell the bare status is allowed, and a lookup, or any word after, is asked about.
  for (const typed of [`${windows.cli} docs lookup "R&D"`, `${windows.cli} docs lookup incident`, `${windows.cli} status x`, `${windows.cli} status&calc`]) {
    assert.ok(!allow.some((rule) => ruleAllows(rule, 'PowerShell', typed)), `PowerShell runs this without a question: ${typed}`);
  }
  assert.ok(ruleAllows(statusPowershell, 'PowerShell', `${windows.cli} status`));
  // ARC-09-C373 — and what only looks is not asked about.
  for (const typed of ['instance list', 'instance test pdi', 'doctor', 'status', 'mode', 'store backups']) {
    assert.ok(!asked.some((rule) => ruleAllows(rule, 'Bash', `${posix.cli} ${typed}`)), `asked about: ${typed}`);
  }
  for (const typed of ['instance set-preset x full --ack-prod --confirm-label x --yes', 'doctor --fix --yes', 'upgrade']) {
    assert.ok(asked.some((rule) => ruleAllows(rule, 'Bash', `${posix.cli} ${typed}`)), `not asked about: ${typed}`);
  }
  // What a session types for each command: the command, the words or names after it, flags after them, and the bare command (it prints its
  // usage or, for status, the panel). A compound is split by Claude Code and every part judged; the matcher here is not that, so a compound
  // (`status && touch x`) is the sitting's probe and not a case of this file.
  const typedFor = {
    'docs lookup': (cli) => [`${cli} docs lookup requested item`, `${cli} docs lookup sc_req_item --json`, `${cli} docs lookup incident.assigned_to --names 5`, `${cli} docs lookup`],
    status: (cli) => [`${cli} status`, `${cli} status --json`, `${cli} status 2>&1`],
  };
  const rulesOf = { 'docs lookup': bash, status: statusBash };
  for (const [command, bashRule] of Object.entries(rulesOf)) {
    for (const [tool, rule, cli] of [['Bash', bashRule, posix.cli]]) {
      for (const typed of typedFor[command](cli)) {
        assert.ok(ruleAllows(rule, tool, typed), `${rule} does not cover what a session types: ${typed}`);
      }
      // And no other command of the launcher, nor a longer word that begins like the verb, nor the other command of the two.
      const otherCommand = command === 'status' ? typedFor['docs lookup'](cli) : typedFor.status(cli);
      for (const other of [cli, `${cli} docs`, `${cli} docs lookupx`, `${cli} statusx`, `${cli} status-json`, `${cli} docs sync`, `${cli} docs verify`, `${cli} docs status`,
        `${cli} doctor`, `${cli} doctor --fix`, `${cli} upgrade`, `${cli} instance set-credentials x`, `${cli} licence check`, ...otherCommand]) {
        if (typedFor[command](cli).includes(other)) continue;
        assert.ok(!ruleAllows(rule, tool, other), `${rule} covers more than ${command}: ${other}`);
      }
    }
    // Each rule is for its own shell's launcher and its own tool. (The strings are built here and passed by name: the launcher audit reads a
    // launcher spelled inside an assertion as a sentence the product must also print, and these are test data.)
    const windowsTyped = `${windows.cli} ${command} x`;
    const posixTyped = `${posix.cli} ${command} x`;
    assert.ok(!ruleAllows(bashRule, 'Bash', windowsTyped), `the Bash rule for ${command} covers the Windows launcher`);
    assert.ok(!ruleAllows(statusPowershell, 'PowerShell', posixTyped), 'the PowerShell rule covers the POSIX launcher');
    assert.ok(!ruleAllows(statusPowershell, 'Bash', `${windows.cli} status`), 'a PowerShell rule is read as a Bash rule');
  }
  // The entry for status is for the command CLAUDE.md §2 tells a session to run when the user types Status (a rule for a command the
  // instruction no longer names would be an allowance nobody asked for).
  const claude = readFileSync(join(root, 'CLAUDE.md'), 'utf8');
  const statusCommand = `${posix.cli} status`;
  assert.ok(claude.includes(`run \`${statusCommand}\``), 'CLAUDE.md no longer tells a session to run the status command the entry allows');
  const windowsTyped = `${windows.cli} docs lookup x`;
  const posixTyped = `${posix.cli} docs lookup x`;

  // The instrument can fail: a broader rule WOULD cover what the loop above refuses, and a rule of another shape is not read at all.
  const broad = `Bash(${posix.cli} *)`;
  const middle = `Bash(${posix.cli} * lookup)`;
  const colon = `Bash(${posix.cli} docs lookup:*)`;
  const doctor = `${posix.cli} doctor`;
  const lookup = `${posix.cli} docs lookup`;
  assert.ok(ruleAllows(broad, 'Bash', doctor), 'the matcher does not tell a broad rule from a narrow one');
  assert.ok(ruleAllows('Bash(git *)', 'Bash', 'git'), 'a trailing star matches the bare command');
  assert.ok(!ruleAllows(middle, 'Bash', lookup), 'a star in the middle is not read as a trailing one');
  assert.ok(!ruleAllows(colon, 'Bash', posixTyped), 'the colon form is not a shape this product writes');
});

test('ARC-05-S07 criterion 3 — a flipped `mutates` names the entry that moved', () => {
  const dir = tree();
  try {
    run(dir, ['--only', 'permissions']);
    // The contract now says a read tool mutates. The committed file still has it in `allow`.
    const contractPath = join(dir, 'packages/snowarch/dist/contract.json');
    const c = JSON.parse(readFileSync(contractPath, 'utf8'));
    c.tools.find((t) => t.name === 'snow_core_records_query').mutates = true;
    writeFileSync(contractPath, `${JSON.stringify(c, null, 2)}\n`);

    const r = run(dir, ['--check', '--only', 'permissions']);
    assert.equal(r.code, 1);
    assert.match(r.out, /^-\s+"mcp__servicenow__snow_core_records_query",$/m);
    assert.match(r.out, /^\+\s+"mcp__servicenow__snow_core_records_query",$/m);
    assert.match(r.out, /run npm run gen and commit the result/);
  } finally { cleanup(dir); }
});

test('ARC-05-S07 criterion 4 — a server-key change leaves nothing behind', () => {
  // Starting from the COMMITTED file, not an empty template. That is the difference that hid a
  // bug: ownership used to be decided by prefix, so after a key change the renderer treated all 397
  // old entries as another server's rules and left them, then added 397 new ones beside them. A
  // fixture that starts empty has no old entries and cannot see it.
  const dir = tree(({ write }) => {
    const committed = JSON.parse(readFileSync(join(root, SETTINGS), 'utf8'));
    committed.permissions.allow.unshift('Bash(./snowarch doctor*)', 'mcp__other__thing');
    write(SETTINGS, `${JSON.stringify(committed, null, 2)}\n`);
  });
  try {
    const before = settingsOf(dir).permissions;
    assert.ok(before.allow.some((e) => e.startsWith('mcp__servicenow__')), 'fixture has no old entries');

    const configPath = join(dir, 'engine.config.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    config.mcp.serverKey = 'snow';
    writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);
    run(dir, ['--only', 'permissions']);

    const { allow, ask } = settingsOf(dir).permissions;
    const mcp = [...allow, ...ask].filter((e) => e.startsWith('mcp__'));
    assert.equal(mcp.filter((e) => e.startsWith('mcp__snow__')).length, realContract().tools.length);
    assert.deepEqual(mcp.filter((e) => e.startsWith('mcp__servicenow__')), [], 'stale entries survived the rename');
    assert.equal(mcp.length, realContract().tools.length + 1, 'something other than ours was rewritten');

    // Ours is decided by the TOOL name, not the prefix — so a third-party rule is still safe, and
    // that is the property the prefix rule was trying to protect in the first place.
    assert.ok(allow.includes('mcp__other__thing'));
    assert.equal(allow[0], 'Bash(./snowarch doctor*)');
  } finally { cleanup(dir); }
});

test('ARC-05-S07 criterion 7 — the glob path renders, and is not what is selected', () => {
  // Implemented and exercised against the full catalogue, per the story; the config chooses
  // `explicit` because one entry per tool is deterministic and diffable, and a glob saves lines in
  // a generated file at the cost of a matching bug nobody sees until a tool runs unprompted.
  const dir = tree((s) => { s.config.mcp.permissions.allowStyle = 'glob'; });
  try {
    run(dir, ['--only', 'permissions']);
    // The MCP entries only: the product's own `docs lookup` pair is not a tool glob (ARC-09-C268).
    const allow = settingsOf(dir).permissions.allow.filter((e) => e.startsWith('mcp__'));
    assert.ok(allow.every((e) => e.endsWith('_*')), 'a glob run emitted an explicit entry');
    assert.ok(allow.length < 60, `${allow.length} globs is not a reduction`);
    // Every read tool is still matched by one of them — the property a glob has to keep.
    const reads = realContract().tools.filter((t) => !t.mutates && !t.sessionMutates);
    for (const t of reads) {
      const name = `mcp__servicenow__${t.name}`;
      assert.ok(allow.some((g) => new RegExp(`^${g.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\*/g, '.*')}$`).test(name)),
        `${t.name} is matched by no glob`);
    }
    console.log(`    glob style: ${allow.length} rules cover ${reads.length} read tools`);
  } finally { cleanup(dir); }

  const fallback = tree((s) => { s.config.mcp.permissions.askStyle = 'deny-with-hook'; });
  try {
    const r = run(fallback, ['--only', 'permissions']);
    assert.equal(r.code, 2);
    assert.match(r.err, /S-18 CONFIRMED that "ask" prompts in auto mode, so it was never needed/);
  } finally { cleanup(fallback); }
});

test('the generated files are in the repository and current', () => {
  // The committed state, not a fixture: `npm run lint` runs `--check`, and this says the same thing
  // at the point a reader is looking at the suite.
  assert.ok(existsSync(join(root, RULE)));
  const r = run(root, ['--check']);
  assert.equal(r.code, 0, r.out);
});

test('ADR-0010 — the pre-flight sentences are the generator\'s constants, not a second copy', () => {
  // THE CONTROL FOR THE WHOLE ROW. ADR-0010's ruling only exists as behaviour if the rule file
  // states it, and it only stays stated if removing it breaks something by name. Delete §2.0 from
  // `packages/contract/gen/rule-file.mjs` and this fails.
  //
  // Asserted against the CONSTANTS rather than against a string typed here, because a test that
  // retypes the sentence is the second copy the constants exist to prevent — it would go on passing
  // while the rule file and the test drifted apart together. P-33 is that story: one protocol
  // stated in four documents in two naming generations, every copy true when written.
  const dir = tree();
  try {
    assert.equal(run(dir).code, 0);
    const text = ruleOf(dir);
    assert.ok(text.includes('## §2.0'), 'the rule file has no §2.0 pre-flight section');
    assert.ok(text.includes(PREFLIGHT_STOP), 'the stop sentence is not the generator\'s constant');
    assert.ok(text.includes(PREFLIGHT_UNKNOWN_GATE), 'the unknown-gate sentence is not the constant');
    // The pre-flight must come BEFORE the write gate, because its whole subject is not asking a
    // question that a read would have made unnecessary. A §2.0 rendered after §2.1 would be the
    // same words describing the sequence this ADR rejected.
    assert.ok(text.indexOf('## §2.0') < text.indexOf('## §2.1'), '§2.0 is rendered after §2.1');
    // It is a READ, and the rule must not leave that to inference: a pre-flight a session thinks
    // needs approval is a pre-flight it skips.
    const section = text.slice(text.indexOf('## §2.0'), text.indexOf('## §2.1'));
    assert.match(section, /It is a read/, '§2.0 does not say the pre-flight needs no approval');
    assert.match(section, /not carried past/, '§2.0 does not say the answer expires with the call');
  } finally { cleanup(dir); }
});

test('ADR-0010 — T-22 states the same sentence, from the same constant', () => {
  // The second reader. The rule file tells a session what to print; T-22 tells a tester what to
  // compare against. Those two sentences disagreeing is a test that fails on correct behaviour, or
  // passes on wrong behaviour, and which one it is depends on which document drifted.
  const doc = readFileSync(join(root, 'tests/VALIDATION-TESTS.md'), 'utf8');
  const t22 = doc.slice(doc.indexOf('## T-22'));
  assert.ok(t22.length > 0, 'T-22 is not in tests/VALIDATION-TESTS.md');
  assert.ok(t22.includes(PREFLIGHT_STOP), 'T-22 does not state the generator\'s stop sentence');
});

test('ARC-05-S13 — the approval-granularity sentences are the generator\'s constants', () => {
  // Sitting D1's two findings, and the same single-source discipline as ADR-0010's pair: the rule
  // file tells a session how many questions to ask, T-23 tells a tester how many to count, and the
  // two disagreeing is a test that fails on correct behaviour or passes on wrong behaviour.
  //
  // Remove either bullet from `packages/contract/gen/rule-file.mjs` and this fails by name.
  const dir = tree();
  try {
    assert.equal(run(dir).code, 0);
    const text = ruleOf(dir);
    assert.ok(text.includes(APPROVAL_PER_RECORD), 'the per-record sentence is not the constant');
    assert.ok(text.includes(APPROVAL_WITH_CAPTURE), 'the capture-question template is not the constant');
    // Both belong to the WRITE GATE, not to the capture protocol: §2.2 describes the four calls,
    // §2.1 decides how many approvals they cost. A reader who found the granularity rule inside
    // §2.2 would reasonably apply it only to configuration writes, which is three-quarters of the
    // tools it must cover.
    const gate = text.slice(text.indexOf('## §2.1'), text.indexOf('## §2.2'));
    assert.ok(gate.includes(APPROVAL_PER_RECORD), 'the per-record rule is not in §2.1');
    assert.ok(gate.includes(APPROVAL_WITH_CAPTURE), 'the capture-question template is not in §2.1');
  } finally { cleanup(dir); }
});

test('ARC-09-C166 — one call that writes several records is one question: the same constant in §2.1 and in the agentic build', () => {
  // OQ-DS-1: the composite call (`snow_ai_ai_agent_add` writes the agent and a link per tool) is one
  // question naming every record. The short form and the long form state it from one constant, so a
  // session reading the rule file and a reader of the protocols cannot be told two different counts.
  const dir = tree();
  try {
    assert.equal(run(dir).code, 0);
    assert.match(APPROVAL_PER_RECORD, /one call that writes several records: that is one question naming every record the call writes, in order/);
    const text = ruleOf(dir);
    const gate = text.slice(text.indexOf('## §2.1'), text.indexOf('## §2.2'));
    assert.ok(gate.includes(APPROVAL_PER_RECORD), 'the composite sentence is not in the rule file\'s §2.1');
    const doc = readFileSync(join(dir, 'governance/mcp-protocols.md'), 'utf8');
    const start = doc.indexOf('## Building an agentic solution in live mode');
    assert.ok(start > 0, 'mcp-protocols.md has no agentic build section');
    const section = doc.slice(start, doc.indexOf('\n## ', start + 1));
    assert.ok(section.includes(APPROVAL_PER_RECORD), 'the agentic build section does not state the constant');
    assert.ok(section.includes('snow_ai_ai_agent_add') && section.includes('snow_ai_agentic_workflow_add'),
      'the agentic build section does not name both build tools');
  } finally { cleanup(dir); }
});

test('ARC-09-C166 — §2.2 names the AI agent and the agentic workflow, from one list, in both forms', () => {
  // The agentic build captures first (mcp-protocols); the always-loaded heading must not name fewer objects.
  const dir = tree();
  try {
    assert.equal(run(dir).code, 0);
    assert.match(CAPTURE_OBJECTS, /AI agent, agentic workflow/);
    const heading = ruleOf(dir).split('\n').find((l) => l.startsWith('## §2.2'));
    assert.ok(heading?.includes(CAPTURE_OBJECTS), 'the rule file\'s §2.2 heading is not the list');
    const doc = readFileSync(join(dir, 'governance/mcp-protocols.md'), 'utf8');
    const section = doc.slice(doc.indexOf('## §2.2'), doc.indexOf('\n## ', doc.indexOf('## §2.2') + 1));
    assert.ok(section.includes(CAPTURE_OBJECTS), 'the long form\'s §2.2 does not state the list');
  } finally { cleanup(dir); }
});

test('ARC-05-S13 — T-23 states the same capture question, from the same constant', () => {
  const doc = readFileSync(join(root, 'tests/VALIDATION-TESTS.md'), 'utf8');
  const t23 = doc.slice(doc.indexOf('## T-23'), doc.indexOf('## Regression Workflow'));
  assert.ok(t23.length > 0, 'T-23 is not in tests/VALIDATION-TESTS.md');
  assert.ok(t23.includes(APPROVAL_WITH_CAPTURE), 'T-23 does not state the generator\'s question');
});
