import { plane, state, type Example } from "../../../../src/ui/index.ts";

type Card = { readonly id: string; readonly title: string };
const sample: readonly Card[] = [
  { id: "a", title: "Draft outline" },
  { id: "b", title: "Review draft" },
];

export const examples: readonly Example[] = [
  {
    name: ["自由摆放画布", "Free arrangement plane"],
    shows: ["rest"],
    draw: () => {
      const chosen = state<string | null>("a");
      const positions = new Map([["a", { x: 24, y: 24 }], ["b", { x: 304, y: 24 }]]);
      return plane({
        place: "plane",
        label: ["任务", "Tasks"],
        rows: sample,
        facts: [],
        id: r => r.id,
        name: r => r.title,
        empty: ["暂无任务", "No tasks"],
        positions,
        lines: [{ from: "a", to: "b", kind: "blocks" }],
        chosen,
        onMove: () => {},
        onTidyPreview: () => positions,
        onTidyCommit: () => {},
      });
    },
  },
];
