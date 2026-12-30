import { closeModals, untilLong, type Stage } from "../kit.ts";
import { targetOf } from "../plates.ts";
import { TODAY } from "../story.ts";

async function mobileMode(stage: Stage, mobile: boolean): Promise<void> {
  if (await stage.hand.run(() => Boolean((window as any).app.isMobile)) === mobile) return;
  await stage.hand.run((mobile: boolean) => {
    setTimeout(() => (window as any).app.emulateMobile(mobile), 0);
  }, mobile);
  await untilLong(stage, "Obsidian changed device", () => stage.hand.run((wanted: boolean) => {
    const app = (window as any).app;
    return !!app?.workspace?.layoutReady && !!app.plugins && Boolean(app.isMobile) === wanted;
  }, mobile).catch(() => false), 30_000);
}

async function welcome(stage: Stage, pane: "computer" | "phone"): Promise<void> {
  const mobile = pane === "phone";
  const { width, height } = targetOf("first-window", pane);
  await closeModals(stage);
  await mobileMode(stage, mobile);
  await stage.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile });
  await stage.begin(TODAY, {}, true);
  await stage.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile });
  await stage.hand.until("Orbit's first window", () => {
    const sheet = document.querySelector<HTMLElement>(".orbit-dialog .orbit-setting-sheet");
    return !!sheet?.getClientRects().length && /Orbit/.test(sheet.closest<HTMLElement>(".orbit-dialog")!.innerText);
  });
  await stage.hand.run((mobile: boolean) => {
    const { vault, workspace } = (window as any).app;
    if (vault.getMarkdownFiles().some((file: { path: string }) => !file.path.startsWith("Orbit-Ob/"))) throw new Error("the new vault already contains notes");
    if (!mobile) {
      workspace.leftSplit.expand();
      workspace.rightSplit.collapse();
    }
  }, mobile);
  await stage.still();
  await stage.shot("first-window-" + pane, { x: 0, y: 0, width, height });
}

export default async function firstWindow(stage: Stage): Promise<void> {
  await welcome(stage, "computer");
  try {
    await welcome(stage, "phone");
  } finally {
    await mobileMode(stage, false);
  }
}
