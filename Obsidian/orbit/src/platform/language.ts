import { getLanguage } from "obsidian";
import type { LanguageChoice } from "../contracts/ui.ts";
import type { Language } from "../kernel/index.ts";

export function readLocale(choice: LanguageChoice = "obsidian"): string {
  return choice === "obsidian" ? getLanguage() : choice;
}

export function readLanguage(choice: LanguageChoice = "obsidian"): Language {
  return readLocale(choice).toLowerCase().startsWith("zh") ? "zh" : "en";
}
