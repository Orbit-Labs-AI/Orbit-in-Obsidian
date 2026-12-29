import { createElement } from "preact";
import { contract, implement, type Module } from "../../../src/kernel/index.ts";
import { wireCardPasting } from "../../../src/modules/card/paste.ts";
import { fields } from "../../../src/contracts/editor.ts";
import { screens, type PastedAt } from "../../../src/ui/host.ts";

const of = contract({
  id: "pasting-sample",
  name: { zh: "粘贴卡片样例", en: "Pasting sample" },
});

interface PasteProbe {
  pasteAsCard: boolean;
  citeCalls: Array<{ path: string | null; isAlone: boolean; from: number; to: number; text: string }>;
  mountComposer(parent: HTMLElement): { readonly text: string; readonly kind: string; setText(value: string): void; focus(): void; unload(): void };
}

export const modules: readonly Module[] = [{
  of,
  load: async () => ({
    default: implement(of, ctx => {
      const ui = ctx.use(screens);
      const boundFields = ctx.use(fields)(ui.host.life);

      const probe: PasteProbe = {
        pasteAsCard: true,
        citeCalls: [],
        mountComposer(parent) {
          const composer = boundFields.composer(parent, {
            label: "Comment",
            note: "Paste.md",
            draft: ["pasting-sample", "comment"],
            send: async () => ({ done: true }),
          });
          return {
            get text() { return composer.field.text; },
            get kind() { return composer.field.kind; },
            setText(value: string) {
              composer.field.text = value;
              composer.field.focus("end");
            },
            focus() { composer.field.focus(); },
            unload() { composer.unload(); },
          };
        },
      };
      (globalThis as unknown as { orbitPasteProbe?: PasteProbe }).orbitPasteProbe = probe;

      const endCard = wireCardPasting(ui, {
        enabled: () => probe.pasteAsCard,
      });

      const endCite = ui.pasting?.({
        offers(pasted) {
          if (!/^https?:\/\//i.test(pasted.text.trim())) return [];
          return [{
            id: "cite.paper",
            label: ["引用这篇论文", "Cite this paper"],
            icon: "book-open",
            order: 40,
            onPress(at: PastedAt) {
              probe.citeCalls.push({
                path: at.path,
                isAlone: at.isAlone,
                from: at.from,
                to: at.to,
                text: at.text,
              });
              at.replace("[@cite-23]");
            },
          }];
        },
      });

      const endStandIn = ui.standIns?.({
        where: "line",
        of(link) {
          if (link.title !== "card") return null;
          return {
            key: link.to,
            height: 88,
            draw(place) {
              return () => createElement(
                "div",
                {
                  className: "orbit-sample-card",
                  "data-key": link.to,
                  "data-edited": String(place.isEdited.value),
                  style: {
                    width: "420px",
                    maxWidth: "100%",
                    height: "88px",
                    boxSizing: "border-box",
                    padding: "10px 14px",
                    border: "1px solid var(--background-modifier-border)",
                    borderRadius: "8px",
                    background: "var(--background-secondary)",
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "center",
                    gap: "4px",
                  },
                },
                createElement("div", { style: { fontWeight: "600" } }, link.label ?? link.to),
                createElement("div", { style: { fontSize: "12px", color: "var(--text-muted)" } }, link.to),
              );
            },
          };
        },
      });

      ctx.defer(() => {
        endCard();
        endCite?.();
        endStandIn?.end();
      });

      return {};
    }),
  }),
}];
