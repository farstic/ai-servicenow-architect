// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
// ARC-06-S02 — the only way this CLI writes anything, so redaction cannot be forgotten.
import { appendFileSync, existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { maskHome } from '../../../packages/snowarch/dist/store/paths.js';
import { redact } from './redact.mjs';
import { root } from './config.mjs';
import { logsDir } from './local-paths.mjs';
import { makePrivateDir } from './private-dir.mjs';

const KEEP = 10;

/** `yyyymmdd-hhmmss`, local time — a log an operator finds by eye, not by parsing. */
function stamp(now = new Date()) {
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}`
    + `-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
}

/**
 * A logger for one command run.
 *
 * The file is opened LAZILY: a `version` that prints one line should not leave a log behind, and a
 * command that never writes should not create `.local/logs` on a read-only checkout. Mode 0600 on
 * POSIX because a log of a wizard run can contain an instance URL and a username — redacted, but
 * still nobody else's business.
 */
export function createLogger({ command, quiet = false, verbose = false, json = false,
  defer = false, noFile = false, logRoot = root, now = new Date(),
  out = process.stdout, err = process.stderr } = {}) {
  /*
   * `noFile` — ARC-07-C33's residual, and the comment above already said this should be true.
   *
   * "A `version` that prints one line should not leave a log behind" was the stated contract and not the
   * behaviour: the file opens on the FIRST line, and `version` prints its lines through this logger, so
   * `./snowarch version` created `.local/logs/version-<stamp>.log` on every run. Measured three times in a
   * checkout with no `.local/` at all; a bare `./snowarch mode`, which only reports, did the same.
   *
   * It is ONE COMMAND OF A CLASS, and the first version of this comment claimed the class: `npm test` still
   * leaves a `.local/` at the repository root. `tests/version-tag.test.mjs` spawns `version` with the REAL
   * checkout as its cwd, deliberately, because it is reading the real version of record — that part is fixed —
   * but four other suites spawn commands that write for a living, `root` is derived from `config.mjs`'s own
   * location rather than `cwd`, so their children discover the same checkout, and `.local/` is gitignored, so
   * `assert-clean` cannot see any of it. The class, its file list and the size of the seam that would close it
   * are in ARC-07-C33 and `docs/CONTRIBUTING.md`; `noFile` is not that seam and does not pretend to be.
   *
   * `file = false` is the state this already had for a read-only checkout, so a run that writes nothing starts
   * in it rather than needing a new branch anywhere else.
   */
  let file = noFile ? false : null;
  let held = defer ? [] : null;
  // ARC-07-C43 — `.local/` follows `SNOWARCH_STATE_ROOT`; unset, this is `logRoot` unchanged.
  const dir = logsDir(logRoot);

  const toFile = (line) => {
    // `defer` holds the lines in memory instead of opening the file. ARC-06-S03's plan screen is
    // shown BEFORE anything may be written, and quitting it must leave no `.local/` at all — so
    // bootstrap defers, then calls `commit()` once the operator has accepted. Everything still goes
    // through the same redaction and lands in the same file; only the moment of opening moves.
    if (held !== null) { held.push(line); return; }
    if (file === null) {
      try {
        makePrivateDir(dir);
        file = join(dir, `${command}-${stamp(now)}.log`);
        appendFileSync(file, '', { mode: 0o600 });
        rotate();
      } catch { file = false; return; }        // a read-only checkout logs to the console only
    }
    if (file === false) return;
    // The home folder is somebody's name, and the guides ask for this file (ARC-09-C397). The screen keeps it: its commands are copied.
    try { appendFileSync(file, `${maskHome(line)}\n`); } catch { /* never fail a command over its own log */ }
  };

  /** Keep the last KEEP logs. Oldest by name, which sorts by time because the stamp does. */
  const rotate = () => {
    const logs = readdirSync(dir).filter((f) => f.endsWith('.log')).sort();
    for (const f of logs.slice(0, Math.max(0, logs.length - KEEP))) {
      rmSync(join(dir, f), { force: true });
    }
  };

  // EVERY line, console and file alike, goes through `redact` here. There is no second path.
  // `--quiet` is about progress. Why a command stopped is said all the same (ARC-09-C366).
  const write = (stream, prefix, message, { always = false } = {}) => {
    const line = redact(`${prefix}${message}`);
    toFile(line);
    // `--json` keeps stdout parseable: prose goes to stderr so a caller can read the object.
    if (!quiet || always) (json ? err : stream).write(`${line}\n`);
  };

  return {
    /**
     * Stop deferring: open the log and flush what was held. Idempotent, and a no-op for a logger
     * that was never deferring, so a caller does not have to know which kind it has.
     */
    commit: () => {
      if (held === null) return;
      const lines = held;
      held = null;
      for (const l of lines) toFile(l);
    },
    /** Throw away what was held without ever opening the file — the plan screen's `q`. */
    discard: () => { held = null; file = false; },
    step: (m) => write(out, '', m),
    ok: (m) => write(out, '', m),
    warn: (m) => write(err, 'warning: ', m),
    fail: (m) => write(err, 'error: ', m, { always: true }),
    note: (m) => write(err, '', m),
    /** A line that `--quiet` does not hide: something of the user's was replaced (ARC-09-C405). */
    must: (m) => write(out, '', m, { always: true }),
    debug: (m) => { if (verbose) write(err, 'debug: ', m); },
    /** The object a `--json` command prints. Never redacted-into: it is data, not prose. */
    json: (value) => { toFile('(json output)'); out.write(`${JSON.stringify(value, null, 2)}\n`); },
    get logFile() { return file || null; },
  };
}

/**
 * Under `--quiet` the lines of the steps are hidden, and with them why a run stopped (ARC-09-C366). `lines` are those of the run: from its last `FAIL` on
 * they are said as errors, which `--quiet` does not hide. Without `--quiet` the runner has printed them already.
 */
export function sayWhyStopped(log, flags, lines) {
  const at = lines.findLastIndex((line) => /^FAIL /.test(line));
  if (flags.quiet && at !== -1) for (const line of lines.slice(at)) log.fail(line);
}
