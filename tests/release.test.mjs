// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
// ARC-09-S01 — the release script, against a repository that is not this one.
//
// Every case runs on a TEMP git repository built here: three manifests, the CLAUDE.md marker, the
// README head, a changelog, a `vendor/ServiceNowDocs` gitlink matching the config's pin, and a
// `dist/contract.json` whose sha256 the tag must carry. Building it rather than reusing the real
// checkout is what lets the destructive cases run at all — a test that tagged the working repo
// would leave a `v2.0.0` behind that the next preflight would refuse.
//
// The gates are STUBBED through the injected runner. They take minutes and need a network; what
// this file is about is the ORDER and the REFUSALS — that nothing is written before they pass, and
// that each failure produces its exact sentence. One case is not stubbed: a real
// `--dry-run --offline --no-install` against the actual tree, which is the only way to know the
// script runs where it will be run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { parseArgs, release } from '../scripts/release.mjs';
import { allowedCloneTags, cloneTagsIn } from './lib/install-tag.mjs';
import { buildTagMessage, parseTagMessage, tagIsComplete } from '../tools/snowarch/lib/release/tag.mjs';
import { compareVersions, latestFinalTag, latestTag, preflight } from '../scripts/lib/release/preflight.mjs';
import { badgeLine, writeHead, writeInstallTag, writeMarker } from '../scripts/lib/release/writers.mjs';
import { tempDir } from '../tools/snowarch/tests/helpers/temp.mjs';
import { STAGED } from '../scripts/lib/release/writers.mjs';
import { writeGitattributes } from './helpers/gitattributes.mjs';
import { gatePlan, makeGateRunner } from '../scripts/lib/release/gates.mjs';
import { COVERAGE, manifestFromArchive, signManifest } from '../tools/snowarch/lib/licence/manifest.mjs';
import { keyPair, listRepo, productKeys } from '../tools/snowarch/tests/helpers/licence.mjs';
import { stage } from '../scripts/lib/distribution.mjs';
import { initFixtureRepo } from '../tools/snowarch/tests/helpers/fixture-git.mjs';

const REAL_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG = JSON.parse(readFileSync(join(REAL_ROOT, 'engine.config.json'), 'utf8'));
const PIN = CONFIG.docs.pin;

