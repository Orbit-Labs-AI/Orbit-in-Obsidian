import { createElement } from "preact";
import { state, type Example } from "../../component.ts";
import { Segmented } from "../segmented/segmented.ts";
import { TextField } from "../text-field/text-field.ts";
import { Wizard } from "./wizard.ts";

const nothing = () => {};
const format = state("pdf");
const coverTitle = state("候鸟手册 2026");
const badTitle = state("");
const activeStep = state(1);
const errorStep = state(0);
const busyStep = state(1);
const narrowStep = state(0);

export const examples: readonly Example[] = [
  {
    name: ["导出向导第 2 步：已完成步骤可点回，底部按钮常驻", "Export wizard step 2 with clickable step 1 and pinned footer"],
    shows: ["step"],
    draw: () => createElement(Wizard, {
      label: ["导出手册", "Export guide"],
      step: activeStep,
      finishLabel: ["导出 PDF", "Export PDF"],
      onCancel: nothing,
      onFinish: nothing,
      steps: [
        {
          id: "format",
          title: ["选择格式", "Format"],
          summary: ["确定导出的文件类型。", "Choose the output file format."],
          draw: () => createElement(Segmented, {
            label: ["格式", "Format"],
            value: format,
            along: "column",
            options: [
              { id: "pdf", label: ["PDF（打印与分发）", "PDF (print and share)"] },
              { id: "docx", label: ["Word 文档", "Word document"] },
              { id: "md", label: ["独立 Markdown", "Standalone Markdown"] },
            ],
          }),
        },
        {
          id: "cover",
          title: ["封面与目录", "Cover & contents"],
          summary: ["填写导出文件的标题，未填时使用笔记原名。", "Set the exported document title."],
          optional: true,
          draw: () => createElement(TextField, { label: ["文档标题", "Document title"], value: coverTitle }),
        },
      ],
    }),
  },
  {
    name: ["当前步骤校验未通过时就地提示", "Inline step validation error"],
    shows: ["error"],
    draw: () => createElement(Wizard, {
      label: ["绑定仓库", "Bind repository"],
      step: errorStep,
      onCancel: nothing,
      onFinish: nothing,
      steps: [
        {
          id: "repo",
          title: ["选择目标仓库", "Target repository"],
          validate: () => badTitle.peek().trim() ? null : ["请先填写 GitHub 仓库地址。", "Enter a GitHub repository address first."] as const,
          draw: () => createElement(TextField, { label: ["仓库地址", "Repository"], value: badTitle, problem: ["请先填写 GitHub 仓库地址。", "Enter a GitHub repository address first."] }),
        },
        {
          id: "done",
          title: ["确认同步范围", "Confirm scope"],
          draw: () => createElement("p", { class: "orbit" }, "projects/Website relaunch.md"),
        },
      ],
    }),
  },
  {
    name: ["最后一步正在提交", "Final step committing cleanly"],
    shows: ["busy"],
    press: true,
    draw: () => createElement(Wizard, {
      label: ["应用同步配置", "Apply sync setup"],
      step: busyStep,
      finishLabel: ["开始同步", "Start sync"],
      onFinish: () => new Promise(() => {}),
      steps: [
        { id: "s1", title: ["方式", "Method"], draw: () => createElement("p", { class: "orbit" }, "Obsidian Sync") },
        { id: "s2", title: ["确认", "Confirm"], draw: () => createElement("p", { class: "orbit" }, "已检查本机配置，可以立即启用。") },
      ],
    }),
  },
  {
    name: ["360 px 窄屏简洁步进与底部按钮", "Narrow 360 px compact step header and pinned footer"],
    shows: ["narrow"],
    draw: () => createElement("div", { class: "orbit", style: { inlineSize: "min(360px, 100%)", maxInlineSize: "360px" } },
      createElement(Wizard, {
        label: ["导出向导", "Export wizard"],
        step: narrowStep,
        onCancel: nothing,
        onFinish: nothing,
        steps: [
          {
            id: "fmt",
            title: ["选择格式", "Format"],
            draw: () => createElement(Segmented, {
              label: ["格式", "Format"],
              value: format,
              along: "column",
              options: [
                { id: "pdf", label: ["PDF", "PDF"] },
                { id: "docx", label: ["Word", "Word"] },
              ],
            }),
          },
          { id: "go", title: ["导出", "Export"], draw: () => createElement("p", { class: "orbit" }, "准备就绪。") },
        ],
      })),
  },
];
