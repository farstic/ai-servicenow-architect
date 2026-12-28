// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C419 — the statements of a reply that something is not in the documentation, and what the model is asked about them.
 *
 * WHY. In the exam of 28 December 2026 114 of 166 answers held at least one such statement that a page refutes: the commonest fault of both versions. A
 * second look, asked for once at the end of the turn, mended 36 of 47 of them on paper and made nothing worse in 48 changes.
 *
 * HOW. By the words alone: whether a statement is true is not known here, and the ask does not claim to know. So the list is wide on purpose: a true
 * statement that is looked up once more costs a search, a false one that is missed stays in the answer. English and Bulgarian, sentence by sentence.
 *
 * Every repetition has a bound, and a sentence is read up to MAX_SENTENCE: this runs at the end of every turn. `\b` knows no Cyrillic, so the ends of a
 * word are written out.
 */
const W = '[\\p{L}\\p{N}_]';
const B = `(?<!${W})`;
const E = `(?!${W})`;
/** Up to `n` words in between. */
const upTo = (n) => `(?: \\S{1,60}){0,${n}}`;

const SRC = '(?:corpus|documentation|docs|(?:documented )?pages?(?: I (?:read|opened|checked))?|lookups?)';
const SAY = '(?:say|state|document|describe|define|explain|give|show|confirm|name|mention|list|cover|tell|print|specify|include|answer|address|settle)';
const EN = [
  `(?:${B}(?:not|never|nowhere)|n't)${upTo(3)} documented${E}`,
  `${B}undocumented${E}`,
  `${B}no (?:\\S{1,60} ){0,6}(?:(?:is|are|was|were) )?documented${E}`,
  `${B}${SRC}${upTo(3)} (?:does|do|did|is|are|was|were)(?:n't| not)${upTo(3)} ${SAY}`,
  `(?:${B}not|n't)${upTo(2)} (?:covered|described|defined|stated|listed|named|mentioned|shown|given|explained|found|spelled out|confirmed)${upTo(5)} (?:in|by|on) (?:(?:the|these|those|any|my) )?(?:\\S{1,60} )?${SRC}`,
  `${B}(?:found|find|finds|see|saw) (?:no|nothing)${E}`,
  `${B}(?:did|could|can|do)(?:n't| not) (?:find|confirm|locate)${E}`,
  `${B}no ${SRC}${E}${upTo(4)} (?:say|state|describe|document|cover|show|name|give|place|mention|confirm|print|tell)`,
  `${B}not (?:in|on|part of) (?:(?:the|these|those|any) )?(?:bundled )?${SRC}`,
  `${B}${SRC} (?:gives?|has|have|holds?|offers?|contains?|names?|shows?|says?|lists?) (?:no|nothing|none)${E}`,
  `${B}nothing in (?:the )?(?:bundled )?(?:corpus|documentation|docs)`,
  `${B}verify (?:(?:it|this|them|that) )?(?:on|in|with) (?:(?:the|your) )?(?:instance|ServiceNow)`,
  `${B}(?:only|just)${upTo(4)} (?:is|are) documented${E}`,
  `${B}(?:it|that|which) (?:also )?(?:does|do)(?:n't| not) (?:say|state|describe|explain|define)${E}`,
];
const BG_SRC = `(?:корпус|документаци|страниц|прочетен)${W}{0,12}`;
const PRON = '(?:(?:ги|го|я|ми|се) )?';
const BG = [
  `${B}не (?:е|са) (?:${W}{1,40} ){0,2}(?:документиран|описан|посочен|дефиниран|потвърден|указан|уточнен|споменат|показан|обяснен)`,
  `${B}недокументиран`,
  `${B}${BG_SRC}${upTo(4)} не ${PRON}(?:казва|потвърждава|документира|описва|посочва|дава|показва|споменава|уточнява|обяснява|съдържа|назовава|определя|изброява)`,
  `${B}не ${PRON}(?:намерих|открих|намирам|откривам|намира|открива)${E}`,
  `${B}няма ${PRON}(?:\\S{1,60} ){0,5}(?:(?:в|на|по) )?${BG_SRC}`,
  `${B}${BG_SRC}${upTo(4)} (?:няма|липсва)${E}`,
  `${B}липсва(?:т)?${upTo(4)} ${BG_SRC}`,
  `${B}извън ${BG_SRC}`,
  `${B}не ${PRON}показва(?:т)? като${E}`,
  `${B}провер(?:ете|и|ява|яват|ите)${upTo(3)} (?:в|на) инстанци`,
];
const RULES = [...EN, ...BG].map((r) => new RegExp(r, 'iu'));

const MAX_SENTENCE = 1_200;
/** How many list lines below a "Not documented:" count with it. */
const MAX_LIST = 40;
export const MAX_EXAMPLES = 5;
export const MAX_EXAMPLE = 160;

