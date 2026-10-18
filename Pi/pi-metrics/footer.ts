import { homedir } from "node:os";
import { isAbsolute, relative, sep } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type { ContextUsage, Theme } from "@earendil-works/pi-coding-agent";
import { sliceByColumn, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { effectiveRate, type Measurement, type MetricRecord, type RunRecord, type Totals } from "./metrics.ts";

export interface FooterState {
  cwd: string;
  branch: string | null;
  name?: string;
  model: string;
  thinking?: string;
  active?: Measurement;
  latest?: MetricRecord;
  run?: RunRecord;
  retainedEffectiveTps?: number | null;
  context: ContextUsage | null;
  totals: Totals;
  statuses: ReadonlyMap<string, string>;
  recordingError?: boolean;
  collapsed?: boolean;
}

export interface FooterLayout {
  lines: string[];
  /** Local terminal columns occupied by the first-row collapse button. */
  toggle: { start: number; end: number };
}

export function clean(text: string): string {
  return stripVTControlCharacters(text).replace(/[\x00-\x1f\x7f-\x9f]/g, " ").replace(/\s+/g, " ").trim();
}

export function formatTokens(n: number): string {
  if (n < 1000) return `${Math.round(n)}`;
  if (n < 1_000_000) return `${Number((n / 1000).toFixed(n < 10_000 ? 1 : 0))}k`;
  return `${Number((n / 1_000_000).toFixed(1))}M`;
}

export function formatTime(ms: number | null): string {
  if (ms === null) return "—";
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(2)}s`;
}

export function formatRate(tps: number | null): string {
  return tps === null ? "—" : `${tps.toFixed(1)} tok/s`;
}

function shortPath(cwd: string): string {
  const path = relative(homedir(), cwd);
  return path === "" ? "~" : !isAbsolute(path) && path !== ".." && !path.startsWith(`..${sep}`) ? `~${sep}${path}` : cwd;
}

/** Never grow the footer on resize. Omitted groups stay available in /metrics details. */
function fitGroups(groups: string[], width: number, theme: Theme): string {
  if (width <= 0 || !groups.length) return "";
  const separator = "   ";
  if (visibleWidth(groups.join(separator)) <= width) return groups.join(separator);
  const firstSuffix = groups.length > 1 ? `  … +${groups.length - 1}` : "";
  // Never replace the primary group (especially a warning) with a shorter,
  // lower-priority one merely because the latter happens to fit.
  if (visibleWidth(groups[0] + firstSuffix) > width) {
    return visibleWidth(firstSuffix) + 4 <= width
      ? truncateToWidth(groups[0], width - visibleWidth(firstSuffix), "…") + theme.fg("dim", firstSuffix)
      : truncateToWidth(groups[0], width, "…");
  }
  const selected = [groups[0]];
  let omitted = groups.length - 1;
  for (const group of groups.slice(1)) {
    const candidate = [...selected, group].join(separator);
    const suffix = omitted > 1 ? `  … +${omitted - 1}` : "";
    if (visibleWidth(candidate + suffix) <= width) {
      selected.push(group);
      omitted--;
    }
  }
  return selected.join(separator) + (omitted ? theme.fg("dim", `  … +${omitted}`) : "");
}

type Color = Parameters<Theme["fg"]>[0];
/** Symbols and muted labels stay light; values and the location anchor carry emphasis. */
const chips = (theme: Theme) => (icon: string, label: string, value: string, color: Color = "accent") =>
  `${theme.fg(color, icon)} ${theme.fg("muted", label)} ${theme.fg("text", theme.bold(value))}`;

function modelName(state: FooterState): string {
  let model = clean(state.model + (state.thinking ? ` · ${state.thinking}` : ""));
  const lastModel = state.latest ? `${state.latest.provider}/${state.latest.responseModel ?? state.latest.model}` : undefined;
  if (!state.active && lastModel && lastModel !== state.model) model += ` (last: ${clean(lastModel)})`;
  return model;
}

/** Preserve the working directory's tail, not only its home/prefix, in narrow windows. */
function location(state: FooterState, theme: Theme, width: number): string {
  if (width <= 0) return "";
  const path = clean(shortPath(state.cwd));
  const clipped = visibleWidth(path) <= width ? path : width < 2 ? "…" :
    "…" + sliceByColumn(path, visibleWidth(path) - width + 1, width - 1, true);
  let text = theme.fg("accent", theme.bold(clipped));
  for (const detail of [state.branch ? `⎇ ${clean(state.branch)}` : "", clean(state.name ?? "")].filter(Boolean)) {
    const next = text + theme.fg("dim", " · ") + theme.fg("muted", detail);
    if (visibleWidth(next) > width) break;
    text = next;
  }
  return text;
}

interface Status { text: string; idle: boolean; warning: boolean }
/** Exact known key/value pairs only: unfamiliar 'idle' messages may need attention. */
function statuses(state: FooterState): Status[] {
  const result = [...state.statuses.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => {
    const text = clean(value);
    return {
      text,
      idle: (key === "lsp" && text === "LSP: idle") || (key === "pi-background-task" && text === "0 bg tasks"),
      warning: /\b(?:error|failed|failure|warning|aborted|unavailable)\b|[⚠✖]/i.test(text),
    };
  }).filter(status => status.text);
  if (state.recordingError) result.unshift({ text: "Metrics could not be saved", idle: false, warning: true });
  return result.sort((a, b) => Number(b.warning) - Number(a.warning));
}

function statusLine(items: Status[], theme: Theme, width: number): string {
  return fitGroups(items.map(item => theme.fg(item.warning ? "warning" : "muted", item.text)), width, theme);
}

function header(state: FooterState, theme: Theme, width: number, activeStatuses: Status[]): FooterLayout {
  const arrow = state.collapsed ? "▸" : "▾";
  const label = width >= 72 ? `[${arrow} ${state.collapsed ? "Expand" : "Collapse"}]` : width >= 3 ? `[${arrow}]` : arrow;
  const toggleWidth = visibleWidth(label);
  const available = Math.max(0, width - toggleWidth - 2);
  const locationReserve = state.collapsed ? Math.min(18, Math.floor(available * .25)) : Math.min(24, Math.floor(available * .3));
  const rightLimit = Math.max(0, available - locationReserve - 3);
  let right = theme.fg("muted", modelName(state));
  if (state.collapsed) {
    const percent = state.context?.percent;
    const highContext = percent != null && percent >= 70;
    const context = theme.fg(percent != null && percent >= 90 ? "error" : highContext ? "warning" : "accent",
      `◫ CTX ${percent == null ? "?" : percent.toFixed(1)}%`);
    if (activeStatuses.length) {
      // Reserve high-context warnings independently of optional model/status text.
      const prefix = highContext ? truncateToWidth(context, rightLimit, "…") : "";
      const remaining = Math.max(0, rightLimit - (prefix ? visibleWidth(prefix) + 3 : 0));
      const status = statusLine(activeStatuses, theme, Math.min(remaining, Math.max(1, Math.floor(available * .55))));
      right = prefix + (prefix && status ? "   " : "") + status;
    } else {
      const full = context + "   " + right;
      right = visibleWidth(full) <= rightLimit ? full : truncateToWidth(context, rightLimit, "…");
    }
  }
  // Do not let a long model name crowd the location into a second row.
  const rightWidth = visibleWidth(right);
  const keepRight = rightWidth > 0 && rightWidth <= rightLimit;
  const left = location(state, theme, keepRight ? available - rightWidth - 3 : available);
  const content = keepRight ? left + " ".repeat(Math.max(3, available - visibleWidth(left) - rightWidth)) + right : left;
  const start = Math.max(0, width - toggleWidth);
  return {
    lines: [content + " ".repeat(Math.max(0, start - visibleWidth(content))) + theme.fg("accent", theme.bold(label))],
    toggle: { start, end: width },
  };
}

/** Activity TTFT, effective and observed throughput, and session token totals. */
function performanceGroups(state: FooterState, theme: Theme): string[] {
  const chip = chips(theme);
  const activity = state.run;
  const waiting = activity?.state === "running" && activity.ttftMs === null && activity.elapsedMs !== null;
  const ttft = waiting ? `… ${formatTime(activity.elapsedMs)}` : formatTime(activity?.ttftMs ?? null);
  const rate = activity ? activity.effectiveTps : state.latest ? effectiveRate(state.latest) : null;
  const retained = rate === null && state.retainedEffectiveTps != null;
  const tps = formatRate(rate ?? state.retainedEffectiveTps ?? null)
    + (retained ? " · last" : state.active ? " · pending" : activity?.state === "running" ? " · so far" : "");
  const observedRate = state.active?.liveTps;
  const sameActivity = !activity || (state.latest?.schemaVersion === 2 && state.latest.runId === activity.runId);
  const failure = activity?.aborted ? " · aborted"
    : !state.active && sameActivity && state.latest && ["error", "aborted", "deferred"].includes(state.latest.stopReason)
      ? ` · ${state.latest.stopReason}` : activity?.state === "interrupted" ? " · incomplete" : "";
  return [
    chip("◷", "TTFT", `${ttft} obs${failure}`),
    chip("↯", "EFF TPS", tps, "success"),
    ...(observedRate != null && observedRate > 0 ? [chip("⋯", "OBS TPS", `≈${formatRate(observedRate)}`)] : []),
    chip("↗", "IN", formatTokens(state.totals.input)),
    chip("↙", "OUT", formatTokens(state.totals.output)),
  ];
}

/** Context window fill, cache use and session cost. */
function usageGroups(state: FooterState, theme: Theme): string[] {
  const chip = chips(theme);
  const context = state.context;
  const percent = context?.percent ?? null;
  const contextColor = percent !== null && percent >= 90 ? "error" : percent !== null && percent >= 70 ? "warning" : "accent";
  const filled = percent === null ? 0 : Math.max(0, Math.min(6, Math.round(percent / 100 * 6)));
  const bar = percent === null ? "······" : "━".repeat(filled) + "╌".repeat(6 - filled);
  const capacity = context ? `${context.tokens === null ? "?" : formatTokens(context.tokens)}/${formatTokens(context.contextWindow)}` : "?/?";
  const contextText = `${percent === null ? "?" : percent.toFixed(1)}% · ${capacity}`;
  const prompt = state.latest ? state.latest.usage.input + state.latest.usage.cacheRead + state.latest.usage.cacheWrite : 0;
  const hit = prompt > 0 ? `${(state.latest!.usage.cacheRead / prompt * 100).toFixed(0)}%` : "—";
  return [
    `${theme.fg(contextColor, "◫")} ${theme.fg("muted", "CTX")} ${theme.fg(contextColor, bar)} ${theme.fg("text", theme.bold(contextText))}`,
    chip("◇", "COST", `$${state.totals.cost.toFixed(3)}`),
    chip("◈", "CACHE", `R ${formatTokens(state.totals.cacheRead)} · W ${formatTokens(state.totals.cacheWrite)} · HIT ${hit}`),
  ];
}

export function layoutFooter(state: FooterState, theme: Theme, width: number): FooterLayout {
  width = Math.max(0, Math.floor(width));
  if (!width) return { lines: [], toggle: { start: 0, end: 0 } };
  const activeStatuses = statuses(state).filter(status => !status.idle);
  const layout = header(state, theme, width, activeStatuses);
  if (!state.collapsed) {
    layout.lines.push(fitGroups(performanceGroups(state, theme), width, theme));
    const statusWidth = activeStatuses.length ? Math.min(Math.floor(width * .45),
      Math.max(24, visibleWidth(activeStatuses.map(status => status.text).join("   ")))) : 0;
    const status = statusLine(activeStatuses, theme, statusWidth);
    const usageWidth = Math.max(0, width - (status ? statusWidth + 3 : 0));
    const usage = fitGroups(usageGroups(state, theme), usageWidth, theme);
    layout.lines.push(status ? usageWidth < 4 ? statusLine(activeStatuses, theme, width) :
      usage + " ".repeat(Math.max(0, usageWidth - visibleWidth(usage))) + theme.fg("dim", " │ ") + status : usage);
  }
  layout.lines = layout.lines.map(line => truncateToWidth(line, width, "…"));
  return layout;
}

export function renderFooter(state: FooterState, theme: Theme, width: number): string[] {
  return layoutFooter(state, theme, width).lines;
}

/** Complete, copyable text. Native editor edits are discarded; nothing enters model context. */
export function footerDetails(state: FooterState, theme: Theme): string {
  return [
    "Location", clean(state.cwd), state.branch ? `Branch: ${clean(state.branch)}` : "Branch: unavailable",
    ...(state.name ? [`Session: ${clean(state.name)}`] : []), "", "Model", modelName(state),
    "", "Performance · current activity", ...performanceGroups(state, theme).map(clean),
    "", "Usage · whole session", ...usageGroups(state, theme).map(clean),
    "", "Extension statuses · includes known idle states",
    ...statuses(state).map(status => status.text + (status.idle ? " (hidden when idle)" : "")),
  ].join("\n");
}
