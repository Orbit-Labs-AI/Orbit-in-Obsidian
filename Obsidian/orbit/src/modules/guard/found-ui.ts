import { openSettings } from "../../contracts/config.ts";
import { foundTeam, foundTeamStatus, foundTeamStops, type FoundTeamState } from "../../contracts/guard-team.ts";
import { getIdentity } from "../../contracts/identity.ts";
import { Refusal, type Draw, type Screen, type Stay } from "../../kernel/index.ts";
import {
  Advanced, AlertBar, Button, component, h, mount, pair, PlainField, s, SettingIntro, SettingSheet, SettingState, state,
  type From, type Words,
} from "../../ui/index.ts";

const TOO_LONG = 80;
const failed = { zh: "没有完成。请重试。", en: "That did not finish. Try again." };
const intro: Words = ["成员通过 Git 共用这个仓库，各自有自己的设备和 Agent。", "Members share this vault through Git; each has their own devices and agents."];
const superAdmin: Words = ["你将成为首位超级管理员，之后可以任命维护者。", "You become the first super administrator and can appoint maintainers later."];
const discloseSees: Words = [
  "以后加入的成员能看到这个仓库里除 Private/ 以外的全部内容，包括今天以前的笔记、任务、评论、决策和项目，已保存的看板视图、每日写作字数，以及 Git 历史。建立后不会自动退回个人空间。",
  "Members who join later see everything in this vault except Private/, also what you wrote before today: notes, tasks, comments, decisions and projects, your saved board views, your daily word counts and the history in Git. Setting up a team workspace cannot be undone automatically.",
];
const discloseKeeps: Words = [
  "你与 AlphainO 的对话、它的记忆和你的草稿只留在你自己的设备上。",
  "Your chats with AlphainO, its memories and your drafts stay on your devices.",
];
const gitNoRemote: Words = ["还没有 Git 远程仓库", "No Git remote yet"];
const gitNoRemoteSays: Words = ["成员之间通过它同步。", "Members sync through it."];
const checking: Words = ["正在检查 Git…", "Checking Git…"];
const cannotCheck: Words = ["暂时无法检查 Git。", "Git could not be checked right now."];
const openSync: Words = ["打开同步设置", "Open sync settings"];
const retry: Words = ["重试", "Try again"];
const needTeamName: Words = ["请先填写团队名称。", "Enter a team name first."];
const needName: Words = ["请先填写你的名字。", "Enter your name first."];
const tooLong = (now: number): Words => [`最多 ${TOO_LONG} 个字符，现在有 ${now} 个。`, `At most ${TOO_LONG} characters. This has ${now}.`];

const said = (error: unknown): Words => pair(error instanceof Refusal ? error.says : failed);

const ready = ({ remote, syncOn }: FoundTeamState): Words => {
  const at = remote ?? "";
  return syncOn ? [`Git 已就绪：${at}`, `Git is ready: ${at}`]
    : [`Git 已就绪：${at}，同步会一起开启`, `Git is ready: ${at}; sync is switched on with it`];
};

const FoundTeam = component({
  id: "guard-found-team",
  name: ["建立团队空间", "Set up a team workspace"],
  purpose: ["个人仓库变成团队空间前的最后一步：名称、自己的名字、Git 的状态、别人会看到什么，以及额外的私有文件夹。", "The last step before a personal vault becomes a team workspace: its name, your name, the state of Git, what others will see, and an extra private folder."],
  props: { screen: s.own<Screen>(), stay: s.own<Stay>() },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => {
  const { screen, stay } = ui.props.peek();
  const name = state(stay.workspace.name), called = state(""), folder = state(""), reading = state(0);
  const status = state<FoundTeamState | null>(null), lookFailed = state<Words | null>(null), trouble = state<Words | null>(null), busy = state(false);
  let saidName = false;
  ui.life.own(stay.answer(getIdentity, {}, info => { if (!saidName) { saidName = true; called.value = info.called ?? ""; } }, () => {}));
  ui.life.effect(() => {
    const extra = folder.value.trim();
    void reading.value;
    status.value = null;
    lookFailed.value = null;
    return stay.answer(foundTeamStatus, { folder: extra }, answer => { status.value = answer; }, error => { lookFailed.value = said(error); });
  });
  const blocked = (): Words | undefined => {
    const s = status.value;
    if (lookFailed.value) return lookFailed.value;
    if (!s) return checking;
    if (s.why) return pair(foundTeamStops[s.why]);
    if (!name.value.trim()) return needTeamName;
    if (!called.value.trim()) return needName;
    return undefined;
  };
  const save = async (event: Event) => {
    if (busy.peek() || blocked()) return;
    busy.value = true;
    trouble.value = null;
    try {
      await stay.call(foundTeam, { name: name.peek().trim(), called: called.peek().trim(), folder: folder.peek().trim() }, { press: screen.pressed(event) });
      screen.close();
    } catch (error) {
      trouble.value = said(error);
    } finally { busy.value = false; }
  };
  ui.life.on(screen.el, "keydown", (event: KeyboardEvent) => {
    if (event.key === "Enter" && !event.isComposing && (event.target as HTMLElement | null)?.matches?.("input")) void save(event);
  });
  const gitLine = () => {
    const s = status.value;
    if (!s && !lookFailed.value) return h(SettingState, { tone: "busy", name: checking });
    if (!s) return h(SettingState, { tone: "warn", name: cannotCheck }, h(Button, { label: retry, icon: "refresh-cw", onPress: () => { reading.value += 1; } }));
    if (s.why === "no-git") return h(SettingState, { tone: "warn", name: gitNoRemote, says: gitNoRemoteSays },
      h(Button, { label: openSync, icon: "settings", onPress: () => { void stay.call(openSettings, { page: "sync" }); screen.close(); } }));
    if (s.why) return h(SettingState, { tone: "warn", name: pair(foundTeamStops[s.why]) },
      s.why !== "already-team" && h(Button, { label: retry, icon: "refresh-cw", onPress: () => { reading.value += 1; } }));
    return h(SettingState, { tone: "good", name: ready(s) });
  };
  const bound = (value: string) => value.trim().length > TOO_LONG ? tooLong(value.trim().length) : undefined;
  return () => h(SettingSheet, {
    act: h(Button, { label: pair(foundTeam.name), tone: "main", blocked: blocked(), onPress: ({ event }: From) => save(event) }),
  },
    h(SettingIntro, { text: intro }),
    h(PlainField, { label: ["团队名称", "Team name"], value: name, kind: "words", first: true, validate: bound }),
    h(PlainField, { label: ["你的名字", "Your name"], value: called, kind: "words", validate: bound }),
    h(SettingIntro, { text: superAdmin }),
    gitLine(),
    h(Advanced, { holds: ["额外的私有文件夹", "Additional private folder"], place: "guard.found-team" },
      h(PlainField, { label: ["额外的私有文件夹", "Additional private folder"], value: folder, kind: "path", placeholder: ["无", "None"], clearable: true })),
    h(SettingIntro, { text: discloseSees }),
    h(SettingIntro, { text: discloseKeeps }),
    trouble.value && h(AlertBar, { tone: "crit", text: trouble.value }));
});

/** The dialog in which a personal vault becomes a team space. */
export const foundTeamPage: Draw = (screen, stay) => {
  mount(screen, stay, () => h(FoundTeam, { screen, stay }));
};
