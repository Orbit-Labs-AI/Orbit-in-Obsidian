import { getMarkdownTheme, InteractiveMode, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Box, Editor, Input, Markdown, SelectList, SettingsList, Spacer, Text, decodeKittyPrintable, fuzzyFilter, matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
// Pi loads this entry through jiti with moduleCache disabled. Use its synchronous
// require for the entire local graph: static ESM imports of .mjs dependencies
// enter Node's native module cache and otherwise survive /reload after upgrades.
const { createInputHandler, ENTRY_TYPE, QUEUE_KEY } = require("./input.mjs");
const { createOutputHandler, OUTPUT_ENTRY_TYPE } = require("./output.mjs");
const { originalsInEditor, originalsInHistory } = require("./history.mjs");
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
  answerStart?: string;
}

// The TUI Pi that started this one directly, as its Translator marked itself: read
// once per process, so a /reload, which sets the marker for this process, does not
// change it. A subagent tool runs such a child in JSON mode (`--mode json -p`).
const PARENT = Symbol.for("orbit-labs.translator.parent");
const inherited = ((globalThis as any)[PARENT] ??= { pid: process.env.TRANSLATOR_PI_PARENT }).pid;
const nestedRun = inherited === String(process.ppid);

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
  // A subagent run of a TUI Pi: nobody sees its translations, so it is left as it
  // is, in both directions. A person's own `pi -p` (from the shell) translates.
  input.nested = output.nested = (ctx: ExtensionContext) => nestedRun && ctx.mode === "json";
  // The editor history keeps the originals when Pi refills it from English rows.
  const originals = originalsInHistory(Editor, InteractiveMode);
  // /tree and /fork put a prompt's stored English in the editor; its original takes its place.
  const editorOriginals = originalsInEditor(Editor);
  let unlisten: (() => void) | undefined;
  input.onDelivered = (data: TranslationEntry) => originals.remember([{ type: "custom", customType: ENTRY_TYPE, data: { ...data, status: "translated" } }]);
  pi.on("session_start", (event, ctx) => {
    originals.remember(ctx.sessionManager.getEntries());
    if (event.reason === "fork") editorOriginals.moved();
    unlisten?.();
    unlisten = undefined;
    if (ctx.mode === "tui" && ctx.hasUI) {
      process.env.TRANSLATOR_PI_PARENT = String(process.pid);
      // Esc or Alt+Up puts Pi's queue back in the editor; the originals follow.
      unlisten = ctx.ui.onTerminalInput?.(() => { input.afterKey(ctx); return undefined; });
    }
  });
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
        ctx.ui.setWidget(QUEUE_KEY, undefined);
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
  // Pi refills a switched-to session's history before its session_start.
  pi.on("session_before_switch", (event, ctx) => { originals.rememberFile(event.targetSessionFile); invalidateTranslations(ctx); });
  pi.on("session_before_fork", (event, ctx) => { editorOriginals.arm(ctx, event.entryId); invalidateTranslations(ctx); });
  pi.on("session_before_tree", (event, ctx) => { editorOriginals.arm(ctx, event.preparation?.targetId); invalidateTranslations(ctx); });
  pi.on("session_tree", (_event, ctx) => { invalidateTranslations(ctx); editorOriginals.moved(); });
  pi.on("session_shutdown", (_event, ctx) => {
    unlisten?.();
    input.dispose();
    output.dispose();
    clearStatuses(ctx);
  });
  // Own both directions independently of Pi's operation signal: idle input
  // preprocessing is not part of the main agent's abort lifetime, and an
  // answer's translation outlives its turn.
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
