// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * The git questions this product asks, in one place, with one rule about failure.
 *
 * ARC-09-S04. Four callers wanted "which tag, which commit, is it dirty" and each would have
 * reached for `execFileSync('git', …)` with its own idea of what a non-zero exit means. S01 already
 * learned what that costs: its helper returned `''` for a failed command, so a `git status
 * --porcelain` that could not run read as a CLEAN TREE and a release proceeded on a repository git
 * itself could not describe. **A refusal to answer and an answer of "nothing" are different
 * values.** Here a failed command throws, and every caller that can live without an answer asks
 * for `{ allowFail: true }` and gets `null`.
 *
 * No shell, ever: on Windows `git` is `git.exe` and a shell would bring quoting rules with it. The
 * timeout is five seconds — long enough for a cold index on a slow disk, short enough that
 * `version` never hangs a terminal.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { constants } from 'node:os';
import { join } from 'node:path';

import { childEnv, ENGLISH_ENV } from './spawn-env.mjs';
import { which } from './which.mjs';

const TIMEOUT_MS = 5_000;

/** For `git status` where the answer decides whether a command goes on: it walks some 50,000 files of the documentation, and the disk can be cold (ARC-09-C393). */
export const STATUS_TIMEOUT_MS = 20_000;

/** Resolved once per process: `which` walks PATH, and `version` asks several questions. */
let resolved;
function gitBinary({ env = process.env, platform = process.platform } = {}) {
  resolved ??= which('git', { env, platform }) ?? 'git';
  return resolved;
}

/** For tests that change PATH between cases — the cache is a performance detail, not a contract. */
export const resetGitBinary = () => { resolved = undefined; };

/**
 * Run git in `root`. Returns trimmed stdout, or `null` when the caller allowed a failure;
 * `onFail` is then handed the error, for a caller that has to say why (`whyUnanswered`).
 *
 * `childEnv` rather than a bare `process.env`: every child of this product is told which checkout
 * it belongs to, and a git invoked with somebody else's `CLAUDE_PROJECT_DIR` is a git answering
 * about somebody else's repository.
 */
export function git(root, args, { allowFail = false, env = process.env, platform = process.platform, timeoutMs = TIMEOUT_MS, onFail } = {}) {
  try {
    return execFileSync(gitBinary({ env, platform }), args, {
      cwd: root,
      encoding: 'utf8',
      timeout: timeoutMs,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: childEnv(root, {}, env),
      maxBuffer: 16 * 1024 * 1024,
    }).trim();
  } catch (e) {
    if (allowFail) { onFail?.(e); return null; }
    const detail = String(e.stderr ?? '').split('\n')[0] || e.message;
    throw new Error(`git ${args.join(' ')} failed — ${detail}`);
  }
}

/** Where the documentation is (`CORPUS_DIR` of docs/sync.mjs, which asks this module). */
const DOCS = 'vendor/ServiceNowDocs';

/**
 * git's command for the reader's shell. git quotes a path with a space, a letter outside ASCII or a share in single quotes, and cmd.exe takes those for
 * part of the path. Double ones are read by cmd, PowerShell and Git Bash alike, but not around what PowerShell and bash would expand.
 */
function forShell(command, platform) {
  const quoted = platform === 'win32' ? /^(.*?)'(.*)'$/.exec(command) : null;
  if (!quoted) return command;
  const path = quoted[2].replace(/'\\(['!])'/g, '$1');
  return /`|\$[\w{(]/.test(path) ? command : `${quoted[1]}"${path}"`;
}

/**
 * ARC-09-C393 — why git will not work in `root`, read from what `git rev-parse --show-toplevel` wrote on stderr: `{ kind, detail, remedy }`.
 *
 *   owner      the folder belongs to another account (cloned in an administrator window, by the IT team, on a stick or a share), and git refuses it.
 *              It prints the one command that repairs it; that line is the remedy, in git's own spelling of the path. The documentation is a
 *              repository of its own, and the setting holds for exactly the folder it names, so its line is given with the first one;
 *   no-clone   there is no repository: the folder came out of a ZIP. The disk says so, because git translates its words;
 *   other      git's first line, and no advice that nobody checked.
 *
 * This call is the one to ask. `git diff --quiet` in a folder git does not trust says nothing of trust, and for one file it even ends with 1, which is
 * its "the file differs": the product then told people that they had edited `.mcp.json`.
 */
export function checkoutTrouble(stderr, root, { platform = process.platform } = {}) {
  const text = String(stderr ?? '');
  const own = /^\s*(git config --global --add safe\.directory .+?)\s*$/m.exec(text)?.[1];
  if (own || /dubious ownership/i.test(text)) {
    const command = own ? forShell(own, platform) : `git config --global --add safe.directory "${String(root).replace(/\\/g, '/')}"`;
    const docs = existsSync(join(root, DOCS, '.git')) ? command.replace(/(["']?)$/, `/${DOCS}$1`) : null;
    // A stick or a drive with exFAT: whoever clones on it again reads the same.
    const ownerless = /does not record ownership/i.test(text);
    return { kind: 'owner', detail: `git does not trust ${root}: ${ownerless ? 'this drive records no owner of a folder' : 'the folder belongs to another account'}`,
      remedy: `run${docs ? ' both' : ''}: ${command}${docs ? `   and   ${docs}` : ''}   `
        + (ownerless ? '(or clone the repository into your user folder)' : '(or clone the repository again from this account)') };
  }
  if (!existsSync(join(root, '.git')) || /not a git repository/i.test(text)) {
    return { kind: 'no-clone', detail: `${root} is not a git clone; a downloaded ZIP cannot be installed or upgraded`,
      remedy: 'clone the repository into a new folder: docs/INSTALL.md has the command' };
  }
  const first = text.split('\n').map((l) => l.trim()).find(Boolean) ?? 'it gave no reason';
  return { kind: 'other', detail: `git could not read ${root}: ${first}`, remedy: null };
}

/** The same, asked here: `null` when git works in `root`, or is not there to ask (which is the preflight's finding). */
export function checkoutRefusal(root, { env = process.env, platform = process.platform } = {}) {
  try {
    execFileSync(gitBinary({ env, platform }), ['rev-parse', '--show-toplevel'],
      { cwd: root, encoding: 'utf8', timeout: TIMEOUT_MS, stdio: ['ignore', 'ignore', 'pipe'], env: childEnv(root, ENGLISH_ENV, env) });
    return null;
  } catch (e) {
    return typeof e.status === 'number' ? checkoutTrouble(e.stderr, root, { platform }) : null;
  }
}

/** What Node calls a call that was cut off, by its own table, as in probe-net.mjs, which this small module does not load. */
const TIMED_OUT = Object.entries(constants.errno).find(([, n]) => n === constants.errno.ETIMEDOUT)[0];

/** The error of a git call in a folder where git does work, in one sentence: git is not there, it was too slow, or its own first line. */
export function whyUnanswered(e, timeoutMs = TIMEOUT_MS) {
  if (e?.code === 'ENOENT') return 'git was not found — install Git, open a new window and run this again';
  if (e?.code === TIMED_OUT) return `git gave no answer in ${Math.round(timeoutMs / 1000)} s; the disk may be busy — wait a moment and run this again`;
  const first = String(e?.stderr ?? '').split('\n').map((l) => l.trim()).find(Boolean);
  return `git could not say what was changed here: ${first ?? e?.message ?? 'it gave no reason'}`;
}

/** A refusal in one line, for a caller that has one reason to give. */
export const refusalReason = ({ detail, remedy }) => (remedy ? `${detail} — ${remedy}` : detail);

/**
 * The nearest `v*` tag and how far past it HEAD is.
 *
 * `--match 'v*'` matters and is not decoration: this repository carries `import/*` tags from the
 * two predecessor histories, and a `describe` without the filter would name one of those as the
 * release a user is on. `--long` so the format is the same whether or not HEAD is the tag itself —
 * a parser with two shapes is a parser that is wrong on one of them.
 *
 * `null` when no `v*` tag is reachable: a development checkout, or a `--depth 1` clone where the
 * tags were never fetched. Both are honest answers to "which release is this", and neither is an
 * error.
 */
