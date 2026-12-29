import { putAside, quietRules, type NoteRule } from "../../contracts/lint.ts";
import { updateSettings, type Context, type Stay } from "../../kernel/index.ts";
import { ActionRow, asWritten, Button, EmptyState, h, popover, screens, sentence, state, Switch, type Child, type Words } from "../../ui/index.ts";
import type { LintDesk } from "./desk.ts";

const CONFLICT_RULE = "lint.conflict";

const W = {
  title: ["检查规则", "Check rules"],
  alwaysOn: ["合并冲突始终检查，无法停用。", "Merge conflicts are always checked and cannot be disabled."],
  asideHead: ["不再提示的问题", "Findings set aside"],
  bringBack: ["重新提示", "Show again"],
  noAside: ["当前没有设为不再提示的问题。", "No findings are set aside."],
  asideFallback: ["一条已停用的规则", "A rule that is switched off"],
} as const satisfies Record<string, Words>;

const pair = (w: { readonly zh: string; readonly en: string }): Words => [w.zh, w.en];

export function rulesPopover(context: Context, desk: LintDesk, stay: Stay) {
  return popover({
    title: W.title,
    draw: (): Child => {
      const rules: readonly NoteRule[] = desk.allRules();
      const quiet = desk.quietSet();
      const asides = desk.asideRows();
      const ui = context.has(screens) ? context.use(screens) : undefined;

      const toggleRule = async (ruleId: string, on: boolean) => {
        if (ruleId === CONFLICT_RULE) return;
        const next = new Set(desk.quietSet());
        if (on) next.delete(ruleId);
        else next.add(ruleId);
        await stay.call(updateSettings, { set: { [quietRules.id]: [...next].sort() }, for: "person" });
      };

      const describe = (item: { readonly rule: string; readonly words: string }): Words => {
        if (item.words) return asWritten(item.words);
        const found = rules.find(rule => rule.id === item.rule);
        return found ? pair(found.name) : W.asideFallback;
      };

      const restoreAside = async (rule: string, words: string, event?: unknown) => {
        const press = ui?.pressed(event);
        await stay.call(putAside, { rule, words, aside: false }, press ? { press } : undefined);
      };

      return [
        ...rules.map(rule => {
          const locked = rule.id === CONFLICT_RULE;
          const on = state(locked || !quiet.has(rule.id));
          return h(Switch, {
            key: rule.id,
            label: pair(rule.name),
            note: locked ? W.alwaysOn : pair(rule.why),
            on,
            locked: locked ? W.alwaysOn : undefined,
            onChange: (next: boolean) => void toggleRule(rule.id, next),
          });
        }),
        sentence(W.asideHead, {}),
        ...(asides.length
          ? asides.map(item =>
              h(ActionRow, { key: item.key, label: describe(item) },
                sentence(describe(item), {}),
                h(Button, {
                  label: W.bringBack,
                  tone: "quiet",
                  onPress: from => restoreAside(item.rule, item.words, from.event),
                }),
              ),
            )
          : [h(EmptyState, { reason: W.noAside, density: "inline" })]),
      ];
    },
  });
}
