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
  const pick = (values: string[]) => values[next(values.length)]!
  const words = () =>
    pick(["中文 𠮷", "prepare", "👩‍👩‍👧 早上好", "[[链接#^a|显示]]", "**bold**", "他说：好", "@name #标签", "a+b"])
  const bullet = () => pick(["- ", "* ", "1. ", "1) ", "-\t"])
  const task = () => pick(["[x] ", "[ ] ", "[/] ", ""])
  const quoted = (rows: string[]) => rows.map((x) => "> " + x)
  function part(depth: number): string[] {
    const more = depth < 3
    switch (next(more ? 15 : 10)) {
      case 0:
        return ["#".repeat(1 + next(6)) + " " + words()]
      case 1:
        return [words(), pick(["===", "---"])]
      case 2:
        return [words(), words(), words()]
      case 3:
        return ["| a | b |", pick(["| :- | -: |", "| - | - |"]), "| " + words() + " | 文字 |"]
      case 4:
        return ["$$", "x + y", "$$"]
      case 5:
        return ["%%", words(), "%%"]
      case 6:
        return ["    " + words(), "    " + words()]
      case 7:
        return ["---"]
      case 8:
        return ["~~~js", words(), "~~~"]
      case 9:
        return ["[^r]: " + words(), "", "    " + words()]
      case 10:
        return quoted(part(depth + 1))
      case 11:
        return quoted(["[!note]- " + words(), ...part(depth + 1)])
      case 12: {
        const mark = bullet(),
          indent = mark.includes("\t") ? "\t" : " ".repeat(mark.length)
        return [mark + task() + words(), ...part(depth + 1).map((row) => indent + row), mark + task() + words()]
      }
      case 13:
        return quoted(["[!tip]+ " + words(), "> - " + task() + words(), "> \t- " + task() + words()])
      default:
        return [bullet() + task() + words(), "continuation"]
    }
  }
  for (let i = 0; i < count; i++) {
    const rows = next(5) ? [] : ["---", "标题: " + words(), "---", ""]
    for (let j = 1 + next(4); j > 0; j--) rows.push(...part(0), "")
    if (next(4) === 0) rows.push(pick(["~~~sql", "```base", "> ~~~", "- ```"]), words(), pick(["~", "`", ""]))
    else rows.pop()
    yield rows.join(pick(["\n", "\n", "\r\n"]))
  }
}
