// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C399 — documents on Windows do what the texts say.
 *
 * The two Word converters are said to give the same document. The one for Windows printed the source of a Mermaid diagram as code into the client's file, where
 * the other writes a note. And the page renderer took `-Pages 0,2` for the page 2: with -File an argument is text, and PowerShell reads the comma as a sign of
 * thousands. Python runs everywhere; the .ps1 files need the Windows PowerShell that the Windows cells have.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { tempDir } from '../tools/snowarch/tests/helpers/temp.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WINDOWS = process.platform === 'win32';
// unlicensed start: the version of python, which is no product of ours
const python = ['python3', 'python'].find((p) => spawnSync(p, ['--version'], { encoding: 'utf8' }).status === 0) ?? null;
const POWERSHELL = ['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File'];
const NOTE = '[diagram — embed the rendered figure image (Diagramming Specialist / draw.io); Mermaid source omitted from Word export]';

/** One member of a ZIP, found through its central directory. */
function member(zip, name) {
  let at = zip.readUInt32LE(zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])) + 16);
  for (; zip.readUInt32LE(at) === 0x02014b50; at += 46 + zip.readUInt16LE(at + 28) + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)) {
    if (zip.toString('utf8', at + 46, at + 46 + zip.readUInt16LE(at + 28)).replace(/\\/g, '/') !== name) continue;
    const local = zip.readUInt32LE(at + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const bytes = zip.subarray(start, start + zip.readUInt32LE(at + 20));
    return (zip.readUInt16LE(at + 10) === 0 ? bytes : inflateRawSync(bytes)).toString('utf8');
  }
  throw new Error(`${name} is not in the file`);
}

