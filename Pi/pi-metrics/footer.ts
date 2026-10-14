import { homedir } from "node:os";
import { isAbsolute, relative, sep } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type { ContextUsage, Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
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

/** Groups wrap intact rather than hiding a metric behind a long model name. */
function pack(groups: string[], width: number): string[] {
  const separator = "   ";
  const lines: string[] = [];
  let line = "";
  for (const group of groups) {
    if (line && visibleWidth(line + separator + group) > width) {
      lines.push(line);
      line = "";
    }
    line = line ? line + separator + group : truncateToWidth(group, width);
  }
  if (line) lines.push(line);
  return lines;
}

type Color = Parameters<Theme["fg"]>[0];
/** A labeled value: icon, muted label, plain value. */
const chips = (theme: Theme) => (icon: string, label: string, value: string, color: Color = "accent") =>
  `${theme.fg(color, icon)} ${theme.fg("muted", label)} ${theme.fg("text", value)}`;

/** Location and session name on the left, model and thinking level on the right. */
function headerLines(state: FooterState, theme: Theme, width: number): string[] {
  const identity = [shortPath(state.cwd), state.branch ? `⎇ ${state.branch}` : "", state.name ?? ""].filter(Boolean).map(clean).join(" · ");
  let model = clean(state.model + (state.thinking ? ` · ${state.thinking}` : ""));
  const lastModel = state.latest ? `${state.latest.provider}/${state.latest.responseModel ?? state.latest.model}` : undefined;
  if (!state.active && lastModel && lastModel !== state.model) model += ` (last: ${clean(lastModel)})`;
  const gap = width - visibleWidth(identity) - visibleWidth(model);
  return gap >= 3
    ? [theme.fg("dim", identity) + " ".repeat(gap) + theme.fg("muted", model)]
    : [truncateToWidth(theme.fg("dim", identity), width), truncateToWidth(theme.fg("muted", model), width)];
}

/** Activity TTFT, effective and observed throughput, and session token totals. */
function performanceLines(state: FooterState, theme: Theme, width: number): string[] {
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
  return pack([
    chip("◷", "TTFT", `${ttft} obs${failure}`),
    chip("↯", "EFF TPS", tps, "success"),
    ...(observedRate != null && observedRate > 0 ? [chip("⋯", "OBS TPS", `≈${formatRate(observedRate)}`)] : []),
    chip("↗", "IN", formatTokens(state.totals.input)),
    chip("↙", "OUT", formatTokens(state.totals.output)),
  ], width);
}

/** Context window fill, cache use and session cost. */
function usageLines(state: FooterState, theme: Theme, width: number): string[] {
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
  return pack([
    `${theme.fg(contextColor, "◫")} ${theme.fg("muted", "CTX")} ${theme.fg(contextColor, bar)} ${theme.fg("text", contextText)}`,
    chip("◈", "CACHE", `R ${formatTokens(state.totals.cacheRead)} · W ${formatTokens(state.totals.cacheWrite)} · HIT ${hit}`),
    chip("◇", "COST", `$${state.totals.cost.toFixed(3)}`),
  ], width);
}

export function renderFooter(state: FooterState, theme: Theme, width: number): string[] {
  if (width <= 0) return [];
  const statuses = [...state.statuses.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, text]) => clean(text)).filter(Boolean);
  if (state.recordingError) statuses.unshift("Metrics could not be saved");
  return [
    ...headerLines(state, theme, width), ...performanceLines(state, theme, width), ...usageLines(state, theme, width),
    ...pack(statuses.map(s => theme.fg("muted", s)), width),
  ].map(line => truncateToWidth(line, width));
}
