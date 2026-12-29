import type { Here } from "../../contracts/component.ts";
import { ActionRow, Button, h, menu, Native, type Child, type Life, type Line } from "../../ui/index.ts";

export interface BlockMenuProps {
  readonly here: Here;
  readonly placeKey: string;
  readonly onToText?: (event: Event) => Promise<void>;
}

export function blockMenuLines(onToText?: (event: Event) => Promise<void>): readonly Line[] {
  if (!onToText) return [];
  return [{
    id: "component.to-text",
    icon: "file-text",
    label: ["转成文字", "Turn into text"],
    onPress: ({ event }) => { void onToText(event); },
  }];
}

export function drawBlockMenu({ placeKey, onToText }: BlockMenuProps): Child {
  const lines = blockMenuLines(onToText);
  if (!lines.length) return null;
  const open = menu(() => blockMenuLines(onToText), { label: ["交互块操作", "Block actions"] });
  return h(ActionRow, {
    key: `menu-row:${placeKey}`,
    label: ["交互块操作", "Block actions"],
    end: h(Button, {
      key: `menu-btn:${placeKey}`,
      tone: "quiet",
      icon: "ellipsis",
      label: ["更多操作", "Block actions"],
      onPress: open,
    }),
  }, h(Native, {
    key: `menu-ctx:${placeKey}`,
    mount(host: HTMLElement, life: Life) {
      const row = host.closest<HTMLElement>(".orbit-action-row");
      if (row) row.setAttribute("data-orbit-block-menu", "true");
      const root = host.closest<HTMLElement>(".orbit-root");
      if (!root) return;
      life.on(root, "contextmenu", event => {
        const target = event.target as HTMLElement | null;
        if (target?.closest("input, textarea, [contenteditable='true']")) return;
        const trigger = row?.querySelector<HTMLElement>("button");
        if (!trigger) return;
        event.preventDefault();
        trigger.click();
      });
    },
  }));
}
