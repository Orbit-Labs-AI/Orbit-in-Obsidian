import { boardLink, createMemberNote } from "../../contracts/board.ts"
import { createNote } from "../../contracts/document.ts"
import { tasks as taskRecords } from "../../contracts/task.ts"
import { files, Refusal, type Context, type Eye, type Speaker } from "../../kernel/index.ts"
import { plainMarkdown } from "../../shared/markdown/text.ts"
import { normalizeVaultPath, portableFileName } from "../../shared/path.ts"
import { closed } from "../../shared/tasks.ts"
import { linkAddress } from "../../ui/index.ts"

const PROTECTED = new Set([".obsidian", ".git", ".trash", "orbit", "orbit-ob", "private", "私人", "私有"])

function safeFolder(raw: string | undefined): string {
  if (!raw || !raw.trim()) return ""
  const parts = normalizeVaultPath(raw.trim()).split("/").filter(Boolean)
  const out: string[] = []
  for (const part of parts) {
    if (part === "." || part === ".." || part.startsWith(".") || PROTECTED.has(part.toLowerCase())) {
      throw new Refusal("not-written", createMemberNote.refuses!["not-written"]!)
    }
    out.push(portableFileName(part, "Members", 100))
  }
  return out.join("/")
}

export async function runCreateMemberNote(
  context: Pick<Context, "workspace" | "use" | "say">,
  input: { readonly person: string; readonly name?: string | undefined; readonly folder?: string | undefined },
  eye: Eye & Pick<Speaker, "may" | "call">,
): Promise<{ readonly path: string; readonly link: string }> {
  if (context.workspace.kind !== "team") {
    throw new Refusal("team-only", createMemberNote.refuses!["team-only"]!)
  }
  const person = input.person.trim()
  if (!person) throw new Refusal("missing", createMemberNote.refuses!.missing!)
  const folder = safeFolder(input.folder)
  const resolved = eye.nameOf(person)
  const displayName = (input.name?.trim() || (resolved !== person ? resolved : "") || person).replace(/[\r\n]+/g, " ")
  const link = linkAddress(boardLink, { person }, context.workspace.name)

  const shown: string[] = []
  let total = 0
  for (const row of eye.all(taskRecords)) {
    if (row.$.private || row.archived || closed(row)) continue
    if (!row.assignees.some(one => one.to === "person" && one.person === person)) continue
    total += 1
    if (shown.length < 50) shown.push("- " + plainMarkdown(row.title) + (row.due ? " (" + row.due + ")" : ""))
  }

  const lines = [
    "# " + plainMarkdown(displayName),
    "",
    "- [" + context.say({ en: "Open board", zh: "打开看板" }) + "](" + link + ")",
    "",
    "## " + context.say({ en: `Open shared tasks (${total})`, zh: `未完成的共享任务（${total}）` }),
    "",
    ...(total ? shown : ["- " + context.say({ en: "No open shared tasks.", zh: "没有未完成的共享任务。" })]),
    ...(shown.length < total ? ["", context.say({
      en: `Showing ${shown.length} of ${total} tasks. Use the board link above to see the rest.`,
      zh: `共 ${total} 项任务，这里列出 ${shown.length} 项。请打开上方的看板链接查看其余任务。`,
    })] : []),
    "",
  ]
  const markdown = lines.join("\n")
  const base = portableFileName(context.say({ en: `${displayName} Board`, zh: `${displayName}的看板` }), context.say({ en: "Member Board", zh: "成员看板" }), 120)
  for (let i = 1; i <= 200; i += 1) {
    const title = i === 1 ? base : base + " " + i
    const may = eye.may(createMemberNote, { ...input, folder })
    if (!may.yes) throw new Refusal(may.code, may.says)
    if (folder && !context.use(files).get(folder)?.folder) throw new Refusal("not-written", createMemberNote.refuses!["not-written"]!)
    try {
      const { out } = await eye.call(createNote, { title, path: folder, text: markdown })
      return { path: out.path, link }
    } catch (error) {
      if (!(error instanceof Refusal && error.code === "taken")) throw error
    }
  }
  throw new Refusal("not-written", createMemberNote.refuses!["not-written"]!)
}
