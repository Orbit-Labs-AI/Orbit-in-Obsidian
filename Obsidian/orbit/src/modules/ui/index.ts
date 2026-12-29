import { looks, uiModule } from "../../contracts/ui.ts";
import { implement } from "../../kernel/index.ts";
import { focusNewestMessage, screens } from "../../ui/index.ts";
import { lookOf } from "./look.ts";

export default implement(uiModule, context => {
  const look = lookOf(context), ui = context.use(screens);
  look.begin();
  return {
    operations: {
      setLook: look.set,
      updateLook(tx, { own, told }) {
        const now = { ...own !== undefined && { own }, ...told !== undefined && { told } };
        if (tx.get(looks, "here")) tx.change(looks, "here", now); else tx.create(looks, { own: "", ...now }, { key: "here" });
      },
      newestMessage: { async run() { return { focused: focusNewestMessage(ui.here) }; } },
    },
    gives: { "ui.look": look.lines },
  };
});
