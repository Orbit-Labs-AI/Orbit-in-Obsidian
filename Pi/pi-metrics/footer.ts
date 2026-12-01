import { homedir } from "node:os";
import { isAbsolute, relative, sep } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type { ContextUsage, Theme } from "@earendil-works/pi-coding-agent";
import { sliceByColumn, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { effectiveRate, type Measurement, type MetricRecord, type RunRecord, type Totals } from "./metrics.ts";
import { agentRate, summarizeAgents, type AgentView } from "./agents.ts";
import { translatorUsage, type TranslatorSummary } from "./translator.ts";

export const NATIVE_ACCOUNTING_NOTE = "Native totals update as usage is recorded, including reported tool/child usage. Workbench child usage is already included via top-level tool usage; detail reports are breakdowns, never added again.";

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
  /** Active branch's latest real cache hit percentage (0..100), or null when unavailable. */
  cacheHit?: number | null;
  statuses: ReadonlyMap<string, string>;
  recordingError?: boolean;
  collapsed?: boolean;
  agents?: AgentView;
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

export function formatCacheHit(hit: number | null): string {
  return hit === null || !Number.isFinite(hit) ? "—" : `${hit.toFixed(0)}%`;
}

function shortPath(cwd: string): string {
  const path = relative(homedir(), cwd);
  if (path === "") return "~";
  if (!isAbsolute(path) && path !== ".." && !path.startsWith(`..${sep}`)) return `~${sep}${path}`;
  return cwd;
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
  let clipped: string;
  if (visibleWidth(path) <= width) clipped = path;
  else if (width < 2) clipped = "…";
  else clipped = "…" + sliceByColumn(path, visibleWidth(path) - width + 1, width - 1, true);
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
  const activeAgents = state.agents?.requests.filter(r => r.state === "running").length ?? 0;
  if (activeAgents) result.unshift({ text: `Agents: ${activeAgents} active requests`, idle: false, warning: false });
  if (state.agents?.rejected) result.unshift({ text: `Metrics: ${state.agents.rejected} agent events rejected`, idle: false, warning: true });
  if (state.recordingError) result.unshift({ text: "Metrics could not be saved", idle: false, warning: true });
  return result.sort((a, b) => Number(b.warning) - Number(a.warning));
}

function statusLine(items: Status[], theme: Theme, width: number): string {
  return fitGroups(items.map(item => theme.fg(item.warning ? "warning" : "muted", item.text)), width, theme);
}

function contextColorFor(percent: number | null | undefined): Color {
  if (percent != null && percent >= 90) return "error";
  if (percent != null && percent >= 70) return "warning";
  return "accent";
}

function header(state: FooterState, theme: Theme, width: number, activeStatuses: Status[]): FooterLayout {
  const arrow = state.collapsed ? "▸" : "▾";
  const actionLabel = state.collapsed ? "Expand" : "Collapse";
  let label: string;
  if (width >= 72) label = `[${arrow} ${actionLabel}]`;
  else if (width >= 3) label = `[${arrow}]`;
  else label = arrow;
  const toggleWidth = visibleWidth(label);
  const available = Math.max(0, width - toggleWidth - 2);
  if (state.collapsed) {
    const p = performanceValues(state);
    const percent = state.context?.percent;
    const high = percent != null && percent >= 70;
    const context = theme.fg(contextColorFor(percent), `◫ CTX ${percent == null ? "?" : Number(percent.toFixed(1))}%`);
    const performance = `${theme.fg("muted", "TTFT")} ${theme.bold(p.ttft)}  ${theme.fg("success", "TPS")} ${theme.bold(p.rate === null ? "—" : p.rate.toFixed(1))}${p.qualifier}${p.failure}`;
    const groups = [performance, ...(high ? [context] : []),
      ...activeStatuses.map(s => theme.fg(s.warning ? "warning" : "muted", s.text)),
      ...(state.run?.state === "running" ? [theme.fg("accent", "active")] : []),
      ...agentPerformance(state, theme), ...(!high ? [context] : []),
      theme.fg("muted", modelName(state)), location(state, theme, available)];
    const content = fitGroups(groups, available, theme);
    const start = Math.max(0, width - toggleWidth);
    return { lines: [content + " ".repeat(Math.max(0, start - visibleWidth(content))) + theme.fg("accent", theme.bold(label))], toggle: { start, end: width } };
  }
  const locationReserve = Math.min(24, Math.floor(available * .3));
  const rightLimit = Math.max(0, available - locationReserve - 3);
  const right = theme.fg("muted", modelName(state));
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

/** Shared values keep collapsed, expanded and details semantics identical. */
function performanceValues(state: FooterState) {
  const activity = state.run;
  const waiting = activity?.state === "running" && activity.ttftMs === null && activity.elapsedMs !== null;
  const ttft = waiting ? `… ${formatTime(activity.elapsedMs)}` : formatTime(activity?.ttftMs ?? null);
  let rate: number | null;
  if (activity) rate = activity.effectiveTps;
  else if (state.latest) rate = effectiveRate(state.latest);
  else rate = null;
  const retained = rate === null && state.retainedEffectiveTps != null;
  let qualifier = "";
  if (retained) qualifier = " · last";
  else if (state.active) qualifier = " · pending";
  else if (activity?.state === "running") qualifier = " · so far";
  const sameActivity = !activity || (state.latest?.schemaVersion === 2 && state.latest.runId === activity.runId);
  let failure = "";
  if (activity?.aborted) failure = " · aborted";
  else if (!state.active && sameActivity && state.latest && ["error", "aborted", "deferred"].includes(state.latest.stopReason)) {
    failure = ` · ${state.latest.stopReason}`;
  } else if (activity?.state === "interrupted") failure = " · incomplete";
  return { ttft, rate: rate ?? state.retainedEffectiveTps ?? null, qualifier, failure };
}

function agentPerformance(state: FooterState, theme: Theme): string[] {
  const latest = state.agents?.requests.at(-1);
  return latest ? [chips(theme)("◇", `AGENT ${clean(latest.source)}/${clean(latest.agentId)}`, `TTFT ${formatTime(latest.ttftMs)} · TPS ${formatRate(agentRate(latest))} · ${latest.state}`)] : [];
}

function nativeTokenGroups(state: FooterState, theme: Theme): string[] {
  const chip = chips(theme);
  return [chip("↗", "IN", formatTokens(state.totals.input)), chip("↙", "OUT", formatTokens(state.totals.output))];
}

/** Activity TTFT, effective and observed throughput, optionally alongside native session token totals. */
function performanceGroups(state: FooterState, theme: Theme, includeUsage = true): string[] {
  const chip = chips(theme), p = performanceValues(state);
  const observedRate = state.active?.liveTps;
  return [
    chip("◷", "TTFT", `${p.ttft} obs${p.failure}`),
    chip("↯", "EFF TPS", formatRate(p.rate) + p.qualifier, "success"),
    ...(observedRate != null && observedRate > 0 ? [chip("⋯", "OBS TPS", `≈${formatRate(observedRate)}`)] : []),
    ...agentPerformance(state, theme),
    ...(includeUsage ? nativeTokenGroups(state, theme) : []),
  ];
}

/** Context window fill, cache use and session cost. */
function usageGroups(state: FooterState, theme: Theme): string[] {
  const chip = chips(theme);
  const context = state.context;
  const percent = context?.percent ?? null;
  const contextColor = contextColorFor(percent);
  const filled = percent === null ? 0 : Math.max(0, Math.min(6, Math.round(percent / 100 * 6)));
  const bar = percent === null ? "······" : "━".repeat(filled) + "╌".repeat(6 - filled);
  const usedTokens = context && context.tokens !== null ? formatTokens(context.tokens) : "?";
  const capacity = context ? `${usedTokens}/${formatTokens(context.contextWindow)}` : "?/?";
  const contextText = `${percent === null ? "?" : percent.toFixed(1)}% · ${capacity}`;
  let hitValue: number | null;
  if (state.cacheHit !== undefined) {
    hitValue = state.cacheHit;
  } else if (state.latest) {
    const prompt = state.latest.usage.input + state.latest.usage.cacheRead + state.latest.usage.cacheWrite;
    hitValue = prompt > 0 ? (state.latest.usage.cacheRead / prompt) * 100 : null;
  } else {
    hitValue = null;
  }
  const hit = formatCacheHit(hitValue);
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
    if (!status) layout.lines.push(usage);
    else if (usageWidth < 4) layout.lines.push(statusLine(activeStatuses, theme, width));
    else layout.lines.push(usage + " ".repeat(Math.max(0, usageWidth - visibleWidth(usage))) + theme.fg("dim", " │ ") + status);
  }
  layout.lines = layout.lines.map(line => truncateToWidth(line, width, "…"));
  return layout;
}

export function renderFooter(state: FooterState, theme: Theme, width: number): string[] {
  return layoutFooter(state, theme, width).lines;
}

/** Separate observations/breakdowns: never add them again to native totals or parent EFF TPS. */
export function agentDetails(view: AgentView): string[] {
  return ["Other agents · active branch · opt-in request observations",
    ...summarizeAgents(view.requests).map(g => `${g.source}/${g.agentId}: latest request TTFT(obs) ${formatTime(g.ttftMs)} · covered EFF TPS ${formatRate(g.tps)} · coverage ${g.covered}/${g.requests} · ${g.active} active`),
    ...view.requests.map(d => `${d.source}/${d.agentId}/${d.requestId} · ${d.provider ?? "?"}/${d.model ?? "?"} · ${d.state}/${d.stopReason ?? "pending"} · TTFT(obs) ${formatTime(d.ttftMs)} · EFF TPS ${formatRate(agentRate(d))}\n  response ${formatTime(d.responseMs)} · elapsed ${formatTime(d.elapsedMs)} · output ${d.outputTokens ?? "?"} · reasoning subset ${d.reasoningTokens ?? "?"} · ${d.timingBasis} · seq ${d.sequence}\n  target ${d.sessionId}/${d.anchorId} · tool ${d.toolCallId ?? "none"}`),
    ...(view.requests.length ? [] : ["No instrumented agent requests. Parent tool duration cannot supply child TTFT/TPS."]),
    "Subagent tool reports · breakdown only · usage only, no observed TTFT/TPS; no parent request coverage",
    "Native totals already include child usage reported through top-level tool usage (including Workbench). Details are never added again; details-only tools may lack native accounting.",
    ...view.delegations.flatMap(d => d.results.map(r => `${d.toolCallId}[${r.slot}] · ${d.mode} · ${r.agent} · ${r.model ?? "?"} · exit ${r.exitCode} · turns ${r.turns ?? "?"} · IN ${r.input ?? "?"} · OUT ${r.output ?? "?"} · CACHE R ${r.cacheRead ?? "?"} W ${r.cacheWrite ?? "?"} · COST ${r.cost === null ? "?" : `$${r.cost}`} · entry ${d.toolResultEntryId}`)),
    `Rejected agent events since restore: ${view.rejected}. Pending history restores as interrupted.`,
  ];
}

function reportedTotals(summary: TranslatorSummary | TranslatorSummary["groups"][number]): string {
  const t = summary.totals;
  if (t) return `IN ${t.input} · OUT ${t.output} · CACHE R ${t.cacheRead} W ${t.cacheWrite} · COST $${t.cost}`;
  return summary.reported ? "Reported totals unavailable (numeric range exceeded)." : "Usage unreported — not free.";
}

/** Receipt-only amounts, never a combined native + Translator total or a performance measurement. */
export function translatorDetails(summary: TranslatorSummary = translatorUsage([])): string[] {
  return ["Translator reported usage · whole session (all branches) · separate from native totals",
    ...(summary.attempts ? [
      `Recorded attempts: ${summary.attempts} · reported ${summary.reported} · unreported ${summary.unreported}`,
      `Reported subtotal only: ${reportedTotals(summary)}`,
      ...summary.groups.map(g => `${clean(g.provider)}/${clean(g.model)} · ${g.direction} · ${clean(g.status)} · attempts ${g.attempts} (${g.reported} reported, ${g.unreported} unreported) · ${reportedTotals(g)}`),
    ] : ["Unavailable — no valid receipts in this session. Reporting starts after a receipt-capable Translator upgrade; earlier usage is not backfilled."]),
    ...(summary.invalid || summary.duplicates || summary.conflicts
      ? [`Ignored receipts: ${summary.invalid} malformed · ${summary.duplicates} duplicate · ${summary.conflicts} conflicting request IDs (excluded).`] : []),
    "Only receipts present in this session are counted; child translation may not reach the parent. No combined total is shown.",
    "Unreported or missing usage is not free; reported zero costs are not proof of free requests. Legacy Translator outcome aggregates are ignored.",
  ];
}

/** Complete, copyable text. Native editor edits are discarded; nothing enters model context. */
export function footerDetails(state: FooterState, theme: Theme, translator?: TranslatorSummary): string {
  return [
    "Location", clean(state.cwd), state.branch ? `Branch: ${clean(state.branch)}` : "Branch: unavailable",
    ...(state.name ? [`Session: ${clean(state.name)}`] : []), "", "Model", modelName(state),
    "", "Performance · current activity", ...performanceGroups(state, theme, false).map(clean),
    "", "Native usage · whole session (all branches)", ...nativeTokenGroups(state, theme).map(clean), ...usageGroups(state, theme).map(clean),
    "CTX and cache HIT follow the current branch; usage/cost are stored reported totals, not live stream estimates.", NATIVE_ACCOUNTING_NOTE,
    "", ...translatorDetails(translator),
    "", ...agentDetails(state.agents ?? { requests: [], delegations: [], rejected: 0 }),
    "", "Extension statuses · includes known idle states",
    ...statuses(state).map(status => status.text + (status.idle ? " (hidden when idle)" : "")),
  ].join("\n");
}
