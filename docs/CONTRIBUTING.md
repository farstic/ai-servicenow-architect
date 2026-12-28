# CONTRIBUTING

Thank you for considering a contribution. This project accepts contributions only from people
who have signed the Contributor Licence Agreement (CLA, `CLA.md`). The CLA keeps the project's
ownership clear and lets the author relicense future versions without tracking down every
contributor; without it, a pull request cannot be merged.

## Before your first pull request

1. Read `LICENSING.md` and `TRADEMARKS.md`.
2. Sign the CLA: copy `CLA.md`, fill in your details, and send the signed copy to the address in
   `NOTICE` (a scanned signature or a qualified electronic signature). For a contribution made on
   behalf of a company, the company signs the entity version.
3. Add your name to `CONTRIBUTORS.md` in the same pull request as your first change, with the
   line `I have signed the CLA on <date>`.

## What a pull request needs

- A branch off `develop`; `main` is never targeted directly.
- Failing tests first, then the change; the gates green: `npm test`, lint and `node scripts/docs.mjs verify`. The
  script runs the same check as `./snowarch docs verify`, which from 2.0.13 runs only under a licence in force, so a
  contributor without one uses the script (ARC-11-C6).
- A plan row or changelog line when the change is user-visible.
- No pinned model identifiers in agent files; no web tools; no client material (`clients/` is
  gitignored and must stay out).
- Every new source file carries the copyright header: these two lines, first in the file or right after its
  shebang, with `#` in place of `//` for `.sh`, `.py` and `.ps1`. `tests/source-headers.test.mjs` holds every
  owned source file to them, and every other tracked file that carries the first line, `dist/` included, to
  its current form.

  ```
  // Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
  // snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
  ```

## What is not accepted

- Material you do not have the right to contribute (code copied from a client engagement, from a
  product under another licence, or from a document you cannot redistribute).
- Changes that add a dependency on a service outside the local checkout and the user's own Claude
  account.
- Changes to `LICENSE`, `NOTICE`, `LICENSING.md`, `TRADEMARKS.md` or this file — those are the
  author's alone.

## Security

A vulnerability is reported privately to the address in `NOTICE`, not in a public issue.

---

The rest of this page is the maintainers' rulebook. First version, written at the ARC-01 close-out. It
records the conventions the foundation stories established and the reasons behind them — several exist
because something went wrong once.

---

## The review model

Work happens on an **ARC branch** (`arc-NN/<name>`), is **reviewed by the architect on a fresh clone**,
and reaches `develop` by **pull request**. `main` is created only at a **milestone merge, with the
owner's explicit approval**.

**Open the pull request as a draft at the first push of a story branch** — `gh pr create --draft --base
develop` with the story report as the body — and let the architect mark it ready and merge. CI triggers
on `pull_request` and on pushes to `main` and `develop` only, so until the pull request exists a work
branch has no build at all; and while it existed as both, one push started two full 25-job matrices for
the same commit, whose contention produced a real red build (2026-09-08 — see the teardown note under
*A spawned child is reaped before its temp directory is removed*).

**`main` exists as of 2026-09-08**, created from `793e58d` (the M1 milestone merge) once M1 was complete.
Recorded here as commands rather than as prose, so the next milestone repeats it instead of
reconstructing it:

```sh
git push origin 793e58d:refs/heads/main
gh api -X PUT repos/farstic/ai-servicenow-architect/branches/main/protection --input protection.json
gh repo edit --default-branch main
```

`protection.json` — the 12 required contexts are the `ci.yml` job names, not names invented for the
rule; a context that does not match a job name is a check that never reports and therefore never blocks:

```json
{"required_status_checks":{"strict":true,"contexts":[
  "test (ubuntu-latest, node 20)","test (ubuntu-latest, node 22)","test (ubuntu-latest, node 24)",
  "test (macos-latest, node 20)","test (macos-latest, node 22)","test (macos-latest, node 24)",
  "test (windows-latest, node 20)","test (windows-latest, node 22)","test (windows-latest, node 24)",
  "footprint (production install)","secret scan","plugin validate"]},
 "enforce_admins":false,"required_pull_request_reviews":null,"restrictions":null,
 "allow_force_pushes":false,"allow_deletions":false}
```

Proved rather than assumed: a force-push from a second clone is refused with **GH006**, deletion is
refused, `licenseInfo.key` reads `apache-2.0`, and CI on `main` is green. `enforce_admins:false` is
deliberate — the owner must be able to recover the branch without deleting the protection first.

**Never push to `develop` or `main` directly.** `develop` is protected (no force pushes, no deletions).

### Reporting a change

Two rules, both of which exist because a report was wrong in a way that looked right.

**Verify a push against the remote, never against the exit code.** `git push origin <branch>` pushes that
*ref*, not `HEAD`; if the branch ref is stale and already matches the remote, **the push is a no-op and
exits 0**. A report once said "pushed" on that basis while four commits sat on the wrong local branch.
The proof is:

```sh
git ls-remote origin refs/heads/<branch>
```

**Paste the literal command with its real output.** Not "PASS". A criterion once gained a clause that was
reported as passing and had never been executed — it returned 0 because the term it grepped for is
spelled differently in the file it grepped. And **if a report says a check is *automated*, it names the
file and the test, greppably**: a check that lives only in someone's shell history is not automated, and
that has happened here too.

---

## The roster lives in one place

**Skills and agents live only under `.claude/`; there is no mirror and no sync step.** The engine used
to commit a byte-identical copy at `skills/` and `agents/`, kept equal by `scripts/sync-agents-skills.sh`
and a pre-commit hook — and the gates scanned the *mirror* while Claude Code read `.claude/`. ARC-02-S01
deleted the mirrors, the sync script, the structure gate and the hook chain, and rewrote every path
reference. `tests/engine-config.test.mjs` keeps the counts honest: it asserts `engine.config.json`'s `roster` (29 skills, 9 agents) against the files actually on disk, so a lost or duplicated skill fails the build rather than drifting in prose.

## Versioning

**One version of record: the `version` field of the root `package.json`.** It is mirrored byte-exactly in
`packages/snowarch/package.json`, `tools/snowarch/package.json` and the `**Version:**` marker line in
`CLAUDE.md`. `tests/version-consistency.test.mjs` fails on any divergence, on a missing marker, on a
*duplicated* marker, and on a version token smuggled back into `CLAUDE.md`'s heading.

**Never edit a version by hand.** `scripts/release.mjs` (ARC-09) becomes the only writer. Before it
exists, a version change is a deliberate edit to all four places in one commit, with the test run.

Context for why this is enforced rather than trusted: P-12 counted **five** version counters in the
engine and P-19 **five more** in the server.

---

## What must never be committed

`.local/` (the per-checkout store; ADR-0004 puts `instances.json` there at mode `0600`), `clients/`,
`deliverables/`, `memory/`, `.env`, `.claude/settings.local.json`, and `reports/` — that last one is
ignored because it may quote live instance data, and it was deliberately kept when ARC-01-S07's exact
list would have dropped it.

`tests/never-commit.test.mjs` enforces this, and `tests/no-real-hostnames.test.mjs` additionally checks
that **no hostname in the tree is one the maintainer actually uses** — comparing against sources that are
never committed, reporting counts only, and *skipping with its reason* on a machine that cannot see them.

**`git add -f` does not help you.** The test scans `git ls-files`, so a force-added file is *more*
visible, not less: it fails the build by name. If a file genuinely belongs in the repository, the answer
is to change `.gitignore` in a commit someone reviews.

Two mechanical notes worth knowing:

- **`node_modules/` with a trailing slash does not ignore a *symlink* named `node_modules`.** A trailing
  slash matches directories only; pnpm and some yarn layouts symlink their store. Both forms are listed.
