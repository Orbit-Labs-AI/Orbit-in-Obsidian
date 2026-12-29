import type { Here } from "../../../contracts/identity.ts";
import type { Problem } from "../../../contracts/forge.ts";

export type IdentityGateReason = "ready" | "unidentified" | "stopped" | "conflict";

export interface IdentityGateState {
  readonly waiting: boolean;
  readonly reason: IdentityGateReason;
  readonly workspace: "solo" | "team";
}

export type RetryStatus =
  | "connected"
  | "retrying"
  | "rejected"
  | "mismatch"
  | "limited"
  | "offline"
  | "storage"
  | "waiting-identity"
  | "signed-out";

export function gateOf(
  workspace: "solo" | "team",
  me: string,
  here: Here | null,
): IdentityGateState {
  if (workspace === "solo") return { waiting: false, reason: "ready", workspace: "solo" };
  const actor = me.trim();
  if (!actor || actor.toLowerCase() === "unknown") {
    return { waiting: true, reason: "unidentified", workspace: "team" };
  }
  if (here) {
    if (here.stoppedBy.length > 0) return { waiting: true, reason: "stopped", workspace: "team" };
    if (here.restoredConflict) return { waiting: true, reason: "conflict", workspace: "team" };
    if (!here.person.trim() || here.person.toLowerCase() === "unknown") {
      return { waiting: true, reason: "unidentified", workspace: "team" };
    }
  }
  return { waiting: false, reason: "ready", workspace: "team" };
}

export function retryStatusOf(
  connected: boolean,
  waitingIdentity: boolean,
  hasPendingMismatch: boolean,
  hasRetry: boolean,
  problem: Problem,
): RetryStatus {
  if (waitingIdentity) return "waiting-identity";
  if (connected) return "connected";
  if (hasPendingMismatch) return "mismatch";
  if (problem === "rejected") return "rejected";
  if (problem === "limited") return "limited";
  if (problem === "storage") return "storage";
  if (problem === "offline") return "offline";
  if (hasRetry) return "retrying";
  if (problem === "denied") return "mismatch";
  return "signed-out";
}

export function guidanceFor(status: RetryStatus, retryAt: number | null): { readonly zh: string; readonly en: string } {
  switch (status) {
    case "connected":
      return { zh: "GitHub 已连接。", en: "Connected to GitHub." };
    case "waiting-identity":
      return {
        zh: "请先在身份状态页完成当前仓库的身份核验，再连接 GitHub。",
        en: "Verify your vault identity on the identity status page before connecting GitHub.",
      };
    case "retrying":
      return retryAt
        ? {
            zh: "GitHub 暂时无法连接，Orbit 会自动重试，也可以现在手动重试。",
            en: "GitHub is temporarily unavailable. Orbit will retry automatically, or you can retry now.",
          }
        : {
            zh: "正在重试连接 GitHub。",
            en: "Retrying the GitHub connection.",
          };
    case "limited":
      return {
        zh: "GitHub 暂时限制了请求，Orbit 会在限制解除后自动重试。",
        en: "GitHub is rate-limiting requests. Orbit will retry automatically once the limit lifts.",
      };
    case "offline":
      return {
        zh: "当前离线，网络恢复后会自动重试连接 GitHub。",
        en: "You are offline. Orbit will retry connecting to GitHub when the network returns.",
      };
    case "rejected":
      return {
        zh: "GitHub 拒绝了当前访问令牌，请重新连接并更换有效令牌。",
        en: "GitHub rejected this credential. Reconnect with a valid access token.",
      };
    case "mismatch":
      return {
        zh: "当前 GitHub 账号与仓库预期成员不一致，请打开连接窗口确认或更换账号。",
        en: "The GitHub account does not match the expected vault login. Open Connect GitHub to confirm or switch accounts.",
      };
    case "storage":
      return {
        zh: "无法访问本机钥匙串，请检查系统钥匙串权限或仅用于本次会话连接。",
        en: "Cannot access the device keychain. Check keychain access or connect for this session only.",
      };
    default:
      return {
        zh: "还没有连接 GitHub，请在 GitHub 设置或视图中连接账号。",
        en: "Not connected to GitHub. Connect an account in GitHub settings or the GitHub view.",
      };
  }
}
