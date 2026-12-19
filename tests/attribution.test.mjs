// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALWAYS_DIRS, ATTRIBUTION, ROOT_FILES } from '../tools/snowarch/lib/docs/sync.mjs';

/**
 * Attribution and the figures that go with it.
 *
 * The corpus is somebody else's work under their licence. Three places say so — the end of every
 * `docs sync`, the last line of the launcher recipe, and `README.md` — and three copies of a licence
 * statement is three chances for one of them to be wrong. This is what compares them, and what stops
 * a placeholder figure reaching a reader.
 */
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

test('the attribution string is one constant, and the README repeats it exactly', () => {
  assert.equal(ATTRIBUTION,
    'docs: ServiceNow product documentation © ServiceNow, Inc. — see vendor/ServiceNowDocs/LICENSE');
  assert.ok(read('README.md').includes(ATTRIBUTION), 'the README does not carry the exact line');
});

test('every page that shows the printed docs line shows the current one', () => {
  // The line is shown on example screens as well as in the sentences about it, and a screen is the place that goes stale: the macOS guide
  // and its page kept the old line through the commit that moved it everywhere else. Found by reading every occurrence, so this does.
  // docs/CHANGELOG.md is history and shows the lines the releases printed; the plans and spikes are not pages.
  const files = ['README.md', ...readdirSync(join(root, 'docs')).filter((f) => /\.(md|html)$/.test(f) && f !== 'CHANGELOG.md').map((f) => `docs/${f}`)];
  const shown = [];
  for (const rel of files) {
    for (const m of read(rel).matchAll(/docs: ServiceNow product documentation[^\n`"\\]*/g)) shown.push([rel, m[0]]);
  }
  // the control: the README and its tail, the architecture page, the two macOS guides and the user guide show it, so a scan that finds fewer is not scanning
  assert.ok(shown.length >= 6, `only ${shown.length} places show the line: ${shown.map(([rel]) => rel).join(', ')}`);
  for (const [rel, text] of shown) assert.equal(text, ATTRIBUTION, `${rel} shows a docs line that is not the current one`);
});

test('sync prints it on success, --quiet suppresses it, --json never carries it', () => {
  const src = read('tools/snowarch/lib/docs/sync.mjs');
  // Printed through `say`, which `--quiet` short-circuits: one mechanism, so the suppression cannot
  // be true of the phase lines and false of this one.
  assert.match(src, /const attribute = \(\) => say\(ATTRIBUTION\);/);
  // The dispatch moved to the library at ARC-06-S02 when `./snowarch docs` mounted it;
  // `scripts/docs.mjs` is a shim over the same function. Reading the shim would assert nothing.
  const cli = read('tools/snowarch/lib/docs/cli.mjs');
  // `--json` runs the sync quiet, so the object a caller parses never has prose in front of it.
  assert.match(cli, /quiet: quiet \|\| asJson/);
});

test('no placeholder figure ever merges', () => {
  for (const rel of ['README.md', 'NOTICE', 'docs/ARCHITECTURE.md']) {
    const hits = read(rel).match(/<SIZE>|<TIME>|<FULL_SIZE>|TBD|TODO/g) ?? [];
    assert.deepEqual(hits, [], `${rel} carries a placeholder`);
  }
});

test('the install figures are attributed to a measurement, not asserted from nowhere', () => {
  // ARC-06-S13 moved the sentences to `docs/INSTALL.md` and made the README a copy of it. Asserted
  // on BOTH: the page is where a person edits, the README is what a person reads first, and the
  // generator is what keeps them the same — a test on only one of them would pass while the other
  // said something else.
  const readme = `${read('README.md')}\n${read('docs/INSTALL.md')}`;
  // Every number in the install sentences carries where it came from. ARC-09-C244 made the whole corpus the
  // default and measured it on all three platforms in one `docs-real.yml` run: the tree you read against the tree
  // plus `.git` the disk loses, both attributed to that measurement. The sizes follow the corpus at each pin: the
  // bump to c85139f (PR 622) took them from one docs-real run, 46123223879 of 2026-11-28; the bump to 92a1e74 (PR 629)
  // took them from the docs-real run on that pull request, 50513720974 of 2026-12-19, and the page names it. The file count
  // moved with the pin, 52,049 to 52,048 (LICENSE changed, legal/README.md went, markdown/ is the same tree), and one size,
  // macOS with `.git`, 496 to 497; the fetch times stay the median of five runs of 2026-11-15, and the same sentence says
  // that, so each figure reads against the measurement it came from.
  assert.match(readme, /about 490 MB on disk/);
  assert.match(readme, /297 MB on Linux and macOS/);
  assert.match(readme, /52,048 files/);
  assert.match(readme, /497\s+MB\s+macOS\s+\/\s+497\s+MB\s+Windows\s+\(run\s+50513720974\s+of\s+2026-12-19/);
  assert.match(readme, /measured\s+2026-11-15\s+by\s+`docs-real\.yml`/);
});

test('NOTICE claims only what the checkout enforces', () => {
  const notice = read('NOTICE').replace(/\s+/g, ' ');   // read flat: the sentence wraps in the file
  assert.match(notice, /Its own LICENSE is preserved in every checkout, sparse or full/);
  // What is claimed for every checkout is the corpus's own LICENSE, a root FILE: cone mode materialises it and the completeness
  // check fails without it, both through ROOT_FILES. A root DIRECTORY would be carried only by name, because cone mode leaves it
  // out, so every one the checkout carries must be one NOTICE claims. There is none since 92a1e74, when upstream removed `legal/`.
  assert.ok(ROOT_FILES.includes('LICENSE'), 'LICENSE is not required of a checkout, so the NOTICE claim is false');
  for (const d of ALWAYS_DIRS) assert.ok(notice.includes(`${d}/`), `${d}/ is carried, and NOTICE does not claim it`);
  assert.match(read('tools/snowarch/lib/docs/sync.mjs'), /const missingRoot = \[\.\.\.ROOT_FILES, \.\.\.ALWAYS_DIRS\]/);
});

test('NOTICE, LICENSING.md and the README say the same of what every checkout holds, and name no folder it need not have', () => {
  for (const rel of ['NOTICE', 'packages/snowarch/NOTICE', 'LICENSING.md', 'README.md']) {
    const text = read(rel).replace(/\s+/g, ' ');
    assert.match(text, /own `?LICENSE`? is (?:preserved|present) in every checkout/,
      `${rel} does not say that the corpus's own LICENSE is in every checkout`);
    // `legal/` is a root DIRECTORY that cone mode leaves out: it may be claimed for every checkout only if the checkout carries it by name.
    if (!ALWAYS_DIRS.includes('legal')) {
      assert.ok(!text.includes('legal/'), `${rel} says legal/ is in every checkout, and no checkout is required to have it`);
    }
  }
});

test('NOTICE and LICENSING.md describe the corpus by its own LICENSE and call it by no licence of their own', () => {
  const flat = (rel) => read(rel).replace(/\s+/g, ' ');
  const between = (text, from, to) => {
    const a = text.indexOf(from);
    const b = text.indexOf(to, a);
    assert.ok(a !== -1 && b > a, `"${from}": the paragraph is not where this test looks for it`);
    return text.slice(a, b);
  };
  for (const rel of ['NOTICE', 'packages/snowarch/NOTICE']) {
    const notice = flat(rel);
    const paragraph = between(notice, 'This product includes documentation from the ServiceNowDocs corpus', 'Portions derive from');
    assert.ok(paragraph.length > 400, `${rel}: the paragraph this test reads is empty`);   // the control: the slice found something to read
    assert.doesNotMatch(paragraph, /Apache/, `${rel} calls the corpus by a licence`);
    assert.match(paragraph, /ServiceNow product documentation \(c\) ServiceNow, Inc\. - see vendor\/ServiceNowDocs\/LICENSE/);
    // the line `docs sync` prints, as NOTICE shows it: in ASCII
    assert.ok(notice.includes(ATTRIBUTION.replace('©', '(c)').replace('—', '-')), `${rel} does not show the printed line`);
  }
  const licensing = flat('LICENSING.md');
  const section = between(licensing, '## The ServiceNow documentation corpus', '## Claude and Anthropic');
  assert.ok(section.length > 200, 'LICENSING.md: the section this test reads is empty');
  assert.doesNotMatch(section, /Apache/, 'LICENSING.md calls the corpus by a licence');
  assert.match(section, /© ServiceNow, Inc\. — see `vendor\/ServiceNowDocs\/LICENSE`/);
});

test('the consolidated corpus section is one heading and stays under the cap', () => {
  const arch = read('docs/ARCHITECTURE.md').split('\n');
  const start = arch.findIndex((l) => l.startsWith('## Docs corpus: how the pin, the areas file and the gate relate'));
  assert.ok(start !== -1, 'the consolidated heading is missing');
  const end = arch.findIndex((l, i) => i > start && l.startsWith('## '));
  // Generator markers and the blank lines that isolate them are not prose: they were added by the
  // ARC-06 fix that made the recipe block generated, and counting them against a readability cap
  // would push out a paragraph to make room for two HTML comments.
  const isMarker = (l) => /^<!-- [A-Z-]+:(BEGIN|END)/.test(l);
  const body = arch.slice(start, end);
  const length = body.filter((l, i) => !isMarker(l)
    && !(l === '' && (isMarker(body[i - 1] ?? '') || isMarker(body[i + 1] ?? '')))).length;
  console.log(`    corpus section: ${length} lines`);
  // 100, ruled at ARC-03-S11: the plan guessed 80 before the byte-identical recipe block and the
  // shared exit table existed, and cutting either would hide what ARC-06 and the tests point at.
  // The cap stays so the section cannot grow back silently.
  assert.ok(length <= 100, `${length} lines — the section is meant to be read, not skimmed past`);

  // And it is ONE section: the six that S05–S09 each added are folded in, not left beside it.
  const strays = arch.filter((l) => /^## (The git-only corpus recipe|The maintainer refresh|`docs status`)/.test(l));
  assert.deepEqual(strays, [], 'a corpus section is still at the top level');
});

test('the ARC-06 anchors are consumed, not left behind', () => {
  // They were "move this to docs/INSTALL.md" notes, and ARC-06-S13 moved them. An anchor that
  // outlived its move is an instruction to do something already done — so the assertion inverts:
  // no anchor, and the sentences are on the page it named.
  const readme = read('README.md');
  assert.equal(/<!-- ARC-06(-S13)?: move to docs\/INSTALL\.md/.test(readme), false,
    'a move-me anchor survived the move');
  const install = read('docs/INSTALL.md');
  assert.match(install, /490 MB/);
  assert.match(install, /--instance-file/, 'the Operators paragraph did not arrive');
  assert.match(install, /mode live/, 'the live-mode sentence did not arrive');
});
