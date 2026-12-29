import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"host.atomic-write","zh":"串行且原子替换文件","en":"Serialize and atomically replace files","what":"Queue writes to the same file and replace files atomically so concurrent readers never see half-written content.","level":"advanced"},
  {"id":"host.cli-request","zh":"命令行发起操作请求","en":"Send a request from the command line","what":"Verify the target vault path and staged request copy, run a local JSON operation request up to 1 MiB and write the reply atomically.","level":"advanced"},
  {"id":"host.offline-default","zh":"默认离线并按需启用联网","en":"Keep network and process access optional","what":"Keep network requests and child processes disabled by default until a person enables a feature that requires them, except usage data (telemetry), which is on by default once the first page with its switch has been shown and takes effect immediately when turned off.","level":"advanced"},
  {"id":"host.safe-fetch","zh":"检查公开网页的访问地址","en":"Check public web addresses","what":"Fetch public HTTPS pages and pictures without credentials. On desktop, verify every address and redirect; on a phone, require a fresh press for each URL and report checks the host cannot perform.","solo":"changed: require explicit opt-in before fetching remote links","level":"advanced"},
  {"id":"host.safe-path","zh":"校验仓库路径边界","en":"Keep file access inside the vault","what":"Verify every vault-relative and physical path against traversal, symlinks outside the vault and protected folders before reading or writing.","level":"advanced"},
  {"id":"host.unknown-outcome","zh":"写入结果未知时阻止盲目重试","en":"Warn before retrying an unknown write","what":"Warn callers not to blindly repeat a timed-out write and defer cleanup so a late reply can still be collected.","level":"advanced"},
  {"id":"host.uri-open","zh":"从链接打开 Orbit 条目","en":"Open Orbit items from a link","what":"Open tasks, decisions, choices, reviews and panels in the matching vault from obsidian://orbit and legacy obsidian://orbit-board links.","solo":"changed: omit team-only member targets"},
] as const satisfies readonly Feature<"host">[];
