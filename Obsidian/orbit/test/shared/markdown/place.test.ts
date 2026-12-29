import assert from "node:assert/strict"
import test from "node:test"
import { fromLink, linkTo } from "../../../src/shared/markdown/link.ts"
import { Edits } from "../../../src/shared/markdown/edits.ts"
import { find, follow, Moves, placeOf, spanOf, spotOf } from "../../../src/shared/markdown/place.ts"
import type { FileKey, Found, Place, Spot } from "../../../src/shared/markdown/place.ts"
import { parse } from "../../../src/shared/markdown/parser.ts"
import type { Block } from "../../../src/shared/markdown/tree.ts"
import { apply, FileText } from "../../../src/shared/markdown/text.ts"
import { isTelling, ownText, unitsOf, wordsOf } from "../../../src/shared/markdown/units.ts"
import { FILE, newBlock, World, dice, seatOf, verdict } from "./world.ts"
import type { Seat, Verdict } from "./world.ts"

declare const proven: unique symbol
type Proven =
  | { readonly [proven]: true; readonly state: "same" | "edited"; readonly at: Spot; readonly by: "edits" | "id" }
  | { readonly [proven]: true; readonly state: "unsure"; readonly candidates: readonly [Spot, ...Spot[]] }
  | { readonly [proven]: true; readonly state: "gone"; readonly near: Block | null }


const worlds = Number(process.env.WORLDS ?? 60), seed = Number(process.env.SEED ?? 1)
type Answer = Verdict | "unsure" | "missed" | "gone"
function judge(world: World, found: Found, origin: number, was: Seat): Answer {
  if (found.state === "unsure") return "unsure"
  if (found.state === "gone") return world.alive(origin) ? "missed" : "gone"
  return world.owns(found.at, origin) ? "right" : verdict(world, unitsOf(world.tree).of.get(found.at.blocks[0])!, origin, was)
}

for (const steps of [1, 4, 16]) test(`a place is found again after ${steps} edits, or not at all`, () => {
  const ways = ["every edit seen", "first and last text", "place alone"] as const
  const count = Object.fromEntries(ways.map(way => [way, {} as Partial<Record<Answer, number>>])), sayings = Object.fromEntries(ways.map(way => [way, [0, 0, 0, 0] as [number, number, number, number]]))
  for (let run = 0; run < worlds; run++) {
    const world = new World(dice(seed * 7919 + run * 104729 + steps), 24), start = world.tree
    const kept = unitsOf(start).all.map(unit => {
      const spot = spotOf([unit.block])
      return { origin: world.origin(unit), was: seatOf(start, unit), words: start.text.slice(unit.from, unit.to), spot, place: placeOf(start, "file:k7m2q9xd4p", spot), seen: { state: "same", at: spot, by: "edits" } as Found }
    })
    for (let step = 0; step < steps; step++) {
      const before = world.tree, moves = world.edit()
      for (const one of kept) if ("at" in one.seen) one.seen = follow(before, world.tree, one.seen.at, new Moves([moves]))
    }
    for (const { origin, was, place, words, spot, seen } of kept) {
      const answers = { "every edit seen": seen, "first and last text": follow(start, world.tree, spot, null), "place alone": find(world.tree, place) }
      for (const way of ways) {
        const found = answers[way], answer = judge(world, found, origin, was)
        count[way]![answer] = (count[way]![answer] ?? 0) + 1
        const at = isTelling(start, spot.blocks[0]) ? 0 : 2
        if (world.alive(origin)) { const said = sayings[way]!; said[at as 0 | 2]++; if (answer === "right") said[(at + 1) as 1 | 3]++ }
        if (process.env.TELL && answer === process.env.TELL && "at" in found) { const { from, to } = spanOf(world.tree, found.at); console.log(`${way}, run ${run}: ${JSON.stringify(words)} -> ${JSON.stringify(world.text.slice(from, to))} by ${found.by}`) }
      }
    }
  }
  for (const way of ways) { const [a, b, c, d] = sayings[way]!; console.log(`${steps} edits, ${way}:`, JSON.stringify(count[way]), `| of what still stands, found: ${(100 * b / a).toFixed(1)} % of texts that say something, ${(100 * d / c).toFixed(1)} % of short ones`) }
  for (const way of ways) assert.equal(count[way]!.wrong ?? 0, 0, way)
})

