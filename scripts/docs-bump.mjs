#!/usr/bin/env node
// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
// ARC-03-S09 — the weekly bump, as a script the workflow calls and a human can run.
//
// Thin on purpose. Everything that decides anything lives in ARC-03-S07's `syncUpstream`: what the
// new pin is, which citations broke, what the report says. This adds the pull-request body around
// that report and nothing else — a second place that decided what "newly dead" means would be a
// second answer to the same question.
//
// The report goes into the body VERBATIM, inside a fence. S07's headings are the contract; wrapping
// them in prose here would let the two drift apart with nothing to notice.
import { appendFileSync, existsSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CORPUS_DIR, EXIT, SyncError } from '../tools/snowarch/lib/docs/sync.mjs';
import { syncUpstream, formatUpstream } from '../tools/snowarch/lib/docs/upstream.mjs';
import { POSIX } from '../tools/snowarch/lib/launcher-spelling.mjs';
import { follow } from './lib/pin-followers.mjs';
import { contentChanges, contentLines } from './lib/content-changes.mjs';
import { figuresChecklist, installWindowsMb, macosChecklist, macosPageFigures, pageFigures, userGuideChecklist, userGuidePageFigures, windowsChecklist, windowsPageFigures } from './lib/page-figures.mjs';
import { diskPages } from '../tools/snowarch/lib/docs/resolve.mjs';
import { docsStatus } from '../tools/snowarch/lib/docs/status.mjs';
import { megabytes } from '../tools/snowarch/lib/size.mjs';

/**
 * The repository to act on: the working directory when it is one, else this script's own.
 *
 * The workflow runs from the checkout root, so `cwd` is right there; a maintainer running it by
 * path from elsewhere gets the script's repository, which is what they meant. Resolving it ONLY
 * from the script's location made every test operate on the real repository instead of its fixture
 * — which is how this was found.
 */
const root = existsSync(join(process.cwd(), 'engine.config.json'))
  ? process.cwd()
  : resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const value = (n) => { const i = argv.indexOf(n); return i === -1 ? undefined : argv[i + 1]; };

const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trim();

/**
 * The corpus as this bump left it, and the install page as the tree has it: what `figuresChecklist` compares. The measure is
 * `docs status`'s own (files and bytes under the corpus, `.git` excluded; the area directories under `markdown/`), and the
 * megabytes are the page's, decimal.
 */
function figuresOf(root) {
  const status = docsStatus({ root, verify: false, measure: true });
  const corpus = status.present && status.fileCount !== null
    ? { files: status.fileCount, areas: status.areaCount, workingTreeMb: megabytes(status.sizeBytes) }
    : null;
  const read = (rel) => { const file = join(root, rel); return existsSync(file) ? readFileSync(file, 'utf8') : null; };
  const install = read('docs/INSTALL.md');
  // The corpus's pages as the names index counts them (`docs lookup`'s `pages=`): the Windows guides and the macOS guides both say how many there are.
  const pages = corpus ? diskPages(join(root, CORPUS_DIR)).length : null;
  // ARC-09-C290 — the Windows guides state the corpus too: its files and its pages as the corpus has them, and the Windows working tree as the install page
  // gives it, which no Linux checkout can measure.
  const windows = {
    corpus: corpus ? { files: corpus.files, pages } : null,
    workingTreeMb: install === null ? null : installWindowsMb(install),
    guides: WINDOWS_GUIDES.map((file) => { const text = read(file); return { file, figures: text === null ? null : windowsPageFigures(text) }; }),
  };
  // ARC-09-C300 — the macOS guides state the same two things, held to the working tree this bump measured itself: a Mac's is the Linux one, so the install page's
  // Windows figure has no part in it.
  const macos = {
    corpus: corpus ? { files: corpus.files, pages, workingTreeMb: corpus.workingTreeMb } : null,
    guides: MACOS_GUIDES.map((file) => { const text = read(file); return { file, figures: text === null ? null : macosPageFigures(text) }; }),
  };
  // ARC-09-C306 — the user guide's page states the corpus once, in the install page's words: the same files, and the areas, as the corpus has them.
  const userGuide = {
    corpus: corpus ? { files: corpus.files, areas: corpus.areas } : null,
    guides: USER_GUIDES.map((file) => { const text = read(file); return { file, figures: text === null ? null : userGuidePageFigures(text) }; }),
  };
  return { corpus, page: install === null ? null : pageFigures(install), windows, macos, userGuide };
}

/** The two guides that show the corpus's figures on an example screen (ARC-09-C290). */
const WINDOWS_GUIDES = ['docs/INSTALL-WINDOWS.md', 'docs/AI-Architect-Windows-Install-Guide.html'];

