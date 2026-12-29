import { createElement } from "preact";
import { state, type Example } from "../../../../src/ui/component.ts";
import { Checkbox } from "../../../../src/ui/parts/checkbox/checkbox.ts";

const unchecked = state(false);
const checked = state(true);
const mixed = state(false);
const blocked = state(false);
const consent = state(false);
const long = state(true);
const row = state(false);
const used = [state(true), state(true), state(false)];

export const examples: readonly Example[] = [
  {
    name: ["未勾选", "Unchecked"],
    shows: ["unchecked"],
    draw: () => createElement(Checkbox, {
      label: ["同时归档附带的图片资源", "Also archive attached media files"],
      checked: unchecked,
    }),
  },
  {
    name: ["已勾选", "Checked"],
    shows: ["checked"],
    draw: () => createElement(Checkbox, {
      label: ["在目录视图中保留已完成任务", "Keep finished tasks in Contents view"],
      checked,
    }),
  },
  {
    name: ["几乎全勾上的列表", "A list in which nearly all are ticked"],
    shows: ["quiet"],
    draw: () => ([["决策", "Decisions"], ["评论", "Comments"], ["统计", "Statistics"]] as const).map((label, at) => createElement(Checkbox, { key: label[1], label, checked: used[at]!, tone: "quiet" })),
  },
  {
    name: ["部分选中", "Partially selected"],
    shows: ["mixed"],
    draw: () => createElement(Checkbox, {
      label: ["全选本组 6 项任务", "Select all 6 tasks in this group"],
      checked: mixed,
      mixed: !mixed.value,
    }),
  },
  {
    name: ["暂时不能勾选", "Disabled with reason"],
    shows: ["blocked"],
    draw: () => createElement(Checkbox, {
      label: ["同步到公共 GitHub 仓库", "Sync to public GitHub repository"],
      checked: blocked,
      blocked: ["当前目录包含私有笔记，先移除后再勾选。", "This folder contains private notes; remove them first."],
    }),
  },
  {
    name: ["必填确认有误", "Required consent invalid"],
    shows: ["wrong"],
    draw: () => createElement(Checkbox, {
      label: ["我已确认将永久移除旧版插件的本地缓存", "I confirm removing legacy plugin local caches permanently"],
      checked: consent,
      reserve: true,
      problem: consent.value ? undefined : ["请先勾选确认后再继续删除。", "Tick this confirmation before continuing."],
    }),
  },
  {
    name: ["长文字首行对齐", "Long text aligned to line 1"],
    shows: ["long"],
    draw: () => createElement(Checkbox, {
      label: ["归档这项任务并同步更新它的三项前置说明，同时在团队消息记录里保留本次操作的修改历史", "Archive this task, update its three prerequisite notes, and preserve this operation in the team change history"],
      note: ["仅影响当前项目，不会改动其他仓库中的引用。", "Affects only this project without altering references elsewhere."],
      checked: long,
    }),
  },
  {
    name: ["列表行选择框", "Row selection checkbox"],
    shows: ["row"],
    draw: () => createElement(Checkbox, {
      label: ["选择：向保护区申请 2026 年航拍底图", "Select: Request 2026 aerial map from the reserve"],
      checked: row,
      words: "hidden",
    }),
  },
];
