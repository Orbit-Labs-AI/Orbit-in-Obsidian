import type { TouchStep } from "../../e2e/touch.ts";

export const settings: TouchStep = ["search settings and open the feature switches by touch", async hand => {
  await hand.command("config.open");
  await hand.write(".orbit-setting-find input", "Features");
  const result = ".orbit-setting-found > button";
  await hand.until("the Features result", selector => document.querySelector<HTMLElement>(selector)?.innerText.trim() === "Features", result);
  await hand.target("settings search", ".orbit-setting-find-field");
  await hand.keyboard(0);
  await hand.action(result, "Features opens the list", () => !!document.querySelector<HTMLElement>(".orbit-settings .orbit-setting-row [role=switch]")?.offsetWidth);
}];
