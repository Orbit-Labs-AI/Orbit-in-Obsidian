import type { ManagedNotes } from "../../contracts/docmodel.ts";
import { createTemplate, examples } from "../../contracts/template.ts";
import { Refusal, type Context, type Eye, type Language, type Of, type Speaker } from "../../kernel/index.ts";
import { exampleTemplateText } from "./examples.ts";
import { mayCopyTemplate, resolveTemplateFolder, templateBaseName } from "./list.ts";
import { sanitizeFileName } from "./read.ts";

const NO_NOTE = { zh: "没有这篇笔记。", en: "There is no such note." };
const BUSY = { zh: "暂时无法写入这篇笔记。", en: "This note cannot be written right now." };

export function createSaver(context: Context, getManaged: () => ManagedNotes | undefined) {
  return async (
    input: Of<typeof createTemplate["input"]>,
    turn: Eye & Speaker,
  ): Promise<Of<typeof createTemplate["output"]>> => {
    const managed = getManaged();
    if (!managed) throw new Refusal("busy", BUSY);
    const folder = resolveTemplateFolder(context) ?? "Templates";
    const language: Language = context.say({ zh: "zh", en: "en" }) === "zh" ? "zh" : "en";

    let text: string;
    let baseName: string;
    let source: string | undefined;

    if ("example" in input.from) {
      text = exampleTemplateText(input.from.example, language);
      baseName = input.name?.trim() || examples[input.from.example][language];
    } else {
      const note = await managed.read({ file: input.from.file }, turn).catch(() => {
        throw new Refusal("no-note", NO_NOTE);
      });
      source = note.path;
      text = note.text;
      if (input.from.blanks) {
        const pairs = Object.entries(input.from.blanks).sort((a, b) => b[0].length - a[0].length);
        for (const [words, blankName] of pairs) {
          if (!words) continue;
          const cleanName = blankName.trim() || words;
          text = text.replaceAll(words, `{{${cleanName}}}`);
        }
      }
      baseName = input.name?.trim() || templateBaseName(note.path);
    }

    const safe = sanitizeFileName(baseName) || "Template";
    const templatePath = `${folder}/${safe}.md`;
    if (source && !mayCopyTemplate(context, turn, source, templatePath)) throw new Refusal("private", createTemplate.refuses.private);
    await managed.create({ path: templatePath, text }, { operation: createTemplate, input, turn });
    return { template: templatePath };
  };
}
