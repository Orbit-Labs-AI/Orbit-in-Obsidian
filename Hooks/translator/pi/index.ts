import { getMarkdownTheme, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Box, Input, Markdown, SelectList, SettingsList, Spacer, Text, decodeKittyPrintable, fuzzyFilter, matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
// Pi loads this entry through jiti with moduleCache disabled. Use its synchronous
// require for the entire local graph: static ESM imports of .mjs dependencies
// enter Node's native module cache and otherwise survive /reload after upgrades.
const { createInputHandler, ENTRY_TYPE } = require("./input.mjs");
const { createOutputHandler, OUTPUT_ENTRY_TYPE } = require("./output.mjs");
const { createTranslationCard } = require("./card.mjs");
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
  // Machine-owned runs opt out before controls, config, history or hooks can
  // interfere. This process-local switch never changes interactive defaults.
  if (process.env.TRANSLATOR_PI_BYPASS === "1") return;

  // The prompt card holds only the Chinese original and the answer card only the
  // Chinese translation: the English of each is already in the transcript.
  for (const type of [ENTRY_TYPE, OUTPUT_ENTRY_TYPE]) pi.registerEntryRenderer<TranslationEntry>(type, (entry, { expanded }, theme) =>
    createTranslationCard(entry.data, { output: type === OUTPUT_ENTRY_TYPE, expanded }, theme,
      { Box, Text, Spacer, Markdown, markdownTheme: getMarkdownTheme() }));
  const controls = createControls(pi, {
    createWidget: (tui, theme, options) => createToggleWidget(tui, theme, options, { visibleWidth, truncateToWidth }),
    createPanel: (tui, theme, keybindings, options) => createSettingsPanel(tui, theme, keybindings, options,
      { SettingsList, SelectList, Input, decodeKittyPrintable, fuzzyFilter, matchesKey, truncateToWidth }),
    cancelTranslations,
  });
  const input = createInputHandler(pi, controls);
  const output = createOutputHandler(pi, controls);
  pi.on("input", input);
  pi.on("message_start", input.messageStart);
  pi.on("message_end", input.messageEnd);
  // User message_end precedes persistence. These ordered boundaries publish
  // only after its row exists, before any following message can bury the card.
  pi.on("before_provider_request", (_event, ctx) => input.flush(ctx));
  pi.on("agent_end", (_event, ctx) => input.flush(ctx));
  pi.on("agent_settled", input.settled);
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
  pi.on("session_before_switch", (_event, ctx) => invalidateTranslations(ctx));
  pi.on("session_before_fork", (_event, ctx) => invalidateTranslations(ctx));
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