const git = (root, args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe' });
const read = (root, p) => readFileSync(join(root, p), 'utf8');
const write = (root, p, text) => {
  mkdirSync(dirname(join(root, p)), { recursive: true });
  writeFileSync(join(root, p), text);
};

/** The interactive guides, the Windows and the macOS install guide and then the user guide: each is a page whose data block names the clone tag and carries the release (ARC-09-C285, ARC-09-C300, ARC-09-C306). */
const GUIDE_HTML = ['docs/AI-Architect-Windows-Install-Guide.html', 'docs/AI-Architect-macOS-Install-Guide.html', 'docs/AI-Architect-User-Guide.html'];

/** The contract `build-dist` would produce for a version — the fixture's whole point (C12b). */
const contractFor = (version) => `${JSON.stringify({ schema: 1, version, tools: [] }, null, 2)}\n`;

/** A checkout the release script would accept: clean, on `main`, pinned, with a contract. */
function fixture(t, { version = '2.0.0-dev', contract = null } = {}) {
  // ARC-09-C12b: the contract EMBEDS the version, exactly as the real one does — `build-dist` bakes
  // it in from `packages/snowarch/package.json`. A fixture whose contract was a constant could not
  // see the defect this story exists for: a release rewrites the version, the committed contract
  // goes stale, and the release commit fails its own `dist ok` gate on its own pull request.
  contract = contract ?? contractFor(version);
  const root = tempDir('snowarch-release-', t);
  const manifest = (name) => `${JSON.stringify({ name, version, private: true }, null, 2)}\n`;

  write(root, 'package.json', `${JSON.stringify({
    name: 'fixture', version, private: true, workspaces: ['packages/snowarch', 'tools/snowarch'],
  }, null, 2)}\n`);
  write(root, 'package-lock.json', `${JSON.stringify({ name: 'fixture', version, lockfileVersion: 3 }, null, 2)}\n`);
  write(root, 'packages/snowarch/package.json', manifest('@fixture/snowarch'));
  write(root, 'tools/snowarch/package.json', manifest('@fixture/tools'));
  write(root, 'CLAUDE.md', `# Fixture\n\n**Version:** ${version} — the version of record is the root package.json; this line is written by scripts/release.mjs.\n\nBody.\n`);
  write(root, 'docs/README-head.md', `# Fixture\n\n**v${version}** · Apache-2.0 · Claude Code ≥ ${CONFIG.floors.claudeCode}\n\nA description.\n`);
  // ARC-09-C60 — the two user pages carry the pinned clone command the release rewrites. A
  // fixture without them would make `applyWrites` fail on a missing file, which is the writer
  // doing its job; the tree it models has these pages.
  // ARC-09-C300 — the macOS guide joins them: one clone line and no "release tag v…" sentence, as the real page has it.
  for (const page of ['docs/INSTALL.md', 'docs/MIGRATION.md', 'docs/INSTALL-WINDOWS.md', 'docs/INSTALL-MACOS.md']) {
    write(root, page, `# Fixture page\n\n\`\`\`sh\ngit clone --branch v${version} `
      + `https://github.com/farstic/ai-servicenow-architect.git\n\`\`\`\n`);
  }
  // ARC-09-C285, ARC-09-C300, ARC-09-C306 — the interactive guides, the two install guides and the user guide: the same clone line, and the release field of the data block.
  for (const page of GUIDE_HTML) {
    write(root, page, `<!DOCTYPE html>\n<script type="application/json" id="guide-data">\n{\n "release": "v${version}",\n `
      + `"clone": "git clone --branch v${version} https://github.com/farstic/ai-servicenow-architect.git"\n}\n</script>\n`);
  }
  write(root, 'docs/CHANGELOG.md', '# Changelog\n\n## Unreleased\n\n- something\n');
  write(root, 'engine.config.json', `${JSON.stringify(CONFIG, null, 2)}\n`);
  write(root, 'packages/snowarch/dist/contract.json', contract);
  // ARC-09-C12: the repository's own line-ending rules, or a CRLF-default checkout restores
  // different bytes than this fixture wrote and the rollback's byte-equality assertions fail on
  // Windows alone. Copied from the tracked file so it cannot drift.
  writeGitattributes(root);
  write(root, 'packages/contract/required-tools.json', `${JSON.stringify({
    contractSha256: createHash('sha256').update(contract).digest('hex'), tools: [],
  }, null, 2)}\n`);
  // The corpus: a REAL inner repository, and a gitlink in the index that matches the pin.
  // `update-index --cacheinfo` is how a submodule entry is made without a submodule — but the
  // working tree has to hold something git can describe, or `git status` in the outer repository
  // fails with "not a git repository" and every question about cleanliness goes unanswered.
  mkdirSync(join(root, 'vendor/ServiceNowDocs'), { recursive: true });
  initFixtureRepo((args) => git(join(root, 'vendor/ServiceNowDocs'), args), join(root, 'vendor/ServiceNowDocs'), ['-q', '-b', 'main']);

  initFixtureRepo((args) => git(root, args), root, ['-q', '-b', 'main']);
  git(root, ['config', 'user.email', 'fixture@example.com']);
  git(root, ['config', 'user.name', 'fixture']);
  git(root, ['add', '.gitattributes', 'package.json', 'package-lock.json', 'packages', 'tools',
    'CLAUDE.md', 'docs', 'engine.config.json']);
  git(root, ['update-index', '--add', '--cacheinfo', `160000,${PIN},vendor/ServiceNowDocs`]);
  git(root, ['commit', '-qm', 'fixture']);
  return root;
}

/** The default stub: every gate passes, npm/gen/test are no-ops that write what they must. */
function runner(root, { fail = null, code = 1, skip = 0, gen = false } = {}) {
  const calls = [];
  // `skip` lets the first N matching calls through (ARC-09-C12b). The contract gate runs TWICE in
  // a release — once before the writes and once after — so a matcher that failed the first
  // occurrence would stop the run at the pre-write gate and never exercise the post-write path,
  // which is the path the rehearsal broke on.
  let seen = 0;
  return {
    calls,
    run: (args) => {
      calls.push(args.join(' '));
      const name = args.join(' ');
      if (fail && name.includes(fail)) {
        seen += 1;
        if (seen > skip) return code;
      }
      // `npm version` really does rewrite the manifests, so the stub does the same thing: a test
      // whose npm wrote nothing would assert about a tree the real command never produces.
      if (args[0] === 'npm' && args[1] === 'version') {
        const v = args[2];
        for (const p of ['package.json', 'package-lock.json', 'packages/snowarch/package.json',
          'tools/snowarch/package.json']) {
          const json = JSON.parse(read(root, p));
          json.version = v;
          write(root, p, `${JSON.stringify(json, null, 2)}\n`);
        }
        return 0;
      }
      // `gen-readme` renders the head into README.md — the fixture's version of the generator.
      if (name.includes('gen-readme') || name === 'npm run gen') {
        write(root, 'README.md', read(root, 'docs/README-head.md'));
        // ARC-09-C12c: a generator that rewrites a file NO hand list knows about — the shape of
        // the three the rehearsal left behind, whose headers carry the contract sha.
        if (gen && name === 'npm run gen') {
          write(root, 'docs/TROUBLESHOOTING.md', '# Troubleshooting\n\n<!-- GENERATED sha256 new -->\n');
        }
        return 0;
      }
      // ARC-09-C12b. `build-dist` BAKES THE VERSION into the contract, so the stub does too: a
      // stub that returned 0 and wrote nothing would make every assertion below pass on a tree the
      // real command never produces — which is precisely the shape of the defect being fixed.
      if (name.includes('build-dist')) {
        const v = JSON.parse(read(root, 'packages/snowarch/package.json')).version;
        write(root, 'packages/snowarch/dist/contract.json', contractFor(v));
        return 0;
      }
      // `pin.mjs --yes` records the sha of whatever `dist/contract.json` now is.
      if (name.includes('pin.mjs')) {
        const sha = createHash('sha256')
          .update(read(root, 'packages/snowarch/dist/contract.json')).digest('hex');
        const pin = JSON.parse(read(root, 'packages/contract/required-tools.json'));
        write(root, 'packages/contract/required-tools.json',
          `${JSON.stringify({ ...pin, contractSha256: sha }, null, 2)}\n`);
        return 0;
      }
      return 0;
    },
  };
}

const capture = () => { const lines = []; return { stream: { write: (s) => lines.push(s) }, text: () => lines.join('') }; };

async function run(root, argv, { ask = null, fail = null, skip = 0, gen = false, unstage = [], keys = null } = {}) {
  const out = capture();
  const err = capture();
  const r = runner(root, { fail, skip, gen });
  /*
   * ARC-09-C71 — `platform` IS PINNED, and a Windows cell is what asked for it.
   *
   * `gatePlan` names `npm` the way the platform spells it (ARC-09-C70), so on Windows the gates arrive
   * as `npm.cmd run lint`. The stub above matches by `args.join(' ').includes(fail)` and rewrites the
   * manifests when `args[0] === 'npm'` — so on the three Windows cells a `fail: 'npm run lint'` matched
   * NOTHING: the gate passed, the release continued, and the case read `expected 1, actual 0`. The same
   * silence hit `npm test` twice and the manifest rewrite once.
   *
   * These cases are about the release's ORDERING and its writes, not about how a child is spawned, so
   * they pin one platform and stay identical on every machine. The platform-shaped call has cases of its
   * own — `C70 — the gate plan names npm the way the platform spells it` and the `makeGateRunner` cases
   * below — which is the division rule 1 asks for: derive from the same source, or say which platform you
   * are asserting. A matcher that has to know the host is a matcher that asserts different things on
   * different machines.
   */
  const code = await release({ argv, root, out: out.stream, err: err.stream, ask, run: r.run,
    platform: 'linux',
    ...(unstage.length ? { staged: STAGED.filter((f) => !unstage.includes(f)) } : {}),
    ...(keys ? { keys } : {}),
    now: () => new Date('2026-09-11T00:00:00Z') });
  return { code, out: out.text(), err: err.text(), calls: r.calls };
}

// ── the tag message: built and parsed by the same module, asserted as a round trip ──────────────

test('buildTagMessage produces the six lines the story fixes, in order', () => {
  const message = buildTagMessage({ version: '2.0.0', contract: 'a'.repeat(64), docsPin: 'b'.repeat(40),
    floors: CONFIG.floors });
  assert.deepEqual(message.split('\n').slice(0, 7), [
    'snowarch v2.0.0',
    '',
    `contract: ${'a'.repeat(64)}`,
    `docs-pin: ${'b'.repeat(40)}`,
    `claude-floor: ${CONFIG.floors.claudeCode}`,
    `node-floor: ${CONFIG.floors.node}`,
    `git-floor: ${CONFIG.floors.git}`,
  ]);
});

test('parseTagMessage round-trips buildTagMessage, and reads it out of a git show page', () => {
  const built = buildTagMessage({ version: '2.1.0', contract: 'c'.repeat(64), docsPin: 'd'.repeat(40),
    floors: CONFIG.floors });
  const parsed = parseTagMessage(built);
  assert.equal(parsed.version, '2.1.0');
  assert.equal(parsed.contract, 'c'.repeat(64));
  assert.equal(parsed.docsPin, 'd'.repeat(40));
  assert.deepEqual(parsed.floors, CONFIG.floors);
  assert.ok(tagIsComplete(parsed));

  // What `git show v2.1.0` actually prints — the message wrapped in a page. S03/S04/S07 read it
  // from here, so the parser has to survive the wrapper.
  const page = `tag v2.1.0\nTagger: someone <someone@example.com>\nDate:   Thu Sep 11 00:00:00 2026\n\n${built}\ncommit abc123\n`;
  assert.deepEqual(parseTagMessage(page), parsed);
});

test('a malformed field is refused at build time, not discovered by a reader a year later', () => {
  const base = { version: '2.0.0', contract: 'a'.repeat(64), docsPin: 'b'.repeat(40), floors: CONFIG.floors };
  assert.throws(() => buildTagMessage({ ...base, contract: 'short' }), /not a sha256/);
  assert.throws(() => buildTagMessage({ ...base, docsPin: 'abc' }), /not a 40-hex gitlink/);
  assert.throws(() => buildTagMessage({ ...base, floors: { node: '20.0.0', git: '2.34.1' } }), /floors\.claudeCode/);
  assert.equal(parseTagMessage('not a tag'), null);
  assert.equal(tagIsComplete(parseTagMessage(`snowarch v2.0.0\n\ncontract: short\n`)), false);
});

test('versions sort the way semver says, prerelease below its release', () => {
  assert.equal(compareVersions('2.0.1', '2.0.0'), 1);
  assert.equal(compareVersions('2.0.0', '2.0.0'), 0);
  assert.equal(compareVersions('1.9.0', '2.0.0'), -1);
  assert.equal(compareVersions('2.0.0-rc.1', '2.0.0'), -1);
  // ARC-09-S12 — every case here was single-digit, which is why a string compare passed it for
  // nine release candidates and then blocked rc.10. The comparator's own file has the full §11
  // table; these stay because this is where a reader of the release path looks.
  assert.equal(compareVersions('9.0.0-rc.10', '9.0.0-rc.9'), 1);
  assert.equal(latestTag(['v9.0.0-rc.9', 'v9.0.0-rc.10']), 'v9.0.0-rc.10');
  assert.equal(latestTag(['v1.9.0', 'v2.0.0', 'v2.0.0-rc.1', 'not-a-tag']), 'v2.0.0');
  assert.equal(latestTag([]), null, 'the 2.0.0 case: no tag is not an error');
});

/**
 * ARC-09-C66 — the changelog's range comes from the newest FINAL tag, and the preflight's does not.
 *
 * THE DEFECT THIS CLOSES, measured on the refused 2.0.7 cut: `latestTag` counts a prerelease, so once
 * `v2.0.7-rc.1` existed the changelog was generated from `rc..HEAD` — empty, because the rc's commit is a
 * CHILD of develop — every group came out empty, and the release's own suite refused the section and rolled
 * back. `rc.1` had passed for the only reason it could: the newest tag was still `v2.0.6` at that moment, so
 * a rehearsal cannot catch this by construction.
 *
 * The two functions answer different questions and both are asserted here, because a fix that made
 * `latestTag` skip prereleases would let a release repeat or precede its own rc.
 */
test('ARC-09-C66 — latestFinalTag ignores a prerelease, and latestTag still counts it', () => {
  assert.equal(latestFinalTag(['v2.0.5', 'v2.0.6', 'v2.0.7-rc.1']), 'v2.0.6');
  assert.equal(latestTag(['v2.0.5', 'v2.0.6', 'v2.0.7-rc.1']), 'v2.0.7-rc.1',
    'the preflight lost its prerelease, so a release could repeat or precede its own rc');

  // A prerelease of a NEWER version does not become the changelog's baseline either.
  assert.equal(latestFinalTag(['v2.0.6', 'v3.0.0-rc.1']), 'v2.0.6');
  // ...and with only prereleases there is no final tag, which is "no previous release" rather than a guess.
  assert.equal(latestFinalTag(['v2.0.7-rc.1', 'v2.0.7-rc.2']), null);
  assert.equal(latestFinalTag([]), null);
  // The same sort rules, so rc.10 above rc.9 is not re-learned here — finals only, ten above nine.
  assert.equal(latestFinalTag(['v2.0.9', 'v2.0.10']), 'v2.0.10');
});

test('ARC-09-C66 — the release hands the changelog the FINAL tag, and preflight carries both', () => {
  // ASSERTED ON THE SOURCE, deliberately. Driving `preflight` here would mean fixturing eight checks — a
  // corpus directory, a config, a branch, a remote — to read one field, and the field is not the behaviour;
  // the WIRING is, and it is what was wrong. The behaviour is proved by the pure functions above and by the
  // end-to-end case below, which writes a real changelog through the real release.
  const preflightSource = readFileSync(join(REAL_ROOT, 'scripts/lib/release/preflight.mjs'), 'utf8');
  assert.match(preflightSource, /return \{ ok: true, branch, latest, latestFinal,/,
    'preflight no longer carries the final tag beside the prerelease-inclusive one');
  assert.match(preflightSource, /compareVersions\(version, latest\.slice\(1\)\)/,
    'the version comparison stopped using the prerelease-inclusive tag — a release could repeat its own rc');

  const release = readFileSync(join(REAL_ROOT, 'scripts/release.mjs'), 'utf8');
  assert.match(release, /const since = pre\.latestFinal;/,
    'release.mjs no longer derives its range from the newest final tag');
  assert.match(release, /from: since,/, 'the changelog is generated from something else again');
  assert.doesNotMatch(release, /from: pre\.latest\b/,
    'the changelog is generated from the prerelease-inclusive tag again — ARC-09-C66');
});

// ── the writers, on text ───────────────────────────────────────────────────────────────────────

test('the writers replace exactly one thing each, and refuse what they cannot place', () => {
  const marker = writeMarker('a\n**Version:** 1.0.0 — words\nb\n', '2.0.0');
  assert.match(marker.text, /^\*\*Version:\*\* 2\.0\.0 — the version of record/m);
  assert.equal(writeMarker('no marker here\n', '2.0.0').ok, false);
  assert.equal(writeMarker('**Version:** 1.0.0 — a\n**Version:** 1.0.0 — b\n', '2.0.0').ok, false);

  const head = writeHead('# T\n\n**v1.0.0** · Apache-2.0\n\nbody\n', '2.0.0');
  assert.match(head.text, /\*\*v2\.0\.0\*\* · /);
  assert.ok(head.text.includes(badgeLine('2.0.0')), 'the badge was not inserted on the first run');
  // Idempotent: a second release replaces the badge rather than adding another.
  const again = writeHead(head.text, '2.1.0');
  assert.equal((again.text.match(/img\.shields\.io/g) ?? []).length, 1);
  assert.ok(again.text.includes(badgeLine('2.1.0')));
  // shields.io eats a single dash; a prerelease has to escape it or the badge reads "version-2.1.0".
  assert.ok(writeHead(head.text, '2.1.0-rc.1').text.includes('version-2.1.0--rc.1-blue'));

  // The changelog is ARC-09-S02's, and `tests/changelog.test.mjs` owns it: it needs a repository,
  // not a string, because the groups come from the commits since the previous tag.
});

// ── the acceptance criteria, on the fixture ────────────────────────────────────────────────────

test('ARC-09-C66 — a prerelease tag does not empty the generated groups', async (t) => {
  // THE CONTROL THE ARCHITECT NAMED, as a case, and stated as the property rather than as a count: the rc's
  // presence must change NOTHING about the generated section. Before the fix the range was `rc..HEAD` —
  // empty, because a rehearsal's tag is HEAD's own commit — so the section came out as the carried notes plus
  // the tag line, the release's own suite refused it, and the first 2.0.7 cut rolled back.
  //
  // Two runs of the same fixture, one with the tag and one without, because "at least one group" would have
  // passed on a fixture whose commits happen to produce one anyway — and this fixture's produce exactly one.
  const groupsAfterRelease = async (withRc) => {
    const root = fixture(t);
    if (withRc) git(root, ['tag', '-a', 'v2.0.0-rc.1', '-m', 'v2.0.0-rc.1']);
    const { code, out } = await run(root, ['2.0.0', '--yes', '--offline', '--no-install']);
    assert.equal(code, 0, out);
    const changelog = readFileSync(join(root, 'docs/CHANGELOG.md'), 'utf8');
    const start = changelog.indexOf('## 2.0.0 ');
    assert.ok(start > 0, `no released section was written:\n${changelog.slice(0, 300)}`);
    const next = changelog.indexOf('\n## ', start + 5);
    const section = changelog.slice(start, next === -1 ? undefined : next);
    return [...section.matchAll(/^### (\w+)/gm)].map((m) => m[1]);
  };

  const withRc = await groupsAfterRelease(true);
  const without = await groupsAfterRelease(false);
  assert.ok(without.length > 0, `the fixture generates no groups at all: ${JSON.stringify(without)}`);
  assert.deepEqual(withRc, without,
    `the rc tag changed the generated section: with ${JSON.stringify(withRc)}, without `
    + `${JSON.stringify(without)} — which is ARC-09-C66, the defect that rolled the first 2.0.7 cut back`);
});

test('AC 1/2 — a green run commits once, tags once, and the tag carries the two shas', async (t) => {
  const root = fixture(t);
  assert.equal(git(root, ['status', '--porcelain']).trim(), '', 'the fixture did not start clean');
  assert.equal(git(root, ['tag', '-l']).trim(), '', 'the fixture already has a tag');

  const { code, out } = await run(root, ['2.0.0', '--yes', '--offline', '--no-install']);
  assert.equal(code, 0, out);

  assert.equal(git(root, ['log', '-1', '--format=%s']).trim(), 'chore(release): v2.0.0');
  assert.equal(git(root, ['tag', '-l', 'v2.0.0']).trim(), 'v2.0.0');

  const message = git(root, ['tag', '-l', '--format=%(contents)', 'v2.0.0']);
  const parsed = parseTagMessage(message);
  assert.ok(tagIsComplete(parsed), message);
  // The two shas, against the fixture's own artefacts rather than against a constant.
  assert.equal(parsed.contract,
    createHash('sha256').update(readFileSync(join(root, 'packages/snowarch/dist/contract.json'))).digest('hex'));
  assert.equal(parsed.docsPin, PIN);
  assert.deepEqual(parsed.floors, CONFIG.floors);

  // Every counter moved, and the tree is clean afterwards.
  for (const p of ['package.json', 'packages/snowarch/package.json', 'tools/snowarch/package.json']) {
    assert.equal(JSON.parse(read(root, p)).version, '2.0.0', p);
  }
  assert.match(read(root, 'CLAUDE.md'), /^\*\*Version:\*\* 2\.0\.0 —/m);
  // ARC-09-C60 — and the clone command a new user is told to run names the version just cut. The
  // fixture seeds these pages at the PRE-release version, so this asserts the release moved them:
  // the literal that went stale by two releases was one nothing rewrote.
  // `(?![-\d.])` and NOT `\b`, for the reason ARC-09-C12a spells it that way: the fixture seeds
  // these pages at `v2.0.0-dev`, and `\b` matches after the `0` in `v2.0.0-dev` too — so the first
  // cut of this assertion passed with the writer neutralised. Caught by running that control.
  for (const page of ['docs/INSTALL.md', 'docs/MIGRATION.md', 'docs/INSTALL-WINDOWS.md', 'docs/INSTALL-MACOS.md', ...GUIDE_HTML]) {
    assert.match(read(root, page), /--branch v2\.0\.0(?![-\d.])/,
      `${page} does not name the version just cut`);
    assert.equal(/--branch v2\.0\.0-dev/.test(read(root, page)), false,
      `${page} still carries the pre-release tag — the writer did not rewrite it`);
  }
  // ARC-09-C285, ARC-09-C300 — and the release each interactive guide names moved with its clone line, not only the line.
  for (const page of GUIDE_HTML) assert.match(read(root, page), /"release": "v2\.0\.0"/, page);
  assert.match(read(root, 'docs/README-head.md'), /\*\*v2\.0\.0\*\* · /);
  assert.match(read(root, 'docs/CHANGELOG.md'), /## 2\.0\.0 — 2026-09-11/);
  assert.equal(git(root, ['status', '--porcelain']).trim(), '', 'the release left the tree dirty');
});

test('AC 3 — a stale dist/ refuses, with no tag and no new commit', async (t) => {
  const root = fixture(t);
  const before = git(root, ['log', '-1', '--format=%H']).trim();
  const out = capture();
  const err = capture();
  const code = await release({
    argv: ['2.0.0', '--yes', '--offline', '--no-install'],
    // ARC-09-C71 — pinned, like the helper: `gatePlan` spells `npm` for the platform, and this case's
    // subject is the dist gate's second half, not how a child is spawned.
    root, out: out.stream, err: err.stream, platform: 'linux',
    run: runner(root).run,
    // The build succeeded and produced something different from what is committed — which is not
    // an exit code, and is the whole reason this gate has a second half.
    git: (args, opts) => (args[0] === 'diff' ? null : execGit(root, args, opts)),
  });
  assert.equal(code, 1);
  assert.equal(err.text().trim(),
    'release: dist/ is stale — run node scripts/build-dist.mjs and commit it in a normal PR, then release');
  assert.equal(git(root, ['tag', '-l']).trim(), '');
  assert.equal(git(root, ['log', '-1', '--format=%H']).trim(), before);
  assert.equal(JSON.parse(read(root, 'package.json')).version, '2.0.0-dev', 'a version was written anyway');
});

test('AC 4 — a failing lint stops before any write, and names the gate and the code', async (t) => {
  const root = fixture(t);
  const { code, err } = await run(root, ['2.0.0', '--yes', '--offline', '--no-install'],
    { fail: 'npm run lint' });
  assert.equal(code, 1);
  assert.equal(err.trim(), 'release: gate failed: lint (exit 1) — nothing was written');
  assert.equal(git(root, ['status', '--porcelain']).trim(), '', 'a file was modified before the gates passed');
  assert.equal(git(root, ['tag', '-l']).trim(), '');
});

test('AC 5 — an untracked file is not clean, and the message shows the porcelain line', async (t) => {
  const root = fixture(t);
  write(root, 'notes.txt', 'scratch\n');
  const { code, err } = await run(root, ['2.0.0', '--yes', '--offline', '--no-install']);
  assert.equal(code, 2);
  assert.match(err, /^release: working tree not clean:\n\?\? notes\.txt\nCommit or stash first — nothing was written$/m);
});

test('AC 6 — --dry-run prints the tag message verbatim and writes nothing', async (t) => {
  const root = fixture(t);
  const { code, out } = await run(root, ['2.0.0', '--dry-run', '--offline', '--no-install']);
  assert.equal(code, 0);
  const expected = buildTagMessage({
    version: '2.0.0',
    contract: createHash('sha256').update(readFileSync(join(root, 'packages/snowarch/dist/contract.json'))).digest('hex'),
    docsPin: PIN,
    floors: CONFIG.floors,
  });
  assert.ok(out.includes(expected), `the tag message is not in the output:\n${out}`);
  assert.match(out, /release: --dry-run — nothing was written/);
  assert.equal(git(root, ['status', '--porcelain']).trim(), '');
  assert.equal(git(root, ['tag', '-l']).trim(), '');
});

test('ARC-09-S12 — rc.10 is cut while rc.9 is the latest tag', async (t) => {
  // THE MEASUREMENT THAT FOUND THE DEFECT, as a test. `rehearse.sh 2.0.0-rc.10` stopped at step 1
  // with `release: 2.0.0-rc.10 is not greater than the latest tag v2.0.0-rc.9`, and nothing about
  // the release path was wrong except the order two versions sort in.
  //
  // Driven through `release` rather than through `compareVersions` on purpose: the unit assertion
  // above proves the comparator, and this proves the CHECK USES IT. Those are different claims, and
  // the defect lived in the second one for both copies.
  const root = fixture(t);
  git(root, ['tag', '-a', 'v9.0.0-rc.9', '-m', 'snowarch v9.0.0-rc.9']);
  const { code, err, out } = await run(root,
    ['9.0.0-rc.10', '--yes', '--offline', '--no-install', '--allow-prerelease', '--dry-run']);
  assert.equal(code, 0, `rc.10 was refused: ${err.trim()}`);
  assert.doesNotMatch(`${out}${err}`, /is not greater than/,
    'the ordering check still refuses rc.10 after rc.9');
  // The opposite direction still holds — this must not have become "everything is greater".
  const back = await run(root,
    ['9.0.0-rc.2', '--yes', '--offline', '--no-install', '--allow-prerelease', '--dry-run']);
  assert.equal(back.code, 2);
  assert.equal(back.err.trim(), 'release: 9.0.0-rc.2 is not greater than the latest tag v9.0.0-rc.9');
});

test('AC 7 — a version below the latest tag is refused, naming both', async (t) => {
  const root = fixture(t);
  git(root, ['tag', '-a', 'v2.0.0', '-m', 'snowarch v2.0.0']);
  const { code, err } = await run(root, ['1.9.0', '--yes', '--offline', '--no-install']);
  assert.equal(code, 2);
  assert.equal(err.trim(), 'release: 1.9.0 is not greater than the latest tag v2.0.0');
  // ...and the same name twice is refused before that, by check 2.
  const second = await run(root, ['2.0.0', '--yes', '--offline', '--no-install']);
  assert.equal(second.code, 2);
  assert.equal(second.err.trim(), 'release: tag v2.0.0 already exists');
});

test('AC 9 — answering n changes nothing, and exits 0', async (t) => {
  const root = fixture(t);
  const { code, out } = await run(root, ['2.0.0', '--offline', '--no-install'],
    { ask: async () => 'n' });
  assert.equal(code, 0);
  assert.match(out, /Proceed\? \[Y\/n\]/);
  assert.match(out, /release: nothing changed/);
  assert.equal(git(root, ['status', '--porcelain']).trim(), '');
  assert.equal(git(root, ['tag', '-l']).trim(), '');

  // And a closed stdin is a no, not a yes — the case a prompt gets wrong exactly once.
  const closed = await run(root, ['2.0.0', '--offline', '--no-install'], { ask: async () => null });
  assert.equal(closed.code, 0);
  assert.match(closed.out, /release: nothing changed/);
  assert.equal(git(root, ['tag', '-l']).trim(), '');
});

test('Enter is yes — the default in [Y/n] is the one the brackets promise', async (t) => {
  const root = fixture(t);
  const { code } = await run(root, ['2.0.0', '--offline', '--no-install'], { ask: async () => '' });
  assert.equal(code, 0);
  assert.equal(git(root, ['tag', '-l', 'v2.0.0']).trim(), 'v2.0.0');
});

test('the release branch flow commits and does NOT tag — the tag comes after the merge', async (t) => {
  const root = fixture(t);
  git(root, ['checkout', '-qb', 'release/v2.0.0']);
  assert.equal(git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).trim(), 'release/v2.0.0',
    'the fixture did not move off main — the branch case would then be testing main');
  const { code, out } = await run(root,
    ['2.0.0', '--yes', '--offline', '--no-install', '--allow-branch', 'release/v2.0.0']);
  assert.equal(code, 0);
  assert.equal(git(root, ['log', '-1', '--format=%s']).trim(), 'chore(release): v2.0.0');
  assert.equal(git(root, ['tag', '-l']).trim(), '', 'a release branch must not carry the tag');
  assert.match(out, /open a pull request to main, then run --tag-only there/);

  // ...and --tag-only on the merged tree makes the tag, verifying the tree carries the version.
  const tagOnly = await run(root, ['2.0.0', '--tag-only', '--offline', '--allow-branch', 'release/v2.0.0']);
  assert.equal(tagOnly.code, 0, tagOnly.err);
  assert.equal(git(root, ['tag', '-l', 'v2.0.0']).trim(), 'v2.0.0');
});

test('--tag-only refuses a tree that does not carry the version', async (t) => {
  const root = fixture(t);
  const { code, err } = await run(root, ['2.0.0', '--tag-only', '--offline']);
  assert.equal(code, 2);
  assert.match(err, /--tag-only, but the tree carries 2\.0\.0-dev, not 2\.0\.0/);
  assert.equal(git(root, ['tag', '-l']).trim(), '');
});

test('a pin that disagrees with the artefact refuses before anything runs', async (t) => {
  const root = fixture(t);
  const pin = JSON.parse(read(root, 'packages/contract/required-tools.json'));
  pin.contractSha256 = 'f'.repeat(64);
  write(root, 'packages/contract/required-tools.json', `${JSON.stringify(pin, null, 2)}\n`);
  git(root, ['add', 'packages/contract/required-tools.json']);
  git(root, ['commit', '-qm', 'drift']);

  const { code, err } = await run(root, ['2.0.0', '--yes', '--offline', '--no-install']);
  assert.equal(code, 2);
  assert.match(err, /the pin says ffffffffffff… and dist\/contract\.json is/);
});

// ── the integration case: the real script, on the real tree ─────────────────────────────────────

/**
 * ARC-09-C276 — the window between a final's release commit and its tag, from two facts that git holds: the tree's own
 * version is a final (no hyphen), and no tag v<version> exists. Neither is a copy of the rule that matters here. In that
 * window the highest final TAG is still the previous release, `packages/snowarch/src` has changed since it, and the cut
 * has just moved the server changelog's Unreleased block into the new version, so a dry run for another version is
 * refused by preflight check 5b (ARC-09-C206), and is right to be.
 */
const inReleaseWindow = (root) => {
  const { version } = JSON.parse(read(root, 'package.json'));
  return !version.includes('-') && git(root, ['tag', '-l', `v${version}`]).trim() === '';
};

/** C206's own refusal, for the version the dry run asks for (99.0.0 has no section of its own, in any tree). */
const C206_REFUSAL = /^release: packages\/snowarch\/src changed since v\d+\.\d+\.\d+, and packages\/snowarch\/CHANGELOG\.md has no 99\.0\.0 section/m;

/**
 * ARC-09-C276 — the real script's dry run, driven against ONE tree and asserted. `root` is this repository for the
 * integration case below, and a temporary repository for the cases that put a tree in a state this repository passes
 * through only now and then (see `windowTree`). Outside the window the answer is exit 0 and the tag message, as ever,
 * which is also what keeps this a developer-side guard for C206: a change under packages/snowarch/src with nothing
 * written for it fails here. Inside the window exactly two answers are right: exit 0, or exit 2 with C206's text and
 * nothing written. Any other refusal fails. It returns what happened, so a case can assert which one it was.
 */
async function dryRunOnTree(root) {
  const window = inReleaseWindow(root);
  const before = execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' });
  const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'],
    { cwd: root, encoding: 'utf8' }).trim();
  const out = capture();
  const err = capture();
  // `--no-install` and `--offline`: no network and no `npm ci` inside a test, ever. The gates are
  // still the REAL ones — this is the case that would catch a script that cannot run here at all.
  const code = await release({
    argv: ['99.0.0', '--dry-run', '--offline', '--no-install', '--allow-branch', branch],
    // ARC-09-C71 — pinned too, and deliberately NOT left as "the one that uses the host": nothing is
    // spawned here (`run: () => 0`) and nothing this asserts — the tag message, the contract sha, the
    // pin, the clean tree — is platform-shaped. One rule for all four call sites beats one exception
    // that a later edit has to remember.
    root, out: out.stream, err: err.stream, platform: 'linux',
    // The gates are stubbed to pass: running lint and the whole suite from inside the suite would
    // be a recursion, not a test. What is real here is everything else — the preflight against
    // this repository, the contract sha of the committed artefact, the pin, the gitlink.
    run: () => 0,
    git: null,
  });

  if (before.trim() !== '') {
    assert.equal(code, 2, 'a dirty checkout must refuse');
    assert.match(err.text(), /release: working tree not clean:/);
    return { code, window };
  }
  if (window && code === 2) {
    // The window's one right refusal: C206's own text, and nothing written.
    assert.match(err.text(), C206_REFUSAL, `${out.text()}${err.text()}`);
    assert.match(err.text(), /nothing was written/);
    assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }), before);
    return { code, window };
  }
  assert.equal(code, 0, `${out.text()}${err.text()}`);
  const parsed = parseTagMessage(out.text());
  assert.ok(tagIsComplete(parsed), out.text());
  assert.equal(parsed.contract, createHash('sha256')
    .update(readFileSync(join(root, 'packages/snowarch/dist/contract.json'))).digest('hex'));
  assert.equal(parsed.docsPin, PIN);
  assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }), before);
  return { code, window };
}