test("a short text beside something new that looks like it is in doubt: one of the two may be a copy", () => {
  const before = parse("> Pump flood coast\n\nRiver delta dam sediment boat harbour storm winter spring.\n"), [quote] = unitsOf(before).all
  const answer = (text: string) => follow(before, parse(text), spotOf([quote!.block]), null).state
  assert.equal(answer("> Pump flood coast\n\n> Pump flood coast 7\n\nRiver delta dam sediment boat harbour storm winter spring.\n"), "unsure")
  assert.equal(answer("> Pump flood coast\n\nBudget\n\nRiver delta dam sediment boat harbour storm winter spring.\n"), "same")
})
test("words: Latin letters beside Chinese signs are words of their own", () => {
  const tree = parse("x图表的 v2版本 Straße, naïve_1\n"), words = wordsOf(tree, tree.roots[0]!)
  assert.deepEqual([...words], ["x", "图表", "表的", "v2", "版本", "straße", "naïve_1"])
})

test("a place is always found in the text it was taken from, also among hundreds of short equal rows", () => {
  const rows = Array.from({ length: 300 }, (_, i) => `| ${i % 3 ? "open" : "done"} | ${i % 7} |`), tree = parse(`Above the table stands a paragraph that says enough to be told from others.\n\n| State | No |\n| --- | --- |\n${rows.join("\n")}\n`)
  for (const { block } of unitsOf(tree).all) { const found = find(tree, placeOf(tree, FILE, spotOf([block]))); assert.ok("at" in found && found.state === "same" && found.at.blocks[0] === block) }
})

test("blocker 1: deleting a short block never matches an unrelated telling block via sketch collision", () => {
  const lm = "A complex system that works is invariably found to have evolved from a simple system that worked."
  const shorts = [
    "Fast, cheap, good: pick two.", "Owner: Alice | Status: open", "TODO: check mobile layout",
    "| R-04 | studio | 9.6 | 130 | OK |", "慢就是稳，稳就是快。", "等待移动端同步协议确认。",
    "Simplicity beats cleverness.", "See appendix B for details.", "Approved by team on Friday.", "Need dark mode contrast fix.",
  ]
  const tellings = [
    "The purpose of abstraction is not to be vague, but to create a new semantic level in which one can be absolutely precise.",
    "When two devices edit different paragraphs of the same note while offline, a block-level merge combines both edits automatically.",
    "Every subsystem met its latency and correctness targets before merge after running two isolated instances across both machines.",
    "Maintaining ten separate plugins led to duplicated sync and parsing code that routinely disagreed on fenced blocks inside lists.",
    "Heavy indexing and vector search run inside a dedicated background worker so typing remains smooth in large vaults.",
    "评论、任务和决策等元数据保存在只追加的事件记录中，而不会随意改写笔记正文或破坏版本对比。",
    "解决这个问题的常见捷径是在每个段落末尾插入隐藏锚点编号，但正文布满尾缀会让协作变得不堪重负。",
    "Onboarding completes in under thirty seconds and asks only choices that shape the initial workspace without extra dialogs.",
    "Writing synthetic block identifiers into user notes pollutes diffs and surprises collaborators reviewing markdown outside Obsidian.",
    "Consolidating all modules into one plugin simplifies installation and establishes a single event stream for every feature.",
  ]
  for (const s of shorts) {
    const t0 = parse(`${lm}\n\n${s}\n`), pl = placeOf(t0, FILE, spotOf([unitsOf(t0).all[1]!.block]))
    for (const u of tellings) {
      const t1 = parse(`${lm}\n\n${u}\n`), res = find(t1, pl)
      assert.equal(res.state, "gone", `short ${JSON.stringify(s)} falsely matched ${u.slice(0, 30)}`)
    }
  }
  const w = new World(dice(1), 1), s0 = `${lm}\n\nFast, cheap, good: pick two.\n`, s1 = `${lm}\n\n${tellings[0]}\n`
  w.text = s0; w.tree = parse(s0); w.owner = new Array(s0.length).fill(0); w.born = 0
  for (const u of unitsOf(w.tree).all) w.owner.fill(++w.born, u.from, u.to)
  const u1 = unitsOf(w.tree).all[1]!, orig = w.origin(u1), was = seatOf(w.tree, u1)
  w.apply([{ from: u1.from, to: u1.to, insert: tellings[0]!, owner: ++w.born }])
  assert.equal(verdict(w, unitsOf(w.tree).all[1]!, orig, was), "wrong", "unrelated replacement in same seat is wrong, not seat")
})

