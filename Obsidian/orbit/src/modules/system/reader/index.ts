import { guideView, openGuide, readerContract, readerPart, type GuideOpenInput } from "../../../contracts/system-reader.ts";
import type { Context, Implementation, Speaker } from "../../../kernel/index.ts";
import { guideAccess, type GuideTarget, type GuideWhenEnv } from "../../../shared/guide/index.ts";
import { loadGuideMeta, screens } from "../../../ui/index.ts";
import { drawGuideView, type GuideController } from "./view.ts";

export function readerHandlers(context: Context, _caller: Speaker): Implementation<{ id: "system" } & typeof readerContract> {
  let active: GuideController | null = null;
  let pending: GuideOpenInput | undefined;

  return {
    operations: {
      openGuide: async (input, eye) => {
        const meta = await loadGuideMeta();
        const env: GuideWhenEnv = {
          workspace: context.workspace.kind,
          role: context.workspace.kind === "team" && eye.by.person === context.me && context.role() === "maintainer" ? "maintainer" : undefined,
        };
        const lang = context.has(screens) ? context.use(screens).host.language.peek() : "en";
        const resolved = guideAccess(meta, env).resolveTarget(input, lang);
        const target: GuideTarget = resolved.kind === "home"
          ? {}
          : resolved.kind === "redirect"
            ? { page: resolved.page.id }
            : { page: resolved.page.id, ...(resolved.section ? { section: resolved.section.id } : {}) };

        if (context.has(screens) && !eye.by.agent) {
          const ui = context.use(screens);
          if (active) {
            active.navigate(target);
            await ui.open(guideView);
          } else {
            pending = target;
            await ui.open(guideView);
          }
        }
        return {
          ...(target.page ? { page: target.page } : {}),
          ...(target.section ? { section: target.section } : {}),
        };
      },
    },
    gives: {
      "system.guide-view": (screen, stay) => {
        const initial = pending ?? (screen.input as GuideOpenInput | undefined);
        pending = undefined;
        const ui = context.has(screens) ? context.use(screens) : undefined;
        drawGuideView(screen, stay, {
          ui,
          initial,
          register: controller => { active = controller; },
        });
      },
      "system.guide": (_, show) => show([{
        kind: "row",
        id: "system.guide-open",
        name: readerPart.name,
        what: { zh: "说明 Orbit 各项功能的用法，可以离线阅读和搜索。", en: "Explains how to use each feature of Orbit. It can be read and searched offline." },
        control: { words: { zh: "打开", en: "Open" }, act: { by: openGuide, input: {}, name: openGuide.name } },
      }]),
    },
  };
}
