import type { LabHost, Reporter } from "./harness.ts";

export const setup = {};

export async function run(lab: LabHost, { check }: Reporter) {
  await lab.size(360, 800);
  const previous = await lab.eval(() => document.body.classList.contains("theme-dark"));
  try {
    for (const dark of [false, true]) {
      const sample = await lab.eval(async (dark: boolean) => {
        document.body.classList.toggle("theme-dark", dark);
        document.body.classList.toggle("theme-light", !dark);
        const el = document.body.createDiv({ cls: "orbit" });
        el.style.cssText = "position:fixed;inset:0;z-index:10000;padding:20px;background:var(--background-primary);overflow:auto";
        const text = [
          "## Before the crossing", "Bring the **latest** charts and the *passenger list*.",
          "> The channel opens at noon.", "- [x] Check the weather\n- [ ] Call the pilot",
          "| Dock | Departure |\n| --- | --- |\n| East | 11:45 |\n| West | 12:10 |",
          "[Notice](https://example.org/notice) · ![Route map](https://example.org/map.png)",
          "~~~orbit-example\nThe tide is rising.\n~~~", "The offset is $h$.", "<b>Original label</b>", "![[Private]]",
        ].join("\n\n");
        const shown = (window as any).__lab.show(el, text, "", { shape: "long", external: true });
        await shown.ready;
        (window as any).__removeSample = () => { shown.unload(); el.remove(); };
        return {
          wide: el.scrollWidth > el.clientWidth,
          anchors: el.querySelectorAll("a").length,
          inert: el.querySelectorAll("input:disabled").length,
          loaded: el.querySelectorAll("img, iframe, .internal-embed, mjx-container, .math, b").length,
          code: el.querySelector("pre code")?.textContent, literal: el.textContent?.includes("<b>Original label</b>"),
        };
      }, dark);
      check("outside Markdown remains inert and fits at 360 px, " + (dark ? "dark" : "light"),
        !sample.wide && sample.anchors === 2 && sample.inert === 2 && !sample.loaded && sample.code === "The tide is rising." && sample.literal === true, sample);
      await lab.picture(dark ? "outside-dark" : "outside-light");
      await lab.eval(() => { (window as any).__removeSample(); delete (window as any).__removeSample; });
    }
  } finally {
    await lab.eval((dark: boolean) => {
      (window as any).__removeSample?.();
      delete (window as any).__removeSample;
      document.body.classList.toggle("theme-dark", dark);
      document.body.classList.toggle("theme-light", !dark);
    }, previous);
  }
}
