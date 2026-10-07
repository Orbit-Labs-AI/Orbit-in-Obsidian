import { loadConfig } from "../shared/core.mjs";
import { modeSummary, modeValue } from "../shared/modes.mjs";

export const STATE_TYPE = "translation-mode";
export const CONTROLS = [
  { command: "translate", key: "ctrl+alt+t", field: "enabled", button: "Input EN", label: "Input translation" },
  { command: "translate-language", key: "ctrl+alt+l", field: "appendLanguageInstruction", button: "Language", label: "English reasoning / Chinese final instruction" },
  { command: "translate-output", key: "ctrl+alt+y", field: "outputEnabled", button: "Output ZH", label: "Display-only Chinese output translation" },
];
export const WIDGET_KEY = "translation-controls";
export function createControls(pi, { createWidget } = {}) {
  let widget, activeContext, widgetOwner;
  const getConfig = (ctx) => {
    const config = loadConfig();
    for (const e of ctx.sessionManager.getBranch?.() || []) {
      if (e.type !== "custom" || e.customType !== STATE_TYPE) continue;
      for (const { field } of CONTROLS) if (typeof e.data?.[field] === "boolean") config[field] = e.data[field];
    }
    if (process.env.AGENT_TRANSLATE_DISABLE === "1") config.enabled = false;
    return config;
  };
  const notify = (ctx, text, level) => {
    try { if (ctx.hasUI) ctx.ui.notify(text, level); } catch { /* A removed UI must not reject a click. */ }
  };
  const status = (ctx) => {
    activeContext = ctx;
    if (!ctx.hasUI) return;
    const config = getConfig(ctx);
    widget?.update(config, process.env.AGENT_TRANSLATE_DISABLE === "1");
    // The bar replaces the duplicate footer summary; RPC keeps its text status.
    ctx.ui.setStatus(STATE_TYPE, widget ? undefined : modeSummary(config));
  };
  const refresh = (ctx, report = false) => {
    try { status(ctx); } catch (error) {
      try {
        widget?.update(undefined);
        if (ctx.hasUI) ctx.ui.setStatus(STATE_TYPE, widget ? undefined : "Translation controls unavailable; check config");
      } catch { /* Input/output handlers retain their own failure boundaries. */ }
      if (report) notify(ctx, error.message, "warning");
    }
  };
  const change = (control, arg, ctx, announce = true) => {
    try {
      const config = getConfig(ctx);
      arg = arg.trim().toLowerCase();
      if (arg !== "status") {
        pi.appendEntry(STATE_TYPE, { [control.field]: modeValue(arg, config[control.field]) });
      }
      status(ctx);
      if (announce) notify(ctx, modeSummary(getConfig(ctx)), "info");
    } catch (error) {
      refresh(ctx);
      notify(ctx, error.message, "warning");
    }
  };
  for (const control of CONTROLS) {
    pi.registerCommand(control.command, {
      description: `${control.label}: on/off/toggle/status (${control.key})`,
      handler: async (arg, ctx) => change(control, arg, ctx),
    });
    pi.registerShortcut(control.key, {
      description: `Toggle ${control.label.toLowerCase()}`,
      handler: async (ctx) => change(control, "toggle", ctx),
    });
  }
  pi.on("session_start", (_e, ctx) => {
    widget?.dispose();
    widget = undefined;
    activeContext = ctx;
    const owner = widgetOwner = {};
    if (ctx.mode === "tui" && ctx.hasUI && createWidget) {
      ctx.ui.setWidget(WIDGET_KEY, (tui, theme) => {
        widget = createWidget(tui, theme, {
          controls: CONTROLS,
          onToggle: (field) => {
            const control = CONTROLS.find((item) => item.field === field);
            if (control && activeContext && widgetOwner === owner) change(control, "toggle", activeContext, false);
          },
        });
        return widget;
      }, { placement: "belowEditor" });
    }
    refresh(ctx, true);
  });
  // Refresh snapshots at request/lifecycle boundaries, not on every streamed token.
  pi.on("input", (_e, ctx) => { refresh(ctx); });
  pi.on("agent_end", (_e, ctx) => { refresh(ctx); });
  pi.on("session_tree", (_e, ctx) => { refresh(ctx, true); });
  pi.on("session_shutdown", (_e, ctx) => {
    widgetOwner = undefined;
    activeContext = undefined;
    widget?.dispose();
    widget = undefined;
    if (ctx.hasUI) {
      if (ctx.mode === "tui" && createWidget) ctx.ui.setWidget(WIDGET_KEY, undefined);
      ctx.ui.setStatus(STATE_TYPE, undefined);
    }
  });
  return { getConfig, status };
}
