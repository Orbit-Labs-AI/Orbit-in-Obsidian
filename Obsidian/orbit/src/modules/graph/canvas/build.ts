import { graphLimits } from "../../../contracts/graph.ts";
import { layoutGraph, type LayoutTask } from "../layout/index.ts";

const TASK_STATUSES = ["backlog", "todo", "in-progress", "in-review", "done", "canceled"] as const;
const CARD_WIDTH = 380;
const CARD_TEXT_HEIGHT = 110;
const CARD_FILE_HEIGHT = 200;
const CARD_GAP = 10;
const ROW_STEP = 350;
const COL_STEP = 440;

export interface CanvasItem {
  readonly key: string;
  readonly kind: string;
  readonly title: string;
  readonly status: string;
  readonly assignees: readonly string[];
  readonly prerequisites: readonly string[];
  readonly source?: { readonly path: string; readonly block?: string | undefined } | undefined;
}

export interface CanvasNode {
  readonly id: string;
  readonly type: "text" | "file" | "group";
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly text?: string;
  readonly file?: string;
  readonly subpath?: string;
  readonly label?: string;
}

export interface CanvasEdge {
  readonly id: string;
  readonly fromNode: string;
  readonly toNode: string;
  readonly toEnd: "arrow";
  readonly label: string;
}

export interface CanvasDocument {
  readonly nodes: readonly CanvasNode[];
  readonly edges: readonly CanvasEdge[];
}

export interface CanvasOptions {
  readonly title: string;
  readonly actor?: string | undefined;
  readonly solo: boolean;
}

