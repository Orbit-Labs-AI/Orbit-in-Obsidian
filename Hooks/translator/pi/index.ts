import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Box, Input, SelectList, SettingsList, Text, decodeKittyPrintable, fuzzyFilter, matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
// Pi loads this entry through jiti with moduleCache disabled. Use its synchronous
// require for the entire local graph: static ESM imports of .mjs dependencies
// enter Node's native module cache and otherwise survive /reload after upgrades.
const { createInputHandler, ENTRY_TYPE } = require("./input.mjs");
const { displayText } = require("../shared/preview.mjs");
const { noticeTitle } = require("../shared/features.mjs");
const { createOutputHandler, OUTPUT_ENTRY_TYPE } = require("./output.mjs");
const { createControls } = require("./controls.mjs");
const { createToggleWidget } = require("./widget.mjs");
const { createSettingsPanel } = require("./settings.mjs");

interface TranslationEntry {
  original: string;
  translated?: string;
  error?: string;
  model?: string;
  thinkingLevel?: string;
  requestId?: string;
  traceFile?: string;
  submitted?: string;
  reused?: boolean;
  direction?: string;
}

export default function (pi: ExtensionAPI) {
  for (const type of [ENTRY_TYPE, OUTPUT_ENTRY_TYPE]) pi.registerEntryRenderer<TranslationEntry>(type, (entry, { expanded }, theme) => {
    const data = entry.data;
    if (!data) return new Text("English translation unavailable", 1, 0);
    const output = type === OUTPUT_ENTRY_TYPE;
    const box = new Box(1, 1, (line) => theme.bg("customMessageBg", line));
    box.addChild(new Text(theme.fg(data.error ? "warning" : "accent",
      noticeTitle(output ? "output" : "input", { reused: data.reused, error: Boolean(data.error) })), 0, 0));
    // Both full prompts are always visible, including when the card is collapsed.
    box.addChild(new Text(theme.fg("accent", output ? "Original answer" : "Original prompt"), 0, 1));
    box.addChild(new Text(displayText(data.original), 0, 0));
    box.addChild(new Text(theme.fg(data.error ? "warning" : "accent",
      data.error ? "Translation error" : output ? "Chinese translation (not sent to model)" : "English translation"), 0, 1));
    box.addChild(new Text(displayText(data.error || data.translated || ""), 0, 0));
    if (data.submitted && data.submitted !== data.translated) {
      box.addChild(new Text(theme.fg("accent", "Appended instruction (sent to model)"), 0, 1));
      box.addChild(new Text(displayText(data.submitted.slice((data.translated || "").length)), 0, 0));
    }
    if (expanded) {
      if (data.model) box.addChild(new Text(theme.fg("dim", `Translator: ${displayText(data.model)}${data.thinkingLevel ? ` · thinking ${displayText(data.thinkingLevel)}` : ""}`), 0, 1));
      if (data.requestId) box.addChild(new Text(theme.fg("dim", `Trace ID: ${displayText(data.requestId)}`), 0, 0));
      if (data.traceFile) box.addChild(new Text(theme.fg("dim", `Local trace: ${displayText(data.traceFile)}`), 0, 0));
    }
    return box;
  });
  const controls = createControls(pi, {
    createWidget: (tui, theme, options) => createToggleWidget(tui, theme, options, { visibleWidth, truncateToWidth }),
    createPanel: (tui, theme, keybindings, options) => createSettingsPanel(tui, theme, keybindings, options,
      { SettingsList, SelectList, Input, decodeKittyPrintable, fuzzyFilter, matchesKey, truncateToWidth }),
    cancelTranslations,
  });
  const input = createInputHandler(pi, controls);
  const output = createOutputHandler(pi, controls);
  pi.on("input", input);
  pi.on("turn_end", output);
  const clearStatuses = (ctx: ExtensionContext) => {
    try {
      if (ctx.hasUI) {
        ctx.ui.setStatus(ENTRY_TYPE, undefined);
        ctx.ui.setStatus(OUTPUT_ENTRY_TYPE, undefined);
      }
    } catch { /* A stale UI must not keep a translation alive. */ }
  };
  const invalidateTranslations = (ctx: ExtensionContext) => {
    input.invalidate();
    output.invalidate();
    clearStatuses(ctx);
  };
  // Invalidate before the leaf changes: a preceding post-navigation handler
  // may await work and otherwise leave late results targeting the new branch.
  pi.on("session_before_tree", (_event, ctx) => invalidateTranslations(ctx));
  pi.on("session_tree", (_event, ctx) => invalidateTranslations(ctx));
  pi.on("session_shutdown", (_event, ctx) => {
    input.dispose();
    output.dispose();
    clearStatuses(ctx);
  });
  // Own both directions independently of Pi's operation signal: idle input
  // preprocessing is not part of the main agent's abort lifetime.
  function cancelTranslations(ctx: ExtensionContext) {
    const inputs = input.cancel(), outputs = output.cancel();
    try {
      const messages = [
        ...(inputs ? [`Cancelled ${inputs} input translation(s). Prompt NOT sent.`] : []),
        ...(outputs ? [`Cancelled ${outputs} output translation(s). Original answer retained.`] : []),
      ];
      if (ctx.hasUI) ctx.ui.notify(messages.join(" ") || "No pending translations.", "info");
    } catch { /* Cancellation must succeed even if the UI has been removed. */ }
  }
  pi.registerShortcut("ctrl+alt+c", {
    description: "Cancel pending input and output translations",
    handler: async (ctx) => cancelTranslations(ctx),
  });
}
