import { createElement } from "preact";
import { putAside, quietRules, type NoteRule } from "../../contracts/lint.ts";
import { updateSettings, type Context, type Stay } from "../../kernel/index.ts";
import { Button, EmptyState, h, popover, screens, state, Switch, type Child, type Words } from "../../ui/index.ts";
import type { LintDesk } from "./desk.ts";

const CONFLICT_RULE = "lint.conflict";

const W = {
  title: ["检查规则", "Rules"],
  alwaysOn: ["合并冲突始终检查，无法关闭。", "Merge conflicts are always checked."],
  asideHead: ["不再提示的问题", "Findings set aside"],
  bringBack: ["重新提示", "Show again"],
  noAside: ["当前没有设为不再提示的问题。", "No findings are set aside."],
} as const satisfies Record<string, Words>;

const pair = (w: { readonly zh: string; readonly en: string }): Words => [w.zh, w.en];

export function rulesPopover(context: Context, desk: LintDesk, stay: Stay) {
  return popover({
    title: W.title,
    draw: (): Child => {
      const rules: readonly NoteRule[] = desk.allRules();
      const quiet = desk.quietSet();
      const asides = desk.asideRows();

      const toggleRule = async (ruleId: string, on: boolean) => {
        if (ruleId === CONFLICT_RULE) return;
        const next = new Set(desk.quietSet());
        if (on) next.delete(ruleId);
        else next.add(ruleId);
        await stay.call(updateSettings, { set: { [quietRules.id]: [...next].sort() }, for: "person" });
      };

      const ui = context.has(screens) ? context.use(screens) : undefined;
      const restoreAside = async (rule: string, words: string, event?: unknown) => {
        const press = ui?.pressed(event);
        await stay.call(putAside, { rule, words, aside: false }, press ? { press } : undefined);
      };

      return createElement("div", { class: "orbit-lint-choose" },
        createElement("div", { class: "orbit-lint-choose-rules" },
          ...rules.map(rule => {
            const locked = rule.id === CONFLICT_RULE;
            const on = state(locked || !quiet.has(rule.id));
            return createElement("div", { class: "orbit-lint-rule-row", key: rule.id },
              h(Switch, {
                label: pair(rule.name),
                note: locked ? W.alwaysOn : pair(rule.why),
                on,
                locked: locked ? W.alwaysOn : undefined,
                onChange: (next: boolean) => void toggleRule(rule.id, next),
              }),
            );
          }),
        ),
        createElement("div", { class: "orbit-lint-aside-section" },
          createElement("div", { class: "orbit-lint-aside-head" }, context.say({ zh: W.asideHead[0], en: W.asideHead[1] })),
          asides.length
            ? createElement("div", { class: "orbit-lint-aside-list" },
                ...asides.map(item =>
                  createElement("div", { class: "orbit-lint-aside-row", key: item.key },
                    createElement("span", { class: "orbit-lint-aside-words" }, item.words || item.rule),
                    h(Button, {
                      label: W.bringBack,
                      tone: "quiet",
                      onPress: from => restoreAside(item.rule, item.words, from.event),
                    }),
                  ),
                ),
              )
            : h(EmptyState, { reason: W.noAside, density: "inline" }),
        ),
      );
    },
  });
}