/** And the two macOS guides that say the same (ARC-09-C300). */
const MACOS_GUIDES = ['docs/INSTALL-MACOS.md', 'docs/AI-Architect-macOS-Install-Guide.html'];

/** And the user guide's page, which states the corpus as the install page does (ARC-09-C306). */
const USER_GUIDES = ['docs/AI-Architect-User-Guide.html'];

/**
 * The lines for what did not follow the pin: a file that quotes neither pin (reworded since, so there is nothing to
 * move), and a map the generator refused to write. Nothing for what did, or was absent.
 */
function followLines(report) {
  const lines = [];
  for (const [path, status] of Object.entries(report.followers ?? {})) {
    if (status === 'lost') lines.push(`pin: ${path} carries neither the old pin nor the new one — it was NOT updated`);
  }
  if (report.map === 'refused') {
    lines.push(`map: vendor/docs-map.md was NOT regenerated (${report.mapNote}) and still names the old pin`);
  }
  return lines;
}

/**
 * The body a reviewer reads: what to check, then exactly what the tool saw.
 *
 * The checklist comes first because it is the ask. The fenced report is evidence, and it is
 * S07's text unaltered — a reviewer who compares the PR against a local `docs sync --upstream`
 * should find the same bytes.
 */
export function prBody(report) {
  const { text } = formatUpstream(report);
  // ARC-09-C280 — what did NOT follow the pin is said before the `staged:` line, which stays the last one: S09 pastes
  // this report and keys on its shape. What did follow needs no line of its own, since the staged line names it.
  const shown = text.split('\n');
  const staged = shown.pop();
  shown.push(...followLines(report), staged);
  return [
    '- [ ] newly dead citations remapped (or none)',
    '- [ ] `node scripts/docs.mjs verify` → `dead: 0`',
    '- [ ] release notes skimmed: `vendor/ServiceNowDocs/markdown/release-notes/`',
    // ARC-09-C283 — whether the install page's corpus figures still hold, from the corpus this bump just checked out.
    ...figuresChecklist(report.figures ?? { corpus: null, page: null }),
    // ARC-09-C290 — and whether the Windows guides' figures hold: the same corpus, and the Windows working tree of the install page.
    ...windowsChecklist({ corpus: report.figures?.windows?.corpus ?? null, windows: report.figures?.windows ?? null }),
    // ARC-09-C300 — and the macOS guides': the same corpus, and the working tree this bump measured.
    ...macosChecklist({ corpus: report.figures?.macos?.corpus ?? null, macos: report.figures?.macos ?? null }),
    // ARC-09-C306 — and the user guide's page: the corpus's files and areas, which it states once.
    ...userGuideChecklist({ corpus: report.figures?.userGuide?.corpus ?? null, guides: report.figures?.userGuide?.guides ?? [] }),
    // ARC-09-C317 — what moved in the corpus: the pages that differ between the two pins, the paths outside `markdown/`, and a flag on any
    // path the product requires of every checkout. A report with no `content` (a caller that did not measure) prints nothing here.
    ...(report.content ? ['', ...contentLines(report.content)] : []),
    '',
    '```',
    shown.join('\n'),
    '```',
    '',
    '_Opened by `.github/workflows/docs-bump.yml`. Never auto-merged._',
  ].join('\n');
}

/**
 * Undo everything the refresh staged and wrote — the manual procedure from S07, automated.
 *
 * A dry run that left a moved pin behind would be worse than no dry run: the next thing to read the
 * config would believe the bump had happened. So the restore is verified rather than assumed, and
 * the script fails if the tree is not clean afterwards — which is how the third staged path was
 * caught: the recipe block was regenerated, unstaged, and left modified in the working tree.
 */
function restore(oldPin, staged) {
  git(['restore', '--staged', '.']);
  git(['-C', CORPUS_DIR, 'checkout', '--detach', oldPin]);
  // Restore what the refresh SAID it staged, rather than the one file this used to name. The
  // recipe fix made `docs/ARCHITECTURE.md` a third possible path, and a hard-coded list is a list
  // that goes stale the next time the refresh writes something new — here, silently, because the
  // porcelain check below would blame the tree rather than this function. The corpus is excluded
  // because it is a gitlink the line above already moved.
  const files = staged.filter((f) => f !== CORPUS_DIR);
  if (files.length > 0) git(['restore', '--', ...files]);
  const porcelain = execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' })
    .split('\n').filter((l) => l.trim() !== '');
  if (porcelain.length > 0) {
    throw new SyncError(`dry run could not restore the tree — still dirty:\n${porcelain.join('\n')}`,
      EXIT.git);
  }
  return true;
}

