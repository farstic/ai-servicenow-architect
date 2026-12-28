// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { LISTED, contentChanges, contentLines } from '../scripts/lib/content-changes.mjs';
import { ALWAYS_DIRS, ROOT_FILES } from '../tools/snowarch/lib/docs/sync.mjs';
import { initFixtureRepo } from '../tools/snowarch/tests/helpers/fixture-git.mjs';
import { tempDir } from '../tools/snowarch/tests/helpers/temp.mjs';

/**
 * ARC-09-C317 — what a docs bump says of the corpus it moved.
 *
 * The 92a1e74 bump changed no page (`markdown/` was the same tree at both pins) and removed a folder the product required of every checkout. Neither
 * showed in the pull request: the first was read off two `git rev-parse` calls by hand, and the second was found by CI. These are the lines that say both, over
 * repositories this file builds, so the counts are git's and not a stand-in's.
 */
const git = (args, cwd) => execFileSync('git', process.platform === 'win32' ? ['-c', 'core.longpaths=true', ...args] : args,
  { cwd, encoding: 'utf8', stdio: 'pipe' });

/** An empty corpus repository, with the fixture settings every repository a test makes carries. */
function corpus(t) {
  const dir = tempDir('snowarch-content-changes-', t);
  initFixtureRepo((args) => git(args, dir), dir, ['-q', '-b', 'main']);
  git(['config', 'user.email', 'fixture@example.invalid'], dir);
  git(['config', 'user.name', 'fixture'], dir);
  return dir;
}

/** One commit: the files written (path to text), the paths removed; the commit's id. */
function commit(dir, files, removed = []) {
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  for (const rel of removed) rmSync(join(dir, rel));
  git(['add', '-A'], dir);
  git(['commit', '-qm', 'fixture'], dir);
  return git(['rev-parse', 'HEAD'], dir).trim();
}

/** The corpus as it stood before a bump: the root files, a `legal/` folder, and some pages. */
const BEFORE = {
  LICENSE: 'the licence\n', 'README.md': 'readme\n', 'llms.txt': 'llms\n',
  'legal/README.md': '# Legal Information\n',
  'markdown/a/one.md': '# one\n', 'markdown/a/gone.md': '# gone\n',
};
const REQUIRED = { files: ['LICENSE'], dirs: ['legal'] };

test('ARC-09-C317 — two pins whose markdown/ is the same tree: 0 pages, the tree named, the paths outside it listed and the required ones flagged', (t) => {
  const dir = corpus(t);
  const from = commit(dir, BEFORE);
  // The 92a1e74 shape: the folder goes, the licence file is replaced, and no page moves.
  const to = commit(dir, { LICENSE: 'a notice instead\n' }, ['legal/README.md']);

  const changes = contentChanges({ corpus: dir, from, to });
  assert.deepEqual(changes.pages, []);
  assert.deepEqual(changes.outside, [{ status: 'M', path: 'LICENSE' }, { status: 'D', path: 'legal/README.md' }]);
  const tree = git(['rev-parse', `${to}:markdown`], dir).trim();
  assert.deepEqual(changes.trees, { from: tree, to: tree }, 'the two markdown/ trees are the same object');

  assert.deepEqual(contentLines(changes, { required: REQUIRED }), [
    'content changed: 0 pages',
    `markdown tree unchanged (${tree})`,
    'outside markdown/: 2 paths',
    '  M LICENSE',
    '  D legal/README.md',
    'REQUIRED PATH CHANGED: LICENSE',
    'REQUIRED PATH CHANGED: legal/README.md',
  ]);
});

test('ARC-09-C317 — pages that differ are counted and listed with git\'s letter, and no tree is called unchanged', (t) => {
  const dir = corpus(t);
  const from = commit(dir, BEFORE);
  const to = commit(dir, { 'markdown/a/one.md': '# one, changed\n', 'markdown/b/new.md': '# new\n' }, ['markdown/a/gone.md']);

  const changes = contentChanges({ corpus: dir, from, to });
  assert.deepEqual(changes.pages, [
    { status: 'D', path: 'markdown/a/gone.md' }, { status: 'M', path: 'markdown/a/one.md' }, { status: 'A', path: 'markdown/b/new.md' },
  ]);
  assert.deepEqual(changes.outside, []);
  assert.notEqual(changes.trees.from, changes.trees.to);
  assert.deepEqual(contentLines(changes, { required: REQUIRED }), [
    'content changed: 3 pages',
    '  D markdown/a/gone.md',
    '  M markdown/a/one.md',
    '  A markdown/b/new.md',
    'outside markdown/: 0 paths',
  ]);
});

test('ARC-09-C317 — a page that moved is a path removed and a path added: the count is of paths', (t) => {
  const dir = corpus(t);
  const from = commit(dir, BEFORE);
  const to = commit(dir, { 'markdown/a/uno.md': '# one\n' }, ['markdown/a/one.md']);   // the same content under a new name

  const { pages } = contentChanges({ corpus: dir, from, to });
  assert.deepEqual(pages, [{ status: 'D', path: 'markdown/a/one.md' }, { status: 'A', path: 'markdown/a/uno.md' }]);
});

