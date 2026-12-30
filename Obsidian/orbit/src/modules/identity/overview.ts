import { foundTeam, foundTeamDialog } from "../../contracts/guard-team.ts";
import { devices, identityChanged, known, page, workspacePart } from "../../contracts/identity.ts";
import type { IdentityReads } from "../../contracts/identity.ts";
import type { Line, Name, Stay } from "../../kernel/index.ts";
import { asWritten, fill, pair, type Words } from "../../ui/index.ts";
import { pending, type Unanswered } from "./status.ts";
import { deviceLabel, W } from "./words.ts";

const named = ([zh, en]: Words): Name => ({ zh, en });

/** Said once: a vault that becomes another kind of workspace starts Orbit anew. */
export const drawWorkspace = ({ workspace: { kind, name }, deviceKind }: Pick<Stay, "workspace" | "deviceKind">, show: (lines: readonly Line[]) => void) =>
  show([{ kind: "state", id: workspacePart.id, tone: "good", ...kind === "team"
    ? { name: { zh: `团队空间：${name}`, en: `Team workspace: ${name}` }, says: named(fill(W.teamWorkspace, { name })) }
    : deviceKind === "computer"
      ? { name: { zh: "个人空间", en: "Personal workspace" }, says: named(W.personalWorkspace), act: { opens: foundTeamDialog, name: named(pair(foundTeam.name)) } }
      : { name: { zh: "个人空间", en: "Personal workspace" }, says: named(W.personalWorkspaceHere) } }]);

export function drawOverview(reads: IdentityReads, unanswered: Unanswered) {
  return (stay: Stay, show: (lines: readonly Line[]) => void) => {
    const render = () => {
      const info = reads.here(), asks = pending(info, unanswered), held = reads.unconfirmed?.().length ?? 0;
      show([
        ...asks ? [{ kind: "todo", id: "identity.pending", says: named(asks), act: { opens: page, name: named(W.review) } } as const] : [],
        {
          kind: "row",
          id: "identity.open-page",
          name: { zh: "名称与核对", en: "Names and device checks" },
          what: { zh: "修改名称，核对或移除设备，设置各个 Agent 是否接受其他设备的请求。", en: "Changes names, checks or removes devices, and sets whether each agent answers other devices." },
          control: { words: { zh: "管理", en: "Manage" }, act: { opens: page, name: named(W.openPage) } },
        },
        { kind: "section", id: "identity.here", name: { zh: "设备与 Agent", en: "Device and agents" } },
        { kind: "item", id: "identity.this", name: named(deviceLabel(info.name, W.thisDevice)), beside: named(info.waiting > 0 ? fill(W.statusWaitingMany, { n: info.waiting }) : held > 0 ? fill(W.unconfirmedCount, { n: held }) : W.thisDevice) },
        ...info.agents.map(agent => ({
          kind: "item",
          id: `identity.agent.${agent.id}`,
          name: named(asWritten(agent.name)),
          beside: info.key && agent.answers ? named(W.agentOn) : { zh: "这台设备上的 Agent", en: "Agent on this device" },
        } as const)),
      ]);
    };
    render();
    stay.on(identityChanged, render);
    stay.live(known, {}, render);
    stay.live(devices, {}, render);
  };
}