test('a real --dry-run on this checkout prints this checkout\'s tag message and writes nothing', async (t) => {
  // PRECONDITION, stated rather than assumed: gate 6 is `docs verify`, which needs the corpus, and
  // a checkout without the submodule cannot run the real gates at all.
  //
  // This used to pass on a runner with no submodule, and for a bad reason (ARC-09-C2): the doctor's
  // `--fix` fixtures were syncing a corpus into the live checkout through a symlink, so whichever
  // test ran first left one behind for this one to find. With that writer gone, a cell without the
  // corpus says so and skips — the `release-dryrun` job syncs one and is where this claim is
  // actually proved on three OSes.
  if (!existsSync(join(REAL_ROOT, 'vendor', 'ServiceNowDocs', 'markdown'))) {
    return t.skip('no docs corpus in this checkout — release-dryrun covers this on three OSes');
  }
  await dryRunOnTree(REAL_ROOT);
});

// ── ARC-09-C276 — between a final's release commit and its tag ─────────────────────────────────────

/**
 * The tree a final's release commit leaves behind BEFORE its tag exists: a final version in every manifest, the
 * previous final's tag (v2.0.0) on an earlier commit, a change under packages/snowarch/src since that tag, and a
 * server changelog whose Unreleased block the cut has already renamed into `## 2.0.1`, so that Unreleased is empty.
 * Every clone of the real repository passes through this state once per final, between the release commit and its tag.
 */
