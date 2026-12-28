import type { Language } from "../../../src/ui/words.ts";
import { bench } from "./bench.ts";
import { openGallery } from "./gallery.ts";
import { pageHost } from "./host.ts";

type Themes = Record<string, Record<string, string>>;

/** The page outside Obsidian: `?theme=minimal-dark&lang=en&font=20` or by the choices on top. */
export async function start() {
  const asked = new URLSearchParams(location.search), themes = await (await fetch("../host/themes.json")).json() as Themes;
  const language = (asked.get("lang") ?? "zh") as Language, theme = asked.get("theme") ?? "default-light";
  const wear = (name: string) => {
    document.body.className = `theme-${name.endsWith("-dark") ? "dark" : "light"} mod-macos`;
    document.body.style.cssText = Object.entries(themes[name] ?? {}).map(([key, value]) => `${key}:${value}`).join(";");
    if (asked.has("font")) for (const size of ["--font-text-size", "--font-ui-smaller", "--font-ui-small", "--font-ui-medium"]) document.body.style.setProperty(size, `${asked.get("font")}px`);
  };
  wear(theme);
  document.documentElement.lang = language === "zh" ? "zh-CN" : "en";
  if (!asked.has("bare")) bar(Object.keys(themes), theme, language);
  const around = pageHost(language), gallery = asked.has("bare") ? null : openGallery(around.host, document.body);
  Object.assign(window, { orbit: { ...bench(around), gallery, wear } });
}

function bar(themes: readonly string[], theme: string, language: Language) {
  const nav = document.createElement("nav");
  nav.className = "gallery-bar";
  const choose = (name: string, values: readonly string[], now: string) => {
    const select = document.createElement("select");
    select.name = name;
    for (const value of values) select.append(new Option(value, value, false, value === now));
    select.onchange = () => { const next = new URLSearchParams(location.search); next.set(name, select.value); location.search = next.toString(); };
    nav.append(select);
  };
  choose("theme", themes, theme);
  choose("lang", ["zh", "en"], language);
  choose("font", ["14", "16", "20"], new URLSearchParams(location.search).get("font") ?? "16");
  document.body.append(nav);
}
