// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C307 — B06 does not read a store it cannot parse as "no default instance", and does not save over one.
 *
 * `mode live` and the installer reach the instance wizard through B06. B06 asked `readDefaultSummary` whether the store names a default, and
 * that reader answers `null` for a file it cannot parse (it is a mirror: "an unreadable store is not this reader's failure"). So an unparseable
 * store read as "nothing to keep": a run with `--yes` or no terminal said NO_TERMINAL (which hides the cause), and an interactive one started
 * the wizard, whose save replaced the file. The `--instance-file` path was worse: it probed, then saved a new store over whatever was there.
 *
 * Now, in live mode and before `--instance-file`: a store that does not load fails the step with the store's own code and a remedy, before the
 * wizard is started, before an instance is probed, and with the file untouched. The question is the server's own loader's (it is live-only and
 * `fromInstanceFile` already imports it); design-only mode never writes a store here and is not changed.
 *
 * It is asked for EVERY way a store can fail to load (the architect's ruling of 2026-11-22): a file that is not JSON or cannot be read, a mode
 * that is too open, a shape that is wrong, a schema from the future or the past. A store that is too open, whose shape is wrong or whose schema
 * is ahead of this build used to reach the wizard (or NO_TERMINAL), whose own refusal B06 then reported as "the answer it got was refused" with
 * a remedy about credentials: nothing had been asked. The step names the code and says what to do, in its own detail line and remedy, before it
 * starts anything. A store that names a default is still KEPT, as it always was (that path writes nothing, and the verify step that follows
 * names the mode); a schema ahead of the build is a warning that carries the code and puts its detail on the step's line, where a warning's
 * detail is otherwise not shown.
 *
 * Nothing the file held reaches the step's answer: the answer goes to `.local/logs`, and the first characters of a credential file are not
 * for a log. Every secret here is assembled, never spelled.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { NOT_STARTED, NO_TERMINAL, fromInstanceFile, loaderRefusal, run as runB06 } from '../lib/steps/B06.mjs';
import { spellings } from '../lib/text.mjs';
import { makeCheckout } from './helpers/workspace.mjs';
import { tempDir } from './helpers/temp.mjs';

const isWindows = process.platform === 'win32';
const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
const CLI = spellings().cli;
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const contract = JSON.parse(readFileSync(join(repoRoot, 'packages/snowarch/dist/contract.json'), 'utf8'));

const SECRET_LIKE = ['sk', 'live', 'q7Zr', '4491xv'].join('-');
const STORED_PASSWORD = ['pw', 'stored', '8821'].join('-');
const FILE_PASSWORD = ['pw', 'file', '5530'].join('-');
const REL = join('.local', 'instances.json');

const ctxFor = (root, over = {}) => ({
  root, mode: 'live', instanceFile: null, env: {}, licence: { state: 'ok' },
  node: { present: true, version: '22.11.0', major: 22 },
  state: { hooksDisabledByBootstrap: false, registration: 'project' },
  ...over,
});

const validStore = (version = 1) => ({
  version,
  defaultInstance: 'keep',
  instances: {
    keep: {
      url: 'https://dev55555.service-now.com', environment: 'pdi', preset: 'read-only',
      auth: { method: 'basic', username: 'kept.user', password: STORED_PASSWORD },
      flags: { WRITE_ENABLED: 'false', CMDB_WRITE_ENABLED: 'false', SCRIPTING_ENABLED: 'false', ATF_ENABLED: 'false', NOW_ASSIST_ENABLED: 'false', FLUENT_ENABLED: 'false' },
      toolPackage: 'full', maxRecords: 100, prodWriteAck: false,
    },
  },
});

/** The stores B06 meets that cannot be read as JSON, and the ones the server's loader refuses for another reason. */
const PLANTS = [
  { name: 'unparseable', code: 'STORE_UNREADABLE', reason: 'not-json', json: false, mode: 0o600, text: `${SECRET_LIKE} { "version": 1, "instances": { "keep": { "auth": { "password": "` },
  { name: 'unreadable (mode 000)', code: 'STORE_UNREADABLE', reason: 'cannot-read', errno: 'EACCES', json: false, mode: 0o000, text: `${JSON.stringify(validStore())}\n`, posixOnly: true, notRoot: true },
  { name: 'too open (mode 0644)', code: 'STORE_PERMISSIONS_TOO_OPEN', json: true, mode: 0o644, text: `${JSON.stringify(validStore())}\n`, posixOnly: true },
  { name: 'newer schema', code: 'STORE_SCHEMA_NEWER', json: true, mode: 0o600, text: `${JSON.stringify(validStore(99))}\n` },
  { name: 'older schema', code: 'STORE_SCHEMA_OUTDATED', json: true, mode: 0o600, text: `${JSON.stringify(validStore(0))}\n` },
  { name: 'wrong shape', code: 'STORE_SCHEMA_INVALID', json: true, mode: 0o600, text: `${JSON.stringify({ version: 1, instances: [] })}\n` },
];
const canPlant = (p) => !(p.posixOnly && isWindows) && !(p.notRoot && isRoot);

function put(root, p) {
  mkdirSync(join(root, '.local'), { recursive: true });
  const file = join(root, REL);
  writeFileSync(file, p.text, { mode: 0o600 });
  if (!isWindows) chmodSync(file, p.mode);
  return { file, bytes: Buffer.from(p.text), mode: isWindows ? null : p.mode, folder: readdirSync(join(root, '.local')).sort() };
}

/** Bytes (through a temporary 0600 when the plant is mode 000), mode and folder: what a refusal must leave exactly as it was. */
function look(root) {
  const file = join(root, REL);
  const mode = isWindows ? null : statSync(file).mode & 0o777;
  if (mode === 0) { chmodSync(file, 0o600); }
  const bytes = readFileSync(file);
  if (mode === 0) { chmodSync(file, 0o000); }
  return { file, bytes, mode, folder: readdirSync(join(root, '.local')).sort() };
}
const unchanged = (root, was) => { const now = look(root); assert.deepEqual({ ...now, file: undefined }, { ...was, file: undefined }); };
const release = (root) => { const file = join(root, REL); if (!isWindows && existsSync(file)) chmodSync(file, 0o600); };

/** A spawn that fails the test if anything reaches it: the wizard must not be started over a store it cannot read. */
const refuseToSpawn = () => { throw new Error('the wizard was started over a store that cannot be read'); };

const WORDS = {
  // ARC-09-C316 — what the file could not be: JSON (`cannot be read as JSON`), or read at all (`cannot be read`: an EACCES, or a folder at the path, was never
  // a file that is not JSON)
  detailWizard: (p) => `STORE_UNREADABLE — ${REL} ${p.reason === 'cannot-read' ? 'cannot be read' : 'cannot be read as JSON'}, so the instance wizard was not started and nothing was changed`,
  detailFile: (p) => `STORE_UNREADABLE — ${REL} ${p.reason === 'cannot-read' ? 'cannot be read' : 'cannot be read as JSON'}, so the instance file was not used and nothing was changed`,
  // ARC-09-C316 (the architect's words of 2026-12-19): a store that is not JSON and a store this account cannot read are two problems, with two remedies.
  // The clauses end in how to run the step again, and have no full stop.
  notJson: `if ${CLI} store backups lists a backup, run ${CLI} store restore with its file name (${CLI} store migrate, store restore and an installer run with --instance-file write them, so there may be none) and run ${CLI} mode live again; if it lists none, move the file aside, which starts an empty store, and run ${CLI} mode live again`,
  cannotRead: `give this account read access: run chmod 600 ${REL} (from the checkout) as the account that owns the file, or ask that account or an administrator to change the owner or the mode, then run ${CLI} mode live again; a backup is not the fix`,
  cannotReadWindows: `give this account read access to the file, or ask the account that owns it or an administrator to do so, then run ${CLI} mode live again; a backup is not the fix`,
  linkToNowhere: `it, or a folder on the way to it, is a link to a place that is not there now: connect the drive or repair the link, then run ${CLI} mode live again`,
  cannotReadOther: (errno) => `the system could not read it (${errno}), so it is not a permissions problem: look at what is at that path, move it aside, which starts an empty store, and run ${CLI} mode live again`,
  invalid: `run ${CLI} instance list, which names the field that is wrong, then correct it in the file yourself, in an editor and not through Claude, or restore a backup if ${CLI} store backups lists one (${CLI} store restore with its file name), or move the file aside, and run ${CLI} mode live again`,
};
/** The remedy for a store that cannot be read as JSON, by why it cannot. */
const remedyFor = (p) => (p.reason === 'cannot-read' ? WORDS.cannotRead : WORDS.notJson);

/** An instance file outside any checkout, 0600, with a password of its own. */
function instanceFile(t) {
  const dir = tempDir('snowarch-c307-if-', t);
  const path = join(dir, 'pdi.json');
  writeFileSync(path, `${JSON.stringify({ version: 1, instances: { pdi: { url: 'https://dev123456.service-now.com', auth: { method: 'basic', username: 'admin', password: FILE_PASSWORD } } } }, null, 2)}\n`);
  if (!isWindows) chmodSync(path, 0o600);
  return path;
}

/** Every string a step answer carries, and every line the step printed: what the bootstrap shows and writes to `.local/logs`. */
const said = (result, lines) => `${JSON.stringify(result)}\n${lines.join('\n')}`;

// ── the wizard path: `mode live` and the installer ───────────────────────────────────────────────────────────────────────────────────────────
for (const p of PLANTS.filter((x) => !x.json)) {
  const skip = !canPlant(p) ? (isWindows ? 'modes are ACL-inherited on Windows' : 'root reads a mode 000 file') : false;

  test(`${p.name}: a live run with a terminal fails the step with the store's code and a remedy, and the wizard is not started`, { skip }, async (t) => {
    const root = makeCheckout({}, t);
    const was = put(root, p);
    try {
      const result = await runB06(ctxFor(root, { isTTY: true, spawn: refuseToSpawn }));
      assert.equal(result.status, 'fail');
      assert.equal(result.detail, WORDS.detailWizard(p));
      assert.equal(result.remedy, remedyFor(p));
      unchanged(root, was);
    } finally { release(root); }
  });

  test(`${p.name}: --yes and no terminal say the same, not NO_TERMINAL, which would hide the cause`, { skip }, async (t) => {
    const root = makeCheckout({}, t);
    const was = put(root, p);
    try {
      for (const over of [{ yes: true, isTTY: true }, { yes: true, isTTY: false }, { isTTY: false }]) {
        const result = await runB06(ctxFor(root, { ...over, spawn: refuseToSpawn }));
        assert.equal(result.status, 'fail', JSON.stringify(over));
        assert.notEqual(result.detail, NO_TERMINAL, JSON.stringify(over));
        assert.equal(result.detail, WORDS.detailWizard(p));
        assert.equal(result.remedy, remedyFor(p));
      }
      unchanged(root, was);
    } finally { release(root); }
  });

  test(`${p.name}: the answer and the lines carry nothing the file held (what is logged is what is shown)`, { skip }, async (t) => {
    const root = makeCheckout({}, t);
    put(root, p);
    try {
      const lines = [];
      const result = await runB06(ctxFor(root, { isTTY: true, spawn: refuseToSpawn, line: (l) => lines.push(l) }));
      const out = said(result, lines);
      for (const piece of [SECRET_LIKE, SECRET_LIKE.slice(0, 6), 'q7Zr', STORED_PASSWORD, 'Unexpected', 'position ']) assert.ok(!out.includes(piece), `${piece} is in: ${out}`);
      assert.ok(!out.includes(root), 'the temp root, an absolute path, is in the answer');
      // and whatever the run left under .local/logs (nothing: B06 writes no log of its own; the runner logs this answer)
      const logs = join(root, '.local', 'logs');
      if (existsSync(logs)) for (const f of readdirSync(logs)) assert.ok(!readFileSync(join(logs, f), 'utf8').includes(SECRET_LIKE), f);
    } finally { release(root); }
  });

  test(`${p.name}: --instance-file fails the step before the instance is probed, and the store is untouched`, { skip }, async (t) => {
    const root = makeCheckout({}, t);
    const was = put(root, p);
    const file = instanceFile(t);
    let probed = 0;
    try {
      const result = await runB06(ctxFor(root, { instanceFile: file, contract, spawn: refuseToSpawn, probeAuth: async () => { probed += 1; return { ok: true }; } }));
      assert.equal(result.status, 'fail');
      assert.equal(result.detail, WORDS.detailFile(p));
      assert.equal(result.remedy, remedyFor(p));
      assert.equal(probed, 0, 'the instance was probed before the store was found unreadable');
      unchanged(root, was);
      assert.ok(!said(result, []).includes(FILE_PASSWORD));
    } finally { release(root); }
  });
}

// ── the instance file asks the server's loader for every other way a store fails to load ───────────────────────────────────────────────────────
for (const p of PLANTS) {
  const skip = !canPlant(p) ? (isWindows ? 'modes are ACL-inherited on Windows' : 'root reads a mode 000 file') : false;

  test(`fromInstanceFile over ${p.name}: refuses with ${p.code} before probing, and the store is byte-identical`, { skip }, async (t) => {
    const root = makeCheckout({}, t);
    const was = put(root, p);
    const file = instanceFile(t);
    let probed = 0;
    try {
      const result = await fromInstanceFile({ root, instanceFile: file, contract, line: () => {}, probeAuth: async () => { probed += 1; return { ok: true }; } });
      assert.equal(result.status, 'fail');
      assert.ok(result.detail.startsWith(`${p.code} — `), result.detail);
      assert.ok(typeof result.remedy === 'string' && result.remedy.length > 0, 'a failure with no remedy prints "none recorded"');
      assert.equal(probed, 0, 'the instance was probed before the store was found unable to load');
      const out = said(result, []);
      assert.ok(!out.includes(SECRET_LIKE) && !out.includes(STORED_PASSWORD) && !out.includes(FILE_PASSWORD));
      assert.ok(!out.includes(root), 'an absolute path, the temp root, is in the answer: it goes to .local/logs');
      unchanged(root, was);
    } finally { release(root); }
  });
}

// ── the wizard path names every other store error as well (the architect's ruling, 2026-11-22) ──────────────────────────────────────────────
// The words are the package's (`store/refusal.ts`, pinned in packages/snowarch/tests/store/open-for-write.test.ts); here they are written out, so that
// the step's answer is held to what a person reads.
const WHAT = {
  STORE_PERMISSIONS_TOO_OPEN: 'can be read by other accounts',
  STORE_SCHEMA_INVALID: 'is not a store this release understands',
  STORE_SCHEMA_NEWER: 'was written by a newer release than this one',
  STORE_SCHEMA_OUTDATED: 'was written by an older release than this one',
};
const REMEDY = {
  STORE_PERMISSIONS_TOO_OPEN: `run chmod 600 ${REL} (from the checkout), then run ${CLI} mode live again`,
  STORE_SCHEMA_INVALID: WORDS.invalid,
  STORE_SCHEMA_NEWER: `run ${CLI} upgrade, then run ${CLI} mode live again`,
  STORE_SCHEMA_OUTDATED: `run ${CLI} store migrate, which keeps a backup, then run ${CLI} mode live again`,
};

/** A store with no default instance (so that the step cannot "keep" it), and one thing changed in its instance. */
const noDefault = (version = 1, over = {}) => {
  const s = validStore(version);
  delete s.defaultInstance;
  s.instances.keep = { ...s.instances.keep, ...over };
  return s;
};
const asText = (v) => `${JSON.stringify(v)}\n`;

const WIZARD_PLANTS = [
  { name: 'too open (mode 0644), no default', code: 'STORE_PERMISSIONS_TOO_OPEN', mode: 0o644, posixOnly: true, text: asText(noDefault()) },
  { name: 'wrong shape', code: 'STORE_SCHEMA_INVALID', mode: 0o600, text: asText({ version: 1, instances: [] }) },
  { name: 'wrong value (the secret as the environment)', code: 'STORE_SCHEMA_INVALID', mode: 0o600, text: asText(noDefault(1, { environment: SECRET_LIKE })) },
  { name: 'unknown field (the secret as its name)', code: 'STORE_SCHEMA_INVALID', mode: 0o600, text: asText(noDefault(1, { [SECRET_LIKE]: 'x' })) },
  { name: 'wrong label (the secret as the label)', code: 'STORE_SCHEMA_INVALID', mode: 0o600, text: asText({ version: 1, instances: { [SECRET_LIKE]: validStore().instances.keep } }) },
  // The fixture has no built contract, so the step cannot tell its own schema version and leaves the migration to the loader's answer.
  { name: 'newer schema, in a checkout that has no contract to say its own', code: 'STORE_SCHEMA_NEWER', mode: 0o600, text: asText(noDefault(99)) },
  { name: 'older schema, in a checkout that has no contract to say its own', code: 'STORE_SCHEMA_OUTDATED', mode: 0o600, text: asText(noDefault(0)) },
];

for (const p of WIZARD_PLANTS) {
  const skip = !canPlant(p) ? (isWindows ? 'modes are ACL-inherited on Windows' : 'root reads a mode 000 file') : false;
  const detail = `${p.code} — ${REL} ${WHAT[p.code]}, so the instance wizard was not started and nothing was changed`;

  test(`${p.name}: a live run, with a terminal or without, fails the step with ${p.code} and its remedy, and the wizard is not started`, { skip }, async (t) => {
    const root = makeCheckout({}, t);
    const was = put(root, p);
    try {
      for (const over of [{ isTTY: true }, { yes: true, isTTY: true }, { yes: true, isTTY: false }, { isTTY: false }]) {
        const lines = [];
        const result = await runB06(ctxFor(root, { ...over, spawn: refuseToSpawn, line: (l) => lines.push(l) }));
        assert.equal(result.status, 'fail', JSON.stringify(over));
        assert.notEqual(result.detail, NO_TERMINAL, `${JSON.stringify(over)}: NO_TERMINAL hides the cause`);
        assert.equal(result.detail, detail, JSON.stringify(over));
        assert.equal(result.remedy, REMEDY[p.code], JSON.stringify(over));
        const out = said(result, lines);
        for (const piece of [SECRET_LIKE, SECRET_LIKE.slice(0, 6), 'q7Zr', STORED_PASSWORD]) assert.ok(!out.includes(piece), `${piece} is in: ${out}`);
        assert.ok(!out.includes(root), 'the temp root, an absolute path, is in the answer');
      }
      unchanged(root, was);
    } finally { release(root); }
  });

  test(`${p.name}: --instance-file says the same of the instance file, before it probes`, { skip }, async (t) => {
    const root = makeCheckout({}, t);
    const was = put(root, p);
    const file = instanceFile(t);
    let probed = 0;
    try {
      const result = await runB06(ctxFor(root, { instanceFile: file, contract, spawn: refuseToSpawn, probeAuth: async () => { probed += 1; return { ok: true }; } }));
      assert.equal(result.status, 'fail');
      assert.equal(result.detail, `${p.code} — ${REL} ${WHAT[p.code]}, so the instance file was not used and nothing was changed`);
      assert.equal(result.remedy, REMEDY[p.code]);
      assert.equal(probed, 0);
      unchanged(root, was);
    } finally { release(root); }
  });
}

/** The contract a built checkout carries: B06 reads its own schema version from it. */
function putContract(root, storeSchemaVersion) {
  const dir = join(root, 'packages', 'snowarch', 'dist');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'contract.json'), `${JSON.stringify({ contractVersion: 1, storeSchemaVersion, tools: [] }, null, 2)}\n`);
}

