import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";

declare const orbit: Bench;

export const notes: readonly Proof[] = [
  { name: "note choices omit linked, hidden, Orbit and archived notes, find a folder, alias and Pinyin, and add in tick order across a rename", async run({ screen }) {
    await screen.run(() => {
      orbit.speak("en");
      const first = { path: "Birds/候鸟手册.md", changed: 20, also: ["Flyway"] };
      const record = orbit.box("linked");
      const host = orbit.host, old = host.notes;
      host.notes = () => [
        first, { path: "Field/Count.md", changed: 30 }, { path: "old.md", changed: 40 },
        { path: "private/.cache/hidden.md", changed: 50 }, { path: "Orbit/internal.md", changed: 60 },
        { path: ".config.md", changed: 70 }, { path: "History/Spring.md", changed: 80 },
        ...Array.from({ length: 160 }, (_, i) => ({ path: "Other/n" + i + ".md", changed: 5 })),
      ];
      const label = { zh: "关联笔记", en: "Link notes" };
      orbit.stand("choose-notes", (_ground, life) => {
        life.own(() => { if (old) host.notes = old; else delete host.notes; });
        return orbit.h(orbit.Button, { label: orbit.pair(label), onPress: orbit.popover({
          title: orbit.pair(label), head: "heard", draw: close => orbit.notes({
            label, linked: () => ["old.md"], archived: path => path.startsWith("History/"),
            onApply: paths => { record.textContent += JSON.stringify(paths); },
          }, close),
        }) });
      }, "padding:12px");
      record.onclick = () => { first.path = "Birds/Autumn.md"; };
    });
    await screen.click(await screen.at("#choose-notes button"));
    const current = () => [...document.querySelectorAll(".orbit-notes [role=option]")].map(row => row.textContent!);
    const first = await screen.run(current);
    assert.match(first[0]!, /Count.*Field/);
    assert.match(first[1]!, /候鸟手册.*Birds/);
    assert.match(await screen.run(() => document.querySelector(".orbit-picker-list-more")?.textContent ?? ""), /150.*162/);
    const search = async (word: string) => {
      await screen.run(word => {
        const input = document.querySelector<HTMLInputElement>(".orbit-notes input")!;
        input.value = word;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }, word);
      await screen.rest(50);
      return screen.run(current);
    };
    for (const word of ["Birds", "Flyway", "houniao"]) assert.match((await search(word))[0]!, /候鸟手册/);
    await screen.click(await screen.at(".orbit-notes [role=option]"));
    assert.match((await search("Count"))[0]!, /Count/);
    await screen.click(await screen.at(".orbit-notes [role=option]"));
    assert.equal(await screen.run(() => document.querySelector("#linked")!.textContent), "");
    await screen.run(() => document.querySelector<HTMLElement>("#linked")!.click());
    await screen.click(await screen.at(".orbit-notes [data-tone=main]"));
    assert.equal(await screen.run(() => document.querySelector("#linked")!.textContent), '["Birds/Autumn.md","Field/Count.md"]');
  } },
  { name: "a link opens by its lasting key after a rename, Delete removes without opening and a missing link also has a remove button", async run({ screen }) {
    await screen.run(() => {
      const record = orbit.box("changed");
      const paths = new Map([["page", "Spring.md"]]);
      orbit.stand("links", () => (["note", "decision", "task"] as const).map(to => orbit.h(orbit.ItemLink, {
        to, title: to, onOpen: () => { record.textContent += paths.get("page"); },
        ...(to === "task" && { missing: ["不在了", "Missing"] as const }),
        onRemove: (event: Event) => { record.textContent += ":" + to + "/" + event.type; },
      })), "padding:12px");
      paths.set("page", "Autumn.md");
    });
    await screen.click(await screen.at("#links [role=link]"));
    await screen.key("Delete");
    await screen.click(await screen.at("#links button", 1));
    await screen.click(await screen.at("#links button", 2));
    assert.equal(await screen.run(() => document.querySelector("#changed")!.textContent), "Autumn.md:note/keydown:decision/click:task/click");
  } },
  { name: "a note can be unlinked by a finger without hitting the link", async run({ screen }) {
    await screen.size(390, 844, true);
    await screen.run(() => { orbit.stand("finger", () => orbit.h(orbit.ItemLink, {
      to: "note", title: "Spring", onOpen: () => { document.title = "opened"; }, onRemove: () => { document.title = "unlinked"; },
    })); });
    const box = await screen.run(() => { const { width, height } = document.querySelector("#finger button")!.getBoundingClientRect(); return { width, height }; });
    assert.ok(box.width >= 44 && box.height >= 44, JSON.stringify(box));
    await screen.touch("touchStart", await screen.at("#finger button"));
    await screen.touch("touchEnd");
    await screen.rest(80);
    assert.equal(await screen.run(() => document.title), "unlinked");
  } },
];

export const nativeNotes: readonly Proof[] = [
  { name: "two vault notes become one change, a rename follows the tick and removing a link keeps its file", async run({ screen }) {
    await screen.run(() => {
      const { vault } = window.orbitProof.app, linked = orbit.state<readonly import("obsidian").TFile[]>([]);
      const label = { zh: "关联笔记", en: "Link notes" }, changes = orbit.box("note-changes");
      orbit.stand("native-notes", () => [
        orbit.h(orbit.Button, { label: orbit.pair(label), onPress: orbit.popover({
          title: orbit.pair(label), head: "heard", draw: close => orbit.notes({
            label, linked: () => linked.value.map(file => file.path),
            onApply: paths => {
              changes.textContent += paths.length;
              linked.value = paths.map(path => vault.getFileByPath(path)!);
            },
          }, close),
        }) }),
        ...linked.value.map(file => orbit.h(orbit.ItemLink, {
          key: file.path, title: file.basename, to: "note", onOpen: () => { changes.dataset.opened = file.path; },
          onRemove: () => { linked.value = linked.peek().filter(other => other !== file); },
        })),
      ], "padding:16px");
    });
    await screen.click(await screen.at("#native-notes button"));
    for (const path of ["Alpha note.md", "Beta note.md"]) await screen.click(await screen.at('.orbit-notes [data-opt="' + path + '"]'));
    const rename = async (before: string, after: string) => {
      const { vault } = window.orbitProof.app;
      await vault.rename(vault.getFileByPath(before)!, after);
    };
    await screen.run(rename, "Alpha note.md", "Autumn.md");
    try {
      await screen.click(await screen.at(".orbit-notes [data-tone=main]"));
      assert.equal(await screen.run(() => document.querySelector("#note-changes")!.textContent), "2");
      await screen.click(await screen.at("#native-notes .orbit-item-link-pair button", 1));
      await screen.click(await screen.at("#native-notes [role=link]"));
      assert.deepEqual(await screen.run(() => [
        document.querySelectorAll("#native-notes [role=link]").length,
        document.querySelector<HTMLElement>("#note-changes")!.dataset.opened,
        !!window.orbitProof.app.vault.getFileByPath("Beta note.md"),
      ]), [1, "Autumn.md", true]);
    } finally {
      await screen.run(rename, "Autumn.md", "Alpha note.md");
    }
  } },
];
