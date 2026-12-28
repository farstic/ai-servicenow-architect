// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C419 — the second look at one's own "not documented", in the one ask that a turn has.
 *
 * The finder reads words and judges nothing: the cases below hold which sentences it sees, in both languages, and that it stays out of what is not the
 * reply's own statement. The hook's cases hold where the part stands in the ask, and when nothing is asked at all.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { absenceAsk, absenceStatements, MAX_EXAMPLE, saysAbsent } from '../../tools/snowarch/lib/docs/absence.mjs';
import { PAGE, bash, cite, readPage, silent, stop, withInstall } from '../helpers/lever2.mjs';

const EN = ['The choice values are not documented in the bundled corpus.', "It isn't documented here.", 'That limit is undocumented.', 'No page documented this field, and no value of it is documented.',
  'The page does not say which role it takes.', "The corpus doesn't explicitly name a parent table.", 'The parent is not named in the documentation.', 'I found no page for it.',
  "I couldn't confirm the default.", 'No page says who approves it.', 'The property is not in the corpus.', 'The documentation gives no value.', 'There is nothing in the corpus about it.',
  'Verify it on the instance.', 'Only the portal is documented.', "It does not say how long it waits."];
const BG = ['Стойностите не са документирани в корпуса.', 'Това поле е недокументирано.', 'Корпусът не описва тази таблица.', 'Не намерих страница за това.', 'В документацията няма такава стойност: няма страница за нея.',
  'В прочетените страници липсва описание.', 'Липсва в наличната документация.', 'Това е извън корпуса.', 'Полето не се показва като задължително.', 'Проверете го на инстанцията.'];
const NOT = ['The incident moves from New to In Progress.', 'The table extends task.', 'You need the itil role.', 'See the page for the steps.', 'Заявката отива при ръководителя.', 'Таблицата наследява task.'];

test('ARC-09-C419 — each family of phrases is seen, in English and in Bulgarian, and a plain statement is not', () => {
  for (const s of [...EN, ...BG]) assert.equal(saysAbsent(s), true, s);
  for (const s of NOT) assert.equal(saysAbsent(s), false, s);
  assert.equal(saysAbsent('The state is **not** `documented` in the corpus.'), true, 'emphasis and code marks hide nothing');
  assert.equal(saysAbsent('The page doesn\u2019t say it.'), true, 'the curly apostrophe');
});

test('ARC-09-C419 — a heading or a line that ends with a colon counts with the list below it, each entry once', () => {
  const list = ['Not documented in the bundled corpus:', '', '- the choice values of `state`', '- the parent of `sn_x`', 'The table extends task.'];
  assert.deepEqual(absenceStatements(list), ['Not documented in the bundled corpus: the choice values of `state`', 'Not documented in the bundled corpus: the parent of `sn_x`']);
  assert.deepEqual(absenceStatements(['## Не е документирано', '1. ролята', '2. полето']), ['## Не е документирано ролята', '## Не е документирано полето'].map((s) => s.slice(3)));
  assert.equal(absenceStatements(['Not documented in the bundled corpus:', 'The table extends task.']).length, 1, 'no list: the line itself');
});

test('ARC-09-C419 — a quotation, and the user\'s own words, are no statement of the reply', () => {
  assert.deepEqual(absenceStatements(['> The page does not say it.']), []);
  assert.deepEqual(absenceStatements(['You wrote: The role is not documented anywhere.'], { typed: 'you wrote: the role is not documented anywhere. is that so?' }), []);
});

test('ARC-09-C419 — the ask: five examples of nine, each cut, a short one with the words in front of it', () => {
  const nine = Array.from({ length: 9 }, (_, i) => `The value number ${i} of the field is not documented in the corpus.`);
  const ask = absenceAsk(nine);
  assert.match(ask, /^Your reply says at 9 places that something is missing, is not documented or was not found, for example: "/);
  assert.equal(ask.split('is not documented in the corpus.').length - 1, 5);
  assert.ok(ask.includes('number 0') && ask.includes('number 4') && !ask.includes('number 5'), 'the first five, in order');
  assert.match(ask, /Write no line about a statement that stays\. If none changes, write only "Checked again: nothing to correct\."$/);
  assert.match(absenceAsk(nine, { alone: false }), /Write no line about a statement that stays\.$/);
  assert.match(absenceAsk([nine[0]]), /^Your reply says at 1 place that/);
  assert.equal(absenceAsk([]), null);
  const long = `${'The approval group of the second step '.repeat(8)}is not documented.`;
  const [, shown] = /for example: "([^"]*)"/.exec(absenceAsk([long]));
  assert.ok(shown.length <= MAX_EXAMPLE && shown.endsWith('is not documented.'), shown);
  assert.match(absenceAsk(absenceStatements(['The parent of `sn_x` is unclear to me. Verify on the instance.'])), /"The parent of `sn_x` is unclear to me\. Verify on the instance\."/);
});

