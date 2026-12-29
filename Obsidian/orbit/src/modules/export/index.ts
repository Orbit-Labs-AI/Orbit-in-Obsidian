import { exportHost, exportMemory, exportModule, exportNotes, type ExportNotes, noNotes, rememberExport } from "../../contracts/export.ts";
import { implement, Refusal, type Json } from "../../kernel/index.ts";
import type { ExportHostAdapter } from "../../platform/export-adapter.ts";
import type { WordHostAdapter } from "../../platform/word-adapter.ts";
import { screens } from "../../ui/host.ts";
import { toast } from "../../ui/index.ts";
import { followChoices } from "./choices.ts";
import { ExportModule } from "./module.ts";
import { protectExports } from "./prepare-word.ts";

const words = { offered: ["有笔记可以导出", "Something is ready to be exported"], show: ["打开", "Open"] } as const;

export default implement(exportModule, async context => {
  const host = context.use(exportHost), ui = context.use(screens), me = ui.stay(context.signal), row = "last";
  const { adapter: raw, word } = await host.open() as { readonly adapter: ExportHostAdapter; readonly word: WordHostAdapter };
  const adapter = protectExports(context, me, raw);
  let prepare: readonly ExportNotes[] = [];
  context.defer(context.items(exportNotes, items => { prepare = items.flatMap(item => item.code ?? []); }));
  const module = new ExportModule({ ...adapter, async readNoteMarkdown(note) {
    return prepare.reduce((text, draw) => draw(note.path, text), await adapter.readNoteMarkdown(note));
  } }, word, ui, {
    read: () => (context.get(exportMemory, row)?.options ?? null) as Record<string, unknown> | null,
    write: async options => {
      try { await me.call(rememberExport, { options: options as unknown as Json }); } catch (error) { ui.host.report(error, ui.here); }
    },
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
      async openExport({ path, paths, format, quick }, { by }) {
        const chosen = paths ?? (path === undefined || path === null ? [] : [path]), files = module.notesIn(chosen);
        if (!files.length) throw new Refusal("no-notes", noNotes);
        if (!loaded) await loadOptions();
        if (module.pdf.unloaded) return { shown: "here" };
        const open = () => quick ? module.quick(files[0]!) : module.open(files, format ?? undefined, chosen.length === 1 ? chosen[0] : undefined);
        if (by.agent) { toast(ui.here, { key: "export.open", text: words.offered, action: { label: words.show, onPress: open }, lasting: true }); return { shown: "offered" }; }
        void open();
        return { shown: "here" };
      },
      rememberExport(tx, { options }) {
        if (tx.get(exportMemory, row)) tx.change(exportMemory, row, { options }); else tx.create(exportMemory, { options }, { key: row });
      },
    },
  };
});