test('ARC-09-C317 — a pin the corpus does not hold is "not measured", never a throw and never a count', (t) => {
  const dir = corpus(t);
  const to = commit(dir, BEFORE);
  const missing = '0'.repeat(40);

  const old = contentChanges({ corpus: dir, from: missing, to });
  assert.deepEqual(old, { error: 'the old pin 0000000 is not in the corpus repository' });
  assert.deepEqual(contentLines(old), ['content changed: not measured (the old pin 0000000 is not in the corpus repository)']);
  assert.deepEqual(contentChanges({ corpus: dir, from: to, to: missing }), { error: 'the new pin 0000000 is not in the corpus repository' });
});

test('ARC-09-C317 — a corpus that holds both pins and cannot compare them is "not measured" too, and the bump goes on', () => {
  // A git that answers `cat-file` and fails `diff-tree`, as a partial clone missing a tree does.
  const git = (args) => {
    if (args[0] === 'diff-tree') throw Object.assign(new Error('Command failed'), { stderr: 'fatal: unable to read tree abcdef\nmore\n' });
    return 'abcdef\n';
  };
  const changes = contentChanges({ corpus: 'unused', from: 'a'.repeat(40), to: 'b'.repeat(40), git });
  assert.deepEqual(changes, { error: 'git could not compare the two pins: fatal: unable to read tree abcdef' });
  assert.deepEqual(contentLines(changes), ['content changed: not measured (git could not compare the two pins: fatal: unable to read tree abcdef)']);
});

test('ARC-09-C317 — a list is cut at 20 and says how many more there are; exactly 20 says nothing more', () => {
  const pages = (n) => Array.from({ length: n }, (_, i) => ({ status: 'A', path: `markdown/p/page-${String(i).padStart(2, '0')}.md` }));
  const trees = { from: 'a', to: 'b' };
  assert.equal(LISTED, 20);

  const cut = contentLines({ pages: pages(25), outside: [], trees });
  assert.equal(cut[0], 'content changed: 25 pages');
  assert.deepEqual(cut.slice(1, 21), pages(20).map((e) => `  A ${e.path}`), 'the first twenty, in order');
  assert.equal(cut[21], '  … and 5 more');
  assert.equal(cut[22], 'outside markdown/: 0 paths');
  assert.equal(cut.length, 23);

  const exact = contentLines({ pages: pages(20), outside: [], trees });
  assert.equal(exact.length, 22, 'a header, twenty paths and the outside line: no "more" line');
  assert.ok(!exact.some((l) => l.includes('more')));

  const outside = contentLines({ pages: [], outside: Array.from({ length: 22 }, (_, i) => ({ status: 'A', path: `extra-${i}.txt` })), trees: { from: 'a', to: 'a' } });
  assert.ok(outside.includes('outside markdown/: 22 paths') && outside.includes('  … and 2 more'), 'the outside list is cut the same way');
});

test('ARC-09-C317 — a required path is flagged wherever it falls in the list, the 21st changed path included', () => {
  const trees = { from: 'a', to: 'a' };
  const others = Array.from({ length: 24 }, (_, i) => ({ status: 'M', path: `docs-${String(i).padStart(2, '0')}.txt` }));
  const lines = contentLines({ pages: [], outside: [...others, { status: 'D', path: 'legal/README.md' }], trees }, { required: REQUIRED });

  assert.ok(!lines.includes('  D legal/README.md'), 'the control: the path is past the listing\'s limit, so it is not shown there');
  assert.ok(lines.includes('REQUIRED PATH CHANGED: legal/README.md'), 'the flag is not cut off with the list');
  assert.equal(lines.filter((l) => l.startsWith('REQUIRED PATH CHANGED')).length, 1, 'and nothing else is flagged');
});

test('ARC-09-C317 — a deleted required directory is flagged for every path it held; a path nothing requires is not', () => {
  const trees = { from: 'a', to: 'a' };
  const lines = contentLines({
    pages: [],
    outside: [
      { status: 'D', path: 'legal/NOTICE.md' }, { status: 'D', path: 'legal/README.md' }, { status: 'D', path: 'legal/deep/terms.md' },
      { status: 'M', path: 'NEWS.md' }, { status: 'D', path: 'legalese.md' },   // a name that only starts like the folder's
    ],
    trees,
  }, { required: REQUIRED });

  assert.deepEqual(lines.filter((l) => l.startsWith('REQUIRED')), [
    'REQUIRED PATH CHANGED: legal/NOTICE.md', 'REQUIRED PATH CHANGED: legal/README.md', 'REQUIRED PATH CHANGED: legal/deep/terms.md',
  ]);
});

test('ARC-09-C317 — by default the required paths are the product\'s own: ROOT_FILES, and the folders of ALWAYS_DIRS', () => {
  const trees = { from: 'a', to: 'a' };
  for (const file of ROOT_FILES) {
    const lines = contentLines({ pages: [], outside: [{ status: 'M', path: file }], trees });
    assert.ok(lines.includes(`REQUIRED PATH CHANGED: ${file}`), `${file} is a root file the product requires`);
  }
  for (const dir of ALWAYS_DIRS) {
    const lines = contentLines({ pages: [], outside: [{ status: 'D', path: `${dir}/x.md` }], trees });
    assert.ok(lines.includes(`REQUIRED PATH CHANGED: ${dir}/x.md`), `${dir}/ is a folder the product requires`);
  }
  assert.ok(!contentLines({ pages: [], outside: [{ status: 'M', path: 'NEWS.md' }], trees }).some((l) => l.startsWith('REQUIRED')),
    'the control: a path the product does not require is not flagged');
});

test('ARC-09-C317 — a caller that did not measure prints nothing', () => {
  assert.deepEqual(contentLines(null), []);
  assert.deepEqual(contentLines(undefined), []);
});