test('a schema AHEAD of a built checkout is a warning that carries the code and its remedy, and puts its detail on the step\'s line', async (t) => {
  const root = makeCheckout({}, t);
  const was = put(root, { text: asText(validStore(99)), mode: 0o600 });
  putContract(root, 1);
  for (const over of [{ isTTY: true }, { yes: true, isTTY: false }]) {
    const result = await runB06(ctxFor(root, { ...over, spawn: refuseToSpawn }));
    assert.equal(result.status, 'warn', JSON.stringify(over));
    // a warning's detail is on the step line only when the step says so: without this the line is `warn` and nothing else
    assert.equal(result.showDetail, true, 'the line says "warn" and not why');
    assert.equal(result.detail, `STORE_SCHEMA_NEWER — store schema v99 is newer than this build's v1 — ${REMEDY.STORE_SCHEMA_NEWER}`);
  }
  unchanged(root, was);
});

test('...and the instance file is not used then: nothing is probed and the store is as it was', async (t) => {
  const root = makeCheckout({}, t);
  const was = put(root, { text: asText(validStore(99)), mode: 0o600 });
  putContract(root, 1);
  let probed = 0;
  const result = await runB06(ctxFor(root, { instanceFile: instanceFile(t), contract, spawn: refuseToSpawn, probeAuth: async () => { probed += 1; return { ok: true }; } }));
  assert.equal(result.status, 'warn');
  assert.ok(result.detail.startsWith('STORE_SCHEMA_NEWER — '), result.detail);
  assert.equal(probed, 0);
  unchanged(root, was);
});