function windowTree(t, { tagged = false } = {}) {
  const root = fixture(t, { version: '2.0.1' });
  git(root, ['tag', '-a', 'v2.0.0', '-m', 'snowarch v2.0.0']);
  write(root, 'packages/snowarch/src/server.ts', 'export const changed = true;\n');
  write(root, 'packages/snowarch/CHANGELOG.md',
    '# Changelog\n\n## Unreleased\n\n## 2.0.1 — 2026-09-11\n\n**The server did a thing it did not do before.** It does it.\n');
  git(root, ['add', 'packages']);
  git(root, ['commit', '-qm', 'chore(release): v2.0.1']);
  if (tagged) git(root, ['tag', '-a', 'v2.0.1', '-m', 'snowarch v2.0.1']);
  return root;
}

test('ARC-09-C276 — the dry-run check holds on a final\'s release commit before its tag (W1)', async (t) => {
  const { code, window } = await dryRunOnTree(windowTree(t));
  assert.equal(window, true, 'a final version and no tag of its own: this tree is in the window');
  assert.equal(code, 2, 'and the answer there is C206\'s refusal, so the case really took the refusal path');
});

test('ARC-09-C276 — and on the same tree once the tag exists (W2, the control)', async (t) => {
  const { code, window } = await dryRunOnTree(windowTree(t, { tagged: true }));
  assert.equal(window, false, 'the tag exists: the window is closed');
  assert.equal(code, 0, 'and the dry run passes, as it does on this repository whenever the window is closed');
});

test('ARC-09-C276 — outside the window the same refusal still fails the check, so C206 stays guarded (W3)', async (t) => {
  // The tag exists, and a later change under packages/snowarch/src has nothing written for it: the case ARC-09-C206
  // exists for, and what this test has always caught on develop when a server change came with no server paragraph.
  const root = windowTree(t, { tagged: true });
  write(root, 'packages/snowarch/src/server.ts', 'export const changed = 2;\n');
  git(root, ['add', 'packages']);
  git(root, ['commit', '-qm', 'a server change with nothing written for it']);
  await assert.rejects(() => dryRunOnTree(root),
    (e) => e.code === 'ERR_ASSERTION' && /packages\/snowarch\/src changed since v2\.0\.1/.test(e.message));
});

/** The default git runner, for the cases that stub only one command. */
function execGit(root, args, { allowFail = false } = {}) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe' });
  } catch {
    return allowFail ? null : '';
  }
}

// ── ARC-09-C12b — the release rebuilds the artefact it is about to tag ─────────────────────────
//
// `dist/contract.json` embeds the package version. Until C12b the release wrote the version and
// stopped: the commit carried a contract that still said `-dev`, its own pull request would have
// failed `dist ok`, and the tag's `contract:` trailer named a file that no longer existed in that
// form. `--dry-run` could not see it — a dry run stops before the writes — so nothing had ever
// exercised the post-write path until the v2.0.0-rc.0 rehearsal did.

test('C12b: the release rebuilds dist, moves the pin, and tags the REBUILT sha', async (t) => {
  const root = fixture(t);
  const { code, out } = await run(root, ['2.0.0', '--yes', '--offline']);
  assert.equal(code, 0, out);

  const contract = read(root, 'packages/snowarch/dist/contract.json');
  // The artefact carries the RELEASED version, not the one the tree started with.
  assert.equal(JSON.parse(contract).version, '2.0.0');
  // `build-dist` on the released tree is a no-op: what was committed is what the source builds.
  assert.equal(contract, contractFor('2.0.0'), 'a second build would differ from what was committed');

  const sha = createHash('sha256').update(contract).digest('hex');
  assert.equal(JSON.parse(read(root, 'packages/contract/required-tools.json')).contractSha256, sha,
    'the pin still names the pre-release contract');

  // And the tag quotes the same sha — the trailer is what `./snowarch version`, `release.yml` and
  // `./snowarch upgrade` all read back.
  const message = git(root, ['tag', '-l', '--format=%(contents)', 'v2.0.0']);
  assert.match(message, new RegExp(`contract: ${sha}`),
    `the tag names a different contract:\n${message}`);
});

test('C12b: the release commit contains the rebuilt artefact and the moved pin', async (t) => {
  const root = fixture(t);
  await run(root, ['2.0.0', '--yes', '--offline']);
  // Nothing left dirty: if `dist/` or the pin were written but not staged, the release commit would
  // be a version bump whose artefact is still uncommitted in the maintainer's tree.
  assert.equal(git(root, ['status', '--porcelain']).trim(), '');
  const files = git(root, ['show', '--name-only', '--format=', 'HEAD']).split('\n').filter(Boolean);
  for (const f of ['packages/snowarch/dist/contract.json', 'packages/contract/required-tools.json']) {
    assert.ok(files.includes(f), `${f} is not in the release commit: ${files.join(', ')}`);
  }
});

test('C12b: a post-write failure rolls back the rebuild and the pin too', async (t) => {
  const root = fixture(t);
  const before = {
    contract: read(root, 'packages/snowarch/dist/contract.json'),
    pin: read(root, 'packages/contract/required-tools.json'),
    manifest: read(root, 'package.json'),
  };
  // The gate that caught the real rehearsal, made to fail here on purpose.
  const { code, err } = await run(root, ['2.0.0', '--yes', '--offline'],
    { fail: 'version-consistency' });
  assert.equal(code, 1);
  assert.match(err, /rolled back, nothing was committed/);

  // BYTE-IDENTICAL, all three. A rollback that restored the manifests and left a rebuilt contract
  // behind would leave the next attempt refusing on a dirty tree the maintainer did not cause.
  assert.equal(read(root, 'packages/snowarch/dist/contract.json'), before.contract);
  assert.equal(read(root, 'packages/contract/required-tools.json'), before.pin);
  assert.equal(read(root, 'package.json'), before.manifest);
  assert.equal(git(root, ['status', '--porcelain']).trim(), '', 'the rollback left the tree dirty');
  assert.equal(git(root, ['tag', '-l']).trim(), '', 'a tag survived a rolled-back release');
});

test('ARC-09-C49 — the whole suite runs after the writes, on the version being committed', async (t) => {
  // THE GAP THAT KILLED rc.10. `npm test` was in the gate plan, and the gate plan runs BEFORE the
  // writes — so it tested a tree whose `package.json` still said `2.0.0-dev`.
  // `version-literals.test.mjs` exists to catch a test that spells the version of record, and its
  // own message says *"a literal here fails on the release commit itself"*. The one tree it was
  // never run against was the release commit. rc.10 was cut locally with every gate green and went
  // red on all three `verify` cells for exactly that check.
  //
  // Asserted as WHAT THE MANIFEST SAID AT THE MOMENT OF EACH CALL, not as call order. Ordering in a
  // list proves the list; this proves the thing the list is for — that the suite saw the version
  // the commit will carry. The stub rewrites the manifests on `npm version` exactly as npm does,
  // which is what makes the question askable at all.
  const root = fixture(t);
  const base = runner(root, {});
  const versionAtTest = [];
  const r = (args) => {
    const code = base.run(args);
    if (args.join(' ') === 'npm test') {
      versionAtTest.push(JSON.parse(read(root, 'package.json')).version);
    }
    return code;
  };
  const out = capture();
  const err = capture();
  /*
   * ARC-09-C71 — `platform` PINNED, and this call is why the row has a second half.
   *
   * It calls `release()` directly rather than through the `run` helper, so it never received the pin the
   * other 42 cases got — and its stub matches `args.join(' ') === 'npm test'`, which on Windows is
   * `npm.cmd test`. The post-write suite therefore counted ONCE instead of twice on all three cells:
   * `npm test ran 1 time(s); it must run before AND after the writes`. Six of the seven were fixed in one
   * line precisely because they shared a helper; this one proves the hole is the DIRECT call, so the case
   * below now asserts every one of them carries a platform.
   */
  const code = await release({ argv: ['2.0.0', '--yes', '--offline'], root, platform: 'linux',
    out: out.stream, err: err.stream, run: r, now: () => new Date('2026-09-11T00:00:00Z') });

  assert.equal(code, 0, `${err.text()}${out.text()}`);
  assert.equal(versionAtTest.length, 2,
    `npm test ran ${versionAtTest.length} time(s); it must run before AND after the writes`);
  assert.equal(versionAtTest[0], '2.0.0-dev', 'the pre-write run should see the old version');
  assert.equal(versionAtTest[1], '2.0.0',
    'the post-write run saw the OLD version — the suite never sees the tree that ships');
  assert.match(out.text(), /post test ok/);
});

