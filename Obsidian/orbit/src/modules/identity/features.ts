export interface IdentityFeature {
  readonly id: `identity.${string}`;
  readonly zh: string;
  readonly en: string;
  readonly what: string;
  readonly solo?: "hidden" | `changed: ${string}`;
  readonly level?: "advanced";
}

export const features = [
  { id: "identity.agents", zh: "我的 Agent", en: "My agents", what: "See which agents run on which of my devices, name them there, and switch on where they answer my other devices." },
  { id: "identity.alias", zh: "我的名字", en: "My name", what: "Choose the name under which I appear on this device and in exported files.", solo: "changed: an optional name for exported files" },
  { id: "identity.avatar", zh: "头像和颜色", en: "Avatar and colour", what: "Know a person by initial and a colour that never changes.", solo: "changed: shown only beside an agent" },
  { id: "identity.devices", zh: "设备列表", en: "List of devices", what: "See which devices work in this vault and whose they are, and name this one." },
  { id: "identity.explain", zh: "为什么是这个名字", en: "Why this name", what: "Read why a name stands on a record: which device wrote it and who said here whose that is.", level: "advanced" },
  { id: "identity.me", zh: "我在这里是谁", en: "Who I am here", what: "Know which person and device this is, without a sign-in and without a question.", solo: "changed: only me, and no GitHub username is asked for or shown" },
  { id: "identity.member-card", zh: "查看人或 Agent 的信息", en: "Open details of a person or agent", what: "Open details from any name with agents, earlier names, open tasks and mentions, and the way to each.", solo: "changed: only the details of my agents" },
  { id: "identity.overview", zh: "身份与设备", en: "Identity and devices", what: "See me, my agents and my devices on one page.", solo: "changed: only my agents and my devices" },
  { id: "identity.remove-device", zh: "移除一台设备", en: "Remove a device", what: "Take a lost device off with one press, for good, and see which of my other devices still let it in; what it wrote stays." },
  { id: "identity.silent-devices", zh: "很久没有出现的设备", en: "Devices not seen for long", what: "Be offered devices that were silent for 180 days for removal.", solo: "changed: only my own devices", level: "advanced" },
  { id: "identity.status", zh: "状态栏里的身份", en: "Identity in the status bar", what: "See that a device asks or that this one was stopped, and open the page." },
  { id: "identity.trust", zh: "信任一台设备", en: "Trust a device", what: "Say on the device that is to listen that another one is mine, after comparing its code, or start this device anew with a new code.", solo: "changed: only my own devices" },
  { id: "identity.writer", zh: "是谁写的", en: "Who wrote it", what: "See on every record whether I, whose agent or which device wrote it, set by Orbit and not by the caller, and say which old records are mine.", solo: "changed: me or my agent" },
] as const satisfies readonly IdentityFeature[];
