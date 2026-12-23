"use strict";

const { diffKeys } = require("../../orbit-core/ui/diff");
const { tokens, same, blank, wordy, isStop, tally, beyond } = require("./text-units");
const { ITEM_MARK } = require("./text-outline");

const ITEM = new RegExp(`^[>\\s]*${ITEM_MARK}\\s+(?:\\[.\\]\\s)?`, "u"), LEAST_WORDS = 4, MAX_WORDS = 1000, MAX_COMPARED = 5e8;
const isPause = (list, i) => isStop(list, i) || /^[，、]$/.test(list[i]) || (list[i] === "," && blank(list[i + 1] ?? ""));

function wordsUpTo(ends, lines) {
  return lines.flatMap(line => {
    const list = tokens(line.replace(ITEM, "")), out = [[]];
    list.forEach((token, i) => {
      if (wordy(token)) out.at(-1).push(token);
      if (ends(list, i)) out.push([]);
    });
    return out.filter(words => words.length);
  });
}

const inARow = words => ` ${words.join(" ")} `;
const sentencesIn = lines => wordsUpTo(isStop, lines).map(inARow);
const spoken = lines => lines.map(line => inARow(wordsUpTo(() => false, [line]).flat())).join("\n");
const linesIn = lines => lines.filter(wordy).length;
const leavesOurs = ({ versions, lines }) => !same(versions[1], lines);

function takersOfSentences(parts) {
  const told = parts.map(({ versions, lines }) => [...versions, lines].map(sentencesIn)), counts = [0, 1, 2, 3].map(n => tally(told.flatMap(lists => lists[n])));
  const [byOurs, byTheirs] = [1, 2].map(side => new Set(parts.flatMap(({ versions }, n) => (told[n][side].length >= told[n][0].length && linesIn(versions[side]) >= linesIn(versions[0]) ? beyond(told[n][0], told[n][side]) : []))));
  const isMissing = sentence => {
    const [base, ours, theirs, now] = counts.map(count => count.get(sentence) || 0), isReplaced = byOurs.has(sentence) && byTheirs.has(sentence);
    return now < Math.max(Math.min(ours, theirs, ours + theirs - base), isReplaced ? 0 : Math.min(ours, theirs, 1));
  };
  return parts.filter((_, n) => {
    const [, ours, , now] = told[n], gone = beyond(ours, now), isTaker = gone.some(isMissing);
    if (isTaker) for (const sentence of gone) counts[3].set(sentence, (counts[3].get(sentence) || 0) + 1);
    return isTaker;
  });
}

function halvesOf(words) {
  const size = Math.max(LEAST_WORDS, Math.ceil(words.length / 2));
  return words.length > MAX_WORDS ? [] : words.slice(size - 1).map((_, i) => words.slice(i, i + size));
}

function wordsOut({ versions, lines }) {
  const [was, now] = [versions[1], lines].map(list => wordsUpTo(() => false, list).flat());
  return diffKeys(was, now).filter(({ b0, b1 }) => b0 === b1).flatMap(({ a0, a1 }) => was.slice(a0, a1));
}

function takersOfWords(parts, all) {
  const told = (part, side, runsOf) => ({ part, was: spoken(part.versions[0]), text: spoken(part.versions[side]), runs: [isStop, isPause].map(ends => wordsUpTo(ends, part.versions[side]).filter(words => words.length > 1).flatMap(runsOf).map(inARow)) });
  const takers = parts.filter(part => part.byWords && leavesOurs(part)).map(part => ({ ...told(part, 1, words => [words, ...halvesOf(words)]), out: wordsOut(part) })), disputes = parts.filter(({ clean }) => !clean).map(part => told(part, 2, words => [words]));
  if (takers.reduce((sum, { runs }) => sum + runs[1].length, 0) * disputes.reduce((sum, { text }) => sum + text.length, 0) > MAX_COMPARED) return [];
  const wentOut = (run, { out }) => { const words = run.trim().split(" "); return beyond(words, out).length * 2 <= words.length; };
  const sharedBy = (taker, dispute) => {
    const [own, theirs] = [taker, dispute].map(({ runs }) => runs[Number(taker.part.passage === dispute.part.passage)]);
    return [...own.filter(run => dispute.text.includes(run)), ...theirs.filter(run => taker.text.includes(run))].filter(run => taker.part === dispute.part || (!dispute.was.includes(run) && wentOut(run, taker)));
  };
  const found = takers.map(taker => ({ ...taker, shared: disputes.flatMap(dispute => sharedBy(taker, dispute)) })).filter(({ shared }) => shared.length);
  let note = found.length ? spoken(all.flatMap(({ lines }) => lines)) : "";
  return found.filter(({ text, shared }) => {
    const isTaker = shared.some(run => !note.includes(run));
    if (isTaker) note += `\n${text}`;
    return isTaker;
  }).map(({ part }) => part);
}

function keepShared(passages) {
  for (;;) {
    const all = passages.flatMap((partsOf, passage) => partsOf().map(part => ({ ...part, passage }))), parts = all.filter(({ firm }) => !firm);
    if (!parts.some(leavesOurs)) return all;
    const sentences = takersOfSentences(parts), takers = sentences.length ? sentences : takersOfWords(parts, all);
    if (!takers.length) return all;
    for (const part of takers) part.hold();
  }
}

module.exports = { keepShared };
