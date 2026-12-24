// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
// B08 verify — the first moment the installed product is actually exercised.
//
// It matters that the server is SPAWNED rather than imported: the failures worth catching are the
// child's — a cold start slower than `MCP_TIMEOUT`, a `dist/` that does not match the contract, an
// `SNOW_STORE` in the operator's shell pointing somewhere else — and none of them reproduce
// in-process.
//
// ARC-08-S05 changed WHO spawns it. This step used to speak MCP itself, compare the tool list and
// the capabilities, and write the doctor cache — all of which the doctor's `server` section now
// does, with the same child and the same comparisons. So B08 asks the doctor and reports its
// answer: one handshake in the product, one cache writer, and an install whose verdict cannot
// disagree with the first `./snowarch doctor` the user runs.
//
// ARC-09-C322 — an instance that does not answer is a warning here too. It was one in the doctor and nothing in this step: with a slow instance the runner's
// own clock stopped the check and the install ended in "FAIL B08: timed out after 15 s", with no remedy, and when the clock did hold, SV-04's warning was not
// printed at all. A refused sign-in is still a failure.
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { storePath } from '../local-paths.mjs';
import { contractSha } from '../config.mjs';
import { runDoctor } from '../doctor/index.mjs';
import { serverNotStarted, stillWaiting, withServerEnv } from '../doctor/checks/server.mjs';
import { productEnv } from '../spawn-env.mjs';
import { TEXT } from './inputs.mjs';
import { INPUTS } from '../inputs.mjs';

export const id = 'B08';
export const title = 'verify';
export const needsNode = true;
const applies = (ctx) => ctx.mode === 'live';
/**
 * ARC-11-C6 (ruling R1) — and a licence in force. The probes are the package CLI's `instance --help`, `list` and
 * `test`, which that CLI refuses without one, by the gate ./snowarch uses. Asked here, so the runner records the
 * step skipped, and the first bootstrap after a licence is installed runs it.
 */
const unlicensed = (ctx) => applies(ctx) && packageCliRefused(ctx);
export const runsWhen = (ctx) => applies(ctx) && !unlicensed(ctx);
import { ADD_INSTANCE, spellings } from '../text.mjs';
import { packageCliRefused, SKIP_NOTE } from '../licence/state.mjs';
import { NO_LICENCE_IN_FORCE } from '../doctor/checks/licence.mjs';

export const skipReason = (ctx) => (unlicensed(ctx) ? NO_LICENCE_IN_FORCE : 'design-only');
export const skipNote = (spell, ctx) => (unlicensed(ctx) ? SKIP_NOTE(spell) : null);

// ARC-08-C7 — the SAME state as the doctor's Mode line and the bootstrap's Next block, so the same
// remedy. This was a third wording of "there is no instance yet", inside the same runner.
export const NO_INSTANCE = `no instance configured — run ${ADD_INSTANCE()}`;
export const PROBES_UNAVAILABLE = 'probes: not available in this build';

export function storeMtime(root) {
  const p = storePath(root);
  return existsSync(p) ? String(statSync(p).mtimeMs) : 'none';
}

// ARC-09-S05: the declaration lives in `lib/inputs.mjs`. Ten steps answering "what are my
// inputs" in ten files is ten places to get the resume rule wrong, and no way to show a user the
// set — the table is one answer, and `docs/ARCHITECTURE.md` renders from it.
export const inputs = INPUTS.B08.resolve;



/** ARC-09-C322 — what the reader is told of an instance that did not answer in time. Only of that: every other warning of SV-04 is printed in its own words. */
export const NO_ANSWER = (label, cli, orProxy = '') => `"${label}" did not answer in time${orProxy}. The installation is complete. If it is a developer `
  + `instance, it wakes when you sign in at developer.servicenow.com. Then open it in your browser and sign in, wait for its home page, and run ${cli} `
  + `instance test ${label}.`;

