import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"events.changed-paths","code":"src/platform/services/files.ts#FileEventBatcher","zh":"按受影响路径分发修改","en":"Deliver narrowed path change events","what":"Batch vault, store, Git and settings changes and notify subscribers only for affected path prefixes.","solo":"changed: emit events only from enabled transports and local services","level":"advanced","platforms":"all"},
  {"id":"events.workspace-stream","code":"src/kernel/follow.ts#Follows","zh":"工作空间提交事件流","en":"Committed workspace event stream","what":"Deliver committed record, workspace, sync and readiness events to readers even across module reloads.","solo":"changed: deliver local record and readiness events without team status","level":"advanced","platforms":"all"},
] as const satisfies readonly Feature<"events">[];
