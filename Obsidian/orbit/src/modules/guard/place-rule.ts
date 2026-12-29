import {
  compileProtection,
  effectiveProtection,
  foldVaultPath,
  isGitattributesPath,
  isObsidianInternalPath,
  isPathProtected,
  isVaultRootItem,
  topLevelSegment,
  type CompiledProtection,
  type ProtectionRuleSet,
} from "./protected.ts";

export type PlaceAction = "edit" | "create" | "rename" | "move" | "copy" | "delete" | "manage";

export type PlaceRefusalReason =
  | "protected"
  | "top-level"
  | "attributes"
  | "unverified-device"
  | "unsafe-agent-target";

export interface PlaceRefusalWords {
  readonly zh: string;
  readonly en: string;
}

export type PlaceVerdict =
  | { readonly allowed: true }
  | {
      readonly allowed: false;
      readonly reason: PlaceRefusalReason;
      readonly path: string;
      readonly ask: readonly string[];
      readonly says: PlaceRefusalWords;
    };

export interface PlaceRuleInput {
  readonly workspace: "solo" | "team";
  readonly action: PlaceAction;
  readonly path: string;
  readonly to?: string;
  readonly isFolder?: boolean;
  readonly byAgent?: boolean;
  readonly maintains: boolean | null;
  readonly verified: boolean | null;
  readonly maintainers: readonly string[];
  readonly login?: string;
  readonly person?: string;
  readonly rules: ProtectionRuleSet | null;
  readonly existingTopLevels?: ReadonlySet<string>;
  readonly privateFolders?: readonly string[];
  readonly configDir?: string;
}

function askList(maintainers: readonly string[]): string {
  return maintainers.length ? maintainers.join(", ") : "";
}

function refuse(
  reason: PlaceRefusalReason,
  path: string,
  maintainers: readonly string[],
  zhBase: string,
  enBase: string,
): PlaceVerdict {
  const who = askList(maintainers);
  return {
    allowed: false,
    reason,
    path,
    ask: maintainers,
    says: {
      zh: who ? `${zhBase}请联系维护者：${who}。` : `${zhBase}`,
      en: who ? `${enBase} Contact a maintainer: ${who}.` : `${enBase}`,
    },
  };
}

function isInOwnPrivate(vaultPath: string, privateFolders: readonly string[] = []): boolean {
  const seg = topLevelSegment(vaultPath);
  if (!seg) return false;
  if (seg === "private" || seg === "私有" || seg === "私人") return true;
  return privateFolders.some(folder => foldVaultPath(folder).replace(/\/+$/, "") === seg);
}

function touchesTopLevelRestriction(
  path: string,
  to: string | undefined,
  action: PlaceAction,
  isFolder: boolean,
  existingTopLevels: ReadonlySet<string> | undefined,
): string | null {
  const checkOne = (target: string, creating: boolean): boolean => {
    if (!target) return false;
    if (isVaultRootItem(target)) {
      if (isFolder) return true;
      return action === "create" || action === "rename" || action === "move" || action === "copy" || action === "delete";
    }
    if (creating && existingTopLevels) {
      const seg = topLevelSegment(target);
      if (seg && !existingTopLevels.has(seg)) return true;
    }
    return false;
  };
  if (checkOne(path, action === "create")) return path;
  if (to && checkOne(to, true)) return to;
  return null;
}

export function evaluatePlaceRule(input: PlaceRuleInput, compiledCache?: CompiledProtection): PlaceVerdict {
  const configDir = input.configDir ?? ".obsidian";
  const targets = input.to ? [input.path, input.to] : [input.path];

  if (input.workspace === "solo") {
    if (input.byAgent) {
      for (const target of targets) {
        if (isObsidianInternalPath(target, configDir)) {
          return {
            allowed: false,
            reason: "unsafe-agent-target",
            path: target,
            ask: [],
            says: {
              zh: "Agent 不能直接修改 .obsidian 配置目录中的文件。",
              en: "Agents cannot modify files inside the .obsidian configuration folder.",
            },
          };
        }
      }
    }
    return { allowed: true };
  }

  if (!input.byAgent && targets.every(t => isInOwnPrivate(t, input.privateFolders)) && !targets.some(isGitattributesPath)) {
    return { allowed: true };
  }

  const isMaintainer = input.verified === true && input.maintains === true;
  if (isMaintainer) return { allowed: true };

  for (const target of targets) {
    if (isGitattributesPath(target)) {
      return refuse(
        "attributes",
        target,
        input.maintainers,
        "只有团队维护者可以修改 .gitattributes 文件。",
        "Only team maintainers can change .gitattributes files.",
      );
    }
  }

  const { rules: effective, fallbackActive } = effectiveProtection(input.rules, input.verified);
  const compiled = compiledCache && !fallbackActive ? compiledCache : compileProtection(effective);

  const existingFolded = input.existingTopLevels
    ? new Set([...input.existingTopLevels].map(s => foldVaultPath(s).replace(/\/+$/, "")))
    : undefined;

  if (compiled.topLevel || input.verified !== true) {
    const blockedTop = touchesTopLevelRestriction(input.path, input.to, input.action, Boolean(input.isFolder), existingFolded);
    if (blockedTop) {
      if (input.verified !== true) {
        return refuse(
          "unverified-device",
          blockedTop,
          input.maintainers,
          "这台设备尚未验证团队维护者，新的一级文件夹和根目录修改暂留在这台设备。",
          "This device has not verified the team's maintainers yet; top-level and vault-root changes wait on this device.",
        );
      }
      return refuse(
        "top-level",
        blockedTop,
        input.maintainers,
        "一级文件夹与仓库根目录仅维护者可创建、重命名、移动、复制或删除。",
        "Only maintainers can create, rename, move, copy or delete top-level folders and vault-root items.",
      );
    }
  }

  const actor = {
    ...(input.login ? { login: input.login } : {}),
    ...(input.person ? { person: input.person } : {}),
  };

  for (const target of targets) {
    if (isPathProtected(compiled, target, actor)) {
      if (input.verified !== true) {
        return refuse(
          "unverified-device",
          target,
          input.maintainers,
          "这台设备尚未验证团队维护者，受保护路径的修改暂留在这台设备，普通笔记照常同步。",
          "This device has not verified the team's maintainers yet; edits to protected paths wait locally while ordinary notes sync.",
        );
      }
      return refuse(
        "protected",
        target,
        input.maintainers,
        "这个路径受维护者保护，无法直接修改。",
        "This path is protected by the team's maintainers.",
      );
    }
  }

  return { allowed: true };
}

export async function guardOutOfAppWrite(options: {
  readonly path: string;
  readonly localBytes: Uint8Array;
  readonly teamBytes: Uint8Array | null;
  readonly verdict: PlaceVerdict;
  readonly beforeWrite: (path: string, previous: Uint8Array, reason: string) => Promise<void>;
  readonly restoreTeam: (path: string, teamBytes: Uint8Array | null) => Promise<void>;
}): Promise<{ readonly keptAside: boolean }> {
  if (options.verdict.allowed) return { keptAside: false };
  await options.beforeWrite(options.path, options.localBytes, options.verdict.reason);
  await options.restoreTeam(options.path, options.teamBytes);
  return { keptAside: true };
}
