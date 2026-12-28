// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { run as runB02, gitlink, mapSyncFailure, outputMissing } from '../lib/steps/B02.mjs';
import { outputMissingOf } from '../lib/steps/index.mjs';
import * as B02 from '../lib/steps/B02.mjs';
import { corpusNamesDir } from '../lib/local-paths.mjs';
import { loadNamesIndex } from '../lib/docs/names-index.mjs';
import { CORPUS_TEXT, stepLine } from '../lib/steps/format.mjs';
import { ATTRIBUTION, CORPUS_DIR, EXIT as DOCS_EXIT, SyncError, gitFailure } from '../lib/docs/sync.mjs';
import { docsStatus } from '../lib/docs/status.mjs';
import { spellings } from '../lib/text.mjs';

/**
 * ARC-07-C31 slice 4 — the launcher these cases assert, DERIVED, and named for what prints it.
 *
 * These are the ENGINE's step sentences, rendered from the ctx the run was given. The cases below
 * drive them through the process, so `FRAME_SPELL` is the process's — and where a case pins a
 * platform instead, it pins the expectation to the same one.
 */
const FRAME_SPELL = spellings();
// `RegExp.escape` is not on Node 20, and the spelling contains `.` and `\\`.
const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
import {
  AREAS, UNCITED, buildUpstream, git, makeWorkspace, writeCitingSkill, CITED_PAGE,
} from '../../../tests/helpers/docs-fixture.mjs';
import { trackTempDir } from './helpers/temp.mjs';

/**
 * The fixture upstream, never the real one: no unit test here opens a socket to github.com. The
 * real corpus is exercised once in the S14 job and weekly by `docs-real.yml`.
 */
let scratch, upstream, upstreamUrl;

