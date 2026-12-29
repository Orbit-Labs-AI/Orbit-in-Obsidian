import { implement } from "../../kernel/index.ts";
import { config, settingsTab } from "../../contracts/config.ts";
import { screens } from "../../ui/index.ts";
import { drawRevertAppearancePart, drawSharedPart, revertAppearanceHandler, saveAppearanceStateHandler, shareObsidianHandler } from "./obsidian-shared.ts";
import { drawSwitchOff } from "./switches.ts";
import { search } from "./search.ts";
import { begun, finished, firstStart } from "./start.ts";
import { settingsStay } from "./stay.ts";
import { connectSettingsTab } from "./tab.ts";

export default implement(config, context => {
  const ui = context.use(screens), tab = context.use(settingsTab), me = ui.stay(context.signal), now = search();
  const stay = settingsStay(me, { device: tab.device, pressed: event => ui.pressed(event), open: (what, input) => ui.open(what as never, input), note: () => ui.note.peek()?.path ?? null });
  const stop = connectSettingsTab({ host: ui.host, stay, tab, finds: { now, commands: () => ui.lines("commands") } });
  context.defer(() => { stop(); tab.fill([]); });
  void firstStart(ui, me, stay).catch(error => { if (!context.signal.aborted) ui.host.report(error); });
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
      "config.switch-off": drawSwitchOff(stay),
    },
  };
});
