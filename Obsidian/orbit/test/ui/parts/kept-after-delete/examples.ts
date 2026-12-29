import { createElement } from "preact";
import type { Example } from "../../../../src/ui/component.ts";
import { KeptAfterDelete } from "../../../../src/ui/parts/kept-after-delete/kept-after-delete.ts";

const nothing = () => {};

export const examples: readonly Example[] = [
  {
    name: ["另一台设备删过，后来又有了修改", "Deleted on another device, kept because of a later change"],
    shows: ["rest"],
    draw: () => createElement(KeptAfterDelete, {
      who: ["我（另一台设备）", "Me, on another device"],
      at: "2026-12-29T11:40:00Z",
      onDelete: nothing,
    }),
  },
  {
    name: ["只读时只说明原因，不给删除入口", "Read-only states the reason quietly without Delete"],
    shows: ["readOnly"],
    draw: () => createElement(KeptAfterDelete, {
      who: ["Lin", "Lin"],
      at: "2026-12-29T11:40:00Z",
    }),
  },
];
