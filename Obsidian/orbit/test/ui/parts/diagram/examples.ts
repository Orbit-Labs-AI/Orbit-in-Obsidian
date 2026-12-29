import { createElement } from "preact";
import type { Example } from "../../../../src/ui/parts/../../../src/ui/component.ts";
import { Diagram } from "../../../../src/ui/parts/diagram/diagram.ts";

const syncSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 560 150" font-family="var(--font-text)" font-size="13">
  <defs><marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="var(--orbit-soft)"/></marker></defs>
  <rect x="16" y="42" width="136" height="58" rx="6" fill="var(--orbit-ground)" stroke="var(--orbit-ink)" stroke-width="1.5"/>
  <text x="84" y="67" text-anchor="middle" fill="var(--orbit-ink)" font-weight="600">本地笔记</text>
  <text x="84" y="86" text-anchor="middle" fill="var(--orbit-soft)" font-size="11">Local note</text>
  <line x1="152" y1="71" x2="210" y2="71" stroke="var(--orbit-soft)" stroke-width="1.5" marker-end="url(#arrow)"/>
  <rect x="212" y="42" width="136" height="58" rx="6" fill="var(--orbit-ground)" stroke="var(--orbit-here)" stroke-width="1.8"/>
  <text x="280" y="67" text-anchor="middle" fill="var(--orbit-here)" font-weight="600">同步层</text>
  <text x="280" y="86" text-anchor="middle" fill="var(--orbit-soft)" font-size="11">Sync / Git</text>
  <line x1="348" y1="71" x2="406" y2="71" stroke="var(--orbit-soft)" stroke-width="1.5" marker-end="url(#arrow)"/>
  <rect x="408" y="42" width="136" height="58" rx="6" fill="var(--orbit-ground)" stroke="var(--orbit-ai)" stroke-width="1.5"/>
  <text x="476" y="67" text-anchor="middle" fill="var(--orbit-ai)" font-weight="600">另一台设备</text>
  <text x="476" y="86" text-anchor="middle" fill="var(--orbit-soft)" font-size="11">Second device</text>
</svg>`;

const syncSource = `flowchart LR
  A[本地笔记 / Local note] --> B[同步层 / Sync]
  B --> C[另一台设备 / Second device]`;

const noop = () => {};

export const examples: readonly Example[] = [
  {
    name: ["随主题同步的内联示意图", "Theme-synchronized inline diagram"],
    shows: ["rest"],
    draw: () => createElement(Diagram, {
      title: ["笔记经同步层送达另一台设备", "Notes travel through the sync layer to a second device"],
      svg: syncSvg,
      source: syncSource,
      onEdit: noop,
    }),
  },
  {
    name: ["点开全屏缩放与平移弹窗", "Open full-view pan and zoom dialog"],
    shows: ["full"],
    draw: () => createElement(Diagram, {
      title: ["全屏查看双设备同步流程", "Full-view two-device sync flow"],
      svg: syncSvg,
      source: syncSource,
    }),
  },
  {
    name: ["源码语法错误与定位行号", "Source syntax error with line number"],
    shows: ["error"],
    draw: () => createElement(Diagram, {
      title: ["审批流程图", "Approval flow diagram"],
      source: "flowchart TD\n  A[草稿] --> B{审阅}\n  B -->|通过| C[发布]\n  B ==>|缺箭头",
      error: { line: 4, message: ["第 4 行缺少目标节点名称。", "Missing target node name on line 4."] },
      onEdit: noop,
    }),
  },
  {
    name: ["空白与加载状态", "Empty and loading states"],
    shows: ["empty", "loading"],
    draw: () => createElement("div", { class: "orbit" },
      createElement(Diagram, { title: ["尚未填写的示意图", "Untitled empty diagram"], onEdit: noop }),
      createElement(Diagram, { title: ["正在绘制架构图", "Rendering architecture diagram"], loading: true, height: 120 })),
  },
  {
    name: ["用于导出的静态示意图", "Frozen diagram for export"],
    shows: ["frozen"],
    draw: () => createElement(Diagram, {
      title: ["双设备同步流程快照", "Two-device sync flow snapshot"],
      svg: syncSvg,
      frozen: true,
    }),
  },
];
