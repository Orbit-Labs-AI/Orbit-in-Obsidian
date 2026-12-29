import type { TriggerAsking, TriggerChoice, TriggerCode } from "../../contracts/editor.ts";
import { openTemplates } from "../../contracts/template.ts";
import type { Context } from "../../kernel/index.ts";
import { listVaultTemplates } from "./list.ts";

interface TemplateRow {
  readonly template: string;
  readonly name: string;
  readonly about?: string;
}

export function createTemplateTrigger(context: Context): TriggerCode<TemplateRow> {
  return {
    async find(asking: TriggerAsking<TemplateRow>) {
      const eye = Object.create(context, {
        by: { value: { person: context.me } },
        signal: { value: asking.signal },
        readPrivate: { value: () => true },
        confine: { value: () => {} },
      });
      const res = await listVaultTemplates(context, eye, asking.query || undefined);
      return res.templates.slice(0, 20).map((item): TemplateRow => ({
        template: item.template,
        name: item.name,
        ...(item.about ? { about: item.about } : {}),
      }));
    },
    show(item, row) {
      row.textContent = item.about ? `${item.name} — ${item.about}` : item.name;
    },
    text() {
      return "";
    },
    chosen(item: TemplateRow, choice: TriggerChoice<TemplateRow>) {
      void Promise.resolve(context.own.call(openTemplates, {
        as: "insert",
        path: choice.asking.note,
        template: item.template,
      })).catch(() => {});
    },
  };
}
