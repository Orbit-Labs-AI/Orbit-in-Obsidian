import type { Work } from "../../../src/shared/markdown/source.ts"
import type { MarkdownTree } from "../../../src/shared/markdown/tree.ts"

export function cost(tree: MarkdownTree): Readonly<Work> {
  if (!("work" in tree)) throw new Error("Expected a parser snapshot")
  return tree.work as Work
}

export function random(seed: number) {
  return (n: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor((seed / 4294967296) * n)
  }
}

export function* generated(seed: number, count: number) {
  const next = random(seed)
  const pick = <T>(values: readonly T[]): T => values[next(values.length)]!
  const words = () =>
    pick([
      "中文 𠮷",
      "prepare",
      "👩‍👩‍👧 早上好",
      "[[链接#^a|显示]]",
      "**bold**",
      "他说：好",
      "@name #标签",
      "a+b",
      "Path `C:\\` and [[Link]] #tag and `ok`",
      "Use `\\` then [[Link]] #tag",
      "\\`[[Esc]]` and \\\\`[[Code]]`",
      "Costs $5 for [[Note]] #tag or $10 today",
      "Pay $ 5 for [[Note]] or $x$5 and $x$a",
      "Math $a\\$ [[Note]] $b$ and $$x+1$$",
      "Before `%%` %% [[Hidden]] %% [[Visible]]",
      "Before `<!--` <!-- [[Hidden]] --> [[Visible]]",
      "Before <!-- unclosed [[Visible]] and <!--> [[Ok]]",
      "Note ^[inline [[Foot]] and #ftag] end",
      "Bad [[]] and [[a]b]] and [[[c]]] and [[x[[y]]",
      "==#htag== **#btag** ~~#stag~~",
    ])
  const bullet = () => pick(["- ", "* ", "1. ", "1) ", "-\t", "100. ", "   - "])
  const task = () => pick(["[x] ", "[ ] ", "[/] ", ""])
  const quoted = (rows: string[]) => rows.map((x) => "> " + x)
  const blockId = () => "^id-" + (1 + next(4))
  function part(depth: number): string[] {
    const more = depth < 3
    switch (next(more ? 24 : 16)) {
      case 0:
        return ["#".repeat(1 + next(6)) + " " + pick([words(), "# #", "# ##", "a # #", "H " + blockId() + " ###"])]
      case 1:
        return [words(), pick(["===", "---", "--- ", "=== ", "---\t"])]
      case 2:
        return next(2) ? [words(), words(), words()] : [words(), blockId()]
      case 3:
        return ["| a | b |", pick(["| :- | -: |", "| - | - |"]), "| " + words() + " | 文字 |"]
      case 4:
        return ["$$", "x + y", "$$"]
      case 5:
        return ["%%", words(), "%%"]
      case 6:
        return ["    " + words(), "    " + words()]
      case 7:
        return [pick(["---", "--- ", "---\t", " \t---"])]
      case 8:
        return ["~~~js", words(), pick(["~~~", " \t~~~"])]
      case 9:
        return ["[^r]: " + words(), "", "    " + words()]
      case 10:
        return [pick([" \t- " + words(), "  \t" + words(), " \t# " + words(), " \t> " + words()])]
      case 11:
        return [pick(["100. a", "   - a"]), "    ~~~", "    [[inside]]", pick(["100. [[next]]", "   - [[next]]"])]
      case 12:
        return [
          "> [!note]" + pick(["title", "+title", " title", "+ title", ""]),
          "> " + words(),
          ...(next(2) ? [pick([blockId(), ">" + blockId()])] : []),
        ]
      case 13:
        return [">  [!note] " + words(), "> " + words()]
      case 14: {
        const pair = pick([["<!--", "-->"], ["%%", "%%"]])
        return [words() + " " + pair[0]!, "- [ ] hidden", pair[1]!, "- [ ] visible"]
      }
      case 15:
        return pick([
          ["%% 50%", "- [ ] hidden", "%%", "- [ ] visible"],
          ["%%%", "- [ ] hidden", "%%", "- [ ] visible"],
          ["$$ 5$", "- [ ] hidden", "$$", "- [ ] visible"],
          ["$$$", "- [ ] hidden", "$$", "- [ ] visible"],
          ["$$$", "- [ ] hidden", "$$$", "- [ ] visible"],
        ])
      case 16:
        return quoted(part(depth + 1))
      case 17:
        return quoted(["[!note]- " + words(), ...part(depth + 1)])
      case 18: {
        const mark = bullet(),
          indent = mark.includes("\t") ? "\t" : " ".repeat(mark.length)
        return [mark + task() + words(), ...part(depth + 1).map((row) => indent + row), mark + task() + words()]
      }
      case 19:
        return quoted(["[!tip]+ " + words(), "> - " + task() + words(), "> \t- " + task() + words()])
      case 20: {
        const pad = pick(["\t", "  "])
        return ["- a", pad + "$$", pad + "x [[inside]]", "$$", pick(["[[after]]", "- [[next]]"])]
      }
      case 21: {
        const pad = pick(["\t", "  "])
        return ["- a", pad + "```js", pad + "x [[inside]]", "```", "[[after]]"]
      }
      case 22: {
        const pad = pick(["\t", "  "])
        return ["- a", pad + "<pre>", pad + "x [[inside]]", "</pre>", "[[after]]"]
      }
      default:
        return [bullet() + task() + words(), "  continuation", ...(next(2) ? [blockId()] : [])]
    }
  }
  for (let i = 0; i < count; i++) {
    const lead = next(6)
    const rows =
      lead === 0
        ? ["---", "标题: " + words(), "---", ""]
        : lead === 1
          ? ["\ufeff---", "标题: " + words(), "---", ""]
          : lead === 2
            ? ["", "---", "标题: " + words(), "---", ""]
            : []
    for (let j = 1 + next(4); j > 0; j--) {
      rows.push(...part(0))
      if (next(6) === 0) rows.push(blockId())
      rows.push("")
    }
    if (next(4) === 0) rows.push(pick(["~~~sql", "```base", "> ~~~", "- ```", "$$"]), words(), pick(["~", "`", ""]))
    else rows.pop()
    if (next(10) === 0) rows.push("$$")
    yield rows.join(pick(["\n", "\n", "\r\n"]))
  }
}
