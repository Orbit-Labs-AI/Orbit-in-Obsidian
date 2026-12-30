import type { Words } from "../../../../ui/index.ts";

export const W = {
  copy: ["复制邀请链接", "Copy invitation link"],
  copied: ["已复制链接。对方打开后还要核对设备。", "Link copied. The recipient still needs to check this device."],
  noClipboard: ["无法复制邀请链接，请检查剪贴板权限。", "Couldn’t copy the invitation. Check clipboard access."],
  compare: ["核对设备", "Check devices"],
  compareWith: ["请和设备主人核对每个核对码，只勾选核对过的设备。", "Compare each code with the device owner. Select only devices you have checked."],
  none: ["请选择已核对的设备。", "Select the devices you have checked."],
  chosen: ["确认所选设备", "Confirm the selected devices"],
  named: ["确认是 {name} 的设备", "Confirm as devices of {name}"],
  mine: ["确认是我的设备", "Confirm as my devices"],
  code: ["核对码 {code}", "Code {code}"],
  knows: ["核对码 {code}，{who} 也确认过", "Code {code} · Also confirmed by {who}"],
  missing: ["没有找到邀请中的设备，或它已处理。请核对仓库和最新的核对码。", "The invited device is missing or has already been reviewed. Check the vault and the current code."],
  back: ["返回身份与设备", "Back to identity and devices"],
} as const satisfies Record<string, Words>;
