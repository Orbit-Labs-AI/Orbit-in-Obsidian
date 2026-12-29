import { exportHost, exportMemory, exportModule, noNotes, rememberExport } from "../../contracts/export.ts";
import { implement, Refusal, type Json } from "../../kernel/index.ts";
import type { ExportHostAdapter } from "../../platform/export-adapter.ts";
import type { WordHostAdapter } from "../../platform/word-adapter.ts";
import { screens } from "../../ui/host.ts";
import { toast } from "../../ui/index.ts";
import { followChoices, takeOverChoices } from "./choices.ts";
import { ExportModule } from "./module.ts";

type Asked = { readonly path?: string | null; readonly paths?: readonly string[] | null };
const pathsOf = ({ path, paths }: Asked) => paths ?? (path === null || path === undefined ? [] : [path]);
const words = { offered: ["有笔记可以导出", "Something is ready to be exported"], show: ["打开", "Open"] } as const;

export default implement(exportModule, async context => {
  const host = context.use(exportHost), ui = context.use(screens), me = ui.stay(context.signal), row = "last";
  const { adapter, word } = await host.open() as { readonly adapter: ExportHostAdapter; readonly word: WordHostAdapter };
  const module = new ExportModule(adapter, word, ui, {
    read: () => (context.get(exportMemory, row)?.options ?? null) as Record<string, unknown> | null,
    write: async options => {
      try { await me.call(rememberExport, { options: options as unknown as Json }); } catch (error) { ui.host.report(error, ui.here); }
    },
  });
  context.defer(() => { module.stop(); host.runs(undefined); });
  await module.pdf.load();
  if (module.canPrint) {
    context.defer(followChoices(me, choices => { module.pdf.choose(choices); }));
    context.defer(adapter.onCssChange(() => { module.pdf.restyled(); }));
    context.defer(adapter.patchBuiltinExport(({ path }) => {
      if (!module.settings.replaceBuiltin) return false;
      module.open([path], "pdf");
      return true;
    }));
    void takeOverChoices(me, adapter).catch((error: unknown) => { ui.host.report(error); });
  }
  host.runs(module);
  return {
    may({ operation, input }) {
      if (operation.id === "export.open" && !pathsOf(input as Asked).some(path => adapter.isExportable(path))) throw new Refusal("no-notes", noNotes);
    },
    operations: {
      openExport(input, { by }) {
        const paths = pathsOf(input), open = () => input.quick ? module.quick(paths[0]!) : module.open(paths, input.format ?? undefined);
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
