import { getLanguage } from "obsidian";
import type { LanguageChoice } from "../contracts/ui.ts";
import type { Language } from "../kernel/index.ts";

export function readLanguage(choice: LanguageChoice = "obsidian"): Language {
  if (choice !== "obsidian") return choice === "zh-CN" ? "zh" : "en";
  return getLanguage().toLowerCase().startsWith("zh") ? "zh" : "en";
}
