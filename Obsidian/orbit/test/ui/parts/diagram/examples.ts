import { createElement } from "preact";
import type { Example } from "../../../../src/ui/component.ts";
import { Diagram } from "../../../../src/ui/parts/diagram/diagram.ts";

const syncSvg = `<svg xmlns="http://www.w3.org/2000/svg" id="m-sync" viewBox="0 0 560 150" font-family="var(--font-text)" font-size="13">
  <style>#m-sync .nodeLabel { color: var(--orbit-ink); font-size: 13px; line-height: 1.35; text-align: center; } #m-sync .edgeLabel { color: var(--orbit-soft); font-size: 12px; }</style>
  <defs><marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="var(--orbit-soft)"/></marker></defs>
  <g class="node" transform="translate(16, 40)">
    <rect width="136" height="62" rx="6" fill="var(--orbit-ground)" stroke="var(--orbit-ink)" stroke-width="1.5"/>
    <foreignObject x="8" y="10" width="120" height="44"><div xmlns="http://www.w3.org/1999/xhtml"><span class="nodeLabel"><p>本地笔记<br>Local note</p></span></div></foreignObject>
  </g>
  <line x1="152" y1="71" x2="210" y2="71" stroke="var(--orbit-soft)" stroke-width="1.5" marker-end="url(#arrow)"/>
  <g class="node" transform="translate(212, 40)">
    <rect width="136" height="62" rx="6" fill="var(--orbit-ground)" stroke="var(--orbit-here)" stroke-width="1.8"/>
    <foreignObject x="8" y="10" width="120" height="44"><div xmlns="http://www.w3.org/1999/xhtml"><span class="nodeLabel"><p>审阅并同步<br>Review &amp; sync</p></span></div></foreignObject>
  </g>
  <line x1="348" y1="71" x2="406" y2="71" stroke="var(--orbit-soft)" stroke-width="1.5" marker-end="url(#arrow)"/>
  <g class="node" transform="translate(408, 40)">
    <rect width="136" height="62" rx="6" fill="var(--orbit-ground)" stroke="var(--orbit-ai)" stroke-width="1.5"/>
    <foreignObject x="8" y="10" width="120" height="44"><div xmlns="http://www.w3.org/1999/xhtml"><span class="nodeLabel"><p>发布<br>到团队</p></span></div></foreignObject>
  </g>
</svg>`;

const syncSource = `flowchart LR
  A[本地笔记<br>Local note] --> B{审阅并同步<br>Review & sync}
  B -->|通过| C[发布<br>到团队]`;

const noop = () => {};

export const examples: readonly Example[] = [
  {
    name: ["随主题同步的 Mermaid 流程图", "Theme-synchronized Mermaid flowchart"],
    shows: ["rest"],
    draw: () => createElement(Diagram, {
      title: ["笔记经审阅后发布到团队", "Notes go through review before reaching the team"],
      svg: syncSvg,
      source: syncSource,
      onEdit: noop,
    }),
  },
  {
    name: ["点开全屏缩放与平移弹窗", "Open full-view pan and zoom dialog"],
    shows: ["full"],
    draw: () => createElement(Diagram, {
      title: ["全屏查看发布流程", "Full-view publish flow"],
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
      title: ["发布流程快照", "Publish flow snapshot"],
      svg: syncSvg,
      frozen: true,
    }),
  },
];