export function describe(root, opts = {}) {
  const out = git(root, ['describe', '--tags', '--long', '--match', 'v*', '--abbrev=7'],
    { ...opts, allowFail: true });
  if (!out) return null;
  const m = /^(.*)-(\d+)-g([0-9a-f]+)$/.exec(out);
  if (!m) return null;
  return { name: m[1], distance: Number(m[2]), exact: Number(m[2]) === 0, short: m[3] };
}

/**
 * ARC-09-C154 — `v<version>` when that tag points at HEAD, in `describe`'s shape, or `null`. A second `v*` tag on the
 * same commit — a release's negative-test tag, fetched by an upgrade — is what `describe` named on 2.1.0, while the
 * integrity check used `v2.1.0`; the version of record decides which tag this checkout is. One `git` process, in place
 * of `describe` on a released checkout; a development version has no such tag and asks nothing.
 */
export function versionTag(root, version, opts = {}) {
  if (typeof version !== 'string' || version === '' || /-dev(\.\d+)?$/.test(version)) return null;
  const out = git(root, ['tag', '--points-at', 'HEAD'], { ...opts, allowFail: true });
  const want = `v${version}`;
  return String(out ?? '').split('\n').some((t) => t.trim() === want) ? { name: want, distance: 0, exact: true, short: null } : null;
}

/** A shallow clone cannot see its own history, and says so rather than reporting "no tag". */
export const isShallow = (root, opts = {}) =>
  git(root, ['rev-parse', '--is-shallow-repository'], { ...opts, allowFail: true }) === 'true';

/** The annotated tag's raw message, or `null` for a lightweight tag or no tag at all. */
export function tagMessage(root, name, opts = {}) {
  if (!name) return null;
  const type = git(root, ['cat-file', '-t', `refs/tags/${name}`], { ...opts, allowFail: true });
  if (type !== 'tag') return null;
  return git(root, ['cat-file', '-p', `refs/tags/${name}`], { ...opts, allowFail: true });
}

/** The submodule gitlink AS COMMITTED — not the checked-out HEAD, which is the doctor's question. */
export function gitlink(root, path, opts = {}) {
  const out = git(root, ['ls-tree', 'HEAD', path], { ...opts, allowFail: true });
  return /^\d+ commit ([0-9a-f]{40})\t/.exec(out ?? '')?.[1] ?? null;
}

/**
 * Where HEAD is and whether anything is uncommitted.
 *
 * `dirty` counts untracked files too: a report that called a tree clean while an extra file sat in
 * it would be describing a checkout nobody else can reproduce.
 */
export function branchState(root, opts = {}) {
  const sha = git(root, ['rev-parse', 'HEAD'], { ...opts, allowFail: true });
  if (!sha) return { sha: null, short: null, branch: null, detached: false, dirty: false };
  const named = git(root, ['rev-parse', '--abbrev-ref', 'HEAD'], { ...opts, allowFail: true });
  const detached = named === 'HEAD' || named === null;
  const porcelain = git(root, ['status', '--porcelain'], { ...opts, allowFail: true });
  return {
    sha,
    short: sha.slice(0, 7),
    branch: detached ? null : named,
    detached,
    dirty: porcelain === null ? false : porcelain !== '',
  };
}