/**
 * The CLI, behind a guard so the module can be imported.
 *
 * Without this, `import { prBody }` RUNS THE REFRESH — the test that wanted the body renderer would
 * fetch from upstream and move the pin. A script that does its work at import cannot be tested, and
 * the first test written against this one said so immediately.
 */
function main() {
  const config = JSON.parse(readFileSync(join(root, 'engine.config.json'), 'utf8'));
  const oldPin = config.docs.pin;
  const dryRun = flag('--dry-run');

  let report;
  try {
    // ARC-07-C31 — PINNED POSIX, because this caller's audience is not a terminal. The sentence
    // `syncUpstream` throws is written into a GitHub Actions annotation (`::error::` below) and
    // into the PR body `--body-out` writes, both read later by a maintainer. `docs-bump.yml` is
    // `runs-on: ubuntu-latest`, so the process rendering happens to be POSIX here today — and
    // "happens to be" is what the pin removes. It is NOT a committed artefact, so it is not a
    // third committed surface after `codes.ts` and `text.json`; it is a durable CI surface, which
    // wants one rendering for the same reason.
    report = syncUpstream({ root, config, to: value('--to') ?? null, verify: true, log: null,
      spell: POSIX });
  } catch (e) {
    if (!(e instanceof SyncError)) throw e;
    writeSync(2, `${e.message}\n`);
    // The annotation is what a maintainer sees in the Actions summary; the exit code is what the
    // job keys on. Both, because one without the other is a failure nobody reads.
    writeSync(1, `::error::docs-bump: ${e.message}\n`);
    process.exit(e.code);
  }

  // ARC-09-C280 — the files that quote the pin, and the corpus map, are this bump's output too. Staged and listed in
  // `report.staged` like the rest, so the pull request carries them and a dry run's restore puts them back.
  const followed = follow({ root, from: report.from, to: report.to });
  report.followers = followed.followers;
  report.map = followed.map.status;
  if (followed.map.note) report.mapNote = followed.map.note;
  if (followed.staged.length > 0) {
    git(['add', '--', ...followed.staged]);
    report.staged.push(...followed.staged);
  }

  report.figures = figuresOf(root);
  // ARC-09-C317 — from the corpus's own git, which holds both pins: the old one was HEAD a moment ago and the new one has just been checked out.
  report.content = contentChanges({ corpus: join(root, CORPUS_DIR), from: report.from, to: report.to });

  const body = prBody(report);
  const out = { ...report, prBody: body, dryRun };
  if (value('--body-out')) writeFileSync(value('--body-out'), `${body}\n`);
  // The workflow's outputs, written by the thing that computed them. This used to be an inline
  // `node -e` step in the YAML, which shellcheck flagged (SC2016) for the `${…}` inside single
  // quotes — they are JavaScript template literals, not shell, and the honest answer to a linter
  // confused by that is not a suppression comment but to stop writing a program inside a YAML
  // string. One place computes; the workflow consumes.
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, [
      `from=${report.from}`,
      `to=${report.to}`,
      `short=${report.to.slice(0, 7)}`,
      `moved=${String(report.from !== report.to)}`,
      `newly_dead=${report.newlyDead.length}`,
      `date=${report.upstreamDate}`,
      '',
    ].join('\n'));
  }

  if (flag('--json')) {
    const p = join(root, 'bump.json');
    writeFileSync(p, `${JSON.stringify(out, null, 2)}\n`);
    writeSync(2, `docs-bump: wrote ${p}\n`);
  }
  writeSync(1, `${body}\n`);

  if (dryRun) {
    restore(oldPin, report.staged);
    writeSync(1, '\ndocs-bump: dry run — tree restored, porcelain empty, nothing staged\n');
    if (report.newlyDead.length > 0) {
      // A dry run's job is to REPORT. Newly dead citations are the finding it exists to surface, not
      // a failure of the run, so they arrive as a warning annotation and the job stays green. The
      // red build belongs on the pull request a non-dry run opens, where someone can act on it.
      writeSync(1, `::warning::docs-bump: ${report.newlyDead.length} newly dead citation(s) `
        + `if the pin moves to ${report.to.slice(0, 7)} — see the body above\n`);
    }
    process.exit(EXIT.ok);
  }

  process.exit(formatUpstream(report).code);
}

// `argv[1]` is the script that was invoked. Compared as a path rather than by name, so a copy under
// another name still behaves and an import never does.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
