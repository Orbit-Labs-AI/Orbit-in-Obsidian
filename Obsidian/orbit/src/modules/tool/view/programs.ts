import { saveAs } from "../../../contracts/services.ts";
import {
  accesses, connectDialog, createAccess, deleteAccess, localDoor, saveSkill, skillTexts,
} from "../../../contracts/tool.ts";
import {
  Refusal, type Context, type Speaker, type Line, type Lines, type ModuleState, type Name, type Rec,
} from "../../../kernel/index.ts";
import { screens } from "../../../ui/index.ts";

export type Access = Rec<typeof accesses>;

const escDouble = (value: string): string => value.replace(/[\\"$`]/g, "\\$&");

export function buildProgramCommand(agent: string, url: string, secret: string): string | null {
  const safeSecret = escDouble(secret);
  switch (agent) {
    case "claude-code":
      return `claude mcp add --transport http orbit ${url} --header "Authorization: Bearer ${safeSecret}"`;
    case "codex":
      return `export ORBIT_MCP_TOKEN="${safeSecret}" && codex mcp add orbit --url ${url} --bearer-token-env-var ORBIT_MCP_TOKEN`;
    case "pi":
      return `pi mcp add orbit --url ${url} --header "Authorization=Bearer ${safeSecret}"`;
    default:
      return null;
  }
}

export function commandForProgram(
  agent: string,
  url: string,
  secret: string,
  serverLine?: string | null,
): string | null {
  const clean = serverLine?.trim();
  if (clean) return clean;
  return buildProgramCommand(agent, url, secret);
}

export function saveSkillHandler(context: Context) {
  return {
    async run(_input: Record<string, never>, turn: Speaker) {
      const language: "zh" | "en" = context.has(screens) ? context.use(screens).host.language.peek() : "zh";
      const content = context.use(skillTexts).orbit?.[language];
      if (!content?.trim()) throw new Refusal("off", skillTexts.missing);
      const bytes = new TextEncoder().encode(content);
      const path = await context.use(saveAs, turn).save("orbit.md", bytes);
      return { path: path ?? null };
    },
  };
}

const CONNECTED_PROGRAMS: Name = {
  zh: "连接后，Claude Code、Codex、Pi 等这台电脑上的程序可以读取非私密内容并直接执行可撤销的修改。每个程序可以单独断开。",
  en: "Once connected, Claude Code, Codex, Pi and other programs on this computer read what you can read except private things and make reversible changes with Undo. Each program can be disconnected on its own.",
};

const WAITING_CALL: Name = { zh: "等待首次连接", en: "Waiting for first call" };
const HOW_TO_CONNECT: Name = { zh: "连接方法", en: "How to connect" };
const DISCONNECT: Name = { zh: "断开", en: "Disconnect" };
const CONNECT_PROGRAM: Name = { zh: "连接程序", en: "Connect a program" };
const SAVE_INSTRUCTIONS: Name = { zh: "给外部 Agent 的说明", en: "Instructions for outside agents" };

function formatLastUsed(used: string): Name {
  const date = new Date(used);
  if (Number.isNaN(date.getTime())) {
    return { zh: `最近使用：${used}`, en: `Last used ${used}` };
  }
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const enMonth = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][date.getMonth()] ?? "";
  return {
    zh: `最近使用：${month}月${day}日 ${hh}:${mm}`,
    en: `Last used ${enMonth} ${day}, ${hh}:${mm}`,
  };
}

function hasAccessesCollection(parts: readonly ModuleState[]): boolean {
  return parts.some(({ of, state }) => state !== "off" && (of.collections ?? []).some(col => col.id === accesses.id));
}

function hasOperation(parts: readonly ModuleState[], id: string): boolean {
  return parts.some(({ of, state }) => state !== "off" && Object.values(of.operations ?? {}).some(op => op.id === id));
}

export function drawProgramsPart(context: Pick<Context, "has">): Lines {
  return (stay, show) => {
    let rows: readonly Access[] = [];
    let stopAccesses: (() => void) | null = null;
    let canCreate = false;
    let canDelete = false;
    let hasStore = false;

    const emit = () => {
      if (canCreate) {
        const mayCreate = stay.may(createAccess, { agent: "claude-code", name: "Claude Code" });
        if (!mayCreate.yes && mayCreate.code === "off") {
          const says = !context.has(localDoor) || mayCreate.says.en === "Unavailable here" ? localDoor.missing : mayCreate.says;
          show([{ kind: "row", id: "tool.programs.computer-only", name: CONNECT_PROGRAM, what: says }]);
          return;
        }
      }

      const lines: Line[] = [{
        kind: "row",
        id: "tool.programs.connect",
        name: CONNECT_PROGRAM,
        what: CONNECTED_PROGRAMS,
        control: { words: { zh: "连接", en: "Connect" }, act: { opens: connectDialog, input: {}, name: CONNECT_PROGRAM } },
      }];
      const sorted = [...rows].sort((a, b) => a.name.localeCompare(b.name) || a.access.localeCompare(b.access));
      for (const row of sorted) {
        lines.push({
          kind: "item",
          id: `tool.access.${row.access}`,
          name: { zh: row.name, en: row.name },
          beside: row.used ? formatLastUsed(row.used) : WAITING_CALL,
          ...(row.used ? {} : { waits: true as const }),
          acts: [
            { opens: connectDialog, input: { access: row.access }, icon: "terminal", name: HOW_TO_CONNECT },
            ...canDelete ? [{ by: deleteAccess, input: { access: row.access }, expect: row.$.revision, icon: "unplug", name: DISCONNECT }] : [],
          ],
        });
      }
      lines.push({
        kind: "row",
        id: "tool.programs.save-skill",
        name: SAVE_INSTRUCTIONS,
        what: saveSkill.what,
        control: { words: { zh: "保存", en: "Save" }, act: { by: saveSkill, input: {}, name: SAVE_INSTRUCTIONS } },
      });
      show(lines);
    };

    const syncAccesses = (nextHasStore: boolean) => {
      if (nextHasStore === hasStore) return;
      hasStore = nextHasStore;
      stopAccesses?.();
      stopAccesses = null;
      if (hasStore) {
        stopAccesses = stay.live(accesses, {}, next => {
          rows = next;
          emit();
        });
      } else {
        rows = [];
      }
    };

    let emitted = false;
    const stopModules = stay.modules((parts: readonly ModuleState[]) => {
      canCreate = hasOperation(parts, createAccess.id);
      canDelete = hasOperation(parts, deleteAccess.id);
      syncAccesses(hasAccessesCollection(parts));
      emitted = true;
      emit();
    });

    if (!emitted) emit();

    return () => {
      stopAccesses?.();
      stopModules();
    };
  };
}