test('ARC-09-C49 — a post-write suite failure rolls the release back', async (t) => {
  const root = fixture(t);
  const before = read(root, 'package.json');
  // `skip: 1` lets the PRE-write run pass, so the post-write path is the one exercised — the same
  // reason C12b's contract-gate test skips one.
  const { code, err } = await run(root, ['2.0.0', '--yes', '--offline'],
    { fail: 'npm test', skip: 1 });
  assert.equal(code, 1);
  assert.match(err, /npm test failed after the writes/);
  assert.match(err, /rolled back, nothing was committed/);
  assert.equal(read(root, 'package.json'), before, 'the version write survived a rolled-back release');
  assert.equal(git(root, ['tag', '-l']).trim(), '', 'a tag survived a rolled-back release');
});

test('C12b: the contract gate runs after the writes, and its failure rolls back too', async (t) => {
  const root = fixture(t);
  const { code, err, calls } = await run(root, ['2.0.0', '--yes', '--offline'],
    { fail: 'contract-gate.mjs --skip-build', skip: 1 });   // let the PRE-write gate pass
  assert.equal(code, 1);
  assert.match(err, /the contract gate failed after the writes — rolled back/);
  // It ran AFTER `npm version`, not as part of the pre-write gates — that is the whole point: the
  // pre-write contract gate passed on a tree whose version had not moved yet.
  const versionAt = calls.findIndex((c) => c.startsWith('npm version'));
  const gateAt = calls.lastIndexOf('node scripts/contract-gate.mjs --skip-build');
  assert.ok(versionAt > -1 && gateAt > versionAt, `order: ${calls.join(' | ')}`);
  assert.equal(git(root, ['status', '--porcelain']).trim(), '');
});

// ── ARC-09-C12c — the commit contains everything the writes produced ───────────────────────────

test('C12c: a generated file the hand list never knew is staged by the release', async (t) => {
  const root = fixture(t);
  // A file only the GENERATORS know about — the shape of the three the rehearsal left behind.
  // `STAGED` is derived from `scripts/lib/generators.mjs`, so this arrives without anyone editing
  // a list, and the stub's `npm run gen` writes it the way `gen-governance` writes its targets.
  write(root, 'docs/TROUBLESHOOTING.md', '# Troubleshooting\n\n<!-- GENERATED sha256 old -->\n');
  git(root, ['add', 'docs/TROUBLESHOOTING.md']);
  git(root, ['commit', '-qm', 'fixture: a generated file']);

  const { code, out } = await run(root, ['2.0.0', '--yes', '--offline'], { gen: true });
  assert.equal(code, 0, out);
  const files = git(root, ['show', '--name-only', '--format=', 'HEAD']).split('\n').filter(Boolean);
  assert.ok(files.includes('docs/TROUBLESHOOTING.md'),
    `the generated file is not in the release commit: ${files.join(', ')}`);
  assert.equal(git(root, ['status', '--porcelain']).trim(), '');
});

test('C12c: a release that leaves the tree dirty FAILS, naming the files', async (t) => {
  const root = fixture(t);
  write(root, 'docs/TROUBLESHOOTING.md', '# Troubleshooting\n\n<!-- GENERATED sha256 old -->\n');
  git(root, ['add', 'docs/TROUBLESHOOTING.md']);
  git(root, ['commit', '-qm', 'fixture: a generated file']);

  // The negative control: the same run with that file taken OUT of what gets staged. Without the
  // check, this is a green release that leaves a modified file behind — which is what happened.
  const { code, err } = await run(root, ['2.0.0', '--yes', '--offline'],
    { gen: true, unstage: ['docs/TROUBLESHOOTING.md'] });
  assert.equal(code, 1);
  assert.match(err, /the commit left the tree dirty/);
  assert.match(err, /docs\/TROUBLESHOOTING\.md/);
});

// ── ARC-09-C14 — three states at the remote, not two ──────────────────────────────────────────
//
// `merge-base --is-ancestor origin/<branch> HEAD` fails when the branch is BEHIND and also when
// `origin/<branch>` does not exist — a ref cannot be an ancestor of anything if it is not there. So
// a branch that had never been pushed was reported as "HEAD is behind origin/<branch>", with the
// remedy `git pull --ff-only`, which cannot work on a ref that does not exist. Rehearsal run 3
// stopped there, on a rehearsal branch that was local by design.

/** A fixture with a real `origin`, and a branch that is current, behind, or never pushed. */
function withRemote(t, state) {
  const root = fixture(t);
  // OUTSIDE the working tree, in its own tracked temp directory. Inside it, the bare repository and
  // the second clone are untracked files — so `git status --porcelain` is not empty and the
  // preflight refuses for "working tree not clean" before it ever reaches the remote check. That is
  // the same mistake as ARC-09-C13's leak seen from the other side: where a fixture puts its
  // scaffolding is part of what it is testing.
  const scaffold = tempDir('snowarch-origin-', t);
  const bare = join(scaffold, 'origin.git');
  // `-b main`, and it is not decoration. `git init --bare` points HEAD at whatever
  // `init.defaultBranch` says — `master` on a default installation — so a bare repository whose
  // only branch is `main` has a HEAD naming a branch that does not exist. Cloning THAT leaves the
  // clone on an unborn `master`, and the push below fails with `src refspec main does not match
  // any`. It passed locally, where this machine's git resolves it, and failed on all twelve
  // `test` and `release-dryrun` cells — a fixture that depended on the machine it ran on, which is
  // ARC-08-S05's lesson arriving a third time.
  initFixtureRepo((args) => execFileSync('git', args, { stdio: 'pipe' }), bare, ['-q', '--bare', '-b', 'main']);
  git(root, ['remote', 'add', 'origin', bare]);
  if (state !== 'no-upstream') {
    git(root, ['push', '-q', 'origin', 'main']);
    git(root, ['fetch', '-q', 'origin']);
  }
  if (state === 'behind') {
    // A commit on the remote this checkout does not have: clone, commit, push, and the fixture is
    // now genuinely behind rather than merely told that it is.
    const other = join(scaffold, 'other');
    execFileSync('git', ['clone', '-q', bare, other], { stdio: 'pipe' });
    write(other, 'NOTE.md', 'ahead\n');
    // Asserted, not assumed, and the assertion sits WITHIN TWO LINES of the mutation because that
    // is the rule's window (`tests/precondition-asserts.test.mjs`): a comment between them reads
    // fine and fails the check, which is the right trade — the window is what makes the rule
    // mechanical rather than a matter of opinion.
    git(other, ['config', 'user.email', 'fixture@example.com']);
    git(other, ['config', 'user.name', 'fixture']);
    assert.equal(git(other, ['config', 'user.name']).trim(), 'fixture',
      'the second clone did not take the fixture identity');
    git(other, ['add', 'NOTE.md']);
    git(other, ['commit', '-qm', 'feat(engine): the remote moved']);
    git(other, ['push', '-q', 'origin', 'main']);
  }
  return root;
}

test('C14: a branch that was never pushed says so, and names the two ways out', async (t) => {
  const root = withRemote(t, 'no-upstream');
  const { code, err } = await run(root, ['2.0.1', '--yes']);
  assert.equal(code, 2);
  assert.match(err, /origin\/main does not exist — this branch has never been pushed/);
  // Both remedies, because which one is right depends on what the maintainer is doing.
  assert.match(err, /git push -u origin main/);
  assert.match(err, /--offline/);
  // And NOT the message that sent someone to pull a ref that does not exist.
  assert.equal(/HEAD is behind/.test(err), false, 'it still says "behind"');
});

test('C14: a branch that is genuinely behind still says behind', async (t) => {
  const root = withRemote(t, 'behind');
  const { code, err } = await run(root, ['2.0.1', '--yes']);
  assert.equal(code, 2);
  // The negative control: without it the new branch could swallow the case it was added beside.
  assert.match(err, /HEAD is behind origin\/main — git pull --ff-only first/);
});

test('C14: a branch that is current passes the remote check', async (t) => {
  const root = withRemote(t, 'current');
  // It gets past the remote check and stops later, on something else entirely — which is the point:
  // this assertion is about what it does NOT say.
  const { err } = await run(root, ['2.0.1', '--yes', '--dry-run']);
  assert.equal(/HEAD is behind|does not exist/.test(err), false, err);
});

test('ARC-09-C61 — the install-page guard passes at the shape a release commit HAS', async (t) => {
  // THE CUT THIS GUARD REFUSED. `rehearse.sh 2.0.4` was stopped by
  // `ARC-09-C61 — the pinned clone names the newest release that exists`, with
  // `actual: 'v2.0.4', expected: 'v2.0.3'`, before any tag was created. On the release commit
  // `writeInstallTag` has correctly written `--branch v2.0.4` to the pages, and the newest tag in the
  // clone is still v2.0.3 — `--tag-only` runs AFTER the post-write suite the guard lives in. So the
  // rule "the page names the newest tag that EXISTS" was false at the one shape every release passes
  // through. Nothing was committed: ARC-09-C49's post-write suite refused and rolled back, which is
  // the machinery working exactly as that row intended.
  //
  // TAGGED BEHIND ON PURPOSE. The fixture starts with no tags, and with none the decision DEFERS —
  // so a case that did not tag first would assert nothing about the release shape at all.
  const root = fixture(t);
  git(root, ['tag', '-a', 'v1.9.0', '-m', 'snowarch v1.9.0']);

  const { code, out } = await run(root, ['2.0.0', '--yes', '--offline', '--no-install']);
  assert.equal(code, 0, out);

  // The written tree: version 2.0.0 final, pages naming v2.0.0, newest existing tag v1.9.0 at the
  // moment the suite ran. The guard's own decision, on exactly that input.
  const treeVersion = JSON.parse(read(root, 'package.json')).version;
  assert.equal(treeVersion, '2.0.0', 'the fixture no longer releases a final version');
  const allowed = allowedCloneTags({ tags: ['v1.9.0'], treeVersion });
  assert.deepEqual(allowed, ['v1.9.0', 'v2.0.0'],
    'the release commit\'s own version is not allowed on its pages — this is the refusal');

  for (const page of ['docs/INSTALL.md', 'docs/MIGRATION.md', 'docs/INSTALL-WINDOWS.md', 'docs/INSTALL-MACOS.md', ...GUIDE_HTML]) {
    const named = cloneTagsIn(read(root, page));
    assert.ok(named.length > 0, `${page} names no clone tag after the release wrote it`);
    for (const tag of named) {
      assert.ok(allowed.includes(tag),
        `${page} names ${tag}, which the guard would refuse at the release shape (allowed: ${allowed.join(', ')})`);
    }
    // ...and it really is the version just cut, or this case would pass on a page nothing rewrote.
    //
    // ARC-09-C65 — FOR A FINAL RELEASE ONLY. A prerelease leaves the pages naming the newest FINAL tag,
    // deliberately: `allowedCloneTags` sends a reader of a prerelease tree to the newest final release,
    // never to an rc and never to a tag that does not exist. Asserting the tree's own version here for
    // an rc is what rolled the first rc rehearsal back — the two rules contradicted each other on the
    // one shape no real cut has.
    if (/^\d+\.\d+\.\d+$/.test(treeVersion)) {
      assert.ok(named.includes(`v${treeVersion}`),
        `${page} does not name v${treeVersion} — writeInstallTag did not run on the release commit`);
    }
  }
});