/** The text of the Word file that a converter makes of a page with two diagrams, a block of code and a line after them. */
function converted(t, program, [src, out]) {
  const dir = tempDir('snowarch-word-', t);
  writeFileSync(join(dir, 'a.md'), '# Title\n\n```mermaid\ngraph TD; Alpha-->Beta\n```\n\n``` MMD\nBeta-->Gamma\n```\n\n```js\nconst kept = 1;\n```\n\nThe last line.\n');
  // unlicensed start: the two document converters, which read no licence and start no product
  const r = spawnSync(program[0], [...program.slice(1), src, join(dir, 'a.md'), out, join(dir, 'a.docx')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return member(readFileSync(join(dir, 'a.docx')), 'word/document.xml');
}

function noSource(xml) {
  assert.doesNotMatch(xml, /Alpha|Gamma/, 'the source of a diagram stands in the document');
  assert.equal(xml.split(NOTE).length - 1, 2, 'one note for each diagram');
  assert.match(xml, /const kept = 1;/, 'a block of code is still code');
  assert.match(xml, /The last line\./);
}

test('ARC-09-C399 — md-to-docx.py writes a note in the place of a Mermaid block', { skip: python ? false : 'no Python on this machine' }, (t) => {
  noSource(converted(t, [python, join(ROOT, 'scripts', 'md-to-docx.py')], ['--src', '--out']));
});

test('ARC-09-C399 — md-to-docx.ps1 writes the same note', { skip: WINDOWS ? false : 'Windows PowerShell only' }, (t) => {
  noSource(converted(t, [...POWERSHELL, join(ROOT, 'scripts', 'md-to-docx.ps1')], ['-Src', '-Out']));
});

test('ARC-09-C399 — both converters hold the rule and the words, and the .ps1 reads the word before its loop writes over it', () => {
  const ps1 = readFileSync(join(ROOT, 'scripts', 'md-to-docx.ps1'), 'utf8');
  // The file has no byte order mark, so 5.1 would misread a dash in it: the dash is made from its number.
  assert.ok(ps1.includes(NOTE.replace('—', "' + [char]0x2014 + '")), 'the words differ from the note of md-to-docx.py');
  const word = ps1.indexOf('$lang = $Matches[1]');
  assert.ok(word > 0 && word < ps1.indexOf("-notmatch '^\\s*```'"), 'the word after the fence is read after the loop');
  assert.match(ps1, /\$lang -eq 'mermaid' -or \$lang -eq 'mmd'/);
});

test('ARC-09-C399 — render-pdf-pages.ps1 takes its pages as a text, by name, and says when it wrote none', () => {
  const ps1 = readFileSync(join(ROOT, 'scripts', 'render-pdf-pages.ps1'), 'utf8');
  assert.match(ps1, /\[CmdletBinding\(PositionalBinding=\$false\)\]\r?\nparam\(/);
  assert.match(ps1, /\[string\]\$Pages = '0'/);
  assert.match(ps1, /if \(\$written -eq 0\) \{ exit 1 \}/);
});

test('ARC-09-C399 — a skill, an agent and the page of the scripts give each .ps1 as a line that starts in Git Bash and in PowerShell', () => {
  // Claude's shell on Windows is Git Bash: it starts no .ps1 by its name, and it takes an unquoted backslash away. PowerShell's default policy refuses the name.
  const LINE = 'powershell -NoProfile -ExecutionPolicy Bypass -File scripts/';
  const texts = [...readdirSync(join(ROOT, '.claude', 'skills')).map((d) => `.claude/skills/${d}/SKILL.md`),
    ...readdirSync(join(ROOT, '.claude', 'agents')).filter((f) => f.endsWith('.md')).map((f) => `.claude/agents/${f}`), 'scripts/README.md'];
  let lines = 0;
  for (const rel of texts) {
    const text = readFileSync(join(ROOT, rel), 'utf8');
    // In a skill or an agent every mention is an instruction; the page of the scripts also has tables that only name a file.
    for (const [span] of text.matchAll(/`[^`\n]*\.ps1\b[^`\n]*`|^powershell .*$/gm)) {
      if (rel.startsWith('scripts/') && /^`[\w*-]*\.ps1`$/.test(span)) continue;
      assert.ok(span.replace(/^`/, '').startsWith(LINE), `${rel}: ${span}`);
      assert.doesNotMatch(span, /\\/, `${rel}: ${span}`);
      lines += 1;
    }
  }
  assert.ok(lines >= 14, `${lines} lines`);
});

test('ARC-09-C399 — the pages of the renderer are written in double quotes, which cmd.exe takes off too', () => {
  for (const rel of ['scripts/render-pdf-pages.ps1', 'scripts/README.md']) {
    const text = readFileSync(join(ROOT, rel), 'utf8');
    assert.match(text, /-Pages "0,2/, rel);
    assert.doesNotMatch(text, /-Pages '/, rel);
  }
});

/** A PDF of `n` empty pages, the smallest that a reader opens. */
function pdf(n) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${n} /Kids [${Array.from({ length: n }, (_, i) => `${i + 3} 0 R`).join(' ')}] >>`,
    ...Array.from({ length: n }, () => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>')];
  let text = '%PDF-1.4\n';
  const at = objects.map((o, i) => { const start = text.length; text += `${i + 1} 0 obj\n${o}\nendobj\n`; return start; });
  const xref = text.length;
  return `${text}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, '0')} 00000 n \n`).join('')}`
    + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}

test('ARC-09-C399 — on a real Windows: the pages asked for are written, and a wrong call ends with a sentence and not with exit 0', {
  skip: WINDOWS ? false : 'Windows.Data.Pdf is a part of Windows',
}, (t) => {
  const dir = tempDir('snowarch pages ', t);
  const file = join(dir, 'five.pdf');
  writeFileSync(file, pdf(5), 'latin1');
  const run = (...args) => {
    const r = spawnSync(POWERSHELL[0], [...POWERSHELL.slice(1), join(ROOT, 'scripts', 'render-pdf-pages.ps1'), ...args], { encoding: 'utf8' });
    return { status: r.status, text: `${r.stdout}${r.stderr}`, written: [...r.stdout.matchAll(/page(\d+)\.png/g)].map((m) => Number(m[1])) };
  };
  const all = run('-Pdf', file, '-OutDir', dir, '-Pages', '0,2,4');
  assert.deepEqual([all.status, all.written], [0, [1, 3, 5]], all.text);
  assert.deepEqual(run('-Pdf', file, '-OutDir', dir).written, [1]);
  // As the message and the page write it, in cmd.exe.
  // unlicensed start: the page renderer, which reads no licence and starts no product
  const cmd = spawnSync('cmd.exe', ['/d', '/s', '/c', `"${POWERSHELL.join(' ')} "${join(ROOT, 'scripts', 'render-pdf-pages.ps1')}" -Pdf "${file}" -OutDir "${dir}" -Pages "0,2""`],
    { encoding: 'utf8', windowsVerbatimArguments: true });
  assert.equal(cmd.status, 0, `${cmd.stdout}${cmd.stderr}`);
  assert.deepEqual([...cmd.stdout.matchAll(/page(\d+)\.png/g)].map((m) => Number(m[1])), [1, 3]);
  const none = run('-Pdf', file, '-OutDir', dir, '-Pages', '9');
  assert.equal(none.status, 1, none.text);
  assert.match(none.text, /no page 9: the last one is 4/);
  const word = run('-Pdf', join(dir, 'a.docx'), '-OutDir', dir);
  assert.equal(word.status, 2, word.text);
  assert.match(word.text, /is not a PDF\. Open the document in Word, save it as PDF/);
  assert.notEqual(run('-Pdf', file, '-OutDir', dir, '-Pages', '0', '2').status, 0, 'a free argument was taken for the width');
});

test('ARC-09-C399 — the User Guide says of the PDF check what E-04 does: it looks for Word', () => {
  assert.match(readFileSync(join(ROOT, 'docs', 'AI-Architect-User-Guide.html'), 'utf8'), /<td>pdf \(the PDF check\)<\/td><td>LibreOffice<\/td><td>Word<\/td>/);
});
