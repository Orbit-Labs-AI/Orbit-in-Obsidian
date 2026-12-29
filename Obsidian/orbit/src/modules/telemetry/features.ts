import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"telemetry.community-build","zh":"社区版不含使用数据","en":"Leave usage data out of the community build","what":"Build the package for the community directory, and every build that does not ask for it, without any code, setting or address of usage data. Ship the receiver’s build description and source map separately only when requested.","level":"advanced"},
  {"id":"telemetry.send","zh":"自动发送使用数据","en":"Send usage data by itself","what":"Count on this device how often each operation is used, how long it takes and which errors occur, and send the counts of each finished day in the background once the first page has shown the switch; switching it off stops it at once and clears what was not sent. Read the vault size class from the host index without scanning files. Keep each receipt and the counts it acknowledges in one device write."},
  {"id":"telemetry.sent","zh":"查看发送过的使用数据","en":"See what usage data was sent","what":"Show word for word each message that was sent in the last 30 days, each that waits and the counts of today. Open a day to read its summary and copy the exact bytes."},
] as const satisfies readonly Feature<"telemetry">[];
