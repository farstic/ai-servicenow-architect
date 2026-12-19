// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { execFileSync } from 'node:child_process';

import { writeGitattributes } from './gitattributes.mjs';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CORPUS_DIR, ROOT_FILES } from '../../tools/snowarch/lib/docs/sync.mjs';
import { trackTempDir } from '../../tools/snowarch/tests/helpers/temp.mjs';
import { initFixtureRepo } from '../../tools/snowarch/tests/helpers/fixture-git.mjs';

/**
 * One fixture corpus, two consumers.
 *
 * ARC-03-S05 built this to exercise the sync recipe without a network; ARC-03-S06 needs the same
 * checkout to diverge in specific ways and be described. Written once here rather than twice: a
 * second fixture would drift, and the divergences S06 tests are only meaningful against the shape
 * S05 produces.
 *
 * Two states it goes out of its way to produce, because they are what break the recipe when they
 * are absent: a **pin that is not the branch tip** (a side-branch commit, so a `--depth 1` clone
 * genuinely lacks it and fetch-by-hash is real), and a superproject whose gitlink is registered but
 * UNINITIALISED, which is how a cloned engine repository actually arrives.
 */
const AREAS = ['markdown/alpha', 'markdown/beta', 'markdown/gamma'];
// ARC-09-C244 — an area the corpus has and nothing cites, as the real corpus has 36 of 56: the cone leaves it out
// and the whole corpus brings it, so a test can tell the two checkouts apart by what is on disk.
const UNCITED = 'markdown/uncited';
// 197 characters, the longest path in the real corpus — the Windows long-path case, on the matrix.
const LONG_NAME = `${'l'.repeat(197 - 'markdown/alpha/'.length - '.md'.length)}.md`;



/**
 * The fixture's own git, carrying `-c core.longpaths=true` on Windows exactly as the module does.
 *
 * Not defensive dressing — without it this fixture cannot be BUILT on `windows-latest`:
 * `git add -A` fails with `unable to index file` on the 197-character path, because a temp
 * directory prefix (`D:\a\…\Temp\snowarch-docs-sync-XXXXXX\src\`) is far longer than a normal
 * checkout prefix and the total passes 260. The margin is the prefix, and a temp directory eats it.
 *
 * Against ARC-00 S-07 acceptance criterion 2, whose record says "the `core.longpaths` control did
 * NOT reach MAX_PATH, so AC 2 is unanswered for a real install path" — an open question, not the
 * refutation the ledger row and `sync.mjs` called it until ARC-09-C27.
 *
 * THIS COMMENT IS THE EARLIER SIGHTING of the cause C27 chased. It was written at ARC-03-S05, it
 * names the temp prefix and the 260 limit, and it fixed the call it was standing next to — and
 * that is as far as it travelled. `tests/upgrade/harness-shape.test.mjs` was written afterwards
 * without it and lost a Windows cell to the same path. A finding recorded beside one call site is
 * a finding the next author does not have.
 */
const git = (args, cwd) => execFileSync(
  'git', process.platform === 'win32' ? ['-c', 'core.longpaths=true', ...args] : args,
  { cwd, encoding: 'utf8', stdio: 'pipe' },
);

