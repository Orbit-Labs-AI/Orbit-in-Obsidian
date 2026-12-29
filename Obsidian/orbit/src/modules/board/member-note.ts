import { boardLink, createMemberNote } from "../../contracts/board.ts"
import { tasks as taskRecords } from "../../contracts/task.ts"
import { files, Refusal, type Context, type Eye, type Files, type Speaker } from "../../kernel/index.ts"
import { foldVaultPathKey, normalizeVaultPath, portableFileName } from "../../shared/path.ts"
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

function existingFolded(vault: Files): Set<string> {
  const set = new Set<string>()
  for (const info of vault.all()) set.add(foldVaultPathKey(info.path))
  return set
}

export async function runCreateMemberNote(
  context: Pick<Context, "workspace" | "use">,
  input: { readonly person: string; readonly name?: string | undefined; readonly folder?: string | undefined },
  eye: Eye & Pick<Speaker, "may">,
): Promise<{ readonly path: string; readonly link: string }> {
  if (context.workspace.kind !== "team") {
    throw new Refusal("team-only", createMemberNote.refuses!["team-only"]!)
  }
  const person = input.person.trim()
  if (!person) throw new Refusal("missing", createMemberNote.refuses!.missing!)
  const vault = context.use(files)
  const folder = safeFolder(input.folder)
  const resolved = eye.nameOf(person)
  const displayName = (input.name?.trim() || (resolved !== person ? resolved : "") || person).replace(/[\r\n]+/g, " ")
  const link = linkAddress(boardLink, { person }, context.workspace.name)

  const openShared = [...eye.all(taskRecords)].filter(row =>
    !row.$.private
    && !row.archived
    && !closed(row)
    && row.assignees.some(one => one.to === "person" && one.person === person),
  )

  const lines = [
    "# " + displayName,
    "",
    "- [Open board](" + link + ")",
    "",
    "## Open shared tasks (" + openShared.length + ")",
    "",
    ...(openShared.length
      ? openShared.slice(0, 50).map(row => "- " + row.title.replace(/[\r\n]+/g, " ") + (row.due ? " (" + row.due + ")" : ""))
      : ["- No open shared tasks."]),
    "",
  ]
  const markdown = lines.join("\n")
  const base = portableFileName(displayName + " Board", "Member Board", 120)
  const folded = existingFolded(vault)
  for (let i = 1; i <= 200; i += 1) {
    const stem = i === 1 ? base : base + " " + i
    const candidate = folder ? folder + "/" + stem + ".md" : stem + ".md"
    const key = foldVaultPathKey(candidate)
    if (folded.has(key)) continue
    const may = eye.may(createMemberNote, { ...input, folder })
    if (!may.yes) throw new Refusal(may.code, may.says)
    const ok = await vault.write(candidate, null, markdown)
    if (ok) return { path: candidate, link }
    folded.add(key)
  }
  throw new Refusal("not-written", createMemberNote.refuses!["not-written"]!)
}