/**
 * ARC-07-W8 — the release writes BOTH spellings of the tag, or neither is trustworthy.
 *
 * `writeInstallTag`'s pattern was `--branch v<x.y.z>`, so the paste-a-prompt path's prose — *"from
 * release tag v2.0.2"* — was invisible to it and to ARC-09-C61's guard. It went stale three releases
 * ago and nothing noticed, on the one path where a reader is asked to paste a sentence into Claude
 * rather than run a command they can see.
 */
test('ARC-07-W8 — writeInstallTag rewrites the prose spelling as well as the clone command', () => {
  const page = [
    'git clone --branch v1.0.0 https://example.invalid/x.git',
    '> Clone the repository into this folder, from release tag v1.0.0.',
    'git clone --branch v1.0.0 https://example.invalid/x.git .',
  ].join('\n');

  const out = writeInstallTag(page, '2.3.4');
  assert.equal(out.ok, true, out.message);
  assert.match(out.text, /--branch v2\.3\.4 https/);
  assert.match(out.text, /from release tag v2\.3\.4\./);
  assert.equal(/v1\.0\.0/.test(out.text), false, 'a v1.0.0 survived the rewrite');
  // BOTH spellings counted, so a page that lost one of them cannot report a full rewrite.
  assert.equal(out.count, 3);
});

test('...and a page with only the prose spelling is still rewritten, not refused', () => {
  // The refusal exists for a page that names NO tag at all (ARC-09-C60). A page that names one only
  // in prose is exactly the case that went stale, so it must be written rather than rejected.
  const out = writeInstallTag('> from release tag v1.0.0.', '2.3.4');
  assert.equal(out.ok, true, out.message);
  assert.match(out.text, /release tag v2\.3\.4/);

  const refused = writeInstallTag('nothing here names a tag', '2.3.4');
  assert.equal(refused.ok, false);
  assert.match(refused.message, /no .*clone command|names no release tag/);
});

test('ARC-09-C63 — a rolled-back release restores what the GENERATORS wrote too', async (t) => {
  // THE REFUSED v2.0.4 CUT. `release.mjs` said "rolled back, nothing was committed" and the tree it
  // left behind carried three modified files — `.claude/rules/00-mode-and-mcp-gate.md`,
  // `docs/TROUBLESHOOTING.md` and `governance/mcp-protocols.md` — the `gen` outputs whose headers
  // embed the new version and contract sha. The version carriers and the changelog were restored;
  // the generated files were not. So "rolled back" was true of the files `release.mjs` writes itself
  // and false of the files its generators write.
  //
  // On a maintainer's checkout that leftover goes into the next commit unnoticed, carrying a
  // release's version into `develop`.
  //
  // WHY C12b's ROLLBACK TEST DID NOT CATCH IT, which is the part worth keeping: that test asserts
  // `git status --porcelain` is empty, and the assertion is real — but it runs WITHOUT `gen: true`,
  // so the fixture's `npm run gen` never writes the extra file, and the assertion had nothing of that
  // shape to be wrong about. The fixture already models the case for the GREEN path (C12c stages it);
  // the refusal path had never been asked.
  const root = fixture(t);
  write(root, 'docs/TROUBLESHOOTING.md', '# Troubleshooting\n\n<!-- GENERATED sha256 old -->\n');
  git(root, ['add', 'docs/TROUBLESHOOTING.md']);
  git(root, ['commit', '-qm', 'fixture: a generated file']);
  const before = read(root, 'docs/TROUBLESHOOTING.md');

  // The same refusal C12b uses, with the generator writing the file only it knows about.
  const { code, err } = await run(root, ['2.0.0', '--yes', '--offline'],
    { fail: 'version-consistency', gen: true });
  assert.equal(code, 1);
  assert.match(err, /rolled back, nothing was committed/);

  // THE SENTENCE HAS TO BE TRUE OF EVERY PATH THE RUN TOUCHED, not only the ones it writes by hand.
  assert.equal(read(root, 'docs/TROUBLESHOOTING.md'), before,
    'the generated file kept the release\'s bytes after a rollback that said nothing was committed');
  assert.equal(git(root, ['status', '--porcelain']).trim(), '',
    'the rollback left the tree dirty — the next commit would carry a release\'s version into develop');
  assert.equal(git(root, ['tag', '-l']).trim(), '', 'a tag survived a rolled-back release');
});

test('ARC-09-C65 — writeInstallTag rewrites a final release and leaves a prerelease alone', () => {
  // THE FIRST rc REHEARSAL SINCE ARC-09-C61 FOUND THIS, and it is a rehearsal-only failure mode: the
  // writer rewrote the pages to name `2.0.6-rc.1` while `allowedCloneTags` — correctly — allowed only
  // the newest FINAL tag, so the release's own post-write suite refused the tree it had just written and
  // rolled back. Every real cut passed, because a final version is the one shape the two rules agree on.
  const page = [
    'git clone -c advice.detachedHead=false --branch v2.0.5 https://example.invalid/x.git',
    'ask Claude: install this from release tag v2.0.5, into this folder',
  ].join('\n');

  // A FINAL VERSION: both grammars rewritten, and the count is the evidence it touched both.
  const fin = writeInstallTag(page, '2.0.6', 'docs/INSTALL.md');
  assert.equal(fin.ok, true, fin.message);
  assert.equal(fin.count, 2, 'a final release must rewrite BOTH the clone flag and the prose');
  assert.match(fin.text, /--branch v2\.0\.6\b/);
  assert.match(fin.text, /release tag v2\.0\.6\b/);
  assert.equal(fin.skipped, undefined, 'a final release is not skipped');

  // A PRERELEASE: the page is returned BYTE-IDENTICAL, and the outcome is reported rather than silent —
  // ARC-09-C60's rule, that a writer reporting success on a page it did not change is how a stale tag
  // ships. Here it did not change it on purpose, and `skipped` is how the caller tells the two apart.
  const pre = writeInstallTag(page, '2.0.6-rc.1', 'docs/INSTALL.md');
  assert.equal(pre.ok, true, pre.message);
  assert.equal(pre.text, page, 'a prerelease must leave the pages byte-identical');
  assert.equal(pre.count, 0);
  assert.equal(pre.skipped, 'prerelease');
  // ...and the tag it leaves behind is one that EXISTS, which is the whole point.
  assert.match(pre.text, /--branch v2\.0\.5\b/);
  assert.doesNotMatch(pre.text, /rc\.1/, 'an rc reached a page a stranger clones from');
});

test('ARC-09-C65 — the two rules agree on an rc tree, which is what the rehearsal needs', async () => {
  // THE SHAPE THAT FAILED, asserted directly rather than through a release run: a prerelease tree whose
  // pages name the newest final tag must be ALLOWED by the same guard that refused it before.
  const { allowedCloneTags: allowed } = await import('./lib/install-tag.mjs');
  const rc = allowed({ tags: ['v2.0.5', 'v2.0.4'], treeVersion: '2.0.6-rc.1' });
  assert.deepEqual(rc, ['v2.0.5'], 'a prerelease tree may only name the newest FINAL release');

  const page = 'git clone --branch v2.0.5 …';
  const written = writeInstallTag(page, '2.0.6-rc.1', 'docs/INSTALL.md');
  for (const tag of written.text.match(/--branch (v[\d.]+(?:-[0-9A-Za-z.]+)?)/g) ?? []) {
    const bare = tag.replace('--branch ', '');
    assert.ok(rc.includes(bare), `the rc tree's page names ${bare}, which the guard allows: ${rc}`);
  }

  // ...and a FINAL tree still allows its own version, so this change moved nothing there.
  assert.deepEqual(allowed({ tags: ['v2.0.5'], treeVersion: '2.0.6' }), ['v2.0.5', 'v2.0.6']);
});

/*
 * ARC-09-C70 — the Windows `release-dryrun` blocker, in the two halves it actually had.
 *
 * `release-dryrun (windows-latest)` failed at 17af0a8 where it passed on develop: `gate dist…` ok, then
 * `release: gate failed: lint (exit 1) — nothing was written` and NOT ONE LINE of lint's own output.
 * Both halves are asserted here, and neither could be asserted before: the runner was a closure inside
 * `release.mjs`, and every case in this file injects `run`, so the one seam that broke was the one seam
 * no case could reach.
 */
test('C70 — the gate plan names npm the way the platform spells it', () => {
  const win = gatePlan({ platform: 'win32', env: {} });
  const mac = gatePlan({ platform: 'darwin', env: {} });

  // THE DEFECT: these argv used to start with the literal `npm`, which worked only because the runner
  // added `shell: true`. C69 removed the shell (DEP0190 with an args array) and a bare `npm` then
  // reached CreateProcess, which appends `.exe` and nothing else.
  for (const name of ['install', 'lint', 'test']) {
    const w = win.find((g) => g.name === name);
    const m = mac.find((g) => g.name === name);
    assert.equal(w.argv[0], 'npm.cmd', `the ${name} gate would not start on Windows`);
    assert.equal(m.argv[0], 'npm', `the ${name} gate must stay bare off Windows`);
  }
  // The gates that are not npm are untouched — `node` is a real executable and needs no spelling.
  assert.equal(win.find((g) => g.name === 'dist').argv[0], 'node');
});

test('C70 — a spawn that never started is reported, not turned into a bare exit code', () => {
  const said = [];
  const err = { write: (x) => said.push(x) };
  const run = makeGateRunner({ root: '/not-read-by-these-cases', platform: 'win32', err,
    // What Node hands back for a command Windows could not find: no status, an `error`, no output.
    spawn: () => ({ status: null, stdout: '', stderr: '', error: new Error('spawn npm ENOENT') }) });

  const code = run(['npm', 'run', 'lint']);
  assert.equal(code, 1, 'a failed spawn still has to fail the gate');
  assert.match(said.join(''), /could not be started: spawn npm ENOENT/,
    'this is the line whose absence sent a reader to lint instead of to the spawn');
});

test('C70 — a failing gate\'s own output reaches the log, and a silent one says it was silent', () => {
  const said = [];
  const err = { write: (x) => said.push(x) };
  const withOutput = makeGateRunner({ root: '/not-read-by-these-cases', platform: 'linux', err,
    spawn: () => ({ status: 1, stdout: 'lint: 3 problems\n', stderr: 'at file.mjs:9\n' }) });
  assert.equal(withOutput(['npm', 'run', 'lint']), 1);
  const printed = said.join('');
  assert.match(printed, /lint: 3 problems/, 'the gate refused and showed nothing of what it refused on');
  assert.match(printed, /at file\.mjs:9/, 'stderr is part of what a reader needs, not an extra');
  assert.doesNotMatch(printed, /printed nothing/, 'it printed plenty');

  // The rarer silence, named so it does not read like the one above.
  const quiet = [];
  const mute = makeGateRunner({ root: '/not-read-by-these-cases', platform: 'linux', err: { write: (x) => quiet.push(x) },
    spawn: () => ({ status: 2, stdout: '', stderr: '' }) });
  assert.equal(mute(['npm', 'test']), 2);
  assert.match(quiet.join(''), /npm exited 2 and printed nothing/);
});

test('C70 — a passing gate is not silenced by the capture', () => {
  const said = [];
  const run = makeGateRunner({ root: '/not-read-by-these-cases', platform: 'linux', err: { write: (x) => said.push(x) },
    spawn: () => ({ status: 0, stdout: 'up to date\n', stderr: '' }) });
  assert.equal(run(['npm', 'ci']), 0);
  // Capturing replaced `stdio: 'inherit'`, so a passing gate's log has to be written through rather
  // than swallowed — it arrives at once instead of streaming, which for a CI log is the same thing.
  assert.match(said.join(''), /up to date/);
});