function buildUpstream(dir) {
  const src = join(dir, 'src');
  mkdirSync(src, { recursive: true });
  initFixtureRepo((args) => git(args, src), src, ['-q', '-b', 'australia']);
  git(['config', 'user.email', 'fixture@example.invalid'], src);
  git(['config', 'user.name', 'fixture'], src);

  // Content, not the filename: a `.gitignore` whose body is `.gitignore` ignores itself, so
  // `git add -A` silently skips it and the completeness check then reports it missing — which it
  // did, on the first run of this fixture. The checker was right; the fixture was wrong.
  for (const f of ROOT_FILES) writeFileSync(join(src, f), `# fixture ${f}\n`);
  for (const a of [...AREAS, UNCITED]) {
    mkdirSync(join(src, ...a.split('/')), { recursive: true });
    writeFileSync(join(src, ...a.split('/'), 'index.md'), `# ${a}\n`);
  }
  // `legal/` is the corpus as it was until 92a1e74: a root-level DIRECTORY that cone mode would not materialise. The releases before this one name it in
  // their cone and require it of every checkout (ARC-03-S10), and the upgrade harness installs those releases against this fixture, so the default
  // pin has it. The corpus now has none, and nothing requires one (`ALWAYS_DIRS` is empty): `legalGone`, further down, is that shape.
  mkdirSync(join(src, 'legal'), { recursive: true });
  writeFileSync(join(src, 'legal', 'README.md'), '# Legal Information\n');
  writeFileSync(join(src, 'markdown/alpha', LONG_NAME), '# long\n');
  git(['add', '-A'], src);
  git(['commit', '-qm', 'first'], src);

  // The pin is NOT the branch tip: it sits on a side branch, so a `--depth 1` clone of `australia`
  // cannot have it and the fetch-by-hash step is genuinely exercised rather than skipped.
  git(['checkout', '-q', '-b', 'side'], src);
  writeFileSync(join(src, 'markdown/beta/extra.md'), '# extra\n');
  git(['add', '-A'], src);
  git(['commit', '-qm', 'the pinned commit'], src);
  const pin = git(['rev-parse', 'HEAD'], src).trim();

  // ARC-03-S07 needs the FAMILY TIP ahead of the pin, so `australia` fast-forwards onto the pinned
  // commit and then moves on. S05's property survives untouched: a `--depth 1` clone of `australia`
  // still lands on the tip and still does not have the pin, so fetch-by-hash is exercised there.
  git(['checkout', '-q', 'australia'], src);
  git(['merge', '-q', '--ff-only', 'side'], src);
  writeFileSync(join(src, 'markdown/gamma/added-upstream.md'), '# added upstream\n');
  git(['add', '-A'], src);
  git(['commit', '-qm', 'the upstream tip, one ahead of the pin'], src);
  const tip = git(['rev-parse', 'HEAD'], src).trim();

  // A tip that DELETES a cited file — the AC 2 shape. Its own branch, so one upstream serves both.
  git(['checkout', '-q', '-b', 'deletes-cited', pin], src);
  git(['rm', '-q', join('markdown', 'beta', 'extra.md')], src);
  git(['commit', '-qm', 'upstream removed a cited page'], src);
  const deletesCited = git(['rev-parse', 'HEAD'], src).trim();

  // ARC-03-S08 switches families, so the fixture upstream carries a second release family. Its own
  // commit, so a switch genuinely moves the pin rather than landing on the same tree.
  git(['checkout', '-q', '-b', 'zurich', 'australia'], src);
  writeFileSync(join(src, 'markdown/alpha/zurich-only.md'), '# zurich\n');
  git(['add', '-A'], src);
  git(['commit', '-qm', 'the zurich family tip'], src);
  const zurichTip = git(['rev-parse', 'HEAD'], src).trim();
  git(['checkout', '-q', 'australia'], src);

  // A branch BEHIND the pin — an upstream history rewrite. The ruling (2026-09-09) is to move to it
  // anyway and say so on the pin line, rather than silently refusing to go backwards.
  git(['branch', 'behind', `${pin}~1`], src);
  const behind = git(['rev-parse', 'behind'], src).trim();

  // The move of 92a1e74: the commit after the tip removes the `legal/` folder and replaces LICENSE, as upstream did. `withLegal` is the
  // tip, which still has the folder, and `legalGone` is the child that has none, so a test can sync an install ACROSS the move, which is
  // what an upgrade from an older release does, and can ask for a corpus without `legal/`.
  const withLegal = tip;
  git(['checkout', '-q', '-b', 'legal-gone', tip], src);
  git(['rm', '-q', '-r', 'legal'], src);
  writeFileSync(join(src, 'LICENSE'), '# fixture LICENSE, replaced\n');
  git(['add', '-A'], src);
  git(['commit', '-qm', 'upstream removed legal/ and replaced LICENSE'], src);
  const legalGone = git(['rev-parse', 'HEAD'], src).trim();

  git(['checkout', '-q', 'australia'], src);

  const bare = join(dir, 'upstream.git');
  git(['clone', '-q', '--bare', src, bare], dir);
  return { bare, pin, tip, deletesCited, behind, zurichTip, withLegal, legalGone };
}

/** The path the fixture's citing skill points at, and which `deletes-cited` removes. */
const CITED_PAGE = 'markdown/beta/extra.md';

/**
 * A citation the corpus can satisfy or fail to satisfy.
 *
 * `verifyCitations` scans `.claude/skills` among its roots, so a workspace needs one to have any
 * citations at all — without it every before/after diff is empty and the S07 tests prove nothing.
 */
function writeCitingSkill(root, page = CITED_PAGE) {
  const dir = join(root, '.claude', 'skills', 'fixture');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'),
    `---\nname: fixture\ndescription: a fixture skill that cites the corpus\n---\n\n`
    + `# fixture\n\nGrounded in the corpus (citation: \`${page}\`).\n`);
  return join('.claude', 'skills', 'fixture', 'SKILL.md');
}

