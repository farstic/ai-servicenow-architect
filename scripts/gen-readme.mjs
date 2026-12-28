#!/usr/bin/env node
// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-06-S13 — the install page's generated regions, and `README.md` composed from it.
 *
 * P-02 is why this exists. The package this repository replaces had a README that named an npm
 * package nobody had published and told the reader to register the server in
 * `claude_desktop_config.json` — every sentence true of an intention and false of the build. Prose
 * cannot notice that. So the parts of the page that are FACTS ABOUT WHAT THE TOOL PRINTS are
 * written here from the code that prints them:
 *
 *   closing-block      `tools/snowarch/lib/text.json` — the same bytes the launchers print
 *   dialogs            `EXPECTED_DIALOGS`, with the version it was measured on
 *   terminal-handoff   `docs/snippets/terminal-handoff.md`, the fragment the skill also carries
 *   remedies           `tools/snowarch/lib/remedies.json` — one row per preflight check
 *
 * And then `README.md` = `docs/README-head.md` + this page's body + `docs/README-tail.md`, because
 * P-02's other half was two install narratives that disagreed. There is one page; the README is a
 * copy of it that CI keeps honest.
 *
 * Three parts rather than two, ruled at S13's review: the head is what a reader meets first, the
 * body is the install page, and the tail is the two sections that are the README's own — "What is
 * here" and the licence. Folding the tail into the page made the page's 250-line criterion measure
 * 34 lines that were never install instructions.
 *
 *   node scripts/gen-readme.mjs           # rewrite the regions and README.md
 *   node scripts/gen-readme.mjs --check   # exit 1 if either has drifted
 */