test('ARC-09-C419 — a long line costs no time', () => {
  for (const s of ['a'.repeat(40_000), ' '.repeat(40_000), '| '.repeat(20_000), 'no '.repeat(13_000), 'page does not '.repeat(3_000), 'няма корпус '.repeat(3_000), 'Not a. '.repeat(6_000)]) {
    const from = process.hrtime.bigint();
    absenceAsk(absenceStatements([s]));
    const ms = Number(process.hrtime.bigint() - from) / 1e6;
    assert.ok(ms < 400, `${JSON.stringify(s.slice(0, 12))}… took ${ms.toFixed(0)} ms`);
  }
});

// ---- the hook ------------------------------------------------------------------------------------------------------------------------
const ON = { options: { blocking: ['citedUnread', 'unsupportedName', 'absence'] } };
const MISSING = 'The choice values of the field are not documented in the bundled corpus.';
const PART = /something is missing, is not documented or was not found/;

withInstall('ARC-09-C419 — the hook asks once, after the pages and the names, with the closing words once at the end', async (t, i) => {
  const rows = readPage('r', i.abs(PAGE.alpha));
  const alone = await stop(t, { rows, message: MISSING, seams: ON });
  assert.equal(alone.decision, 'block');
  assert.match(alone.reason, /^Your reply says at 1 place that .*Checked again: nothing to correct\." Do not mention this notice\.$/s);
  const both = await stop(t, { rows, message: `${cite(PAGE.beta)}\n${MISSING}`, seams: ON });
  assert.ok(both.reason.indexOf(PAGE.beta) > 0 && both.reason.indexOf(PAGE.beta) < both.reason.search(PART), 'the order');
  assert.doesNotMatch(both.reason, /Checked again/, 'a line is wanted by the first part anyway');
  assert.match(both.reason, /changes in the answer\. Your reply says at .* Write no line about a statement that stays\. If the answer has a Part 3, .* Write nothing else \(.*\), and do not write a withdrawn name or path again\. Do not mention this notice\.$/s,
    'the closing sentences stand once, behind both');
  assert.equal(both.reason.split('Write nothing else').length - 1, 1);
  assert.equal(both.reason.split('Do not mention this notice.').length - 1, 1);
  const bg = await stop(t, { rows, message: 'Това не е описано в документацията.', seams: ON });
  assert.match(bg.reason, PART);
});

withInstall('ARC-09-C419 — nothing is asked: the class off, a chat, no documentation, a code fence, the continuation', async (t, i) => {
  const rows = readPage('r', i.abs(PAGE.alpha));
  silent(await stop(t, { rows, message: MISSING }), 'the class is not among those that ask');
  silent(await stop(t, { rows, message: MISSING, seams: { classesText: null, options: { blocking: [] } } }), 'nothing asks');
  silent(await stop(t, { rows: [], message: MISSING, seams: ON }), 'nothing was looked up and nothing cited');
  assert.match((await stop(t, { rows: bash('b', 'ls'), message: MISSING, seams: ON })).reason, PART, 'the control: something was looked up');
  silent(await stop(t, { rows, message: `Look:\n\`\`\`\n${MISSING}\n\`\`\`\nDone.`, seams: ON }), 'a code fence');
  silent(await stop(t, { rows, message: 'The role is not documented anywhere.', prompt: 'The role is not documented anywhere. Is that so?', seams: ON }), 'the words of the user');
  silent(await stop(t, { rows, message: 'Checked again: nothing to correct. The page does not say it.', input: { stop_hook_active: true }, seams: ON }), 'the continuation, for the model and for the user');
  rmSync(join(i.root, 'vendor', 'ServiceNowDocs'), { recursive: true });
  silent(await stop(t, { rows: bash('b', 'ls'), message: MISSING, seams: ON }), 'no documentation in this checkout');
});

test('ARC-09-C419 — the class is data: in the shipped file it asks, and its line says where the numbers come from', () => {
  const data = JSON.parse(readFileSync(new URL('../../tools/snowarch/lib/docs/grounding-classes.json', import.meta.url), 'utf8'));
  assert.ok(data.blocking.includes('absence'));
  assert.match(data._c419, /36 of 47/);
});