test("blocker 2: explicit ^id preserves exact hash for same/changed and follows rewrites with or without edits", () => {
  const before = parse("# Tasks\n\n- [ ] Clean up polling timers ^orbit-t102\n\n> Quoted note\n\n^q1\n")
  const task = unitsOf(before).all[1]!.block, pl = placeOf(before, FILE, spotOf([task]))
  assert.match(pl, /^file:k7m2q9xd4p\/\^orbit-t102\*[0-9a-z]{8}$/)
  assert.equal(find(before, pl).state, "same")
  assert.equal(find(before, `${FILE}/^orbit-t102` as typeof pl).state, "changed")
  const after = parse("# Tasks\n\n- [ ] Switch everything to event scheduling ^orbit-t102\n\n> Rewritten quote\n\n^q1\n")
  const fFound = find(after, pl)
  assert.ok("at" in fFound && fFound.state === "changed" && fFound.by === "id" && ownText(after, fFound.at.blocks[0]).includes("event scheduling"))
  const fText = follow(before, after, spotOf([task]), null)
  assert.ok("at" in fText && fText.state === "changed" && fText.by === "id")
  // Delete in step 1, then insert a rewritten block with the same ^id elsewhere in step 2 -> hits followCut
  const del = { from: before.locate(task).from, to: before.locate(task).to, insert: "" }
  const mid = apply(before.text, [del]), put = { from: mid.length, to: mid.length, insert: "\n- [ ] Rewritten elsewhere ^orbit-t102\n" }
  const cutAfter = parse(apply(mid, [put]))
  const fCut = follow(before, cutAfter, spotOf([task]), new Moves([Edits.of([del]), Edits.of([put])]))
  assert.ok("at" in fCut && fCut.state === "changed" && fCut.by === "id")
  const quote = before.roots[2]!, qPlace = placeOf(before, FILE, spotOf([quote]))
  assert.match(qPlace, /^file:k7m2q9xd4p\/\^q1\*[0-9a-z]{8}$/)
  assert.equal(find(before, qPlace).state, "same")
  const qFollow = follow(before, after, spotOf([quote]), null)
  assert.ok("at" in qFollow && qFollow.state === "changed" && qFollow.by === "id" && qFollow.at.blocks[0].kind === "quote")
})

test("section 13 twin rule: a twin needs both unchanged sides, and verdict marks one-sided twin jump wrong", () => {
  const pre = "## W48: Parser and storage engine kickoff with dual-device verification\n\n- [ ] Write tests\n\n## W49: Search worker indexing and vector ranking architecture design\n\n- [ ] Write tests\n\n## W50: Component vocabulary freeze and offline sync conflict handling\n"
  const post = "## W48: Parser and storage engine kickoff with dual-device verification\n\n- [ ] Write tests\n\n## W50: Component vocabulary freeze and offline sync conflict handling\n"
  const w = new World(dice(1), 1)
  w.text = pre; w.tree = parse(pre); w.owner = new Array(pre.length).fill(0); w.born = 0
  for (const u of unitsOf(w.tree).all) w.owner.fill(++w.born, u.from, u.to)
  const u0 = unitsOf(w.tree).all, t1O = w.origin(u0[1]!), t1S = seatOf(w.tree, u0[1]!), t1Place = placeOf(w.tree, FILE, spotOf([u0[1]!.block]))
  w.apply([{ from: w.tree.locate(u0[1]!.block).from, to: w.tree.locate(u0[3]!.block).from, insert: "", owner: 0 }])
  assert.equal(find(parse(post), t1Place).state, "unsure")
  assert.equal(verdict(w, unitsOf(w.tree).all[1]!, t1O, t1S), "wrong")
})

