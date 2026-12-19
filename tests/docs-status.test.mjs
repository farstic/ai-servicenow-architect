// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { docsStatus, E12_ABSENT, formatStatus, SCHEMA, SPARSE } from '../tools/snowarch/lib/docs/status.mjs';
import { CORPUS_DIR, MODE, syncCorpus } from '../tools/snowarch/lib/docs/sync.mjs';
import { AREAS, buildUpstream, git, makeWorkspace } from './helpers/docs-fixture.mjs';
import { spellings } from '../tools/snowarch/lib/text.mjs';
import { tempDir } from '../tools/snowarch/tests/helpers/temp.mjs';

/** ARC-07-C31 — DERIVED: `E12_ABSENT` renders for the terminal, so the process is its source. */
const SPELL = spellings();

/**
 * `docsStatus()` is the contract ARC-08 wraps, so what is tested is not "does it return an object"
 * but: does each way a checkout can be wrong produce the right FLAG, the right HUMAN LINE and the
 * right EXIT CODE. A field that flips while the screen still says `ok` would be a doctor that
 * reports green on a broken corpus, which is the failure this file exists to prevent.
 *
 * The fixture is S05's, imported rather than rebuilt.
 */
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const EVERY_KEY = [
  'present', 'path', 'pin', 'gitlink', 'head', 'pinMatchesGitlink', 'headMatchesPin',
  'family', 'branch', 'familyMatches', 'sparse', 'areasExpected', 'areasPresent', 'areasMissing',
  'mode', 'fileCount', 'sizeBytes', 'citations', 'longpaths', 'schema', 'gitlinkStaged',
  'rootMissing', 'areaCount', 'areasInTree', 'skipWorktree',
];

let scratch, upstream, upstreamUrl;
/** The pin the fixture was built at — named so the pre-assertions read as intent. */
const upstreamPin = () => upstream.pin;

/** A workspace that also carries an engine.config.json, which `docsStatus` reads. */
function workspace({ pin = upstream.pin, family = 'australia' } = {}) {
  const w = makeWorkspace({ scratch, pin: upstream.pin, upstreamUrl });
  writeFileSync(join(w.root, 'engine.config.json'), JSON.stringify({
    docs: { family, pin, areasFile: 'vendor/docs-areas.txt', upstream: upstreamUrl },
  }, null, 2));
  return w;
}

before(() => {
  scratch = tempDir('snowarch-docs-status-');
  upstream = buildUpstream(scratch);
  upstreamUrl = pathToFileURL(upstream.bare).href;
});

