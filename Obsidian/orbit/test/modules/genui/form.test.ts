import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import {
  acts, addRow, addRowAct, checkBlocks, componentModule, listKinds, noteAct,
  type Asked, type BlockDraft, type BlockFrame, type BlockWorld, type ButtonPart, type CellTable,
  type FormPart, type Here, type NamedChoice, type NameSpace, type NoteAct, type PressOutcome, type ReadyAct,
  type TableSource, type TableTarget,
} from "../../../src/contracts/component.ts";
import type { FieldHandle, FieldOptions, FieldsService } from "../../../src/contracts/editor.ts";
import { buttonKind, formKind, genuiModule } from "../../../src/contracts/genui.ts";
import { contract, give, implement, list, maybe, operation, shape, text } from "../../../src/kernel/index.ts";
import { fill } from "../../../src/shared/block/bind.ts";
import { place } from "../../../src/shared/block/place.ts";
import { read } from "../../../src/shared/block/read.ts";
import { still } from "../../../src/shared/block/still.ts";
import { words } from "../../../src/shared/block/words.ts";
import { buttonCode } from "../../../src/modules/genui/button.ts";
import { formCode } from "../../../src/modules/genui/form.ts";
import { desk } from "../docmodel/desk.ts";
import { openChrome } from "../../ui/kit/chrome.ts";
import type { Screen } from "../../ui/kit/screen.ts";
import { serve } from "../../ui/kit/serve.ts";

const makeTaskOp = operation({
  id: "task.create",
  feature: "task.create",
  does: "write",
  writes: [],
  agent: "may",
  inNotes: true,
  name: words("Create task", "新建任务"),
  what: words("Creates one task.", "新建一条任务。"),
  input: shape({
    title: text(200),
    due: maybe(text(20)),
    assignee: maybe(text(60)),
    urgent: maybe(text(10)),
  }),
  output: shape({ id: text(40) }),
  says: ({ title, assignee }, lang) => {
    const who = assignee ? (lang === "zh" ? `交给 ${assignee}` : `for ${assignee}`) : "";
    return lang === "zh" ? `新建任务“${title}”${who ? `，${who}` : ""}` : `Create task “${title}”${who ? ` ${who}` : ""}`;
  },
});

const taskCreateAct: NoteAct = noteAct({
  operation: makeTaskOp,
  inputs: {
    title: { words: words("Title", "标题") },
    due: { words: words("Due", "截止日期") },
    assignee: { words: words("Assignee", "负责人"), names: "person", teamOnly: true },
  },
});

const buttonKindFull = { ...buttonKind.data, ...buttonCode };
const formKindFull = { ...formKind.data, ...formCode };
const allKinds = [buttonKindFull, formKindFull];

function makeHere(overrides: Partial<Here> = {}): Here {
  return {
    note: "Birds/2026.md",
    archived: false,
    workspace: "alone",
    me: "ada",
    myAgents: ["ada/proofreader"],
    today: "2026-12-29",
    language: "zh",
    nameOf: key => key === "/t1" ? "“东滩”下面的表" : key,
    ...overrides,
  };
}

function makeWorld(opts: {
  table?: { readonly table: CellTable; readonly target: TableTarget | null } | "none" | null;
  names?: Partial<Record<NameSpace, readonly NamedChoice[]>>;
} = {}): BlockWorld {
  const actMap = new Map<string, NoteAct>([
    ["component.add-row", addRowAct.data],
    ["task.create", taskCreateAct],
  ]);
  return {
    act: id => actMap.get(id) ?? null,
    table: (_src: TableSource) => opts.table === undefined ? "none" : opts.table,
    names: (space: NameSpace) => opts.names?.[space] ?? null,
  };
}

