import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import * as ts from "typescript/ast";
import { API } from "typescript/sync";
import { choiceMenu } from "../../src/ui/parts/menu/choices.ts";
import { domHost } from "./dom-host.ts";
import { arrange, narrow, startingWith, type Line } from "../../src/ui/parts/menu/lines.ts";

const line = (id: string, more: Partial<Line> = {}): Line => ({ id, label: [`${id} 做`, `Do ${id}`], onPress: () => {}, ...more });
const ids = (lines: readonly Line[]) => arrange(lines).map(section => section.map(({ id }) => id));
/** Every order in which these modules could start. */
const orders = <T>(all: readonly T[]): T[][] => all.length < 2 ? [[...all]] : all.flatMap((one, at) => orders([...all.slice(0, at), ...all.slice(at + 1)]).map(rest => [one, ...rest]));

test("the lines of several modules stand in one order, whichever module started first", () => {
  const modules = [
    [line("tasks.open", { section: "open" }), line("tasks.move", { section: "change" }), line("tasks.done", { section: "change" }), line("tasks.archive", { section: "danger" })],
    [line("talk.comment", { section: "talk" }), line("talk.follow")],
    [line("agent.ask", { section: "talk" }), line("agent.first", { section: "talk", order: -1 })],
    [line("share.link", { section: "share" })],
  ];
  const all = orders(modules).map(order => ids(order.flat()));
  assert.equal(all.length, 24);
  assert.deepEqual(all[0], [["tasks.open"], ["tasks.move", "tasks.done"], ["agent.first", "agent.ask", "talk.comment"], ["share.link"], ["talk.follow"], ["tasks.archive"]]);
  for (const one of all) assert.deepEqual(one, all[0]);
});

test("an entry that comes twice stands there once, and two entries of one operation with different input both stand there", () => {
  const create = () => {};
  assert.deepEqual(ids([line("split.new-note", { onPress: create }), line("split.new-folder", { onPress: create })]), [["split.new-note", "split.new-folder"]]);
  const mine = line("notes.archive", { section: "danger" }), theirs = line("notes.archive", { section: "danger", label: ["归档", "Archive"] });
  for (const lines of [[mine, theirs], [theirs, mine]]) assert.deepEqual(arrange(lines).flat().map(({ label }) => label[1]), ["Archive"]);
  assert.deepEqual(ids([line("a.x", { section: "danger" }), line("a.x", { section: "open" })]), [["a.x"]]);
});

test("lines without a module stay as they were written", () => {
  assert.deepEqual(ids([line("z"), line("b"), line("a")]), [["z", "b", "a"]]);
});

test("a search finds in both languages, by what stands below the name as well, and keeps the order", () => {
  const lines = arrange([line("one", { label: ["复制链接", "Copy link"] }), line("two", { label: ["归档", "Archive"], note: ["移到 Archive 文件夹", "Moves it to a folder"] }), line("three", { label: ["打开", "Open"] })]);
  const found = (asked: string) => narrow(lines, asked).flat().map(({ id }) => id);
  assert.deepEqual([found("链接"), found("COPY L"), found("folder"), found(" "), found("x")], [["one"], ["one"], ["two"], ["one", "two", "three"], []]);
});

test("typed letters go to the next line that begins with them, and the same letter again goes on", () => {
  const lines = [line("a", { label: ["归档", "Archive"] }), line("b", { label: ["询问", "Ask"] }), line("c", { label: ["复制", "Copy"] })];
  assert.deepEqual([startingWith(lines, "a", -1), startingWith(lines, "a", 0), startingWith(lines, "aa", 1), startingWith(lines, "as", 0), startingWith(lines, "复", 0), startingWith(lines, "q", 0)].map(one => one?.id), ["a", "b", "a", "b", "c", undefined]);
});

