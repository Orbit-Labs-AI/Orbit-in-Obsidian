import type { SkillTexts } from "../../contracts/tool.ts";
import type { Language } from "../../kernel/index.ts";

export interface ParsedSkill {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly needs: readonly string[];
  readonly body: string;
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/;
const WITH_BLOCK = /<!--\s*with:\s*(\S+)\s*-->\r?\n([\s\S]*?)<!--\s*end\s*-->\r?\n?/g;
const NOTE_MARK = /<!--\s*note:\s*(\S+)\s*-->/g;
const OP_REF = /`([a-z][a-z0-9-]*\.[a-z][a-z0-9-]*)`/g;

function fieldOf(head: string, key: string): string {
  const match = new RegExp(`^${key}:\s*(.*)$`, "m").exec(head);
  return match?.[1]?.trim() ?? "";
}

function parseNeeds(raw: string): readonly string[] {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "[]") return [];
  const inner = trimmed.startsWith("[") && trimmed.endsWith("]") ? trimmed.slice(1, -1) : trimmed;
  return inner.split(",").map(part => part.trim()).filter(Boolean);
}

export function parseSkill(id: string, raw: string): ParsedSkill {
  const match = FRONTMATTER.exec(raw);
  if (!match) return { id, name: id, description: "", needs: [], body: raw.trim() };
  const [, head = "", body = ""] = match;
  return {
    id,
    name: fieldOf(head, "name") || id,
    description: fieldOf(head, "description"),
    needs: parseNeeds(fieldOf(head, "needs")),
    body: body.trim(),
  };
}

export interface ServeSkillOptions {
  readonly isOn: (moduleId: string) => boolean;
  readonly noteOf: (moduleId: string, language: Language) => string | undefined;
  readonly workspace: "solo" | "team";
  readonly language: Language;
}

export function serveSkill(id: string, raw: string, options: ServeSkillOptions): { readonly skill: ParsedSkill; readonly text: string; readonly operations: readonly string[] } | null {
  const parsed = parseSkill(id, raw);
  if (!parsed.needs.every(mod => mod === "team" ? options.workspace === "team" : mod === "solo" ? options.workspace === "solo" : options.isOn(mod))) {
    return null;
  }
  const withApplied = parsed.body.replace(WITH_BLOCK, (_, cond: string, part: string) => {
    if (cond === "team") return options.workspace === "team" ? part : "";
    if (cond === "solo") return options.workspace === "solo" ? part : "";
    return options.isOn(cond) ? part : "";
  });
  const text = withApplied
    .replace(NOTE_MARK, (_, mod: string) => options.noteOf(mod, options.language) ?? "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const seen = new Set<string>();
  const operations: string[] = [];
  for (const match of text.matchAll(OP_REF)) {
    const op = match[1];
    if (op && !seen.has(op)) {
      seen.add(op);
      operations.push(op);
    }
  }
  return { skill: parsed, text, operations };
}

export function availableSkills(texts: SkillTexts, options: ServeSkillOptions): readonly { readonly id: string; readonly name: string; readonly description: string }[] {
  const out: { readonly id: string; readonly name: string; readonly description: string }[] = [];
  for (const id of Object.keys(texts).sort()) {
    const pair = texts[id];
    if (!pair) continue;
    const raw = pair[options.language] ?? pair.en;
    const served = serveSkill(id, raw, options);
    if (served) out.push({ id, name: served.skill.name, description: served.skill.description });
  }
  return out;
}