test("genui.button binds operation inputs, refuses missing required fields, and flags acts of somebody else's agent", { tags: ["genui.button"] }, () => {
  const hereTeam = makeHere({ workspace: "team" });
  const world = makeWorld({
    names: {
      person: [
        { id: "ada", words: words("Ada", "阿达") },
        { id: "ada/proofreader", words: words("Proofreader", "校对助手") },
        { id: "bob", words: words("Bob", "博") },
      ],
    },
  });

  const okRead = read("button: 请校对\ndoes: task.create\ntitle: 核对第三章\nassignee: 校对助手", {
    kinds: allKinds,
    workspace: "team",
    act: id => world.act(id),
    acts: () => ["component.add-row", "task.create"],
  }, false);
  const okPlaced = place(okRead, hereTeam, world);
  assert.deepEqual(okPlaced.findings.filter(f => f.level === "wrong"), []);
  assert.ok(okPlaced.bound);
  assert.equal(okPlaced.bound.act.does, "task.create");
  assert.equal(okPlaced.bound.act.agent, undefined, "one's own agent is no reason to ask first");
  const shown = buttonKindFull.shows(okPlaced.values, { answer: undefined, table: null, bound: okPlaced.bound }, hereTeam, okPlaced.title);
  assert.equal(shown.parts[0]?.part, "button");
  const btnPart = shown.parts[0] as ButtonPart;
  assert.equal(btnPart.label, "请校对");
  assert.match(btnPart.says, /核对第三章/);
  assert.equal(still(shown, hereTeam), "");

  const missingRead = read("button: 漏了标题\ndoes: task.create", {
    kinds: allKinds,
    workspace: "alone",
    act: id => world.act(id),
    acts: () => ["task.create"],
  }, false);
  const missingPlaced = place(missingRead, makeHere(), world);
  assert.ok(missingPlaced.findings.some(f => f.code === "needed" && /form|表单/.test(f.says.zh)));

  const badOpRead = read("button: 错的\ndoes: not an op!", {
    kinds: allKinds,
    workspace: "alone",
    act: id => world.act(id),
    acts: () => ["task.create"],
  }, false);
  assert.ok(badOpRead.findings.some(f => f.code === "value"));

  const aloneTeamLine = read("button: 分派\ndoes: task.create\ntitle: 测试\nassignee: bob", {
    kinds: allKinds,
    workspace: "alone",
    act: id => world.act(id),
    acts: () => ["task.create"],
  }, false);
  assert.ok(aloneTeamLine.findings.some(f => f.code === "alone"));

  const teamWorld = makeWorld({
    names: {
      person: [
        { id: "bob", words: words("Bob", "小博") },
        { id: "bob/writer", words: words("Bob's Writer", "小博的写作助手") },
      ],
    },
  });
  const agentBtnRead = read("button: 请助手整理\ndoes: task.create\ntitle: 整理观测记录\nassignee: 小博的写作助手", {
    kinds: allKinds,
    workspace: "team",
    act: id => teamWorld.act(id),
    acts: () => ["task.create"],
  }, false);
  const agentBtnPlaced = place(agentBtnRead, makeHere({ workspace: "team" }), teamWorld);
  assert.deepEqual(agentBtnPlaced.findings.filter(f => f.level === "wrong"), []);
  assert.equal(agentBtnPlaced.bound?.act.agent, true);
  const agentShown = buttonKindFull.shows(agentBtnPlaced.values, { answer: undefined, table: null, bound: agentBtnPlaced.bound! }, makeHere({ workspace: "team" }), agentBtnPlaced.title);
  assert.equal(agentShown.parts[0]?.part, "button");
  assert.match((agentShown.parts[0] as ButtonPart).says, /整理观测记录/);
  assert.match((agentShown.parts[0] as ButtonPart).says, /bob\/writer/);
});

test("genui.form waits without a submit action until its note supplies the target table", { tags: ["genui.form"] }, () => {
  const here = makeHere({ language: "en" });
  const pending = makeWorld({ table: null });
  const reading = read("form: Sightings", { kinds: allKinds, workspace: here.workspace, act: pending.act, acts: () => ["component.add-row"] });
  const show = (world: BlockWorld) => {
    const placed = place(reading, here, world);
    assert.deepEqual(placed.findings, []);
    return formKindFull.shows(placed.values, { answer: undefined, table: placed.table, bound: placed.bound }, here, placed.title);
  };
  const waiting = show(pending);
  assert.equal(waiting.title, "Sightings");
  assert.ok(waiting.empty);
  assert.deepEqual(waiting.parts, []);
  const columns = ["Species", "Count"];
  assert.ok(here.note);
  const table = { file: here.note, since: "v1", at: "/t1", head: { at: "/h1", text: "| Species | Count |" } };
  const ready = show(makeWorld({ table: { table: { columns, rows: [] }, target: { table, columns, called: "Sightings" } } }));
  const part = ready.parts[0];
  assert.ok(part?.part === "form");
  assert.deepEqual(part.fields.map(field => field.name), columns);
  assert.equal(part.act.does, "component.add-row");
  assert.deepEqual(part.act.with["table"], table);
});

test("genui.form binds table columns, says what is missing without a table, refuses into+does, and omits colleagues alone", { tags: ["genui.form"] }, () => {
  const table: CellTable = {
    columns: ["日期", "物种", "数量（只）", "区域", "备注"],
    rows: [
      ["2026-12-20", "黑腹滨鹬", "12", "东滩", "潮位中等，视线清楚，记录于南侧观测台附近持续观察二十分钟以上并确认羽色特征，同群还混有少量大滨鹬与红颈滨鹬在浅滩觅食，整体停歇状态稳定。"],
      ["2026-12-21", "黑腹滨鹬", "8", "北堤", ""],
      ["2026-12-22", "勺嘴鹬", "2", "东滩", ""],
    ],
  };
  const target: TableTarget = {
    table: { file: "Birds/2026.md", since: "v1", at: "/t1", head: { at: "/h1", text: "| 日期 | 物种 | 数量（只） | 区域 | 备注 |" } },
    columns: table.columns,
    called: "“东滩”下面的表",
  };
  const worldWithTable = makeWorld({ table: { table, target } });
  const here = makeHere();

  const okRead = read("form: 记一次观察\ninto: table above", {
    kinds: allKinds,
    workspace: "alone",
    act: id => worldWithTable.act(id),
    acts: () => ["component.add-row", "task.create"],
  }, false);
  const okPlaced = place(okRead, here, worldWithTable);
  assert.deepEqual(okPlaced.findings.filter(f => f.level === "wrong"), []);
  assert.ok(okPlaced.bound);
  const shown = formKindFull.shows(okPlaced.values, { answer: undefined, table: okPlaced.table, bound: okPlaced.bound }, here, okPlaced.title);
  assert.equal(shown.parts[0]?.part, "form");
  const formPart = shown.parts[0] as FormPart;
  assert.equal(formPart.says, "在“东滩”下面的表末尾加一行");
  assert.equal(formPart.fields.find(f => f.name === "日期")?.as, "day");
  assert.equal(formPart.fields.find(f => f.name === "日期")?.start, "2026-12-29");
  assert.equal(formPart.fields.find(f => f.name === "数量（只）")?.as, "number");
  assert.equal(formPart.fields.find(f => f.name === "区域")?.as, "choice");
  assert.equal(formPart.fields.find(f => f.name === "备注")?.as, "long");

  const filled = fill(addRowAct.data, okPlaced.bound, { "日期": "2026-12-29", "物种": "勺嘴鹬", "数量（只）": "3" }, here);
  assert.ok(!("wrong" in filled));
  assert.deepEqual((filled.with as any).row, { "日期": "2026-12-29", "物种": "勺嘴鹬", "数量（只）": "3" });

  const noTableWorld = makeWorld({ table: "none" });
  const missingTablePlaced = place(okRead, here, noTableWorld);
  assert.ok(missingTablePlaced.findings.some(f => f.level === "wrong" && /表|table/i.test(f.says.zh)));
  assert.equal(missingTablePlaced.bound, null);

  const bothRead = read("form: 冲突\ninto: table above\ndoes: task.create", {
    kinds: allKinds,
    workspace: "alone",
    act: id => worldWithTable.act(id),
    acts: () => ["component.add-row", "task.create"],
  }, false);
  const bothPlaced = place(bothRead, here, worldWithTable);
  assert.ok(bothPlaced.findings.some(f => f.level === "wrong" && /只写一个|not both/.test(f.says.zh)));

  const aloneFormRead = read("form: 新任务\ndoes: task.create\nask: title, due", {
    kinds: allKinds,
    workspace: "alone",
    act: id => worldWithTable.act(id),
    acts: () => ["task.create"],
  }, false);
  const aloneFormPlaced = place(aloneFormRead, here, worldWithTable);
  assert.deepEqual(aloneFormPlaced.findings.filter(f => f.level === "wrong"), []);
  assert.equal(aloneFormPlaced.bound?.asked.some(f => f.name === "assignee"), false);
});

