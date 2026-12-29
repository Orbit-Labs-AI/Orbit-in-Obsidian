import {
  parseNoteWidth, settingTextWidthDefault, TEXT_WIDTH_BASE_PX, TEXT_WIDTH_MAX, TEXT_WIDTH_MAX_PX,
  TEXT_WIDTH_MIN, TEXT_WIDTH_STEP_PX, type ResolvedTextWidth, type TextWidthSource,
} from "../../contracts/layout.ts";
import { deviceSettings, personSettings, settings, type Look } from "../../kernel/index.ts";

export { parseNoteWidth };

export const clampScale = (value: number): number => Math.min(TEXT_WIDTH_MAX, Math.max(TEXT_WIDTH_MIN, Math.round(value)));
export const scaleToPixels = (value: number): number => TEXT_WIDTH_BASE_PX + clampScale(value) * TEXT_WIDTH_STEP_PX;
export const pixelsToScale = (pixels: number): number =>
  clampScale((Math.min(TEXT_WIDTH_MAX_PX, Math.max(TEXT_WIDTH_BASE_PX, Math.round(pixels))) - TEXT_WIDTH_BASE_PX) / TEXT_WIDTH_STEP_PX);

export function resolveFallbackSource(look: Look & { readonly me: string; readonly workspace: { readonly kind: "solo" | "team" } }): Exclude<TextWidthSource, "note"> {
  const key = settingTextWidthDefault.id;
  if ((look.get(deviceSettings, "layout")?.values[key] ?? null) !== null) return "device";
  const mine = personSettings("layout", look.workspace.kind === "solo", look.me);
  if (mine !== undefined && (look.get(settings, mine)?.values[key] ?? null) !== null) return "person";
  if (look.workspace.kind === "team" && (look.get(settings, "layout")?.values[key] ?? null) !== null) return "team";
  return "normal";
}

export function resolveTextWidth(
  look: Look & { readonly me: string; readonly workspace: { readonly kind: "solo" | "team" }; setting<T>(of: { readonly id: string; readonly normal: T }): T },
  noteOverride: number | null = null,
): ResolvedTextWidth {
  const fallbackValue = pixelsToScale(look.setting(settingTextWidthDefault));
  const fallbackSource = resolveFallbackSource(look);
  const cleanNote = noteOverride !== null ? clampScale(noteOverride) : null;
  const value = cleanNote ?? fallbackValue;
  return { value, pixels: scaleToPixels(value), source: cleanNote !== null ? "note" : fallbackSource, noteOverride: cleanNote, fallbackValue, fallbackSource };
}

export const isActiveDeviceWidth = (resolved: ResolvedTextWidth): boolean =>
  resolved.fallbackSource !== "normal" || resolved.fallbackValue > TEXT_WIDTH_MIN;
