import { looks, uiModule } from "../../contracts/ui.ts";
import { implement } from "../../kernel/index.ts";
import { lookOf } from "./look.ts";

export default implement(uiModule, context => {
  const look = lookOf(context);
  look.begin();
  return {
    operations: {
      setLook: look.set,
      updateLook(tx, { own, told }) {
        const now = { ...own !== undefined && { own }, ...told !== undefined && { told } };
        if (tx.get(looks, "here")) tx.change(looks, "here", now); else tx.create(looks, { own: "", ...now }, { key: "here" });
      },
    },
    gives: { "ui.look": look.lines },
  };
});
