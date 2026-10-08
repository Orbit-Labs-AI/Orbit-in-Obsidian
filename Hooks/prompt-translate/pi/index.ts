import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Box, Text, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
// Pi loads this entry through jiti with moduleCache disabled. Use its synchronous
// require for the entire local graph: static ESM imports of .mjs dependencies
// enter Node's native module cache and otherwise survive /reload after upgrades.
const { createInputHandler, ENTRY_TYPE } = require("./input.mjs");
const { displayText } = require("../shared/preview.mjs");
const { createOutputHandler, OUTPUT_ENTRY_TYPE } = require("./output.mjs");
const { createControls } = require("./controls.mjs");
const { createToggleWidget } = require("./widget.mjs");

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
      output ? "Chinese output translation · display only" : data.error ? "Prompt not sent · translation unavailable" :
        `Prompt translation · ${data.reused ? "reused from history · no model call" : "automatic"}`), 0, 0));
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
  });
  const input = createInputHandler(pi, controls);
  pi.on("input", input);
  pi.on("session_shutdown", () => input.dispose());
  const cancelInput = async (ctx: ExtensionContext) => {
    const count = input.cancel();
    try {
      if (ctx.hasUI) ctx.ui.notify(count ? "Prompt translation cancelled. Prompt NOT sent." : "No pending prompt translation.", "info");
    } catch { /* Cancellation must succeed even if the UI has been removed. */ }
  };
  // A separate extension command works while Pi considers input preprocessing
  // idle. It does not pretend to fix the SDK's missing preflight abort signal.
  pi.registerCommand("translate-cancel", {
    description: "Cancel pending prompt translations without sending them (ctrl+alt+c)",
    handler: async (_args, ctx) => cancelInput(ctx),
  });
  pi.registerShortcut("ctrl+alt+c", { description: "Cancel pending prompt translations", handler: cancelInput });
  pi.on("turn_end", createOutputHandler(pi, controls));
}
