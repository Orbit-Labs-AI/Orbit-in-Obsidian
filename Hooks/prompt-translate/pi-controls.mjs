import { loadConfig } from "./core.mjs";

export const STATE_TYPE = "translation-mode";
export const CONTROLS = [
  { command: "translate", key: "ctrl+alt+t", field: "enabled", label: "Input translation" },
  { command: "translate-language", key: "ctrl+alt+l", field: "appendLanguageInstruction", label: "English reasoning / Chinese final instruction" },
  { command: "translate-output", key: "ctrl+alt+y", field: "outputEnabled", label: "Display-only Chinese output translation" },
];
export function modeValue(arg, current) {
  if (!arg || arg === "toggle") return !current;
  if (arg === "on") return true;
  if (arg === "off") return false;
  throw new Error("Use on, off, toggle, or status");
}
export function modeSummary(config) {
  return `Translation: input ${config.enabled ? "ON" : "OFF (original)"} · language instruction ${config.appendLanguageInstruction ? "ON" : "OFF"} · output ${config.outputEnabled ? "ON" : "OFF"}`;
}

export function createControls(pi) {
  const getConfig = (ctx) => {
    const config = loadConfig();
    for (const e of ctx.sessionManager.getBranch?.() || []) {
      if (e.type !== "custom" || e.customType !== STATE_TYPE) continue;
      for (const { field } of CONTROLS) if (typeof e.data?.[field] === "boolean") config[field] = e.data[field];
    }
    if (process.env.AGENT_TRANSLATE_DISABLE === "1") config.enabled = false;
    return config;
  };
  const status = (ctx) => {
    if (ctx.hasUI) ctx.ui.setStatus(STATE_TYPE, modeSummary(getConfig(ctx)));
  };
  for (const control of CONTROLS) {
    const handler = async (arg, ctx) => {
      try {
        const config = getConfig(ctx);
        arg = arg.trim().toLowerCase();
        if (arg !== "status") {
          pi.appendEntry(STATE_TYPE, { [control.field]: modeValue(arg, config[control.field]) });
        }
        status(ctx);
        if (ctx.hasUI) ctx.ui.notify(modeSummary(getConfig(ctx)), "info");
      } catch (error) {
        if (ctx.hasUI) ctx.ui.notify(error.message, "warning");
      }
    };
    pi.registerCommand(control.command, { description: `${control.label}: on/off/toggle/status (${control.key})`, handler });
    pi.registerShortcut(control.key, { description: `Toggle ${control.label.toLowerCase()}`, handler: (ctx) => handler("toggle", ctx) });
  }
  pi.on("session_start", async (_e, ctx) => {
    try { status(ctx); } catch (error) { if (ctx.hasUI) ctx.ui.notify(error.message, "warning"); }
  });
  pi.on("session_tree", async (_e, ctx) => { try { status(ctx); } catch { /* input fails closed */ } });
  return { getConfig, status };
}