test("content-08: Spot.core degrades to unsure on outside sync, and followWords tracks a typo inside a surviving block", () => {
  const m0 = parse("Alpha paragraph has plenty of distinct words to anchor on.\n\nBeta paragraph has completely different distinct words to anchor on.\n")
  const pA = unitsOf(m0).all[0]!.block, gap = m0.text.indexOf("\n\n")
  const ch1 = { from: gap, to: gap + 2, insert: " " }, m1 = parse(apply(m0.text, [ch1]))
  const f1 = follow(m0, m1, spotOf([pA]), new Moves([Edits.of([ch1])]))
  assert.ok("at" in f1 && f1.at.core)
  const ch2 = { from: 0, to: gap + 1, insert: "" }, m2 = parse(apply(m1.text, [ch2]))
  assert.equal(follow(m1, m2, f1.at, new Moves([Edits.of([ch2])])).state, "gone")
  const fSync = follow(m1, parse(m1.text + "\nGamma synced.\n"), f1.at, null)
  assert.equal(fSync.state, "unsure")
  const q = "plenty of distinct words", off = m0.text.indexOf(q)
  const wSpot = spotOf([pA], false, { from: off, to: off + q.length })
  const wTypo = follow(m0, parse(m0.text.replace("distinct", "unique")), wSpot, null)
  assert.ok("at" in wTypo)
  assert.ok(wTypo.state === "changed" && wTypo.at.words)
  const wGoneWords = follow(m0, parse(m0.text.replace(q, "nothing similar here")), wSpot, null)
  assert.equal(wGoneWords.state, "unsure", "surviving block with vanished phrase is unsure, not gone")
})

test("anchor #1920 & #1954: unchanged words report same despite block edit, multi-block selections and 9,000-char followWords work", () => {
  // #1920 point 1: find() says "same" when quoted words are unchanged even though the rest of the block changed
  const t0 = parse("Alpha paragraph explains how fifty five crowns paid for the harbour survey.\n")
  const p0 = unitsOf(t0).all[0]!.block, q = "fifty five crowns", at0 = t0.text.indexOf(q)
  const wordPlace = placeOf(t0, FILE, spotOf([p0], false, { from: at0, to: at0 + q.length }))
  const t1 = parse("Alpha paragraph explains how fifty five crowns paid for the winter harbour survey and maps.\n")
  const f1 = find(t1, wordPlace)
  assert.ok("at" in f1 && f1.state === "same" && t1.text.slice(f1.at.words!.from, f1.at.words!.to) === q)

  // #1920 point 2: selection from the middle of block A to the middle of block C
  const m0 = parse("Block A begins with an introduction and holds the opening phrase here.\n\nBlock B stands in the middle with enough words to stay distinct.\n\nBlock C concludes with the closing phrase and a trailing sentence.\n")
  const [a, b, c] = unitsOf(m0).all.map(u => u.block)
  const from = m0.text.indexOf("opening phrase"), to = m0.text.indexOf("closing phrase") + "closing phrase".length
  const spanSpot = spotOf([a!, b!, c!], false, { from, to }), spanPlace = placeOf(m0, FILE, spanSpot)
  const m1 = parse("Intro added above.\n\n" + m0.text.replace("Block A begins", "Block A now begins"))
  const fSpan = find(m1, spanPlace)
  assert.ok("at" in fSpan && fSpan.state === "same" && fSpan.at.blocks.length === 3 && m1.text.slice(fSpan.at.words!.from, fSpan.at.words!.to) === m0.text.slice(from, to))
  const folSpan = follow(m0, m1, spanSpot, null)
  assert.ok("at" in folSpan && folSpan.state === "same" && folSpan.at.blocks.length === 3)

  // #1954: 9,000-character selection across 90 paragraphs with repeated text edited in its middle
  const long = Array.from({ length: 90 }, (_, i) => `Paragraph ${i} tells how gauge number ${i * 7 + 3} behaved while the northern storm pushed water over the wall.`)
  const old = parse("# Head\n\n" + long.join("\n\n") + "\n\nTail paragraph stays unchanged at the bottom.\n")
  const start = old.text.indexOf("tells how gauge number 3 "), end = old.text.indexOf("over the wall.", old.text.indexOf("Paragraph 89"))
  const touched = unitsOf(old).all.filter(u => u.to > start && u.from < end).map(u => u.block)
  const longSpot = spotOf(touched, false, { from: start, to: end })
  assert.ok(end - start > 9_000)
  const now = parse(old.text.replace("number 318 behaved", "number 318 failed"))
  const tracked = follow(old, now, longSpot, null)
  assert.ok("at" in tracked)
  assert.equal(tracked.state, "changed")
  assert.ok(tracked.at.words)
  assert.equal(now.text.slice(tracked.at.words.from, tracked.at.words.to), old.text.slice(start, end).replace("number 318 behaved", "number 318 failed"))

  // Type separation: a showing Found can never be assigned to a writing Proven
  const acceptProven = (_p: Proven) => {}
  // @ts-expect-error showing Found must not be assignable to writing Proven
  if (false) acceptProven(tracked)
})