import { readFileSync, writeFileSync, writeSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { checkoutTrouble } from '../tools/snowarch/lib/git.mjs';
import { SAMPLE_ROOT } from '../tools/snowarch/lib/text.mjs';

// `fileURLToPath`, never `new URL(...).pathname` — `/C:/…` on Windows is not a path.
const selfRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const rootArg = argv.indexOf('--root');
const root = rootArg === -1 ? selfRoot : resolve(argv[rootArg + 1]);
const check = argv.includes('--check');

export const INSTALL = 'docs/INSTALL.md';
export const HEAD = 'docs/README-head.md';
export const TAIL = 'docs/README-tail.md';
export const README = 'README.md';
export const HANDOFF = 'docs/snippets/terminal-handoff.md';

const read = (rel) => readFileSync(join(root, rel), 'utf8');

/** `<!-- generated:x -->` … `<!-- /generated:x -->`, the marker convention the repo already uses. */
export function replaceRegion(doc, name, body) {
  const open = `<!-- generated:${name} -->`;
  const close = `<!-- /generated:${name} -->`;
  const start = doc.indexOf(open);
  const stop = doc.indexOf(close, start);
  if (start === -1 || stop === -1) throw new Error(`${INSTALL}: no ${name} region`);
  return `${doc.slice(0, start + open.length)}\n${body}\n${doc.slice(stop)}`;
}

/** The closing block, as the tool prints it — fenced, so the indentation survives. */
export function closingBlock(text) {
  // ARC-09-C157 — the Next line's folder slot shows a sample folder here, the way a reader's terminal shows theirs.
  return ['```', text.doctorUnavailable, text.modeDesign, text.posix.nextDesign.replace(text.rootSlot, SAMPLE_ROOT), '```']
    .join('\n');
}

/**
 * The dialogs paragraph, from the number rather than about it.
 *
 * The count is a promise made before first contact — say one and show two and the tool has lied in
 * its first thirty seconds — so the sentence is generated, and the caveat travels with it: the
 * measurement is from 2.1.258 and the engine's floor is older.
 */
export function dialogsParagraph(text, floor) {
  const n = text.expectedDialogs;
  const word = ['no', 'one', 'two', 'three'][n] ?? String(n);
  const first = n === 1
    ? `Starting \`claude\` in the checkout shows **${word} dialog**: workspace trust. Answer Yes.`
    : `Starting \`claude\` in the checkout shows **${word} dialogs**: workspace trust, and one `
      + 'approval for the MCP server. Answer Yes to both.';
  return [
    first,
    '',
    `That is what Claude Code 2.1.258 shows. An older one (${floor} is the oldest that the installer accepts) may also say `
    + '`New MCP server found in this project: servicenow`. For live mode choose **Use this MCP server**: Enter alone leaves it switched off.',
  ].join('\n');
}

/** One row per preflight check, in the file's own order, for the platform the reader is on. */
export function remediesTable(remedies) {
  const LABEL = {
    root: 'You are not at the checkout root',
    git: 'git is missing or too old',
    claudeCode: 'Claude Code is missing or too old',
    disk: 'Not enough disk space',
    network: 'github.com is unreachable',
    node: 'Node.js is missing or too old (a design-only install goes on without it)',
    platform: 'A 32-bit Node.js build',
  };
  // ARC-09-C270 — a second cause of the same check is a row of its own, right after the check's (`claudeCode.offPath`: installed, and
  // the folder the native installer used is not on PATH). The reader who has just run that installer looks for THEIR words here.
  const SECOND = [['offPath', { claudeCode: 'Claude Code is installed, but its folder is not on PATH' }],
    ['certificate', { network: 'A company certificate is not trusted (TLS interception)' }]];
  // ARC-09-C393 — a folder that git does not trust is a second cause of the first check. The remedy is git's own line, which the program reads from git
  // and `checkoutTrouble` completes, so it is asked there: a copy in remedies.json would be a second author of it.
  const untrusted = { default: checkoutTrouble('fatal: detected dubious ownership in repository', '<the folder of the AI Architect>').remedy };
  // ARC-09-C302 — one column for each platform, each filled from that platform's own sentence. The first column used to be headed "macOS / Linux" and
  // took the darwin sentence, so a Linux reader was told `xcode-select` and `brew`; remedies.json has had a linux sentence in every row since ARC-06-S04.
  // A cell holds ONE line of the page: a line break inside it cuts the row on GitHub, and the Windows remedy for "not at the checkout root" has two lines
  // (`pushd "{root}"`, then `.\bootstrap.cmd`). Each line of a sentence is a code span of its own, the spans are joined with `<br>` so they read one under the
  // other, and a blank line is dropped. The sentence itself is not changed: the launcher prints it as it is.
  const cell = (sentence) => String(sentence).split(/\r?\n/).filter((line) => line !== '').map((line) => `\`${line}\``).join('<br>');
  // ARC-09-C407 — the program fills the slots of a sentence from what it measured; on a page they say what stands there.
  const ON_THE_PAGE = { root: '<the folder of the AI Architect>', needed: 'the space that the message names', mount: 'the disk that it names' };
  const filled = (sentence) => String(sentence).replace(/\{(\w+)\}/g, (whole, slot) => ON_THE_PAGE[slot] ?? whole);
  const cells = (r) => ['darwin', 'linux', 'win32'].map((platform) => cell(filled(r[platform] ?? r.default))).join(' | ');
  const rows = Object.entries(remedies)
    .filter(([id]) => !id.startsWith('$'))
    .flatMap(([id, r]) => [
      `| ${LABEL[id] ?? id} | ${cells(r)} |`,
      ...(id === 'root' ? [`| git does not trust the folder: it belongs to another account | ${cells(untrusted)} |`] : []),
      ...SECOND.flatMap(([key, label]) => (r[key] ? [`| ${label[id] ?? `${id}, second cause`} | ${cells(r[key])} |`] : [])),
    ]);
  return ['| If | macOS | Linux | Windows |', '|---|---|---|---|', ...rows].join('\n');
}

/** The fragment, minus its own explanatory comment — the reader wants the block, not the note. */
export function handoffBody(fragment) {
  return fragment.replace(/^<!--[\s\S]*?-->\n/, '').trim();
}

export function renderInstall({ doc, text, remedies, handoff, floor }) {
  let out = replaceRegion(doc, 'closing-block', closingBlock(text));
  out = replaceRegion(out, 'dialogs', dialogsParagraph(text, floor));
  out = replaceRegion(out, 'terminal-handoff', handoffBody(handoff));
  out = replaceRegion(out, 'remedies', remediesTable(remedies));
  return out;
}

/**
 * README = head + the page from its first `## ` + tail.
 *
 * Each part's own leading comment block is stripped: they explain the composition to a maintainer,
 * and a note about how the file is assembled has no business in the middle of a user's first page.
 */
const withoutNote = (text) => text.replace(/^<!--[\s\S]*?-->\n+/, '');

/**
 * A link written for `docs/`, retargeted for the repository root (ARC-09-C25).
 *
 * `docs/INSTALL.md` links its neighbours the way a page in that directory must —
 * `[proxy](TROUBLESHOOTING.md#proxy_unreachable)` — and that same text, copied into `README.md` at
 * the root, resolves to a file that is not there. Five links on the project's FRONT PAGE were 404
 * for anyone who clicked them, and `tests/docs-links.test.mjs` could not see it: it checks the
 * three SOURCE pages, which is right for every other property and blind to this one, because the
 * composed copy is the only place the defect exists.
 *
 * So the composition rewrites them, which is the one place the shape can be decided for all five at
 * once. A source page keeps writing links that work where it lives — the alternative was to write
 * every link wrong in the source so it came out right in the copy.
 *
 * Left alone: absolute URLs, `mailto:`, root-relative targets (`/x`), and a bare `#anchor`, which
 * points within the composed document and is already correct. `../x` resolves out of `docs/` to the
 * root, which is why the join is normalised rather than prefixed.
 */
export function retarget(target) {
  if (/^([a-z][a-z0-9+.-]*:|\/\/|\/|#)/i.test(target)) return target;
  const [path, ...rest] = target.split('#');
  if (path === '') return target;
  const segments = [];
  for (const part of `docs/${path}`.split('/')) {
    if (part === '.' || part === '') continue;
    if (part === '..') segments.pop();
    else segments.push(part);
  }
  return segments.join('/') + (rest.length > 0 ? `#${rest.join('#')}` : '');
}

/** Every inline link and image target in one block of markdown, retargeted. */
export const retargetLinks = (text) =>
  text.replace(/(\]\()([^)\s]+)(\))/g, (_, open, target, close) => `${open}${retarget(target)}${close}`);

export function renderReadme(head, install, tail) {
  const body = retargetLinks(install.slice(install.indexOf('\n## ') + 1));
  return `${head.trimEnd()}\n\n${body.trimEnd()}\n\n${withoutNote(tail).trimEnd()}\n`;
}

/**
 * Only when RUN. The pure functions above are imported by `tests/install-page.test.mjs`, and a
 * module that rewrote two files as a side effect of being imported would make a test run a
 * generator nobody asked for.
 */
const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const config = JSON.parse(read('engine.config.json'));
  const install = renderInstall({
    doc: read(INSTALL),
    text: JSON.parse(read('tools/snowarch/lib/text.json')),
    remedies: JSON.parse(read('tools/snowarch/lib/remedies.json')),
    handoff: read(HANDOFF),
    floor: config.floors.claudeCode,
  });
  const readme = renderReadme(read(HEAD), install, read(TAIL));

  const stale = [];
  if (install !== read(INSTALL)) stale.push(INSTALL);
  if (readme !== read(README)) stale.push(README);

  if (check) {
    if (stale.length > 0) {
      for (const f of stale) {
        writeSync(2, `gen-readme: ${f} is STALE — run node scripts/gen-readme.mjs\n`);
      }
      // Named on purpose: a reader who edited README.md by hand has to be told where the text
      // lives, or they will make the same edit again.
      writeSync(2, 
        `gen-readme: ${README} is composed from ${HEAD} + ${INSTALL} + ${TAIL}; edit those\n`);
      process.exit(1);
    }
    writeSync(1, 'gen-readme: README.md and docs/INSTALL.md current\n');
  } else {
    writeFileSync(join(root, INSTALL), install);
    writeFileSync(join(root, README), readme);
    writeSync(1, stale.length > 0
      ? `gen-readme: wrote ${stale.join(', ')}\n`
      : 'gen-readme: no change\n');
  }
}

/** The same composition the CLI runs, for the test — one definition of "what README should be". */
export function compose(from = root) {
  const at = (rel) => readFileSync(join(from, rel), 'utf8');
  const config = JSON.parse(at('engine.config.json'));
  const install = renderInstall({
    doc: at(INSTALL),
    text: JSON.parse(at('tools/snowarch/lib/text.json')),
    remedies: JSON.parse(at('tools/snowarch/lib/remedies.json')),
    handoff: at(HANDOFF),
    floor: config.floors.claudeCode,
  });
  return { install, readme: renderReadme(at(HEAD), install, at(TAIL)) };
}
