import { outerClipOf } from "./clips.ts";
import { createContext, isHidden, rectOf } from "./dom.ts";
import type { InspectOptions } from "./inspect.ts";

export const ORBIT_ALLOW_OVERFLOW = ".orbit-table-view, .orbit-columns-tabs, .orbit-tree-table, .orbit-heatmap-scroll, .orbit-heatmap-table-wrap, .orbit-diagram-viewport, .orbit-bar-chart-plot, .orbit-trend-chart-table-wrap, .orbit-bar-chart-table-wrap";
export const ORBIT_PANNABLE = ".orbit-graph-canvas, .orbit-graph-stage";

export function orbitFailureIssues(surface: Element, name: string): string[] {
  const context = createContext(surface);
  const where = `${name} ${context.view.innerWidth}x${context.view.innerHeight}`;
  const states = [...surface.querySelectorAll(".orbit-failed-state")];
  if (surface.matches(".orbit-failed-state")) states.unshift(surface);
  return states.flatMap(state => {
    if (isHidden(state, context) || state.closest("[inert]") || outerClipOf(state, context)?.closed) return [];
    const box = rectOf(state, context);
    if (!box.width || !box.height) return [];
    const cause = state.querySelector(".orbit-failed-state-cause") ?? state;
    const message = (cause.textContent ?? "").replace(/\s+/g, " ").trim() || "Failed state without a message";
    return [`${where}: ${message}`];
  });
}

export function orbitFullTextOf(place: Element): string | null {
  const tableCell = place.closest(".orbit-table-cell, .orbit-table-title, .orbit-table-name");
  if (tableCell) {
    const words = tableCell.querySelector(".orbit-table-words") ?? tableCell;
    const belongs = tableCell.querySelector(".orbit-table-belongs");
    const main = words.textContent ?? "";
    const sub = belongs?.textContent ?? "";
    return sub ? `${main} ${sub}` : main;
  }
  const listed = place.closest(".orbit-list-words, .orbit-list-after, .orbit-list-belongs, .orbit-list-fact, .orbit-list-heading, .orbit-list-counts, .orbit-thread-passage-text");
  if (listed) return listed.textContent;
  const schedule = place.closest(".orbit-schedule-chip-title, .orbit-schedule-span-title, .orbit-schedule-bar-title, .orbit-schedule-tree-text");
  if (schedule) return schedule.textContent;
  const margin = place.closest(".orbit-margin-brief");
  if (margin) return margin.textContent;
  const treeCell = place.closest(".orbit-tree-table-cell, .orbit-tree-table-name");
  if (treeCell) {
    return (treeCell.querySelector(".orbit-tree-table-words") ?? treeCell).textContent;
  }
  const step = place.closest(".orbit-whereabouts-step");
  if (step) return step.textContent;
  const pageTitle = place.closest(".orbit-page-title");
  if (pageTitle && pageTitle.children.length === 0) return pageTitle.textContent;
  const button = place.closest(".orbit-button");
  if (button && button.getAttribute("aria-disabled") !== "true") {
    return (button.querySelector(".orbit-button-words") ?? button).textContent;
  }
  const unfolding = place.closest(".orbit-unfolding-action");
  if (unfolding && unfolding.getAttribute("aria-disabled") !== "true") {
    return (unfolding.querySelector(".orbit-unfolding-action-words") ?? unfolding).textContent;
  }
  const barePlace = place.closest(".orbit-places-beside[data-bare]");
  if (barePlace) {
    return barePlace.querySelector(".orbit-places-name")?.textContent ?? null;
  }
  const colName = place.closest(".orbit-columns-name");
  if (colName && colName.closest(".orbit-columns-entry")?.querySelector(".orbit-columns-full-word")) {
    return colName.textContent;
  }
  const graphName = place.closest(".orbit-dependency-graph-name");
  if (graphName && graphName.closest(".orbit-dependency-graph-cell")?.querySelector(".orbit-dependency-graph-whole")) {
    return graphName.textContent;
  }
  const tip = place.closest(".orbit-tooltip");
  if (tip) {
    const id = tip.getAttribute("aria-describedby");
    if (id) return tip.ownerDocument?.getElementById(id)?.textContent ?? null;
  }
  return null;
}

export function orbitInspectOptions(overrides: InspectOptions = {}): InspectOptions {
  const allow = overrides.allowOverflow
    ? [ORBIT_ALLOW_OVERFLOW, ...(Array.isArray(overrides.allowOverflow) ? overrides.allowOverflow : [overrides.allowOverflow])]
    : ORBIT_ALLOW_OVERFLOW;
  const customFullText = overrides.fullTextOf;
  return {
    ...overrides,
    allowOverflow: allow,
    pannable: overrides.pannable ?? ORBIT_PANNABLE,
    fullTextOf: customFullText
      ? el => customFullText(el) ?? orbitFullTextOf(el)
      : orbitFullTextOf,
  };
}