- **The credential scan is heuristic on purpose.** Structure is the real defence (D-04's store location);
  the scan is the net under it. Its allowance is four named rules — an all-caps token, a lowercase
  snake/kebab word, an **exact** generic word, and a named-fixture set with recorded provenance — rather
  than a prefix list that grows. Exact match, not prefix, so a real value merely *starting* with a
  generic word is still flagged.

---

## Engagements and memory

- **One checkout per engagement:** `git clone https://github.com/farstic/ai-servicenow-architect.git acme-architect && cd acme-architect && ./bootstrap.sh` (`.\bootstrap.cmd` on Windows). Every engagement clone is bootstrapped and has its instance added in its own wizard — `./snowarch instance add`, or `./snowarch instance import --from-legacy` while migrating — and nothing is copied from another clone.
  Each checkout has its own `.local/instances.json` and its own `clients/acme/` — the confidentiality
  firewall is the directory boundary (D-04's rationale, ADR-0004).
- **`clients/<name>/` is gitignored** and never `git add -f`-ed. Move an engagement by copying the
  folder, and verify with a checksum listing — `docs/MIGRATION.md` steps 1 and 4 have the commands
  for both shells.
- **Instance-specific values — URLs, sys_ids, usernames — are never committed.** They have three
  homes: connection details (URL, username, password) in the product's own state in `.local/`
  (store, config, doctor cache, audit log), written only by `snowarch` and the server; engagement
  facts you want to keep — sys_ids, record numbers, group names — in `clients/<name>/memory.md`
  (see the next bullet); and your own working preferences, which belong in Claude Code's auto
  memory and not in any file in the checkout.
- **`memory/MEMORY.md`, the old engine convention, is retired.** If you have one, move it to
  `clients/<name>/memory.md` — gitignored with the folder — and ask Claude to read it when it is
  needed. `memory/` stays in `.gitignore` as a safety net for a checkout that still has one.
- **`scratchpad/`, `deliverables/` and `diagram-preview/` from the old engine belong under the
  engagement too** (`docs/MIGRATION.md` step 4). Only `deliverables/` is still ignored: `scratchpad/`
  and `diagram-preview/` are visible to git here, and the never-commit tracked-path scan does not
  name them, so a stray copy at the root is one `git add .` from being committed.
- **Never put engagement content in `docs/`, `governance/`, `.claude/skills/` or `.claude/agents/`.**
  Those are product files: they are in every checkout, and one of them is in every other engagement.
  A client-specific skill (`docs/CLIENT-ONBOARDING.md` §7) has no home under `.claude/skills/` either,
  committed or not: the doctor's E-17 and `tests/engine-config.test.mjs` count that directory against
  `engine.config.json`'s roster, so an extra one is `` `roster.skills` 28 ≠ 29 found `` — a FAIL. Keep it
  under `clients/<name>/` and ask Claude to read it when the engagement is loaded.

**Two things about auto memory that this rule depends on**, both from Claude Code's own documentation
rather than from us — its location and behaviour are Claude Code's to change, so no path for it
appears in this repository. Open it with `/memory`, which lists the memory files and offers to open
the folder.

*It is per repository and machine-local.* Every worktree and subdirectory of one repository shares a
single auto memory directory, and nothing is shared between machines. So "one checkout per
engagement" means a separate **clone** — two `git worktree` siblings of one clone would share their
notes, which is the one arrangement this rule is written to prevent.

*Its index file is also called `MEMORY.md`.* That is a coincidence of naming, not the same file: the
retired one lived at `memory/MEMORY.md` INSIDE the checkout and was ours; Claude Code's lives in its
own directory outside the checkout and is Claude's. Retiring the first does not mean moving it to the
second — it means the notes it held are either engagement content, which belongs in
`clients/<name>/memory.md`, or working preferences, which Claude records on its own.

---

## The live E2E secrets — names only

`e2e-live.yml` runs the wizard against a real instance nightly, on the default branch only, one system after
the other, because the three share one account. Its first step asks the instance without a password until it
answers, at most five minutes; "the instance did not answer" means that nothing was tested (ARC-09-C360). It reads
five repository secrets, and this list is the whole of what a maintainer has to create:

| Secret | What it is |
|---|---|
| `SNOW_E2E_URL` | the instance origin, `https://<host>`, no path |
| `SNOW_E2E_USERNAME` | an account on that instance — a PDI account, not a customer's |
| `SNOW_E2E_PASSWORD` | its password |
| `SNOW_E2E_OAUTH_CLIENT_ID` | optional; case 5 skips without the pair |
| `SNOW_E2E_OAUTH_CLIENT_SECRET` | optional |

**Names only, here and everywhere.** No value of any of these belongs in a file, a pull request, a
transcript or a run record — `tests/workflows.test.mjs` allows exactly these five names in exactly
that one workflow, and a sixth, or one of them elsewhere, fails the suite.

Locally the same values come from a `0600` file pointed at by `SNOW_ENV_FILE`, never a `.env` in the
working directory: a file the tools pick up by walking the tree is a file that ends up in a tarball.

**What a live case may spell, and what it must be given.** The file runs only at night and only with an instance, and until 2026-11-15 the
schedule ran a branch from September, so a case written by hand drifts from the product unseen (ARC-09-C278, ARC-09-C286).

- **None of the wizard's words.** A pattern a case waits for and a line it asserts is asked of the product: `probe-text.ts` for a probe line,
  `wizard-scripts.ts` for the prompts of the pseudo-terminal cases (`PASSWORD_PROMPT`, `authFailedRetry(n)`, the retry menu's own order). A unit
  test runs each of them through the real wizard in every pull request (`probe-text.test.ts`, `wizard-scripts.test.ts`); a script that waits for
  words the wizard does not print stops there, naming the prompt, and does not wait out a timeout at night.
- **A licence, for every start of the CLI.** From step 4b the CLI refuses `instance` without one (exit 3). The cases that go through `cli()`
  and those that go through `runInPty` take `licensed()`, the fixture licence of `licensedEnv`: signed by a key made for the run and trusted through
  a `NODE_OPTIONS` hook, so a CI job needs no licence of its own, no secret and no file in the repository. The spawn-class guard
  (`tools/snowarch/tests/licence-spawn-class.test.mjs`) reads a call to `runInPty` as a start, as it reads one to `child_process`.

## Secret scanning

CI runs `gitleaks` over the **full history** on every push. Two allowances, and they are different kinds:

- **`.gitleaks.toml`** excludes `vendor/ServiceNowDocs` by path — ServiceNow's own corpus, which trips
  **592** default rules (526 of them `curl -u user:password` examples in the REST API pages). The path is
  listed *before* ARC-03 creates it, so that merge cannot turn CI permanently red.
- **`.gitleaksignore`** lists **four findings by fingerprint** (`commit:file:rule:line`), each with its
  own comment. Not by rule id, which would blind the scan to every future finding of that kind; not by
  path, which would blind whole documents.

**Fingerprints go in `.gitleaksignore`, not in the TOML.** A `fingerprints` key inside `[allowlist]` is
not part of gitleaks' schema: it is **silently ignored**, so the config reads as correct and changes
nothing. That was caught only by re-running the scan locally.

**A value that cannot be certified as fabricated is rewritten out of history, not ignored.** ARC-01-S03
found a `SERVICENOW_CLIENT_SECRET` whose shape was indistinguishable from a real one; it was removed from
every commit with `git filter-repo --replace-text` before the import. Sanitising only the tip is *not*
sufficient — an import brings all ancestors, and a scan of the sanitised artefact still found the value
in the initial commit.

---

## CI runners and the footprint gate

The job table lives in [CI matrix](#ci-matrix) — this section is the runners underneath it and the
one gate whose number needs explaining. `.github/workflows/ci.yml` is the only workflow that gates a
pull request; it reads no secret.

| Job | What |
|---|---|
| `test` | 3 OSes × Node 20/22/24, `fail-fast: false`: `npm ci --ignore-scripts`, `assert-clean`, `lint`, `type-check`, `test` |
| `footprint` | production install, gated on **summed file content** |
| `secret scan` | `gitleaks` over the full history, pinned to v8.30.1 |
| `plugin validate` | advisory; pinned to `@anthropic-ai/claude-code@2.1.258` |

**The footprint gate names its metric, and that matters.** `du` block-rounds and its semantics differ per
OS — the same tree reads **72 MB by `du` and 57.3 MB by summed content**. The gate sums content with
`node:fs` and prints the number it compared, so the figure is identical on every cell. ARC-04-S01's
dependency prune is expected to take it to ~27 MB.

**Runner images resolved on the first green run** ([run 34164741254](https://github.com/farstic/ai-servicenow-architect/actions/runs/34164741254), 2026-09-07, 12/12):

| Cell | Platform | Node |
|---|---|---|
| `ubuntu-latest` | `linux x64` | 20.20.2 · 22.23.2 · 24.20.0 |
| `macos-latest` | `darwin arm64` | 20.20.2 · 22.23.2 · 24.20.0 |
| `windows-latest` | `win32 x64` | 20.20.2 · 22.23.2 · **24.19.0** |

The `-latest` aliases move without notice; these labels are recorded so a future red run can be
attributed. **Note the Windows cell resolved Node 24 to 24.19.0 while the other two got 24.20.0** — the
matrix is not as uniform as `[20, 22, 24]` suggests.

**The Windows cell is not the "no Git Bash" proof.** The hosted image ships Git Bash. What that cell
proves is narrower: no step calls a POSIX shell (Q-B). The genuine no-Git-Bash test needs a machine
where the shell is absent — ARC-09-S08 built it, and there are now two: `bootstrap (no-gitbash,
windows-latest)` and the four `windows-native` cells, which strip Git Bash from `PATH` and drive
the product entirely through `.cmd`.

**A test that starts Windows PowerShell 5.1 from node gives it an environment without `PSModulePath`.**
On a hosted Windows runner a job's default shell is `pwsh` (PowerShell 7), which puts its own module folders
in `PSModulePath`; a node process started from it hands the variable to a `powershell.exe` child, which finds
PowerShell 7's `Microsoft.PowerShell.Security` first and cannot load it: `The 'ConvertTo-SecureString' command
was found in the module 'Microsoft.PowerShell.Security', but the module could not be loaded`. Measured on
windows-latest during ARC-09-C272: `powershell.exe` run by pwsh itself works, run from a node child it fails,
with `PSModulePath` removed it works, and moving `TEMP`, `TMP` and `TMPDIR` the way `npm test` moves them
changes nothing. `windowsPowerShellEnv()` in `tests/windows-store-acl.test.mjs` is the helper that does it.

**A test that starts a process as another local account uses `System.Diagnostics.Process`, never `Start-Process -Credential`.**
On windows-latest the second-account case of `tests/windows-store-acl.test.mjs` failed four times in about three
hours (2026-11-12: develop's push run on node 20 and node 22, #578 on node 24, and develop's next push run in
`release-dryrun (windows-latest)`), each time on its first launch, right after the account was made: `Start-Process : Cannot process request because the process (N) has exited`.
The cmdlet creates the child with `CreateProcessWithLogonW` and then looks it up by its id: PowerShell 7's
`Process.cs` calls `Process.GetProcessById` and then reads `process.Handle`, and .NET Framework's
`Process.GetProcessHandle` throws that message for a process it opens by id and finds already exited. A
`cmd.exe /c type` of a small file is gone in milliseconds. Windows PowerShell 5.1's own code is closed and was
not read; its message and exception type are that path's. `Process.Start` with a `ProcessStartInfo` (`UserName`,
`Domain`, `Password` as a `SecureString`, `UseShellExecute = $false`, `RedirectStandardOutput`, a working
directory the account can enter) keeps the handle `CreateProcessWithLogonW` returned, so `WaitForExit()` and
`ExitCode` do not depend on the child still being there; read the output to the end before waiting.

Measured on windows-latest during ARC-09-C274 (scratch branch `scratch/c274-probe`): the old call threw once
in 228 runs of the case, on the first run of one replica while the engine suite was starting, with CI's exact
message, and not in the other 227 (idle, under synthetic CPU load, under the suite, at suite start-ups); the new
call threw in none of 430 runs; 800 bare launches per method of a child that exits at once threw in neither. With the lock
planted out of the harness the case fails 80 of 80, so the control still bites. The probes did not reproduce
CI's frequency (three of the six Windows cells of the two runs that hit it), so the fix rests on the mechanism and
on the absence of the call that threw, not on a measured rate. The cmdlet also builds the account's profile, which the new call does not:
each old run left a 1,317 MB profile on `C:` and took about 17 s (20 runs took `C:` from 28.7 GB free to 2.5 GB,
and the 24th run of a loop failed with "There is not enough space on the disk"), where 20 new runs left no
account, no profile and `C:` as free as before (31,660 MB), at about 1.3 s a run. A hosted runner is thrown away;
a machine that is not (a self-hosted runner, or a contributor who sets `GITHUB_ACTIONS=true` to run the case,
which is skipped otherwise) would have lost the disk.

**If a macOS cell ever needs to be cheap:** the repository is public, so hosted runners cost nothing
today. Should it ever become private, scheduling macOS on `main` only is the lever — recorded as an
option, not a default.

---

## Tests

**Before you write a test to a proposed check, test the check.** A check written from a file is a
hypothesis about the tree: it can name a CI cell that cannot contain the number it asks for, quote
a sentence the product never says, describe a capability neither side has, or propose a fixture
this repository's own lint refuses. Fourteen did, through ARC-09 and the rc.2 run order — one would have
cost a full CI run to find out, and one was found only by running it, because a check can also be
wrong by quietly doing nothing. The rule, the four shapes and one
worked example of each are in the preamble of `docs/plans/06-ACCEPTANCE-PLAN.md` — kept in one
place on purpose, so this pointer cannot drift from it.

That preamble carries a companion rule with the same remedy: **a stale record is not only a false
statement, it is an instruction** — a finding marked resolved in one cell while other cells still
prescribe the disproven step will send the next person to do it. So resolving a finding means
sweeping every cell that repeats it, not only the cell that reported it, and pinning a load-bearing
claim with a test that reds when the tree moves.


**The upgrade harness builds a whole tree, and the guard on it is a subset.** `tests/upgrade/` is
excluded from `npm test` (it builds git worlds and costs minutes) and runs in `upgrade-e2e` on three
OSes. `harness-shape.test.mjs` produces a RELEASED tree there — the release's own writers, then the
tag — and runs the tests whose subject is what a tree looks like: changelog, version literals,
version tag, validation shape, docs links, legacy names, never-commit. Not the whole suite, and the
clearest reason is `engine.config.json validates against its schema`: the schema requires an
`https://…git` corpus upstream, and the fixture points at a local bare repository because it must
work with no network. Both are right and they cannot both hold. The full suite inside a fixture
asserts a real checkout, which is not the question the guard is asking.

**Every source scan has the same shape.** Strip comment lines first — in a comment a command is the
lesson, in code it is the call, and this arc mistook one for the other four times (ARC-09-S09,
C17b, C19, C14). Exempt the scanning file by name with the reason: a scan that flags its own
description of what it looks for is a scan nobody can act on. And its control asserts BOTH
directions — a planted violation is caught, a correct line is not — plus that real files were seen,
so a regex that stopped matching cannot report nothing and pass.

**A fixture never lets git read the machine.** `-b <branch>` on every `init`, `-c user.name` and
`-c user.email` on every commit, `GIT_CONFIG_GLOBAL` pointed at an empty file where a global config
could interfere, and `core.autocrlf` set only where the test is about line endings. Three fixtures
in ARC-09 passed locally and failed on the runners because the short form of a git command took a
default from somewhere outside the test: the harness identity (ARC-08-S05, no global config on a
fresh runner), `os.devNull` as a config path (ARC-09-C13 — `\\.\nul` on Windows, which git cannot
open), and a bare repository's HEAD following `init.defaultBranch` while its only branch was `main`
(ARC-09-C14 — twelve cells red with `src refspec main does not match any`). The `init` half of this
is checked mechanically by `tests/precondition-asserts.test.mjs`; the rest is this sentence.

**A test never re-implements a renderer's format — it imports it.** Three clocks in one arc say this
is a real habit: ARC-09-C3 proved "no network code" with a wall-clock threshold, C4 judged a raw
median against a budget, and C18 normalised step durations with a regex that knew one of the
formatter's two shapes. The third stopped a release: the gate ran the suite on a loaded machine, a
step that usually takes 200 ms took a second, `(1 s)` did not match `/\(\d+\.\d+ s\)/`, and a
comparison failed on a clock rather than on the thing it was comparing. If a test needs to remove a
rendered value before comparing, the pattern lives beside the code that renders it and the test
imports it — `withoutDuration` in `tools/snowarch/lib/steps/format.mjs` is the shape to copy.
`npm test` at the root runs `tests/run.mjs` (engine) and then each workspace's own suite.

`tests/run.mjs` computes its file list **in Node rather than with a shell glob**: on Windows npm runs
scripts through `cmd.exe`, which does no glob expansion, and whether `node --test` expands a glob itself
varies by Node line.

**A timing assertion is a real assertion — fix the subject, not the budget.** A wall-clock check runs
inside a runner that is saturating every core, so it measures contention as well as the thing timed.
That is not a reason to loosen it: when `engine-lint`'s 5 s budget failed at 5055 ms, the standalone
run was 2.9 s and 2.1 s of it was L03 scanning ~400 regexes over every line of every file. The budget
was right and the check was slow — a prefilter took the whole lint to ~0.2 s, and the assertion that
caught it would have gone red on the Windows cell first. Before touching a budget, time the parts.

**And the other half of the same rule:** time the parts first; when the parts are fast and the budget
is what fails under contention, the budget *is* the subject — a wall-clock limit inside a parallel
runner measures contention as well as its subject. That is the snowarch suite's 5 s default, which
failed on three different tests across four runs while their real costs were ~220 ms and ~1 s. A green
CI cell is not evidence against it either: a 2-core runner spawns fewer workers and contends less, so
it says something about the runner, not about the suite.

**And the rule those two converge on: no unit test asserts a wall-clock** (ARC-09-C24). Budgets live
in `scripts/ci/banner-timing.mjs` and `scripts/ci/check-timings.mjs` — their own jobs, run on a known
cell, reporting a median rather than one sample. A test under `tests/` asserts STRUCTURE. Six went at
once, five of them found by grep after the fifth failed a release: the SessionStart hook's fast-path
(`r.ms < 1000`) and re-run (`< 3000`) budgets, its watchdog's `< 2000` — `path: 'timeout'` on the next
line already said the watchdog fired — the doctor registry's `--quick` 3 s budget, `docsStatus`'s
300 ms one and `syncCorpus`'s 60 s no-op detector. Each was standing in for a fact the code already
reports, and the replacements read it: the banner returns which branch answered, `docsStatus` leaves
`citations`/`fileCount`/`sizeBytes` `null` for work it did not do, `syncCorpus` prints one
`[docs] <phase> … N s` line per unit of work and zero lines IS the no-op. Where the claim is only
"it terminates", the bound is the SPAWN's (`timeout` + `killSignal`, then assert the child was not
killed), not a comparison against a number — `tests/contract/engine-lint.test.mjs` is the shape to
copy, control included. If a test has no such fact to assert, it asserts nothing about time.

**A fixture does what the product does, including the parts a record says are unnecessary**
(ARC-09-C27). The corpus submodule's longest page is 197 characters, and ARC-00's S-07 record is quoted around
the repository as having REFUTED the need for `core.longpaths` on Windows. Its own words are
narrower and worth reading before relying on them: *"the `core.longpaths` control did NOT reach
MAX_PATH, so AC 2 is unanswered for a real install path."* The control never reached the limit, so
the question was left OPEN, not closed — and left open about a real checkout, where
`D:\a\<repo>\<repo>\vendor\ServiceNowDocs\markdown\alpha\` leaves the path inside 260. The
upgrade fixture is not a real checkout: it runs under `C:\Users\RUNNER~1\AppData\Local\Temp\…`,
about 103 characters before the corpus path begins, so the same file lands at roughly 285 and the
margin the record measured was spent before the checkout started. The product carries
`-c core.longpaths=true` on every corpus git call; the fixture did not, and one Windows cell went
red on a tree green everywhere else. The record was not wrong — it was about a different path.

**And the failure it produced is the reason a symptom is not a diagnosis.** A parent repository
prints ` M vendor/ServiceNowDocs` for THREE different situations — content modified, HEAD moved off
the gitlink, or a file that never checked out — and the same two characters for all of them. That
message cost a round trip through CI to ask which. The fixture now asks the submodule directly
(its own `status --porcelain`, `HEAD` against the recorded gitlink, and `core.longpaths`), asserts
each separately at the point the corpus is materialised, and **logs the answer on every run,
including green ones** — a diagnostic that only prints on failure gives you nothing to compare the
red run against.

**A skipped test states its reason, and the reason is load-bearing.** Two skip deliberately today — the
`docs/CHANGELOG.md` ordering guard (the imported changelog reads *ahead* of the root version because the
product renumbered downward at the merge; it becomes a live assertion when ARC-09 regenerates the file)
and the `vendor/ServiceNowDocs` gitlink check (ARC-03 creates it). **A check that passes because its
subject is absent is not a check** — hence a skip with a reason rather than a silent pass.

**Run `gitleaks` after committing, not on a staged tree.** `gitleaks git` walks **commits**; staged and
unstaged changes are invisible to it, so a clean local run on a tree you have not committed proves
nothing about what CI will scan. Writing this very paragraph proved it: the sentence above originally
quoted the offending line verbatim, a local scan of the staged tree reported zero findings, and CI went
red on the quoted text — the documentation of the false positive reproduced the false positive. Note
also that a rewrite is not optional when this happens: a follow-up commit leaves the line in history,
where `gitleaks git` keeps finding it.

**Run the suite after `git add`, not before.** `tests/no-legacy-names.test.mjs` scans `git ls-files`,
so an untracked file is invisible to it. In ARC-02-S02 a new module carrying a forbidden token passed
locally and turned all nine CI cells red — `npm test` on an unstaged tree is simply not the check CI
runs. The same applies to any test that walks the tracked set rather than the working directory.

**Ask what shape the fixture cannot produce.** The single most repeated defect in this repo is a test
that passed because its fixture could not express the failing input. `mkdtempSync` only ever makes 0700
directories, so a test of the directory-mode rule went green against a rule that was wrong (ARC-04-S02).
A fake checkout created *inside* a fake HOME cannot exercise path masking, because the mask matched HOME
first and the checkout branch never ran (S02). No preset grants WRITE alone, so a tool declared `write`
that actually demanded SCRIPTING was never asked the one question that would expose it (S08). In each
case the assertion was reasonable and the fixture was the problem. Before trusting a green test, name
the input it cannot construct.

**Network tests use a closed loopback port — never `.invalid`, never port 1 or 9.** An unresolvable
hostname costs a DNS round-trip per call (about 1.4 s), which turned a ~130-call security sweep into a
four-minute test of the resolver (ARC-04-S10). And Node rejects the low well-known ports outright with
"bad port" *before* the request layer, so a test pointed at `127.0.0.1:1` never exercises the timeout or
retry path it was written for, while looking as though it did. A high closed port (49151) refuses in
about 20 ms and goes through the real code path.

**Tests are type-checked, and the coverage gate runs in CI.** `tsconfig.json` excludes `tests/`, so a
`@ts-expect-error` type test was passing by never being compiled — `npm run type-check` now runs
`tsc --noEmit` twice, the second time against `tsconfig.tests.json` (ARC-04-S06). Separately, `npm test`
was `vitest run`, so the per-file coverage thresholds were configured and never enforced; it is now
`vitest run --coverage` (S03). A gate that is not wired to a command is documentation.

**Probe scripts are Node, not shell.** GNU-only `sed -i` and `\s` forms silently no-op on macOS's BSD
`sed` — no error, no match, and a "fix" that changed nothing (found by the architect during ARC-04-S06).
The same applies to `python str.replace`, which returns the string unchanged when the indentation does
not match: assert on every replacement, or edit by line index.

**Negative cases run in CI, not by hand.** Where a criterion asks "does X fail when it should", the test
mutates an in-memory copy or a throwaway `git init` under `os.tmpdir()`. The working tree is never
dirtied. And a fixture has to be able to fail: a `ghp_` token of 36 identical characters is *not* caught
by gitleaks — the rule has an entropy threshold — so a naive fixture would have "proved" the scan works
while proving nothing.

---

## Roster lint — the SK-xx and AG-xx rule ids

Every skill and agent in `.claude/` is linted on every push. Each rule has a stable id; a failure quotes
it, so `git grep SK-04` finds both the rule and the tests that prove it. The rules are functions in
`tools/snowarch/lib/lint-rules.mjs` — deliberately *not* inlined in the test bodies, because the negative cases in
`tests/lint-negatives.test.mjs` must run **the same code** as the real-tree checks. A negative case that
re-implements its rule proves only that the re-implementation works.

| id | rule | why |
|---|---|---|
| SK-01 | `name` is a slug equal to the skill's directory | a mismatch registers the skill under a name nothing references |
| SK-02 | `description` present, ≤ 500 chars unless allow-listed | the description is what the model routes on; the allow-list is a ratchet ARC-02-S03 empties |
| SK-03 | no unquoted `": "` in `name`/`description` | a YAML plain scalar ends at `: ` — this is the hazard that stopped `now-assist-specialist` registering |
| SK-04 | `version` lives at `metadata.version`, as semver | a top-level `version:` is rejected by claude.ai uploads (S-13) |
| SK-05 | no unknown top-level frontmatter keys | an unrecognised key is silently ignored, so a typo'd rule never takes effect |
| SK-06 | every skill ships an `EXAMPLES.md` | the roster's own standard |
| SK-07 | directory count matches `engine.config.json` `roster.skills` | one number, one place |
| SK-08 | no skill name collides with a Claude Code built-in command | the built-in wins and the skill is unreachable |
| SK-09 | no retired vocabulary under `.claude/` — the token list is `RETIRED` in `tools/snowarch/lib/lint-rules.mjs`, not repeated here | the v3 rebuild dropped the old permission-tier and product names; the rule stops them coming back while ARC-02-S06 sweeps the governing documents. Spelling the tokens in prose would trip the separate legacy-name ratchet, which is the point of keeping one source of truth |
| SK-10 | every `.claude/…`, `governance/…`, `templates/…`, `docs/…` path quoted in a skill body, agent body or governing document resolves | a dead path routes the reader — or the model — to nothing |
| SK-13 | each project skill's `description` ≤ 250 chars, and the roster's together ≤ 7,500 — `lintDescriptionBudget`, `tests/skill-description-budget.test.mjs` | Claude Code's 30,000-character listing budget counts the user's own skills too (S-13 measures the whole session); the engine bounds its share |
| AG-01 | `name` equals the agent's file stem | as SK-01 |
| AG-02 | `description` present, no unquoted `": "` | as SK-03; the orchestrator dispatches on this text |
| AG-03 | explicit `tools:` list, no `mcp__*`, no `Agent`/`Task` | **an agent with no `tools:` key inherits everything, MCP tools included** — a sub-agent must not hold instance access, and must not dispatch sub-agents |
| AG-04 | `model: inherit` | a pinned model id rots; enabled by ARC-02-S04 |
| AG-05 | `skills:` preloads existing roster skills | enabled by ARC-02-S04 |
| AG-06 | combined description budget under the sub-agent threshold | every agent description sits in the main context |

Two more tests carry no rule id, because the ARC-08 doctor does not quote them: a **ratchet** asserting
the SK-02 length allow-lists never grow (ARC-02-S03 empties them), and a **pending** check recording the
49 retired-vocabulary hits still in `CLAUDE.md` and `README.md` — SK-09's own surface is clean, so the
rule is enabled rather than deferred, and the outstanding sweep is reported instead of hidden.

An SK-09 exemption is anchored to **both a file and a substring of the matching line**, never a line
number, so it cannot drift onto a different line as the file is edited. There is one today: an ITOM
worked example quotes a customer's own "Tier 1 Strict / Tier 2 Standard / Tier 3 Relaxed" CI
classification, which is the client's vocabulary, not the engine's retired permission model. A test
asserts that exemption actually suppresses something — an allow-list entry that exempts nothing is dead
weight pretending to be a decision.

AG-04 and AG-05 are **written but switched off** behind `ENFORCE_S04` in `tests/agents-lint.test.mjs`,
because ARC-02-S04 makes the content change they require. They are not merely skipped: a companion test
asserts the *known-bad* state (all agents still carry a pinned model id, none preload skills), so fixing
the agents early fails that test and points at the switch, rather than letting a disabled rule pass
quietly over an already-clean tree.

### Updating the contract pin

`packages/contract/required-tools.json` declares what the engine's texts and skills depend on — the
tool names, the gate each is *expected* to carry, and the sha256 of the server contract they were
written against. It exists because `execute_script` was once renamed to `snow_fluent_script_exec`
**and re-gated in the same change**, and nothing on the engine side noticed (`00` §8).

After any change to `packages/snowarch/dist/contract.json`:

```sh
node packages/contract/pin.mjs          # proposes, then asks
node packages/contract/pin.mjs --yes    # proposes and applies
```

It prints a proposal first and writes nothing until you agree — and on a non-TTY (CI, a hook, an
agent) it exits **2** rather than deciding for you. Exit **0** applied, **1** refused, **2** cannot
run, **3** aborted.

Two things it refuses to do on its own:

- **`MISSING <name>`** — a tool the engine depends on is not in the contract. Never auto-resolved:
  either it was renamed, and the texts that cite it need updating too, or it was removed, and
  somebody has to decide what the engine does instead.
- **`REGATE <name>: expected …, server declares …`** — the gate or `mutates` changed. Accept it
  deliberately with `--accept-regate <name>…`, **and name each one in the commit message**.
  Accepting means the engine now expects the server's declaration, and a re-gate can change what a
  user is asked to approve.

`SNOW_CONTRACT_PATH` and `SNOW_PIN_PATH` override the two files, for fixtures. Use **both** when
demonstrating a re-gate: with only the first, the run writes its conclusion about a fixture into the
committed pin — which is how a demonstration of criterion 4 left the real file claiming
`snow_fluent_script_exec` is `write`, and the next honest run then refused.

`npm run lint` validates the file against its schema. The unit test proves it is *self-consistent*;
ARC-05-S03's L07 proves `serverKey` matches `engine.config.json`; ARC-05-S08 proves the gates match
the running catalogue. Three checks, three reasons to go red, deliberately not one.

### The engine lint

```sh
node packages/contract/lint/engine-lint.mjs [--json] [--root <dir>] [--only L01,L03]
```

Exit **0** pass · **1** findings · **2** cannot run. The third is separate on purpose: a missing
`dist/contract.json` means the check never happened, and a caller that read that as a pass would be
reassured by silence.

| Id | Checks |
|---|---|
| `L01` | every `snow_*` token in an engine text is a tool in `dist/contract.json`, with the nearest real name as a hint |
| `L02` | every `mcp__…__` prefix equals the one `engine.config.json` declares |
| `L03` | no retired name outside the files where naming the past is the job |
| `L07` | the registration key agrees across `engine.config.json`, `required-tools.json`, `dist/contract.json` and `.mcp.json` |
| `L11` | the pin's sha still describes the committed contract |

ARC-08's doctor imports these modules and reuses the ids, so `--json`'s shape
(`{ checks: [{ id, status, findings: [{ file, line, message }] }] }`) is a contract with that story.

**One definition of clean.** The scan set lives in `lib/scan.mjs` and nothing else defines it — no
hand-written `grep -r` anywhere should be enforcing a different one, because two definitions is how
a sweep gets declared done against the narrower of them. `docs/plans/**`, `docs/spikes/**` and
`docs/CHANGELOG.md` are **history** and exempt from the name checks: the spike records cite old
prefixes *as measured evidence*, and rewriting them would destroy the record.

Two ways a file may legitimately name a dead thing:

- **The historical marker** — an HTML comment reading `retired-name` then `historical`, honoured only in
  `docs/ARCHITECTURE.md`, `docs/decisions/**` and `docs/CHANGELOG.md`, and only for *identifiers*. A
  tool name is never excused: no sentence makes a name the server answers with `UNKNOWN_TOOL` safe to
  cite.
- **`POLICY_FILES`** in `lib/scan.mjs` — files whose *subject* is the list of dead names. A test that
  asserts which words are retired must contain them; a fixture must contain the defect it detects.
  The line to hold is that naming the dead thing is what the file is *for*, not merely convenient.

**L01, L02 and L03 are reported, not required, until ARC-02-S12 sweeps the tree.**
`scripts/ci/lint-name-summary.mjs` prints a `SUMMARY` line and exits 0; S12 flips one named constant
there and the same command becomes blocking. Requiring them today would make every unrelated PR ship
past a red check, which is how a check stops being read.

### Never edit `retired-names.json` by hand — generate it

```sh
node packages/contract/gen-retired-names.mjs           # write it
node packages/contract/gen-retired-names.mjs --check   # CI; exit 1 when stale, naming the key
```

It merges three sources, each authoritative for a different kind of dead name:

| Source | What it holds |
|---|---|
| `packages/snowarch/tool-rename-map.json` | tools that were **renamed** — the value is what replaced them |
| `packages/contract/retired-identifiers.json` | identifiers that were never tool names: the old product name, the old MCP prefixes, the old package path. Hand-authored; no build artefact knows them |
| `packages/snowarch/retired-tools.json` | tools that were **registered and then removed**. The server answers them with `UNKNOWN_TOOL`, so they are retired — but nothing replaced them, and their value is the literal `(removed)` |

Two shapes are load-bearing and easy to break:

- **No metadata keys, not even `$schema`.** The file is read by `grep -f <(jq -r 'keys[]' …)`, so
  every key is a forbidden word. A `$schema` key would make every file mentioning a JSON schema fail
  the sweep.
- **A rename whose destination was later removed collapses to `(removed)`.** `generate_report` →
  `snow_rpt_report_generate` → gone. Left as a chain, the file would send a reader of the old name
  to one that also does not exist — and the second hop is the one nobody checks.

A **second** rename of the same tool is expressed as a **new key** in the rename map, never by
changing a value. The generator refuses a replacement that is itself retired, which is what that
mistake looks like.

Bare `snow-mcp`, `servicenow-mcp` and `@farstic/snow-mcp` are deliberately **not** retired: they are
legitimate in history sections and ADRs, they are ARC-10's legacy-store detector strings, and the
npm record D-01 forbids touching has to stay nameable. Only the `mcp__…__` prefixes and
`packages/snow-mcp` are. A test asserts both halves, so a tidy-up has to argue with it.

### Evidence, not reasoning

A criterion is reported as passing only by pasting the command and its actual output. Reasoning that
it would pass is not evidence, and a report that reads as evidence when it is not is worse than no
report — the reader stops checking.

Two incidents. In ARC-01-S08 a positive clause was reported as PASS having never been run. In
ARC-04-S09 a `grep | sed` pipeline was reported as "exit 1, no matches" when the `$?` read belonged
to `sed`, not to `grep`; the answer happened to be right and the check was not the one claimed. Write
the output to a file and check the exit status of the command you mean, or make the command the last
in the pipeline.

The same applies to a push. `git push` exiting 0 is not proof the remote moved — an ARC-01-S03 push
was a no-op against a stale ref and was reported as done. `git ls-remote origin refs/heads/<branch>`
is the proof, and it goes in the report.

**A control must not run while uncommitted work sits in a file it will restore.** Every control here
is degrade → the named test fails → restore, and the restore is usually `git checkout --`, which
takes the file back to the INDEX. Twice in ARC-09/ARC-07 that silently reverted an unrelated fix
sitting unstaged in the same file, and the second time `git status` printed the evidence into a
report nobody read. Commit first — a `wip:` commit folded in afterwards with `git reset --soft` is
enough — then degrade, then restore. The claim is about the ref either way: `git show <ref>:<path>`,
not the working tree.

**`git add -A` can commit the corpus submodule, and it did.** `.gitmodules` pins
`branch = australia` and the submodule's URL is HTTPS, which this machine cannot reach — so
`git submodule update --checkout --quiet` FAILS SILENTLY here, leaves the working tree on whatever
commit it was already on, and the next `git add -A` stages that gitlink into an unrelated commit. In
ARC-09-C64's PR it shipped `df4afacf` in place of the pinned `68c0d112` and failed **25 CI cells** on a
change that touched one Markdown file. `tests/engine-config.test.mjs` catches it — and the local gate
skipped it, because the commit was "docs only" and I never looked at the file list. So: **the gate is
chosen from `git diff --cached --name-only`, never from what the change was meant to be.** Read the
staged list before every commit; `vendor/ServiceNowDocs` appearing in it means the full suite, not
`lint`. Never pass `--quiet` to a submodule update — the failure is the whole message.

**IT HAPPENED FIVE TIMES IN THE NIGHT OF ARC-07-W17, so there is a tool now: run a control through `node scripts/ci/control.mjs`.** It takes `--file` (repeatable), `--degrade "<command>"` and `--test "<command>"`, and it REFUSES to start if any of those files has uncommitted changes or differs from the checkpoint commit; it PRINTS the checkpoint sha before it changes anything; it restores BY THAT SHA rather than by `HEAD`, so a commit made mid-run cannot move the target; and it VERIFIES the restore, because a restore that silently failed is the same loss again. Exit 0 is a VALID control, **1 is INERT — the test passed while the product was degraded**, which is the result worth knowing and the one this programme keeps meeting — 2 is a refusal, 3 means the restore did not verify and there is work to do by hand. The rule below still stands and the tool is how it is kept.

**AND A CONTROL CAN BE INERT IN TWO DIFFERENT WAYS, which is worth knowing before you trust one.** The first is the exit-1 kind the tool reports: the test passed while the product was degraded, so it never saw the degradation. The second the tool CANNOT report, because it looks like success — **a degradation that changes more than one thing proves that AT LEAST ONE of its edits matters, and says nothing about which.** ARC-07-C31 added a `TypeError` rethrow to `recordedMode` and I ran a control that removed the rethrow AND dropped a required argument in one edit. It went VALID, I credited the rethrow, and the architect then found that removing the rethrow ALONE was inert across the whole suite — the red had belonged to the argument the whole time. **So a control degrades ONE thing.** If a fix has two parts, it takes two controls; and when a valid control is the only evidence for a claim, check that its degradation touches nothing but the claim.

**It happened a THIRD time in ARC-07-W12, with the paragraph above already on this page**, so the
rule is restated as an ORDER rather than a caution: the first control of a row runs *after* the
commit, and the commit is of work already green. What went wrong was not forgetting to checkpoint —
it was running controls on a row that felt too unfinished to commit, so there was no index to restore
to, and `git checkout --` took two product files back to the state before the row began while the
test file, untouched by the restore, stayed green enough to hide it. The tell is `git status` showing
only the test file. A rule read three times and broken three times wants a mechanism, not a fourth
reading: a `scripts/ci/control.mjs` that refuses to degrade a file `git status --porcelain` reports as
dirty would make the ordering unbreakable, and is worth its own row.

**Write the case at the level a user reaches the code, and let it fail before the mechanism exists.**
A test written just below the seam you are building proves the seam and not its use: ARC-09-C52's
binding and ARC-07-C9's wiring both passed every test while their only caller was deleted. Writing
the site-level case first makes that omission impossible rather than merely findable by review.

### Never edit `packages/snowarch/dist/` — build it

`dist/` is **committed** (ARC-04-S13), so a clone plus `npm ci` is a runnable live install with no
build step and nothing for a first-time user to get wrong. The price of a build artefact under
version control is that it can go stale, and the only thing that makes it honest is that CI can
rebuild it and prove the bytes match:

```sh
node scripts/build-dist.mjs          # rm -rf dist → tsc -p tsconfig.build.json → extract-tools
git add packages/snowarch/dist
```

The `dist-check` job runs exactly that on three OSes and then `git diff --exit-code --
packages/snowarch/dist`. A source change without a rebuild fails it with *"dist/ is stale — run
node scripts/build-dist.mjs and commit"* and a `--stat` of the files that differ.

Three things make the output reproducible, and each is load-bearing:

- **`tsconfig.build.json`** turns off `sourceMap` and `declarationMap` (they embed paths and roughly
  double the artefact), sets `newLine: lf`, and keeps comments — `dist/` is what an `npx` user reads
  when something breaks.
- **`typescript` is pinned exactly**, no caret. A minor upgrade regenerates every file in `dist/`;
  that is a deliberate maintainer commit, not something a fresh `npm install` should do to a
  contributor mid-PR.
- **`.gitattributes`** marks `dist/**` `linguist-generated=true text eol=lf`. Without the LF rule a
  Windows checkout rewrites every line and `dist-check` is red there for line endings alone.
  `merge=ours` is deliberately **not** set: it resolves every `dist/` conflict silently in favour of
  the current branch, which is how a stale artefact gets merged with nobody seeing it.

Every source PR now carries a `dist/` diff. `linguist-generated` collapses it in review.

### Never spawn `npx` (or any `.cmd`) from a build or test script

Node refuses to `spawnSync` a `.cmd` without a shell — `EINVAL` — and `npx` on Windows *is*
`npx.cmd`. Passing `shell: true` fixes the spawn and hands cmd.exe the argument quoting, which is the
other half of the same problem. Run the tool's own JS entry point with `process.execPath` instead:
`node node_modules/typescript/bin/tsc …`. It has no shell, no `.cmd`, and it is unambiguously the
pinned local copy rather than whatever `npx` would resolve. ARC-04-S13's first build script called
`npx tsc` and was red on all three Windows cells while green on six others.

### A tool that is on PATH and did not answer is not a tool that is missing

`makeExec` (B00.mjs) answers a probe with three different facts, and a caller that tests only `found` and `ok` merges two of them: the
tool is not on PATH (`found: false`); it is on PATH and did not answer inside the 10 s budget (`timedOut`), exited with a status
(`status`) or could not be started (`code`); or it answered. A sentence for the second says where the tool was found and what it did,
and never says to install it: a Windows end user's first `upgrade` printed `installed: not found — install Claude Code` for a Claude
Code that printed its version 0.18 s later (ARC-09-C269). Ask `claude --version` through `probeClaude`, which asks twice when the tool
is there and silent and returns the clause every caller quotes. A new probe of a tool on PATH reads `timedOut`, `status` and `code` the
same way and takes a test for each, through the `resolve` and `exec` seams and never a real tool. The path in the words comes from the
`which()` the product resolved with, so an expectation takes it from there and carries no POSIX literal.

"Not on PATH" is itself two facts (ARC-09-C270): Claude Code is not installed, or its native installer put it in `~/.local/bin` (`%USERPROFILE%\.local\bin`
on Windows) and PATH does not name that folder, which the installer does not always add. A sentence for the second says where it is and what to add to
PATH, and never says to install it, since the reader has just done that. `probeClaude` returns it as `offPath` from `exec.nativeInstall`, so a new site
that reports "not found" asks through `probeClaude` and never tests `found` itself; the words and the fix for each platform are data in `remedies.json`
(`claudeCode.offPath`) and are generated into both launchers. A test hands in its own `exec` or its own `exists`, so no case depends on what the machine
it runs on has in `~/.local/bin`.

### A macOS setting is read behind a seam, and `defaults` does not obey `HOME`

`defaults read com.apple.finder <key>` answers for the account that runs it, and it ignores `HOME`: measured on macOS 26.5.2, an empty `HOME`
still printed the real answer (ARC-09-C305). So a test cannot fake a setting by faking the home folder, and it must not call the real reader
to find out. The rule takes the reader as a seam (`read` in `IcloudSeams`, `packages/snowarch/src/store/icloud.ts`) and a case asserts which
keys it was asked for, as the rows of `icloudFolders[]` in `packages/snowarch/tests/fixtures/cloud-sync-paths.json` do; an empty list is how a row
says that no process was started. The one case that runs the real reader holds only its shape (a string or `null`, never a throw), because this
machine's setting is not the runner's. The keys are Apple's and undocumented (`FXICloudDriveDesktop`, `FXICloudDriveDocuments`, `1` while
"Desktop & Documents Folders" is on, measured on macOS 26 only), so the rule counts exactly `1` as on and anything else as off: a key that is
renamed must degrade to the silence there was before, never to a false warning. The process is started only after the path says that the setting
could matter, and a check that starts it is not a quick one (`runner.mjs`): the doctor's E-34 is the full doctor's, and E-25 stays the path-only check.

### A private folder is made by makePrivateDir

A folder the product keeps private — `.local/`, its logs, the licence state, the doctor's cache, the store's own folder — is made with
`makePrivateDir` (`tools/snowarch/lib/private-dir.mjs` for the engine, `packages/snowarch/src/store/acl.ts` for the server) and never
with `mkdirSync(dir, { mode: 0o700 })` by hand. On POSIX the two are the same call. On Windows the mode is ignored, and a folder made
directly under `C:\` hands `BUILTIN\Users` read and `Authenticated Users` modify to what is made in it (ARC-09-C272), so the helper locks a
folder it CREATES to the account and SYSTEM, by SID: `icacls <path> /inheritance:r /grant:r *<SID>:(OI)(CI)F *S-1-5-18:(OI)(CI)F`. It locks
what it created and nothing it found. A folder that was already there is the user's, and its lock is `instance add`'s (a credential is being
stored, and it says what it changed) and `doctor --fix`'s (F9), never a side effect of writing a cache. `tests/private-dir-guard.test.mjs`
searches the tree for a folder made by hand and allows the two helpers; `tests/private-dir-parity.test.mjs` holds them to one command. A case
gives the helper its own lock tools and never runs icacls; the one that does is `tests/windows-store-acl.test.mjs`, which runs on Windows only.

### Never mutate a shared build artefact in a test

A test that edits `dist/` — even one that restores it in a `finally` — cannot be isolated by cleaning
up, because vitest runs test files in parallel workers and the *window* is the problem, not the
residue. ARC-04-S12's doctor test did exactly that and made `tests/contract.test.ts` fail in 2 of 6
full runs, in a file that story never touched. Copy the artefact and run against the copy; the copy
has to live **inside** the package, because Node resolves dependencies by walking up from the module
and a copy in `os.tmpdir()` dies with `ERR_MODULE_NOT_FOUND`.

### A test removes every temp directory it makes — `npm test` counts what is left

`npm test` runs both halves with `TMPDIR`, `TMP` and `TEMP` pointed at one directory made for the run. When
the halves are done, it fails if anything named `snowarch-*` is left in that directory, and it names each
entry (`scripts/ci/test-all.mjs`, ARC-11-C1). The directory itself is removed afterwards.

The test that made a fixture removes it:
- in the engine suites, with `tempDir(prefix, t)`, whose `t.after` runs on failure too;
- in vitest, explicitly, in `afterEach`.

`trackTempDir`'s exit handler is only a backstop, and a vitest worker does not reliably reach it. On #403 the
licence fixtures relied on it and left 26 directories behind, where every PR since ARC-07-C43 had measured
none.

### `SNOWARCH_STATE_ROOT` — where `.local/` goes, for a test that runs the real CLI

Everything the product writes lives under `.local/`: the bootstrap state, the instance store, B07's
config, the doctor's cache and its inputs, the upgrade check, and one log per command run. All of it is
named in **`tools/snowarch/lib/local-paths.mjs`**, which is the only place that builds those paths —
build one by hand and it stops following the rule below. Each helper asks `stateRoot()` in
`config.mjs`, which answers `SNOWARCH_STATE_ROOT` when it is set and the repository root when it is not.

**What it is for.** A suite that spawns the real `bin/snowarch.mjs` cannot be pointed away from this
checkout with a `cwd` — see the section below for why — so it sets the state root instead. Call
`useStateRoot()` once at the top of the file (`tools/snowarch/tests/helpers/state-root.mjs`): it makes a
private temp directory, tracked and removed with the rest of the fixtures, and covers both the children
it spawns and any product function the file calls in-process with the real root.

**Two things it deliberately does not do.**

- It does not capture a caller that passes its own root. `statePath(fixture)` is still under `fixture`,
  set or not, so the hundred-odd cases that write into a temp tree are untouched — and a case that
  means to redirect the real root has to say so.
- It does not move the checkout's own files. The doctor's staleness inputs mix `.local/` state with
  `.mcp.json`, both settings files and `engine.config.json`; the first follows the state root and the
  rest stay in the repository. A redirect that moved all six would look for files that are not there,
  call every input changed, and re-run the doctor for ever.

It is a **test and CI seam**, not a way to relocate a real installation: nothing in the product sets it,
no launcher passes it, and an installed checkout keeps its state beside itself.

### A test that spawns the CLI writes into THIS checkout's `.local/` — and a `cwd` will not stop it

`npm test` leaves a `.local/` at the repository root, and `assert-clean` cannot see it because
`.local/` is gitignored. Measured by per-file bisect in a fresh `git worktree` that had none: five
suites, eight files — `tests/doctor/framework.test.mjs` (`logs/doctor-*.log`),
`tools/snowarch/tests/cli.test.mjs` (`logs/mode-*.log`), `instance-root-entry.test.mjs` and
`store-root-entry.test.mjs` (two logs each), and `b08-verify.test.mjs`, which writes
`doctor-last.json`, `doctor-last.inputs.json` and `upgrade-check.json`.

**Giving the child a temp `cwd` does not help, and that is by design.** `config.mjs` derives `root`
from that file's own location, never `process.cwd()`, so that a CLI invoked from a subdirectory still
finds the corpus and the contract — which means a spawned child discovers the same checkout and
writes the same `.local/` wherever it is standing. The only thing that redirects it is a root the
command is *given*: pass a fixture root to the helper you are testing (`statePath`, `cachePath`,
`storePath`, `createLogger`'s `logRoot`) and assert against that, or pass `noFile` for a run that
should write nothing.

**A spawn of the real bin has a seam now, and it is one line.** `useStateRoot()` at the top of the file
— see `SNOWARCH_STATE_ROOT` above — sends everything that run writes to a private temp directory. The
five suites named above use it, and `tools/snowarch/tests/cli.test.mjs` carries the case that proves it:
a spawned `mode sideways` leaves the checkout's `.local/` byte-for-byte as it was and its log under the
state root instead. Prefer calling the command's module with a root of your own where you can; where you
genuinely need the real bin, that line is what keeps the run out of this checkout.

### Report paths with forward slashes, on every platform

A tool that prints `governance\mcp-protocols.md` on Windows and `governance/…` on Unix produces
output that cannot be diffed between CI cells, and a reader who pastes one into a `grep` on the
other gets nothing back. Normalise once, where the path is produced — and write path *literals* in
exemption lists with `/` rather than building them with `join()`, or the comparison silently changes
which files are checked at all. ARC-05-S03 went red on three Windows cells for this; ARC-04-S13 had
the same class in a source scan.

### Never derive a path from a file URL's `pathname`

`new URL(import.meta.url).pathname` is `/C:/…` on Windows — a leading slash before the drive letter,
which is not a filesystem path. Use `fileURLToPath(import.meta.url)`. ARC-04-S12 shipped the wrong
form; nine green cells on macOS and Linux said nothing while all three Windows cells spent 223 seconds
timing out and reporting a broken installation on a good one. `tests/doctor/doctor.test.ts` scans the
source for the bad form, so the class is caught on the platforms that do not have the bug.

### Pin a dependency against the floor you advertise, not the floor CI happens to run

ARC-04-S11 needed `undici`. The newest major, and the one after it, both declare an `engines.node`
above this package's stated floor of 20.0.0 — and `undici@7` would have **passed CI**, because the
`node 20` matrix cell resolves to a current 20.19+. Read `engines` before choosing, and record the
version and the reason.

### The force-push rule of record

**Never on `develop` or `main`.** On an ARC or chore branch, only your **own unmerged** commits, always
with `--force-with-lease=<branch>:<the sha you expect to replace>`, and always stated in the report —
a rewrite nobody mentions is a rewrite nobody can review.

It came up in ARC-04-S08: a pushed commit failed the secret scan on a false positive — a constant whose
name ended in `_KEY`, assigned a slash-separated string, which `generic-api-key` reads as a credential —
and the choice was to amend or to add a `.gitleaksignore` fingerprint. The fingerprint is pinned to the commit sha and would have
been a permanent suppression entry for a line that no longer exists, so the commit was amended and the
constant renamed to `META_CAP_FIELD`. The rule is the general form of that: prefer rewriting your own
unmerged history over leaving a permanent exception behind, and never rewrite anyone else's.

### Every PR carries its own status update

A story PR that does not update its status is incomplete and comes back as rework, exactly like a
missing test (owner directive, 2026-09-08). Three places, in the same PR as the work:

- the story's row in `docs/plans/05-STORY-INDEX.md` → `Done (<date>)`,
- the status table in that ARC's `README.md`,
- the milestone counter in `docs/plans/04-ROADMAP.md`.

Status filled in later is status nobody can trust; the point of the rule is that the plan is never
describing a state the repository is not in.

### `gh pr edit` can leave a pull request's body unchanged — update it through the API

`gh pr edit 403 --body-file pr-body.md` left the body unchanged on #403 (ARC-11-C1, 2026-10-10). It printed:

```
GraphQL: Projects (classic) is being deprecated in favor of the new Projects experience … (repository.pullRequest.projectCards)
```

`gh pr edit` reads the pull request's classic project cards, which GitHub is retiring. Update the body
through the REST API instead:

```
gh api -X PATCH repos/farstic/ai-servicenow-architect/pulls/403 -F body=@pr-body.md
```

Use your pull request's number and body file. Then read the body back with `gh pr view 403 --json body`,
whichever command you used: only the body read back shows that the update landed.

### Citing code in a plan row — the expression, not the line

A row in `docs/plans/**` cites code by **identifier or expression**, never as `path/file.ext:NNN`.
Write `` `finish()` `` , or the expression itself in backticks — `` `state?.mode === 'live' ? 'live'
: 'design'` `` — or any string a reader can grep. All three survive the file moving under them; a
line number does not.

The reason is the one `tests/one-remedy.test.mjs` already gives for keying its allow-list on a
needle: *a line number is a fact about everything above it*. An unrelated insertion higher up
silently repoints it, and the reader who notices is taught to re-number rather than to read.

This is not hypothetical. ARC-09-C44 cited `upgrade.mjs:416` for where the mode is chosen; ARC-09-C46
inserted a function above it two PRs later, and 416 became an unrelated `rev-list --count`. The row
still looked precise. **The citation that rots is worse than no citation, because it reads as
checked.**

**The rule forbids one use, and there are four.** `file:line` under `docs/plans/` is one of:

1. **A pointer into this tree's current code.** The only kind that rots silently, and the only kind
   this rule is about. Rewrite it as an identifier or expression.
2. **Provenance — a tree this repository does not contain**: the imported source repos, or a file at
   a frozen tag. It cannot rot here, because the file is not here to move, and the line number is
   part of the evidence about what was found where. **Keep it**, and say the foreignness in the
   sentence around it (`snow-mcp's src/cli/config-store.ts:97, at the import commit`, `the engine's
   README.md:490`) so nobody reads a historical record as a live pointer and goes looking. A
   colliding filename does not make it local: `docs/plans/00-CURRENT-STATE-ANALYSIS.md` is a dated
   audit of the two OLD trees, and its `CLAUDE.md:325` is the engine's file, not this one's.
3. **Specimen or expected output — in a fence, a cell, or a sentence.** An acceptance row is
   `| id | what | command | expected |`, and a
   cell reading `README.md:18, docs/INSTALL.md:12` is what the `grep` in the same row is asserted to
   print. That is not a citation pointing at code, it is the assertion — and the run recomputes it,
   so an edit above cannot rot it. **Keep it.** Rewriting one destroys the check. The same holds
   inline and in fences: `L01 FAIL governance/mcp-protocols.md:57 token…` mid-sentence is a sample of
   what the linter prints, and a fenced `DEAD …/SKILL.md:41` line is a specimen of a tool's report
   format. Rewriting either corrupts a specification of an output.
4. **A pointer into this tree's PAST.** A story that describes deleting something cites what it
   deleted: `package.json:54-55` named two `keywords` entries that story removed, and
   `packages/snowarch/README.md:83-85` named text it replaced. There is no expression to cite,
   because the expression is gone. **Keep it**, and say it is the tree as that story found it —
   inventing a present-tense citation would put a false fact into a historical record.

Measured once, on 2026-09-19, so the scale is known rather than guessed: 326 `file:line` tokens
under `docs/plans/`, of which 51 are kind 1. The other 275 are kinds 2, 3 and 4, and a sweep that
treated them as kind 1 would have rewritten an audit's evidence and broken seven acceptance checks.

**Why the rule exists, measured rather than argued: of those 51 live citations, 12 had already
drifted — and every one still read as precise.** `package.json:54` pointed past the end of its file;
`docs/spikes/OWNER-SITTING.md:150` pointed at a blank line. Nothing failed and nothing warned,
because nothing checks. The twelve are listed with what each landed on in **ARC-01-C7**, together
with the method — a hand reading of all 51, after an automated check was tried and discarded.

A row that *reports* a rotted citation quotes it verbatim; those tokens are evidence, not pointers,
and a later sweep must leave them alone. ARC-01-C7 says so in its own text, because the one way to
destroy that finding is to enforce this rule on it.

**No test enforces this.** One was considered and refused: a check that every cited path exists, and
is long enough to have that line, catches deletion only — it passes happily while a live number
points at the wrong code, which is the whole failure mode — and it would teach exactly the
re-numbering reflex the rule exists to remove. This one is held by review.

### Before you push

```
npm run lint          # gen:check, the workspace lints, the engine's L01-L11
npm run type-check    # tsc --noEmit, and again for the test tsconfig
npm test              # BOTH halves: the engine suite and every workspace's, whatever either says
npm run contract      # the contract gate
claude plugin validate .claude/skills --strict
claude plugin validate .claude/agents --strict
```

**Run all four npm scripts, and stage your changes first.** Two of them answer a question `npm test`
does not, and both have let a defect through to CI:

- `type-check` is its OWN step in the `test` job (`ci.yml`: `npm run lint`, `npm run type-check`,
  `npm test`, in that order), so a type error is invisible to a local `npm test` that passes.
  ARC-08's acceptance PR shipped three `TS2578: Unused '@ts-expect-error' directive` that way.
- The legacy-name ratchet reads the working tree, and until ARC-10-C1 it read the INDEX — a run
  before `git add` scanned neither new file. Staging first is no longer load-bearing, but it is
  still what makes a local run and CI's run ask the same question.

**`tests/upgrade/` is not in `npm test`, so changing what it covers means running it yourself.** Run
`node --test --test-concurrency=2 tests/upgrade/*.test.mjs` plus `node scripts/ci/assert-clean.mjs`
before you push a change to `tools/snowarch/lib/commands/upgrade.mjs`, `lib/bootstrap.mjs`,
`lib/plan.mjs`, `lib/state.mjs`, `lib/steps/` or `tests/upgrade/` itself — `plan.mjs` and `state.mjs`
because `upgrade` prints that plan and reads that state, which is how each of them reached the list.
The `upgrade-e2e` CI job has no `paths:` filter and runs on every push and pull request regardless;
this is about learning it locally rather than from a red cell twenty minutes later.

**`npm test` prints a table, and it is there because the gate used to shrink silently (ARC-09-C64).**
The script was `node tests/run.mjs && npm test --workspaces --if-present`, so a failure in the first
half withdrew the second — on this machine that is S-13's skill-listing budget, one environment-bound
case, withdrawing 1463 vitest cases from every run — and nothing in the output said so. It cost the
programme twice: once here, and once on the Windows cells in ARC-07-W7, where three assertions were red
and a fourth was latent behind the same `&&`. **A CI log is a list of what broke FIRST, not a list of
what is broken.** So `npm test` is now `node scripts/ci/test-all.mjs`, which runs every half whatever
the previous one did, banners each half before it runs, and ends with

```
npm test — every half ran; here is what each one said
  engine      node tests/run.mjs                    →  FAIL (exit 1)
  workspaces  npm test --workspaces --if-present     →  ok
```

Read it as: a half shown as `ok` RAN and passed, and **a half missing from the table did not run.** When
you add a suite, add it to `STEPS` in that file — never with `&&`, `||` or `;` in a package script, which
`tests/test-all.test.mjs` refuses for every script whose name contains `test`.

`actionlint` is a separate job and is NOT installed here: if you edit a workflow, the shell body is
judged by shellcheck through actionlint on CI. Write the script so `shellcheck -s sh` would pass —
no `ls | grep` (SC2010), every variable quoted (SC2086) — or install shellcheck and run it on the
extracted body. ARC-08's acceptance PR was red on exactly those two rules.

CI runs all of these. `--strict` promotes warnings to failures — S-19 found it rejects a missing `author`
where the component type requires one — so the strict form is the one worth running; the lax form lets a
warning through unnoticed. The `plugin-validate` job is no longer `continue-on-error`: a real validation
failure turns the workflow red. What it will not do is go red because the CLI is missing — the install
step tolerates failure and the validate steps are guarded on `claude` being on `PATH`, so an unreachable
registry logs `claude CLI not available on this runner (S-19)` and skips. It is now one of the **12 required status
checks on `main`** (see "The review model"), alongside the nine test cells, the footprint job and the
secret scan.

---

## Writing a skill description

A skill's description is what the model routes on, and every description in the roster is sent to
**every** session. That makes it a shared, finite resource: Claude Code applies a **total** listing
budget across all skills in a session — the engine's, the user's own, and the bundled ones — and when
the total is exceeded it truncates descriptions and drops some to empty. The CLI says so itself:

```
[WARN] Skill listing over budget: 42 skills, 34399 chars > 30000 budget — descriptions will be
       truncated. Run /skills to disable some, or raise skillListingBudgetFraction in settings.
```

That is the mechanism behind P-09, confirmed and closed as spike S-13. The consequence is the rule:
**the engine controls only its own share of the budget**, so a description that is longer than it
needs to be spends a user's headroom, not just its own.

The recipe, applied to all 28. **The `description:` in each `SKILL.md` frontmatter is the text** —
there is no second copy. (This sentence used to point at `scripts/maint/descriptions.mjs` as "where
the text lives", and that file's own header said the opposite: *"NOT a second source of truth …
SKILL.md frontmatter is authoritative for every description, and a copy that outlived the rewrite
would drift from it silently."* It was a pointer at a copy the copy disclaimed; the file was one of
the one-time migration scripts and went with them at ARC-02's acceptance.)

1. **Sentence 1 — the trigger sentence.** `Use when …` for builders, reviewers and consults;
   `Mandatory gateway for …` for the five Domain Experts. Name the domain nouns a user would actually
   type — tables, products, artefact names.
2. **Sentence 2 — what it produces.** The artefact name. Gateways: *Produces the 5-Part Constraint
   Envelope.* Where it fires is in `## Triggers`, under **Fires:**.
3. **Sentence 3, optional — the one boundary** that prevents mis-routing.

Hard limits, enforced by SK-02, SK-11 and SK-13: **≤ 250 characters** per description and **≤ 7,500** for the
roster's descriptions together (SK-13, ARC-09-C164; SK-02's 500 stays the outer bound), no ServiceNowDocs paths, no
§1.1 mechanics, and no keyword lists. Keep every trigger noun that `governance/taxonomy.md` §4 lists for the skill:
shortening a description must not drop one, because a dropped noun is a routing defect. Quote the scalar whenever it
contains `: ` (SK-03).

Nothing is deleted to hit the limit. The keyword list, the firing statement and the "not this skill"
boundaries move into a `## Triggers` section, which is every SKILL.md's first H2:

```markdown
## Triggers

**Keywords:** <comma-separated, the terms a user would type>

**Fires:** <routing-time consult | post-build consult | Phase 1 Step 5 + Phase 2 Step 4 gateway | on demand>

**Not this skill:** <the boundary sentences that used to live in the description>
```

Verify with `node scripts/ci/skill-listing-check.mjs`, which reads the CLI's own registration log
rather than asking a session to describe itself — a model that omits a long description is
indistinguishable from a description that was never registered.

**Skills load from every `.claude/skills` between the working directory and the filesystem root**, not
only the one in the project you are in. Clone the engine beneath a folder that already carries a
`.claude/skills` and a session loads *both* rosters, spending the listing budget on both. The CLI
prints the walk-up in its debug log:

```
[DEBUG] Loading skills from: … project=[<project>/.claude/skills, <ancestor>/.claude/skills]
```

This is why the listing check chooses its scratch directory only after inspecting that directory's
ancestors, and refuses to report a number when the debug log names any root but its own. A measurement
taken in a polluted location does not fail loudly — it silently counts too many.

## Citations

Every citation in the roster is a full `markdown/<area>/<page>.md` path that exists at the pinned
corpus commit. Three shapes are **not** citations the gate can check, and all three were repaired in
ARC-02-S03:

- a bare `foo.md`, with no path at all;
- an area-prefixed but rootless `platform-security/access-control/foo.md`, which looks checkable and
  is not — the gate's pattern requires the `markdown/` root, so such a token is neither checked nor
  warned, and a reader trusts it anyway;
- a directory citation missing the same root.

The second shape is caught by **SK-12** using `findRootlessCitations`. Its allow-list has a ceiling of
one, and that one entry is the deliberate counter-example below.

One more bare `foo.md` is read, since ARC-09-C281: a name in backticks in a comma list after a full citation, as in
``markdown/a/b/x.md``, ``y.md``. It is the page `y.md` in the folder of the full path before it, and `docs verify` checks it like
any citation. The list runs over a comma, "and" and "or" and nothing else; a glob, a placeholder or braces in a folder name give
no folder, and a repository file name ends the list. The Stop hook, which reads an answer, still takes full paths only.

`node scripts/docs.mjs verify` reports `checked` / `dead` and warns on each unrepaired citation. It
warns rather than fails, because the fix is prose. One token is deliberately left unrepaired: the
security skill names `servicenow-platform/security/` as the path ACLs are *not* under. A citation
quoted to be contradicted must stay wrong.

## ServiceNow names

A cited page that exists does not make the names around it real. `docs verify` also reads every
snake_case name in `.claude/skills/**` and `.claude/agents/*.md` and looks it up, whole, in the bundled
corpus (`tools/snowarch/lib/docs/identifiers.mjs`, ARC-09-C81). It prints
`identifiers: checked N | unexcused M` beside the citation line and fails on any unexcused name. A name
whose first segment is one of the 36 declared platform namespaces (`sn`, `cmdb`, `sys`, `sc`, …) is a
claim about the platform, and the corpus not having it passes only as:

- **the corpus's own name** — replace it, and cite the page that names it;
- **a snowarch tool** — read from the contract, never from a list;
- **the marker** — `not documented in the bundled corpus — verify on the instance` on the same line,
  for a platform object the cone does not document;
- **a family** — written `<stem>_*`, over at least two corpus names beginning `<stem>_`;
- **a glued name** — in the allow-list's `glued` list, where the corpus prints it fused to its label;
  the check confirms the page still does;
- **a declared proposal** — an example's own object under a platform name, such as a table proposed
  in a module's baseline scope (which the platform names `sn_<module>_…`), declared once in its file by
  `proposed — not baseline` attached to that name — `` `sn_x_y` (proposed — not baseline) `` — which
  covers the name's other sites in the file and declares no other name on the line;
- **custom** — an `x_`/`u_` name, a dotted name under one, or a name written straight after the
  `x_<vendor>_<app>_` placeholder.

Any other absent name also passes with an entry in `tools/snowarch/lib/docs/identifier-allowlist.json`,
keyed by (file, name), with one of six reasons: `example-field` (naming the example's own table — an
`x_`/`u_` table, or one its file declares proposed), `payload-key`, `example-role`, `script-variable`,
`example-name` or `script-code` (below). A name written on a corpus name — `incident.assigned_at` — is a claim about that table,
so no reason covers it: it is the corpus's field, the marker, or the example's own prefixed field. This
rule is strict by design: any word the corpus contains counts as a corpus name on the left of the dot,
so `payload.error_class` is refused when `error_class` is absent, even though `payload` is a variable.
The refusal is the rule, not a bug — write the field without the dot, or give it the example's prefix.

Three shapes the underscore check cannot see have an arm each (ARC-09-C104, and ARC-09-C144 for the
third), each printing its own line beside the first: `dotted names: checked N | unexcused M | script-code S`,
`camelcase names: checked N | unexcused M | excused E` and `spaced names: checked N | unexcused M | excused E`.

- **Dotted** — `hr_case.opened`: a left half that is a corpus table token, or a word the check has
  learned from a field written on it, and a right half with no underscore. Outside fences, the whole
  pair must be printed in the corpus. It passes with the marker on the line, or — for a variable in a
  sentence about example code, `current.approval` — a `script-code` entry. Only a variable can take one:
  a left half with an underscore is a table, and a table written with a word is a claim about it, so it
  is reworded in the corpus's own words (the State field of a Contract, not `ast_contract.state`) or
  marked. Versions, file names, hosts and paths are not names.
- **CamelCase** — `ChangeSchedule`: two or more humps, outside fences, on a line that says baseline,
  out-of-the-box, OOB, ships or built-in. The corpus must print it, or the line carries the marker or a
  `proposed — not baseline` declaration. A name an example invents on such a line (`AceGrid`, a client's
  product) takes an `example-name` or `payload-key` entry.
- **Spaced** — "Major Incident Communication": a quoted, italic or backticked run of two or more
  Title-Case words, small joining words allowed, outside fences. The corpus must print it as written,
  case and all: a phrase in lower case is not the name. It passes with the marker on the line, or — for a
  name an example invents, a flow, an action or an alias (`Daily Feedback Request Sweep`) — an
  `example-name` entry keyed by its spelling. One word, a run all in capitals (`OPEN QUESTIONS`), bold
  and plain prose are not looked at. A platform name written as words is the corpus's name or marked,
  never an entry.

All three read the index `corpusIndex` builds, which has to be asked for the roster's names:
`corpusIndex(corpus, rosterWants(scanRoster(root)))`. An index built without a name refuses to answer for
it, because "not asked" would read as "not there".

The marker covers its whole line, and a name written only in capitals or in mixed case (`CMDB_WRITE`,
snowarch's own flag) is never looked at as a platform claim. So the real-tree case in
`tests/identifiers.test.mjs` also holds the excuses the roster rests on, counted by kind, and the set
of capitalised absent names: a new marker site, a new glob or a platform name retyped in capitals
fails it, and is accepted or refused in review.

What an example invents lives where its own envelope puts it, one convention per example: in the
module's baseline scope, under the namespace the platform gives a table there, declared proposed (the
governance hierarchy's preferred home for a new table, `governance/governance-rules.md` §1.1); in the
example's scoped app, as `x_`; or in global, as `u_`. A field added to a global table takes `u_`, the
platform's own prefix there. An entry whose name the corpus gains is stale and fails, so the list
shrinks unless an example invents something; its size by reason is asserted in
`tests/identifiers.test.mjs`.

---

## Table rows

`docs verify` also reads every table in the tracked Markdown outside `vendor/`
(`tools/snowarch/lib/docs/tables.mjs`, ARC-09-C126), and fails on a body row with more cells than its header:
`WIDE <file>:<line> <n> cells, header <m>`. GitHub ends a cell at an unescaped pipe, inside backticks too, and
drops every cell past the header's count, so such a row reads whole in the file and renders short on the page.
Escape the pipe as `\|`, which GitHub renders as a plain pipe even inside code, or reword the cell; a
placeholder lists its choices with "or" (`<design-only or live>`). A generated table escapes its own cells
(`scripts/gen-readme-tables.mjs`).

---

## The engine's git floor

`floors.git` is **2.34.1** (ADR-0008), not ADR-0001's 2.25.0. Below 2.34.1 nothing has been measured, and
**on 2.34.1 itself `git sparse-checkout set --cone <dirs>` swallows `--cone` as a pattern**, so cone mode
never engages and the corpus checkout silently omits its five root files — `LICENSE` among them. ARC-03's
recipe therefore carries an idempotent repair step, and the doctor asserts corpus *completeness* rather
than just the pin: `rev-parse HEAD` matches the pin on a corpus missing five files.

---

## Generated blocks — never edit between the markers

`docs/ARCHITECTURE.md` carries a roster block between
`<!-- ROSTER:BEGIN (generated by scripts/gen-roster.mjs — do not edit) -->` and
`<!-- ROSTER:END -->`. Everything inside is produced from the directory listing —
`.claude/skills/<name>/SKILL.md` frontmatter plus its `**Fires:**` line, and `.claude/agents/`
frontmatter. Add or rename a skill or an agent, then run:

```
node scripts/gen-roster.mjs
```

`npm run lint` runs `--check`, which exits 1 with a unified diff and, when the counts disagree
with `engine.config.json.roster`, a line like `` `roster.skills` 28 ≠ 29 found ``. An edit made by hand
inside the markers survives exactly until the next person runs the generator, and fails CI before
that.

Three things the generator refuses rather than guesses, because a roster nobody can trust is worse
than no roster: a skill with no `**Fires:**` line, a `**Fires:**` line that matches none of the six
classifications, and a disagreement between `REFERENCE_SKILLS` and what the prose says. Each exits
2 — "could not build the roster", which is not the same as "the block is stale" (exit 1).

The doctor's roster check (ARC-08-S02) calls `node scripts/gen-roster.mjs --json` rather than
re-reading the directories: one definition of the roster, and `problems` in that output is the
same list `--check` prints.

---

## Drill outputs — 8 September 2026

The five drift scenarios, run for real on a throwaway branch, with the lines they actually printed.
They are here because a mechanism described is a mechanism nobody has seen fail: when one of these
appears in your terminal you should recognise it, and know which of the five it is.

Retired and invented tool names are written as `<old-name>` and `<renamed>` — the checks that keep
this file honest would otherwise fire on the very output that proves they work.

**1 — a tool renamed in the server, the engine not told.** The gate stops at the server's own suite,
and every layer that depends on the name is in the output at once:

```
CONTRACT GATE FAILED at step "dist" — the server agrees with itself
AssertionError: pinned but not registered — a rename the engine has not been told about: [ '<old-name>' ]
AssertionError: add the tool to a class in tests/contract-exceptions.json, with a reason: [ '<renamed>' ]
AssertionError: contract sha changed — on the engine side run node packages/contract/pin.mjs
```
and, from the engine side run alone:
```
L01 FAIL governance/mcp-protocols.md:77 token <old-name> not in contract (nearest: snow_core_record_read)
L08 FAIL packages/contract/required-tools.json:1 <old-name>: pinned but the contract has no such tool
L11 FAIL packages/contract/required-tools.json contract sha mismatch: pinned 86b63770… committed 795a7208…
```
Note L01's second line: the generated `governance/mcp-protocols.md` still cites the old name, because
the generators had not been re-run. One rename, four places.

**2 — a tool re-gated.** `snow_scr_script_include_add` from `scripting` to `write`:
```
L08 FAIL packages/contract/required-tools.json:1 snow_scr_script_include_add: expected gate=scripting, contract declares gate=write
L11 FAIL packages/contract/required-tools.json contract sha mismatch: pinned 86b63770… committed fbc3cea8…
```
and `pin.mjs` refuses to take it blind:
```
Re-run with: --accept-regate snow_scr_script_include_add
Accepting one means the ENGINE now expects the server's declaration — check the texts
that cite it first; a re-gate can change what a user is asked to approve.
```

**3 — a seventh flag.** `AUDIT_ENABLED` referenced in `permissions.ts` and nowhere else:
```
AssertionError: permissions.ts references a flag the contract does not declare:
  expected [ Array(7) ] to deeply equal [ 'ATF_ENABLED', …(5) ]
```

**4 — a generated file edited by hand.** One word in `docs/TROUBLESHOOTING.md`:
```
-Every error code this server might return, with what it means and what to do about
+Every error code this server can return, with what it means and what to do about
gen-all: 1 generator(s) stale — run npm run gen
L06 FAIL docs/TROUBLESHOOTING.md:1 differs from generator output (gen-governance)
```

**5 — a retired name in prose.** One sentence added to `governance/mcp-protocols.md`:
```
L03 FAIL governance/mcp-protocols.md:63 retired name "<old-name>" → use snow_core_records_query
```

**6 — the auto-mode permission prompt.** Not run here: it needs a live checkout with the server
registered. The evidence on record is spike **S-18 in `03` §F — CONFIRMED with a control**: an `ask`
rule prompts in auto mode, and without one a mutating tool runs unprompted. **No fallback is in
force**; `askStyle` stays `ask`. The re-run against this build is on the owner's live-sitting list in
`packages/snowarch/tests/live/README.md` (ARC-05-S07 criterion 5).

**The drill itself ran on the CI matrix**, not only locally: scenario 1 was pushed as a branch whose
pull request went red across **18 of 25 jobs** — all nine `contract` cells and all nine `test` cells,
the other seven green because a rename breaks neither the docs nor the secret scan. The branch was
closed without merging and deleted; nothing of it is in the history.

---

## Engine tooling imports the loader; never a list

Anything outside `packages/snowarch` that needs a flag name, a preset, a tool's gate or an error
code's remedy imports `packages/contract/lib/contract.mjs`. Not a constant of its own, not a copy in
a comment, not `['WRITE_ENABLED', …]` at the top of a wizard. `tests/contract/no-literals.test.mjs`
scans `tools/snowarch/**`, `packages/contract/gen/**` and `packages/contract/lint/**` for every name
the contract owns — loaded from the contract at test time, so the guard grows with the catalogue
instead of being a second list itself — and it runs in `npm run lint:contract`.

Four places are allow-listed, each prose keyed by a name (the `Use it when…` advice for a preset,
and the one error code the doctor reports specially). The ceiling is four: a fifth needs an argument
rather than an edit, and the entry has to say why the name cannot come from the contract. A
`mcp__${serverKey}__` template is not a literal and is never a hit — that construction is the fix,
not the problem; a hard-coded `mcp__servicenow__` is.

---

## `CLAUDE.md` has a line budget

It is loaded into every session, so its length is a running cost paid on every turn, and its wording
is behaviour rather than description. ARC-02-S08 took it from 425 lines to 125 against a cap of 200
and 20,000 bytes, enforced by `tests/claude-md.test.mjs`. ARC-09-C250 raised the byte cap to 20,400 on the
owner's decision (2026-10-24), for two additions that remove nothing. ARC-09-C256 raised it to 20,600 on the
owner's decision (2026-10-29), for the grounding rule's twelve-page budget, which rewrites three lines and adds none.
ARC-09-C263 took that budget out again (the rule has no page limit) and stayed inside the same cap, at 20,543 bytes: it asked for no raise.
ARC-09-C277 raised it to 21,000 on the owner's decision (2026-11-15), for one sentence that says which release family the corpus is and what a newer family's name on an area title or in the release notes means; it adds no line.

| # | Section | Budget |
|---|---|---|
| 1 | Identity — architect, router, does not impersonate | 8 |
| 2 | Operating principles | 10 |
| 3 | Mode, and what `Status` means | 10 |
| 4 | Where things are — one line per location | 12 |
| 5 | The roster in one breath, pointing at the generated table | 4 |
| 6 | Phase 1 routing, keeping the gateway table verbatim | 30 |
| 7 | Phase 2 post-build, keeping the Code Reviewer sentence verbatim | 20 |
| 8 | Builder-pair rules | 6 |
| 9 | Consults — the two tables | 14 |
| 10 | §1.1 and delivery governance | 8 |
| 11 | Confidentiality | 5 |
| 12 | Standing rule — record what you learn | 6 |
| 13 | Maintenance pointers | 5 |
| 14 | The version marker, byte-for-byte | 2 |

**Adding to `CLAUDE.md` means removing an equal number of lines, or adding a pointer instead.** The
budget is not a formatting preference: every line is read before the model has seen the user's
request, so a paragraph added here is a paragraph not spent on the task. If something needs saying
at length, it belongs in `governance/`, in `docs/`, or in the skill that needs it — and `CLAUDE.md`
gets the one line that says where.

Two blocks are copied **byte-for-byte** and must not be paraphrased: the five-row gateway table and
the Code Reviewer proposal sentence. Both are what the behavioural tests assert, and a paraphrase is
a silent behaviour change — which is exactly what a line budget invites.

---

## Never edit the generated region of `bootstrap.sh`

Everything between `# text-begin` and `# text-end` comes from `scripts/gen-launcher-text.mjs`, which
reads `remedies.json`, `net-sentences.mjs`, `claude-install.mjs` and `text.json`. Edit the source and run the generator;
`npm run gen:check` fails otherwise, and `tests/launcher-parity.test.mjs` compares every sentence
against its origin. The recipe is *sourced* from `tools/snowarch/launcher/docs-recipe.sh` — never
pasted in.

The launcher also has a line budget and a bash-3.2 constraint list, both enforced by that test. If
you are adding a step to it, ask first whether the step belongs on the Node path instead: this file
exists for the machines that cannot run the other one, not as a second implementation.

## A process that prints must not end abruptly

Two rules, one cause: **a write to a pipe past the buffer is asynchronous**, and a process that
ends before it drains loses it. A terminal is not a pipe, so neither failure is visible by hand.

- **A process that WRITES TO STDOUT must not call `process.exit()`.** Not "an entry point" — the
  earlier wording invited the reading that a CI script is a different kind of thing, and it is not:
  the pipe does not know what sort of program is on the other end. Set `process.exitCode` and let
  the module end, or — where control flow genuinely needs an immediate stop — make every write in
  the file `writeSync(1, …)` / `writeSync(2, …)`, which returns when the bytes are gone.
  `scripts/docs.mjs` was the first casualty: its `--json` object reached callers cut in half at
  exactly 8192 bytes.
- **Nothing printed from an `exit` handler goes through `process.stderr.write`** — use
  `writeSync(2, …)`. The handler returns, the process ends, and the stream never flushes.
  `tools/snowarch/tests/helpers/temp.mjs` reports a fixture it could not remove from exactly there,
  and the message vanished the first time for this reason.

Both were found by a test that read the finished output rather than the code that produced it.

**And do not touch the streams at all in such a file — not even to read one.** The first reference
to `process.stdout` makes libuv open fd 1 as a stream and set it **non-blocking**, and
`fs.writeSync(1, …)` on a non-blocking pipe whose buffer is full does not wait: it throws `EAGAIN`.
So a script that reads `process.stdout.isTTY` to decide about colour and then writes a large report
synchronously can crash on a CI runner in exactly the place this rule is protecting. None of the
swept files does it today, and the sweep is what keeps it that way.

**Why size is the property, and "CI-only" is not.** Measured: `banner-timing.mjs` writes 223 bytes
in a run and `assert-input-hashes.mjs` 429 — three orders of magnitude under a pipe buffer, so
their exits could never have truncated anything. That is a fact about those two files on those two
days, not a rule, and the arithmetic is exactly what an author should not have to do.

**The near-miss that settles it.** `scripts/ci/release-notes.mjs` writes a whole CHANGELOG section
to stdout — several KB for 2.0.0 and growing — and has three `process.exit` calls. It is safe today
for a reason nobody wrote down: the big write is its LAST statement and none of the exits follow
it. Add one `process.exit(0)` at the end, for tidiness, and the script that produces the text of a
GitHub Release starts publishing half a section.

`tests/entrypoint-exit.test.mjs` therefore sweeps by a SCAN — every `.mjs` under `scripts/`,
`scripts/ci/`, `tools/snowarch/hooks/` and `tools/snowarch/bin/` that writes to fd 1 or 2 — rather
than by a list, so a new printing script is covered the day it appears. `tools/snowarch/hooks/` is
in the sweep as a guard over something already correct: the banner hook has never called
`process.exit`, which is why a 12 KB `additionalContext` reaches the model whole.

## Reporting an install problem

**The product sends nothing; reports are pasted by people.** There is no telemetry, no crash
reporting and no opt-in analytics anywhere in it — a claim `tests/issue-templates.test.mjs` keeps
true in three ways rather than by assertion: no telemetry vocabulary in product code; exactly three
modules that can open a socket (`probe-net.mjs`, `probe-auth.mjs`, `servicenow/http.ts`, each
reaching only the user's own instance or github.com); and every URL literal on an allow-list that
separates a host the product CONTACTS from one it merely NAMES in a remedy. So everything a
maintainer learns about an install is what somebody chose to type.

That is why the two issue forms exist, and why they ask for what they ask for:

```sh
./snowarch version        # six lines: version, tag, commit, contract, docs pin, floors
                          # seven on a TAGGED checkout — the seventh compares the tag's
                          # message with the tree (ARC-09-C17b)
./snowarch doctor --json  # the full health check, in the form that travels
```

`version` is offline and takes no arguments you have to remember. It names the release tag you are
on (or how far past it), the commit and whether the tree is dirty, and whether the contract and the
corpus pin match what the checkout says they should — which is most of what a support conversation
spends its first exchange establishing. The same values fill the doctor's `engine` header, so
`/snowarch status` quotes them too: one source, three surfaces.

**The form asks for `--json`, not the text report, and the difference is deliberate.** The text
report names your instance, because it is meant for the screen in front of you. The JSON is the
form that travels: instance labels read `<label>`, instance hosts read `<host>`, home-directory
paths read `~`, and secrets have always read `set (len n)` (ARC-08-C1, `docs/ARCHITECTURE.md`). The standard is ARC-10-S07's six redaction patterns, not a list of fields
somebody noticed — the checkout path was the one nobody had. Read it before you post it anyway — and if
you find something in it that identifies you, that is a redaction defect and the most important
issue you could open that day.

**`.github/ISSUE_TEMPLATE/`.** `install-problem.yml` and `migration-problem.yml`, with blank issues
off: an install report without the doctor's JSON costs an exchange to ask for it, and the person is
usually gone by then. The forms are linted — they must parse, the doctor-JSON field must be
required, and no field may ask for a password, a token, an account name or an instance address.

## Post-release review

Fourteen days after a release tag, and written down: `docs/validation/<date>-post-release-review.md`,
copied from `docs/validation/TEMPLATE-post-release-review.md`. It passes the same redaction lint as a
validation record.

1. **List** the issues opened on the `install` and `migration` labels since the tag. Classify each:
   *page defect* (a document said the wrong thing — an ARC-10 follow-up), *product defect* (the code
   did — the owning ARC or the 2.0.x stream), or *not a defect*.
2. **Was the paste enough?** For each report, could it be diagnosed from what the form asked for, or
   did it take another exchange? A field that was missing is a schema request to ARC-08.
3. **Did any report carry a secret?** If one did, that is a redaction defect in the doctor and the
   highest-priority item in the review — before anything else in the record is acted on.
4. **Decide the archive.** No open migration blocker → execute *Retiring the predecessors* checklist
   item 4. Otherwise set a new date and say why.
5. **Write the record.** Including the denominator: how many installs are known to have happened.
   Zero reports across one install is not the same result as zero across a dozen, and a record that
   does not say which is not evidence of anything.
6. **Update** the `docs/ARCHITECTURE.md` History *archived* cells and `docs/CHANGELOG.md`.

**A migration blocker is an open issue for which all four hold:** it is on the `migration` label; it
stops a user of `claude-servicenow-live` or `snow-mcp` from completing `docs/MIGRATION.md`; there is
no documented workaround in the issue or in `docs/TROUBLESHOOTING.md`; and the fix is not yet merged
to the default branch. Anything failing one of the four is a defect to fix, not a reason to keep two
repositories alive — the fourteen days exist so that somebody mid-migration is not met by a locked
door, not so that the archive waits on an empty issue list.

## The release workflow, and the rehearsal

`release.yml` runs on `v*` tags only. It re-runs every gate on ubuntu, macOS and Windows, verifies
that the tag's message describes the tree it is on, and publishes a GitHub Release with ten
assets: three `doctor-<os>.json`, three `install-metrics-<os>.json`, the merged `install-metrics.md`, the two interactive
install guides (`docs/AI-Architect-Windows-Install-Guide.html`, ARC-09-C285, and `docs/AI-Architect-macOS-Install-Guide.html`,
ARC-09-C300) and the interactive user guide (`docs/AI-Architect-User-Guide.html`, ARC-09-C306), each of which is the page as it is at the tag. Nothing
is published until `assert-assets.mjs` has read every report — a doctor report attached to a public Release is permanent in a way a
pasted one is not.

**A final from 2.2.1 is released through farstic/snowarch, in this order (ARC-09-C185b):** the rehearsal here, then the
tag (`--tag-only`, not pushed); `node scripts/distribution.mjs stage` into a clone of farstic/snowarch with the tag and
`--tag`, adding `--onto main` once that clone has a commit; the owner runs `./snowarch licence sign-release vX.Y.Z` from
that clone and publishes the manifest; the clone's `main` and tag are pushed;
`node scripts/release.mjs X.Y.Z --tag-only --push --distribution <clone>` pushes this repository's tag, and refuses a
clone whose tag is not this tag staged or whose manifest is not signed from it; `release.yml` installs the staged tree on
three OSes and compares the distribution tag's tree; and the Release with that evidence is published on
farstic/snowarch. That Release is a hand step, and so are its eighth, ninth and tenth assets: attach the two interactive install guides and the user guide's page, as they are
at the tag, with `gh release upload vX.Y.Z docs/AI-Architect-Windows-Install-Guide.html docs/AI-Architect-macOS-Install-Guide.html docs/AI-Architect-User-Guide.html --repo farstic/snowarch`
(ARC-09-C285, ARC-09-C300, ARC-09-C306), one call for the three files; the Release that `release.yml` makes in this repository carries them already. An rc stays in
this repository and is never published there.

`release-dryrun` in `ci.yml` runs the same release path on every commit with `--dry-run --offline
--no-install`, on the same three OSes. It exists because `release.yml` only ever runs on a tag, and
a path that runs once per release is broken by the time it runs.

> **Cost lever.** `release-dryrun` is three OSes and macOS minutes bill at 10×. If it bites, drop
> this job to ubuntu + windows (S11 records the choice); `verify` in `release.yml` keeps all three,
> because a release is the one moment all three must be proven.

### The rehearsal — a standing step before every release

**Owner decision, 2026-09-11: every release is rehearsed first.** Not once before 2.0.0 — every
time. The reason is measured rather than cautious: five rehearsal rounds each found a defect that
`--dry-run` could not reach and no fixture had ever produced — the post-write gates, a stale
artefact, a hand list of staged files, eight hundred lines of changelog silently dropped, a tag that
`actions/checkout` peels, and a handful of tests that encode "this is a development tree" and go red
on the release commit's own pull request. Every one of them would have landed on the real release.

**ARC-09-C49 — and the last of those got through anyway, on rc.10.** `npm test` was in the gate
plan, and the gate plan runs *before* the writes, so it tested a tree whose `package.json` still
said `-dev`. `version-literals.test.mjs` exists to catch a test that spells the version of record —
its own message says *"a literal here fails on the release commit itself"* — and the one tree it was
never run against was the release commit. rc.10 was cut locally with every gate green and went red
on all three `verify` cells. `release.mjs` now runs the whole suite **after** the writes as well, so
what CI refuses cannot be tagged here first.

How, in the order it is done:

```sh
git switch -c rehearsal/vX.Y.Z-rc.N <the release candidate>
git push -u origin rehearsal/vX.Y.Z-rc.N        # BEFORE --tag-only: the preflight compares against origin
node scripts/release.mjs X.Y.Z-rc.N --yes --allow-prerelease --allow-branch rehearsal/vX.Y.Z-rc.N
node scripts/release.mjs X.Y.Z-rc.N --tag-only --allow-prerelease --allow-branch rehearsal/vX.Y.Z-rc.N
git push origin vX.Y.Z-rc.N
```

Then watch `release.yml`: green on all three OSes, ten assets on the Release (three
`doctor-<os>.json`, three `install-metrics-<os>.json`, the merged `install-metrics.md`, the Windows and macOS install guides and the user guide's page), and the two
negatives refused. Afterwards delete the Release, the tag and the branch — locally and on the
remote — and record what the run showed in the fields below.

**The negatives are tagged `v9.9.8-negative.1` (lightweight) and `v9.9.7-negative.1` (annotated,
one hex digit of `contract:` edited), and the `-negative.1` suffix is load-bearing (ARC-09-C58).**
They were `v9.9.7`/`v9.9.8` until a v2.0.2 negative sat on `origin` for three minutes and reddened
two in-flight `release-dryrun` cells on another pull request: a tag shaped like a FINAL release is
picked up by every guard keyed on the latest final tag. A prerelease suffix is invisible to them —
`tests/changelog.test.mjs` filters on `/^v\d+\.\d+\.\d+$/`, and `E-28` takes
`sortTags(names).filter((t) => t.pre === null)[0]` at `tools/snowarch/lib/doctor/checks/host.mjs`,
so it is the prerelease **filter** that protects it and not the comparator, which ranks a `9.9.x`
prerelease above the real release either way. Both refusals still fire on the new shape: `release.yml`
triggers on `tags: ['v*']` and `scripts/ci/verify-tag.mjs` is its first substantive step, so nothing
gates the tag's NAME upstream of the refusal being exercised.

**Quote BOTH lines for the contract negative, and say which one is under test.** `verify-tag.mjs`
prints every problem before it exits, and a tag naming a version the tree does not carry always
produces a second one — `the tree carries <version>, not 9.9.7` — so the refusal under test is the
first line and not the whole output. Recording one line of two reads as "it refused for this reason"
when it refused for two. They are per-release: a rehearsal that
is not written down is a rehearsal nobody can compare the next one against.

- **Run URL:** https://github.com/farstic/ai-servicenow-architect/actions/runs/34660381461 — the
  `v2.0.0-rc.0` rehearsal of 2026-09-12 (run 10 of 10; runs 1–9 each found one defect, chores C12,
  C12c, C16, C17, C17b, C18, C19, C20, C21, all fixed before the M4 merge), from `develop` @
  `b9c70c3`; `verify` ×3 and `publish` green.
- **Assets observed:** exactly seven — `doctor-macos-latest.json`, `doctor-ubuntu-latest.json`,
  `doctor-windows-latest.json`, `install-metrics-macos-latest.json`,
  `install-metrics-ubuntu-latest.json`, `install-metrics-windows-latest.json`, `install-metrics.md`.
  The Release body was 118,137 characters, under the 125,000 cap, with the continuation link.
- **Metrics measured:** macos-latest 174 MB · 35,193 files · B02 35.3 s · node_modules 88 MB ·
  bootstrap 35.8 s — ubuntu-latest 174 MB · 35,193 · 7.7 s · 91 MB · 7.8 s — windows-latest 178 MB ·
  35,193 · 37 s · 92 MB · 37.3 s. The three doctor JSONs carried E-00 as their only FAIL.
- **Negatives refused:** `v9.9.8` (lightweight, run 34660982790) → `tag v9.9.8 is not annotated —
  create it with scripts/release.mjs`; `v9.9.7` (annotated, one hex digit of `contract:` edited, run
  34660984646) → `contract sha in message (054a7d8c38bc…) != dist/contract.json (754a7d8c38bc…)`.
- **`gh` present on the runner images:** confirmed — `gh release create` ran on ubuntu-latest and
  created the Release. Afterwards the Release, the three tags and the branch were deleted; the remote
  carries only the two `import/*` tags.


## Commits

`docs/CHANGELOG.md` is generated from commit subjects, so a subject is a changelog entry. The
`commitlint` job checks every commit on a pull request — and only there, while they can still be
reworded. History is never rewritten to suit the parser: an unconventional subject from before the
convention is recorded as written and marked `(unconventional)`.

```
type(scope)?: subject
```

**Types.** `feat` → *Added* · `fix` → *Fixed* · `perf`, `refactor` → *Changed* · `docs`, `test`,
`build`, `ci`, `chore`, `revert` → *Internal*.

**Every subject is published**, *Internal* included: the release's section is its GitHub Release body. A
subject that must not be (ARC-11-C6: the owner's ruling of 2026-10-13 that no page says how to have a
working Architect without a licence) gets an entry in `scripts/lib/release/notes-overrides.json`: a full
sha, then `{ "omit": true }` or `{ "line": "…" }`, then a `why`. The release's `notes` gate,
`scripts/ci/release-notes-gate.mjs`, renders the section before anything is written, in the dry run too.
It sweeps the section with the patterns of `tests/no-way-back.test.mjs` and refuses the cut while a line
still says what the ruling forbids.

**Running it locally — name the range** (ARC-09-C26):

```sh
node scripts/ci/commitlint.mjs --base origin/develop --head HEAD
```

With no flags the range comes from the branch's UPSTREAM, which is correct before a push and
compares the branch with itself after one. That printed `commitlint: 0 commits ok` — a line
indistinguishable from a real pass, meaning the opposite, and quoted as a gate twice in one session
(the same branch reported "7 commits ok" and "0 commits ok" an hour apart). An empty range is now a
REFUSAL with exit 2 unless `--allow-empty` is given, and every success line names the two refs it
judged, so a count is never read without knowing what it counted. CI is unaffected: a pull request
supplies its own base, and a pull request with no commits does not exist.

**Scopes** are optional and come from the tree: `engine`, `server`, `contract`, `docs`, `bootstrap`,
`doctor`, `wizard`, `ci`, `release`, `deps`, `changelog`, `tests`, `plan`, or any directory name
under `.claude/skills/` or `.claude/agents/`. A new skill is nameable in a commit the day it exists,
with no edit to the lint.

**Breaking changes** take a `!` before the colon, a `BREAKING CHANGE:` footer, or both. The footer's
text is what appears under *Breaking*; with only a `!`, the subject is used.

**The subject is at most 100 characters**, and `chore(release):` commits and merges are skipped by
both the lint and the generator.

```
feat(doctor): report the capability packs the machine can produce
fix(server)!: stop gating reads on SCRIPTING_ENABLED

BREAKING CHANGE: SCRIPTING_ENABLED now gates writing scripting objects only
docs(changelog): seed the 2.0.0 migration notes
chore(deps): bump eslint to 9.39.5
```

A failure reads:

```
commitlint: FAIL abcdef1 "updated stuff" — expected type(scope)?: subject; see docs/CONTRIBUTING.md#commits
```

**What gets checked.** The commits this branch *adds* — `<base>..HEAD`, two-dot, so a commit
already on the base is not yours to answer for. In CI the pull request names the base. Locally it is
your branch's upstream if it has one, otherwise `origin/develop`: **not** `origin/main`, which lags
`develop` by a whole milestone and would hand you thirty commits of somebody else's work, some
written before this convention existed.

**The lint governs commits after `485fc49`** — ARC-09-S02's merge, the commit that introduced it.
Anything older is history: the lint prints it as `(pre-convention, recorded as written)` and does
not fail on it, which is the same tolerance the changelog generator has always had with
`(unconventional)`. A story's pull request never meets such a commit; a milestone merge to `main`
lints the whole arc and does. History is not rewritten to suit the parser.

**A subject or body can only be fixed by amending.** `commitlint` reads every commit a branch adds,
so a malformed subject cannot be repaired by a later commit — there is nothing a fix-up can say
about the one above it. A SUBJECT/BODY-only amend with `--force-with-lease`, on an unmerged draft
branch, is therefore allowed, and the pull request records the before and after shas together with
an empty `git diff <old> <new> --stat` as the proof the tree did not move. **Content rework is
always a fix-up commit**, never an amend: the red round belongs in the branch's history where a
reviewer can see what was wrong. (ARC-09-S10 is where this was settled, by a 101-character subject.)

**The escape hatch is `### Notes`.** Everything else in a release section is generated; that block
is hand-written, survives regeneration verbatim, and moves down into the release it belongs to. If
a change needs a paragraph rather than a bullet, that is where it goes.

**Where this is tested.** `tests/commitlint.test.mjs` (the subject grammar, the scope vocabulary and the range it reads) and the `commitlint` CI job, which runs on pull requests only.

## Releasing

The checklist, verbatim — paste it into the release pull request's description and tick it:

> 1. **Rehearse it first** — see [The rehearsal](#the-rehearsal--a-standing-step-before-every-release). A throwaway branch, a `X.Y.Z-rc.N` prerelease tag, `release.yml` green on three OSes with its ten assets, then the Release, tag and branch deleted. Every release, not only the first.
> 2. `git switch main && git pull --ff-only` · CI green on HEAD · the corpus present — `git submodule status vendor/ServiceNowDocs` shows no leading `-`; if it does, `git submodule update --init vendor/ServiceNowDocs`. A missing corpus is a **dirty tree** to the preflight (` D vendor/ServiceNowDocs`) and the release refuses before it writes anything.
> 3. `git switch -c release/vX.Y.Z main` · `node scripts/release.mjs X.Y.Z --yes --allow-branch release/vX.Y.Z` (writes + commit, **no tag**) · open a pull request to `main` · merge it **without squashing** · then, on `main`, at the merge commit: `node scripts/release.mjs X.Y.Z --tag-only`.
> 3a. **From 2.1.0, the tag is signed before it is pushed** (ARC-11-C7). `./snowarch licence sign-release vX.Y.Z`, with `--key` the path of your primary key and `--list` your clone of the licences repository, writes `releases/vX.Y.Z.json` there and prints the git commands that publish it; run them. Then `node scripts/release.mjs X.Y.Z --tag-only --push` checks the published manifest against the tag's own tree before it pushes the tag, and refuses one that is missing, unverified or for another tree. A rehearsal's rc tag is signed the same way.
> 4. `git push origin main --follow-tags` (or pass `--push`). From 2.1.0, 3a has already pushed the tag, so run this after it: before it, `--follow-tags` would push the tag unsigned.
> 5. **Nothing to do for the ARC-10 tripwire — it answers itself.** `tests/architecture-history.test.mjs`
>    (`AC — the History section names both tags, and the cross-boundary claim holds at the tag`) is
>    CONDITIONAL: while `v<x.y.z>` does not resolve it defers, and the moment it does — which is
>    exactly what `release.yml`'s verify job produces, since it checks the tag out at
>    `fetch-depth: 0` and runs `npm test` — it evaluates `docs/ARCHITECTURE.md`'s cross-boundary
>    claim instead: both import tags are ancestors of the release, and each `git log -- <path>`
>    the History section prints reaches the date it says it reaches, with no `--follow`. The paths
>    and dates are PARSED from the section, and the tag is read from `package.json`, so no commit
>    is needed at cut time and nothing here is spelled.
>    *It was a swap until it was nearly fatal:* the earlier form asserted the tag does NOT exist,
>    which is fine on `develop` and red on the release run itself — verify fails, publish is
>    skipped, and the final tag is dead. A rehearsal cannot catch it, because a rehearsal makes no
>    tag. If you fetched the tag into a **shallow** clone the case skips with the reason named
>    rather than failing.
> 5a. **Write `## Unreleased` BEFORE the rc, not after it — ARC-09-C66.** Once a prerelease tag exists,
>    the generated groups are empty: `release.mjs` asks for the commits since the newest tag, `latestTag`
>    counts a prerelease, and the rc's commit is a child of `develop`, so the range is empty and the
>    release section comes out as `### Notes` plus the tag line. `tests/changelog.test.mjs` (C12c, C62)
>    refuses that and the release rolls back — which is what happened to the first 2.0.7 cut, after an
>    rc.1 that had passed for the only reason it could: at that moment the newest tag was still the
>    previous release. **The rehearsal cannot catch this**, so the block being there is the rule.
> 5b. **Write the server package's changes under `packages/snowarch/CHANGELOG.md`'s `## Unreleased` before a final —
>    ARC-09-C206.** The cut renames that block to the version, holding what was written, and opens the next
>    Unreleased with its open "Known gap" paragraphs carried. A final whose `packages/snowarch/src` changed since the
>    previous final, with nothing written there, is refused before anything is written.
> 5c. **Re-read the user guide's page before a final — ARC-09-C306.** `docs/AI-Architect-User-Guide.html` is stamped with the release at the cut
>    (`writeGuideRelease`), so the cut makes the page say that what it states holds at that release. `tests/user-guide-html.test.mjs` holds its commands, doctor checks,
>    tool counts, flags, presets and licence words to the tree, and `tests/page-floors.test.mjs` holds its floors; neither can read its prose. Before each final, read the
>    page against the changes since the previous release (`git log vX.Y.Z..HEAD`, with the previous tag) and correct what no longer holds: a release that was not
>    re-read says things nobody checked.
> 6. Watch `release` → check the Release page: three doctor JSONs, `install-metrics.md` and the Windows and macOS install guides and the user guide's page. On farstic/snowarch attach the three pages by hand, with the `gh release upload` line of the paragraph on releasing through it.
> 7. Update the install page's metrics link if the numbers moved; announce.
> 8. Optional: dispatch `publish-npm` with `dry_run: false` — see [The npm channel (optional)](#the-npm-channel-optional).
> 9. **Move `develop` to the next `-dev` version.** This step was missing, and its absence has a
>    cost that only appears once a release exists: every version-of-record reader — the
>    NEXT-release sweep in `tests/version-literals.test.mjs`, `./snowarch version`, E-28 — goes on
>    pointing at the version just shipped. Do it **with the release tooling's own writers**, in
>    ARC-09-C12(b)'s order, because `dist/contract.json` embeds the version and the pin records
>    its sha:
>
>    ```sh
>    npm version <next>-dev --no-git-tag-version --workspaces --include-workspace-root
>    # never add --no-workspaces-update: the lock keeps its workspace versions, and a re-run then changes nothing
>    node scripts/build-dist.mjs
>    node packages/contract/pin.mjs --yes
>    # CLAUDE.md's marker and docs/README-head.md, through writers.mjs rather than by hand:
>    node --input-type=module -e "import {readFileSync,writeFileSync} from 'node:fs';\
>      import {writeMarker,writeHead} from './scripts/lib/release/writers.mjs';\
>      const v=JSON.parse(readFileSync('package.json','utf8')).version;\
>      for (const [f,fn] of [['CLAUDE.md',writeMarker],['docs/README-head.md',writeHead]]) {\
>        const r=fn(readFileSync(f,'utf8'),v); if(!r.ok) throw new Error(r.message);\
>        writeFileSync(f,r.text); }"
>    npm run gen
>    ```
>
>    **`writeInstallTag` is deliberately NOT called with the `-dev` version (ARC-09-C60), and the
>    install pages are PORTED instead (ARC-09-C61).** Calling it here would tell every reader to
>    clone `--branch v<next>-dev`, which is not a tag. But leaving the pages alone is wrong too, and
>    the first version of this note said exactly that: the release writes the tag on the release
>    branch, which is not an ancestor of `develop`, so the write never comes back — `develop` sat at
>    `v2.0.2` the moment `v2.0.3` existed. Bring `docs/INSTALL.md` and `docs/MIGRATION.md` back from
>    the tag byte-identically, exactly as the changelog is brought back, and regenerate `README.md`
>    from the install page. The newest thing that EXISTS is the release just cut, and that is what
>    the pages must name.
>
>    **AND WHEN THIS PULL REQUEST LANDS, REBASE EVERY OPEN BRANCH ONTO IT IN THE SAME SITTING.**
>    Between the tag and this merge, `develop` carries a released tag with no matching changelog
>    section and install pages naming the release before it — so two guards are correctly red on
>    every branch cut or open inside that window: `tests/changelog.test.mjs`'s *a released version
>    has its section here* and `ARC-09-C61`. Measured three times: ARC-08-C35's branch, the C63
>    rollback branch cut inside the window, and the C62 row-note branch whose CI happened to run in
>    the same minute the tag was pushed — each red on exactly those two, each cleared by a rebase,
>    each on work that was fine. ARC-09-C58's rule (this pull request goes up and merges immediately
>    after the tag, before any other branch is cut) shortens the window; it cannot close it for
>    branches already open. Rebasing them here costs one command each and is cheaper than the thing
>    it prevents, which is a reader learning to discount two guards that have each caught a real
>    defect.
>
>    **Not `applyWrites` and not `release.mjs`:** both also cut a changelog section, and a `-dev`
>    bump is not a release — there is nothing to describe. Everything else is the same sequence
>    they run, which is why it goes through the same writers rather than an editor.
>    `tests/version-consistency.test.mjs` is the check that every carrier agreed; run it before
>    committing. One commit, `chore(release): develop to <next>-dev`, straight to a pull request
>    like any other.
>
>    **And port the release commit's `docs/CHANGELOG.md` back in the same pull request.**
>    `release.mjs` writes the released section on the release branch, which is not an ancestor of
>    `develop`; bringing back the version bump alone leaves the released notes sitting under
>    `## Unreleased`, where `writeChangelog` carries them into the NEXT release's section. Preparing
>    v2.0.1 found exactly that: `develop` had no `## 2.0.0` section at all, and its `## Unreleased`
>    → `### Notes` was byte-identical to v2.0.0's, so the cut would have published 2.0.0's notes
>    under 2.0.1's heading and a changelog with no 2.0.0 in it. `tests/changelog.test.mjs`'s
>    *a released version has its section here, and its notes left Unreleased* is the guard, and it
>    defers when the clone has no tags rather than passing quietly.
>
>    **A released section is not edited, and its hash is recorded — ARC-09-C268.** A branch that added bullets to
>    `## Unreleased` before a release and merges `develop` after it can have them carried, with no conflict, into the section the
>    release made of that block (#582 had a bullet and a changed E-33 line in `## 2.2.6` that way, through two merges).
>    `tests/changelog-released-sections.test.mjs` compares every released section with the sha256 recorded in
>    `tests/fixtures/changelog-released-sections.json`, and with the file at its tag where the clone has the tag. The newest
>    section may be unrecorded, so a cut passes; the post-release records pull request adds its hash, and the next cut fails on
>    an older section that has none, with the line to add in the message. Lines a merge put in a released section go back to
>    `## Unreleased`.
>
>    **A version that waits on its release branch is parked.** When `develop` opens the next version before the last one is
>    released, the waiting notes stand under a heading of their own in both changelogs, `## 2.2.7 (on release/2.2.7, not released
>    yet)`, and `## Unreleased` is empty for the new version. `tests/fixtures/changelog-parked-sections.json` holds the sha256 of
>    each parked section, so a branch that wrote its notes before the split cannot merge them into it unseen. The pull request
>    that brings the released changelog back replaces the parked section and removes its hash.

**Step 2 is two-phase because it has to be.** `main` is protected by required status checks with
`strict: true` — **54** of them after this milestone, generated into
`tests/fixtures/required-contexts.json` — so a release commit pushed straight to `main` arrives
carrying no checks and is refused by the branch, not by the script. The one-shot form
(`node scripts/release.mjs X.Y.Z` on `main`, then push) is correct only where `main` has no required
checks; it is kept because the script supports it and a fork may want it, not because it is the flow
here.

`node scripts/release.mjs <x.y.z>` — preflight, gates, writes, one commit, one annotated tag. It
refuses before it writes anything: a dirty tree, a branch that is not `main`, a tag that exists, a
version that goes backwards, a corpus that does not match the pin. Nothing is pushed unless you ask.

**The two-phase flow, in full.** `main` requires 54 status checks and is `strict`, so a release
commit pushed straight to it carries no checks and is refused:

```sh
git switch -c release/v2.0.0 main
node scripts/release.mjs 2.0.0 --yes --allow-branch release/v2.0.0   # writes + commit, NO tag
# open a pull request to main; CI runs the required checks on the release commit itself
# after it merges, on main, at the merge commit:
node scripts/release.mjs 2.0.0 --tag-only
git push origin v2.0.0
```

`--tag-only` verifies the tree already carries the version everywhere and that a
`chore(release): v<x.y.z>` commit is in recent history before it makes the tag — so a tag can never
name a tree that does not carry its own version.

**What the tag records**, and why the trailers are not decoration: a release downloaded six months
later is a tarball and a tag, and `./snowarch version`, `release.yml` and `./snowarch upgrade` all
read these back through `parseTagMessage` in `tools/snowarch/lib/release/tag.mjs`.

```
snowarch v2.0.0

contract: <sha256 of packages/snowarch/dist/contract.json>
docs-pin: <40-hex gitlink of vendor/ServiceNowDocs>
claude-floor: 2.1.214
node-floor: 20.0.0
git-floor: 2.34.1
```

**A stale `dist/` is a refusal, never a repair.** The script rebuilds and compares; if the result
differs from what is committed it stops and leaves the rebuild in your tree to look at. Committing
a rebuilt `dist/` on the maintainer's behalf would ship an artefact nobody reviewed — the reason
`dist/` is committed at all is that a human sees its diff in a pull request.

Use `--dry-run` freely: it runs the preflight and the gates, prints the exact tag message, and
writes nothing. `--offline` skips the remote-ahead check; `--no-install` skips `npm ci`.

**Every refusal names its own remedy, and they come in a chain.** Walking this checklist on the
upgrade harness produced four in a row, each printing what to do next: a missing corpus (`working
tree not clean: D vendor/ServiceNowDocs`), a stale `dist/` (*run `node scripts/build-dist.mjs` and
commit it in a normal PR, then release*), a pin behind the contract (*run `node
packages/contract/pin.mjs`*), and a stale `vendor/docs-areas.txt` (*run `node
scripts/gen-docs-areas.mjs --write`*). Each was fixed by doing what the line said. If a release
refuses, read the line — it is the instruction, not a diagnosis to interpret.

**Where this is tested.** `tests/release.test.mjs`, `tests/release-workflow.test.mjs` and `tests/version-tag.test.mjs` (the preflight refusals, the tag message and its trailers, `--tag-only`'s version check), the `release-dryrun` CI job on three OSes on every commit, and `.github/workflows/release.yml` for the tag path itself.

## Retiring the predecessors

**Everything in this section is the OWNER's to run, and only after `v2.0.0` exists.** Nothing here
is automated and nothing here runs from this checkout: the two old repositories are cloned fresh,
edited in one file, and left otherwise exactly as they are — their value now is the history in them.

### The notice

The first block of each old README, identical in both but for one variable:

```
> **Superseded — <YYYY-MM-DD>.** This repository is no longer maintained. Its successor is
> **[farstic/ai-servicenow-architect](https://github.com/farstic/ai-servicenow-architect)** — the
> ServiceNow architecture engine and the MCP server in one repository, installed with two commands
> (`git clone … && ./bootstrap.sh`, then `claude`). This repository's full history is preserved there
> under the tag `import/engine-v2.8.0-worktree` ⟨resp. `import/snow-mcp-1.0.0`⟩. Existing users:
> follow [docs/MIGRATION.md](https://github.com/farstic/ai-servicenow-architect/blob/v2.0.0/docs/MIGRATION.md).
> This repository will be archived (read-only) on <YYYY-MM-DD + 14>.
```

`farstic/snow-mcp` gets one sentence more:

```
> The npm package `@farstic/snow-mcp@1.0.0` remains published as-is and is not updated; the successor
> server is `@farstic/snowarch` (2.0.0+) — behaviour changes are listed in
> [packages/snowarch/CHANGELOG.md § 2.0.0](https://github.com/farstic/ai-servicenow-architect/blob/v2.0.0/packages/snowarch/CHANGELOG.md).
```

**Why that sentence is safe under D-01.** npm serves the README captured from the published tarball,
so editing a README on GitHub does not change the npm record — which is a claim about npm's
behaviour rather than ours, and therefore one the checklist MEASURES rather than asserts (check 3).

Both links point into the `v2.0.0` tag and resolve only once it exists. `tests/docs-links.test.mjs`
skips `https://` targets entirely — it never fetches — so nothing needed excluding.

**The pull requests are opened from a scratch clone, as DRAFTS**, titled
`docs: superseded by farstic/ai-servicenow-architect`, and un-drafted only after check 1 below
passes. Each changes `README.md` and nothing else.

### The three checks

Run before un-drafting, and again after merging; paste both outputs into the S10 review record.

```sh
# 1 — the tag exists. Until this prints a ref, no notice is published.
git ls-remote --tags https://github.com/farstic/ai-servicenow-architect v2.0.0

# 2 — the npm record is untouched: the version, and NO deprecation line.
npm view @farstic/snow-mcp version deprecated        # → 1.0.0     (and nothing else)

# 3 — the published README is byte-identical before and after.
npm view @farstic/snow-mcp readme | shasum -a 256
```

**Baseline for check 3**, read from the registry on 2026-09-12 and unchanged since 2026-09-11:

```
47b71271fc675e850c473e341146beca80fa800d51446e6e41c59a03bf07b70c
```

On Windows, check 3 is `npm view @farstic/snow-mcp readme > readme.txt` then
`Get-FileHash -Algorithm SHA256 readme.txt`.

### The checklist

1. Notices merged and visible on the default branch of both repositories (screenshot in the S10
   review record).
2. Repository description set to *Superseded by farstic/ai-servicenow-architect* and the homepage URL
   pointed at the new repository.
3. Open issues and pull requests closed with a comment pointing at the new repository, or migrated.
4. **Wait until `<tag date> + 14 days.`** Check the issue list for a **migration blocker** — the
   four-part definition is in § *Post-release review*, and it is four parts so that "somebody has an
   open issue" and "somebody cannot migrate" are not confused. If there is none, Settings → Danger
   zone → Archive this repository, on both.
5. Fill the *archived* cells in `docs/ARCHITECTURE.md` History and note the date in
   `docs/CHANGELOG.md` (a 2.0.x patch, or the next release's notes).
6. **Never:** `npm deprecate`, `npm unpublish`, a force-push, deleting a tag, or editing anything on
   npm.

The fourteen days are the point of the whole sequence, not a formality: a notice tells somebody
mid-migration where to go, and an archive they meet before they have read it tells them nothing.

## The npm channel (optional)

`npx @farstic/snowarch` is a **secondary** channel, for someone who wants the MCP server without
the Architect engine. **The engine never consumes this package** — it runs the server from the
checkout — so nothing here breaks if the package is never published, and none of this is on the
release path.

**It is disabled by default, and the mechanism is not a habit.** `publish-npm.yml` has no trigger
but `workflow_dispatch`: no `push`, no `tags:`, no `pull_request`. Cutting a release tag does not
publish anything. And the dispatch's `dry_run` input **defaults to true**, so accepting the dialog
as it stands does the harmless thing. Flip it to `false` only when you have decided to publish that
exact tag — there is no undoing a version on npm.

**The token is granular and scoped to one package.** Create it on npmjs.com as a granular access
token limited to **`@farstic/snowarch` only**, write-enabled, and store it as the repository secret
`NPM_TOKEN`. That scope is the point: `@farstic/snow-mcp@1.0.0` is a published record that is
**never touched again** (D-01), and a token that cannot name it cannot damage it even if it leaks.
The workflow is the only place in this repository that reads the secret — `tests/workflows.test.mjs`
fails if the name appears anywhere else, or if a second name appears there.

**And the workflow itself refuses to publish anything but `@farstic/snowarch`.**
`scripts/ci/assert-publish-target.mjs` runs before `npm ci` and long before the token is used. It
checks the name (refusing `@farstic/snow-mcp` with D-01 named in the message), that the version
equals the dispatched tag, `bin`, `files`, `engines.node`, `license`, `repository`, and that
`publishConfig` asks for public access with provenance. A wrong target costs a second, not a
publish.

Provenance is why the workflow holds `id-token: write` — npm mints an attestation from GitHub's
OIDC token linking the tarball to this repository and that tag. It is the only workflow with that
permission, and a test holds it to that.

**The post-publish smoke is a manual step**, deliberately: `npx -y @farstic/snowarch@2 --version`
from a clean temp directory needs the real registry, and a test that mocks the registry proves
nothing about it. The dispatch inputs and what green looks like are written out in
`docs/spikes/OWNER-SITTING.md` § Sitting E.

Where this is tested: `tests/workflows.test.mjs` (dispatch-only, the secret allow-list, the OIDC
permission, step order, no required context) and `tests/publish-target.test.mjs` (every refusal
message, and `npm pack --dry-run` for what the tarball carries).

## Adding a doctor check: registry → snapshots → mapping table

Three files, in this order, and the tests will tell you if you stop after the first.

1. **The registry.** A check is `defineCheck({ id, section, title, severity, quick, network,
   spawns, fixable, run })` in `tools/snowarch/lib/doctor/checks/`. The id is permanent: eleven ARCs
   name a check id as their proof, and renaming one silently removes somebody else's evidence.

   **`quick: true` is a COST CONTRACT, not a label** (ARC-09-C8). The SessionStart banner's re-run
   path is `doctor({ quick: true, noNetwork: true })`, paid before a user's first word of a
   session, so a check that joins that subset is spending somebody else's time. To qualify:

   - no process spawn beyond at most one bounded `git` call, and no tree walk — a bounded number
     of `stat`/`readFile` on named paths is fine;
   - no network;
   - under **50 ms** on the slowest Windows cell;
   - **and it must not reach for a shared context.** This is the one that is easy to miss.
     `docsFor()`, `serverReport()` / `adopt()`, and `lintContextFor()` / `runLint()` each build
     something expensive once and cache it on the run's ctx, so whichever check touches one FIRST
     pays for all of them. Measured twice while writing this: moving E-12 out of `--quick` put its
     143 ms onto E-13, and moving E-19 out put 66 ms onto E-20. The total did not change either
     time. A check that needs a shared context is not quick, and neither is any other member of
     its group.

   `tests/doctor/engine-registry.test.mjs` enforces the shared-context half statically, with a
   negative control. The rest is measured by `scripts/ci/check-timings.mjs` on five cells and read
   from the job summary; the C5 chore row records the numbers.

   Applying it took the quick doctor from 776 ms of check time to **89 ms** locally, slowest check
   20 ms. The full `./snowarch doctor` is unchanged — every one of those checks still runs there,
   and the cache the banner reads FIRST is written by a full run.

   **E-32 is the one exception, by the architect's ruling** (ARC-11-C7). It hashes every file the
   release's signed manifest covers, about 7 ms warm on an Apple M3, and that is a tree's worth of
   reads. It is quick because `status` runs the quick doctor, and `status` is where a modified copy
   is reported. The banner's re-run leaves it out by name (`exclude: ['E-32']` in
   `hooks/session-start.mjs`), so the cost above stays what it was, and
   `tests/hook/integrity-banner.test.mjs` shows the hook reads no file only E-32 reads.
2. **The three snapshots.** `tests/fixtures/doctor/snapshot-{linux,darwin,win32}.json` record what
   a design-only install answers, per check. A new id is red in `tests/doctor/snapshot.test.mjs`
   with the id named — on every cell, not only after a bootstrap. Produce the rows from a real run
   rather than by hand — take that platform's `doctor-<label>` artifact from a green CI run, or
   capture one yourself first and then write it:

   ```sh
   ./snowarch doctor --json --no-cache > doctor.json     # /doctor.json is git-ignored, on purpose
   node scripts/ci/doctor-snapshot.mjs --in doctor.json --write
   ```

   **`--write` refuses a report that is missing checks the snapshot already has**, naming them, and
   writes nothing — because a snapshot is only worth having if it encodes a real run of the CURRENT
   checks. A committed `doctor.json` lived at this root from 2026-09-11 to 2026-09-24 (a local run
   from the 10th, added beside the script, read by nothing), so this very command used to succeed
   from it and would have silently deleted E-28, E-29 and SV-09 from the snapshot and inverted three
   statuses. If a check really has been retired, say so: `--allow-dropping-checks`. If Windows
   answers differently, add the id to `WINDOWS_DIFFERS` in `scripts/ci/doctor-snapshot.mjs` **with
   the reason** — an undocumented difference fails the test that compares the platforms.

   **An E-28 that got no answer is not compared** (ARC-09-C253). E-28 lists origin's tags with a 15 s budget, and one
   unanswered `ls-remote` on a hosted runner used to turn the compare red on a green change (`E-28: status ok → warn`,
   `summary.ok 29 → 28`, `summary.warn 0 → 1`). Its warn for an origin that did not answer carries `data.refreshed: false` and
   names no release; the compare leaves that one check, and only E-28, out of the diff and of the summary, and prints
   `E-28: not compared`. An available release, a crash or a skip is still a difference, and `--write` refuses a run in which E-28
   was not answered.
3. **The mapping table.** `docs/ARCHITECTURE.md`'s generated appendix maps every legacy check to
   its replacement; `npm run gen` refreshes it and `npm run gen:check` proves it.

What a check must never do: write anything outside `.local/`, read the real `~/.claude.json` in a
test, or put a credential in a `detail`. `tests/doctor/redaction-e2e.test.mjs` reads the finished
report — text, `--json` and `--fix` — looking for the fixture's username and password, because the
mask functions being correct does not stop a check from printing the store itself.

If the check can repair what it finds, it also needs a fixer in the `--fix` whitelist
(`tools/snowarch/lib/doctor/fix.mjs`) and a `data.fix.kind` the whitelist knows — the whitelist is
closed, and a `fixable` check with no fixer fails its own test.

## The Mode line has one definition

`Mode:` is quoted by the bootstrap's summary, the SessionStart banner, `/snowarch status` and
`snowarch mode`. All four call `modeLine()` in `tools/snowarch/lib/text.mjs`; none of them builds
the string. Four programs answering "what am I in" three different ways is the failure this
prevents, and it is the kind that only shows up in a screenshot from a confused user.

The same module owns the dialog count and the command spellings, and `text.json` is generated from
it for the Node-free launchers. If you are about to type one of those sentences into a second file,
generate it instead.

## A variable Claude Code sets per session is never read — it is set

`CLAUDE_PROJECT_DIR` is the project root of the session that spawned the process. When one of our
tools spawns something, **our tool is that session**, so an inherited value is somebody else's
answer to our question. Every child goes through `childEnv(root, extra)` in
`tools/snowarch/lib/spawn-env.mjs`, which pins it to the checkout.

This is not hypothetical and it is not visible where most people work. Inside a Claude Code session
pointed at another repository, the inherited value made B08 spawn
`…/other-repo/packages/snowarch/dist/server.js` — `Cannot find module`, exit 1 — and would have made
the server CLI read and write **that repository's** `.local/instances.json`, because the server
resolves its store as `<CLAUDE_PROJECT_DIR ?? cwd>/.local/instances.json`. In a plain terminal and
in CI the variable is unset, so everything passes. `tools/snowarch/tests/spawn-env.test.mjs` plants
a bogus value and asserts every spawn's environment carries the checkout.

The `${CLAUDE_PROJECT_DIR}` in `.mcp.json` and in the SessionStart hook command is a different
thing: those are templates **Claude Code expands itself**, and they are correct as they stand.

## The server is SPAWNED, never imported — and only once

The server package has an in-process doctor, and verifying an install by importing it would prove
that a library works when imported — which is not the thing that fails. What fails is the child
process: a cold start over `MCP_TIMEOUT`, a `dist/` that does not match the contract, an
`SNOW_STORE` in the operator's shell pointing somewhere else.

There is exactly ONE place that spawns it: the doctor's `server` section (SV-05/SV-06), through the
server package's own MCP client. B08 used to spawn a second one from `lib/mcp-handshake.mjs`;
ARC-08-S05 retired that and made the step call `runDoctor({ sections: ['server'] })` instead. If you
are tempted to add another handshake for speed or convenience, the cost is not the code — it is two
answers to "does the installed server work", kept in step by nothing.

## Import the store modules lazily, and type-check before you push

`packages/snowarch/dist/store/schema.js` and `index.js` import zod, which exists only after B04's
`npm ci`. Anything the step registry loads — B06, `lib/instance-file.mjs` — must therefore reach
them with a dynamic `import()` inside the function that needs them, never at module load: a static
import would make `./snowarch bootstrap --mode design` fail on a fresh clone, which is the product's
whole first impression. A test asserts it by scanning the sources.

And run `npm run type-check` before pushing any change under `packages/` — `npm test` does not
type-check the server package, and nine CI cells will find in a minute what one command finds
locally.

## The recipe has one source

The git-only corpus recipe lives in `tools/snowarch/lib/docs/recipe-block.mjs` and nowhere else.
Three files are generated from it — the block in `docs/ARCHITECTURE.md` and the two launcher files
under `tools/snowarch/launcher/` — and `docs sync --print-recipe` renders from the same function.
Never edit between the `DOCS-RECIPE` or `# recipe-begin` markers: run
`node scripts/gen-docs-recipe.mjs`, which `npm run gen:check` enforces. A hand-typed copy is a copy
that drifts the first time the pin moves, and the launchers are exactly where that would go
unnoticed — they run on the machines that have no Node to check them.

## Never overwrite `settings.local.json`

`.claude/settings.local.json` belongs to the operator. Anything that writes it — B07, ARC-08's
`--fix`, `snowarch mode` — goes through `applyToggles()` in `tools/snowarch/lib/settings-local.mjs`,
which reads the file, applies only the two array members and the hook entries, and writes the same
object back: other keys untouched, other array members preserved, key order kept. Invalid JSON is
the only failure mode and it changes nothing. A second writer would be a second opinion about what
"the toggles" are, and the first casualty would be someone's permission grants.

## Adding a preflight check

1. Add the check function to `tools/snowarch/lib/steps/B00.mjs`, returning `ok` / `warn` / `fail`
   with a detail, and list it in `runChecks` — order is the operator's reading order.
2. Add its row to `lib/remedies.json` for all four platform keys; a failure without a remedy is a
   status, not help, and the test refuses a missing row or an unfilled `{placeholder}`.
3. Never spell a floor: read it from `ctx.config.floors`, and add the row to the seven-check table
   in `docs/ARCHITECTURE.md`.

## Adding a bootstrap step

1. Add a `BNN.mjs` to `tools/snowarch/lib/steps/` exporting `id`, `title`, `needsNode`, `runsWhen`,
   `inputs`, `run` — plus `skipReason` if it can be skipped, and `cacheable: false` if a recorded
   `ok` must never stand in for running it.
2. `inputs(ctx)` returns TAGGED entries only — `FILE('path')` or `TEXT('key=value')`. An untagged
   entry throws, because a literal read as a path hashes as `<absent>` and two different runs then
   share a digest.
3. Add it to `STEPS` in `lib/steps/index.mjs`, in order. That list is the only place order lives.
4. Spawn children through `ctx.spawn` and nothing else — that is how Ctrl-C reaches them.
5. Add its row to "Bootstrap steps and state file" in `docs/ARCHITECTURE.md`, and never store a URL,
   a username or a credential in the step's `data`: `saveState` refuses it at write time.

## Editing the registration files

**Never hand-edit `permissions` in `.claude/settings.json`.** It is generated: 236 allow entries and
164 ask entries from the server contract, regenerated whenever a tool's gate changes. Three more allow
entries are for the two read-only commands a session is told to run, from the launcher spelling: `status` in Bash and
PowerShell, `docs lookup` in Bash alone (ARC-09-C268, ARC-09-C288). A Bash and a PowerShell ask entry stand for each command
that opens or changes something, and deny entries keep the file tools out of the saved passwords. A hand-edit is overwritten by the
next `npm run gen`. **`env` and `hooks` are yours**: the generator rewrites only the key it owns and
carries the rest through, which is asserted by test rather than trusted.

`.mcp.json` is hand-written and small. Every `${…}` must carry a `:-` default, no key may look like
a credential, and the server key must equal `engine.config.json`'s `mcp.serverKey` — all three are
enforced by `tests/registration-files.test.mjs`, and the engine lint's L02/L07 cross-check the key
against the rule file and the pin.

## Switching release family

`node scripts/docs.mjs family zurich --dry-run` first, always. It prints every edit it would make
and every line it will not touch, and changes nothing.

1. **Read the plan.** `EDIT` lines are mechanical substitutions of the family name inside a fixed
   phrase set. `REVIEW (not edited)` lines are the ones that matter: a sentence that says which
   family ships which table is a platform fact, and only a human knows whether it survives the
   switch.
2. `node scripts/docs.mjs family zurich --yes` — applies exactly those edits, moves the pin to the
   new family's tip, re-runs the citation gate and the lints, and stages everything.
3. **Do the REVIEW pass by hand.** The delta folders upstream (`markdown/delta-<new>-<old>/`) are
   where the platform differences are documented; the REVIEW list is your worklist against them.
4. **Commit** — the command prints the message to use — and open the pull request.

Exit 2 means you asked without `--yes` and got the plan. Exit 6 means the branch is not upstream.
Exit 1 means a lint failed with the edits staged: fix what it named, or abandon with the two
commands the output prints.

## When the real-corpus job must run

`docs-real.yml` fetches the actual 300 MB corpus on Ubuntu, macOS and Windows. It runs itself when
you touch `tools/snowarch/lib/docs/**`, `scripts/docs.mjs`, `vendor/docs-areas.txt`, `.gitmodules` or
`engine.config.json` — the things that decide what lands on disk. **Re-run it by hand** (Actions →
docs-real → Run workflow) after a pin bump, after a family switch, and before a release tag. It is
not a required check: it needs the network, and a red run means "the recipe or the corpus changed",
which is a thing to read rather than a thing to retry.

## Reviewing a docs-bump PR

`.github/workflows/docs-bump.yml` runs on Mondays at 05:17 UTC and opens one pull request when
upstream has moved. It never merges anything.

- **Read the fenced report first.** It is `docs sync --upstream`'s output verbatim — the same bytes
  you would get running it locally. `newly dead (n)` is the whole reason the PR exists.
- **Remap the citations on the PR's branch**, then push. The `needs-remap` label and the red
  `docs-check` job both clear when `docs verify` reports `dead: 0`.
- **Four artefacts follow the pin, and `scripts/docs-bump.mjs` stages them (ARC-09-C280).** The chain is
  **pin → fixtures → snippet → two quoting copies**, and every link has a test. The script moves the pin
  in the five files listed in `scripts/lib/pin-followers.mjs` and regenerates `vendor/docs-map.md`, stages
  them, and names them on the report's `staged:` line. A file that no longer quotes the pin, or a map the
  generator refused (it is made from the whole corpus, so a sparse one is refused), is said on a line of its
  own before that one. `sync --upstream` by itself stages none of them, so whoever refreshes with it by hand
  runs the script instead, or does the four by hand:
    1. `node scripts/make-status-fixtures.mjs` — the doctor's `status-{design,live}.json` embed the
       pin. *"the committed fixtures are what the capture produces, today"*.
    2. `docs/snippets/status-template.md` — regenerate it from `renderPanel()` over the recaptured
       live fixture. *"the template block IS what the renderer prints — not a transcription of it"*.
    3. `.claude/skills/snowarch/SKILL.md` — it quotes that snippet byte for byte.
    4. `tests/VALIDATION-TESTS.md` T-07 — it quotes the same template.
  Only the pin changes in all four, which is why moving it as text is enough, and why a link left out is
  caught by CI rather than by its author.
- **Two repository settings this depends on.** Settings → Actions → General → **"Allow GitHub
  Actions to create and approve pull requests"** must be on; without it the run moves the pin, pushes
  the branch and then fails at `gh pr create`. And the first CI run on each bot-authored pull request
  may need **"Approve and run"** — GitHub gates first-time-contributor workflows and `github-actions`
  counts as one.
- **One bump at a time.** The branch is named for the target SHA, so a re-run against the same tip
  updates the PR rather than opening another; a newer tip closes the older one with `superseded
  by #<n>`. If you see two open, something went wrong — say so rather than merging both.

## Refreshing the corpus

Monthly, or when a citation goes dead upstream. Five steps, and the tool does the first one only:

1. `node scripts/docs.mjs sync --upstream` — fetches the family tip, moves the pin and the gitlink,
   re-runs the citation gate and prints the before/after diff. It **stages** both paths and commits
   nothing. `node scripts/docs-bump.mjs` does the same and also moves what quotes the pin and the
   corpus map (see "Reviewing a docs-bump PR"); use it when you want the pull request the bot would open.
2. **Read the report.** `newly dead (0)` and exit 0 means the refresh is clean.
3. **Remap what broke.** Every `newly dead` line names a file and a line to repair. Fix the
   citation, never the pin — and never delete a citation to make the gate pass.
4. `git commit -m "chore(docs): bump ServiceNowDocs to <7>"` — the report prints the exact command.
5. Push, and open the pull request as usual.

Exit 1 means the pin moved *and* citations broke. Both are true and both matter: the pin is staged
because you need the new corpus in order to repair the citations against it.

## The names index of the corpus

`.local/corpus-names/<pin, 12 characters>/` (`meta.json`, `pages.txt`, `names.tsv`, and since format 2 `labels.tsv` and `titles.txt`) says
which corpus pages print a name (ARC-09-C263), which name the corpus prints beside a label (`Requested Item \[sc\_req\_item\]`), and what
each page is titled (ARC-09-C268). Answering that by reading the pages takes about 26 s on a Mac; the index is built once, when the corpus
changes, and read in milliseconds. For the whole corpus at the 96d3212 pin it holds 51,178 pages, 75,431 names and 13,724 label pairs in
11,376 KiB, and builds in about 20 s with about 300 MiB resident (three runs on a Mac under a load average of 4: 19.5, 20.1 and
22.5 s, 286 to 301 MiB). Four rules keep it cheap and safe:

- **One caller builds it, in a child process, never in a session.** `lib/docs/sync-index.mjs` is the only module that names
  `names-index-build.mjs`, and it runs the builder in a child node, so nothing a hook can load can build an index. Bootstrap B02,
  `docs sync` and `doctor --fix` (F10, sent by E-33) are its callers. `tests/docs-names-index.test.mjs` follows the static imports of
  every hook and fails when one reaches the builder, and fails when a new module names it: decide in review whether it may run in a
  session (it may not).
- **A reader that gets `null` runs without the index.** `loadNamesIndex` (`lib/docs/names-index.mjs`) answers `null` for a missing,
  short, corrupt, unknown-version or other-pin index; E-33 says which of "not built" and "built for another docs pin" it is.
- **Absence is claimed only from `coverage: full`.** `full` means the pages on disk were every page of the corpus tree at the pin, so a
  name the index lacks is not in the corpus; `disk` is a sparse checkout, whose index covers the areas it lists, so presence is proof
  and absence is not.
- **One tokeniser.** `pageNames` in `lib/docs/name-rules.mjs` is the only reader of a page's names; `docs verify` (`corpusIndex`) and
  the index both call it, and a test fails on a second copy. B02 declares the index as its output (`outputMissing`), as it does for
  B01's manifest, so an install made before the index existed builds it at the next bootstrap or upgrade.

**`docs lookup`** (`lib/docs/lookup.mjs`) is the reader that answers a person or the Architect: `./snowarch docs lookup <name or phrase>…`
prints, per term, `PRINTED`, `NOT PRINTED as typed` with the names the corpus prints for the same words, `ABSENT` (a name no page prints, on
an index with `coverage: full`: the one state that grounds "not documented in the bundled corpus"), `UNKNOWN` (the same on a sparse index:
no claim) or `NO MATCH` (a phrase), and then one `path:line: text` line per page. It reads the index and the few pages it names, so it
never walks the corpus: a call of several terms takes well under a second. A name that its page prints with nothing between it and its label
(`Severity Calculatorsn\_si\_severity\_calculator`, 81 names at the 92a1e74 pin) is `PRINTED, run together with its label ("…")`:
`gluedForms` in `lib/docs/name-rules.mjs` finds it in the index, and the Stop hook asks the same function before it says that no page
prints a name (ARC-09-C320). It exits 0 when every term is printed, 1 when one is not, 2 on
usage, 3 when the corpus or the index is missing. Its pages are ranked by title, then by the label pair, then by mentions, and a name on
more than 300 pages is ranked on titles and pairs only, so the number of pages it reads is bounded. A format change is a new
`NAMES_INDEX_VERSION`: an index of another version loads as `null` and E-33 sends the reader to `doctor --fix`.

Under its header the lookup prints `corpus: <folder>`, once for the call: the corpus folder as an absolute path in the platform's own spelling (backslashes on
Windows), and the way to open a page, which is the Read tool at that folder plus the path printed below, with `offset` and `limit` for lines (ARC-09-C287).
A page path is relative to the corpus, so a reader had to build the Read path, or go into the corpus with `cd` and read with `sed`; a compound with a `cd` is what
the permission rules of the C268 sitting refused, and a Read of a project file is not asked about. `--json` has the folder as `corpus`; the page lines are
unchanged, and none carries the folder. A usage error, a missing corpus and a missing index print nothing on the output, so there is no line either.

A fixer id is taken once: `doctor --fix`'s F9 is the store lock (ARC-09-C272) and the index's is F10. When two branches add a fixer,
the second to merge takes the next free id and says so in its pull request.

## When to run the validation tests

**Run `tests/VALIDATION-TESTS.md` after any change to `CLAUDE.md`, to `governance/`, to a `SKILL.md`
or to an agent.** The file-level checks prove the shape; only a session proves the behaviour, and
these four are the inputs that decide it. `tests/validation-tests-shape.test.mjs` keeps the document
itself honest — eighteen tests in order, each with its Modes line and four sections, no dates, no
retired names — but a green shape test says nothing about whether a gateway still fires.

**One fresh session per test.** A session that has already run T-01 is not a fresh session for T-02:
the routing behaviour under test is precisely what prior context changes, so a suite run in one
session proves less with every test it completes.

**Modes.** Each test names the Mode(s) it applies to. In `design-only`, T-05 and T-06 run their
dormant variant — the engine states that no live instance is configured and makes no tool call —
and a dormant PASS is a real PASS: it proves the gate holds when there is nothing to write to. The
live halves need a configured instance and are ARC-09/ARC-10's gate.

**Record the run** in the pull request description, or in
`docs/validation/<date>-<os>.md` from `docs/validation/TEMPLATE.md`, with the product version and the
commit sha. Never in the test file: it is a specification, and the dated run tables it used to carry
were removed for exactly that reason. Redact anything naming a real instance, user or credential —
`tests/validation-records.test.mjs` enforces that and does not take your word for it.

**A failure is a rework item against the story that changed the text**, not a note in the record. Fix the
governing document, re-run the failed test in a fresh session, then re-run the whole suite before
committing — a fix for one test must not break another.

## Recording a validation run

One place, one format: `docs/validation/<date>-<os>.md`, copied from `docs/validation/TEMPLATE.md`.
The records already under `docs/spikes/` stay where they are — that path is retired for new ones, so
that a reader looking for "how did this behave on a clean Windows box" has one directory to open.

**The lint is the format's reason for existing.** A validation record is written from a machine with
a real instance on it, and everything that makes the run worth recording — the URL it reached, the
account it used, the ids that came back — is exactly what must not survive into a public repository.
`tests/validation-records.test.mjs` refuses six things in any `docs/validation/*.md`: an instance
hostname, an e-mail address, a sys_id, a `password:`/`secret:`/`token:` assignment, a home path, and
any retired product name. It names the pattern and the line, and each pattern has a fixture carrying
only that one, so a rule that stopped firing is a failing test rather than a quiet gap.

Two things it deliberately does **not** refuse, because both are how you describe a secret without
carrying one: the doctor's `set (len 14)` rendering, and a sentence like *edit the stored password in
`.local/instances.json`*. And a `sys_id` is word-bounded, so the 7-, 40- and 64-character hex shas a
record legitimately quotes are not mistaken for one.

**Keep the transcript locally.** `script(1)` — or `Start-Transcript` on Windows — for the whole
sitting, never committed: it contains the URL and the account name in full. Quote from it into the
record only after redacting both.

**What to write in Observer notes.** Everywhere you had to guess, look elsewhere, or scroll back.
An empty list is the result the sittings exist to produce; a long one is the more useful record.

**When a change claims a property of the WHOLE TREE — "no file still says X", "every caller passes
Y", "the only place is Z" — the search that proves it is part of the change.** Run it over the tree,
not over memory; paste its output in the pull request; and where the property has to keep holding, a
test asserts it in both directions — the property, and a control that a violation is still found. A
claim about the tree that was only checked where the author looked is the defect this repository has
paid for most often: ARC-10-S04 searched memory for a misquote and found four of seven sites;
ARC-10-S07 changed two sentences after writing "one definition" and a grep found nine; ARC-09-C30
guarded the side of a boundary that had been reasoned about rather than measured, and it was the
side that never crossed.

**When a test depends on a clock VALUE rather than an interval, measure the distribution before
naming a cause** (ARC-09-C30). A single run cannot tell a boundary from noise, and the side you
guard is decided by the run rather than by the reasoning: the store-stamp fixture crossed a
whole-second boundary about once in 1,800 cycles, all of them on one side, and the first guard
written for it covered the side that never crosses. This is the companion to the rule above that no
unit test asserts a wall-clock — a duration belongs in `banner-timing.mjs`; a clock VALUE a test
legitimately depends on belongs in a fixture that cannot land on the boundary.

---

## Annotating an Accepted ADR

An ADR is immutable once Accepted: a decision record that can be edited is a record of what someone
later wished had been decided. **The one permitted edit is a lint annotation** — appending the
historical marker comment to a line so a name check stops firing on a name the ADR is *about*. It
changes no word of the decision and no word of its reasoning; without it the alternative is either a
permanently red check or an exemption for the whole file, and the second hides the next real hit.

Everything else is a new ADR that supersedes the old one. `docs/RELICENSING.md` is treated the same
way for the same reason, with one difference: its file list is quoted verbatim inside an indented
block, so the per-line marker cannot go there without editing the list — it is excluded by path
instead, in `packages/contract/lint/lib/scan.mjs`, with the reason beside it.

---

## The contract gate

The script is **`npm run build:dist`** — there is no `npm run build`, and this page told you there was
until ARC-07-W6. In practice you rarely need it: the gate's first step rebuilds `dist/` itself and then
fails with *"this step already rebuilt it, so COMMIT the change shown above"*, so running `npm run
contract` and committing what it leaves is the shorter path.

`npm run contract` is four checks in one command, and the same command runs in CI, before a release
tag, and on your machine — a gate that exists in only one of those is a gate somebody meets for the
first time at the worst moment.

| Step | Proves | Fails when |
|---|---|---|
| `server` | the committed `dist/` is what the source builds | you changed a tool and did not rebuild |
| `dist` | the server agrees with itself (the 14 invariants) | a gate, a name or a code contradicts its declaration |
| `generated` | the generated texts are what the generators produce | you edited a generated file, or changed the contract and did not regenerate |
| `engine` | the engine agrees with the server (pin + required lint checks) | the sha moved and the pin was not updated |

It **stops at the first failing step**. Later steps are usually downstream of an earlier failure — a
stale `dist/` makes the pin wrong, which makes every generated header wrong — so running all four
would report one fault four times and bury the one that matters. `generated` deliberately precedes
`engine`: a stale generated file is a *cause* of engine disagreement, and reporting it as a pin
problem would send you to `pin.mjs` for a file you only had to regenerate.

`--skip-build` skips step 1, for a caller that has just rebuilt. **ARC-09-S01's release script calls
`node scripts/contract-gate.mjs --skip-build` after its own rebuild and refuses to tag on a non-zero
exit** — the gate is what makes a tag mean the artefacts agree.

### CI gates — 25 jobs

| Job | Cells | What it proves |
|---|---|---|
| `test` | 9 (3 OS × Node 20/22/24) | the suites pass, and `npm run lint` with them |
| `contract` | 9 (3 OS × Node 20/22/24) | the contract gate — it subsumes the old `dist-check`, whose rebuild-and-diff is its first step |
| `no-build handshake` | 3 (3 OS) | the committed artefact answers a real stdio handshake with no build step — the state a user is in after `git clone && npm ci` |
| `docs-check` | 1 | the README's generated blocks are current and no retired surface is documented |
| `footprint` | 1 | a production install stays within its size budget |
| `secret scan` | 1 | gitleaks over the history, not just the tree |
| `plugin validate` | 1 | `claude plugin validate --strict` on skills and agents, plus engine-lint L10 with `--require-claude` |

---

## Adding a tool

Five steps, in this order. Each one has a check that fails if it is skipped, which is the point of
the order — you cannot get halfway and have a green tree.

1. **Declare it.** Register the `ToolDefinition` with its `gate` and `mutates`. A tool that changes
   the instance is never `gate: none`, and a tool behind a writing gate always mutates —
   `tests/contract.test.ts` test 8 refuses both directions. If the name's last segment disagrees
   with `mutates`, test 7 asks for a class in `tests/contract-exceptions.json` **with a reason**;
   the reason is the deliverable, not the exemption.
2. **Rebuild.** `node scripts/build-dist.mjs`. The contract is derived — `toolCount` is counted, not
   typed — so this is what makes the declaration real.
3. **Run the server tests.** `npm test -w packages/snowarch`. Test 12 proves the committed contract
   is what the extractor produces; test 3 proves the tool refuses with its declared gate's code.
4. **Pin, on the engine side.** `node packages/contract/pin.mjs` — it prints the proposal and names
   any re-gate before it applies. Test 13 and L11 both fail until you do.
5. **Regenerate.** `npm run gen`. A new mutating tool changes the `ask` list in
   `.claude/settings.json` and every generated file's header sha; L06 fails until they are committed.

**What every tool keeps.** Four rules, each of them broken somewhere until 2.2.8 (ARC-09-C333 to C343):

1. A tool sends only what it was asked for, and never switches something on that nobody named.
2. A tool says what the instance stored, not what was sent: "closed", "sent" and "triggered" appear only when the
   answer shows it.
3. A tool that cannot do its work over REST refuses before the approval question, because its description begins with
   that, and it names the way that works.
4. What was half done is reported item by item (written, refused, not tried), and a refused sign-in stops every loop at
   once.

**Adding an error code** is its own list, above: registry first, then `npm run gen`.

---

## The engine lint's checks

`packages/contract/lint/engine-lint.mjs` runs eleven checks over the engine's texts. Each is a
module in `checks/` exporting **`{ id, title, run(ctx) }`**, where
`ctx = { root, config, contract, requiredTools, retiredNames, files }` plus `skipNotes`, `skipped`,
`cannotRun` and `isSelfRoot`. ARC-08's doctor imports these modules rather than shelling out, so the
shape is a contract with a story that has not been written yet — add a check by adding a module, not
by adding a branch to an existing one.

| Id | What it refuses | In CI |
|---|---|---|
| `L01` | a `snow_` token that is not a tool in the contract | summary only, until ARC-02-S12 |
| `L02` | an `mcp__…__` prefix that is not the one `engine.config.json` declares | summary only |
| `L03` | a retired name outside the files whose subject is the past | summary only |
| `L04` | a description over 500 characters, or an unquoted `": "` that stops the entry registering | **required** |
| `L05` | a repository path cited in prose that does not resolve | **required** |
| `L06` | a generated file that is not what its generator produces | **required** |
| `L07` | the registration key disagreeing across its declarations | **required** |
| `L08` | the pin and the contract disagreeing about a tool's gate, mutates, sessionMutates or alsoRequires | **required** |
| `L09` | a `used_by` nobody can resolve, or a cited tool the pin does not carry | **required** |
| `L10` | `claude plugin validate` failing on the skills or agents directory | see below |
| `L11` | a pinned sha that no longer describes the committed contract | **required** |

**L10 is the one check that needs a tool outside this repository, and it behaves accordingly.** In
the `lint` job the CLI is not installed, so L10 reports `skip` with the reason. Enforcement lives in
the `plugin validate` job, where the CLI *is* installed and the check runs with `--require-claude` —
there, a missing CLI means the job is misconfigured rather than that there is nothing to check. A
check that passed silently when it could not run would make that job look redundant while it was the
one doing the work.

Exit codes are the same everywhere: **0** current, **1** findings, **2** could not run. The third is
not a nicety — "the contract lost something this file names" and "this file is stale" call for
different actions, and a stack trace on a CI cell calls for neither.

---

## Adding an error code: the registry first

A code exists when it has an entry in `packages/snowarch/src/errors/codes.ts` — `meaning`, `remedy`,
optionally a `command`, and `showInRule`. The two codes that a refused sign-in can end in also have a
`basicNote`, which is printed after the remedy when the sign-in was Basic and never in the rule file
(ARC-09-C313). `ServiceNowError` takes the registry's union as its code
type, so `throw new ServiceNowError(msg, 'NEW_CODE')` without an entry is a compile error at the
throw site, where the author is, rather than a string that reaches a user with nothing attached to
it. `tests/errors/codes.test.ts` scans `src/` for thrown literals as the second, independent check.

**Never write a remedy anywhere else.** `.claude/rules/00-mode-and-mcp-gate.md`,
`docs/TROUBLESHOOTING.md`, `governance/mcp-protocols.md`, the wizard and the doctor all render from
that one string; a remedy repeated in five places is five things to correct and four that will not
be. `remedy` is prose, `command` is a command — renderers set `command` as code and never parse the
prose looking for one.

Then `npm run gen`, and commit the regenerated files. `npm run lint` runs `--check` and fails on a
generated file that does not match its source.

---

## Upgrading the product

`./snowarch upgrade` is seven numbered steps, and the first five happen before anything is written.

```
[U1/7] preflight            inside the checkout, and `git status` clean — else exit 2, naming the
                            modified files; nothing changed
[U2/7] fetch tags           `git fetch --tags --prune origin`, 120 s; a failure prints git's error
                            and, when the shape is recognised, ONE remedy line (#proxy / #tls-ca)
[U3/7] resolve target       `--to` must be an annotated tag with a `contract:` trailer; otherwise the
                            highest semver `v*` tag (prereleases need `--pre`)
[U4/7] plan                 computed from the TAG, before the tree moves: which files changed
                            between HEAD and the tag, restricted to S05's INPUTS table; the gitlink;
                            `storeSchemaVersion` read out of `git show <tag>:…/contract.json`; the
                            installed Claude Code against the tag's `claude-floor`. First, an
                            untracked file the tag tracks stops it, named, exit 2: git refuses to
                            overwrite one at U5, even with identical content (ARC-09-C120)
[U5/7] move                 `--to` detaches; otherwise `git pull --ff-only` on a branch with an
                            upstream. A diverged branch is reported, never resolved for you; any
                            other git failure is reported with git's own reason
[U6/7] bootstrap --yes      a second run in the recorded mode: the resume rule re-runs exactly the
                            stale steps, and B06 MIGRATES a store whose schema moved
[U7/7] doctor               `doctor --json`, and the upgrade cache is written with `behind: false`
```

**Nothing before U5 writes anything**, which is what makes `Proceed? [Y/n]` a real question. `--yes`
skips the question, never the plan: it is still printed, because a transcript that does not say
what was about to happen is a transcript nobody can debug.

**No instance, credential or flag is changed by an upgrade.** `.local/instances.json` is written by two
things in the whole sequence: S06's migration, in B06, when the release changes the schema — with its
0600 backup, announced in the plan before the user agrees — and the probes of B08, which sign in to each
configured instance with its stored credentials and record the result as its `lastProbe` (the closing
doctor probes the same way and writes nothing; an instance that has just not answered the doctor is not
asked again, ARC-09-C322, and B08 records what the doctor saw). The plan's `credentials:` line says exactly that
(ARC-09-C264; it used to promise the file was left alone, which B08 made untrue), and
`tests/upgrade/upgrade-unit.test.mjs` ties the line to the code: B08 is the only step that runs
`instance test`, the CLI command documented as writing only `lastProbe`. The sha256 comparison in
`tests/upgrade/upgrade.e2e.test.mjs` holds for an upgrade in which B08 does not re-run.

**A failure leaves the tree at the new tag**, with the state file recording which step stopped.
Re-running `./snowarch upgrade` continues from there rather than reporting `up to date` — the tree
being at the target and the upgrade having finished are two different claims.

**The banner never fetches.** `.local/upgrade-check.json` is written by `upgrade`, by
`upgrade --check`, and by the doctor's `E-28` (once a day, `git ls-remote`, excluded from `--quick`
and skipped by `--no-network`). The SessionStart hook reads three keys — `behind`, `latestTag`,
`checkedAt` — and prints one line, only while the check is less than seven days old. A nudge from a
check nobody has made since is a line readers learn to skip, and then the one that matters is
skipped too.

**The harness** (`tests/upgrade/harness.mjs`) builds a bare origin at `v9.0.0` and two fixture
releases: `v9.1.0` moves one declared input (the areas file), `v9.2.0` moves the store schema
through S06's `migrations` seam and ships a rebuilt `dist/`. 9.x so a fixture tag can never be
mistaken for a real release. Nothing in it reaches the network: the origin is a path, and the docs
upstream is the docs suite's own local bare repository.

---

**Where this is tested.** `tests/upgrade/upgrade.e2e.test.mjs` (the move), `tests/upgrade/upgrade-after-move.e2e.test.mjs` (the run after it, re-running after a failure included) and `tests/upgrade/upgrade-licence.e2e.test.mjs` (the licence and the signed manifest) against the two-release fixture harness, `tools/snowarch/tests/input-hash.test.mjs` for the input-hash table that decides which bootstrap steps go stale, and the `upgrade-e2e` CI job on three OSes.

## Store migrations

`.local/instances.json` carries a `version`, and `packages/snowarch/src/store/migrations/index.ts`
is the only thing allowed to change it. The registry ships **empty** at v1 on purpose: the
framework exists before the first migration so that whoever changes the schema is forced through
it rather than around it.

To change the store's shape:

1. **Write the migration** — `{ from, to, describe, up }`, appended to `MIGRATIONS`, and bump
   `STORE_VERSION` in `src/store/schema.ts` in the same commit. `CURRENT_SCHEMA_VERSION` is that
   same constant re-exported; there is only ever one number.
2. `describe` is shown to a user **before** the migration runs, so it says what changes in words
   they can check: "add lastUpgradeCheck to every instance", not "v2".
3. **`up` is pure.** Its input is deep-frozen — a migration that mutates in place throws rather
   than passing — and it returns a new object.
4. `npm run build:dist` and commit `dist/`, then `node packages/contract/pin.mjs --yes`: the contract
   carries `storeSchemaVersion`, so a schema bump moves the contract sha. That is the mechanism by
   which S05's input table makes exactly B06 stale on the next `bootstrap`, and by which `upgrade`
   can read a tag's contract and warn about a migration before checking anything out.

Three rules the tests enforce, so none of them is a matter of remembering:

- **Contiguity.** Single steps, in order, ending exactly at `CURRENT_SCHEMA_VERSION`. A bumped
  constant with no migration fails the suite; so does a gap, and so does a 1→3 leap. With a gap, a
  v1 store meets the 3→4 migration carrying v1 data.
- **Credential values are never touched.** Every instance's whole `auth` subtree — method,
  username, password, client id and secret — is compared before and after, on every migration, and
  a difference is a refusal *after* the migration ran and *before* anything is written. Add or
  rename non-`auth` fields and set defaults; nothing else.
- **A parse error is a hard error.** `STORE_UNREADABLE`, with the path and the remedy, and the file
  is left exactly as it was. The server this replaced returned an empty config on a parse failure,
  which is how a store with one typo becomes a store with no instances.

**Nothing migrates on load.** The server reads the version and, if it is not this build's, starts
unconfigured with `STORE_SCHEMA_OUTDATED` (or `STORE_SCHEMA_NEWER`) and names the command; every
instance tool answers with that code. Migrating is something a person asks for — `./snowarch store
migrate`, which prints the plan first and takes `--dry-run` and `--yes`.

**Backups are never pruned.** Every migration and every restore copies the store to `instances.json.bak-<timestamp>`
(0600, byte-identical to the input) before it writes, and writes nothing when the copy cannot be made. The copy of a store that is a link lies
beside the file that the link leads to and carries that file's name, so two stores in one folder are never mixed. `./snowarch store backups` lists them and
`./snowarch store restore <file>` puts one back; deleting old ones is a `rm` the user runs. An
automatic prune would be this code deleting the rescue copy of a credential file it had just
rewritten.

The doctor's **SV-09** reports the schema and is deliberately **not** in `--fix`'s whitelist: the
whitelist never touches the credential file, so an outdated store appears under REFUSED with the
command to run.

---

**Where this is tested.** `tools/snowarch/tests/b06-migration.test.mjs` and the store migration suite under `packages/snowarch/tests/`; the schema stamp itself is one of the inputs in `tests/upgrade/upgrade-unit.test.mjs`.

## `.editorconfig` is enforced

`tests/editorconfig.test.mjs` checks every tracked `.md .mjs .ts .json .yml .yaml` file for exactly
one final newline and no CR, and markdown prose for a word split across a wrap boundary. It exists
because the config declared those rules for two years and nothing read them: five files were in
breach when the check was written, and every one had passed CI.

Excluded, because a "fix" there would be a falsification rather than a repair: `vendor/**` (not
ours), `packages/snowarch/dist/**` (build output — fix the build), `**/fixtures/**` (several are
malformed on purpose, that being their subject) and `docs/spikes/**` (records of what was run). `.ps1` and `.cmd` are outside the extension list because
`.editorconfig` gives them CRLF — a check assuming LF everywhere would be wrong about the two file
types the config is most explicit on.

**If you rewrite a whole file from a script, the terminator is yours to restore.** All five original
breaches came from the same shape: read a file, split it, transform, join the parts, write it back —
`'\n\n'.join(paragraphs)` has no trailing newline and nothing complains. Write
`text.rstrip('\n') + '\n'`, or run the test.

---

## Where a finding goes

**Record it in the same pull request as the fix or the test.** There is no separate field-notes file
and no excluded category — the four kinds below are the whole of it, and each has a home because each
has a different thing holding it in place.

| Kind | Home | A real one | What holds it in place |
|---|---|---|---|
| **Platform** — how ServiceNow behaves | `docs/PLATFORM-NOTES.md`, a `PN-xx` entry with all five fields | `PN-07`: `sys_script_fix.name` is truncated to 40 characters and the call still returns success | the citation gate: every path-shaped `Grounding:` must resolve under `vendor/ServiceNowDocs/`, and the file is in the scan set |
| **Server** — how this MCP server behaves | a failing test under `packages/snowarch/tests/`, then the fix; a row in `packages/snowarch/CHANGELOG.md`'s "Known limitations" until then | `packages/snowarch/tests/servicenow/client-orderby.test.ts`: the descending form is one term, `ORDERBYDESC<field>`, not two | the test |
| **Install or Claude Code** — how getting this running behaves | `docs/TROUBLESHOOTING.md` when it has an error code; this file when it is a rule for whoever changes the repository | `docs/TROUBLESHOOTING.md` § `PROXY_UNREACHABLE`; and *A variable Claude Code sets per session is never read — it is set*, below | the error registry generates the page, so a code without an entry fails the build; a rule here is read at review |
| **Instance-specific** — a URL, a sys_id, a user name | never committed: `.local/`, `clients/<name>/`, or Claude Code's own memory | — | the credential sweep and the ignore rules (*Engagements and memory*, above) |

**What this replaces (ARC-10-S04).** The v2 engine carried a *Standing Rule — Document Every Solved
Problem* that sent every finding to one file, `docs/nowaikit-field-notes.md`, and then carved out an
exception: *MCP findings are EXCLUDED from this repo*, to be kept in local memory or contributed
elsewhere. Both halves were wrong for this product. One file for every kind of finding meant nothing
held any of them in place — a note about a ServiceNow behaviour and a note about a broken tool sat in
the same list, and neither was a test. And the exclusion put the findings most likely to bite the
next reader, the ones about our own server, in the one place nobody else could read. The table above
is the replacement: four kinds, four homes, no excluded category, and each home chosen because
something there fails when the finding is wrong. This paragraph is the only place in the product
where the old rule's words appear, and it is here so that a reader who remembers them knows what
happened to it.

The distinction is not bureaucratic. A platform fact is true whatever we ship and cannot be fixed
here, so the useful thing to record is the behaviour and where it is documented. A server fact is a
defect in code we own, and writing it in prose instead of a test is how it comes back. An install
fact is about the one part a user meets before anything works. And the fourth is not a place to
record something — it is the rule that there is no such place.

Two rules for a `PN-xx` entry. **`Grounding:` is a real path or an admission** — where no corpus page
states the behaviour, the line reads `none in ServiceNowDocs (<nearest area path> for the baseline
concept); observed behaviour`, never an invented path that a reader would trust. And **nothing
instance-specific ever lands here**: no URL, sys_id, user name or address. Those belong where the
fourth row says — `.local/`, `clients/<name>/`, or Claude Code's own memory (*Engagements and
memory*, above).

`Engine consequence:` is the field that earns the entry its place — what a specialist now does
differently. An entry that changes nothing about how the engine works is a note, not a platform note.

---

## The platform notes have a size cap

`tests/platform-notes-size.test.mjs` fails once `docs/PLATFORM-NOTES.md` reaches 80,000 bytes,
counted with LF line ends so a Windows checkout measures what git stores (ARC-09-C222). When the cap
was set the notes held 24 entries in 49,230 bytes, about 2 KB an entry. They are an evidence
archive: what an entry teaches belongs in the skill or tool that acts on it, and the entry records
why. Nothing warns before the cap, because a warning that never fails is one nobody reads. The pull
request that crosses it carries the split as part of its own work:

1. **Move the entries by area** into `docs/platform-notes/<area>.md`, one file per area of the
   platform that the entries' `Applies to:` lines name, such as update sets and capture, the REST
   Table API and data policies, AI Agent Studio, or ITSM records. The Windows notes, which are about
   this repository, get a file of their own. An entry moves whole: its id, its title and its five
   fields.
2. **Keep `docs/PLATFORM-NOTES.md` as the index:** its introduction, then one line per entry with the
   id, the title and the area file, written as a backticked `docs/platform-notes/<area>.md` path so
   the distribution guard reads it. A `PN-xx` cited elsewhere (59 files when the cap was set) then
   still resolves through the same path, and the path that `CLAUDE.md` § 11 and the table above name
   stays right.
3. **Point the readers at the index and the area files.** When the cap was set they were:
   - `tests/no-legacy-surfaces.test.mjs`: five fields per entry and nothing from an instance
     (ARC-02-S10), and every tool named exists (ARC-02-S12). `PN-07` resolving (ARC-10-S04) holds
     through the index;
   - `scripts/live-coverage.mjs`, `scripts/lib/live-coverage.mjs` and `tests/live-coverage.test.mjs`,
     which read the notes as a record of the tools called live;
   - `tools/snowarch/lib/docs/citations.mjs`, whose `DEFAULT_ROOTS` put the notes in the citation
     scan behind `docs verify` and `vendor/docs-areas.txt`;
   - `tests/docs-links.test.mjs` and `tests/install-page.test.mjs`, which check the notes' links;
   - `packages/snowarch/src/licence/integrity.ts`, whose `COVERAGE` is what ships (ARC-09-C185a).
     Name each area file there, not the directory: ARC-09-C197 allows no new directory prefix in
     `COVERAGE` until its fix is in the installed base. `node scripts/distribution.mjs --check`
     reports an area file the index cites that `COVERAGE` leaves out;
   - `tests/platform-notes-size.test.mjs`, which then measures the index and each area file.

   `tests/windows-spellings.test.mjs` reads every tracked page under `docs/`, so it follows the split
   by itself. The list is as measured when the cap was set: before moving anything,
   `git grep -n PLATFORM-NOTES -- '*.mjs' '*.ts'` shows the readers as they are then.

---

## Vocabulary

The v3 rebuild retired four strings. **SK-09** (`.claude/`) and the criterion-2 sweep in
`tests/no-legacy-surfaces.test.mjs` (`CLAUDE.md`, `governance/`, `docs/`) both refuse them, and
`packages/contract/lint/checks/l03-retired.mjs` refuses the tool-name half everywhere else. Three
checks, one list: `tools/snowarch/lib/lint-data/retired-vocabulary.json`.

The words are not spelled out here. A file that spells a forbidden string becomes a detector its own
sweep then has to exempt, and an exemption in a document about the rule is the least defensible
exemption in the repository — the fixture is where they live, and `node --test
tests/skills-lint.test.mjs` prints each one it refuses.

| Retired shape | Say instead |
|---|---|
| The word `Tier` followed by a digit — the old permission ladder | **Mode** and **preset** (below) |
| The two `mcp__…__` prefixes of the previous servers | The prefix `engine.config.json` declares in `mcp.serverKey` |
| The previous product name | `snowarch`, or "the server" |

### Mode, and preset

Two axes, and they answer different questions. Neither is a ladder: a session does not "have more
permission" than another, it has a different set of flags, and the doctor is what says which.

- **Mode** — whether an instance is configured at all. `design-only` means no instance is
  reachable and every live call is a documented deferral; `live` means one is. `scripts/doctor.sh`
  prints a `Mode:` line and that line is the statement of record. Do not infer it from the tool
  list: a disabled family is still advertised, and reading the advertisement instead of the doctor
  is exactly the mistake the old vocabulary encouraged.
- **Preset** — which capability flags are on for that instance: `read-only`, `pdi-developer`,
  `full`, or `custom`. Presets expand to the six `*_ENABLED` flags in
  `packages/snowarch/src/utils/permissions.ts`, a dependency rule can turn one back off, and it is
  the **effective** flags after that rule — not the preset's name — that decide whether a call is
  refused.

So "this session is `live` on a `pdi-developer` instance" is a complete statement, and one that
survives a flag being switched off underneath it. The old single number could not say either half.

## `claude mcp` is called in exactly one module

`~/.claude.json` belongs to Claude Code. Nothing in this repository opens it: every read and write
goes through `claude mcp add-json|get|remove` in `tools/snowarch/lib/registration-claude.mjs`, and a
test fails the build if any module under `lib/` builds a path to that file or calls `homedir()`.

If you need a new `claude mcp` call, add it there — not in the command that wants it. The module
also owns two things that are easy to get wrong once and never notice: `-s <scope>` on every call
(without it, `remove` deletes from whichever scope it finds, and ours is committed), and the
`cwd: root` that local scope is keyed on.

## CI matrix

Generated names live in `tests/fixtures/required-contexts.json`, which is what `main`'s branch
protection is set from; the table below is the human reading of it. Run `npm run gen` after any
change to `ci.yml` — `gen-all --check` fails on a stale file, and a name in that file that CI does
not produce is a required check waiting for ever.

| Job | Cells | Shell | What only this job can answer | Slowest cell (min) |
|---|---|---|---|---|
| `test` | 3 OS × node 20/22/24/26 | node/npm | the suites, the lint, the type-check | 10.3 |
| `contract` | 3 OS × node 20/22/24 | node/npm | the contract gate, on every platform that ships it | 0.8 |
| `no-build handshake` | 3 OS | node | the COMMITTED `dist/` answers, with no build step first | 0.8 |
| `docs-check` | ubuntu | node | the corpus recipe and the citations | 0.2 |
| `footprint` | ubuntu | node | `node_modules` stays under its limit | 0.1 |
| `actionlint` | ubuntu | pinned binary | the workflows parse and their expressions type-check | 0.1 |
| `bootstrap` | 15 (13 from ARC-06-S14, then ARC-09-C271 and ARC-09-C300) | bash · cmd · powershell | the install promise, executed — including the doctor, the snapshot and the banner as STEPS (ARC-08-S11: steps, not a job, so the protection list did not grow) | 1.9 |
| `commitlint` | ubuntu | node | the commit convention, which nothing else enforces | 0.1 |
| `release-dryrun` | 3 OS | bash | the release path, on every commit — `release.yml` only ever runs on a tag | 9.6 |
| `upgrade-e2e` | 3 OS × node 22 | bash | an upgrade moves a TREE, and a tree is what a unit test cannot move | 11.1 |
| `windows-native` | windows × node 20/22/24 | **cmd** | a Windows machine used the way a Windows user uses one: `cmd.exe` throughout, no Git Bash, the product driven through `.cmd` | 0.9 |
| `launcher` | ubuntu + macOS | bash | `bootstrap.sh` with Node stripped from PATH | 0.2 |
| `windows-launcher` | windows | powershell · cmd | the `.cmd` and `.ps1` launchers, which exist nowhere else to be tested | 1.6 |
| `secrets` | ubuntu | node | no credential-shaped string reached the tree | 0.1 |
| `plugin-validate` | ubuntu | node | the plugin manifest is loadable | 0.2 |
| `eol` | ubuntu + windows | bash · **cmd** | the line-ending policy, on a Windows clone made with the Git-for-Windows default `core.autocrlf=true` — set BEFORE the checkout, because the setting decides what the clone writes. Runs `tests/eol.test.mjs`, asserts the launcher bytes are CRLF and the LF set has no `\r`, and runs `.\bootstrap.cmd --help`, `.\snowarch.cmd --help` and `bootstrap.ps1 --help` under `cmd.exe` | 0.4 |
| `docs-real` | 3 OS + one | bash | **conditional — runs only when the corpus tooling changes; NOT required.** A PR that touches those paths produces four extra check runs and they must never become required contexts | — |

**The durations are a dated snapshot, not an assertion.** Slowest cell per job, from run `34736611978` on `c186c88` — 54 jobs, **12 min 26 s** wall (`03:54:06Z` → `04:06:32Z`) against the 25-minute budget ARC-09 set. Nothing enforces these numbers: a runner image or a matrix change moves them, and a test that failed when a job got 30 seconds slower would be a test about GitHub's week rather than about this repository. What the budget is for is noticing when the shape changes — three jobs (`upgrade-e2e`, `test`, `release-dryrun`) account for almost all of it, and they run in parallel, which is why the wall time is half the sum of the three.

**The banner's two numbers, per cell.** `banner-timing.mjs` reports both paths: the FAST path (warm
cache) against `01` §8's 300 ms, and the RE-RUN path (cold, a quick doctor) at 1000 ms on the
difference between the run and an empty-Node floor measured interleaved. A fast-path trip is a
product regression; a re-run-path trip is ARC-09-C5's territory, and the cap does not move until
C5's tables say where the time goes.

**The macOS-minutes lever, documented and not applied.** If the budget bites, narrow
`release-dryrun` and `upgrade-e2e` to ubuntu + windows by deleting `macos-latest` from their two
`os:` lists and running `npm run gen` — the required-contexts file and the protection list follow
from it. `verify` in `release.yml` keeps all three whatever happens here: a release is the one
moment all three must be proven. Do NOT narrow `test`, `contract` or `bootstrap`; those are where a
platform-specific break is actually caught.

**Where this is tested.** `tests/workflows.test.mjs` — the cells, the step order, the shells, the secret allow-list, and that every workflow is either the gating one or excluded with a reason — against `tests/fixtures/required-contexts.json`, which is generated from `.github/workflows/ci.yml` by `scripts/gen-required-contexts.mjs`.

## Line endings

LF everywhere, except the two Windows launcher kinds (`*.cmd`, `*.ps1`), which are
CRLF. Never edit a line ending by hand and never "fix" one in an editor: `.gitattributes` decides,
git applies it at `add` and at `checkout`, and a hand-edit only puts your working tree out of step
with what everyone else receives. Two halves, and they fail differently — the INDEX is LF for every
text file on every platform (git normalises on `add`, so a `.cmd` is LF in the object database and
CRLF only on disk), and the WORKING TREE is whatever your checkout wrote, which is why the `eol` job
clones with `core.autocrlf=true` before asserting anything. A `\r` that reaches a tracked
`bootstrap.sh` is `/bin/bash^M: bad interpreter` on every Unix machine that clones it — an error
naming an interpreter that plainly exists. The launcher files are GENERATED
(`scripts/gen-launcher-text.mjs`): if `assert-crlf` fails on one, the generator is the fix, because
editing the file leaves the two out of step and the next `npm run gen` reverts the repair. A new file
type needs a rule in `.gitattributes` or an entry with a reason in `tests/eol.allowlist.json` —
`tests/eol.test.mjs` fails on an extension nobody has answered for, since `text=auto` is a guess and
removing the guess is what the policy file is for.

**Where this is tested.** `tests/eol.test.mjs` on every cell, and the `eol (ubuntu-latest)` and `eol (windows-latest)` CI cells, which clone with `core.autocrlf=true` before asserting anything.

## What CI proves about the install

The `bootstrap` job is the install promise, executed. **When it is red, the install is broken, not
the test** — every one of its ten assertions is something a user would hit within a minute of
cloning: an installer that edited a tracked file, a state file that does not say `design-only`, a
toggle that is not S05's target, a credential-shaped key left in a config, a corpus that is not at
the pin, a `.local` anyone can read, a second run that redid the work of the first.

Fifteen cells, three questions. Eleven ask whether the install works where Node is present (three
operating systems × Node 20/22/24, and Windows and macOS with Node 26). Three ask whether the launcher finishes design-only ITSELF,
with no Node to hand over to — in `sh` on macOS and Linux, in PowerShell on Windows. One asks
whether the Windows path works on a machine with no POSIX shell at all.

The negatives were proven once, by fixture pull requests that were opened red and closed unmerged:
a root-file write fails assertion 2 with the file named, a `SNOW_PASSWORD` placeholder in
`.mcp.json` fails assertion 5, and a broken `dist/server.js` fails the handshake smoke on every
`node-cli` cell. Their logs are quoted in ARC-06-S14's pull request.
