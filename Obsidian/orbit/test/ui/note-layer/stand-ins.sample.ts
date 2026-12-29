import { command, contract, implement, operation, shape, text, way, whole, type Module } from "../../../src/kernel/index.ts";
import { createElement } from "preact";
import { screens } from "../../../src/ui/host.ts";

const inspectLink = operation({
  id: "standin.inspect",
  feature: "card.show",
  does: "read",
  agent: "never",
  name: { zh: "检查这一行链接", en: "Inspect this link line" },
  what: { zh: "测试 needs: link 传递路径和行号。", en: "Test needs: link handing path and line." },
  input: shape({ path: text(500), line: whole(1, 100_000) }),
});

const of = contract({
  id: "standin-sample",
  name: { zh: "替换卡片样例", en: "Stand-in sample" },
  operations: { inspectLink },
  gives: [
    command(inspectLink, { needs: "link", icon: "link" }),
    way("menu", inspectLink, { at: "editor", needs: "link", group: "change", icon: "link" }),
  ],
});

interface ProbeState {
  ofCalls: number;
  drawCalls: number;
  measured: { key: string; height: number; width: number }[];
  inspected: { path: string; line: number }[];
  lastLine(): number | null;
}

const heights = new Map<string, number>();

export const modules: readonly Module[] = [{
  of,
  load: async () => ({
    default: implement(of, ctx => {
      const ui = ctx.use(screens);
      let latestPlace: { line(): number | null } | null = null;
      const probe: ProbeState = {
        ofCalls: 0,
        drawCalls: 0,
        measured: [],
        inspected: [],
        lastLine: () => latestPlace?.line() ?? null,
      };
      (globalThis as unknown as { orbitStandInProbe?: ProbeState; orbitScreens?: typeof ui }).orbitStandInProbe = probe;
      (globalThis as unknown as { orbitScreens?: typeof ui }).orbitScreens = ui;

      const handle = ui.standIns?.({
        where: "line",
        of(link) {
          probe.ofCalls += 1;
          if (link.title !== "card") return null;
          const key = link.to;
          return {
            key,
            height: heights.get(key) ?? 120,
            measured(height, width) {
              heights.set(key, height);
              probe.measured.push({ key, height, width });
            },
            draw(place) {
              probe.drawCalls += 1;
              latestPlace = place;
              return () => createElement(
                "div",
                {
                  className: "orbit-sample-card",
                  "data-key": key,
                  "data-edited": String(place.isEdited.value),
                  style: {
                    width: "420px",
                    maxWidth: "100%",
                    height: "120px",
                    boxSizing: "border-box",
                    padding: "12px 14px",
                    border: "1px solid var(--background-modifier-border)",
                    borderRadius: "8px",
                    background: "var(--background-secondary)",
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "space-between",
                  },
                },
                createElement("div", { style: { fontWeight: "600" } }, link.label ?? link.to),
                createElement("div", { style: { fontSize: "12px", color: "var(--text-muted)" } }, `${link.to} · line ${place.line() ?? "?"}`),
                createElement("button", { type: "button", className: "orbit-sample-card-btn", onClick: () => {} }, "Card action"),
              );
            },
          };
        },
      });
      ctx.defer(() => { handle?.end(); });

      return {
        operations: {
          inspectLink(input) {
            probe.inspected.push(input);
          },
        },
      };
    }),
  }),
}];