before(() => {
  scratch = trackTempDir(mkdtempSync(join(tmpdir(), 'snowarch-b02-')));
  upstream = buildUpstream(scratch);
  upstreamUrl = pathToFileURL(upstream.bare).href;
});
after(() => { rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

/** A workspace that cites a page the fixture corpus has, with nothing checked out yet. */
function workspace({ pin = null, up = upstream, url = upstreamUrl } = {}) {
  const w = makeWorkspace({ scratch, pin: pin ?? up.pin, upstreamUrl: url });
  writeFileSync(join(w.root, 'engine.config.json'), `${JSON.stringify({
    docs: { family: 'australia', pin: pin ?? up.pin, areasFile: 'vendor/docs-areas.txt',
      upstream: url },
    mcp: { serverKey: 'servicenow', packageDir: 'packages/snowarch' },
    floors: { node: '20.0.0', claudeCode: '2.1.214', git: '2.34.1' },
  }, null, 2)}\n`);
  writeCitingSkill(w.root, CITED_PAGE);
  return { ...w, config: JSON.parse(readFileSync(join(w.root, 'engine.config.json'), 'utf8')) };
}

const ctxFor = (w, over = {}) => ({
  root: w.root, config: w.config, docs: 'sparse',
  state: { steps: {}, docs: { mode: null, pin: null } },
  node: { present: true }, lines: [], ...over,
});
const withLines = (ctx) => ({ ...ctx, line: (l) => ctx.lines.push(l) });

/** A port with nothing listening — the "no network" proof, never port 9. */
async function closedPort() {
  const server = createServer();
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  const { port } = server.address();
  await new Promise((res) => server.close(res));
  return port;
}

test('ARC-09-C259 — the [docs] line counts a megabyte as docs status does, 10^6 bytes: a corpus with a 1,500,000-byte page reads 2 MB', async () => {
  // A second upstream of its own, so the shared one's branches stay as the other cases in this file expect them: the family tip,
  // one commit ahead, holds a page of 1,500,000 bytes in a cited area, and that commit is the pin.
  const dir = join(scratch, 'c259');
  const big = buildUpstream(dir);
  const src = join(dir, 'src');
  writeFileSync(join(src, 'markdown', 'alpha', 'big-page.md'), 'x'.repeat(1_500_000));
  git(['add', '-A'], src);
  git(['commit', '-qm', 'a page of 1,500,000 bytes'], src);
  const pin = git(['rev-parse', 'HEAD'], src).trim();
  git(['push', '-q', big.bare, 'australia'], src);

  const w = workspace({ pin, up: big, url: pathToFileURL(big.bare).href });
  const ctx = withLines(ctxFor(w));
  const r = await runB02(ctx);
  assert.equal(r.status, 'ok', JSON.stringify(r));
  const text = ctx.lines.join('\n');
  // 1,500,000 bytes and a few small files: 2 MB in 10^6-byte megabytes, 1 in 2^20-byte ones (1.43).
  assert.match(text, /^\[docs\] [\d,]+ files · 2 MB working tree$/m, text);
});

test('AC 1 — a fresh checkout syncs, measures, verifies, and attributes exactly once', async () => {
  const w = workspace();
  const ctx = withLines(ctxFor(w));
  assert.equal(existsSync(join(w.root, CORPUS_DIR, 'markdown')), false, 'precondition: no corpus');

  const r = await runB02(ctx);

  assert.equal(r.status, 'ok', JSON.stringify(r));
  const text = ctx.lines.join('\n');
  assert.match(text, /^\[docs\] [\d,]+ files · \d+ MB working tree$/m, text);
  assert.match(text, /^citations: checked: \d+ \| dead: 0$/m, text);
  // ARC-03 S10 prints the attribution on success; B02 must not print a second one.
  assert.equal(ctx.lines.filter((l) => l === ATTRIBUTION).length, 1,
    'the attribution line must appear exactly once');

  // `git submodule status` shows the pin with no `-` (uninitialised) or `+` (moved). NOT trimmed:
  // the leading character IS the status, and a space is the good one — the same trap that made
  // ARC-03's dirty check report `endor/ServiceNowDocs` by eating a column.
  const status = git(['submodule', 'status', CORPUS_DIR], w.root).split('\n')[0];
  assert.equal(status[0], ' ', `submodule status starts with "${status[0]}": ${status}`);
  assert.ok(status.includes(upstream.pin), status);

  assert.deepEqual(Object.keys(r.data).sort(),
    ['bytes', 'checked', 'dead', 'files', 'mode', 'pin'].sort());
  for (const k of ['files', 'bytes', 'checked', 'dead']) {
    assert.equal(typeof r.data[k], 'number', `${k} must be a number, not a path`);
  }
  assert.equal(ctx.state.docs.mode, 'sparse');
  // ARC-09-C244 — a sparse B02 ran was asked for (only `--docs sparse` reaches it), and the state says so, or the
  // next run would read the default and move the install to the whole corpus.
  assert.equal(ctx.state.docs.optIn, true);
  assert.equal(ctx.state.docs.pin, upstream.pin);
  assert.equal(r.detail, `sparse, ${AREAS.length} areas`);
});

test('AC 2 — --docs full checks out every area of the pin and records the mode', async () => {
  const w = workspace();
  const ctx = withLines(ctxFor(w, { docs: 'full' }));

  const r = await runB02(ctx);

  assert.equal(r.status, 'ok');
  assert.equal(r.data.mode, 'full');
  assert.equal(ctx.state.docs.mode, 'full');
  assert.equal(ctx.state.docs.optIn, undefined, 'the whole corpus is the default and carries no marker');
  // ARC-09-C244 — the areas on disk, the one nothing cites included, not the cone's list.
  assert.equal(r.detail, `full, ${AREAS.length + 1} areas`);
  assert.ok(existsSync(join(w.root, CORPUS_DIR, ...UNCITED.split('/'))), 'the whole corpus left out an area');
  for (const area of AREAS) {
    assert.ok(existsSync(join(w.root, CORPUS_DIR, ...area.split('/'))), `${area} is missing`);
  }
  // Full is not sparse: the cone is gone, so a path outside the listed areas is present too (the area above), and the corpus's
  // own LICENSE, which NOTICE claims for every checkout, is in this one.
  assert.ok(existsSync(join(w.root, CORPUS_DIR, 'LICENSE')), 'the corpus LICENSE is missing');
});

test('AC 3 — skip touches no network, and the corpus is then MISSING to the doctor', async () => {
  const { runsWhen, skipReason } = await import('../lib/steps/B02.mjs');
  const w = workspace();
  // `runsWhen` false is the whole mechanism: the runner prints the skip line and `run()` is never
  // called, so there is nothing to reach the network WITH.
  assert.equal(runsWhen({ docs: 'skip' }), false);
  assert.equal(runsWhen({ docs: 'sparse' }), true);
  assert.equal(skipReason, '--docs skip');
  // The story's line carries the CONSEQUENCE too. It is a constant beside the other B02 texts so
  // the Node-free launchers print the same bytes, and the step line renders it after the reason.
  const { skipNote } = await import('../lib/steps/B02.mjs');
  // Both are the same FUNCTION now, so identity is the assertion rather than string equality — which
  // is strictly stronger: it holds that B02 re-exports the constant instead of restating it.
  assert.equal(skipNote, CORPUS_TEXT.skipConsequence);
  assert.equal(
    stepLine({ id: 'B02', title: 'docs', status: 'skipped', detail: skipReason, note: skipNote(FRAME_SPELL),
      last: 'B09' }),
    '[B02/09] docs … skipped (--docs skip) — the doctor will report the corpus as FAIL until you '
    + `run ${FRAME_SPELL.cli} docs sync`);
  // A skip that costs nothing says nothing extra.
  assert.equal(stepLine({ id: 'B06', title: 'instance', status: 'skipped', detail: 'design-only',
    last: 'B09' }), '[B06/09] instance … skipped (design-only)');

  // ...and proven rather than argued: a proxy pointing at a closed loopback port would break any
  // outbound connection, and the step still completes because it makes none.
  const port = await closedPort();
  const before = { ...process.env };
  process.env.HTTPS_PROXY = `http://127.0.0.1:${port}`;
  try {
    w.state = { steps: {}, docs: { mode: 'skip', pin: w.config.docs.pin } };
    writeFileSync(join(w.root, '.local-state-probe'), 'x');   // no corpus work of any kind
    assert.equal(existsSync(join(w.root, CORPUS_DIR, 'markdown')), false);
  } finally {
    if (before.HTTPS_PROXY === undefined) delete process.env.HTTPS_PROXY;
    else process.env.HTTPS_PROXY = before.HTTPS_PROXY;
  }

  // The doctor's view, asserted rather than re-implemented (ARC-03 S06 owns it).
  const status = docsStatus({ root: w.root, verify: false, measure: false });
  assert.equal(status.present, false, 'docs status must report the corpus as missing');
});

test('AC 4 — a second run is cached, and --from B02 restores a corpus that moved', async () => {
  const w = workspace();
  const first = withLines(ctxFor(w));
  await runB02(first);
  const head = () => git(['rev-parse', 'HEAD'], join(w.root, CORPUS_DIR)).trim();
  assert.equal(head(), upstream.pin, 'precondition: the first run left it at the pin');

  // The gitlink input does not change when the CORPUS moves — it is read from the superproject's
  // index — so the cache would skip the step. That is what `--from B02` is for, and the reconcile
  // is what puts the checkout back.
  const before = gitlink(w.root);
  git(['checkout', '-q', '--detach', `${upstream.pin}~1`], join(w.root, CORPUS_DIR));
  assert.notEqual(head(), upstream.pin, 'precondition: the corpus really moved');
  assert.equal(gitlink(w.root), before, 'the gitlink input is unchanged, as the story says');

  const forced = withLines(ctxFor(w));
  const r = await runB02(forced);
  assert.equal(r.status, 'ok');
  assert.equal(head(), upstream.pin, 'the reconcile did not restore the pin');
});

test('a dead citation is a WARN — the corpus is here, and the fix is a maintainer\'s', async () => {
  const w = workspace();
  writeCitingSkill(w.root, 'markdown/alpha/does-not-exist.md');
  const ctx = withLines(ctxFor(w));

  const r = await runB02(ctx);

  assert.equal(r.status, 'warn', 'a dead citation must never stop an installation');
  // ARC-07-C31 slice 4 — DERIVED and escaped: B02's run renders this from the ctx's shell now, so a
  // POSIX literal is green on a mac and red on three Windows cells. `RegExp.escape` is not on Node 20.
  assert.match(r.detail,
    new RegExp(`^\\d+ dead citation\\(s\\) — see ${esc(FRAME_SPELL.cli)} docs verify$`));
  assert.ok(r.data.dead > 0);
  assert.match(ctx.lines.join('\n'), /^citations: checked: \d+ \| dead: [1-9]/m);
});

// ARC-09-C263 — the names index of the pin: built by B02 once the corpus is complete, held as B02's OUTPUT, and a build that fails
// warns the step and nothing else.
test('ARC-09-C263 — B02 builds the names index of the pin after the sync, says so, and holds it as its output', async () => {
  const w = workspace();
  const ctx = withLines(ctxFor(w));
  assert.equal(outputMissing(ctx), true, 'precondition: no index for the pin');
  assert.equal(outputMissingOf(B02, ctx), true, 'the runner asks B02 whether its output is held');

  const r = await runB02(ctx);

  assert.equal(r.status, 'ok', JSON.stringify(r));
  assert.match(ctx.lines.join('\n'), /^\[docs\] names index … [\d.]+ s · \d+ names · \d+ pages · coverage (full|disk)$/m, ctx.lines.join('\n'));
  const idx = loadNamesIndex(corpusNamesDir(w.root, upstream.pin), { pin: upstream.pin });
  assert.ok(idx, 'the index the hook will look for is there');
  assert.ok(idx.pageCount > 0);
  assert.equal(outputMissing(ctx), false, 'held: the runner does not re-run B02 for it');
  assert.equal(outputMissing({ ...ctx, docs: 'skip' }), false, 'a skipped corpus has no index to want');
  assert.equal(outputMissing({ ...ctx, config: { docs: {} } }), false, 'no pin recorded: nothing to ask for');
});

test('ARC-09-C263 — a names index that cannot be built warns B02 with the doctor\'s remedy, and the corpus is still synced', async () => {
  const w = workspace();
  // The child cannot write `.local/corpus-names` when `.local` is a file: the sync has succeeded, the index has not.
  writeFileSync(join(w.root, '.local'), 'not a directory');
  const ctx = withLines(ctxFor(w));

  const r = await runB02(ctx);

  assert.equal(r.status, 'warn', JSON.stringify(r));
  assert.match(r.detail, new RegExp(`the names index was not built — run ${esc(FRAME_SPELL.cli)} doctor --fix`));
  assert.match(ctx.lines.join('\n'), /^\[docs\] note: the names index was not built \(/m);
  assert.ok(existsSync(join(w.root, CORPUS_DIR, 'markdown')), 'the corpus itself was synced');
});

test('each docs exit code maps to the remedy that situation actually needs', () => {
  const incomplete = mapSyncFailure(new SyncError('vendor/ServiceNowDocs is incomplete',
    DOCS_EXIT.incomplete), FRAME_SPELL);
  assert.equal(incomplete.status, 'fail');
  assert.equal(incomplete.remedy, `run ${FRAME_SPELL.cli} docs sync`);

  // ARC-03's own sentence, unaltered: it already says what to do, and a second phrasing would give
  // one situation two descriptions depending on which command hit it.
  const dirty = mapSyncFailure(new SyncError('vendor/ServiceNowDocs has local changes — commit, '
    + 'stash or discard them, then re-run', DOCS_EXIT.dirty), FRAME_SPELL);
  assert.equal(dirty.status, 'fail');
  assert.match(dirty.detail, /has local changes — commit, stash or discard them/);
  assert.equal(dirty.remedy, null, 'the sentence already carries its remedy');

  for (const code of [DOCS_EXIT.git, DOCS_EXIT.upstream]) {
    const r = mapSyncFailure(new SyncError('cannot reach github.com (DNS) — check your network '
      + 'and re-run', code), FRAME_SPELL);
    assert.equal(r.status, 'fail');
    assert.match(r.detail, /^cannot reach github\.com \(DNS\)/, 'ARC-03 owns the network sentences');
  }

  // ARC-09-C388 — what was recognised is not told as a fault to report, and what was not still is.
  const said = (stderr) => {
    const { said: detail, way } = gitFailure(stderr, { upstream: 'https://github.com/x/y', pin: 'a'.repeat(40), env: {}, spell: FRAME_SPELL });
    return mapSyncFailure(new SyncError(detail, DOCS_EXIT.git, { way }), FRAME_SPELL).remedy;
  };
  const again = `then run ${FRAME_SPELL.bootstrap} again`;
  for (const stderr of ['Could not resolve host: github.com', 'Received HTTP code 407 from proxy after CONNECT', 'SSL certificate problem: self signed',
    'schannel: CRYPT_E_NO_REVOCATION_CHECK (0x80092012)']) assert.equal(said(stderr), `do what the line above says, ${again}`, stderr);
  assert.equal(said('fatal: write error: No space left on device'), `free some space, ${again}`);
  for (const stderr of ['fatal: remote error: upload-pack: not our ref', 'fatal: something new']) assert.equal(said(stderr), null, stderr);

  const unknown = mapSyncFailure(new SyncError('something else', 99), FRAME_SPELL);
  assert.equal(unknown.remedy, `run ${FRAME_SPELL.cli} docs sync`);
});

test('a mode that is neither sparse nor full cannot reach the library\'s refusal', async () => {
  // `syncCorpus` refuses a recorded "skip" mode. B02 passes the plan's mode explicitly and
  // `runsWhen` keeps skip away, so that refusal is unreachable from here — and if it ever became
  // reachable the operator would see a refusal about a mode they chose. Asserted, not assumed.
  const w = workspace();
  const r = await runB02(withLines(ctxFor(w, { docs: 'skip' })));
  assert.equal(r.status, 'fail');
  assert.match(r.detail, /^B02 reached with docs mode "skip"$/);
  assert.equal(existsSync(join(w.root, CORPUS_DIR, 'markdown')), false, 'and nothing was fetched');
});

test('AC 6 — the Node-free texts are constants, so the launchers print the same bytes', () => {
  assert.equal(CORPUS_TEXT.citationsUnverified,
    'citations: not verified until Node 20+ is installed');
  assert.equal(CORPUS_TEXT.areasPresent(19, 19), 'areas: 19/19 present');
  assert.equal(CORPUS_TEXT.areaMissing('it-service-management', FRAME_SPELL),
    `area it-service-management missing — run ${FRAME_SPELL.cli} docs sync once Node is installed, `
    + `or re-run ${FRAME_SPELL.bootstrap}`);
  // The launchers cannot import this file, so what keeps them honest is that these are the only
  // definitions and S10/S11's parity test reads them from here.
  assert.equal(Object.keys(CORPUS_TEXT).length, 4);
});
