import { dialog, maybe, one, operation, service, settingsPart, shape, text, type Of, type Stop } from "../kernel/index.ts";
import { clipboard, net } from "./services.ts";

export const buildFiles = ["styles.css", "manifest.json", "main.js"] as const;
export type BuildFile = typeof buildFiles[number];
export interface Release {
  readonly version: string;
  readonly minAppVersion: string;
  readonly files: Readonly<Record<BuildFile, { readonly size: number; readonly sha256: string }>>;
}
export const releaseRoot = "https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/releases";
export const versionPattern = /^0\.1\.(0|[1-9]\d{0,8})(?:-dev\.([1-9]\d{0,8}))?$/;
export function newer(version: string, than: string): boolean {
  const a = versionPattern.exec(version), b = versionPattern.exec(than);
  return !!a && !!b && (Number(a[1]) > Number(b[1]) || a[1] === b[1] && Number(a[2] ?? Infinity) > Number(b[2] ?? Infinity));
}

const waitingFor = one({
  work: { zh: "正在完成本机操作。", en: "Finishing work on this device." },
  draft: { zh: "正在保存未发送的文字。", en: "Saving unsent text." },
  export: { zh: "正在导出文件。", en: "Finishing an export." },
  answer: { zh: "正在等智能体答复。", en: "Waiting for the agent to finish answering." },
  tour: { zh: "导览结束后再重启。", en: "Waiting for the tour to finish." },
  recording: { zh: "正在保存当前可用版本。", en: "Keeping the current working build." },
});
export type WaitingFor = Of<typeof waitingFor>;

export interface BuildHost {
  readonly version: string;
  rollback(): "restored" | "failed" | undefined;
  hash(text: string): Promise<string>;
  installed(): Promise<string>;
  accepts(minimum: string): boolean;
  verify(release: Release, signal: AbortSignal): Promise<void>;
  changed(run: () => void): Stop;
  blocked(): WaitingFor | undefined;
  idle(run: () => void): Stop;
  save(): Promise<void>;
  restart(): boolean;
  open(which: "notes" | "guide", version: string): void;
}

const delivery = "system.verified-build-delivery", reload = "system.deferred-reload", news = "system.release-announcements";
export const builds = service<BuildHost>("system.builds", {
  zh: "无法在这台设备上检查版本。", en: "This device cannot check for updates.",
}, ["system"]);
export const buildPart = settingsPart({ id: "system.build", feature: news, name: { zh: "版本与更新", en: "Version and updates" }, icon: "package" });
export const buildDialog = dialog({ id: "system.version", name: buildPart.name, icon: buildPart.icon, feature: news, size: "small" });

export const buildStatus = shape({
  phase: one({
    unchecked: { zh: "尚未核实。仅从官方发布页读取版本清单和校验值。", en: "Not checked yet. Only release details and checksums are fetched." },
    offline: { zh: "尚未核实，联网后可再试。", en: "Not checked yet. Try again when connected." },
    checking: { zh: "正在核对官方发布信息…", en: "Checking the official release…" },
    current: { zh: "本机文件与官方版本一致。", en: "The installed files match the official release." },
    available: { zh: "有新版本可用。", en: "A newer release is available." },
    ready: { zh: "已核实本机的新版本，可在空闲时重启。", en: "The new files are verified. Restart when idle." },
    waiting: { zh: "手头的工作完成后重启。", en: "Restarting when the work finishes." },
    paused: { zh: "已等了一分钟。可以继续等，或取消重启。", en: "A minute has passed. Keep waiting or cancel the restart." },
    restarting: { zh: "正在重启 Obsidian…", en: "Restarting Obsidian…" },
    incompatible: { zh: "请先更新 Obsidian。", en: "Update Obsidian first." },
    failed: { zh: "未能安全更新，仍使用当前版本。", en: "The update could not be applied safely. This version is still running." },
  }, { zh: "更新状态", en: "Update status" }),
  version: maybe(text(40)), reason: maybe(waitingFor),
});
export type BuildStatus = Of<typeof buildStatus>;

export const checkBuild = operation({
  id: "system.check-build", feature: delivery, does: "reach", agent: "may", uses: [builds, net],
  name: { zh: "检查更新", en: "Check for updates" },
  what: { zh: "只从 Orbit 官方发布页获取版本清单和校验值，核对本机文件。", en: "Check local files against metadata and checksums from official Orbit releases only." },
  says: (_, language) => language === "zh" ? "核对 Orbit 官方版本" : "Verify the official Orbit release",
  input: shape({}), output: buildStatus, example: { input: {} },
});
export const restartBuild = operation({
  id: "system.restart", feature: reload, does: "reach", agent: "never", uses: [builds],
  name: { zh: "空闲时重启", en: "Restart when idle" },
  what: { zh: "等正在进行的工作完成，保存标签页并再次核对文件后重启 Obsidian。", en: "Wait for work to finish, save the tabs and recheck the files before restarting Obsidian." },
  says: (_, language) => language === "zh" ? "空闲时重启 Obsidian" : "Restart Obsidian when idle",
  input: shape({ action: maybe(one("cancel")) }), example: { input: {} },
});
const releaseAction = (id: `system.${string}`, name: { en: string; zh: string }, copy = false) => operation({
  id, name, feature: news, does: "reach", agent: "may", uses: copy ? [clipboard] : [builds], ...copy && { stays: "here" as const },
  what: copy ? { zh: "复制已核实版本的更新说明，供智能体使用。", en: "Copy instructions for an agent to update to the verified version." }
    : { zh: "在浏览器中打开 Orbit 的官方页面。", en: "Open the official Orbit page in your browser." },
  says: (_, language) => name[language], input: shape({}), example: { input: {} },
});
export const copyUpdate = releaseAction("system.copy-update", { zh: "复制更新提示词", en: "Copy update prompt" }, true);
export const releaseNotes = releaseAction("system.release-notes", { zh: "版本说明", en: "Release notes" });
export const updateGuide = releaseAction("system.update-guide", { zh: "更新指南", en: "Update guide" });
export const buildContract = {
  operations: { checkBuild, copyUpdate, releaseNotes, restartBuild, updateGuide },
  gives: [buildPart, buildDialog],
} as const;