test('the loader cannot be imported (a checkout with no node_modules): the step does not answer for the wizard probe, which says why, with its remedy', async (t) => {
  const root = makeCheckout({}, t);
  put(root, WIZARD_PLANTS[1]);        // a store of the wrong shape: refused if it could be asked
  const cannot = async () => { throw new Error("Cannot find package 'zod' imported from dist/store/schema.js"); };
  assert.equal(await loaderRefusal(root, NOT_STARTED, { load: cannot }), null);
});

test('the loader, asked: a refusal for a store that does not load, nothing for one that does and nothing for none', async (t) => {
  const root = makeCheckout({}, t);
  assert.equal(await loaderRefusal(root, NOT_STARTED), null, 'no store is a new store, not a refusal');
  const p = WIZARD_PLANTS[1];
  put(root, p);
  const refused = await loaderRefusal(root, NOT_STARTED);
  assert.equal(refused.status, 'fail');
  assert.ok(refused.detail.startsWith(`${p.code} — `), refused.detail);
  put(root, { text: asText(validStore()), mode: 0o600 });
  assert.equal(await loaderRefusal(root, NOT_STARTED), null, 'a store that loads is not refused');
});

test('control: a store that names a default is KEPT even when the loader would refuse its mode: that path writes nothing, and the verify step names the mode', { skip: isWindows ? 'modes are ACL-inherited on Windows' : false }, async (t) => {
  const root = makeCheckout({}, t);
  const was = put(root, { text: asText(validStore()), mode: 0o644 });
  try {
    const result = await runB06(ctxFor(root, { isTTY: true, spawn: refuseToSpawn }));
    assert.equal(result.status, 'ok');
    assert.equal(result.data.kept, true);
    unchanged(root, was);
  } finally { release(root); }
});