test("sixty data choices still fit the menu; longer lists mount only visible rows and find a choice beyond the first page", async () => {
  const env = domHost();
  const previous = globalThis.document;
  globalThis.document = env.dom.document;
  try {
    const doc = env.dom.document, at = doc.createElement("button");
    doc.body.appendChild(at);
    const selected: string[] = [];
    const show = (n: number) => choiceMenu(["项目", "Project"], Array.from({ length: n }, (_, i) => i), i => ({
      id: "project." + i, label: i === 1 ? ["封存项目", "Archived project"] : ["项目 " + i, "Project " + i], current: i === 0,
      ...(i === 1 && { blocked: ["只读", "Read only"] as const }),
      onPress: ({ event }) => selected.push(i + ":" + event.type),
    }));
    assert.equal(show(60).opens, "menu");
    assert.equal(show(61).opens, "dialog");
    const layer = show(1000)({ at, life: env.life, ground: env.ground, event: new env.win.Event("click") });
    env.flushFrames();
    const options = doc.querySelectorAll<HTMLElement>("[data-opt]");
    assert.ok(options.length > 0 && options.length < 60, String(options.length));
    assert.ok([...options].every(option => option.getAttribute("aria-disabled") !== "true"));
    const input = doc.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    const list = doc.querySelector<HTMLElement>('[role="listbox"]')!;
    const settle = async () => { await new Promise(resolve => setImmediate(resolve)); env.flushFrames(); };
    const search = async (text: string) => {
      input.value = text;
      input.dispatchEvent(new env.win.Event("input", { bubbles: true }));
      await settle();
    };
    const lastRefusal = () => {
      const option = list.lastElementChild as HTMLElement;
      assert.equal(option.dataset.opt, "project.1", "the archived project is visible at the end");
      assert.equal(option.getAttribute("aria-disabled"), "true");
      assert.match(option.textContent ?? "", /Read only/);
      return option;
    };
    const scroll = async (top: number) => {
      list.scrollTop = top;
      list.dispatchEvent(new env.win.Event("scroll"));
      await settle();
    };
    // The test layout reads physical heights, including the spacer for rows not mounted yet.
    list.style.overflow = "auto";
    list.style.height = "240px";
    env.dom.css('[role="option"]', { height: "44px" });
    const spacer = list.lastElementChild as HTMLElement;
    spacer.style.height = spacer.style.blockSize;
    await scroll(list.scrollHeight);
    assert.equal(lastRefusal().previousElementSibling?.getAttribute("data-opt"), "project.999");
    await scroll(0);
    assert.ok(!list.querySelector('[data-opt="project.1"]'));
    const press = async (key: string) => {
      const event = new env.win.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      input.dispatchEvent(event);
      await settle();
      return event.defaultPrevented;
    };
    assert.ok(await press("End"));
    assert.equal(input.getAttribute("aria-activedescendant"), lastRefusal().id);
    assert.equal(input.value, "");
    await press("Enter");
    assert.equal(selected.length, 0);
    assert.ok(layer?.open);
    await press("ArrowUp");
    assert.equal(list.querySelector("[data-on]")?.getAttribute("data-opt"), "project.999");
    await search("Archived project");
    assert.equal(await press("End"), false, "End still moves the caret when there is search text");
    lastRefusal().click();
    assert.equal(selected.length, 0);
    assert.ok(layer?.open);
    await search("Project 999");
    doc.querySelector<HTMLElement>('[data-opt="project.999"]')!.click();
    assert.deepEqual(selected, ["999:click"]);
    assert.equal(layer.open, false);
    assert.equal(env.errors.length, 0);
  } finally {
    globalThis.document = previous;
    env.dispose();
  }
});

test("unfiltered vault choices reach the last of 151 identical labels by keyboard", async () => {
  const env = domHost(), previous = globalThis.document;
  globalThis.document = env.dom.document;
  try {
    const doc = env.dom.document, at = doc.createElement("button");
    doc.body.appendChild(at);
    let chosen = -1;
    const open = choiceMenu(["笔记", "Note"], Array.from({ length: 151 }, (_, i) => i), i => ({
      id: "note." + i, label: ["每日记录", "Daily note"], onPress: () => { chosen = i; },
    }));
    open({ at, life: env.life, ground: env.ground, event: new env.win.Event("click") });
    env.flushFrames();
    const field = doc.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    for (const key of ["ArrowUp", "Enter"]) {
      field.dispatchEvent(new env.win.KeyboardEvent("keydown", { key, bubbles: true }));
      await new Promise(resolve => setImmediate(resolve));
    }
    assert.equal(field.value, "");
    assert.equal(chosen, 150);
  } finally {
    globalThis.document = previous;
    env.dispose();
  }
});

test("module menus may map fixed commands; vault choices must use choiceMenu", () => {
  const root = resolve(import.meta.dirname, "../../src/modules");
  const commands = new Set(["review/line.ts:offers(out).rest", "detail/base-view.ts:names.filter(name => this.offers(name, parts))", "detail/view.ts:addable"]);
  const unbounded: string[] = [];
  const api = new API();
  try {
    for (const file of globSync("**/*.ts", { cwd: root })) {
      const source = readFileSync(join(root, file), "utf8");
      if (!/\bmenu\s*\(/.test(source)) continue;
      const lease = api.createSourceFile(file, source);
      try {
        const builders = new Map<string, ts.Node>();
        const scan = (node: ts.Node): void => {
          if (ts.isCallExpression(node)) {
            if (ts.isIdentifier(node.expression) && ["choiceMenu", "menu"].includes(node.expression.text)) return;
            if (ts.isPropertyAccessExpression(node.expression) && ["map", "flatMap"].includes(node.expression.name.text)) {
              const rows = node.expression.expression;
              const at = source.slice(rows.pos, rows.end).trim();
              const key = file.replaceAll("\\", "/") + ":" + at;
              if (!(ts.isArrayLiteralExpression(rows) && !rows.elements.some(ts.isSpreadElement)) && !/^\(?Object\.(keys|entries)\(/.test(at) && !/^[A-Z_]+$/.test(at) && !commands.has(key)) unbounded.push(key);
            }
          }
          node.forEachChild(scan);
        };
        const visit = (node: ts.Node): void => {
          if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isArrowFunction(node.initializer)) builders.set(node.name.text, node.initializer);
          if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "menu") {
            const first = node.arguments[0];
            if (first) scan(ts.isIdentifier(first) ? builders.get(first.text) ?? first : first);
          }
          node.forEachChild(visit);
        };
        visit(lease.sourceFile);
      } finally { lease.dispose(); }
    }
  } finally { api.close(); }
  assert.deepEqual(unbounded, []);
});
