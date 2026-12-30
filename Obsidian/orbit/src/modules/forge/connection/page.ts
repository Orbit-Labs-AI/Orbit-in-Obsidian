import { changed, connectGitHub, disconnectGitHub, type Entry } from "../../../contracts/forge.ts";
import { clearCopies, getAccount, signInWith } from "../../../contracts/forge-act.ts";
import { identityChanged, openIdentity } from "../../../contracts/identity.ts";
import { processes, secrets, surroundings } from "../../../contracts/services.ts";
import type { Context, Draw, Lines } from "../../../kernel/index.ts";
import { ActionRow, AlertBar, Button, PlainField, SettingIntro, SettingSheet, fill, h, mount, state, type From, type Words } from "../../../ui/index.ts";
import type { Session } from "../session.ts";
import { defaultBase } from "./host.ts";

const phone = (ctx: Context) => ctx.has(surroundings) && ctx.use(surroundings).form !== "computer";
const mobile = { zh: "GitHub 命令行和 Git 在电脑上运行，这里请用访问令牌连接。", en: "The GitHub CLI and Git run on your computer. Here, connect with an access token." };
const intro = (text: Words) => h(SettingIntro, { text });

export const accountLines = (ctx: Context, session: Session): Lines => (stay, show) => {
  const draw = () => {
    const gate = session.identityGate();
    if (gate.waiting) {
      show([{
        kind: "state", id: "forge.connection", tone: "warn",
        name: { zh: "等待身份就绪", en: "Waiting for verified identity" },
        says: { zh: "完成身份核验后再连接 GitHub。", en: "Verify vault identity before connecting GitHub." },
        act: { by: openIdentity, input: {}, name: { zh: "打开身份状态", en: "Open identity status" } },
      }]);
      return;
    }
    const profile = session.info, rejected = !profile && session.problem === "rejected";
    const who = profile ? "@" + profile.login + " · " + profile.host : "";
    const method = session.method === "gh" ? "GitHub CLI" : session.method === "git" ? "Git" : "";
    const kept = ctx.has(secrets) ? { zh: " · 钥匙串", en: " · keychain" } : { zh: " · 仅本次会话", en: " · session only" };
    show([{
      kind: "state", id: "forge.connection", tone: profile ? "good" : rejected ? "warn" : "off",
      name: profile ? { zh: who, en: who } : rejected
        ? { zh: "GitHub 令牌已失效", en: "GitHub token rejected" }
        : { zh: "还没有连接 GitHub", en: "Not connected to GitHub" },
      says: profile ? { zh: (method || "访问令牌") + kept.zh, en: (method || "Token") + kept.en }
        : rejected ? { zh: "GitHub 没有接受当前的令牌，它可能已过期或被撤销。请重新连接账号。", en: "GitHub did not accept the current token. It may have expired or been revoked. Please connect the account again." }
        : phone(ctx) ? mobile
        : { zh: "连接后，任务和项目可以关联议题与拉取请求，收件箱会列出等待你审阅的内容。", en: "Once connected, tasks and projects can be linked to issues and pull requests, and the Inbox lists what waits for your review." },
      ...profile
        ? { act: { opens: connectGitHub, name: { zh: "更换账号", en: "Switch account" } }, or: [{ by: disconnectGitHub, input: {}, name: { zh: "断开连接", en: "Disconnect" } }] }
        : { act: { opens: connectGitHub, name: { zh: "连接 GitHub", en: "Connect GitHub" } } },
    }]);
  };
  stay.on(changed, draw);
  stay.on(identityChanged, draw);
  stay.answer(getAccount, {}, draw);
};
export const clearLines: Lines = (_, show) => show([{
  kind: "row", id: "forge.cache", name: { zh: "GitHub 本机副本", en: "GitHub copies on this device" }, what: clearCopies.what,
  control: { words: { zh: "清除", en: "Clear" }, act: { by: clearCopies, input: {}, name: clearCopies.name } },
}]);

