import { implement } from "../../kernel/index.ts";
import { config, settingsTab } from "../../contracts/config.ts";
import { screens } from "../../ui/index.ts";
import { drawSwitchOff, featureLines } from "./features.ts";
import { settingsStay } from "./stay.ts";
import { connectSettingsTab } from "./tab.ts";

export default implement(config, context => {
  const ui = context.use(screens), tab = context.use(settingsTab);
  const stay = settingsStay(ui.stay(context.signal), { device: tab.device, pressed: event => ui.pressed(event), open: (what, input) => ui.open(what as never, input) });
  const stop = connectSettingsTab({ host: ui.host, stay, tab });
  context.defer(() => { stop(); tab.fill([]); });
  return {
    operations: { open: ({ page, setting }) => tab.open(page ? [page] : [], setting) },
    gives: { "config.modules": featureLines, "config.switch-off": drawSwitchOff },
  };
});
