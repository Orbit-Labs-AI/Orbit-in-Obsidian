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
function pack(groups: string[], width: number, separator = "   "): string[] {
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

export function renderFooter(state: FooterState, theme: Theme, width: number): string[] {
  if (width <= 0) return [];
  const fg = (color: Parameters<Theme["fg"]>[0], text: string) => theme.fg(color, text);
  const chip = (icon: string, label: string, value: string, color: Parameters<Theme["fg"]>[0] = "accent") =>
    `${fg(color, icon)} ${fg("muted", label)} ${fg("text", value)}`;
  const identity = [shortPath(state.cwd), state.branch ? `⎇ ${state.branch}` : "", state.name ?? ""].filter(Boolean).map(clean).join(" · ");
  let model = clean(state.model + (state.thinking ? ` · ${state.thinking}` : ""));
  const lastModel = state.latest ? `${state.latest.provider}/${state.latest.responseModel ?? state.latest.model}` : undefined;
  if (!state.active && lastModel && lastModel !== state.model) model += ` (last: ${clean(lastModel)})`;
  const gap = width - visibleWidth(identity) - visibleWidth(model);
  const header = gap >= 3
    ? [fg("dim", identity) + " ".repeat(gap) + fg("muted", model)]
    : [truncateToWidth(fg("dim", identity), width), truncateToWidth(fg("muted", model), width)];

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
  const performance = pack([
    chip("◷", "TTFT", `${ttft} obs${failure}`),
    chip("↯", "EFF TPS", tps, "success"),
    ...(observedRate != null && observedRate > 0 ? [chip("⋯", "OBS TPS", `≈${formatRate(observedRate)}`)] : []),
    chip("↗", "IN", formatTokens(state.totals.input)),
    chip("↙", "OUT", formatTokens(state.totals.output)),
  ], width);

  const context = state.context;
  const percent = context?.percent ?? null;
  const contextColor = percent !== null && percent >= 90 ? "error" : percent !== null && percent >= 70 ? "warning" : "accent";
  const filled = percent === null ? 0 : Math.max(0, Math.min(6, Math.round(percent / 100 * 6)));
  const bar = percent === null ? "······" : "━".repeat(filled) + "╌".repeat(6 - filled);
  const capacity = context ? `${context.tokens === null ? "?" : formatTokens(context.tokens)}/${formatTokens(context.contextWindow)}` : "?/?";
  const contextText = `${percent === null ? "?" : percent.toFixed(1)}% · ${capacity}`;
  const prompt = state.latest ? state.latest.usage.input + state.latest.usage.cacheRead + state.latest.usage.cacheWrite : 0;
  const hit = prompt > 0 ? `${(state.latest!.usage.cacheRead / prompt * 100).toFixed(0)}%` : "—";
  const usage = pack([
    `${fg(contextColor, "◫")} ${fg("muted", "CTX")} ${fg(contextColor, bar)} ${fg("text", contextText)}`,
    chip("◈", "CACHE", `R ${formatTokens(state.totals.cacheRead)} · W ${formatTokens(state.totals.cacheWrite)} · HIT ${hit}`),
    chip("◇", "COST", `$${state.totals.cost.toFixed(3)}`),
  ], width);
  const statuses = [...state.statuses.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, text]) => clean(text)).filter(Boolean);
  if (state.recordingError) statuses.unshift("Metrics could not be saved");
  return [...header, ...performance, ...usage, ...pack(statuses.map(s => fg("muted", s)), width)].map(line => truncateToWidth(line, width));
}