// ── what did not change ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('control: a live run with a store that loads and names a default still keeps it, and starts nothing', async (t) => {
  const root = makeCheckout({}, t);
  mkdirSync(join(root, '.local'), { recursive: true });
  writeFileSync(join(root, REL), `${JSON.stringify(validStore())}\n`, { mode: 0o600 });
  const result = await runB06(ctxFor(root, { isTTY: true, spawn: refuseToSpawn }));
  assert.equal(result.status, 'ok');
  assert.equal(result.data.kept, true);
});

test('control: a live run with NO store is not a refusal of the store: a run with no terminal still says NO_TERMINAL, and one with a terminal goes on to the wizard\'s own checks', async (t) => {
  const root = makeCheckout({}, t);
  assert.equal(existsSync(join(root, REL)), false);
  const noTerminal = await runB06(ctxFor(root, { yes: true, isTTY: false, spawn: refuseToSpawn }));
  assert.equal(noTerminal.status, 'fail');
  assert.equal(noTerminal.detail, NO_TERMINAL);
  // With a terminal the step goes on to probe the wizard, which this fixture has not built: a failure of THAT, never of a store that is not there.
  const probed = await runB06(ctxFor(root, { isTTY: true, spawn: () => ({ status: 0, stdout: '', stderr: '' }) }));
  assert.ok(!String(probed.detail).startsWith('STORE_'), probed.detail);
  assert.equal(existsSync(join(root, REL)), false, 'a step that found no store made one');
});