test("fromLink returns null on broken addresses and round-trips special column names", () => {
  const key = (path: string): FileKey | null => (path === "Notes/Delta" ? FILE : null)
  for (const bad of ["obsidian://orbit?block=%", "obsidian://orbit?block=%E0%A4%A", "obsidian://orbit?block=", "obsidian://orbit?block=notfile", "obsidian://orbit?block=file:abc/", "[[Elsewhere]]", ""]) {
    assert.equal(fromLink(bad, key), null, bad)
  }
  const tree = parse("| Name | Cost ($) | Alert! | 负责人 | q |\n| --- | --- | --- | --- | --- |\n| Bill | 10 | ok | 王 | yes |\n")
  const row = unitsOf(tree).all[1]!.block
  for (const cell of row.children) {
    const place = placeOf(tree, FILE, spotOf([cell])), link = linkTo(place)
    assert.doesNotMatch(link, /[\s()<>[\]]/, link)
    assert.deepEqual(fromLink(link, key), { place })
    const found = find(tree, place)
    assert.ok("at" in found && found.state === "same" && found.at.blocks[0] === cell)
  }
  // Old numeric column syntax is refused
  const numeric = `${FILE}/${placeOf(tree, FILE, spotOf([row])).slice(FILE.length + 1)}:2*00000000` as Place
  assert.equal(find(tree, numeric).state, "gone")
})

test("display lookup is deterministic and read-only across changed, duplicated, missing passages and UTF-16 offsets", () => {
  const raw = "\uFEFF# Delta\r\n\r\nSurvey 🛟 harbour team measured fifty five crowns across northern creek.\r\n\r\nStatus: open\r\n\r\nStatus: open\r\n"
  const file = new FileText(raw)
  const before = parse(file.text)
  const units = unitsOf(before).all
  const para = units[1]!.block
  const dupA = units[2]!.block
  const phrase = "🛟 harbour team"
  const phraseFrom = before.text.indexOf(phrase)
  const phraseSpan = { from: phraseFrom, to: phraseFrom + phrase.length }
  const wordSpot = spotOf([para], false, phraseSpan)
  const dupSpot = spotOf([dupA])

  const wordPlaceA = placeOf(before, FILE, wordSpot)
  const wordPlaceB = placeOf(before, FILE, wordSpot)
  assert.equal(wordPlaceA, wordPlaceB)
  assert.deepEqual(spanOf(before, wordSpot), phraseSpan)
  assert.equal(file.raw.slice(file.toRaw(phraseSpan.from) as unknown as number, file.toRaw(phraseSpan.to) as unknown as number), phrase)

  const changed = parse(before.text.replace("northern creek", "eastern creek"))
  const f1 = find(changed, wordPlaceA)
  const f2 = find(changed, wordPlaceA)
  assert.deepEqual(f1, f2)
  assert.ok("at" in f1 && f1.state === "same" && changed.text.slice(f1.at.words!.from, f1.at.words!.to) === phrase)

  const fol1 = follow(before, changed, wordSpot, null)
  const fol2 = follow(before, changed, wordSpot, null)
  assert.deepEqual(fol1, fol2)
  assert.ok("at" in fol1 && fol1.state === "same" && changed.text.slice(fol1.at.words!.from, fol1.at.words!.to) === phrase)

  const dupPlace = placeOf(before, FILE, dupSpot)
  const dupMoved = parse("# Delta\n\nStatus: open\n\nExtra paragraph inserted between.\n\nStatus: open\n")
  const d1 = find(dupMoved, dupPlace)
  const d2 = find(dupMoved, dupPlace)
  assert.deepEqual(d1, d2)
  assert.equal(d1.state, "unsure")

  const missing = parse("# Delta\n\nCompletely unrelated paragraph about mountain snow and winter roads.\n")
  const g1 = find(missing, wordPlaceA)
  const g2 = find(missing, wordPlaceA)
  assert.deepEqual(g1, g2)
  assert.equal(g1.state, "gone")
  assert.equal(before.text, file.text)
})