/** The codes of an instance that may be asleep: it was silent, or it sent a web page. Behind a proxy silence has the proxy's code, whoever was silent. */
const ASLEEP = Object.freeze({ CONNECTION_TIMEOUT: '', INSTANCE_SENT_WEB_PAGE: '', PROXY_UNREACHABLE: ', or the proxy did not connect' });

/** SV-04's `unreachable`, with its label and the result that `instance test` would have written; `null` when the instance did answer, whatever it said. */
const unanswered = (probe) => (probe.status === 'warn' && probe.data?.auth === 'unreachable' ? probe.data : null);

/**
 * A remedy of the contract as this reader can use it: the label stands in its own place. A sentence with another place that is still open (an address, a
 * proxy, the issuer of a certificate) is not printed; the command that says it with its values is named instead. So it is for `NETWORK_ERROR`, whose
 * remedy is that the message carries the cause: this step has no such message.
 */
function remedyOf({ code, remedy, data }, spell) {
  if (!remedy || typeof data?.label !== 'string') return remedy ?? null;
  const filled = remedy.replaceAll('<label>', () => data.label);
  return code === 'NETWORK_ERROR' || /<[^<>]+>/.test(filled)
    ? `run ${spell.cli} instance test ${data.label}: it says what is wrong and what to do.` : filled;
}

/** SV-04's warning as the lines of this step. */
function warningOf(probe, spell) {
  const silent = unanswered(probe);
  if (silent && Object.hasOwn(ASLEEP, probe.code ?? '')) return [`WARN B08: ${NO_ANSWER(silent.label, spell.cli, ASLEEP[probe.code])}`];
  const remedy = remedyOf(probe, spell);
  return [`WARN B08: ${probe.detail}`, ...(remedy ? [`Remedy: ${remedy}`] : [])];
}

/**
 * The last result of an instance that did not answer, written where `instance test` writes it: into the store that the doctor has just read, by the server
 * package's own `updateInstance`, which refuses a credential.
 */
async function recordResult(ctx, { label, lastProbe }) {
  const entry = resolve(ctx.root, ctx.config?.mcp?.packageDir ?? join('packages', 'snowarch'), 'dist', 'store', 'index.js');
  await withServerEnv(ctx, async () => {
    const store = await import(pathToFileURL(entry).href);
    const { path } = store.resolveStorePath();
    if (path === null) throw new Error('there is no store');
    const written = store.updateInstance(path, label, { lastProbe });
    if ('error' in written) throw new Error(written.error.message);
    if ('unknownInstance' in written) throw new Error('the store has no such instance');
  });
}

/**
 * `instance list --json`, then `instance test <label> --json` — or the graceful absence.
 *
 * `known` holds the results that are there already, by label (ARC-09-C322). Such an instance is not asked again: it has just not answered, and each test
 * is one more wait and one more sign-in on the user's account.
 */
export function runProbes(root, { run = spawnSync, known = {} } = {}) {
  const cli = join(root, 'packages', 'snowarch', 'dist', 'cli', 'index.js');
  if (!existsSync(cli)) return { status: 'unavailable', probes: null };

  // Every child is TOLD which checkout it serves: the server CLI resolves its store from
  // `CLAUDE_PROJECT_DIR`, so an inherited value would have it read another repository's store.
  const options = { encoding: 'utf8', stdio: 'pipe', cwd: root, env: productEnv(root) };
  const help = run(process.execPath, [cli, 'instance', '--help'], options);
  // ARC-07-S06 adds `instance test`. Until it does, the cache records "unavailable" and the step
  // warns: a probe that does not exist yet is not a failed probe, and calling it a FAIL would stop
  // installations for a feature nobody has promised yet.
  if (!/\btest\b/.test(`${help.stdout ?? ''}${help.stderr ?? ''}`)) {
    return { status: 'unavailable', probes: null };
  }

  const list = run(process.execPath, [cli, 'instance', 'list', '--json'], options);
  let labels = [];
  try { labels = (JSON.parse(list.stdout ?? '[]').instances ?? []).map((i) => i.label); } catch { /* none */ }

  const probes = {};
  for (const label of labels) {
    if (Object.hasOwn(known, label)) { probes[label] = known[label]; continue; }
    const out = run(process.execPath, [cli, 'instance', 'test', label, '--json'], options);
    try { probes[label] = JSON.parse(out.stdout ?? '{}'); } catch { probes[label] = { error: 'unparsable' }; }
  }
  return { status: 'ok', probes };
}

