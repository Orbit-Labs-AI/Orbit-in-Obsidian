import { createElement } from "preact";
import type { Example } from "../../../../src/ui/component.ts";
import { FailedState } from "../../../../src/ui/parts/failed-state/failed-state.ts";

const nothing = () => {};

export const examples: readonly Example[] = [
  {
    name: ["读取任务页失败", "Could not read a task page"],
    shows: ["page"],
    draw: () => createElement(FailedState, {
      cause: ["无法读取《数据/环志记录规范 v2.md》第 41 行的任务块，其余页面的任务已正常显示。", "Could not read the task block at line 41 of Data/Banding rules v2.md; tasks on other pages are still shown."],
      retry: { label: ["重新读取", "Retry"], onPress: nothing },
      exits: [{ label: ["打开第 41 行", "Open line 41"], icon: "file-text", onPress: nothing }],
      details: {
        code: "ORBIT_BLOCK_PARSE",
        module: "task",
        at: "2026-12-29T00:21:08+08:00",
        raw: "数据/环志记录规范 v2.md:41: expected closing fence for task record",
      },
    }),
  },
  {
    name: ["设备离线，无法连接 GitHub", "Offline warning while contacting GitHub"],
    shows: ["warn"],
    draw: () => createElement(FailedState, {
      tone: "warn",
      live: "alert",
      cause: ["无法连接 GitHub，这台设备目前处于离线状态。你写下的改动都安全留在本地。", "Could not reach GitHub — this device appears offline. Your edits stay safely on this device."],
      retry: { label: ["重试连接", "Retry"], onPress: nothing },
      exits: [{ label: ["继续离线工作", "Work offline"], onPress: nothing }],
    }),
  },
  {
    name: ["单个交互块出错，不影响周围正文", "Inline failure inside one block"],
    shows: ["inline"],
    draw: () => createElement(FailedState, {
      density: "inline",
      cause: ["这个交互块缺少必需的操作名称，暂时无法显示。", "This interactive block is missing a declared operation and cannot render."],
      retry: { label: ["编辑源码", "Edit source"], icon: "pencil", onPress: nothing },
      details: {
        code: "ORBIT_SCHEMA_FIELD",
        module: "genui",
        raw: "line 4: operation 'task.unknown' is not declared",
      },
    }),
  },
  {
    name: ["展开技术详情以便复制报告", "Technical details expanded for bug reports"],
    shows: ["details"],
    draw: () => createElement(FailedState, {
      cause: ["登录凭证已过期，请重新登录以继续同步。", "Your session expired. Sign in again to keep syncing."],
      retry: { label: ["重新登录", "Sign in"], icon: "user", onPress: nothing },
      detailsOpen: true,
      details: {
        code: "AUTH_TOKEN_EXPIRED",
        module: "auth",
        at: "2026-12-29T00:18:42+08:00",
        raw: "GitHub OAuth token expired for account tidewing; local uncommitted changes preserved.",
      },
    }),
  },
  {
    name: ["点击重试后进入忙碌状态", "Retrying keeps context and locks double-presses"],
    shows: ["retrying"],
    press: true,
    draw: () => createElement(FailedState, {
      cause: ["未能拉取远程更新。", "Could not pull remote changes."],
      retry: { label: ["重试", "Retry"], onPress: () => new Promise(() => {}) },
    }),
  },
];
