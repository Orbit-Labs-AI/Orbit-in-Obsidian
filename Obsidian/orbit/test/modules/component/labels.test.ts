import assert from "node:assert/strict";
import { test } from "node:test";
import { isValidElement } from "preact";
import type { BlockFrame, FormPart, ListPart, VotePart } from "../../../src/contracts/component.ts";
import type { FieldHandle, FieldsService } from "../../../src/contracts/editor.ts";
import { createFormSession, drawForm } from "../../../src/modules/component/draw/form.ts";
import { drawList } from "../../../src/modules/component/draw/list.ts";
import { drawVote } from "../../../src/modules/component/draw/vote.ts";
import { signal } from "@preact/signals";
import { mount } from "../../../src/ui/index.ts";
import { domHost } from "../../ui/dom-host.ts";

const drawn = () => new Promise(resolve => setImmediate(resolve));

const makeFrame = (language: "zh" | "en", draftState: "typing" | "uncertain" = "typing"): BlockFrame => ({
  here: {
    note: "Notes/A.md",
    archived: false,
    workspace: "alone",
    me: "ada",
    myAgents: [],
    today: "2026-12-29",
    language,
    nameOf: key => key,
  },
  draft: { id: "draft-1", values: {}, state: draftState },
  ready: act => ({ ...act, on: { file: "Notes/A.md", since: "v1", at: "/b1", text: "" }, says: "" }),
  async run() { return { done: true, says: "ok" }; },
  keep() {},
  drop() {},
  go() {},
  jump() {},
});

test("list and vote labels keep Chinese and English pairs regardless of the language they were drawn in", () => {
  const listPart: ListPart = { part: "list", head: "", facts: [], statusSaid: false, groups: [{ name: null, count: 0, rows: [] }] };
  const listNode = drawList(listPart, makeFrame("zh"), "p:zh");
  assert.ok(isValidElement(listNode));
  const listProps = listNode.props as { label?: unknown; empty?: unknown };
  assert.deepEqual(listProps.label, ["列表", "List"]);
  assert.deepEqual(listProps.empty, ["没有内容。", "Nothing to show."]);

  const votePart: VotePart = {
    part: "vote",
    question: "选哪个",
    votes: true,
    options: [],
    state: { id: "open", text: "进行中" },
    facts: [],
    open: { act: { does: "board.open", with: {} }, label: "查看", first: true },
  };
  const voteNodes = drawVote(votePart, makeFrame("zh"), "v:zh");
  if (!Array.isArray(voteNodes)) throw new Error("expected vote node list");
  const actions = [...voteNodes][3];
  assert.ok(isValidElement(actions));
  assert.deepEqual((actions.props as { label?: unknown }).label, ["决策操作", "Decision actions"]);
});

test("uncertain form lock reason is formal and does not assume add-row", () => {
  const part: FormPart = {
    part: "form",
    fields: [{ name: "ok", label: "确认", needed: false, as: "yes", most: 10 }],
    label: "提交",
    act: { does: "task.create", with: {} },
    says: "",
  };
  const nodes = drawForm(part, makeFrame("zh", "uncertain"), "f:lock");
  if (!Array.isArray(nodes)) throw new Error("expected form node list");
  const fieldNode = [...nodes][2];
  assert.ok(isValidElement(fieldNode));
  assert.deepEqual((fieldNode.props as { blocked?: unknown }).blocked, ["请先确认上一次操作是否已完成。", "Check whether the last action already completed first."]);
});

test("long rich-text field links its problem to the textbox, marks invalid, focuses on submit, and clears cleanly", async t => {
  const env = domHost();
  t.after(env.dispose);
  const doc = env.win.document;
  const outer = doc.createElement("div");
  outer.className = "orbit-block";
  const root = doc.createElement("div");
  outer.append(root);
  doc.body.append(outer);

  let onInput: (() => void) | undefined;
  const handles: { el: HTMLElement; value: string }[] = [];
  const fieldsService: FieldsService = () => ({
    field(parent, options): FieldHandle {
      const wrap = doc.createElement("div");
      const tb = doc.createElement("div");
      tb.setAttribute("role", "textbox");
      tb.setAttribute("contenteditable", "true");
      tb.tabIndex = 0;
      wrap.append(tb);
      parent.append(wrap);
      const entry = { el: wrap, value: options.text ?? "" };
      handles.push(entry);
      onInput = options.onInput;
      return {
        el: wrap,
        get text() { return entry.value; },
        set text(next: string) { entry.value = next; },
        get empty() { return entry.value.length === 0; },
        composing: false,
        locked: false,
        kind: "plain",
        unload() {},
        focus() { tb.focus(); },
        insert(text: string) { entry.value += text; },
      };
    },
    composer() { throw new Error("unused"); },
    text() { throw new Error("unused"); },
    show() { throw new Error("unused"); },
  });

  const part: FormPart = {
    part: "form",
    fields: [{ name: "summary", label: "Summary", needed: true, as: "long", most: 80 }],
    label: "Submit",
    act: { does: "task.create", with: {} },
    says: "",
  };
  const frame = makeFrame("en");
  const formSession = createFormSession();
  const mounted = mount({ ...env.host, writing: signal(fieldsService) }, root, () => drawForm(part, frame, "f:long", { formSession }));
  env.flushFrames();

  const textbox = root.querySelector<HTMLElement>("[role='textbox']")!;
  const problemEl = root.querySelector<HTMLElement>(".orbit-field-frame-problem")!;
  assert.ok(textbox && problemEl);
  root.querySelector<HTMLButtonElement>("button.orbit-button")!.click();
  await drawn();
  env.flushFrames();

  assert.ok((problemEl.textContent ?? "").includes("Fill in"), problemEl.textContent ?? "");
  assert.equal(textbox.getAttribute("aria-invalid"), "true");
  assert.ok((textbox.getAttribute("aria-describedby") ?? "").split(/\s+/).includes(problemEl.id), "textbox describedby includes problem id");
  assert.equal(doc.activeElement, textbox, "submit focuses the invalid textbox");

  handles[0]!.value = "Done notes";
  onInput?.();
  await drawn();
  assert.equal(textbox.getAttribute("aria-invalid"), null);
  assert.ok(!(textbox.getAttribute("aria-describedby") ?? "").split(/\s+/).includes(problemEl.id));
  mounted.end();
});
