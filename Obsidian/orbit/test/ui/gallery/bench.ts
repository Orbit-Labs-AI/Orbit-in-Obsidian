import { createElement, options } from "preact";
import * as component from "../../../src/ui/component.ts";
import * as dragging from "../../../src/ui/drag.ts";
import * as hints from "../../../src/ui/hint.ts";
import type { Host } from "../../../src/ui/host.ts";
import * as ui from "../../../src/ui/index.ts";
import * as layers from "../../../src/ui/layers.ts";
import { taskDialog } from "../parts/dialog/examples.ts";
import * as placesSample from "../parts/places/examples.ts";
import { Places } from "../../../src/ui/parts/places/places.ts";
import { columns, moved, tasks, type Task } from "../parts/tree-table/examples.ts";
import { taskActions } from "../parts/toolbar/examples.ts";
import { stock } from "../stock.ts";
import { broken } from "../broken.ts";
import { inspect } from "../../kit/visual/inspect.ts";
import { orbitFullTextOf, orbitInspectOptions } from "../../kit/visual/orbit.ts";
import * as causes from "./causes.ts";
import { faults } from "./faults.ts";
import { openGallery } from "./gallery.ts";
import { lent } from "./still.ts";
import type { Watched } from "./host.ts";
import { Rules } from "./rules.ts";
import { Sample } from "./sample.ts";
import { ugly, uglyColumns, uglyEntries, uglySchedule } from "./ugly.ts";

const LENGTHS = /^(?!line-?height$|font-?weight$|z-?index$|opacity$|flex|order$|--)/i;

/** The browser drops a length without a unit in silence, and the library does not add one: every drawing here is looked at. */
function watchLengths(report: (error: unknown) => void) {
  const before = options.vnode;
  options.vnode = node => {
    const { style } = node.props as { style?: unknown };
    if (typeof style === "object" && style !== null) for (const [name, value] of Object.entries(style)) if (typeof value === "number" && value !== 0 && LENGTHS.test(name)) report(new Error(`style ${name}: ${value} has no unit`));
    before?.(node);
  };
}

/** What the proofs use inside a window, the same outside Obsidian and in it. */
export function bench(around: Watched) {
  let program = lent(around.host);
  const host: Host = { ...around.host, get life() { return program.life; }, get home() { return { ...around.host.home, host, view: program.life }; } }, grounds = new Map<string, component.Ground>(), lives = new Map<string, ui.Life>(), mounts = new Set<ui.Mounted>();
  watchLengths(error => host.report(error));
  const box = (id: string, style = "", view: Document = document) => {
    const element = view.createElement("div");
    element.id = id;
    element.className = "bench";
    element.style.cssText = `position:relative;${style}`;
    around.stage(view).append(element);
    return element;
  };
  return {
    ...around, host, ...component, ...dragging, ...hints, ...ui, ...layers, createElement, stock, broken, faults, inspect, orbitFullTextOf, orbitInspectOptions, openGallery, Rules, Sample, taskActions, taskDialog, Places, placesSample, ugly, uglyColumns, uglyEntries, uglySchedule, causes, taskColumns: columns, moved, tasks, box, grounds, lives,
    /** Mounts a drawing into a new box and keeps its ground at hand under the same name. */
    stand(id: string, draw: (ground: component.Ground, life: ui.Life) => ui.Child, style = "", view: Document = document) {
      const Stand = ui.component({ id: `bench-${id}`, name: ["台", "Stand"], purpose: ["", ""], role: "group", props: {}, words: {}, keys: [], states: {} }, own => { grounds.set(id, own.ground); lives.set(id, own.life); return () => draw(own.ground, own.life); });
      const mounted = ui.mount(host, box(id, style, view), () => ui.h(Stand, {}));
      mounts.add(mounted);
      return mounted;
    },
    /** Ends everything and tells what is still there. */
    clear() {
      for (const mounted of mounts) mounted.end();
      mounts.clear();
      program.life.end();
      program = lent(around.host);
      for (const element of document.querySelectorAll(".bench")) element.remove();
      return [...document.querySelectorAll(".orbit, orbit-root")].map(element => element.className);
    },
    /** A table whose rows can be changed from outside. */
    treeOf(id: string, count: number, style = "height:400px;width:700px", more: Partial<ui.TreeTableProps<Task>> = {}, view: Document = document) {
      const rows = component.state(tasks(count));
      const mounted = this.stand(id, () => ui.treeTable<Task>({ label: ["任务", "Tasks"], empty: ["还没有任务", "No tasks"], place: id, rows: rows.value, id: row => row.id, parent: row => row.parent, columns, onMove: move => { rows.value = moved(rows.peek(), move); }, ...more }), style, view);
      return { rows, mounted };
    },
  };
}
export type Bench = ReturnType<typeof bench>;
