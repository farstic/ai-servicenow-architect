// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
// ARC-06-S07 — npm's log → the sentence the operator needs.
//
// `npm ci` fails in a handful of ways that all look the same from outside ("it didn't install"),
// and four of them have completely different fixes. The mapping is a module rather than a switch
// inside B04 because ARC-08's doctor reports the same failures and must say the same words.
//
// The network cases lean on ARC-03-S05's shared vocabulary where the SUBJECT is the same, and
// diverge where it is not: npm reaches the registry, not github.com, and its CA setting is its own.
import { NOTFOUND } from 'node:dns';
import { setVariable, spellings } from './launcher-spelling.mjs';
import { proxyAuthReason } from './net-sentences.mjs';
import { isConnectionCode } from './probe-net.mjs';
import { MB, megabytes } from './size.mjs';
import { isTlsCode, TLS_UNTRUSTED } from '../../../packages/snowarch/dist/servicenow/net-errors.js';

export const REGISTRY = 'registry.npmjs.org';

/**
 * ARC-09-C260 — what `npm ci --omit=dev --ignore-scripts` leaves in node_modules (B04.mjs installs exactly that), summed file content: 16.04 MB
 * in CI's "footprint (production install)" job, run 41123130560, job 124294608261 ("node_modules: 15.3 MB … 3588 files", before the gate
 * counted in 10^6-byte megabytes). The cache npm fills while it fetches is not counted here, and the sentence says only that it needs room.
 */
export const NODE_MODULES = 16 * MB;

/**
 * What failed, one sentence per cause. What to DO is the `remedy` of `classifyNpmFailure` (ARC-09-C388), because it is a command and depends on the
 * reader's shell. None of them says to delete `node_modules`: `npm ci` removes that folder itself before it installs.
 */
export const NPM_SENTENCE = Object.freeze({
  dns: `cannot reach ${REGISTRY} (DNS)`,
  network: `the connection to ${REGISTRY} was refused, cut or timed out`,
  blocked: `the connection to ${REGISTRY} was refused on this computer`,
  tls: 'TLS interception detected — npm does not trust the certificate it was shown',
  integrity: 'lockfile integrity mismatch — this checkout is inconsistent',
  denied: 'permission denied',
  inUse: 'a file is in use by another program, or this account may not change it',
  disk: `insufficient disk space: the dependencies take about ${megabytes(NODE_MODULES)} MB in node_modules, and npm's cache needs room too`,
  missing: 'npm is not on PATH — install Node.js 20+ (which bundles npm) and re-run',
});

/** npm's code for a proxy that answered 407. */
const PROXY_SIGN_IN = 'E407';
const DISK_FULL = 'ENOSPC';
const FILE_CODES = ['EACCES', 'EPERM', 'EBUSY'];

/**
 * The code that npm itself names, `npm error code ECONNRESET` (`npm ERR! code …` before npm 10.6), or null.
 *
 * ARC-09-C388 — it goes before every other word of the log. After a failure npm removes what it had unpacked, and Windows does not remove a file that
 * another program holds: the log then ends in warnings about EPERM, and a cut connection was told as "permission denied".
 */
const ownCode = (text) => /^npm (?:ERR!|error) code (\S+)/m.exec(text)?.[1]?.toUpperCase() ?? null;

/** For a log without that line: the first code that stands anywhere in it. A full disk before the file codes, which can follow from it. */
function codeAnywhere(text) {
  const up = text.toUpperCase();
  const known = [NOTFOUND, 'EAI_AGAIN', ...TLS_UNTRUSTED, 'EINTEGRITY', DISK_FULL, PROXY_SIGN_IN, ...FILE_CODES];
  return known.find((code) => up.includes(code)) ?? (up.includes('NO SPACE LEFT') ? DISK_FULL : null);
}

/**
 * npm's log → `{ detail, remedy }`: what failed, and what to do about it in the reader's own shell (`platform`, `env`).
 *
 * The fallback matters more than the cases: an unmapped failure that printed nothing useful is how
 * an installer earns "it just says it failed". So the last lines and the log's path go to the
 * operator, and the log is the one the S02 logger already wrote. Its `remedy` is null, and the step then asks for a report.
 */
export function classifyNpmFailure(log, { logPath = null, tail = 20, platform = process.platform, env = process.env } = {}) {
  const text = String(log ?? '');
  const code = ownCode(text) ?? codeAnywhere(text);
  const { bootstrap } = spellings({ platform, env });
  const again = `and run ${bootstrap} again`;
  const proxyCommand = setVariable('HTTPS_PROXY', 'http://proxy.example.com:8080', { platform, env });

  // The resolver codes come from Node's own table, not from quoted copies: one of these is also a
  // name the MCP contract owns, and a literal here is indistinguishable from a contract name typed
  // into engine tooling. `EAI_AGAIN` is written out because Node publishes no constant for it.
  if (code === NOTFOUND || code === 'EAI_AGAIN' || isConnectionCode(code)) {
    return { detail: code === NOTFOUND || code === 'EAI_AGAIN' ? NPM_SENTENCE.dns : `${NPM_SENTENCE.network} (${code})`,
      remedy: `check your network, ${again}. Behind a company proxy, set its address first: ${proxyCommand}` };
  }
  if (isTlsCode(code)) {
    return { detail: NPM_SENTENCE.tls,
      remedy: `${setVariable('NODE_EXTRA_CA_CERTS', '<corporate CA .pem>', { platform, env })} (npm honours it), ${again}` };
  }
  if (code === PROXY_SIGN_IN) return { detail: proxyAuthReason(env.HTTPS_PROXY || env.https_proxy), remedy: `correct HTTPS_PROXY in this window, ${again}` };
  if (code === 'EINTEGRITY') {
    return { detail: NPM_SENTENCE.integrity,
      remedy: `run: git checkout -- package-lock.json (git status shows what else differs), ${again}` };
  }
  // The same codes for a connection: a firewall or a security program of a company forbids Node.js to make it (ARC-09-C388).
  if (['EACCES', 'EPERM'].includes(code) && /^npm (?:ERR!|error) syscall connect\s*$/m.test(text)) {
    const address = new RegExp(`connect ${code} (\\S+)`).exec(text)?.[1];
    return { detail: `${NPM_SENTENCE.blocked} (${code}${address ? ` ${address}` : ''})`,
      remedy: `a firewall or security program may block Node.js: ask your IT team to allow it, ${again}` };
  }
  if (FILE_CODES.includes(code)) {
    const path = /^npm (?:ERR!|error) path (.+?)\s*$/m.exec(text)?.[1];
    const windows = platform === 'win32';
    return { detail: `${windows || code === 'EBUSY' ? NPM_SENTENCE.inUse : NPM_SENTENCE.denied} (${code})${path ? `: ${path}` : ''}`,
      remedy: windows || code === 'EBUSY'
        ? `close Claude Code, editors and other programs that use this folder, wait a moment, ${again}`
        : `make that file or folder your own account's, ${again}; never use sudo for the installer` };
  }
  if (code === DISK_FULL) return { detail: NPM_SENTENCE.disk, remedy: `free some space, ${again}` };

  const lines = text.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim() !== '');
  const shown = lines.slice(-tail);
  return { detail: `npm ci failed. Last ${shown.length} line(s) of its output:\n${shown.join('\n')}`
    + (logPath ? `\nFull log: ${logPath}` : ''), remedy: null };
}
