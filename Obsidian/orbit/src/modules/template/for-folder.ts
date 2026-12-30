import { folderTemplates, openTemplates, templateRuns } from "../../contracts/template.ts";
import { files, filesChanged, type Context } from "../../kernel/index.ts";
import { asWritten, fill, screens, toast } from "../../ui/index.ts";
import { normalizeVaultPath } from "../../shared/path.ts";
import { getTemplateHost } from "./list.ts";

function folderOf(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx < 0 ? "" : path.slice(0, idx);
}

export function startFolderTemplates(context: Context): void {
  const offerInterrupted = () => {
    if (!context.has(screens)) return;
    const ui = context.use(screens);
    for (const row of context.own.all(templateRuns)) {
      if (row.state !== "noted") continue;
      toast(ui.here, {
        key: `template.resume.${row.run}`,
        arrives: true,
        text: fill(["“{path}”在上次中断后还有任务没有创建。", "After the last interruption, some tasks for “{path}” were not created."], { path: asWritten(row.path) }),
        action: {
          label: ["打开模板", "Open template"],
          onPress: async from => {
            const caller = ui.stay(AbortSignal.any([context.signal, from.life.signal]));
            await caller.call(openTemplates, { as: row.isNew ? "note" : "insert", path: row.path, template: row.template }, { press: ui.pressed(from.event) });
          },
        },
        lasting: true,
      });
    }
  };

  offerInterrupted();

  context.hear(filesChanged, async (change, from) => {
    const map = context.setting(folderTemplates);
    if (!map || !Object.keys(map).length) return;
    if (!context.has(files)) return;
    const store = context.use(files);
    const host = getTemplateHost(context);
    const templaterFolders = new Set(Object.keys(host.ofFolders).map(normalizeVaultPath));

    for (const entry of change.files) {
      if (entry.is !== "created") continue;
      if (!entry.path.endsWith(".md")) continue;
      if (entry.origin.is !== "typed" && !(entry.origin.is === "other" && host.takeLocalCreation?.(entry.path))) continue;
      const info = store.get(entry.path);
      if (!info || info.folder || info.bytes > 4) continue;
      const dir = normalizeVaultPath(folderOf(entry.path));
      if (!dir || templaterFolders.has(dir)) continue;

      let matchedTemplate: string | undefined;
      let bestLen = -1;
      for (const [folder, tpl] of Object.entries(map)) {
        const cleanFolder = normalizeVaultPath(folder);
        if (!cleanFolder || templaterFolders.has(cleanFolder)) continue;
        if (dir === cleanFolder || dir.startsWith(cleanFolder + "/")) {
          if (cleanFolder.length > bestLen) {
            bestLen = cleanFolder.length;
            matchedTemplate = tpl;
          }
        }
      }
      if (!matchedTemplate) continue;
      await from.call(openTemplates, { as: "insert", path: entry.path, template: normalizeVaultPath(matchedTemplate) });
    }
  });
}
