import type { Words } from "../../../ui/index.ts";

export const W = {
  oldNamed: ["这条记录来自旧版 Orbit，那里写的名字是“{name}”。", "This record comes from an earlier Orbit, where the name was “{name}”."],
  oldPersonal: ["这条记录来自早先的 Personal 版，那里没有写名字。", "This record comes from the earlier Personal version, which wrote no name."],
  oldMine: ["你在这台设备上说过，那是你写的。", "You said on this device that you wrote it."],
  here: ["这是在这台设备上写的。", "It was written on this device."],
  hereBefore: ["这是在这台设备上写的，那时使用它的是另一个身份。", "It was written on this device, under another identity than today’s."],
  mine: ["这是在“{device}”上写的。你在这里确认过，那是你的设备。", "It was written on “{device}”. You confirmed here that this device is yours."],
  mineRemoved: ["这是在“{device}”上写的。那曾是你的设备，后来移除了。", "It was written on “{device}”, a device of yours that was removed later."],
  mineByWord: ["这是在“{device}”上写的。你在这里说过，那里的内容是你写的。", "It was written on “{device}”. You said here that you wrote what stands there."],
  notMine: ["这是在“{device}”上写的。你在这里说过，那不是你的设备。", "It was written on “{device}”. You said here that it isn’t yours."],
  open: ["这是在“{device}”上写的。你还没有在这里确认那是你的设备。", "It was written on “{device}”. You haven’t confirmed here yet that it is yours."],
  silent: ["写下它的设备还没有发来自己的记录。", "The device that wrote it hasn’t sent its own record yet."],
  agent: ["它替使用那台设备的人做事。", "It works for whoever uses that device."],
  agentModel: ["它替使用那台设备的人做事，模型是 {model}。", "It works for whoever uses that device, with the model {model}."],
  his: ["这是在“{device}”上写的。你在这里确认过，那是 {who} 的设备。", "It was written on “{device}”. You confirmed here that it belongs to {who}."],
  hisRemoved: ["这是在“{device}”上写的。那是 {who} 的设备，你已在这里移除它。", "It was written on “{device}”, a device of {who} that you removed here."],
  openInTeam: ["这是在“{device}”上写的。你还没有在这里确认那是谁的设备。", "It was written on “{device}”. You haven’t said here yet whose device that is."],
  saysSo: ["他自己以“{who}”这个名字加入；你还没有确认过他的设备。", "He joined under the name “{who}” himself. You haven’t confirmed a device of his."],
  disputed: ["这台设备自称是“{who}”，但你确认过的是他的另一台设备。", "This device says that it is “{who}”, but the one you confirmed is another."],
  listed: ["“{who}”在成员名单里，本人还没有加入。", "“{who}” is in the list of members and hasn’t joined yet."],
  inNote: ["“{who}”来自写有名单的笔记，本人还没有加入。", "“{who}” comes from the note with the names and hasn’t joined yet."],
} as const satisfies Record<string, Words>;