export const connectDialog = (ctx: Context, session: Session): Draw => (screen, stay) => {
  const base = session.base, host = session.host, initial = session.account;
  const current = state(initial?.login ?? "");
  const token = state(""), shown = state(session.pending), error = state<Words | null>(null);
  const discard = () => {
    const pending = shown.peek();
    shown.value = undefined;
    error.value = null;
    if (pending) session.discard(pending.ticket);
  };
  const send = (value: () => Parameters<Entry["change"]>[0]) => async ({ event }: From) => {
    const input = value();
    token.value = "";
    if (!base || base !== session.base) { screen.close(); return; }
    const reply = await session.change(input, stay, screen.pressed(event), base);
    if ("login" in reply) { shown.value = undefined; screen.close(); return; }
    if ("ticket" in reply) { shown.value = reply; error.value = null; return; }
    shown.value = session.pending;
    error.value = reply.problem === "rejected" ? ["GitHub 拒绝了令牌，请换一个。", "GitHub rejected this token. Use another."]
      : reply.problem === "storage" ? ["无法访问这台设备的钥匙串。", "Cannot access the keychain on this device."]
      : reply.problem === "offline" || reply.problem === "failed" || reply.problem === "limited"
        ? ["暂时无法连接，稍后会再试。", "Cannot connect yet. Orbit will retry."]
        : ["没有找到可用的登录信息。", "No usable sign-in found."];
  };
  mount(screen, stay, surface => {
    surface.life.own(() => {
      token.value = "";
      const pending = shown.peek();
      if (pending) session.discard(pending.ticket);
    });
    const waiting = state(session.identityGate().waiting);
    stay.on(identityChanged, () => { waiting.value = session.identityGate().waiting; });
    stay.on(changed, () => {
      const account = session.account;
      if (base !== session.base || (account && account.connection !== initial?.connection)) {
        screen.close();
        return;
      }
      current.value = account?.login ?? "";
      shown.value = session.pending;
      if (shown.peek()) error.value = null;
    });
    return () => {
      const pending = shown.value;
      if (waiting.value) return [
        h(AlertBar, { tone: "warn", text: ["请先完成仓库身份核验，再连接 GitHub。", "Verify your vault identity before connecting GitHub."] }),
        h(Button, { label: ["打开身份状态", "Open identity status"], tone: "main", onPress: async () => { await stay.call(openIdentity, {}); screen.close(); } }),
      ];
      if (!base) return h(AlertBar, { tone: "warn", text: ["请先设置有效的 HTTPS 地址。", "Set a valid HTTPS address first."] });
      const errorBar = error.value && h(AlertBar, { tone: "warn", text: error.value });
      if (pending) return h(SettingSheet, {
        act: h(Button, { label: fill(["使用 @{login} 连接", "Connect as @{login}"], { login: pending.name }), tone: "main", onPress: send(() => ({ accept: pending.ticket })) }),
      },
      errorBar,
      h(SettingIntro, { lead: true, text: fill(["GitHub 确认了 {host} 上的账号 @{login}。", "GitHub verified @{login} on {host}."], { host, login: pending.name }) }),
      h(Button, { label: ["换一个账号", "Use another account"], onPress: discard }));
      return h(SettingSheet, {
        act: h(Button, { label: fill(["连接 {host}", "Connect to {host}"], { host }), tone: "main", onPress: send(() => token.peek()), ...(!token.value.trim() && { blocked: ["请先填写访问令牌。", "Enter an access token first."] as Words }) }),
      },
      errorBar,
      intro(fill(["令牌只会发送到 {base}。", "This token will go only to {base}."], { base })),
      current.value && intro(fill([
        "当前已连接 @{current}。开始重新登录时，此账号会退出，保存在这台设备上的副本也会清除。",
        "Connected @{current}. Starting a new sign-in disconnects this account and clears its copies on this device.",
      ], { current: current.value })),
      phone(ctx) && intro([mobile.zh, mobile.en]),
      h(PlainField, { label: ["GitHub 个人访问令牌", "GitHub personal access token"], value: token, kind: "secret",
        keychain: ctx.has(secrets) ? ["保存在这台设备的 Obsidian 钥匙串中。同一仓库的其他插件也能读取。", "Stored in this device’s Obsidian keychain. Other plugins in this vault can read it."]
          : ["只用于本次会话。", "For this session only."] }),
      (base === defaultBase && ctx.has(processes) && !phone(ctx) && ctx.setting(signInWith) !== "token"
        || session.oldAvailable && base === defaultBase && !phone(ctx)) && h(ActionRow, { label: ["其他连接方式", "Other ways to connect"] }, [
        base === defaultBase && ctx.has(processes) && !phone(ctx) && ctx.setting(signInWith) !== "token" &&
          h(Button, { key: "discover", label: ["使用电脑上已登录的账号", "Use a sign-in on this computer"], onPress: send(() => ({ discover: true })) }),
        session.oldAvailable && base === defaultBase && !phone(ctx) &&
          h(Button, { key: "old", label: ["核对旧版保存的账号", "Check the previous sign-in"], onPress: send(() => ({ old: true })) }),
      ]));
    };
  });
};
