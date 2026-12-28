// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * The upgrade harness: a bare origin at v9.0.0, two fixture releases, and a user's clone.
 *
 * ARC-09-S07. An upgrade cannot be tested against a mock: the thing under test is what happens to
 * a real git tree — a fetch, a checkout, a second bootstrap run, a store migration — and every
 * interesting failure is one where the tree ends up somewhere the user did not expect. So the
 * harness builds the real thing, small, in a temp directory:
 *
 *   ORIGIN    a bare repository holding THIS checkout's tree with its versions rewritten to 9.x,
 *             tagged `v9.0.0` with a real annotated release message (S01's `buildTagMessage`).
 *   v9.1.0    changes ONE declared input — `vendor/docs-areas.txt` — so exactly one bootstrap step
 *             is stale and AC 1 can say which.
 *   v9.2.0    changes the STORE's schema: a 1→2 migration through S06's `migrations` seam, with
 *             `storeSchemaVersion: 2` in the contract the tag ships.
 *   USER      a clone of the origin at v9.0.0, bootstrapped design-only, carrying a fixture store.
 *
 * 9.x rather than 2.x because a fixture release must never be mistaken for a real one — not in a
 * developer's tag list, and not by `sortTags` if one ever leaked into the real repository.
 *
 * No network: the origin is a path, the clone is `file://`, and nothing here resolves a hostname.
 */
import { scanRepo } from '../../tools/snowarch/lib/docs/citations.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { npmCommand, spawnFor } from '../../tools/snowarch/lib/spawn-batch.mjs';
import {
  chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync, writeSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { licenceFixture, licensedEnv } from '../../tools/snowarch/tests/helpers/licence-hook/index.mjs';
import { manifestFromArchive, signManifest } from '../../tools/snowarch/lib/licence/manifest.mjs';
import { tempDir } from '../../tools/snowarch/tests/helpers/temp.mjs';
import { writeHead, writeMarker } from '../../scripts/lib/release/writers.mjs';
import { AREAS, buildUpstream } from '../helpers/docs-fixture.mjs';
import { LAST_UNENFORCED_RELEASE } from '../../tools/snowarch/lib/doctor/checks/licence.mjs';
import { initFixtureRepo } from '../../tools/snowarch/tests/helpers/fixture-git.mjs';

export const REAL_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Assembled, never spelled. */
export const FIXTURE_PASSWORD = `${'Fix'}-${'ture'}-${'8821'}`;

const IDENTITY = ['-c', 'user.email=f@example.com', '-c', 'user.name=f'];

/**
 * `core.longpaths` on Windows, on EVERY call this suite makes (ARC-09-C27b).
 *
 * The corpus's longest page is 197 characters and these fixtures live under a temp prefix roughly
 * 103 characters long, so the total passes 260 and a git that has not been told about long paths
 * cannot read it. `tools/snowarch/lib/docs/sync.mjs` carries the same flag on every corpus call
 * for the same reason; this is the fixture doing what the product does.
 *
 * **A `-c` is not enough on its own, and that is the whole lesson of C27b.** It lives for one
 * process and its children. C27 put it on `submodule update --init` alone: the checkout worked and
 * every later reader saw nothing — including the git that the PARENT's `status` spawns INSIDE the
 * submodule, which reads the submodule's config and not the parent's command line. The Windows
 * cell stayed red with `longpaths: "<unset>"` printed beside the modified file. So the flag is on
 * every call here AND written into each fixture repository by `persistLongPaths` below: the
 * wrapper covers the calls this suite makes, the config covers the ones it does not — `git status`
 * descending into a submodule, `scripts/release.mjs` and `verify-tag.mjs` running inside the
 * fixture, `node --test` running the tree-scanning tests there. Neither alone is sufficient: the
 * config cannot be written into a repository that does not exist yet, which is the moment the
 * first clone needs the flag.
 */
export const LONGPATHS = process.platform === 'win32' ? ['-c', 'core.longpaths=true'] : [];

/**
 * Write it into a fixture repository, so every git that ever runs there reads it.
 *
 * The read-back is not ceremony. C27 shipped a fix that looked applied and was not, and the only
 * reason anybody found out was a CI cell going red twenty-five minutes later; a helper that
 * silently does nothing is exactly that failure again. This throws where it happens instead.
 */
export function persistLongPaths(cwd) {
  if (process.platform !== 'win32') return;
  execFileSync('git', [...LONGPATHS, 'config', 'core.longpaths', 'true'],   // scan-exempt: this IS the entry point
    { cwd, encoding: 'utf8', stdio: 'pipe' });
  const back = String(execFileSync('git', ['config', '--get', 'core.longpaths'],   // scan-exempt: reads back what the line above wrote
    { cwd, encoding: 'utf8', stdio: 'pipe' })).trim();
  if (back !== 'true') throw new Error(`core.longpaths did not persist in ${cwd} (read back "${back}")`);
}

/**
 * Turn git's background housekeeping OFF in a fixture repository, the moment it exists.
 *
 * ARC-09-C34. `upgrade-e2e (macos-latest)` failed once in thirteen runs with `bad tree object`,
 * `git upload-pack: git-pack-objects died` and `early EOF` — reading the harness's OWN bare origin,
 * in a test the failing PR did not touch, while ubuntu passed the same test in the same run. That
 * is the signature of a DETACHED auto-gc racing a reader: past the loose-object threshold git
 * spawns `git gc --auto` in the background (`gc.autoDetach` is true by default) and returns, and
 * the next clone reads packs it is still repacking. A world makes many commits, two tagged
 * releases and a bare clone, which is what reaches the threshold.
 *
 * **What is established and what is not.** Measured: `git grep 'gc\.auto|maintenance\.auto|
 * autoDetach' tests/upgrade/` returned nothing before this — the harness disabled none of them, so
 * the mechanism was available in every repo it creates. NOT established: that gc actually fired in
 * that run. The job log carries git's client-side error, not the source repo's housekeeping, and
 * the temp tree is gone. So this is fixture hygiene against a mechanism we know was live, not a
 * proven diagnosis.
 *
 * The local bare clone stays as it is, deliberately: hardlinked objects are safe against what gc
 * does — git writes new packs and unlinks old NAMES, it never rewrites an object file in place, so
 * the origin's links keep their inodes when the work tree's gc removes its own. `--no-hardlinks`
 * would only make the phase timings incomparable with every run recorded before it.
 *
 * Read back for the reason `persistLongPaths` gives: a helper that silently does nothing is the
 * failure it was written to prevent.
 */
export function disableBackgroundGit(cwd) {
  for (const [key, value] of [['gc.auto', '0'], ['maintenance.auto', 'false']]) {
    execFileSync('git', [...LONGPATHS, 'config', key, value],   // scan-exempt: this IS the entry point
      { cwd, encoding: 'utf8', stdio: 'pipe' });
    const back = String(execFileSync('git', ['config', '--get', key],   // scan-exempt: reads back what the line above wrote
      { cwd, encoding: 'utf8', stdio: 'pipe' })).trim();
    if (back !== value) throw new Error(`${key} did not persist in ${cwd} (read back "${back}")`);
  }
}

/** Every git call in this suite goes through here or through `gitRaw`. The scan test says so. */
export function git(cwd, args, { allowFail = false } = {}) {
  try {
    return String(execFileSync('git', [...LONGPATHS, ...IDENTITY, ...args],   // scan-exempt: this IS the entry point
      { cwd, encoding: 'utf8', stdio: 'pipe' })).trim();
  } catch (e) {
    if (allowFail) return null;
    throw new Error(`git ${args.join(' ')} in ${cwd}: ${String(e.stderr ?? e.message)}`);
  }
}

/** No fixture identity — for calls against a REAL checkout, or a clone that has no author. */
export function gitRaw(args, opts = {}) {
  return execFileSync('git', [...LONGPATHS, ...args],   // scan-exempt: this IS the entry point
    { encoding: 'utf8', stdio: 'pipe', ...opts });
}

/**
 * The files a fixture release needs to be a believable checkout of this product.
 *
 * Copied, not linked: the whole point is that `git checkout <tag>` MOVES them, and a symlink
 * would move nothing. `vendor/ServiceNowDocs` is deliberately absent — a fixture release that
 * carried 35,000 files would make every one of these tests a minute longer, and the corpus's own
 * movement is B02's business, which AC 1 exercises through the areas file instead.
 */
/**
 * What the fixture tree carries: EVERY TRACKED FILE, minus the corpus.
 *
 * ARC-09-C13. This was a curated list, and curating it was the defect. A fixture that stands in for
 * this repository has to satisfy the checks this repository runs on itself, and two of them are
 * about the tree AS A WHOLE: `gen-all --check` fails when a generator's target or input is absent
 * ("could not run", not "skipped"), and lint rule L05 asserts that every path a tracked file CITES
 * exists — so any file left out is reported as a dead citation by whatever cites it. Chasing that
 * one directory at a time went 79 dead paths → 46 → the next one, because the list was never the
 * answer; the subset was.
 *
 * ARC-09-S11's AC 3 walkthrough is what needed it: a release cut INSIDE the fixture runs the real
 * lint gate, which is the whole point of running it there.
 *
 * WHAT A FIXTURE CANNOT BE, and why the ARC-09-C13 guard is a SUBSET of the suite rather than all
 * of it: `engine.config.json validates against its schema` requires `docs.upstream` to match
 * `^https://…\.git$`, and this world points at a local bare repository because it must work with no
 * network. The schema is right about a real checkout and the fixture is right about a test; they
 * cannot both hold, and no amount of copying fixes it. So the guard runs the tests whose subject is
 * WHAT A TREE LOOKS LIKE — changelog, version literals, version tag, validation shape, docs links,
 * legacy names, never-commit — and not the ones asserting properties a fixture legitimately lacks.
 *
 * `vendor/` is the exception and the only one: the corpus is a submodule, the fixture builds its own
 * three-area upstream for it, and copying 35,000 documentation files per fixture would make this
 * harness unusable. `node_modules` is not tracked and is handled by `placeModules`.
 */
/**
 * The ONE thing the fixture does not carry, as a list, so adding a second is a conversation.
 *
 * ARC-09-C13. A curated `COPIED` list was three fixture-completeness chores in disguise; the cure
 * is that the fixture IS the repository. Naming the single exclusion here — rather than inlining
 * the filter — means the next "just exclude X" arrives as an edit to a list with a reason beside
 * it, and `tests/upgrade/harness-shape.test.mjs` asserts there is exactly one.
 */
export const NOT_COPIED = Object.freeze({
  'vendor/ServiceNowDocs': 'the corpus submodule: a gitlink with nothing to copy, and the fixture '
    + 'builds its own three-area upstream for it. Copying 35,000 documentation files per fixture '
    + 'would make this harness unusable.',
});

function trackedFiles() {
  return gitRaw(['ls-files', '-z'], { cwd: REAL_ROOT,
    maxBuffer: 1 << 28 })
    .split('\0')
    .filter(Boolean)
    // The CORPUS, not the whole of `vendor/`: `vendor/docs-areas.txt` lives there too and is a
    // real tracked file the fixture needs (B02 reads it, and the first version of this filter
    // dropped it and died on ENOENT). `vendor/ServiceNowDocs` is the submodule — a gitlink entry
    // with nothing to copy, and the fixture builds its own three-area upstream for it.
    .filter((rel) => !Object.keys(NOT_COPIED)
      .some((skip) => rel === skip || rel.startsWith(`${skip}/`)));
}

/**
 * Stage everything, RE-ASSERT the gitlink, commit.
 *
 * The re-assertion is not belt and braces. `git add -A` walks the working tree, finds no
 * `vendor/ServiceNowDocs` on disk — the corpus is a submodule and this tree has never checked one
 * out — and stages its DELETION. The first version of this harness lost the gitlink on the second
 * release, so the upgraded checkout had no submodule entry at all and B02 failed its completeness
 * check for a reason no user could ever meet.
 */
function commit(root, message, pin) {
  git(root, ['add', '-A']);
  git(root, ['update-index', '--add', '--cacheinfo', '160000', pin, 'vendor/ServiceNowDocs']);
  git(root, ['commit', '-qm', message]);
}

/** A version everywhere it is written, so `./snowarch version` in the clone says 9.x. */
function rewriteVersion(root, version) {
  // THE RELEASE'S OWN WRITERS (ARC-09-C13). This used to edit two manifests by hand — and there are
  // three, plus `CLAUDE.md`'s marker line and the README head, so a fixture release left the tree
  // inconsistent in exactly the way `version-consistency.test.mjs` exists to catch. That test is in
  // the guard this harness now runs INSIDE the fixture, so the fixture has to be written by the
  // same code that writes a real release rather than by a second, poorer imitation of it.
  //
  // `npm version --workspaces --include-workspace-root` is the one that moves all three manifests
  // AND `package-lock.json` in a single call: a lock file edited by anything but npm is a lock file
  // npm rewrites differently on the next install.
  // `--no-workspaces-update` (ARC-09-C28), and it is the whole timeout fix.
  //
  // Without it `npm version --workspaces` REIFIES `node_modules` after the bump. In this fixture
  // that directory is a junction to the real checkout's, and on Windows the first bump in a world
  // then cost 107–290 s against 2.6 s in the one world that gets a real copy — 70–77% of every
  // world, fourteen times a job, which is what put the cell over `timeout-minutes: 30`.
  //
  // WHAT IT DOES NOT CHANGE is why npm is called here at all: the three manifests AND
  // `package-lock.json` still move in one call. That is asserted below rather than remembered —
  // if a future npm made `--no-workspaces-update` skip the lock too, the fixture would go on
  // producing releases with a stale lock and the first thing to notice would be a release.
  //
  // `--ignore-scripts` is deliberately NOT added: no manifest in this repository has a `version`,
  // `preversion` or `postversion` script, so it would be a flag that changes nothing, and a flag
  // that changes nothing is one the next reader has to work out the purpose of.
  //
  // The product's own `applyWrites` keeps the plain call. It reifies a `node_modules` it owns,
  // where reifying is the conservative thing to do, and it refuses a symlinked one by design — so
  // a real release never pays this. The fixture differs from the product HERE and only here, and
  // the difference is about a directory the fixture does not own, not about what gets written.
  const lock = join(root, 'package-lock.json');
  // Its ABSENCE is checked, not tolerated. `before === null` would make the assertion below pass
  // for the wrong reason for ever, and a fixture tree without the lock file is already broken:
  // `trackedFiles()` carries every tracked file, and this is one.
  if (!existsSync(lock)) throw new Error(`harness: no package-lock.json in ${root}`);
  const before = createHash('sha256').update(readFileSync(lock)).digest('hex');
  // ARC-09-C69 — `spawnFor`, not `shell: process.platform === 'win32'`: that shape is DEP0190 on
  // Node 24 with an args array, and this line printed one of the three warnings left after C67,
  // right after the `world[win32] files=… modules-copy=…` line.
  const bump = spawnFor(npmCommand(), ['version', version, '--no-git-tag-version', '--workspaces',
    '--include-workspace-root', '--no-workspaces-update']);
  execFileSync(bump.file, bump.args, { cwd: root, stdio: 'pipe', ...bump.options });
  const after = createHash('sha256').update(readFileSync(lock)).digest('hex');
  if (before === after) {
    throw new Error(`harness: npm version ${version} left package-lock.json unchanged — the bump `
      + 'must move the lock as well as the three manifests, which is why npm is called here at all '
      + '(ARC-09-C28)');
  }

  // ...and the two prose files, through the release's own writers rather than a regex here.
  for (const [rel, write] of [['CLAUDE.md', writeMarker], ['docs/README-head.md', writeHead]]) {
    const file = join(root, rel);
    if (!existsSync(file)) continue;
    const result = write(readFileSync(file, 'utf8'), version);
    if (!result.ok) throw new Error(`harness: ${rel} — ${result.message}`);
    writeFileSync(file, result.text);
  }

  // Several generated blocks embed the version, so regenerating is part of moving it — the same
  // ordering the release itself keeps (ARC-09-C12b). Without this the fixture's own lint gate
  // reports stale targets, which is what stopped ARC-09-S11's AC 3 walkthrough.
  regenerate(root);
}

/**
 * `gen-all`, inside a fixture. One call rather than a list of generators, for the same reason
 * `gen-all` exists: a list here would be the copy that goes stale when somebody adds the next one.
 */
function regenerate(root) {
  execFileSync(process.execPath, [join(root, 'scripts/gen-all.mjs')], { cwd: root, stdio: 'pipe' });
}

/** The tag message S01 writes, with THIS tree's real contract sha and gitlink. */
async function tagRelease(root, version, { claudeFloor = null } = {}) {
  const { buildTagMessage } = await import('../../tools/snowarch/lib/release/tag.mjs');
  const { createHash } = await import('node:crypto');
  const contract = createHash('sha256')
    .update(readFileSync(join(root, 'packages/snowarch/dist/contract.json'))).digest('hex');
  const config = JSON.parse(readFileSync(join(root, 'engine.config.json'), 'utf8'));
  const floors = { ...config.floors, ...(claudeFloor ? { claudeCode: claudeFloor } : {}) };
  const message = buildTagMessage({
    version, contract, docsPin: config.docs.pin, floors,
  });
  git(root, ['tag', '-a', `v${version}`, '-m', message]);
  return message;
}

/**
 * Build the whole world.
 *
 * `t` is not optional in spirit: this makes three git trees and a node_modules link, and an
 * untracked one per run is how a TMPDIR reaches five figures (ARC-08-S06's lesson, and C1's).
 */
/**
 * `node_modules` into a fixture tree: linked by default, copied on request.
 *
 * ARC-09-C11. A LINK is the fast path and what every test here wants — 400 MB per fixture would
 * make the harness unusable, and a test that only reads its dependencies cannot tell the
 * difference. But `npm ci` and `npm install` DELETE and recreate the directory, and they do it
 * through the link: the ARC-09-S11 release walkthrough ran the install gate inside a fixture and
 * emptied the developer's real checkout, 215 packages to 0. Nothing tracked was lost and `npm ci`
 * put it back, but nothing warned either.
 *
 * So: if the fixture will run `release.mjs`, `npm ci`/`npm install` or `build-dist.mjs`, ask for
 * `'copy'`. `cpSync` gets a copy-on-write clone where the filesystem offers one (APFS, btrfs, XFS
 * with reflink) and a real copy everywhere else — that cost is the reason the default stays
 * `'link'`, and it is also the reason `release.mjs` now REFUSES to install into a linked tree
 * rather than trusting everyone to have read this.
 */
function placeModules(target, modules) {
  const from = join(REAL_ROOT, 'node_modules');
  if (modules === 'copy') {
    cpSync(from, join(target, 'node_modules'), { recursive: true, dereference: false });
    return;
  }
  symlinkSync(from, join(target, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
}

/**
 * One `world[<platform>] …=Nms …` line per world (ARC-09-C28). Kept, not temporary.
 *
 * It was added to find out why the Windows job ran 26 minutes against a `timeout-minutes: 30`, and
 * it named the term in one run: `rewrite-version` at 107–290 s, 70–77% of every world. It stays
 * because the next slow cell should be diagnosable from the log alone rather than from another
 * round trip to add an instrument — this suite builds fourteen worlds on three operating systems
 * and is the one place in CI where a platform's cost model shows up as a number.
 *
 * It PRINTS and asserts nothing: C24's rule is that a unit test asserts structure, and a
 * measurement is a measurement. The one thing here that IS asserted is in `rewriteVersion`, and
 * it is a fact rather than a duration.
 */
const phase = (label, marks, fn) => {
  const t0 = process.hrtime.bigint();
  const r = fn();
  marks.push(`${label}=${Math.round(Number(process.hrtime.bigint() - t0) / 1e6)}ms`);
  return r;
};

/** Every tracked file of this checkout's working tree into `work`, and how many there were. */
function copyTracked(work) {
  let n = 0;
  for (const rel of trackedFiles()) {
    const from = join(REAL_ROOT, rel);
    if (!existsSync(from)) continue;          // a file staged for deletion, say
    mkdirSync(dirname(join(work, rel)), { recursive: true });
    cpSync(from, join(work, rel), { dereference: true });
    n += 1;
  }
  return n;
}

/**
 * A tree pointed at the fixture corpus: its config's upstream, pin and family, no revocation list, the areas file, and
 * the corpus registered in `.gitmodules`. Every release a world carries needs it, whichever tree that release is.
 *
 * `licences`, when given, is the world's own licences repository (ARC-11-C7): the config names it for the release
 * manifests alone, so each release's signed manifest is fetched from a path and the revocation list stays unconfigured.
 * `pin` is the corpus commit this release is bound to, where that is not the fixture's usual one (ARC-09-C191).
 */
function pointAtFixtureCorpus(work, upstream, { licences = null, pin = upstream.pin } = {}) {
  const config = JSON.parse(readFileSync(join(work, 'engine.config.json'), 'utf8'));
  // No revocation list (ARC-11-C6): the cases start the CLI licensed, and a licensed `upgrade` refreshes the
  // list, so a configured one would be a fetch from the network on every case. Unconfigured, the refresh
  // fetches and prints nothing; the refresh itself is `licence-fetch`'s, against a local list repository.
  writeFileSync(join(work, 'engine.config.json'), `${JSON.stringify({
    ...config,
    docs: { ...config.docs, upstream: pathToFileURL(upstream.bare).href, pin,
      family: 'australia' },
    licence: licences ? { manifests: { repo: licences, ref: 'main', dir: 'releases' } } : {},
  }, null, 2)}\n`);
  writeFileSync(join(work, 'vendor/docs-areas.txt'), `${AREAS.join('\n')}\n`);
  // The corpus REGISTERED, exactly as a cloned engine checkout carries it: a `.gitmodules` entry
  // plus a 160000 index entry and nothing on disk. Without it `git submodule status` reports the
  // corpus uninitialised for ever and B02 fails its completeness check after a perfectly good
  // sync — which is what the first run of this harness did.
  writeFileSync(join(work, '.gitmodules'),
    `[submodule "vendor/ServiceNowDocs"]\n\tpath = vendor/ServiceNowDocs\n`
    + `\turl = ${pathToFileURL(upstream.bare).href}\n\tbranch = australia\n\tshallow = true\n`);
}

/**
 * ARC-11-C7 — a world's licences repository: bare, with no branch yet, and its URL. A release from 2.1 on carries a
 * signed manifest, and the bootstrap and `upgrade` fetch it from here, so the doctor after an upgrade checks the new
 * tree against its own release exactly as a user's does.
 */
function licencesRepo(scratch) {
  const bare = join(scratch, 'licences.git');
  initFixtureRepo(gitRaw, bare, ['--quiet', '--bare', '--initial-branch=main']);
  return { bare, url: pathToFileURL(bare).href };
}

/**
 * Each tag's manifest, from the bytes `git archive` writes, signed with this process's fixture key — the key every
 * licensed child trusts — and pushed to the world's licences repository as `releases/<tag>.json`, in one commit.
 *
 * `unsigned` tags get none, and `altered` ones a manifest with one hash changed and signed all the same: a record that
 * verifies and is not the tag's (ARC-11-C7's two refusals at U4). `foreign` ones are signed over another commit, as a
 * final's is over its distribution commit when the install's origin carries the engineering tag (ARC-09-C185c).
 * `coverage` signs a tag over a coverage of its own, `{ [tag]: { covers, excludes, ignores } }`: a release that covers
 * a directory the one before it did not (ARC-09-C197). U4 reads it on that coverage (ARC-09-C192).
 */
function publishManifests(work, licences, tags, { unsigned = [], altered = [], foreign = [], coverage = {} } = {}) {
  const clone = join(dirname(licences.bare), 'licences-work');
  initFixtureRepo(gitRaw, clone, ['--quiet', '--initial-branch=main']);
  mkdirSync(join(clone, 'releases'), { recursive: true });
  const { primary } = licenceFixture();
  for (const tag of tags.filter((x) => !unsigned.includes(x))) {
    const manifest = manifestFromArchive(work, tag, coverage[tag] ? { coverage: coverage[tag] } : {});
    if (altered.includes(tag)) manifest.files['CLAUDE.md'] = '0'.repeat(64);
    if (foreign.includes(tag)) manifest.commit = 'd'.repeat(40);
    const doc = signManifest(manifest, primary.privateKey);
    writeFileSync(join(clone, 'releases', `${tag}.json`), `${JSON.stringify(doc, null, 2)}\n`);
  }
  git(clone, ['add', '-A']);
  git(clone, ['commit', '--quiet', '-m', 'the release manifests']);
  git(clone, ['push', '--quiet', licences.bare, 'main']);
}

/**
 * ARC-09-C192 — `tags`' manifests signed again from `dir`, over ITS commits: a distribution clone's, as a final from
 * 2.2.1 is signed from the staged clone (ARC-09-C185b). One commit on the world's licences repository, over what is
 * there, so the upgrade and the doctor read these from now on.
 */
export function republishManifests(licences, dir, tags) {
  const work = join(dirname(licences.bare), `licences-${tags.join('-')}`);
  gitRaw(['clone', '--quiet', licences.url, work]);
  const { primary } = licenceFixture();
  for (const tag of tags) {
    const doc = signManifest(manifestFromArchive(dir, tag), primary.privateKey);
    writeFileSync(join(work, 'releases', `${tag}.json`), `${JSON.stringify(doc, null, 2)}\n`);
  }
  git(work, ['add', '-A']);
  git(work, ['commit', '--quiet', '-m', 'the distribution manifests']);
  git(work, ['push', '--quiet', licences.bare, 'main']);
}

export async function buildWorld(t, { claudeFloor = null, modules = 'link', schemaBump = true, extraFile = null,
  unsigned = [], altered = [], foreign = [], coverage = {}, b07Literal = false, prerelease = null, uncited = false } = {}) {
  const marks = [];
  const worldStart = process.hrtime.bigint();
  const scratch = tempDir('snowarch-upgrade-', t);
  const work = join(scratch, 'work');
  mkdirSync(work, { recursive: true });

  phase('tree-copy', marks, () => marks.push(`files=${copyTracked(work)}`));
  // A REAL corpus upstream, three areas big.
  //
  // Not the product's: cloning 35,000 files per test would make this harness unusable, and not a
  // dead path either — AC 1's whole claim is that the docs step RE-RUNS when the areas file moves,
  // and a step that cannot sync is a step that skips. `buildUpstream` is the docs suite's own
  // fixture builder, so what B02 does here is what B02 does everywhere.
  const upstream = phase('corpus-upstream', marks, () => buildUpstream(join(scratch, 'corpus')));
  const licences = licencesRepo(scratch);
  pointAtFixtureCorpus(work, upstream, { licences: licences.url });

  // `node_modules` — see `placeModules`. Linked by default because fixture release B rebuilds
  // `dist/`, which needs TypeScript, and copying 400 MB per run would make this harness unusable.
  // It is gitignored, so it never reaches a commit or a tag: the tree the releases carry is the
  // same either way. A caller that will INSTALL must pass `{ modules: 'copy' }`.
  phase(`modules-${modules}`, marks, () => placeModules(work, modules));

  phase('rewrite-version', marks, () => rewriteVersion(work, '9.0.0'));
  // ARC-09-C409 — the product cites 900 pages, the fixture corpus has six, so the whole doctor of this world ends with a FAIL (E-16) and the upgrade keeps
  // silent about the mode. `uncited` takes the citations out of the texts, for a case that needs an upgrade whose doctor has nothing to fail.
  if (uncited) {
    for (const { file } of scanRepo({ root: work }).citations) {
      const path = join(work, file);
      writeFileSync(path, readFileSync(path, 'utf8').replaceAll('markdown/', 'a page of '));
    }
  }

  // ARC-09-C13 — REGENERATE WHAT THE REWRITTEN CONFIG IMPLIES. The lines above deliberately give
  // the fixture a different corpus upstream and pin from the real checkout, and several generated
  // files embed one or both — so the COPIED versions are stale BY CONSTRUCTION, not by drift, and
  // `gen-all --check` says so from inside the release's own lint gate. Copying more files cannot
  // fix that: the fixture has to regenerate, exactly as a maintainer would after editing
  // `engine.config.json`. One call rather than a list of generators, for the same reason `gen-all`
  // Placed LAST, after the version rewrite and the `.gitmodules` write: the generated blocks
  // embed the version and the corpus registration too, so regenerating before those lines ran
  // left three targets stale — which the release's lint gate then reported, correctly.
  // exists — a list here would be the copy that goes stale when somebody adds the next generator.
  phase('gen-all', marks, () => execFileSync(process.execPath,
    [join(work, 'scripts/gen-all.mjs')], { cwd: work, stdio: 'pipe' }));
  phase('git-init', marks, () => initFixtureRepo((args) => git(work, args), work, ['-q', '-b', 'main']));
  // Written into the fixture repository the moment it exists, so every git that ever runs here —
  // including ones this suite does not spawn — reads it. See `persistLongPaths`.
  persistLongPaths(work);
  disableBackgroundGit(work);
  commit(work, 'v9.0.0', upstream.pin);
  await tagRelease(work, '9.0.0', { claudeFloor });
  marks.push(`release-A-base=${Math.round(Number(process.hrtime.bigint() - worldStart) / 1e6)}ms`);

  // ── A: v9.1.0 — one declared input moves, so exactly one step goes stale ──────────────────
  const areas = join(work, 'vendor/docs-areas.txt');
  // One area REMOVED rather than added: every area the file names must exist upstream, and a
  // release that asks for one that does not is a broken release rather than a test.
  writeFileSync(areas, `${AREAS.slice(0, -1).join('\n')}\n`);
  // ARC-09-C195 — release A also changes what B07 depends on, as 2.2.5 did with "hooks written": a literal input the
  // release before it cannot see. Off by default. An anchor that moved throws, so the case never tests nothing.
  if (b07Literal) {
    const inputs = join(work, 'tools/snowarch/lib/inputs.mjs');
    const anchor = '      TEXT(`hooks written=${JSON.stringify(hookEntry())}`),\n';
    const src = readFileSync(inputs, 'utf8');
    if (src.split(anchor).length !== 2) throw new Error('harness: B07\'s "hooks written" line moved in inputs.mjs');
    const added = "      TEXT('c195 fixture=a literal this release adds'),\n";
    writeFileSync(inputs, src.replace(anchor, () => `${anchor}${added}`));
  }
  phase('rewrite-version-A', marks, () => rewriteVersion(work, '9.1.0'));
  commit(work, 'feat(docs): one fewer area', upstream.pin);
  const tA = process.hrtime.bigint();
  await tagRelease(work, '9.1.0', { claudeFloor });
  marks.push(`tag-A=${Math.round(Number(process.hrtime.bigint() - tA) / 1e6)}ms`);

  // ── B: v9.2.0 — the store's schema moves, so B06 migrates rather than re-wizards ──────────
  //
  // `schemaBump: false` (ARC-09-C13) leaves the schema alone. The upgrade suite needs the bump —
  // it is the whole point of release B — but it EDITS THE SOURCE, so the fixture's own test suite
  // then disagrees with it: `tests` asserts `schema v1 is current — nothing to do` and the fixture
  // says `v1 → v2 · 1 migration`. That matters because ARC-09-S11's AC 3 cuts a REAL release
  // inside this world, and a release runs the suite as a gate. A caller that wants to exercise the
  // release path rather than the migration path asks for the tree to stay as the repository has it.
  if (schemaBump) {
  const migrations = join(work, 'packages/snowarch/src/store/migrations/index.ts');
  const src = readFileSync(migrations, 'utf8');
  writeFileSync(migrations, src.replace('export const MIGRATIONS: Migration[] = [];',
    `export const MIGRATIONS: Migration[] = [{
  from: 1,
  to: 2,
  describe: 'add notes to every instance',
  up: (store) => ({
    ...store,
    instances: Object.fromEntries(Object.entries(
      store.instances as Record<string, Record<string, unknown>>)
      .map(([label, inst]) => [label, { ...inst, notes: '' }])),
  }),
}];`));
  const schema = join(work, 'packages/snowarch/src/store/schema.ts');
  writeFileSync(schema, readFileSync(schema, 'utf8')
    .replace('export const STORE_VERSION = 1;', 'export const STORE_VERSION = 2;'));
  }

  // The contract the tag SHIPS has to say 2, which means a real build — `upgrade` reads
  // `storeSchemaVersion` out of the tag before it checks anything out.
  //
  // AFTER the version rewrite, not before (ARC-09-C13). The contract EMBEDS the package version,
  // so building first left the head release carrying a contract that named the previous one — the
  // fixture's own version of the defect ARC-09-C12b fixed in the release script, and the reason a
  // release cut inside this world failed its `dist` gate with a sha nobody had touched.
  phase('rewrite-version-B', marks, () => rewriteVersion(work, '9.2.0'));
  execFileSync(process.execPath, [join(work, 'scripts/build-dist.mjs')],
    { cwd: work, stdio: 'pipe', encoding: 'utf8' });
  execFileSync(process.execPath, [join(work, 'packages/contract/pin.mjs'), '--yes'],
    { cwd: work, stdio: 'pipe', encoding: 'utf8' });
  // AND REGENERATE AGAIN, because three generated files carry the CONTRACT SHA in their header
  // (`gen-governance`'s rule file, protocols and troubleshooting). `rewriteVersion` regenerated for
  // the version; the rebuild above moved the sha afterwards, so the headers would name the previous
  // contract and the release's own lint gate would report them stale — which is ARC-09-C12b's
  // ordering lesson (rebuild first, then generate, because the generated files quote the artefact)
  // arriving in the harness.
  regenerate(work);
  // ARC-09-C120 — a file release B tracks and release A does not, for the cases where the user's checkout has that
  // path untracked. Off by default, so every other case builds the world it always did.
  if (extraFile) {
    mkdirSync(dirname(join(work, extraFile.path)), { recursive: true });
    writeFileSync(join(work, extraFile.path), extraFile.content);
  }
  commit(work, 'feat(server): store schema v2', upstream.pin);
  const tB = process.hrtime.bigint();
  await tagRelease(work, '9.2.0', { claudeFloor });
  marks.push(`tag-B=${Math.round(Number(process.hrtime.bigint() - tB) / 1e6)}ms`);
  // ARC-09-C262 — a prerelease of the NEXT version, for the install that tested it and rolls back: the engineering repository
  // carries release candidates and the distribution never does. Off by default, so every other case builds the world it
  // always did. Built as release B is, after the version rewrite: the contract embeds the package version.
  if (prerelease) {
    phase('rewrite-version-pre', marks, () => rewriteVersion(work, prerelease));
    execFileSync(process.execPath, [join(work, 'scripts/build-dist.mjs')],
      { cwd: work, stdio: 'pipe', encoding: 'utf8' });
    execFileSync(process.execPath, [join(work, 'packages/contract/pin.mjs'), '--yes'],
      { cwd: work, stdio: 'pipe', encoding: 'utf8' });
    regenerate(work);
    commit(work, 'chore(release): a prerelease', upstream.pin);
    await tagRelease(work, prerelease, { claudeFloor });
  }
  phase('manifests', marks, () => publishManifests(work, licences,
    ['v9.0.0', 'v9.1.0', 'v9.2.0', ...(prerelease ? [`v${prerelease}`] : [])],
    { unsigned, altered, foreign, coverage }));

  // ── the bare origin, and the user's clone at v9.0.0 ───────────────────────────────────────
  const origin = join(scratch, 'origin.git');
  phase('clone-bare', marks, () => gitRaw(['clone', '--quiet', '--bare', work, origin]));
  // Before anything reads it: a clone inherits nothing from its source's config, so the bare origin
  // arrives with git's defaults and its own housekeeping enabled. This is the repository the next
  // line reads from, and the one ARC-09-C34's failure was reading.
  disableBackgroundGit(origin);

  const user = join(scratch, 'user');
  phase('clone-user', marks, () => gitRaw(['clone', '--quiet', pathToFileURL(origin).href, user]));
  disableBackgroundGit(user);
  // The user's clone gets the same treatment: B06's migration runs the BUILT CLI, which imports
  // commander, and a design-only bootstrap never installs dependencies.
  phase(`modules-user-${modules}`, marks, () => placeModules(user, modules));
  git(user, ['checkout', '--quiet', 'v9.0.0']);
  git(user, ['config', 'user.email', 'f@example.com']);
  git(user, ['config', 'user.name', 'f']);

  // A `claude` on PATH, because the bootstrap's preflight requires one and a CI runner has none —
  // the upgrade's U6 is a real bootstrap and refuses to run without it, exactly as it would on a
  // user's machine. The FIXTURE supplies the prerequisite; the product does not skip the check.
  // AC 8 overrides this with a version below a release's floor.
  const bin = fakeClaude(join(scratch, 'bin'), '2.1.258 (Claude Code)');

  // ARC-09-C28 instrument, removed when the chore closes. One line per world, stdout only.
  marks.push(`TOTAL=${Math.round(Number(process.hrtime.bigint() - worldStart) / 1e6)}ms`);
  writeSync(1, `    world[${process.platform}] ${marks.join(' ')}\n`);
  return { scratch, work, origin, user, bin, licences };
}

/**
 * ARC-11-C6 step 6 — the world a user without a licence upgrades in. Its first release is the REAL last release that
 * runs without one (LAST_UNENFORCED_RELEASE, from this repository's own tag), and its second is this tree at 2.0.13,
 * the first that refuses. So an upgrade between them runs 2.0.12's U1 to U5 and its finish(), and 2.0.13's bootstrap
 * and doctor, which is the owner's own path. The tag has to be in this clone: CI's upgrade-e2e job checks out with
 * `fetch-depth: 0`, and a shallow clone is told how to fetch it.
 */
export async function buildEnforcementWorld(t, { modules = 'link' } = {}) {
  return buildTwoReleaseWorld(t, { from: LAST_UNENFORCED_RELEASE, to: '2.0.13', label: 'enforcement', modules });
}

/**
 * ARC-09-C140 — the world the owner upgraded in on 2026-10-14: a checkout on v2.0.13, whose U4 fetches no manifest
 * (2.0.13 predates ARC-11-C7), upgrading to this tree at 2.1.0-rc.1, the first release signed with one. The new
 * release's manifest is published to the world's own licences repository, as the owner's is, so U6's bootstrap can
 * fetch it, and `licences` is returned so a case can take it away (no network).
 */
export async function buildManifestWorld(t, { modules = 'link' } = {}) {
  return buildTwoReleaseWorld(t, { from: 'v2.0.13', to: '2.1.0-rc.1', label: 'manifest', modules, manifests: true });
}

/** The newest final release below `version`, of the tags given: the release a user of today upgrades from. `null` when there is none. */
export function newestFinalBelow(version, tags) {
  const parts = (v) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v)?.slice(1).map(Number) ?? null;
  const order = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
  const limit = parts(version);
  return tags.filter((tag) => parts(tag) && order(parts(tag), limit) < 0).sort((a, b) => order(parts(a), parts(b))).at(-1) ?? null;
}

/**
 * ARC-09-C191 — the world of the user who upgrades to this release: the PREVIOUS FINAL release, from its own tag, onto this
 * tree at the version it will be released as. So the previous release's own U1 to U5 meet what this one brings: its manifest,
 * its coverage, its tags. Both releases carry a signed manifest, the old one over its own coverage.
 *
 * The documentation moves with it, as it does between 2.2.6 and the release after it: the old release is bound to the last
 * commit that has a `legal/` folder and this one to the commit without (`tests/helpers/docs-fixture.mjs`).
 */
export async function buildPreviousReleaseWorld(t, { modules = 'link' } = {}) {
  const to = JSON.parse(readFileSync(join(REAL_ROOT, 'package.json'), 'utf8')).version.replace(/-.*$/, '');
  const from = newestFinalBelow(to, gitRaw(['tag', '--list', 'v*'], { cwd: REAL_ROOT }).split('\n').map((x) => x.trim()));
  if (from === null) throw new Error(`harness: no final release below ${to} is tagged in this clone — run git fetch --tags, then run again`);
  const world = await buildTwoReleaseWorld(t, { from, to, label: 'previous', modules, manifests: true, signFrom: true,
    pins: (upstream) => [upstream.withLegal, upstream.legalGone] });
  return { ...world, from, to: `v${to}` };
}

/**
 * ARC-09-C191's control, and it has to be refused: v2.2.0 onto a tree shaped as 2.2.1. That release read the manifest of another
 * with its own coverage and refused it at U4 (ARC-09-C192). A world in which it passes would not see that fault come back.
 */
export async function buildRefusedWorld(t, { modules = 'link' } = {}) {
  return buildTwoReleaseWorld(t, { from: 'v2.2.0', to: '2.2.1', label: 'refused', modules, manifests: true, signFrom: true });
}

/**
 * Two releases: `from`, a REAL tag of this repository, from its own tree, and this tree at version `to`. So an upgrade
 * between them runs `from`'s U1 to U5 and its finish(), and `to`'s bootstrap and doctor. The tag has to be in this
 * clone: CI's upgrade-e2e job checks out with `fetch-depth: 0`, and a shallow clone is told how to fetch it.
 * `manifests`: the world gets a licences repository, and `to`'s signed manifest is published in it; with `signFrom`, the one of
 * `from` too, over the coverage that release's own code has. `pins`: the corpus commits the two are bound to, from the upstream.
 */
async function buildTwoReleaseWorld(t, { from, to, label, modules = 'link', manifests = false, signFrom = false,
  pins = (upstream) => [upstream.pin, upstream.pin] }) {
  const marks = [];
  const worldStart = process.hrtime.bigint();
  try { gitRaw(['rev-parse', '--verify', '-q', `${from}^{commit}`], { cwd: REAL_ROOT }); } catch {
    throw new Error(`harness: ${from} is not in this clone — run git fetch --tags, then run again`);
  }
  const scratch = tempDir(`snowarch-${label}-`, t);
  const work = join(scratch, 'work');
  mkdirSync(work, { recursive: true });

  // The old release's own tree, from its tag: what a user on it has, not this tree with its version rewritten.
  // tar is given relative names from the scratch directory: under Git Bash `tar` is GNU tar, which reads
  // `C:\…` as a remote host (`Cannot connect to C: resolve failed`, run 38260110167), and Windows' own bsdtar
  // has no --force-local. A name with no colon is local to both.
  phase('tree-old', marks, () => {
    gitRaw(['archive', '--format=tar', '-o', join(scratch, 'old.tar'), from], { cwd: REAL_ROOT });
    execFileSync('tar', ['-xf', 'old.tar', '-C', 'work'], { cwd: scratch, stdio: 'pipe' });
  });
  const upstream = phase('corpus-upstream', marks, () => buildUpstream(join(scratch, 'corpus')));
  const [pinFrom, pinTo] = pins(upstream);
  const licences = manifests ? licencesRepo(scratch) : null;
  // Read before the tree is replaced: what `from` covers is said by `from`'s code, not by this tree's.
  const coverageFrom = signFrom
    ? (await import(pathToFileURL(join(work, 'tools/snowarch/lib/licence/manifest.mjs')).href)).COVERAGE : null;
  pointAtFixtureCorpus(work, upstream, { licences: licences?.url ?? null, pin: pinFrom });
  phase(`modules-${modules}`, marks, () => placeModules(work, modules));
  phase('gen-all-old', marks, () => regenerate(work));
  phase('git-init', marks, () => initFixtureRepo((args) => git(work, args), work, ['-q', '-b', 'main']));
  persistLongPaths(work);
  disableBackgroundGit(work);
  commit(work, from, pinFrom);
  await tagRelease(work, from.slice(1));

  // This tree at `to`. Everything the old one held goes first, so a file deleted since is not carried over.
  phase('tree-new', marks, () => {
    for (const e of readdirSync(work)) {
      if (e !== '.git' && e !== 'node_modules') rmSync(join(work, e), { recursive: true, force: true });
    }
    marks.push(`files=${copyTracked(work)}`);
  });
  pointAtFixtureCorpus(work, upstream, { licences: licences?.url ?? null, pin: pinTo });
  phase('rewrite-version-new', marks, () => rewriteVersion(work, to));
  commit(work, `v${to}`, pinTo);
  await tagRelease(work, to);
  if (licences) phase('manifests', marks, () => publishManifests(work, licences, [...(signFrom ? [from] : []), `v${to}`],
    signFrom ? { coverage: { [from]: coverageFrom } } : {}));

  const origin = join(scratch, 'origin.git');
  phase('clone-bare', marks, () => gitRaw(['clone', '--quiet', '--bare', work, origin]));
  disableBackgroundGit(origin);
  const user = join(scratch, 'user');
  phase('clone-user', marks, () => gitRaw(['clone', '--quiet', pathToFileURL(origin).href, user]));
  disableBackgroundGit(user);
  phase(`modules-user-${modules}`, marks, () => placeModules(user, modules));
  git(user, ['checkout', '--quiet', from]);
  git(user, ['config', 'user.email', 'f@example.com']);
  git(user, ['config', 'user.name', 'f']);
  const bin = fakeClaude(join(scratch, 'bin'), '2.1.258 (Claude Code)');

  marks.push(`TOTAL=${Math.round(Number(process.hrtime.bigint() - worldStart) / 1e6)}ms`);
  writeSync(1, `    ${label} world[${process.platform}] ${marks.join(' ')}\n`);
  return { scratch, work, origin, user, bin, licences, pins: { from: pinFrom, to: pinTo } };
}

/**
 * ARC-09-C212 — the home every product start here gives its child, and everything that child spawns: HOME and
 * USERPROFILE (what `homedir()` reads on POSIX and on Windows) and CLAUDE_CONFIG_DIR, in the world beside the user's
 * clone. Applied after the caller's `env`, so no case hands a child the developer's own home.
 *
 * The product reads the home once, in `bin/snowarch.mjs`, and the doctor opens `~/.claude.json` there (E-23, E-30).
 * Given the developer's home, a harness run read the developer's file: C210's probe printed the counts of its
 * credential-shaped keys into a test log. And E-27's `claude mcp get` rewrites that file while it answers when the
 * `claude` it finds on PATH is a real one (`tools/snowarch/lib/doctor/checks/host.mjs:187`); with this home, a real
 * CLI a future case reaches answers against the fixture's. `harness-shape.test.mjs` holds the class, and
 * `upgrade.e2e.test.mjs` the runtime.
 */
export function fixtureHome(user) {
  const home = join(dirname(user), `${basename(user)}-home`);
  const config = join(home, '.claude');
  mkdirSync(config, { recursive: true });
  return { HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: config };
}

/** The user's clone, bootstrapped design-only, with a v1 store beside it. */
export function bootstrapUser(user, { store = true, licence = {} } = {}) {
  // `spawnSync` and an explicit throw, not `execFileSync`: its error message names the COMMAND and
  // swallows the child's output, so a failure on a runner arrives as an unreadable command line
  // and no reason at all. The whole transcript goes into the error instead.
  const r = spawnSync(process.execPath,
    [join(user, 'tools/snowarch/bin/snowarch.mjs'), 'bootstrap',
      '--mode', 'design', '--yes', '--skip-claude-check', '--docs', 'sparse'],
    { cwd: user, encoding: 'utf8',
      env: licensedEnv({ ...process.env, CLAUDE_PROJECT_DIR: user, ...fixtureHome(user) }, { licence }) });
  if (r.status !== 0) {
    throw new Error(`the fixture bootstrap exited ${r.status ?? r.signal ?? 'abnormally'}:\n`
      + `${r.stdout ?? ''}${r.stderr ?? ''}`);
  }
  if (store) writeStore(user);
  return r.stdout ?? '';
}

/** Two instances, fixture credentials, schema v1 — the file the upgrade must not touch. */
export function writeStore(user) {
  const dir = join(user, '.local');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, 'instances.json');
  writeFileSync(path, `${JSON.stringify({
    version: 1,
    defaultInstance: 'pdi',
    instances: {
      pdi: {
        url: 'https://dev12345.service-now.com', environment: 'pdi',
        auth: { method: 'basic', username: 'fixture.user', password: FIXTURE_PASSWORD },
        preset: 'pdi-developer', toolPackage: 'full', maxRecords: 100, prodWriteAck: false,
      },
      other: {
        url: 'https://dev67890.service-now.com', environment: 'dev',
        auth: { method: 'basic', username: 'fixture.two', password: FIXTURE_PASSWORD },
        preset: 'read-only', toolPackage: 'full', maxRecords: 100, prodWriteAck: false,
      },
    },
  }, null, 2)}\n`, { mode: 0o600 });
  if (process.platform !== 'win32') chmodSync(path, 0o600);
  return path;
}

/**
 * `./snowarch <args>` in the user's clone, as a user would type it.
 *
 * Spawned, never imported: the command spawns `bootstrap` and `doctor` of its own, and a test that
 * called the function in-process would be exercising a different program from the one a user runs.
 */
export function snowarch(user, args, { env = {}, input = '', bin = null, licence = {} } = {}) {
  // The shim goes FIRST on PATH unless the caller brought its own environment: U6 runs a real
  // bootstrap, whose preflight wants Claude Code, and a hosted runner has none.
  const path = bin && !env.PATH
    ? { PATH: `${bin}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH}` }
    : {};
  const r = spawnSync(process.execPath,
    [join(user, 'tools/snowarch/bin/snowarch.mjs'), ...args], {
      cwd: user, encoding: 'utf8', input,
      // `licence: false` (ARC-11-C6 step 6): the fixture's keys are trusted and no licence is written, so the state is
      // `missing`, the path a user without a licence takes.
      env: licensedEnv({ ...process.env, CLAUDE_PROJECT_DIR: user, ...path, ...env, ...fixtureHome(user) }, { licence }),
    });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '',
    text: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

/** A PATH shim that makes `claude --version` answer whatever a test needs (AC 8). */
export function fakeClaude(dir, version) {
  mkdirSync(dir, { recursive: true });
  if (process.platform === 'win32') {
    writeFileSync(join(dir, 'claude.cmd'), `@echo off\r\necho ${version}\r\n`);
  } else {
    const p = join(dir, 'claude');
    writeFileSync(p, `#!/bin/sh\necho "${version}"\n`);
    chmodSync(p, 0o755);
  }
  return dir;
}
