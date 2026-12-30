import { checkCreation } from "../../contracts/access.ts";
import { getBlock } from "../../contracts/component.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { fromNote } from "./note.ts";
import { protectExports } from "./prepare-word.ts";
import { fields } from "../../contracts/editor.ts";
import { exportHost, exportMemory, exportModule, exportNotes, type ExportNotes, noNotes, rememberExport } from "../../contracts/export.ts";
import { implement, Refusal, type Item, type Json } from "../../kernel/index.ts";
import type { ExportHostAdapter } from "../../platform/export-adapter.ts";
import type { WordHostAdapter } from "../../platform/word-adapter.ts";
import { outgo } from "../../shared/outgoing.ts";
import { join, slugs, travel } from "../../shared/travel.ts";
import { screens } from "../../ui/host.ts";
import { toast } from "../../ui/index.ts";
import { followChoices } from "./choices.ts";
import { markdownFor } from "./markdown/copy.ts";
import type { ShowMarkdown } from "./markdown/look.ts";
import { ExportModule } from "./module.ts";

const words = { offered: ["有笔记可以导出", "Something is ready to be exported"], show: ["打开", "Open"] } as const;

export default implement(exportModule, async context => {
  const host = context.use(exportHost), ui = context.use(screens), me = ui.stay(context.signal), row = "last";
  const { adapter: raw, word } = await host.open(path => checkCreation(context, path, me.by)) as { readonly adapter: ExportHostAdapter; readonly word: WordHostAdapter };
  const adapter = protectExports(context, me, raw);
  let prepareItems: readonly Item<null, ExportNotes>[] = [];
  context.defer(context.items(exportNotes, items => { prepareItems = items; }));
  const prepareText = async (path: string, text: string): Promise<string> => {
    let out = text;
    for (const item of prepareItems) {
      const draw = item.code ?? await item.load();
      out = await draw(path, out);
    }
    return out;
  };
  const markdown = markdownFor(context, {
    ...adapter,
    language: () => ui.host.language.peek(),
    getBlock,
    stay: me,
    picked: () => ui.notes?.picked?.() ?? null,
    prepare: prepareText,
    ...word.drawDiagram ? { drawDiagram: word.drawDiagram } : {},
  }, { outgo, travel, slugs, join });
  const show: ShowMarkdown = (parent, life, text, note) => {
    try {
      return context.use(fields)(life).show(parent, { text, shape: "long", ...note ? { note } : {} });
    } catch {
      const pre = parent.ownerDocument.createElement("pre");
      pre.className = "orbit orbit-export-source";
      pre.textContent = text;
      parent.replaceChildren(pre);
      return {
        async update(next) { pre.textContent = next; },
        unload() { pre.remove(); },
      };
    }
  };
  const module = new ExportModule({ ...adapter, async readNoteMarkdown(note) {
    return prepareText(note.path, await adapter.readNoteMarkdown(note));
  } }, word, ui, {
    read: () => (context.get(exportMemory, row)?.options ?? null) as Record<string, unknown> | null,
    write: async options => {
      try { await me.call(rememberExport, { options: options as unknown as Json }); } catch (error) { ui.host.report(error, ui.here); }
    },
  }, { bundle: markdown.bundle, ...markdown.place ? { place: markdown.place } : {}, show }, async ({ file, at }) => {
    const { out } = await me.call(getBlock, { file, at });
    if (!out.markdown) return null;
    return (await fromNote(parse(out.markdown))).doc.blocks;
  }, () => context.work.hold("export"));
  context.defer(() => { module.stop(); host.runs(undefined); });
  let loaded = false, loading: Promise<void> | null = null;
  const loadOptions = () => loaded ? Promise.resolve() : loading ??= module.pdf.load()
    .then(() => { loaded = true; }, (error: unknown) => { ui.host.report(error); })
    .finally(() => { loading = null; });
  await loadOptions();
  if (module.canPrint) {
    context.defer(followChoices(me, choices => { module.pdf.choose(choices); }));
    context.defer(adapter.onCssChange(() => { module.pdf.restyled(); }));
    context.defer(adapter.patchBuiltinExport(({ path }) => {
      if (!module.settings.replaceBuiltin) return false;
      if (loaded) module.open(module.notesIn([path]), "pdf");
      else void loadOptions().then(() => { if (!module.pdf.unloaded) module.open(module.notesIn([path]), "pdf"); });
      return true;
    }));
  }
  host.runs(module);
  return {
    operations: {
      ...markdown.operations,
      async openExport({ path, paths, format, quick }, { by }) {
        const chosen = paths ?? (path === undefined || path === null ? [] : [path]), files = module.notesIn(chosen);
        if (!files.length) throw new Refusal("no-notes", noNotes);
        if (!loaded) await loadOptions();
        if (module.pdf.unloaded) return { shown: "here" };
        const open = () => quick ? module.quick(files[0]!) : module.open(files, format ?? undefined, chosen.length === 1 ? chosen[0] : undefined);
        if (by.agent) { toast(ui.here, { key: "export.open", text: words.offered, action: { label: words.show, onPress: open }, lasting: true, arrives: true }); return { shown: "offered" }; }
        void open();
        return { shown: "here" };
      },
      rememberExport(tx, { options }) {
        if (tx.get(exportMemory, row)) tx.change(exportMemory, row, { options }); else tx.create(exportMemory, { options }, { key: row });
      },
    },
  };
});