test('control: --instance-file with NO store creates one, as it always did', async (t) => {
  const root = makeCheckout({}, t);
  const file = instanceFile(t);
  const result = await fromInstanceFile({ root, instanceFile: file, contract, line: () => {}, probeAuth: async () => ({ ok: true }) });
  assert.equal(result.status, 'ok', result.detail);
  const saved = JSON.parse(readFileSync(join(root, REL), 'utf8'));
  assert.deepEqual(Object.keys(saved.instances), ['pdi']);
});

test('control: in design-only mode a store that cannot be read is neither written nor asked about: the step answers as it did, and starts nothing', async (t) => {
  const root = makeCheckout({}, t);
  const was = put(root, PLANTS[0]);
  const result = await runB06(ctxFor(root, { mode: 'design-only', spawn: refuseToSpawn }));
  // design-only never writes a store in this step, so it is not asked (and a checkout with no node_modules could not ask: the question is the package's)
  assert.deepEqual([result.status, result.detail], ['ok', 'store present and current; no wizard in design-only mode']);
  unchanged(root, was);
});

// ── ARC-09-C316: the remedy is the one for the class, and the rule has a name ───────────────────────────────────────────────────────────────

const UNREADABLE = PLANTS.find((x) => x.reason === 'cannot-read');

test('on Windows (the platform stub) a store this account cannot read is told no POSIX command: --instance-file and the wizard path say the Windows words', { skip: !canPlant(UNREADABLE) ? 'a mode 000 file cannot be made here' : false }, async (t) => {
  const root = makeCheckout({}, t);
  const was = put(root, UNREADABLE);
  const file = instanceFile(t);
  try {
    const viaFile = await fromInstanceFile({ root, instanceFile: file, contract, plat: 'win32', env: {}, line: () => {}, probeAuth: async () => ({ ok: true }) });
    assert.equal(viaFile.status, 'fail');
    assert.equal(viaFile.remedy, WORDS.cannotReadWindows);
    // ARC-09-C372 — started by Claude Code the sandbox is the likelier reason, and the way on is the user's own terminal.
    const inClaude = await fromInstanceFile({ root, instanceFile: file, contract, plat: 'win32', env: { CLAUDECODE: '1' }, line: () => {}, probeAuth: async () => ({ ok: true }) });
    assert.match(inClaude.remedy, /^run it in your own terminal/);
    assert.equal(viaFile.detail, WORDS.detailFile(UNREADABLE));
    const viaWizard = await runB06(ctxFor(root, { isTTY: true, plat: 'win32', spawn: refuseToSpawn }));
    assert.equal(viaWizard.status, 'fail');
    assert.equal(viaWizard.remedy, WORDS.cannotReadWindows);
    assert.equal(viaWizard.detail, WORDS.detailWizard(UNREADABLE));
    for (const said of [viaFile, viaWizard]) assert.ok(!/chmod|chown|\bsudo\b/.test(JSON.stringify(said)), 'a POSIX command was printed for Windows');
    unchanged(root, was);
  } finally { release(root); }
});

