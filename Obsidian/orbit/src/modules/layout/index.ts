import { layoutHost, layoutModule } from "../../contracts/layout.ts";
import { implement } from "../../kernel/index.ts";
import { screens } from "../../ui/index.ts";
import { createStatusBarHost } from "./status-bar.ts";

export default implement(layoutModule, context => {
  const host = context.has(layoutHost) ? context.use(layoutHost) : undefined;
  const ui = context.has(screens) ? context.use(screens) : undefined;
  const statusBar = createStatusBarHost({ context, host, ui });
  context.defer(() => statusBar.dispose());

  return {
    operations: {
      status: () => {
        const snap = statusBar.snapshot();
        return {
          statusVisibleCount: snap.visible.length,
          statusOverflowCount: snap.overflow.length,
          statusHiddenCount: snap.hiddenCount,
          visibleIds: snap.visible.map(entry => entry.id),
          overflowIds: snap.overflow.map(entry => entry.id),
        };
      },
    },
  };
});
