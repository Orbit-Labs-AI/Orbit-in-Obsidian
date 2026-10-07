import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Box, Text } from "@earendil-works/pi-tui";
import { createInputHandler, ENTRY_TYPE } from "./input.mjs";
import { displayText } from "../shared/preview.mjs";
import { createOutputHandler, OUTPUT_ENTRY_TYPE } from "./output.mjs";
import { createControls } from "./controls.mjs";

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
  const controls = createControls(pi);
  pi.on("input", createInputHandler(pi, controls));
  pi.on("turn_end", createOutputHandler(pi, controls));
}