test("genuiModule registers button and form kinds with componentModule in the kernel", { tags: ["genui.button", "genui.form"] }, async () => {
  const actProvider = contract({
    id: "demo-acts",
    name: words("Demo acts", "示例操作"),
    what: words("Provides demo acts.", "提供示例操作。"),
    operations: { makeTaskOp },
    gives: [
      give(acts, { id: "demo-acts.task-create", feature: "task.create", data: taskCreateAct }),
    ],
  });
  const actMod = {
    of: actProvider,
    load: async () => ({
      default: implement(actProvider, () => ({
        operations: {
          makeTaskOp: () => ({ id: "t1" }),
        },
        gives: {
          "demo-acts.task-create": undefined as never,
        },
      })),
    }),
  };

  const one = await desk({
    "Notes/A.md": "# Sightings\n\n| Species | Count |\n| --- | --- |\n| Dunlin | 12 |\n\n```orbit\nform: Add sighting\ninto: table above\n```\n\n```orbit\nbutton: Quick task\ndoes: task.create\ntitle: Review notes\n```\n",
  }, true, [
    { of: componentModule, load: () => import("../../../src/modules/component/index.ts") },
    { of: genuiModule, load: () => import("../../../src/modules/genui/index.ts") },
    actMod,
  ]);
  try {
    await one.world.finish(one.orbit.part("component").start());
    await one.world.finish(one.orbit.part("genui").start());
    await one.world.finish(one.orbit.part("demo-acts").start());
    const listed = await one.world.finish(one.orbit.me.call(listKinds, {}));
    const names = listed.out.kinds.map(k => k.name);
    assert.ok(names.includes("button"));
    assert.ok(names.includes("form"));

    const checked = await one.world.finish(one.orbit.me.call(checkBlocks, { file: "Notes/A.md" }));
    assert.equal(checked.out.blocks.length, 2);
    assert.deepEqual(checked.out.blocks[0]!.findings.filter(f => f.level === "wrong"), []);
    assert.deepEqual(checked.out.blocks[1]!.findings.filter(f => f.level === "wrong"), []);
  } finally {
    await one.close();
  }
});

