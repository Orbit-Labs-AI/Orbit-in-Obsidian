import { effect } from "@preact/signals";
import { createElement } from "preact";
import { state } from "../../../src/ui/component.ts";
import { mount } from "../../../src/ui/index.ts";
import type { Language } from "../../../src/ui/words.ts";
import themes from "../host/themes.json" with { type: "json" };
import { bench } from "./bench.ts";
import { Book, type Settings } from "./book.ts";
import { pageHost } from "./host.ts";

/** Puts on a recorded theme, and a size of text that a person has chosen. */
function wear(name: string, size: string) {
  document.body.className = `theme-${name.endsWith("-dark") ? "dark" : "light"} mod-macos`;
  document.body.style.cssText = Object.entries((themes as Record<string, Record<string, string>>)[name] ?? {}).map(([key, value]) => `${key}:${value}`).join(";");
  document.body.style.setProperty("--font-text-size", `${size}px`);
}

/** The page outside Obsidian, such as `?theme=minimal-dark&lang=en&size=20&width=360#editable-word`. What is chosen on it stays in its address. */
export function start() {
  const asked = new URLSearchParams(location.search), language = (asked.get("lang") ?? "zh") as Language, around = pageHost(language);
  const bare = asked.has("bare");
  const settings: Settings = { theme: state(asked.get("theme") ?? (bare ? "default-light" : "orbit-light")), language: around.host.language as Settings["language"], size: state(asked.get("size") ?? "16"), width: state(asked.get("width") ?? ""), page: state(location.hash.slice(1) || "start") };
  const applyLook = (name: string, size: string) => { wear(name, size); around.bumpCss(); };
  effect(() => { applyLook(settings.theme.value, settings.size.value); });
  effect(() => {
    document.documentElement.lang = settings.language.value === "zh" ? "zh-CN" : "en";
    if (bare) return;
    const { theme, language, size, width, page } = settings;
    history.replaceState(null, "", `?${new URLSearchParams({ theme: theme.value, lang: language.value, size: size.value, ...width.value ? { width: width.value } : {} })}#${page.value}`);
  });
  addEventListener("hashchange", () => { settings.page.value = location.hash.slice(1) || "start"; });
  if (!bare) mount(around.host, document.body, () => createElement(Book, { settings }));
  Object.assign(window, { orbit: { ...bench(around), wear: applyLook, settings } });
}