// ── ARC-09-C139 — a failing gate's output reaches the log before the release exits ─────────────────────────────

/**
 * ARC-09-C139 (C129's defect, built). `makeGateRunner` writes a gate's whole captured output to stderr in one write, and
 * the script then exited with `process.exit`. On POSIX, stderr to a pipe is written asynchronously, so the unflushed
 * tail was dropped: CI's release dry run on #437 stopped 101,650 bytes into the test gate's output, at
 * "# Subtest: criterion 7 — ", with no `not ok` and no "release: gate failed" line. A file or a terminal is written
 * synchronously, which is why a run by hand never showed it.
 *
 * The case runs the SCRIPT'S OWN EXIT, `main()`, in a child whose stderr is a real pipe. The real gate runner is used,
 * with only its spawn replaced: the test gate prints 2 MB and a planted `not ok`, and fails.
 */
test('ARC-09-C139 — under a pipe, a failing gate\'s whole output reaches the log, and the gate-failed line is last', (t) => {
  const root = fixture(t);
  const child = join(tempDir('snowarch-c139-', t), 'child.mjs');
  const url = (rel) => JSON.stringify(pathToFileURL(join(REAL_ROOT, rel)).href);
  writeFileSync(child, [
    `import { main } from ${url('scripts/release.mjs')};`,
    `import { makeGateRunner } from ${url('scripts/lib/release/gates.mjs')};`,
    'const root = process.argv[2];',
    "const filler = 'ok - a passing line of the planted gate\\n'.repeat(50000);",
    "const spawn = (file, args) => (file === 'npm' && args[0] === 'test'",
    "  ? { status: 1, stdout: `${filler}not ok 1 - the planted failure\\n`, stderr: '' }",
    "  : { status: 0, stdout: '', stderr: '' });",
    "await main(['2.0.0', '--dry-run', '--offline', '--no-install'],",
    "  { root, platform: 'linux', run: makeGateRunner({ root, platform: 'linux', err: process.stderr, spawn }) });",
    '',
  ].join('\n'));
  // `encoding` and a large buffer: the PARENT must hold everything, so a short read is the child's loss, not ours.
  const r = spawnSync(process.execPath, [child, root], { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] });
  const lines = r.stderr.split('\n').filter(Boolean);
  t.diagnostic(`stderr ${r.stderr.length} chars, ${lines.length} lines; last: ${lines.at(-1)}`);
  assert.equal(r.status, 1, `the release did not exit with the gate's failure:\n${lines.slice(-3).join('\n')}`);
  assert.equal(lines.filter((l) => l === 'ok - a passing line of the planted gate').length, 50000,
    'the gate\'s output was cut on the way out');
  assert.ok(lines.includes('not ok 1 - the planted failure'), `the planted not ok never reached the log; it ends:\n${lines.slice(-2).join('\n')}`);
  assert.equal(lines.at(-1), 'release: gate failed: test (exit 1) — nothing was written',
    'the gate-failed line is not the last thing in the log');
});

