import { guideContract, guideHost, guideProgress, noteSeen, touring, type TourStatus } from "../../../contracts/system-guide.ts";
import type { Context, Implementation, Speaker } from "../../../kernel/index.ts";
import { screens } from "../../../ui/index.ts";
import { stops } from "./stops.ts";
import { Walk } from "./walk.ts";

export function guideHandlers(context: Context, _caller: Speaker): Implementation<{ id: "system" } & typeof guideContract> {
  let walk: Walk | null = null;
  const seen = (): ReadonlySet<string> => new Set(context.own.get(guideProgress, "here")?.seen);
  const begin = () => {
    if (walk) { walk.again(); return; }
    const ui = context.use(screens), stay = ui.stay(context.signal);
    const next = walk = new Walk({
      ui, host: context.use(guideHost), stay, seen,
      note: ({ id }) => { stay.call(noteSeen, { seen: id }).then(undefined, (error: unknown) => { ui.host.report(error); }); },
      over: () => { walk = null; context.emit(touring, { active: false }); },
    });
    if (next.begin()) context.emit(touring, { active: true }); else walk = null;
  };
  context.defer(() => { walk?.stop(); });

  return {
    operations: {
      noteSeen: (tx, { seen: id }) => {
        const before = tx.get(guideProgress, "here")?.seen;
        if (!before) tx.create(guideProgress, { seen: [id] }, { key: "here" });
        else if (!before.includes(id)) tx.change(guideProgress, "here", { seen: [...before, id].slice(-40) });
      },
      startTour: (_, eye): TourStatus => {
        if (!eye.by.agent && context.has(screens) && context.has(guideHost)) begin();
        const known = seen(), here = stops.filter(({ by }) => eye.may(by).yes);
        return { active: walk !== null, seen: here.filter(({ id }) => known.has(id)).length, total: here.length };
      },
    },
    gives: {
      "system.first-steps": async (screen, stay) => {
        const { showFirstSteps } = await import("./view.ts");
        showFirstSteps(screen, stay, context.use(screens), context.use(guideHost));
      },
    },
  };
}
