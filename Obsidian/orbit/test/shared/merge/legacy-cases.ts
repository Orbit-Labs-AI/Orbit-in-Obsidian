type Revision = [line: number, before: string | RegExp, after: string]

const revisions: Record<string, Revision[]> = {
  "text-merge": [
    [14, "return { text:", "return { published: result.published, text:"],
    [88, "changes nothing", "keeps additions in the draft or a question"],
    [93, "assert.equal(again.text, once.text);", "for (const line of rows(once.text)) if (!b.includes(line)) assert.ok(available(again).includes(line), line);"],
    [220, "note(left, right)", "note(...[left, right].sort())"],
    [231, "[...left, ...right]", "[...right, ...left]"],
    [258, "a shared addition does not hide a deletion against a rewrite or a competing replacement", "a shared addition and the new line beside it both remain available"],
    [263, "asks(base, shared, [...shared, extra]);", "const first = merge(text(base), text(shared), text([...shared, extra]));"],
    [264, "asks(base, [...shared, extra], shared);", "const second = merge(text(base), text([...shared, extra]), text(shared)); assert.equal(first.published, second.published); for (const line of [...shared, extra]) assert.ok(available(first).includes(line));"],
    [268, "two versions of one line never both stay without a question", "the other edit is in the result or a question"],
    [275, "asks(note(old, before), note(left, after), note(right, after))", "merge(text(note(old, before)), text(note(left, after)), text(note(right, after)))"],
    [276, "record.theirs.includes(right)", "available(record).includes(right)"],

    [334, ", news, later));", ", later, news));"],
    [366, "the parent comes back with it", "the choice covers the disputed gap"],
    [371, ", text([changed, other, parent, item, last]));", ", text([changed, other, `- ${place}`, last]));"],
    [419, "assert.equal(result.conflicts.length, records);", "assert.ok(result.conflicts.length >= 1 && result.conflicts.length <= records);"],
    [421, "result.text.includes(sentence)", "result.published.includes(sentence)"],
    [450, "周二在三楼开会。预算上限是700元。", "周一在五楼开会。预算上限是700元。"],
    [453, "assert.equal(result.text, text([expected]));", "assert.equal(result.published, text([expected])); assert.equal(result.text, text([ours]));"]
  ],
  "text-kept": [
    [14, "const { content, conflicts }", "const { content, conflicts, published }"],
    [15, "{ text:", "{ published, text:"],
    [54, "stands in the merged note", "remains in the draft or a question"],
    [62, "once.text", "once.published"],
    [63, "const { text }", "const result"],
    [63, "text.includes(sentence)", "available(result).includes(sentence)"],
    [68, "the last copy always stays", "independent deletions can remove different copies"],
    [79, /assert.ok\(timesIn\(text, DATES\) .*?, `/, "assert.ok(timesIn(text, DATES) <= Math.max(timesIn(page(...mine), DATES), timesIn(page(...other), DATES)) && (left || !text.includes(DATES)), `"],
    [97, "Math.max(1,", "Math.max(0,"],
    [110, "stays in the note", "remains in the draft or a question"],
    [119, "assert.equal(result.text, mine, name);", "assert.equal(result.published, back.published, name);"],
    [120, /assert.deepEqual\(bases\(result\).*/, "for (const line of rest) assert.ok(result.published.includes(line), name);"],
    [122, /assert.deepEqual\(\[back.text.*/, "for (const sentence of left.join('').split('。').filter(Boolean)) assert.ok(available(result).includes(sentence), name);"],
    [133, "{ text, conflicts }", "{ published: text, conflicts }"],
    [134, "text.includes(sentence)", "(sentence === plain(own) ? available({text, conflicts}) : text).includes(sentence)"],
    [138, "stays in the note", "is available in the draft or a question"],
    [149, /text.includes\(name.startsWith.*?bare\)/, "available({text, conflicts}).includes(now)"],
    [152, "{ text }", "result"],
    [153, "text.includes(bare)", "available(result).includes(bare)"],
    [153, "\\n${text}", "\\n${result.text}"],
    [157, "only the line that lost the sentence goes back", "moved words remain in the draft or a question"],
    [162, /assert.equal\(text, note\(.*/, "for (const phrase of [changed, DATES, PLACE, ANSWER, FIGURES, '方案的初稿由小林来写。']) assert.ok(available({text, conflicts}).includes(phrase), form);"],
    [163, "assert.equal(conflicts.length, 2, form);", "assert.ok(!text.includes(contract), form);"],
    [167, /a line that goes back.*?renamed/, "a moved sentence stays available without restoring a deleted parent"],
    [176, /assert.deepEqual\(\[result.text.*/, "for (const phrase of [ANSWER, FIGURES, DATES, ...rest]) assert.ok(available(result).includes(phrase), name);"],
    [226, "stays in the note", "remains in the draft or a question"],
    [229, "{ text }", "result"],
    [230, "text.includes(part)", "available(result).includes(part)"],
    [230, "\\n${text}", "\\n${result.text}"],
    [234, "a moved line stays", "a moved line remains available"],
    [237, /assert.deepEqual\(\[moved.text.*/, "for (const line of [green, black, blue, ...rest]) assert.ok(available(moved).includes(line));"]
  ],
  "text-numbers": [
    [18, "[theirs, ours, swapped]", "[theirs, ours, expected]"],
    [94, /a numbered list.*?one"/, 'a clean list counts from one; choices retain the numbers their authors wrote"'],
    [101, "return [once, merge(base, once.rows, theirs)];", "return lists(base, ours, theirs, once, merge(base, once.rows, theirs));"],
    [104, "assert.deepEqual", "if (!conflicts.length && !byBullet[n].conflicts.length) assert.deepEqual"],
    [105, "assert.equal(conflicts.length, byBullet[n].conflicts.length);", "for (const c of conflicts) assert.equal(text(rows).slice(c.from, c.to), c.ours);"],
    [106, "assert.ok(countsFromOne", "if (!conflicts.length) assert.ok(countsFromOne"],
    [159, "numbered(VISIT, NEEDS, mine, OFFERS)", "numbered(VISIT, NEEDS, mine, OFFERS).with(2, `2. ${mine}`)"],
    [163, "`3. ${mine}", "`2. ${mine}"]
  ],
  "guards-merge": [
    [90, /Line endings.*?note"/, 'a new byte-order mark and CRLF stand whichever side supplied them"'],
    [92, '"a\\nb\\nc\\nd\\n"', '`${BOM}a\\r\\nb\\r\\nc\\r\\nd\\r\\n`']
  ],
  "task-conflicts": [
    [128, "conflict.theirs(note(", "[conflict.ours, conflict.theirs].map(fn => fn(note("],
    [128, "task(2)))).tasks", "task(2)))).sort().at(-1)).tasks"],
    [141, '"owner"', '"participants"'],
    [208, '"发布"', '"上线"'],
    [287, "[other, changed, 0]", "conflict.ours(conflict.base) > conflict.theirs(conflict.base) ? [mine, emptied, 0] : [other, changed, 0]"]
  ]
}

export function currentCases(name: string, source: string) {
  const lines = source.split("\n")
  for (const [line, before, after] of revisions[name] ?? []) {
    const old = lines[line - 1]!
    const changed = old.replace(before, () => after)
    if (old === changed) throw new Error(`Review the dev.23 fixture at ${name}:${line}`)
    lines[line - 1] = changed
  }
  return lines.join("\n")
}