after(() => { rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

// ARC-09-C244 — both shapes are a good checkout: the whole corpus, which is the default, and the cone, which
// `--docs sparse` asks for. With nothing recorded, the mode is read off the shape.
for (const [mode, shape] of [[MODE.full, SPARSE.full], [MODE.sparse, SPARSE.cone]]) {
  test(`a good checkout: every key present, every flag true, four ok lines, exit 0 (${mode})`, () => {
    const w = workspace();
    syncCorpus({ ...w, mode, log: () => {} });
    const s = docsStatus({ root: w.root });

    assert.deepEqual(Object.keys(s).sort(), [...EVERY_KEY].sort());
    assert.equal(s.schema, SCHEMA);
    assert.equal(s.present, true);
    assert.equal(s.headMatchesPin, true);
    assert.equal(s.pinMatchesGitlink, true);
    assert.equal(s.familyMatches, true);
    assert.equal(s.sparse, shape);
    assert.deepEqual(s.areasMissing, []);
    assert.equal(s.mode, mode);
    // ARC-09-C244 — the areas on disk: the whole corpus has the one nothing cites as well.
    assert.equal(s.areaCount, mode === MODE.full ? AREAS.length + 1 : AREAS.length);
    // ...and the completeness fields are asked for, never computed by default (the banner reads docsStatus too).
    assert.equal(s.areasInTree, null);
    assert.equal(s.skipWorktree, null);
    const c = docsStatus({ root: w.root, verify: false, completeness: true });
    assert.equal(c.areasInTree, AREAS.length + 1, 'every area of the pinned tree');
    assert.equal(c.skipWorktree > 0, mode === MODE.sparse, 'the cone leaves the uncited area skip-worktree');
    assert.ok(s.fileCount > 0 && s.sizeBytes > 0);
    assert.equal(s.citations.status, 'ok');
    // `null` on anything but Windows: the setting does not exist there, and `false` would read as
    // "off", which is a different claim from "not applicable".
    assert.equal(s.longpaths, process.platform === 'win32' ? true : null);

    const f = formatStatus(s);
    assert.equal(f.code, 0);
    assert.equal(f.text.split('\n').filter((l) => l.trim().endsWith('ok')).length, 4, f.text);
    assert.ok(!f.text.includes('MISMATCH'));
  });
}

test('criterion 3 — HEAD off the pin: flag, line and exit 1', () => {
  const w = workspace();
  syncCorpus({ ...w, log: () => {} });
  const corpus = join(w.root, CORPUS_DIR);
  // The precondition is asserted on the very next line: a checkout that quietly did not move would
  // make the assertions below fail as though `docsStatus` were wrong, when the fixture was.
  git(['checkout', '-q', '--detach', git(['rev-parse', 'HEAD~1'], corpus).trim()], corpus);
  assert.notEqual(git(['rev-parse', 'HEAD'], corpus).trim(), upstreamPin(w),
    'the fixture did not move off the pin');

  const s = docsStatus({ root: w.root });
  assert.equal(s.headMatchesPin, false);
  const f = formatStatus(s);
  assert.equal(f.code, 1);
  assert.match(f.text, /pin .*MISMATCH/);
  assert.match(f.text, /run node scripts\/docs\.mjs sync/);
});

test('criterion 4 — pin ≠ gitlink: the docs-bump remedy, not the sync one', () => {
  const w = workspace();
  syncCorpus({ ...w, log: () => {} });
  // Move the CONFIG pin, leaving the gitlink where it is — the maintainer's case.
  const other = git(['rev-parse', 'HEAD~1'], join(w.root, CORPUS_DIR)).trim();
  writeFileSync(join(w.root, 'engine.config.json'), JSON.stringify({
    docs: { family: 'australia', pin: other, areasFile: 'vendor/docs-areas.txt', upstream: upstreamUrl },
  }, null, 2));

  const s = docsStatus({ root: w.root });
  assert.equal(s.pinMatchesGitlink, false);
  const f = formatStatus(s, spellings(), { engineering: true });   // the maintainer's case, in the engineering checkout
  assert.equal(f.code, 1);
  assert.match(f.text, new RegExp(`maintainer: node scripts/docs-bump\\.mjs --to ${upstream.pin}`));
});

test('criterion 4, in an install: pin ≠ gitlink names E-32\'s restore, never the maintainer\'s bump (ARC-09-C185a)', () => {
  const w = workspace();
  syncCorpus({ ...w, log: () => {} });
  const other = git(['rev-parse', 'HEAD~1'], join(w.root, CORPUS_DIR)).trim();
  writeFileSync(join(w.root, 'engine.config.json'), JSON.stringify({
    docs: { family: 'australia', pin: other, areasFile: 'vendor/docs-areas.txt', upstream: upstreamUrl },
  }, null, 2));
  const s = docsStatus({ root: w.root });
  assert.equal(s.pinMatchesGitlink, false);
  const f = formatStatus(s, spellings());
  assert.equal(f.code, 1);
  assert.doesNotMatch(f.text, /docs-bump/, 'an install was sent to a maintainer\'s script');
  assert.match(f.text, /Put the signed files back with .+ doctor --fix; .+ doctor --json lists every one\./);
});

test('branch ≠ family is reported even while HEAD matches the pin', () => {
  // The state the fixture has to be built to produce: recipe C leaves a DETACHED head at the pin,
  // so `familyMatches` cannot be inferred from HEAD and has to come from the tracked branch.
  const w = workspace({ family: 'vancouver' });
  syncCorpus({ ...w, log: () => {} });

  const s = docsStatus({ root: w.root });
  assert.equal(s.headMatchesPin, true, 'the pin should still match');
  assert.equal(s.familyMatches, false);
  assert.equal(s.branch, 'australia');
  const f = formatStatus(s);
  assert.equal(f.code, 1);
  assert.match(f.text, /family .*MISMATCH/);
});

/**
 * ARC-03-C2 — the OTHER half of ADR-0008's "the doctor asserts corpus completeness".
 *
 * The area half has been checked since S06. The root files — the ones present at any cone — were
 * checked only inside `syncCorpus`, by `checkCompleteness`, and nothing read them afterwards. So a
 * corpus that lost `LICENSE` to a hand prune or a half-finished checkout reported present, on the
 * pin, on the family, correctly sparse, citations clean.
 *
 * Driven against a REAL fixture rather than an injected status, because the claim being tested is
 * that `docsStatus` looks at the disk. `tests/doctor/engine-docs.test.mjs` covers what E-12 then
 * does with the answer.
 */
test('ARC-03-C2 — a corpus missing a root file reports it, and a complete one reports none', () => {
  const w = workspace();
  syncCorpus({ ...w, log: () => {} });
  const corpus = join(w.root, CORPUS_DIR);

  // The control first: this fixture is complete BEFORE the prune, or the assertion below would
  // pass for the wrong reason — the fixture never having had a LICENSE at all.
  assert.deepEqual(docsStatus({ root: w.root }).rootMissing, [],
    'the fixture was already incomplete, so pruning it proves nothing');

  rmSync(join(corpus, 'LICENSE'), { force: true });
  assert.ok(!existsSync(join(corpus, 'LICENSE')), 'the fixture did not lose its LICENSE');

  const s = docsStatus({ root: w.root });
  assert.deepEqual(s.rootMissing, ['LICENSE']);
  // And the rest of the corpus is untouched — this is a completeness defect, not a broken pin or a
  // narrowed cone, and reporting it as one of those would send the operator somewhere else.
  assert.equal(s.present, true);
  assert.equal(s.headMatchesPin, true);
  assert.deepEqual(s.areasMissing, []);
});

// Docs bump 92a1e74 — upstream removed the corpus's `legal/` folder. A corpus without it is complete (E-12 reads this list), and a
// corpus without its LICENSE is not.
test('92a1e74 — a corpus without legal/ reports nothing missing, and one without its LICENSE reports it', () => {
  // `legalGone` is the corpus after upstream removed the folder: the commit that deletes it and replaces LICENSE.
  const w = workspace({ pin: upstream.legalGone });
  syncCorpus({ ...w, config: { docs: { ...w.config.docs, pin: upstream.legalGone } }, mode: MODE.full, log: () => {} });
  const corpus = join(w.root, CORPUS_DIR);
  assert.ok(!existsSync(join(corpus, 'legal')), 'the fixture corpus has a legal/ folder, so the control proves nothing');
  assert.deepEqual(docsStatus({ root: w.root }).rootMissing, [], 'a corpus without legal/ is reported incomplete');
  rmSync(join(corpus, 'LICENSE'), { force: true });
  assert.deepEqual(docsStatus({ root: w.root }).rootMissing, ['LICENSE']);
});

test('criterion 5 — one area missing: n−1 of n, MISMATCH, and the area is named', () => {
  const w = workspace();
  syncCorpus({ ...w, log: () => {} });
  const corpus = join(w.root, CORPUS_DIR);
  git(['sparse-checkout', 'set', '--cone', ...AREAS.slice(0, -1)], corpus);
  // Same: a narrowing that did not take would fail the assertions below for the wrong reason.
  assert.ok(!existsSync(join(corpus, ...AREAS[AREAS.length - 1].split('/'))),
    'the fixture did not narrow the sparse set');

  const s = docsStatus({ root: w.root });
  assert.deepEqual(s.areasMissing, [AREAS[AREAS.length - 1]]);
  assert.equal(s.areasPresent.length, AREAS.length - 1);
  const f = formatStatus(s);
  assert.equal(f.code, 1);
  assert.match(f.text, new RegExp(`${AREAS.length - 1}/${AREAS.length} areas`));
  assert.ok(f.text.includes(AREAS[AREAS.length - 1]), 'the missing area is not named');
});

test('pattern-mode sparse is its own value, and fails the checkout line', () => {
  const w = workspace();
  syncCorpus({ ...w, mode: MODE.sparse, log: () => {} });
  // `--worktree`, not a plain `config`: `sparse-checkout` turns on `extensions.worktreeConfig` and
  // stores cone mode in `config.worktree`, which OUTRANKS the repository config. Writing the plain
  // key leaves the effective value untouched — `git config --get` still answers `true` — so a test
  // that flips it the obvious way asserts nothing at all.
  const corpus = join(w.root, CORPUS_DIR);
  git(['config', '--worktree', 'core.sparseCheckoutCone', 'false'], corpus);
  assert.equal(git(['config', '--get', 'core.sparseCheckoutCone'], corpus).trim(), 'false',
    'the fixture did not actually leave cone mode');

  const s = docsStatus({ root: w.root });
  assert.equal(s.sparse, SPARSE.pattern);
  const f = formatStatus(s);
  assert.equal(f.code, 1);
  assert.match(f.text, /PATTERN mode/);
});

test('criterion 2 — an absent corpus is a valid object, one MISSING block, exit 3', () => {
  const w = workspace();               // never synced
  const s = docsStatus({ root: w.root, verify: false });

  assert.deepEqual(Object.keys(s).sort(), [...EVERY_KEY].sort());
  assert.equal(s.present, false);
  assert.equal(s.sparse, SPARSE.none);
  assert.equal(s.head, null);
  assert.equal(s.fileCount, null);
  assert.deepEqual(s.areasMissing, s.areasExpected);

  const f = formatStatus(s);
  assert.equal(f.code, 3);
  assert.match(f.text, /^docs corpus: MISSING/);
  // ARC-09-C244 — the remedy fetches what an install fetches by default, the whole corpus; `--docs sparse` is never
  // offered.
  assert.doesNotMatch(f.text, /--docs sparse/, 'the remedy offers the sparse corpus');
  // Two lines now: the remedy, then the doctor's exact E-12 sentence, so `docs status` and ARC-08
  // cannot disagree about what an absent corpus means.
  const lines = f.text.split('\n');
  assert.equal(lines.length, 2, 'the missing case prints the remedy and the E-check line');
  assert.equal(lines[1], E12_ABSENT(s.mode, spellings()));
});

test('verify:false leaves citations null — and the KEY is still there', () => {
  const w = workspace();
  syncCorpus({ ...w, log: () => {} });
  const s = docsStatus({ root: w.root, verify: false });

  assert.ok('citations' in s, 'the key must be present so a consumer can tell "not asked" from "empty"');
  assert.equal(s.citations, null);
  // No citations row, so three lines rather than four — the screen must not invent an unknown.
  const f = formatStatus(s);
  assert.equal(f.text.split('\n').filter((l) => l.trim().endsWith('ok')).length, 3);
});

test('the recorded mode wins over the checkout shape, and both are reported', () => {
  // A stale state file saying `sparse` over a full checkout. Reporting only one of them would hide
  // exactly the disagreement worth seeing.
  const w = workspace();
  syncCorpus({ ...w, mode: MODE.full, log: () => {} });
  mkdirSync(join(w.root, '.local'), { recursive: true });
  // ARC-09-C244 — a sparse that was asked for, which only `--docs sparse` records (`optIn`).
  writeFileSync(join(w.root, '.local/bootstrap-state.json'),
    JSON.stringify({ docs: { mode: MODE.sparse, optIn: true } }));

  const s = docsStatus({ root: w.root, verify: false });
  assert.equal(s.mode, MODE.sparse, 'the state file owns `mode`');
  assert.equal(s.sparse, SPARSE.full, 'the checkout owns `sparse`');

  // ...and an unmarked sparse is the default an older release recorded: it reads as the whole corpus.
  writeFileSync(join(w.root, '.local/bootstrap-state.json'), JSON.stringify({ docs: { mode: MODE.sparse } }));
  assert.equal(docsStatus({ root: w.root, verify: false }).mode, MODE.full);
});

test('with no state file the mode is inferred from the checkout', () => {
  const w = workspace();
  syncCorpus({ ...w, mode: MODE.full, log: () => {} });
  assert.equal(docsStatus({ root: w.root, verify: false }).mode, MODE.full);
});

test('criterion 7 — verify:false does no work the budget was paying for (ARC-09-C24)', () => {
  // The criterion was "well under the SessionStart budget" and was asserted with a stopwatch. What
  // the stopwatch was standing in for is a fact the function reports: the two expensive things
  // `docsStatus` can do are the citation sweep and `measure()`'s walk of the corpus, `measure`
  // defaults to `verify`, and BOTH leave their fields `null` when they did not run. Reading the
  // fields says the work was skipped on any machine; a millisecond count says it on a quiet one.
  const w = workspace();
  syncCorpus({ ...w, log: () => {} });
  const s = docsStatus({ root: w.root, verify: false });

  assert.equal(s.citations, null, 'verify:false ran the citation sweep');
  assert.equal(s.fileCount, null, 'verify:false walked the corpus');
  assert.equal(s.sizeBytes, null, 'verify:false measured the corpus');
  // The other direction, so this cannot pass by the fields never being populated at all: the
  // default call does all three, and the same three fields come back with values.
  const full = docsStatus({ root: w.root });
  assert.equal(full.citations.status, 'ok');
  assert.ok(full.fileCount > 0 && full.sizeBytes > 0, 'the control measured nothing');
});

test('the real repository: four ok lines, and the object every key', () => {
  // Not a fixture: the checkout this very repository carries. It is the case ARC-08 will wrap.
  const s = docsStatus({ root: repoRoot, verify: false, measure: false });
  assert.deepEqual(Object.keys(s).sort(), [...EVERY_KEY].sort());
  if (s.present) {
    assert.equal(s.headMatchesPin, true);
    assert.equal(s.familyMatches, true);
    // ARC-09-C244 — the shape the mode asks for: the whole corpus by default, the cone when sparse was asked for.
    assert.equal(s.sparse, s.mode === MODE.full ? SPARSE.full : SPARSE.cone);
    assert.deepEqual(s.areasMissing, []);
  }
});

test('AC 3 — docs mode "skip" with no corpus: exit 3, present false, mode skip, E-12 verbatim', () => {
  const w = workspace();                       // never synced
  mkdirSync(join(w.root, '.local'), { recursive: true });
  writeFileSync(join(w.root, '.local/bootstrap-state.json'), JSON.stringify({ docs: { mode: 'skip' } }));
  // Precondition: there really is no corpus, or "absent" proves nothing.
  assert.ok(!existsSync(join(w.root, CORPUS_DIR, 'markdown')), 'the fixture has a corpus');

  const s = docsStatus({ root: w.root, verify: false });
  assert.equal(s.present, false);
  assert.equal(s.mode, 'skip');

  const f = formatStatus(s);
  assert.equal(f.code, 3);
  assert.equal(f.text.split('\n')[1],
    'E-12 docs corpus: FAIL — corpus absent (docs mode "skip"); grounding and citations are '
    + `unverified — run ${SPELL.cli} docs sync`);
  // FAIL, never WARN or SKIP: an absent corpus means every citation in every skill is unverified.
  assert.ok(!/WARN|SKIP/.test(f.text), 'the absent corpus is reported as something softer than FAIL');
});

test('no corpus and no state file: the mode is skip, because there is nothing to infer from', () => {
  // S06 infers the mode from the SHAPE of the checkout. An absent checkout has no shape, so the
  // inference has no input — reported as `skip` rather than defaulting to `sparse`, which would
  // claim an install had been attempted.
  const w = workspace();
  assert.ok(!existsSync(join(w.root, '.local/bootstrap-state.json')), 'precondition: no state file');
  const s = docsStatus({ root: w.root, verify: false });
  assert.equal(s.present, false);
  assert.equal(s.mode, 'skip');
});

test('a recorded mode still wins over the inference — a broken install is not a skipped one', () => {
  const w = workspace();
  mkdirSync(join(w.root, '.local'), { recursive: true });
  writeFileSync(join(w.root, '.local/bootstrap-state.json'), JSON.stringify({ docs: { mode: 'sparse', optIn: true } }));
  const s = docsStatus({ root: w.root, verify: false });
  assert.equal(s.mode, 'sparse', 'an operator who asked for sparse and has no corpus is broken, not skipped');
  assert.match(formatStatus(s).text, /docs mode "sparse"/);
});
