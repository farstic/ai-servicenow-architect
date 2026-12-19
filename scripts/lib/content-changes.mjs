// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
// ARC-09-C317 — what a docs bump changed in the corpus, read from the corpus's own git, and the lines its pull request prints for it.
//
// A bump moves the pin and said nothing of how much of the corpus moved with it. The 92a1e74 bump changed no page at all: `markdown/` is
// the same tree at both pins, which is what settles that no sitting can change anything, and the bump read that off two `git rev-parse`
// calls by hand. It also took a folder out of the corpus that the product required of every checkout, and nothing said so until CI
// failed. The bump has both commits in the corpus's git, so it counts the paths under `markdown/` that differ, lists the paths outside
// it, and says when one of them is a path the product requires.
import { execFileSync } from 'node:child_process';
import { ALWAYS_DIRS, ROOT_FILES } from '../../tools/snowarch/lib/docs/sync.mjs';

/** How many paths a body lists before it says how many more there are. */
export const LISTED = 20;

const run = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });

/**
 * The paths that differ between two pins of the corpus, from git alone: `{ pages, outside, trees }`.
 *
 * `pages` are the entries under `markdown/` and `outside` the rest; each is `{ status, path }` with git's own letter (A, M, D or T), in
 * git's path order. There is no rename detection, so a page that moved is a D and an A: the count is of PATHS, and it needs no file
 * content, which a blobless clone does not hold. `trees` are the ids of `markdown/` at each pin (`null` where a pin has none), equal
 * exactly when no page differs. `{ error }` when git cannot say: the corpus does not hold a pin, or cannot compare them.
 */
export function contentChanges({ corpus, from, to, git = run }) {
  for (const [which, pin] of [['old', from], ['new', to]]) {
    try { git(['cat-file', '-e', `${pin}^{commit}`], corpus); }
    catch { return { error: `the ${which} pin ${String(pin).slice(0, 7)} is not in the corpus repository` }; }
  }
  const treeOf = (pin) => { try { return git(['rev-parse', `${pin}:markdown`], corpus).trim(); } catch { return null; } };
  let tokens;
  try { tokens = git(['diff-tree', '-r', '--no-renames', '--name-status', '-z', from, to], corpus).split('\0'); }
  // A clone that holds both commits and not all of their trees (a partial one, a shallow one) cannot be compared, and a bump that fails for it
  // would lose the pull request over a line that is only information: say so, and go on.
  catch (e) { return { error: `git could not compare the two pins: ${String(e.stderr ?? e.message ?? e).split('\n')[0].trim()}` }; }
  const entries = [];
  for (let i = 0; i + 1 < tokens.length; i += 2) entries.push({ status: tokens[i], path: tokens[i + 1] });
  return {
    pages: entries.filter((e) => e.path.startsWith('markdown/')),
    outside: entries.filter((e) => !e.path.startsWith('markdown/')),
    trees: { from: treeOf(from), to: treeOf(to) },
  };
}

const pathLine = (e) => `  ${e.status} ${e.path}`;

/** The first `listed` entries, and how many more there are. */
function listing(entries, listed) {
  const shown = entries.slice(0, listed).map(pathLine);
  return entries.length > listed ? [...shown, `  … and ${entries.length - listed} more`] : shown;
}

/**
 * The lines a bump's pull-request body carries for `contentChanges`' answer, between the checklist and the report:
 *
 *   content changed: N pages            and the first 20 of them, `  M markdown/a/b.md`, then `  … and K more`
 *   markdown tree unchanged (<tree id>) instead of the list, when the two `markdown/` trees are equal
 *   outside markdown/: M paths          and the first 20 of them
 *   REQUIRED PATH CHANGED: <path>       for EVERY changed path that is one the product requires of every checkout
 *
 * `required` is the product's own list, `ROOT_FILES` and the directories of `ALWAYS_DIRS` (a path under one of them counts), and a test
 * says another. The flags are not cut off at the listing's limit: a required path that was the 21st changed is the one a reviewer needs.
 * `null` (a caller that did not measure) prints nothing.
 */
export function contentLines(changes, { required = { files: ROOT_FILES, dirs: ALWAYS_DIRS }, listed = LISTED } = {}) {
  if (!changes) return [];
  if (changes.error) return [`content changed: not measured (${changes.error})`];
  const { pages, outside, trees } = changes;
  const lines = [`content changed: ${pages.length} pages`];
  if (trees.from !== null && trees.from === trees.to) lines.push(`markdown tree unchanged (${trees.to})`);
  else lines.push(...listing(pages, listed));
  lines.push(`outside markdown/: ${outside.length} paths`, ...listing(outside, listed));
  const isRequired = (p) => required.files.includes(p) || required.dirs.some((d) => p === d || p.startsWith(`${d}/`));
  for (const e of outside) if (isRequired(e.path)) lines.push(`REQUIRED PATH CHANGED: ${e.path}`);
  return lines;
}
