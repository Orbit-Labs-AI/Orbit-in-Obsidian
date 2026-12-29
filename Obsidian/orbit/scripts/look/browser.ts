import { closeSync, existsSync, openSync, readSync } from "node:fs";
import { openChrome } from "../../test/ui/kit/chrome.ts";

const asar = process.env.OBSIDIAN_ASAR ?? "/Applications/Obsidian.app/Contents/Resources/obsidian.asar";

/** A file out of the program that is installed here. It belongs to Obsidian and is never copied into the repository. */
function ofObsidian(path: string): string {
  const handle = openSync(asar, "r");
  const take = (length: number, from: number) => { const data = Buffer.alloc(length); readSync(handle, data, 0, length, from); return data; };
  try {
    const head = take(16, 0), list = JSON.parse(take(head.readUInt32LE(12), 16).toString("utf8")) as { files: Record<string, { size: number; offset: string }> };
    const { size, offset } = list.files[path]!;
    return take(size, 8 + head.readUInt32LE(4) + Number(offset)).toString("utf8");
  } finally { closeSync(handle); }
}

/** A window with nothing but Obsidian's own style sheet, over which `wear` puts another. */
export async function bareObsidian() {
  if (!existsSync(asar)) throw new Error("Obsidian is not installed here: set OBSIDIAN_ASAR to its obsidian.asar");
  const appCss = ofObsidian("app.css"), { version } = JSON.parse(ofObsidian("package.json")) as { version: string };
  const chrome = await openChrome({ patience: 50_000 });
  try {
    const page = await chrome.page("about:blank");
    await page.run(css => {
      for (const id of ["obsidian", "look"]) document.head.append(Object.assign(document.createElement("style"), { id }));
      document.getElementById("obsidian")!.textContent = css;
    }, appCss);
    const wear = (css: string) => page.run(css => { document.body.replaceChildren(); document.body.removeAttribute("style"); document.getElementById("look")!.textContent = css; }, css);
    return { version, known: new Set(appCss.match(/--[\w-]+/g)), page, wear, close: chrome.close };
  } catch (error) { await chrome.close(); throw error; }
}
export type Bare = Awaited<ReturnType<typeof bareObsidian>>;

/** By which selectors Obsidian sets each of these variables on the body itself, in the order of its rules. */
export const placesOf = ({ page }: Bare, names: readonly string[]) => page.run((names: readonly string[]) => {
  document.body.className = "theme-light theme-dark mod-macos mod-windows mod-linux is-mobile is-phone is-tablet is-ios is-android is-translucent obsidian-app";
  const found = Object.fromEntries(names.map(name => [name, [] as string[]]));
  const walk = (rules: CSSRuleList) => {
    for (const rule of rules) {
      if (rule instanceof CSSStyleRule) {
        const selectors = rule.selectorText.match(/(?:[^,(]|\((?:[^()]|\([^()]*\))*\))+/g)!.map(one => one.trim());
        for (const name of rule.style) if (found[name]) found[name].push(...selectors.filter(one => document.body.matches(one)));
      } else if (rule instanceof CSSGroupingRule && (!(rule instanceof CSSMediaRule) || matchMedia(rule.conditionText).matches)) walk(rule.cssRules);
    }
  };
  walk(document.querySelector<HTMLStyleElement>("#obsidian")!.sheet!.cssRules);
  return Object.fromEntries(Object.entries(found).map(([name, all]) => [name, [...new Set(all)].filter(one => one !== "body")]));
}, names);