function makeWorkspace({ scratch, pin, upstreamUrl }) {
  const w = trackTempDir(mkdtempSync(join(scratch, 'work-')));
  initFixtureRepo((args) => git(args, w), w, ['-q']);
  // The engine repository pins line endings (`* text=auto eol=lf`), so a fixture standing in for it
  // must too. Without this the workspace inherits the machine's `core.autocrlf`, and on the Windows
  // runner a file written LF, committed, and restored comes back CRLF — which is git behaving
  // correctly and a fixture that no longer resembles the repository it models. A dry-run restore
  // test comparing bytes across that round trip fails on line endings alone, which is what happened.
  // ARC-09-C12: the repository's own rules, copied — this used to be a hand-typed one-liner, and
  // a subset that omits `packages/snowarch/dist/** text eol=lf` is not reproducing the repository
  // it stands in for.
  writeGitattributes(w);
  mkdirSync(join(w, 'vendor'), { recursive: true });
  writeFileSync(join(w, 'vendor/docs-areas.txt'), `${AREAS.join('\n')}\n`);
  // The engine repository registers the corpus in `.gitmodules`, and recipe C's step 5
  // (`submodule init`) is what clears the superproject's leading `-`. A fixture without the entry
  // would exercise a path production never takes.
  writeFileSync(join(w, '.gitmodules'),
    `[submodule "${CORPUS_DIR}"]\n\tpath = ${CORPUS_DIR}\n\turl = ${upstreamUrl}\n\tbranch = australia\n\tshallow = true\n`);
  git(['add', '.gitattributes', '.gitmodules', 'vendor/docs-areas.txt'], w);
  // ...and the gitlink itself, unpopulated. A cloned engine repository arrives exactly like this:
  // `.gitmodules` plus a 160000 index entry and no checkout, which is what makes `git submodule
  // status` print a leading `-` until recipe C's step 5 runs. `update-index --cacheinfo` is how to
  // produce that state without a corpus on disk yet.
  git(['update-index', '--add', '--cacheinfo', '160000', pin, CORPUS_DIR], w);
  git(['-c', 'user.email=f@example.invalid', '-c', 'user.name=f', 'commit', '-qm', 'fixture'], w);
  if (!/^-/.test(git(['submodule', 'status', CORPUS_DIR], w))) {
    throw new Error('the fixture gitlink is not uninitialised');
  }
  return {
    root: w,
    config: {
      docs: { family: 'australia', pin, areasFile: 'vendor/docs-areas.txt', upstream: upstreamUrl },
    },
  };
}


/**
 * ARC-09-C280 — the five files that quote the corpus pin without being generated from it by a recipe: the panel
 * sample's `Docs:` line in the snowarch skill, the status snippet and VALIDATION-TESTS, and the pin and head in the two
 * doctor status fixtures. Named by path here, as an oracle independent of the module that moves them.
 */
const SAMPLE_DOCS = ['.claude/skills/snowarch/SKILL.md', 'docs/snippets/status-template.md', 'tests/VALIDATION-TESTS.md'];
const STATUS_FIXTURES = ['tests/fixtures/doctor/status-design.json', 'tests/fixtures/doctor/status-live.json'];
const PIN_FOLLOWERS = [...SAMPLE_DOCS, ...STATUS_FIXTURES];

const sampleLine = (pin) => `Docs: vendor/ServiceNowDocs @ ${pin.slice(0, 12)} (australia) · full`;
const fixtureJson = (pin) => `${JSON.stringify({ docs: { present: true, pin, head: pin, family: 'australia' } }, null, 2)}\n`;

/** Writes the five files at `pin` (not committed), except the named ones. */
function writeFollowers(root, pin, { except = [] } = {}) {
  for (const p of PIN_FOLLOWERS.filter((f) => !except.includes(f))) {
    mkdirSync(join(root, dirname(p)), { recursive: true });
    writeFileSync(join(root, p), SAMPLE_DOCS.includes(p)
      ? `# fixture\n\n${sampleLine(pin)}\nRoster: 29 skills / 9 agents\n`
      : fixtureJson(pin));
  }
}

/**
 * ARC-09-C283 — an install page with the paragraph the bump reads its figures from, as `docs/INSTALL.md` words it
 * (the sentence wraps across lines there, and the reader has to follow it).
 */
function installPage({ areas, files, mb }) {
  return [
    '# Install', '', '### What the corpus costs', '',
    '**The documentation costs about 490 MB on disk and about 30–45 seconds to fetch** — the whole corpus, all',
    `${areas} areas and ${files.toLocaleString('en-US')} files, in a blobless checkout. Two measurements, because they count different things:`,
    `the **working tree** is ${mb} MB on Linux and macOS and ${mb + 7} MB on Windows, and **tree plus \`.git\`** is 476`,
    'MB Ubuntu / 484 MB macOS / 482 MB Windows. The first is what you read, the second is what the disk loses.', '',
  ].join('\n');
}

export {
  AREAS, CITED_PAGE, LONG_NAME, PIN_FOLLOWERS, SAMPLE_DOCS, STATUS_FIXTURES, UNCITED, git, buildUpstream, makeWorkspace,
  installPage, writeCitingSkill, writeFollowers,
};