test('a folder at the path of the store is not a permissions problem: the read failed with its own errno, the remedy names it, and no chmod is printed (it can be made on every platform)', async (t) => {
  const root = makeCheckout({}, t);
  mkdirSync(join(root, '.local'), { recursive: true });
  mkdirSync(join(root, REL), { mode: 0o700 });
  const { loadStore } = await import('../../../packages/snowarch/dist/store/index.js');
  const loaded = loadStore(join(root, REL));
  const errno = loaded.error?.errno;
  assert.match(errno ?? '', /^E[A-Z]+$/, 'the loader names the errno of the failed read');
  const permission = errno === 'EACCES' || errno === 'EPERM';
  const expected = permission ? (isWindows ? WORDS.cannotReadWindows : WORDS.cannotRead) : WORDS.cannotReadOther(errno);
  const viaFile = await fromInstanceFile({ root, instanceFile: instanceFile(t), contract, line: () => {}, probeAuth: async () => ({ ok: true }) });
  assert.equal(viaFile.status, 'fail');
  assert.equal(viaFile.remedy, expected);
  // a folder, or a read that was refused, is a file that could not be READ: the step does not say that it is not JSON
  assert.equal(viaFile.detail, WORDS.detailFile({ reason: 'cannot-read' }));
  const viaWizard = await runB06(ctxFor(root, { isTTY: true, spawn: refuseToSpawn }));
  assert.equal(viaWizard.remedy, expected);
  assert.equal(viaWizard.detail, WORDS.detailWizard({ reason: 'cannot-read' }));
  if (!permission) for (const said of [viaFile, viaWizard]) assert.ok(!/chmod|chown|\bsudo\b/.test(JSON.stringify(said)), 'a chmod on a folder would do harm');
  assert.ok(statSync(join(root, REL)).isDirectory(), 'the folder is still there');
});

