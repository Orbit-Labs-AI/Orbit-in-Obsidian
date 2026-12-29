import { createElement } from "preact";
import type { Example } from "../../../../src/ui/component.ts";
import { Chip } from "../../../../src/ui/parts/chip/chip.ts";
import { sentence } from "../../../../src/ui/parts/sentence-pattern/sentence-pattern.ts";
import { Tooltip } from "../../../../src/ui/parts/tooltip/tooltip.ts";

export const examples: readonly Example[] = [
  { name: ["一个数是怎样得来的", "Where a number comes from"], shows: ["rest"], draw: () => sentence(["还要 {hours}，由 12 项任务的预计用时相加。", "{hours} to go, the estimates of 12 tasks added up."], {
    hours: createElement(Tooltip, { says: ["有 3 项任务还没有预计用时，没有算进来。", "3 tasks have no estimate yet and are not counted."] }, createElement(Chip, { label: ["约 46 小时", "about 46 hours"] })) }) },
  { name: ["两三行的说明", "Two or three lines"], shows: ["long"], draw: () =>
    createElement(Tooltip, { says: ["这台设备 3 天没有同步。别人在这段时间写的内容，要等下一次同步以后才会出现在这里；你写的内容已经存在本机。", "This device has not synced for 3 days. What others wrote meanwhile appears here after the next sync; what you wrote is safe on this device."] }, createElement(Chip, { label: ["上次同步：12月26日", "Last synced: 26 Dec"] })) },
];