export function escapeCanvasMarkdown(text: string): string {
  return String(text ?? "").replace(/[\\`*_{}[\]()#+.!|<>$]/g, "\\$&").replace(/[\r\n]+/g, " ");
}

const GROUP_LABELS: Readonly<Record<string, string>> = {
  decision: "Decisions",
  review: "Reviews",
  mention: "Mentions & requests",
  request: "Mentions & requests",
};

function groupOf(item: CanvasItem): { readonly id: string; readonly label: string } {
  if (item.kind === "task") {
    const status = TASK_STATUSES.includes(item.status as (typeof TASK_STATUSES)[number]) ? item.status : "todo";
    return { id: status, label: status };
  }
  if (item.kind === "mention" || item.kind === "request") return { id: "candidates", label: "Mentions & requests" };
  return { id: "kind-" + item.kind, label: GROUP_LABELS[item.kind] ?? item.kind };
}

function cardCaption(item: CanvasItem, solo: boolean): string {
  const title = "**" + escapeCanvasMarkdown(item.title) + "**";
  const status = escapeCanvasMarkdown(item.status || "todo");
  const meta = solo
    ? (item.assignees.length ? item.assignees.map(a => escapeCanvasMarkdown(a)).join(" · ") + " · " + status : status)
    : ((item.assignees.length ? item.assignees.map(a => "@" + escapeCanvasMarkdown(a)).join(" · ") : "Unassigned") + " · " + status);
  const footer = item.source ? "Linked source below" : "Snapshot; edit in Orbit";
  return title + "\n\n" + meta + "\n\n" + footer;
}

export function canvasOf(items: readonly CanvasItem[], options: CanvasOptions): CanvasDocument {
  if (!items.length || items.length > graphLimits.canvas) {
    throw new Error("Choose 1–200 items for a Canvas snapshot.");
  }
  const title = options.title.trim();
  if (!title || title.length > graphLimits.name) {
    throw new Error("Canvas title must contain 1–160 characters.");
  }
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.key)) throw new Error("Canvas item keys must be unique.");
    seen.add(item.key);
  }

  const headerText = options.solo
    ? "# " + escapeCanvasMarkdown(title) + "\n\nSnapshot. Move cards freely; positions and captions do not update task status. Edit the linked Markdown file or use Orbit. Export again for a fresh layout; this file is never overwritten."
    : "# " + escapeCanvasMarkdown(title) + "\n\nSnapshot by @" + escapeCanvasMarkdown(options.actor ?? "") + ". Move cards freely; positions and captions do not update task status or people. Edit the linked Markdown file or use Orbit. Export again for a fresh layout; this file is never overwritten.";

  const nodes: CanvasNode[] = [{
    id: "snapshot",
    type: "text",
    x: 0,
    y: -210,
    width: 760,
    height: 170,
    text: headerText,
  }];
  const cards: CanvasNode[] = [];
  const edges: CanvasEdge[] = [];
  const nodeIds = new Map<string, string>();

  const tiedKeys = new Set<string>();
  for (const item of items) {
    for (const pre of item.prerequisites) {
      if (seen.has(pre) && pre !== item.key) {
        tiedKeys.add(item.key);
        tiedKeys.add(pre);
      }
    }
  }

  const tiedItems = items.filter(item => tiedKeys.has(item.key));
  const untiedItems = items.filter(item => !tiedKeys.has(item.key));
  let nextGroupX = 0;

  if (tiedItems.length > 0) {
    const layoutInput: LayoutTask[] = tiedItems.map(item => ({
      id: item.key,
      width: CARD_WIDTH,
      height: item.source ? CARD_TEXT_HEIGHT + CARD_GAP + CARD_FILE_HEIGHT : CARD_TEXT_HEIGHT,
      prerequisites: item.prerequisites.filter(pre => tiedKeys.has(pre) && pre !== item.key),
    }));
    const placed = layoutGraph(layoutInput, { width: 1400, height: 900, direction: "right" });
    const byKey = new Map(tiedItems.map(item => [item.key, item]));
    let maxX = 0;
    for (const box of placed.cards) {
      const item = byKey.get(box.id);
      if (!item) continue;
      const nodeId = "task-" + item.key;
      const x = Math.round(box.x);
      const y = Math.round(box.y);
      nodeIds.set(item.key, nodeId);
      cards.push({ id: nodeId, type: "text", x, y, width: CARD_WIDTH, height: CARD_TEXT_HEIGHT, text: cardCaption(item, options.solo) });
      if (item.source) {
        cards.push({
          id: "source-" + item.key,
          type: "file",
          x,
          y: y + CARD_TEXT_HEIGHT + CARD_GAP,
          width: CARD_WIDTH,
          height: CARD_FILE_HEIGHT,
          file: item.source.path,
          ...(item.source.block ? { subpath: "#^" + item.source.block } : {}),
        });
      }
      if (x + CARD_WIDTH > maxX) maxX = x + CARD_WIDTH;
    }
    nextGroupX = maxX + 80;
  }

  const groupMap = new Map<string, { readonly id: string; readonly label: string; readonly items: CanvasItem[] }>();
  for (const status of TASK_STATUSES) groupMap.set(status, { id: status, label: status, items: [] });
  for (const item of untiedItems) {
    const g = groupOf(item);
    let bucket = groupMap.get(g.id);
    if (!bucket) {
      bucket = { id: g.id, label: g.label, items: [] };
      groupMap.set(g.id, bucket);
    }
    bucket.items.push(item);
  }

  let col = 0;
  for (const group of groupMap.values()) {
    if (!group.items.length) continue;
    const x = nextGroupX + col * COL_STEP;
    col += 1;
    nodes.push({
      id: "group-" + group.id,
      type: "group",
      x,
      y: 0,
      width: 420,
      height: group.items.length * ROW_STEP + 70,
      label: group.label,
    });
    group.items.forEach((item, row) => {
      const nodeId = "task-" + item.key;
      const y = row * ROW_STEP + 50;
      nodeIds.set(item.key, nodeId);
      cards.push({ id: nodeId, type: "text", x: x + 20, y, width: CARD_WIDTH, height: CARD_TEXT_HEIGHT, text: cardCaption(item, options.solo) });
      if (item.source) {
        cards.push({
          id: "source-" + item.key,
          type: "file",
          x: x + 20,
          y: y + CARD_TEXT_HEIGHT + CARD_GAP,
          width: CARD_WIDTH,
          height: CARD_FILE_HEIGHT,
          file: item.source.path,
          ...(item.source.block ? { subpath: "#^" + item.source.block } : {}),
        });
      }
    });
  }

  for (const item of items) {
    const toNode = nodeIds.get(item.key);
    if (!toNode) continue;
    for (const pre of new Set(item.prerequisites)) {
      const fromNode = nodeIds.get(pre);
      if (!fromNode || fromNode === toNode) continue;
      edges.push({
        id: "dependency-" + pre + "-" + item.key,
        fromNode,
        toNode,
        toEnd: "arrow",
        label: "blocks",
      });
    }
  }

  return { nodes: [...nodes, ...cards], edges };
}
