import { devices, identityChanged, known, page } from "../../contracts/identity.ts";
import type { IdentityReads } from "../../contracts/identity.ts";
import type { Line, Stay } from "../../kernel/index.ts";

export function drawOverview(reads: IdentityReads) {
  return (stay: Stay, show: (lines: readonly Line[]) => void) => {
    const render = () => {
      const info = reads.here();
      const lines: Line[] = [];
      if (info.stoppedBy.length > 0) {
        lines.push({
          kind: "todo",
          id: "identity.stopped",
          says: {
            zh: `${info.stoppedBy.join("、")} 说这台 ${info.name} 已不再是你的，它暂时不接受其他设备的请求。`,
            en: `${info.stoppedBy.join(", ")} says this ${info.name} is no longer yours, so remote requests are paused.`,
          },
          act: { opens: page, name: { zh: "查看与处理", en: "Review" } },
        });
      } else if (info.restoredConflict) {
        lines.push({
          kind: "todo",
          id: "identity.conflict",
          says: {
            zh: "检测到本机备份早于仓库中的签名记录，请确认这台设备。",
            en: "Local records were older than the signed record in the vault. Confirm this device.",
          },
          act: { opens: page, name: { zh: "确认设备", en: "Confirm device" } },
        });
      } else if (info.waiting > 0) {
        lines.push({
          kind: "todo",
          id: "identity.waiting",
          says: {
            zh: `有 ${info.waiting} 台设备正在等你确认。`,
            en: `${info.waiting} device(s) waiting for your answer.`,
          },
          act: { opens: page, name: { zh: "去确认", en: "Review devices" } },
        });
      }
      lines.push({
        kind: "item",
        id: "identity.this",
        icon: "laptop",
        name: { zh: info.name, en: info.name },
        beside: info.code
          ? { zh: `这台设备 · 核对码 ${info.code}`, en: `This device · Code ${info.code}` }
          : { zh: "这台设备 · 无法签名", en: "This device · Cannot sign" },
        opens: { opens: page, name: { zh: "管理身份与设备", en: "Manage identity and devices" } },
      });
      for (const agent of info.agents) {
        lines.push({
          kind: "item",
          id: `identity.agent.${agent.id}`,
          icon: "sparkles",
          name: { zh: agent.name, en: agent.name },
          beside: agent.answers && info.key
            ? { zh: "接受其他设备的请求", en: "Answers other devices here" }
            : { zh: "仅在这台设备上使用", en: "Local to this device only" },
          opens: { opens: page, name: { zh: "设置 Agent", en: "Manage agents" } },
        });
      }
      lines.push({
        kind: "act",
        id: "identity.open-page",
        act: { opens: page, name: { zh: "打开身份与设备", en: "Open Identity and devices" } },
      });
      show(lines);
    };
    render();
    stay.on(identityChanged, render);
    stay.live(known, {}, render);
    stay.live(devices, {}, render);
  };
}