describe("button and form drawing in Chrome at 390 px", () => {
  let files: Awaited<ReturnType<typeof serve>>;
  let chrome: Awaited<ReturnType<typeof openChrome>>;
  let screen: Screen;

  before(async () => {
    files = await serve();
    chrome = await openChrome();
    screen = await chrome.page(`${files.url}/test/ui/gallery/index.html?bare`);
    await screen.size(390, 844);
    for (let turn = 0; turn < 100; turn += 1) {
      if (await screen.run(() => "orbit" in window)) break;
      await new Promise(done => setTimeout(done, 50));
    }
  });

  after(async () => {
    await screen?.close().catch(() => {});
    await chrome?.close().catch(() => {});
    files?.close();
  });

  test("button shows full sentence beside main button on 390 px phone, wires aria-describedby, and runs with Undo", { tags: ["genui.button"] }, async () => {
    await screen.size(390, 844);
    await screen.run(async () => {
      const orbit = (window as any).orbit;
      orbit.clear();
      const load = (p: string): Promise<any> => import(p);
      const { drawBlock } = await load("/src/modules/component/draw/index.ts");
      const sentence = "新建任务“核对东滩候鸟观测记录第三章表格与附件”，交给 校对助手，完成后通知本人。";
      const log = { runs: 0, trusted: false, undos: 0, blockedRuns: 0 };
      const shown = {
        title: "",
        says: `请校对: ${sentence}`,
        parts: [{ part: "button", label: "请校对", act: { does: "task.create", with: { title: "核对" }, agent: true }, says: sentence }],
      };
      const frame: BlockFrame = {
        here: { note: "Notes/A.md", archived: false, workspace: "alone", me: "ada", myAgents: ["ada/proofreader"], today: "2026-12-29", language: "zh", nameOf: k => k },
        draft: { id: null, values: {}, state: "typing" },
        keep() {},
        drop() {},
        ready(act): ReadyAct { return { ...act, on: { file: "Notes/A.md", since: "v1", at: "/b1", text: "button: 请校对" }, says: sentence }; },
        async run(_act, event): Promise<PressOutcome> {
          log.runs += 1;
          log.trusted = Boolean(event?.isTrusted);
          return {
            done: true,
            says: "已新建任务",
            undo: async () => { log.undos += 1; return { done: true, says: "已撤销" }; },
          };
        },
        go() {},
        jump() {},
      };
      orbit.stand("btn-demo", (ground: any) => drawBlock({
        shown,
        frame,
        findings: [],
        placeKey: "Notes/A.md:btn",
        onOutcome(says: string, undoAct?: (e: unknown) => Promise<unknown>) {
          orbit.toast(ground, {
            key: `btn:${says}`,
            text: [says, says],
            ...(undoAct ? { action: { label: ["撤销", "Undo"], onPress: (f: any) => void undoAct(f.event) } } : {}),
          });
        },
      }), "width:100%;box-sizing:border-box;padding:12px");
      document.querySelector("#btn-demo")!.classList.add("orbit-block");
      (window as any).__btnLog = log;
      (window as any).__btnSentence = sentence;
    });
    await screen.rest(60);

    const check = await screen.run(() => {
      const box = document.querySelector<HTMLElement>("#btn-demo")!;
      const btn = box.querySelector<HTMLButtonElement>("button.orbit-button")!;
      const says = box.querySelector<HTMLElement>(".orbit-block-says")!;
      const described = (btn.getAttribute("aria-describedby") ?? "").split(/\s+/);
      const saysStyle = getComputedStyle(says);
      const r = btn.getBoundingClientRect();
      return {
        tone: btn.getAttribute("data-tone"),
        fullText: says.textContent,
        expectedText: (window as any).__btnSentence,
        describedMatch: described.includes(says.id),
        whiteSpace: saysStyle.whiteSpace,
        overflow: box.scrollWidth > box.clientWidth + 1,
        saysTruncated: says.scrollWidth > says.clientWidth + 1,
        pt: { x: r.left + r.width / 2, y: r.top + r.height / 2 },
      };
    });
    assert.equal(check.tone, "main");
    assert.equal(check.fullText, check.expectedText);
    assert.equal(check.describedMatch, true);
    assert.notEqual(check.whiteSpace, "nowrap");
    assert.equal(check.overflow, false);
    assert.equal(check.saysTruncated, false);

    await screen.click(check.pt);
    await screen.rest(80);
    const afterClick = await screen.run(() => {
      const btn = document.querySelector<HTMLButtonElement>("#btn-demo button.orbit-button")!;
      const says = document.querySelector<HTMLElement>("#btn-demo .orbit-block-says")!;
      return {
        log: (window as any).__btnLog,
        describedStillWired: (btn.getAttribute("aria-describedby") ?? "").split(/\s+/).includes(says.id),
        hasUndo: [...document.querySelectorAll("button")].some(b => b.textContent?.includes("撤销")),
      };
    });
    assert.equal(afterClick.log.runs, 1);
    assert.equal(afterClick.log.trusted, true);
    assert.equal(afterClick.describedStillWired, true);
    assert.equal(afterClick.hasUndo, true);
  });

  test("form at 390 px: single column, 16 px inputs, 44 px targets, sticky submit, editor.fields prose, IME-safe keep, frame-only clear, sending lock, uncertain & lost recovery", { tags: ["genui.form"] }, async () => {
    await screen.size(390, 844);
    await screen.run(async () => {
      const orbit = (window as any).orbit;
      orbit.clear();
      const load = (p: string): Promise<any> => import(p);
      const { drawBlock } = await load("/src/modules/component/draw/index.ts");
      const { createFormSession } = await load("/src/modules/component/draw/form.ts");

      const draftSig = orbit.state({
        id: "form:1",
        values: {},
        state: "typing",
        lost: { id: "form:old", values: { "物种": "勺嘴鹬", "数量": "2" } },
      });
      const log = {
        kept: [] as Readonly<Record<string, string>>[],
        dropped: [] as string[],
        runs: [] as { typed?: Readonly<Record<string, string>> }[],
        proseMounted: 0,
        proseLocked: false,
      };
      let resolveRun: ((out: PressOutcome) => void) | null = null;
      const fields: readonly Asked[] = [
        { name: "物种", label: "物种", needed: true, as: "text", most: 100 },
        { name: "数量", label: "数量", needed: false, as: "number", most: 20 },
        { name: "日期", label: "日期", needed: false, start: "2026-12-29", as: "day", most: 20 },
        { name: "区域", label: "区域", needed: false, as: "choice", choices: [{ id: "东滩", text: "东滩" }, { id: "北堤", text: "北堤" }], most: 50 },
        { name: "确认", label: "已核实", needed: false, as: "yes", most: 10 },
        { name: "备注", label: "备注", needed: false, as: "long", most: 5000 },
      ];
      const shown = {
        title: "记一次观察",
        says: "表单：物种、数量、日期、区域、已核实、备注。在“东滩”下面的表末尾加一行",
        parts: [{
          part: "form",
          fields,
          label: "给表格加一行",
          act: { does: "component.add-row", with: { table: { file: "Birds/2026.md", since: "v1", at: "/t1" }, row: {} } },
          says: "在“东滩”下面的表末尾加一行",
        }],
      };
      const fakeFieldsService: FieldsService = life => ({
        field(parent: HTMLElement, opts: FieldOptions): FieldHandle {
          log.proseMounted += 1;
          const area = parent.ownerDocument.createElement("textarea");
          area.className = "orbit orbit-test-prose";
          area.value = opts.text ?? "";
          let composing = false;
          let locked = false;
          const onStart = () => { composing = true; };
          const onEnd = () => { composing = false; opts.onInput?.(); };
          const onIn = () => { opts.onInput?.(); };
          area.addEventListener("compositionstart", onStart);
          area.addEventListener("compositionend", onEnd);
          area.addEventListener("input", onIn);
          life.own(() => {
            area.removeEventListener("compositionstart", onStart);
            area.removeEventListener("compositionend", onEnd);
            area.removeEventListener("input", onIn);
          });
          parent.replaceChildren(area);
          return {
            el: area,
            get text() { return area.value; },
            set text(v: string) { area.value = v; },
            get empty() { return !area.value; },
            get composing() { return composing; },
            get locked() { return locked; },
            set locked(v: boolean) { locked = v; area.readOnly = v; log.proseLocked = v; },
            kind: "plain",
            focus() { area.focus(); },
            insert(t: string) { area.value += t; },
            unload() { area.remove(); },
          };
        },
        composer() { throw new Error("unused"); },
        text() { throw new Error("unused"); },
        show() { throw new Error("unused"); },
      });

      orbit.host.writing!.value = fakeFieldsService;
      const session = createFormSession();
      orbit.stand("form-demo", () => {
        const draft = draftSig.value;
        const frame: BlockFrame = {
          here: { note: "Birds/2026.md", archived: false, workspace: "alone", me: "ada", myAgents: [], today: "2026-12-29", language: "zh", nameOf: k => k },
          draft,
          keep(values) {
            log.kept.push({ ...values });
            if (draftSig.peek().state === "uncertain") {
              draftSig.value = { id: "form:retry", values: { ...values }, state: "typing" };
            }
          },
          drop(id) {
            log.dropped.push(id);
            const cur = draftSig.peek();
            if (cur.lost?.id === id) {
              draftSig.value = { id: cur.id, values: cur.values, state: cur.state };
            } else if (cur.id === id) {
              draftSig.value = { id: "form:dropped", values: {}, state: "typing" };
            }
          },
          ready(act): ReadyAct {
            return { ...act, on: { file: "Birds/2026.md", since: "v1", at: "/f1", text: "form: 记一次观察" }, says: "在“东滩”下面的表末尾加一行" };
          },
          run(_act, _event, typed): Promise<PressOutcome> {
            log.runs.push(typed ? { typed: { ...typed } } : {});
            draftSig.value = { ...draftSig.peek(), state: "sending" };
            return new Promise<PressOutcome>(resolve => { resolveRun = resolve; });
          },
          go() {},
          jump() {},
        };
        return drawBlock({
          shown,
          frame,
          findings: [],
          placeKey: "Birds/2026.md:form",
          formSession: session,
        });
      }, "width:100%;box-sizing:border-box;padding:12px");
      document.querySelector("#form-demo")!.classList.add("orbit-block");
      (window as any).__form = { draftSig, log, finishRun: (o: PressOutcome) => { resolveRun?.(o); resolveRun = null; } };
    });
    await screen.rest(80);

    const diag = await screen.run(() => ({
      errors: (window as any).orbit.errors,
      html: document.querySelector<HTMLElement>("#form-demo")?.innerHTML?.slice(0, 600),
    }));
    assert.deepEqual(diag.errors, [], `unexpected orbit errors: ${JSON.stringify(diag)}`);

    const layout = await screen.run(() => {
      const box = document.querySelector<HTMLElement>("#form-demo")!;
      const inputs = [...box.querySelectorAll<HTMLInputElement>("input.orbit-plain-field-input")];
      const submitRow = box.querySelector<HTMLElement>("[data-orbit-form-submit]")!;
      const submitBtn = submitRow.querySelector<HTMLButtonElement>("button.orbit-button")!;
      const says = submitRow.querySelector<HTMLElement>(".orbit-block-says")!;
      const fieldWraps = [...box.querySelectorAll<HTMLElement>(".orbit-plain-field, .orbit-date-field, .orbit-picker, .orbit-checkbox")];
      const rects = fieldWraps.map(el => el.getBoundingClientRect());
      let singleColumn = true;
      for (let i = 1; i < rects.length; i += 1) {
        if (rects[i]!.top < rects[i - 1]!.bottom - 2) singleColumn = false;
      }
      const lostBar = box.querySelector<HTMLElement>(".orbit-alert-bar");
      return {
        overflow: box.scrollWidth > box.clientWidth + 1,
        singleColumn,
        fieldCount: fieldWraps.length,
        inputFontSize: parseFloat(getComputedStyle(inputs[0]!).fontSize),
        inputHeight: inputs[0]!.getBoundingClientRect().height,
        submitHeight: submitBtn.getBoundingClientRect().height,
        submitPosition: getComputedStyle(submitRow).position,
        submitDescribed: (submitBtn.getAttribute("aria-describedby") ?? "").split(/\s+/).includes(says.id),
        saysText: says.textContent,
        speciesValueAtRest: inputs[0]!.value,
        hasLostOffer: Boolean(lostBar && lostBar.textContent?.includes("勺嘴鹬")),
        proseMounted: (window as any).__form.log.proseMounted,
      };
    });
    assert.equal(layout.overflow, false);
    assert.equal(layout.singleColumn, true);
    assert.equal(layout.fieldCount, 6);
    assert.ok(layout.inputFontSize >= 16, `expected >= 16px, got ${layout.inputFontSize}`);
    assert.ok(layout.inputHeight >= 44, `expected >= 44px, got ${layout.inputHeight}`);
    assert.ok(layout.submitHeight >= 44, `expected >= 44px, got ${layout.submitHeight}`);
    assert.equal(layout.submitPosition, "static", "submit row must not be sticky when keyboard is closed so it never covers fields");
    assert.equal(layout.submitDescribed, true);

    const kbCheck = await screen.run(() => {
      const box = document.querySelector<HTMLElement>("#form-demo")!;
      const submitRow = box.querySelector<HTMLElement>("[data-orbit-form-submit]")!;
      const fields = [...box.querySelectorAll<HTMLElement>(".orbit-plain-field, .orbit-date-field, .orbit-picker, .orbit-checkbox")];
      const lastFieldRect = fields.at(-1)!.getBoundingClientRect();
      const submitRect = submitRow.getBoundingClientRect();
      const noOverlapClosed = submitRect.top >= lastFieldRect.bottom - 1;

      const listeners = new Map<string, Set<EventListener>>();
      const fakeVv = {
        height: 520,
        offsetTop: 0,
        addEventListener(type: string, fn: EventListener) {
          if (!listeners.has(type)) listeners.set(type, new Set());
          listeners.get(type)!.add(fn);
        },
        removeEventListener(type: string, fn: EventListener) { listeners.get(type)?.delete(fn); },
      };
      const origDesc = Object.getOwnPropertyDescriptor(window, "visualViewport");
      Object.defineProperty(window, "visualViewport", { configurable: true, get: () => fakeVv });
      window.dispatchEvent(new Event("resize"));
      const formHost = box.matches("[data-orbit-form]") ? box : box.querySelector<HTMLElement>("[data-orbit-form]")!;
      const openState = {
        kbOpenAttr: submitRow.hasAttribute("data-kb-open"),
        position: getComputedStyle(submitRow).position,
        kbVar: getComputedStyle(formHost).getPropertyValue("--orbit-kb").trim(),
        scrollMarginEnd: parseFloat(getComputedStyle(fields[0]!).scrollMarginBlockEnd),
      };
      fakeVv.height = window.innerHeight;
      window.dispatchEvent(new Event("resize"));
      const closedAgain = {
        kbOpenAttr: submitRow.hasAttribute("data-kb-open"),
        position: getComputedStyle(submitRow).position,
      };
      if (origDesc) Object.defineProperty(window, "visualViewport", origDesc);
      else delete (window as any).visualViewport;
      window.dispatchEvent(new Event("resize"));
      return { noOverlapClosed, openState, closedAgain };
    });
    assert.equal(kbCheck.noOverlapClosed, true, "submit row must not overlap form fields when keyboard is closed");
    assert.equal(kbCheck.openState.kbOpenAttr, true);
    assert.equal(kbCheck.openState.position, "sticky");
    assert.equal(kbCheck.openState.kbVar, "324px");
    assert.ok(kbCheck.openState.scrollMarginEnd >= 324, `expected scroll-margin-block-end >= 324, got ${kbCheck.openState.scrollMarginEnd}`);
    assert.equal(kbCheck.closedAgain.kbOpenAttr, false);
    assert.equal(kbCheck.closedAgain.position, "static");
    assert.equal(layout.saysText, "在“东滩”下面的表末尾加一行");
    assert.equal(layout.speciesValueAtRest, "", "lost draft must never auto-fill");
    assert.equal(layout.hasLostOffer, true);
    assert.equal(layout.proseMounted, 1);

    const fillLostPt = await screen.run(() => {
      const btn = [...document.querySelectorAll<HTMLButtonElement>("#form-demo .orbit-alert-bar button")].find(b => b.textContent?.includes("填入"))!;
      const r = btn.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await screen.click(fillLostPt);
    await screen.rest(60);

    const afterLostFill = await screen.run(() => {
      const inputs = [...document.querySelectorAll<HTMLInputElement>("#form-demo input.orbit-plain-field-input")];
      return {
        species: inputs[0]!.value,
        count: inputs[1]!.value,
        kept: (window as any).__form.log.kept,
        dropped: (window as any).__form.log.dropped,
      };
    });
    assert.equal(afterLostFill.species, "勺嘴鹬");
    assert.equal(afterLostFill.count, "2");
    assert.ok(afterLostFill.kept.some((k: any) => k["物种"] === "勺嘴鹬"));
    assert.ok(afterLostFill.dropped.includes("form:old"));

    const imeCheck = await screen.run(() => {
      const input = document.querySelector<HTMLInputElement>("#form-demo input.orbit-plain-field-input")!;
      const before = (window as any).__form.log.kept.length;
      input.focus();
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      input.value = "hei";
      input.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true, data: "hei" }));
      const during = (window as any).__form.log.kept.length;
      input.value = "黑腹滨鹬";
      input.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true, data: "黑腹滨鹬" }));
      const stillDuring = (window as any).__form.log.kept.length;
      input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "黑腹滨鹬" }));
      const after = (window as any).__form.log.kept.length;
      const lastKept = (window as any).__form.log.kept.at(-1);
      return { before, during, stillDuring, after, lastSpecies: lastKept?.["物种"] };
    });
    assert.equal(imeCheck.during, imeCheck.before, "must not call keep mid-IME composition");
    assert.equal(imeCheck.stillDuring, imeCheck.before, "must not call keep mid-IME composition");
    assert.ok(imeCheck.after > imeCheck.before, "must flush keep on compositionend");
    assert.equal(imeCheck.lastSpecies, "黑腹滨鹬");

    const submitPt = await screen.run(() => {
      const btn = document.querySelector<HTMLButtonElement>("#form-demo [data-orbit-form-submit] button.orbit-button")!;
      const r = btn.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await screen.click(submitPt);
    await screen.rest(60);

    const duringSending = await screen.run(() => {
      const input = document.querySelector<HTMLInputElement>("#form-demo input.orbit-plain-field-input")!;
      const btn = document.querySelector<HTMLButtonElement>("#form-demo [data-orbit-form-submit] button.orbit-button")!;
      return {
        readOnly: input.readOnly,
        btnBlocked: btn.getAttribute("aria-disabled"),
        proseLocked: (window as any).__form.log.proseLocked,
        runs: (window as any).__form.log.runs.length,
        sentSpecies: (window as any).__form.log.runs[0]?.typed?.["物种"],
        sentDate: (window as any).__form.log.runs[0]?.typed?.["日期"],
      };
    });
    assert.equal(duringSending.readOnly, true, "fields must wait while sending");
    assert.equal(duringSending.btnBlocked, "true");
    assert.equal(duringSending.proseLocked, true);
    assert.equal(duringSending.runs, 1);
    assert.equal(duringSending.sentSpecies, "黑腹滨鹬");
    assert.equal(duringSending.sentDate, "2026-12-29");

    await screen.run(() => {
      (window as any).__form.draftSig.value = { ...(window as any).__form.draftSig.peek(), state: "typing" };
      (window as any).__form.finishRun({ done: true, says: "已加一行" });
    });
    await screen.rest(60);

    const afterDoneWithoutFrameClear = await screen.run(() => {
      return document.querySelector<HTMLInputElement>("#form-demo input.orbit-plain-field-input")!.value;
    });
    assert.equal(afterDoneWithoutFrameClear, "黑腹滨鹬", "form must never clear itself without the frame clearing the draft");

    await screen.run(() => {
      (window as any).__form.draftSig.value = { id: "form:2", values: {}, state: "typing" };
    });
    await screen.rest(60);

    const afterFrameClear = await screen.run(() => {
      const inputs = [...document.querySelectorAll<HTMLInputElement>("#form-demo input.orbit-plain-field-input")];
      return { species: inputs[0]!.value, count: inputs[1]!.value };
    });
    assert.equal(afterFrameClear.species, "");
    assert.equal(afterFrameClear.count, "");

    await screen.run(() => {
      (window as any).__form.draftSig.value = { id: "form:3", values: { "物种": "黑腹滨鹬", "数量": "2" }, state: "uncertain" };
    });
    await screen.rest(60);

    const uncertainLook = await screen.run(() => {
      const input = document.querySelector<HTMLInputElement>("#form-demo input.orbit-plain-field-input")!;
      const bar = document.querySelector<HTMLElement>("#form-demo .orbit-alert-bar")!;
      const buttons = [...bar.querySelectorAll<HTMLButtonElement>("button")].map(b => b.textContent?.trim());
      const againBtn = [...bar.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.includes("没有，再加一次"))!;
      const r = againBtn.getBoundingClientRect();
      return {
        locked: input.readOnly,
        speciesRestored: input.value,
        buttons,
        againPt: { x: r.left + r.width / 2, y: r.top + r.height / 2 },
      };
    });
    assert.equal(uncertainLook.locked, true);
    assert.equal(uncertainLook.speciesRestored, "黑腹滨鹬");
    assert.ok(uncertainLook.buttons.includes("已经有了"));
    assert.ok(uncertainLook.buttons.includes("没有，再加一次"));

    await screen.click(uncertainLook.againPt);
    await screen.rest(60);
    const afterKeepAgain = await screen.run(() => ({
      state: (window as any).__form.draftSig.peek().state,
      readOnly: document.querySelector<HTMLInputElement>("#form-demo input.orbit-plain-field-input")!.readOnly,
    }));
    assert.equal(afterKeepAgain.state, "typing");
    assert.equal(afterKeepAgain.readOnly, false);

    await screen.run(() => {
      (window as any).__form.draftSig.value = { id: "form:4", values: { "物种": "黑腹滨鹬" }, state: "uncertain" };
    });
    await screen.rest(60);
    const alreadyPt = await screen.run(() => {
      const btn = [...document.querySelectorAll<HTMLButtonElement>("#form-demo .orbit-alert-bar button")].find(b => b.textContent?.includes("已经有了"))!;
      const r = btn.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await screen.click(alreadyPt);
    await screen.rest(60);
    const afterDrop = await screen.run(() => ({
      dropped: (window as any).__form.log.dropped,
      species: document.querySelector<HTMLInputElement>("#form-demo input.orbit-plain-field-input")!.value,
    }));
    assert.ok(afterDrop.dropped.includes("form:4"));
    assert.equal(afterDrop.species, "");
  });

  test("focused field stays above the sticky submit row when keyboard opens and when focus moves with keyboard open", { tags: ["genui.form"] }, async () => {
    await screen.size(390, 844);
    const mounted = await screen.run(async () => {
      const orbit = (window as any).orbit;
      orbit.clear();
      const load = (p: string): Promise<any> => import(p);
      const { drawBlock } = await load("/src/modules/component/draw/index.ts");
      const { createFormSession } = await load("/src/modules/component/draw/form.ts");
      const fields: readonly Asked[] = [
        { name: "物种", label: "物种", needed: false, as: "text", most: 100 },
        { name: "数量", label: "数量", needed: false, as: "number", most: 20 },
        { name: "备注", label: "备注", needed: false, as: "text", most: 100 },
      ];
      const longSays = "在“东滩潮汐观察记录汇总与异常数据核对”下面的表末尾加一行，并同步保留物种、数量、备注、日期、区域和核对人的全部内容，写回之后还要把原始观测时间、天气情况和潮位记录一并附在备注末尾以便后续复核";
      const shown = {
        title: "记一次观察",
        says: longSays,
        parts: [{
          part: "form",
          fields,
          label: "给表格加一行",
          act: { does: "component.add-row", with: { table: { file: "Birds/2026.md", since: "v1", at: "/t1" }, row: {} } },
          says: longSays,
        }],
      };
      const frame: BlockFrame = {
        here: { note: "Birds/2026.md", archived: false, workspace: "alone", me: "ada", myAgents: [], today: "2026-12-29", language: "zh", nameOf: k => k },
        draft: { id: "form:kb", values: {}, state: "typing" },
        keep() {},
        drop() {},
        ready(act): ReadyAct { return { ...act, on: { file: "Birds/2026.md", since: "v1", at: "/f1", text: "form: 记一次观察" }, says: longSays }; },
        async run(): Promise<PressOutcome> { return { done: true, says: "已记录" }; },
        go() {},
        jump() {},
      };
      const session = createFormSession();
      orbit.stand("kb-form", () => drawBlock({ shown, frame, findings: [], placeKey: "Birds/2026.md:kb-form", formSession: session }), "width:100%;box-sizing:border-box;padding:12px");
      const box = document.querySelector<HTMLElement>("#kb-form")!;
      const scroller = document.createElement("div");
      scroller.id = "kb-scroll";
      scroller.style.cssText = "position:fixed;inset:0;overflow-y:auto;background:white;z-index:50;";
      const padTop = document.createElement("div");
      padTop.style.height = "520px";
      const padBottom = document.createElement("div");
      padBottom.style.height = "520px";
      document.body.append(scroller);
      scroller.append(padTop, box, padBottom);
      return true;
    });
    assert.equal(mounted, true);
    await screen.rest(80);
    const initial = await screen.run(() => ({ count: document.querySelectorAll("#kb-form input.orbit-plain-field-input").length, html: document.querySelector("#kb-form")?.innerHTML.slice(0, 500), errors: (window as any).orbit.errors }));
    assert.equal(initial.count, 3, JSON.stringify(initial));

    try {
      const opened = await screen.run(() => {
        const box = document.querySelector<HTMLElement>("#kb-form")!;
        const submitRow = box.querySelector<HTMLElement>("[data-orbit-form-submit]")!;
        const count = box.querySelectorAll<HTMLInputElement>("input.orbit-plain-field-input")[1]!;
        count.scrollIntoView({ block: "end" });
        count.focus();
        const fakeVv = { height: window.innerHeight - 280, offsetTop: 0, addEventListener() {}, removeEventListener() {} };
        (window as any).__kbOrigVv = Object.getOwnPropertyDescriptor(window, "visualViewport");
        (window as any).__kbFakeVv = fakeVv;
        Object.defineProperty(window, "visualViewport", { configurable: true, get: () => fakeVv });
        window.dispatchEvent(new Event("resize"));
        const active = document.activeElement as HTMLElement;
        const activeRect = active.getBoundingClientRect();
        const submitRect = submitRow.getBoundingClientRect();
        return {
          isCount: active === count,
          kbOpen: submitRow.hasAttribute("data-kb-open"),
          submitHeight: submitRect.height,
          submitTop: submitRect.top,
          activeBottom: activeRect.bottom,
        };
      });
      assert.equal(opened.isCount, true);
      assert.equal(opened.kbOpen, true);
      assert.ok(opened.submitHeight > 112, "regression needs a submit row taller than 7rem, got " + opened.submitHeight);
      assert.ok(opened.activeBottom <= opened.submitTop + 1, "focused input on keyboard open: " + JSON.stringify(opened));

      const moved = await screen.run(() => {
        const box = document.querySelector<HTMLElement>("#kb-form")!;
        const submitRow = box.querySelector<HTMLElement>("[data-orbit-form-submit]")!;
        const third = box.querySelectorAll<HTMLInputElement>("input.orbit-plain-field-input")[2]!;
        third.scrollIntoView({ block: "end" });
        third.focus();
        const active = document.activeElement as HTMLElement;
        const activeRect = active.getBoundingClientRect();
        const submitRect = submitRow.getBoundingClientRect();
        return {
          isThird: active === third,
          submitTop: submitRect.top,
          activeBottom: activeRect.bottom,
        };
      });
      assert.equal(moved.isThird, true);
      assert.ok(moved.activeBottom <= moved.submitTop + 1, "focused input after moving focus with keyboard open: " + JSON.stringify(moved));
    } finally {
      await screen.run(() => {
        const origDesc = (window as any).__kbOrigVv;
        if (origDesc) Object.defineProperty(window, "visualViewport", origDesc);
        else delete (window as any).visualViewport;
        (window as any).orbit.clear();
        document.querySelector("#kb-scroll")?.remove();
        window.dispatchEvent(new Event("resize"));
      });
    }
  });
});