test('ARC-09-C323 — the store is a link to a drive that is not connected: the step says so, on the file path and before the wizard, and tells nobody to start an empty store', async (t) => {
  const root = makeCheckout({}, t);
  mkdirSync(join(root, '.local'), { recursive: true });
  symlinkSync(join(root, 'not-connected', 'instances.json'), join(root, REL), 'junction');
  const viaFile = await fromInstanceFile({ root, instanceFile: instanceFile(t), contract, line: () => {}, probeAuth: async () => ({ ok: true }) });
  const viaWizard = await runB06(ctxFor(root, { isTTY: true, spawn: refuseToSpawn }));
  assert.equal(viaFile.detail, WORDS.detailFile({ reason: 'cannot-read' }));
  assert.equal(viaWizard.detail, WORDS.detailWizard({ reason: 'cannot-read' }));
  for (const said of [viaFile, viaWizard]) {
    assert.equal(said.status, 'fail');
    assert.equal(said.remedy, WORDS.linkToNowhere);
    assert.doesNotMatch(JSON.stringify(said), /chmod|chown|\bsudo\b|empty store/);
  }
  assert.ok(lstatSync(join(root, REL)).isSymbolicLink(), 'the link is still there');
});

test('ARC-09-C316 — no path of the installer that refuses a store prints no remedy: every planted class, by every entry, has one, and it is not "none recorded"', async (t) => {
  let refusals = 0;
  for (const p of [...PLANTS.filter((x) => !x.json), ...WIZARD_PLANTS]) {
    if (!canPlant(p)) continue;
    const root = makeCheckout({}, t);
    put(root, p);
    try {
      for (const over of [{ isTTY: true }, { yes: true, isTTY: false }]) {
        const result = await runB06(ctxFor(root, { ...over, spawn: refuseToSpawn }));
        assert.equal(result.status, 'fail', `${p.name} ${JSON.stringify(over)}`);
        assert.ok(typeof result.remedy === 'string' && result.remedy.length > 0, `${p.name}: a failure with no remedy prints "none recorded"`);
        assert.ok(/\b(run|restore|move|give|correct|look)\b/.test(result.remedy), `${p.name}: the remedy carries no instruction: ${result.remedy}`);
        refusals += 1;
      }
      const viaFile = await fromInstanceFile({ root, instanceFile: instanceFile(t), contract, line: () => {}, probeAuth: async () => ({ ok: true }) });
      assert.ok(typeof viaFile.remedy === 'string' && viaFile.remedy.length > 0 && /\b(run|restore|move|give|correct|look)\b/.test(viaFile.remedy), `${p.name} --instance-file: ${viaFile.remedy}`);
      refusals += 1;
    } finally { release(root); }
  }
  assert.ok(refusals >= 20, `the rule judged ${refusals} refusals`);
});
