import type { Platform } from "obsidian";
import type { HostDevice, HostPlatform } from "../../contracts/platform.ts";

type Flags = Partial<Pick<typeof Platform,
  "isTablet" | "isPhone" | "isIosApp" | "isAndroidApp" | "isMobile" | "isMobileApp" | "isMacOS" | "isWin">>;

export function hostPlatform(flags: Flags, mobile = false): HostPlatform {
  if (flags.isTablet) return "tablet";
  if (mobile || flags.isMobile || flags.isMobileApp || flags.isPhone || flags.isIosApp || flags.isAndroidApp) return "phone";
  return flags.isMacOS ? "mac" : flags.isWin ? "windows" : "linux";
}

export function hostDevice(flags: Flags, mobile = false): HostDevice {
  const platform = hostPlatform(flags, mobile);
  if (platform !== "tablet" && platform !== "phone") {
    return { platform, form: "computer", system: platform, macKeys: platform === "mac" };
  }
  const system = flags.isIosApp ? "ios" : flags.isAndroidApp ? "android" : "other";
  return { platform, form: platform, system, macKeys: system === "ios" };
}

export function deviceName({ system, form }: HostDevice) {
  switch (system) {
    case "mac": return "Mac";
    case "windows": return "Windows";
    case "linux": return "Linux";
    case "ios": return form === "tablet" ? "iPad" : "iPhone";
    case "android": return "Android";
    case "other": return form === "tablet" ? "Tablet" : "Phone";
  }
}
