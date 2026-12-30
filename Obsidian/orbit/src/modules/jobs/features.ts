import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"jobs.contain-failures","code":"src/kernel/work.ts#Work.watch","zh":"隔离后台回调故障","en":"Contain scheduled callback failures","what":"Report failed background or frame callbacks without stopping unrelated scheduled work. Ignore alarm startup cancelled by switching a module off.","level":"advanced","platforms":"all"},
  {"id":"jobs.frame-batch","code":"src/kernel/work.ts#Work.frame","zh":"合并同帧重绘并分片让步","en":"Batch frame redraws and yield long work","what":"Coalesce keyed redraws per animation frame, separate reads from writes and yield long slices so typing stays responsive.","level":"advanced","platforms":"all"},
  {"id":"jobs.git-budget","code":"src/platform/desktop/processes.ts#createDesktopProcesses","zh":"限制 Git 并发额度","en":"Limit concurrent Git jobs","what":"Bound concurrent background and startup Git processes within a shared queue whose slots callers can release or cancel.","solo":"changed: active only when Git sync, backup or history is enabled","level":"advanced","platforms":{"mobile":"no: Git child processes run only on desktop; mobile vaults sync via Obsidian Sync or shared folders"},"platformsZh":{"mobile":"Git 子进程只在桌面端运行；移动端仓库通过 Obsidian Sync 或共享文件夹同步"}},
  {"id":"jobs.visible-work","code":"src/ui/shell/visibility.ts#whenTabVisible","zh":"按标签页可见性安排后台工作","en":"Defer work for hidden tabs","what":"Delay rendering until a tab is visible and reattach work when a tab moves between windows.","level":"advanced","platforms":"all"},
] as const satisfies readonly Feature<"jobs">[];