test("a long note that was wholly rewritten is compared in a moment, not in the square of its blocks", { tags: ["docmodel.places"] }, () => {
  const d = dice(18), note = () => parse(Array.from({ length: 2_000 }, () => newBlock(d)).join("\n\n")), before = note(), after = note(), start = process.cpuUsage()
  assert.ok(follow(before, after, spotOf([unitsOf(before).all[5]!.block]), null).state !== "same")
  const { user, system } = process.cpuUsage(start)
  assert.ok((user + system) / 1000 < 2_500, `${(user + system) / 1000} ms`)
})

test("a long text that had a twin when it was named is not taken for the one that is left", { tags: ["docmodel.places"] }, () => {
  const twin = "The survey of the delta has to be paid from the budget of the coming year, says the board of the region.", one = parse(`# North\n\nFirst comes the harbour with all its boats and cranes.\n\n${twin}\n\n# South\n\nThen come the dunes that protect the low land behind.\n\n${twin}\n`)
  const place = placeOf(one, FILE, spotOf([unitsOf(one).all[2]!.block])), found = find(parse(`Something else was written here since then.\n\n${twin}\n\nAnd something else behind it as well.\n`), place)
  assert.equal(found.state, "unsure")
})

test("words that stand twice in their block by now are not chosen between", { tags: ["docmodel.places"] }, () => {
  const named = (text: string) => { const tree = parse(text); return find(tree, placeOf(tree, FILE, spotOf([tree.roots[0]!], false, { from: 4, to: 7 }))) }
  assert.equal(named("The dam holds back a third of the sediment.\n").state, "same")
  const twice = named("The dam, an old dam, holds back a third of the sediment.\n")
  assert.ok(twice.state === "unsure" && twice.candidates.length === 2 && twice.candidates.every(spot => spot.words))
})

test("the way back goes through several edits from the last to the first", { tags: ["docmodel.places"] }, () => {
  const moves = new Moves([Edits.of([{ from: 0, to: 0, insert: "12345" }]), Edits.of([{ from: 0, to: 3, insert: "" }])])
  assert.deepEqual(moves.back({ from: 4, to: 6 }), { from: 2, to: 4 })
  assert.deepEqual(moves.span({ from: 2, to: 4 }), { from: 4, to: 6 })
  assert.equal(moves.back({ from: 0, to: 2 }), null)
})

test("rows beyond 2,050 in a large table are found in place without misattaching moved copies", () => {
  const n = 3500
  const lines = Array.from({ length: n }, (_, i) => `| Person${((i * 7919) % 100003).toString(36)} | v${i * 31} |`)
  lines[1500] = "| Duplicate | shared |"
  lines[2100] = "| Duplicate | shared |"
  const md = "| a | b |\n| - | - |\n" + lines.join("\n") + "\n"
  const tree = parse(md)
  const table = tree.roots[0]!
  for (let i = 1; i <= n; i += 37) {
    const row = table.children[i]!
    const found = find(tree, placeOf(tree, FILE, spotOf([row])))
    assert.ok("at" in found && found.state === "same" && found.at.blocks[0] === row, `row ${i} not found: ${found.state}`)
  }
  for (const idx of [1501, 2101]) {
    const row = table.children[idx]!
    const found = find(tree, placeOf(tree, FILE, spotOf([row])))
    assert.ok("at" in found && found.state === "same" && found.at.blocks[0] === row, `twin row ${idx} not found`)
  }
  const targetRow = table.children[1750]!
  const targetPlace = placeOf(tree, FILE, spotOf([targetRow]))
  const movedLines = lines.slice()
  const [taken] = movedLines.splice(1749, 1)
  movedLines.splice(1300, 0, taken!)
  const movedTree = parse("| a | b |\n| - | - |\n" + movedLines.join("\n") + "\n")
  const afterMove = find(movedTree, targetPlace)
  assert.equal(afterMove.state, "unsure", "a short row deleted and retyped between unrelated neighbours must stay unsure")
})