/** The SV ids this step reports on, in the order a reader of the install summary wants them. */
export const SERVER_IDS = Object.freeze(['SV-01', 'SV-05', 'SV-06', 'SV-04']);

export const run = async (ctx) => {
  const root = ctx.root;
  const spell = spellings({ platform: ctx.platform, env: ctx.env });

  // The doctor's server section, with the cache written: `--section` runs normally leave the cache
  // alone (a partial report must not look like a full one to the banner), and this is the one
  // caller whose partial report IS what the banner should hold immediately after an install.
  const { report } = await (ctx.runDoctor ?? runDoctor)({
    root,
    config: ctx.config,
    sections: ['server'],
    writeCache: true,
    env: ctx.env,
    home: ctx.home ?? '',
    onWaiting: (label) => ctx.line?.(stillWaiting(label)),
  });

  const byId = new Map(report.checks.map((c) => [c.id, c]));
  const of = (id) => byId.get(id) ?? { status: 'skip', detail: 'not reported' };
  const configured = (report.server?.instances ?? []).some((i) => i.status === 'loaded');
  const failed = SERVER_IDS.map(of).find((c) => c.status === 'fail');
  if (failed?.data?.unfinished) {
    return { status: 'fail', detail: `${serverNotStarted()}.`, remedy: `Run ${spell.bootstrap} again; it continues at B08.` };
  }
  if (failed) return { status: 'fail', detail: failed.detail, remedy: remedyOf(failed, spell) };

  const handshake = of('SV-05');
  const toolCount = handshake.data?.toolCount ?? null;
  const initializeMs = handshake.data?.initializeMs ?? null;

  const asked = of('SV-04');
  const silent = unanswered(asked);
  if (silent?.lastProbe) {
    // The result is a hint for the doctor and `instance list`: a store that cannot be written does not stop an installation, and the log says why.
    try { await recordResult(ctx, silent); } catch (e) { ctx.log?.debug?.(`B08: the last result of "${silent.label}" was not saved: ${e.message}`); }
  }
  const probes = runProbes(root, { ...(ctx.runCli ? { run: ctx.runCli } : {}), known: silent ? { [silent.label]: silent.lastProbe } : {} });
  const summary = `${toolCount ?? 0} tools, contract match`
    + (configured ? ', capabilities = store' : '')
    + (probes.status === 'ok' ? ', probes ran' : '');

  if (!configured) {
    ctx.line?.(`WARN B08: ${NO_INSTANCE}`);
    return { status: 'warn', detail: summary,
      data: { toolCount, initializeMs, configured: false } };
  }
  if (probes.status !== 'ok') ctx.line?.(`WARN B08: ${PROBES_UNAVAILABLE}`);
  if (asked.status === 'warn') for (const line of warningOf(asked, spell)) ctx.line?.(line);
  return { status: probes.status === 'ok' && asked.status !== 'warn' ? 'ok' : 'warn', detail: summary,
    data: { toolCount, initializeMs, configured: true } };
};


/** The unconfigured core set, from the server build that decides it. */
async function coreToolNames(root) {
  try {
    const mod = await import(pathToFileURL(join(root, 'packages/snowarch/dist/tools/status.js')).href);
    return mod.CORE_TOOLS_UNCONFIGURED;
  } catch { return null; }
}