const plain = (s) => s.slice(0, MAX_SENTENCE).replace(/[*_`]/g, '').replace(/\u2019/g, "'").replace(/\s+/g, ' ').trim();
/** Does this sentence say that something is missing in the documentation, or leave it to the instance? */
export const saysAbsent = (sentence) => { const s = plain(sentence); return RULES.some((r) => r.test(s)); };

const LIST_ITEM = /^\s*(?:[-*+]|\d{1,3}[.)])\s+/;
const MARKUP = /^(?:[-*+]\s+|\d{1,3}[.)]\s+|#{1,6}\s+|\|)/;
// The bar of a table is split at by itself: with `\s*` on both sides of it a line of 40,000 spaces took a second.
const sentencesOf = (line) => line.trim().replace(MARKUP, '').split(/(?<=[.!?:;])\s+(?=[A-ZА-Я`*"„«([])|\|/u).map((s) => s.trim()).filter((s) => s.length > 8);

/** A statement this short ("Verify on the instance.") does not say what it is about: it is shown with the words in front of it on its line. */
const SHORT = 60;
const inContext = (own, k) => {
  let s = own[k];
  for (let j = k - 1; j >= 0 && plain(s).length < SHORT; j -= 1) s = `${own[j]} ${s}`;
  return s;
};

/**
 * The statements, in the order of the reply. `lines` are the reply's, without its code fences and a finding's printed copy. A heading, or a line that ends
 * with a colon, that says it is counted by the list below it: each entry is one statement, shown with the words above it.
 */
export function absenceStatements(lines, { typed = '' } = {}) {
  const found = [];
  const quoted = plain(typed).toLowerCase();
  const add = (s, shown = s) => { if (!(quoted && quoted.includes(plain(s).toLowerCase()))) found.push(shown); };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\s*>/.test(line)) continue;                                  // a quotation, the user's or a page's
    const own = sentencesOf(line);
    const last = own.at(-1);
    const leads = last && (/^\s*#/.test(line) || /:[*_\s]*$/.test(line)) && saysAbsent(last);
    (leads ? own.slice(0, -1) : own).forEach((s, k) => { if (saysAbsent(s)) add(s, inContext(own, k)); });
    if (!leads) continue;
    let j = i + 1;
    while (j < lines.length && lines[j].trim() === '') j += 1;
    let entries = 0;
    for (; j < lines.length && entries < MAX_LIST && LIST_ITEM.test(lines[j]); j += 1) { add(`${last} ${lines[j].replace(LIST_ITEM, '').trim()}`); entries += 1; }
    if (entries === 0) add(last, inContext(own, own.length - 1)); else i = j - 1;
  }
  return found;
}

const example = (s) => {
  // A citation says nothing here and takes the room; the end of the sentence is what says that something is missing, so a long one loses its beginning.
  const one = s.slice(-MAX_SENTENCE).replace(/\*?\(citations?:[^)]{0,400}\)?\*?/g, '').replace(/[*]/g, '').replace(/["\u201c\u201d\u201e]/g, "'").replace(/\s+/g, ' ').trim();
  if (one.length <= MAX_EXAMPLE) return `"${one}"`;
  const head = one.slice(0, MAX_EXAMPLE - 1).trimEnd();
  return saysAbsent(head) ? `"${head}…"` : `"…${one.slice(-(MAX_EXAMPLE - 1)).trimStart()}"`;
};

/** At most MAX_EXAMPLES, in the order of the reply; one that stands whole in another says nothing more. */
function examplesOf(statements) {
  const all = [...new Set(statements.slice(0, MAX_EXAMPLES * 4).map(example))];
  return all.filter((e) => !all.some((o) => o !== e && o.includes(e.slice(1, -1)))).slice(0, MAX_EXAMPLES);
}

/** The closing sentence, only when nothing else is asked: with another part in front, a line of that part is wanted anyway. */
const NOTHING = ' If none changes, write only "Checked again: nothing to correct."';

/** What the model is asked. The words from "Look once more" on are the text that was tried (the architect, 2026-12-28): a change to them is a new trial. */
export function absenceAsk(statements, { alone = true } = {}) {
  if (statements.length === 0) return null;
  const at = `${statements.length} ${statements.length === 1 ? 'place' : 'places'}`;
  return `Your reply says at ${at} that something is missing, is not documented or was not found, for example: ${examplesOf(statements).join('; ')}. `
    + 'Look once more at every such statement of the reply: search again with words that you have not used yet: the label as well as the column name, the word an '
    + 'administrator would use, the older or newer name of the product, and the reference pages (tables, roles, properties, API, release notes). At most three searches '
    + 'for a statement and ten in all. If a page tells exactly this about exactly this thing, add one line that starts "Correction:" with the sentence that stands '
    + 'instead, with nothing in it that the page does not print, and the page. If a page tells one part of it, that line says which part is documented and that the rest '
    + 'is still not found. Everything else stays as it is: a page about another product, edition, table or case, a page that only confirms that the thing cannot be done, '
    + `and a statement about what you yourself did or read. Write no line about a statement that stays.${alone ? NOTHING : ''}`;
}
