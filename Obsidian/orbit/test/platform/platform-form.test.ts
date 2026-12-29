import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { platformException } from "../../src/contracts/platform.ts";

test("split-screen keeps the device card, platform route and keyboard conventions without Node", { tags: ["identity.devices"] }, async () => {
  const hook = registerHooks({
    resolve(specifier, context, next) {
      if (specifier.startsWith("node:") || specifier.includes("/desktop/")) assert.fail("desktop import: " + specifier);
      return next(specifier, context);
    },
  });
  try {
    const { hostDevice, hostPlatform, deviceName } = await import("../../src/platform/host/form.ts");
    for (const [flags, system, platform, form, macKeys, name] of [
      [{ isMacOS: true }, "mac", "mac", "computer", true, "Mac"],
      [{ isWin: true }, "windows", "windows", "computer", false, "Windows"],
      [{}, "linux", "linux", "computer", false, "Linux"],
      [{ isIosApp: true, isTablet: true }, "ios", "tablet", "tablet", true, "iPad"],
      [{ isAndroidApp: true, isTablet: true }, "android", "tablet", "tablet", false, "Android"],
      [{ isIosApp: true, isPhone: true }, "ios", "phone", "phone", true, "iPhone"],
      [{ isAndroidApp: true }, "android", "phone", "phone", false, "Android"],
    ] as const) {
      for (const width of [360, 1400]) {
        const split = { ...flags, innerWidth: width, isMobile: form !== "computer" };
        const device = hostDevice(split);
        assert.deepEqual(device, { system, platform, form, macKeys });
        assert.equal(deviceName(device), name);
        assert.equal(hostPlatform(split), platform);
        assert.equal(platformException("processes", device.platform)?.kind, form === "computer" ? undefined : "another way");
      }
    }
    assert.equal(hostPlatform({ isMacOS: true }, true), "phone");
  } finally { hook.deregister(); }
});