test('ARC-09-C71 — every `release()` call in this file pins a platform', async () => {
  /*
   * THE HOLE WAS THE DIRECT CALL, so this is the assertion that closes the class rather than the case.
   *
   * Six of the seven Windows failures were fixed in ONE line because they shared the `run` helper. The
   * seventh called `release()` itself and therefore never got the pin, and its stub matched
   * `args.join(' ') === 'npm test'` — which on Windows is `npm.cmd test` — so the post-write suite
   * counted once instead of twice on all three cells. A fourth and a fifth call site would have done the
   * same thing, silently, and only on a platform nobody here runs.
   *
   * It PARSES rather than greps, with the `typescript` pinned for `launcher-extract.mjs`: an object
   * argument spread over five lines is not something a regular expression should be asked to bound, and
   * a scan that misses a call is a scan that reports "all clear".
   */
  const ts = (await import('typescript')).default;
  const file = fileURLToPath(import.meta.url);
  const src = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);

  const unpinned = [];
  let seen = 0;
  const visit = (node) => {
    if (ts.isCallExpression(node) && node.expression.getText() === 'release'
      && node.arguments.length === 1 && ts.isObjectLiteralExpression(node.arguments[0])) {
      seen += 1;
      const pins = node.arguments[0].properties.some((pr) => ts.isPropertyAssignment(pr)
        && pr.name?.getText?.() === 'platform');
      if (!pins) {
        unpinned.push(`line ${src.getLineAndCharacterOfPosition(node.getStart()).line + 1}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(src);

  assert.ok(seen >= 4, `the scan found only ${seen} release() calls — it is not reading this file`);
  assert.deepEqual(unpinned, [],
    'a release() call takes the host platform, so its gate spelling differs between machines — pass '
    + "platform: 'linux' unless the platform is what the case is about");
});

// ── ARC-11-C7 — a tag from 2.1 on is pushed only with its signed manifest published ──────────────────────────────

const manifestKey = keyPair();
const MANIFEST_KEYS = productKeys(manifestKey, keyPair());

// ARC-09-C185b — these cases are about the gate THIS repository's tree answers to, which from 2.2.1 on is an rc's alone
// (a final is pushed beside its staged distribution, in the section after this one). So they cut an rc.
const RC = '9.1.0-rc.1';
const prerelease = (version) => (version.includes('-') ? ['--allow-prerelease'] : []);

/** An empty licences repository, and a way to publish files on its main branch. */
function licences(t) {
  const url = listRepo(t, null);
  const publish = (files) => {
    const work = tempDir('snowarch-licences-work-', t);
    initFixtureRepo((args) => git(work, args), work, ['-q', '-b', 'main']);
    for (const [rel, text] of Object.entries(files)) write(work, rel, text);
    git(work, ['add', '-A']);
    git(work, ['-c', 'user.email=f@example.invalid', '-c', 'user.name=f', 'commit', '-qm', 'publish']);
    git(work, ['push', '-q', '--force', url, 'main']);
  };
  return { url, publish };
}

/** A release commit for `version`, merged as `--tag-only` expects, whose config names `url` for the manifests. */
async function releaseCommit(t, url, version = RC) {
  const root = fixture(t, { version: '9.1.0-dev' });
  write(root, 'engine.config.json', `${JSON.stringify({ ...CONFIG, licence: { manifests: { repo: url, ref: 'main', dir: 'releases' } } }, null, 2)}\n`);
  git(root, ['commit', '-qam', 'the licences repository']);
  const cut = await run(root, [version, '--yes', '--offline', '--no-install', ...prerelease(version)]);
  assert.equal(cut.code, 0, cut.err);
  return root;
}

const signed = (root, over = {}, tag = `v${RC}`) => `${JSON.stringify(signManifest({ ...manifestFromArchive(root, tag),
  ...over }, manifestKey.privateKey), null, 2)}\n`;
const pushed = (calls) => calls.filter((c) => c.startsWith('git push'));

test('ARC-11-C7 — --tag-only on a 2.1+ release tags, says to sign before pushing, and pushes nothing', async (t) => {
  const { url } = licences(t);
  const root = await releaseCommit(t, url);
  git(root, ['tag', '-d', `v${RC}`]);
  const r = await run(root, [RC, '--tag-only', '--offline', '--allow-prerelease'], { keys: MANIFEST_KEYS });
  assert.equal(r.code, 0, r.err);
  assert.equal(git(root, ['tag', '-l', `v${RC}`]).trim(), `v${RC}`);
  assert.match(r.out, /Before it is pushed, sign its manifest with \S+ licence sign-release v9\.1\.0-rc\.1/);
  assert.deepEqual(pushed(r.calls), []);
});

test('ARC-11-C7 — --tag-only --push refuses a 2.1+ tag with no manifest published, and pushes nothing', async (t) => {
  const { url } = licences(t);
  const root = await releaseCommit(t, url);
  const r = await run(root, [RC, '--tag-only', '--push', '--offline', '--allow-prerelease'], { keys: MANIFEST_KEYS });
  assert.equal(r.code, 2, r.out);
  assert.match(r.err, /release: v9\.1\.0-rc\.1 has no verified signed manifest \(release manifest: none is published for v9\.1\.0-rc\.1\) — nothing was pushed/);
  assert.deepEqual(pushed(r.calls), []);
});

test('ARC-11-C7 — --tag-only --push pushes a 2.1+ tag once its signed manifest is published and is the tag\'s own', async (t) => {
  const repo = licences(t);
  const root = await releaseCommit(t, repo.url);
  repo.publish({ [`releases/v${RC}.json`]: signed(root) });
  const r = await run(root, [RC, '--tag-only', '--push', '--offline', '--allow-prerelease'], { keys: MANIFEST_KEYS });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /v9\.1\.0-rc\.1 is already tagged, at HEAD/);
  assert.match(r.out, /release manifest: v9\.1\.0-rc\.1 is signed, and it is the record of this tag's tree \(\d+ files\)/);
  assert.deepEqual(pushed(r.calls), [`git push origin v${RC}`]);
});

test('ARC-11-C7 — a published manifest with one hash altered, for another commit, or signed by another key, is refused', async (t) => {
  const repo = licences(t);
  const root = await releaseCommit(t, repo.url);
  const own = manifestFromArchive(root, `v${RC}`);
  repo.publish({ [`releases/v${RC}.json`]: signed(root, { files: { ...own.files, 'CLAUDE.md': '0'.repeat(64) } }) });
  const altered = await run(root, [RC, '--tag-only', '--push', '--offline', '--allow-prerelease'], { keys: MANIFEST_KEYS });
  assert.equal(altered.code, 2);
  assert.match(altered.err, /1 file in the published manifest differs from v9\.1\.0-rc\.1's own, the first CLAUDE\.md/);
  repo.publish({ [`releases/v${RC}.json`]: signed(root, { commit: 'b'.repeat(40) }) });
  const recut = await run(root, [RC, '--tag-only', '--push', '--offline', '--allow-prerelease'], { keys: MANIFEST_KEYS });
  assert.equal(recut.code, 2);
  assert.match(recut.err, /the published manifest names bbbbbbb, and v9\.1\.0-rc\.1 here is [0-9a-f]{7}/);
  repo.publish({ [`releases/v${RC}.json`]: signed(root) });
  const stranger = await run(root, [RC, '--tag-only', '--push', '--offline', '--allow-prerelease'], { keys: productKeys(keyPair(), keyPair()) });
  assert.equal(stranger.code, 2);
  assert.match(stranger.err, /does not verify \(not signed by a key this product ships\)/);
  assert.deepEqual([...pushed(altered.calls), ...pushed(recut.calls), ...pushed(stranger.calls)], []);
});

test('ARC-11-C7 — a tag that is already here at another commit than HEAD is refused, and nothing moves', async (t) => {
  const { url } = licences(t);
  const root = await releaseCommit(t, url);
  git(root, ['commit', '-q', '--allow-empty', '-m', 'chore: after the tag']);
  const r = await run(root, [RC, '--tag-only', '--push', '--offline', '--allow-prerelease'], { keys: MANIFEST_KEYS });
  assert.equal(r.code, 2);
  assert.match(r.err, /release: v9\.1\.0-rc\.1 is already a tag here, at [0-9a-f]{7}, and HEAD is [0-9a-f]{7} — nothing was changed/);
  assert.deepEqual(pushed(r.calls), []);
});

test('ARC-11-C7 — the one-shot flow tags a 2.1+ release and does not push it, with --push or without', async (t) => {
  const { url } = licences(t);
  const root = fixture(t, { version: '9.1.0-dev' });
  write(root, 'engine.config.json', `${JSON.stringify({ ...CONFIG, licence: { manifests: { repo: url, ref: 'main', dir: 'releases' } } }, null, 2)}\n`);
  git(root, ['commit', '-qam', 'the licences repository']);
  const r = await run(root, [RC, '--yes', '--offline', '--no-install', '--push', '--allow-prerelease'], { keys: MANIFEST_KEYS });
  assert.equal(r.code, 2, r.out);
  assert.equal(git(root, ['tag', '-l', `v${RC}`]).trim(), `v${RC}`);
  assert.match(r.out, /tagged and not pushed\. Sign its manifest with \S+ licence sign-release v9\.1\.0-rc\.1/);
  assert.match(r.err, /release: v9\.1\.0-rc\.1 is pushed only with its signed manifest published — nothing was pushed/);
  assert.deepEqual(pushed(r.calls), []);
});

// ── ARC-09-C185b — a final from 2.2.1 on is pushed only beside its staged distribution, signed from there ──────────

const FINAL = '9.1.0';
const ident = ['-c', 'user.email=f@example.invalid', '-c', 'user.name=f'];

/** The maintainer's clone of the distribution, with `tag` staged into it as `stage <clone> <tag> --tag` stages it. */
function distribution(t, root, tag = `v${FINAL}`) {
  const clone = join(tempDir('snowarch-distribution-', t), 'snowarch');
  stage(root, clone, tag, { tag: true });
  return clone;
}

test('ARC-09-C185b — distributedRelease: a final from 2.2.1 on, never an rc', async () => {
  const { distributedRelease, DISTRIBUTION_FROM } = await import('../tools/snowarch/lib/licence/manifest.mjs');
  assert.equal(DISTRIBUTION_FROM, '2.2.1');
  for (const [tag, want] of [['v2.2.1', true], ['v2.2.2', true], ['v2.3.0', true], ['v2.10.0', true], ['v3.0.0', true],
    ['v2.2.0', false], ['v2.1.9', false], ['v2.2.1-rc.1', false], ['v9.1.0-rc.1', false], ['2.2.1', false], [null, false]]) {
    assert.equal(distributedRelease(tag), want, String(tag));
  }
});

test('ARC-09-C185b — both passes that stop at a final\'s tag name the distribution\'s order, and push nothing', async (t) => {
  const { url } = licences(t);
  const root = await releaseCommit(t, url, FINAL);
  git(root, ['tag', '-d', `v${FINAL}`]);
  const r = await run(root, [FINAL, '--tag-only', '--offline'], { keys: MANIFEST_KEYS });
  assert.equal(r.code, 0, r.err);
  const oneShot = fixture(t, { version: '9.1.0-dev' });
  write(oneShot, 'engine.config.json', `${JSON.stringify({ ...CONFIG, licence: { manifests: { repo: url, ref: 'main', dir: 'releases' } } }, null, 2)}\n`);
  git(oneShot, ['commit', '-qam', 'the licences repository']);
  const cut = await run(oneShot, [FINAL, '--yes', '--offline', '--no-install'], { keys: MANIFEST_KEYS });
  assert.equal(cut.code, 0, cut.err);
  assert.match(r.out, /Tagged v9\.1\.0\. Before it is pushed, stage it into your clone of farstic\/snowarch/);
  assert.match(cut.out, /tagged and not pushed\. Before it is pushed, stage it into your clone of farstic\/snowarch/);
  for (const out of [r.out, cut.out]) {
    assert.match(out, /node scripts\/distribution\.mjs stage, then that clone's path, then v9\.1\.0 --tag, with --onto main once/);
    assert.match(out, /Sign its manifest from that clone with \S+ licence sign-release v9\.1\.0,/);
    assert.match(out, /Push that clone's main and v9\.1\.0\. Then run this again with --tag-only --push --distribution/);
  }
  assert.deepEqual([...pushed(r.calls), ...pushed(cut.calls)], []);
});

test('ARC-09-C185b — a final\'s --tag-only --push without --distribution is refused, its own manifest published or not', async (t) => {
  const repo = licences(t);
  const root = await releaseCommit(t, repo.url, FINAL);
  // Signed HERE, as an rc is: exactly what a final from 2.2.1 no longer is.
  repo.publish({ [`releases/v${FINAL}.json`]: signed(root, {}, `v${FINAL}`) });
  const r = await run(root, [FINAL, '--tag-only', '--push', '--offline'], { keys: MANIFEST_KEYS });
  assert.equal(r.code, 2, r.out);
  assert.match(r.err, /release: from 2\.2\.1 a final release is installed from farstic\/snowarch — give --distribution and the path of your clone of it, where v9\.1\.0 is staged and its manifest signed; nothing was pushed/);
  assert.deepEqual(pushed(r.calls), []);
});

test('ARC-09-C185b — with --distribution, the tag is pushed once the clone holds it staged and its manifest is signed there', async (t) => {
  const repo = licences(t);
  const root = await releaseCommit(t, repo.url, FINAL);
  const clone = distribution(t, root);
  repo.publish({ [`releases/v${FINAL}.json`]: signed(clone, {}, `v${FINAL}`) });
  const r = await run(root, [FINAL, '--tag-only', '--push', '--offline', '--distribution', clone], { keys: MANIFEST_KEYS });
  assert.equal(r.code, 0, r.err);
  const tree = git(clone, ['rev-parse', `v${FINAL}^{tree}`]).trim();
  assert.ok(r.out.includes(`distribution: v${FINAL} in ${clone} is this tag staged (tree ${tree.slice(0, 7)})`), r.out);
  assert.match(r.out, /release manifest: v9\.1\.0 is signed, and it is the record of this tag's tree \(\d+ files\)/);
  assert.deepEqual(pushed(r.calls), [`git push origin v${FINAL}`]);
});

test('ARC-09-C185b — a manifest signed here, not from the clone, is refused beside the clone', async (t) => {
  const repo = licences(t);
  const root = await releaseCommit(t, repo.url, FINAL);
  const clone = distribution(t, root);
  repo.publish({ [`releases/v${FINAL}.json`]: signed(root, {}, `v${FINAL}`) });
  const r = await run(root, [FINAL, '--tag-only', '--push', '--offline', '--distribution', clone], { keys: MANIFEST_KEYS });
  assert.equal(r.code, 2, r.out);
  assert.match(r.err, /the published manifest names [0-9a-f]{7}, and v9\.1\.0 here is [0-9a-f]{7}\) — nothing was pushed\. Sign it from that clone with \S+ licence sign-release v9\.1\.0, publish it, and run --tag-only --push --distribution again\./);
  assert.deepEqual(pushed(r.calls), []);
});

test('ARC-09-C185b — a clone whose tag is not this tag staged is refused, though its manifest is its own', async (t) => {
  const repo = licences(t);
  const root = await releaseCommit(t, repo.url, FINAL);
  const clone = distribution(t, root);
  // One file changed and the tag moved onto it, then signed from the clone: the manifest is that clone's own record,
  // so only the tree check can refuse it.
  write(clone, 'CLAUDE.md', 'not the release\n');
  git(clone, [...ident, 'commit', '-qam', 'tampered']);
  git(clone, [...ident, 'tag', '-f', '-a', '-m', 'tampered', `v${FINAL}`]);
  repo.publish({ [`releases/v${FINAL}.json`]: signed(clone, {}, `v${FINAL}`) });
  const tampered = await run(root, [FINAL, '--tag-only', '--push', '--offline', '--distribution', clone], { keys: MANIFEST_KEYS });
  assert.equal(tampered.code, 2, tampered.out);
  assert.match(tampered.err, /release: v9\.1\.0 in .+ is tree [0-9a-f]{7}, and v9\.1\.0 staged from here is [0-9a-f]{7} — nothing was pushed/);
  const empty = join(tempDir('snowarch-distribution-', t), 'snowarch');
  initFixtureRepo((args) => git(dirname(empty), args), empty, ['-q', '-b', 'main']);
  const untagged = await run(root, [FINAL, '--tag-only', '--push', '--offline', '--distribution', empty], { keys: MANIFEST_KEYS });
  assert.equal(untagged.code, 2, untagged.out);
  assert.match(untagged.err, /release: .+ has no v9\.1\.0: stage it there with --tag — nothing was pushed/);
  assert.deepEqual([...pushed(tampered.calls), ...pushed(untagged.calls)], []);
});

test('ARC-09-C185b — --distribution is refused for an rc, and outside --tag-only --push', async (t) => {
  const repo = licences(t);
  const root = await releaseCommit(t, repo.url);
  repo.publish({ [`releases/v${RC}.json`]: signed(root) });
  const rc = await run(root, [RC, '--tag-only', '--push', '--offline', '--allow-prerelease', '--distribution', root],
    { keys: MANIFEST_KEYS });
  assert.equal(rc.code, 2, rc.out);
  assert.match(rc.err, /release: v9\.1\.0-rc\.1 is released from this repository alone — --distribution is for a final from 2\.2\.1 on; nothing was pushed/);
  const unpushed = await run(root, [RC, '--tag-only', '--offline', '--allow-prerelease', '--distribution', root]);
  assert.equal(unpushed.code, 2);
  assert.match(unpushed.err, /release: --distribution goes with --tag-only --push/);
  const bare = await run(root, [RC, '--tag-only', '--push', '--offline', '--allow-prerelease', '--distribution']);
  assert.equal(bare.code, 2);
  assert.match(bare.err, /release: --distribution needs the path of your clone of farstic\/snowarch/);
  assert.deepEqual([...pushed(rc.calls), ...pushed(unpushed.calls), ...pushed(bare.calls)], []);
});

// ── ARC-09-C192 — the signer and the gate are one release: a manifest of another coverage is the wrong manifest ──────

test('ARC-09-C192 — the release gate refuses a manifest signed with another coverage, on the rc path and beside a clone', async (t) => {
  // A coverage narrower than this release's, which the fixture's files satisfy: a manifest signed with it is the record
  // of its own files, so only a coverage check can refuse it.
  const NARROW = { covers: ['CLAUDE.md', 'engine.config.json', 'package.json'], excludes: [], ignores: [...COVERAGE.ignores] };
  const narrow = (dir, tag) => `${JSON.stringify(signManifest(manifestFromArchive(dir, tag, { coverage: NARROW }),
    manifestKey.privateKey), null, 2)}\n`;
  const said = /has no verified signed manifest \(it was signed with another coverage than this release's, covers first differing at [^)\s]+\) — nothing was pushed/;

  const repo = licences(t);
  const root = await releaseCommit(t, repo.url);
  repo.publish({ [`releases/v${RC}.json`]: narrow(root, `v${RC}`) });
  const rc = await run(root, [RC, '--tag-only', '--push', '--offline', '--allow-prerelease'], { keys: MANIFEST_KEYS });
  assert.equal(rc.code, 2, rc.out);
  assert.match(rc.err, said);

  const distRepo = licences(t);
  const final = await releaseCommit(t, distRepo.url, FINAL);
  const clone = distribution(t, final);
  distRepo.publish({ [`releases/v${FINAL}.json`]: narrow(clone, `v${FINAL}`) });
  const dist = await run(final, [FINAL, '--tag-only', '--push', '--offline', '--distribution', clone], { keys: MANIFEST_KEYS });
  assert.equal(dist.code, 2, dist.out);
  assert.match(dist.err, said);
  assert.deepEqual([...pushed(rc.calls), ...pushed(dist.calls)], []);
});

test('ARC-09-C142 — --root is no flag of the release: it was taken and never read, so the release ran on this checkout and not on the one named', () => {
  assert.deepEqual(parseArgs(['2.0.0', '--root', '/elsewhere']), { error: 'release: unknown flag --root' });
  assert.deepEqual(parseArgs(['2.0.0', '--allow-branch', 'release/v2.0.0']), { version: '2.0.0', flags: { 'allow-branch': 'release/v2.0.0' } });
});
