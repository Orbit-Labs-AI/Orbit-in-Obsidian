import { implement } from "../../kernel/index.ts";
import { maintainers } from "../../contracts/maintainers.ts";
import { config, obsidianSettings, settingsTab } from "../../contracts/config.ts";
import { surroundings } from "../../contracts/services.ts";
import { screens } from "../../ui/index.ts";
import { drawSettingRow } from "./rows.ts";
import { drawRevertAppearancePart, drawSharedPart, ObsidianConfigSync, revertAppearanceHandler, saveAppearanceStateHandler, shareObsidianHandler } from "./obsidian-shared.ts";
import { search } from "./search.ts";
import { begun, finished, firstStart } from "./start.ts";
import { settingsStay } from "./stay.ts";
import { connectSettingsTab } from "./tab.ts";

export default implement(config, context => {
  const ui = context.use(screens), tab = context.use(settingsTab), me = ui.stay(context.signal), now = search();
  const stay = settingsStay(me, { device: tab.device, pressed: event => ui.pressed(event), open: (what, input) => ui.open(what as never, input), note: () => ui.note.peek()?.path ?? null });
  if (me.workspace.kind === "team" && context.has(obsidianSettings)) {
    let stopSync: (() => void) | undefined;
    context.defer(context.items(maintainers, items => {
      stopSync?.();
      const authority = items.find(item => item.module === "guard")?.code;
      stopSync = authority && new ObsidianConfigSync({
        stay: me, files: context.use(obsidianSettings), role: () => context.role() ?? "member", authority,
        now: context.now, report: (_, error) => ui.host.report(error),
      }).watch();
    }));
    context.defer(() => stopSync?.());
  }
  const stop = connectSettingsTab({ host: ui.host, stay, tab, finds: { now, commands: () => ui.lines("commands") } });
  context.defer(() => { stop(); tab.fill([]); });
  void firstStart(ui, me, stay, context.has(surroundings) ? context.use(surroundings).form : tab.device.form).catch(error => { if (!context.signal.aborted) ui.host.report(error); });
  return {
    operations: {
      open: ({ page, setting }) => { now.focused = !page; return tab.open(page ? [page] : [], setting); },
      beginStart: begun,
      finishStart: finished,
      shareObsidian: shareObsidianHandler,
      saveAppearanceState: saveAppearanceStateHandler,
      revertAppearance: revertAppearanceHandler,
    },
    gives: {
      "config.shared": drawSharedPart(me),
      "config.revert-appearance": drawRevertAppearancePart(me),
      "config.setting-rows": {
        explain: of => stay.explain(of),
        draw: (of, options) => drawSettingRow(ui.host, stay, of, options?.feature ?? of.name, undefined, options?.onChanged),
      },
    },
  };
});
