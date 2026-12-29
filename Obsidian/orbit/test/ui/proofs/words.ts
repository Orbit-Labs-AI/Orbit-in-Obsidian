import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";
import type { Screen } from "../kit/screen.ts";

declare const orbit: Bench;
const shelf = (screen: Screen, part: string, index: number, style = "width:520px;padding:20px") => screen.run((part: string, index: number, style: string) => { orbit.stand("shelf", (ground, life) => orbit.stock.find(one => one.declaration.id === part)!.examples[index]!.draw(ground, life), style); }, part, index, style);
type Heard = { role: string; name: string; description: string; expanded?: unknown; disabled?: unknown };
/** What a screen reader is told about the control that has the focus. */
async function heard(screen: Screen): Promise<Heard> {
  const { result } = await screen.send("Runtime.evaluate", { expression: "document.activeElement" }) as { result: { objectId: string } };
  const { nodes } = await screen.send("Accessibility.getPartialAXTree", { objectId: result.objectId, fetchRelatives: false }) as { nodes: { role: { value: string }; name?: { value: string }; description?: { value: string }; properties?: { name: string; value: { value: unknown } }[] }[] };
  const [node] = nodes, of = (name: string) => node!.properties?.find(property => property.name === name)?.value.value;
  return { role: node!.role.value, name: (node!.name?.value ?? "").replace("： ", "："), description: node!.description?.value ?? "", ...of("expanded") === undefined ? {} : { expanded: of("expanded") }, ...of("disabled") ? { disabled: true } : {} };
}
const slip = (screen: Screen) => screen.run(() => document.querySelector(".orbit-layer[data-kind=popover]")?.textContent ?? null);

export const words: readonly Proof[] = [
  { name: "every word that can be changed is reached by Tab and has the name of its field, its value and its reason", async run({ screen }) {
    await shelf(screen, "editable-word", 0);
    const found: Heard[] = [];
    for (let turn = 0; turn < 3; turn += 1) { await screen.key("Tab"); found.push(await heard(screen)); }
    assert.deepEqual(found.map(one => [one.role, one.name, one.expanded]), [["button", "负责人：沈以宁", false], ["button", "状态：进行中", false], ["button", "截止日期：1月9日", false]]);
    await screen.run(() => { orbit.clear(); });
    await shelf(screen, "editable-word", 4);
    await screen.key("Tab");
    assert.deepEqual(await heard(screen), { role: "button", name: "间隔：30 秒", description: "林澈为整个团队锁定了间隔，可以请他修改", disabled: true });
    await screen.key("Enter");
    await screen.rest(60);
    assert.deepEqual([await slip(screen), await screen.run(() => document.querySelector(".orbit-layer[data-kind=hint]")?.textContent)], [null, "林澈为整个团队锁定了间隔，可以请他修改"]);
  } },
  { name: "a word is changed with the keyboard alone: the slip opens on the present value, takes the new one and gives the focus back", async run({ screen }) {
    await shelf(screen, "editable-word", 0);
    const says = () => screen.run(() => document.querySelector(".orbit-sentence-pattern")!.textContent!.replace(/负责人：|状态：|截止日期：/g, ""));
    assert.equal(await says(), "沈以宁负责，进行中，1月9日截止。");
    await screen.key("Tab");
    await screen.key("Enter");
    await screen.rest(60);
    assert.deepEqual([(await heard(screen)).name.slice(0, 3), await screen.run(() => document.activeElement!.getAttribute("aria-checked"))], ["沈以宁", "true"]);
    await screen.key("ArrowDown");
    await screen.key("Escape");
    await screen.rest(300);
    assert.deepEqual([await says(), await slip(screen), (await heard(screen)).name], ["沈以宁负责，进行中，1月9日截止。", null, "负责人：沈以宁"]);
    await screen.key(" ");
    await screen.rest(60);
    await screen.key("ArrowDown");
    await screen.key("Enter");
    await screen.rest(300);
    assert.deepEqual([await says(), await slip(screen), (await heard(screen)).name], ["Marta Okafor负责，进行中，1月9日截止。", null, "负责人：Marta Okafor"]);
  } },
  { name: "an open list follows what may be chosen: what was locked, removed or blocked meanwhile is not written, and the list says so", async run({ screen }) {
    const seen: unknown[] = [];
    for (const change of ["locked", "removed", "blocked"] as const) for (const by of ["keys", "pointer"] as const) {
      await screen.run(() => {
        const chosen = orbit.state("marta"), locked = orbit.state(false), options = orbit.state<readonly { id: string; label: readonly [string, string]; blocked?: readonly [string, string] }[]>([{ id: "marta", label: ["Marta", "Marta"] }, { id: "robin", label: ["周牧远", "Robin"] }]);
        Object.assign(window, { chosen, locked, options });
        orbit.stand("shelf", () => orbit.createElement(orbit.EditableWord, { name: ["负责人", "Assignee"], change: { options: options.value, value: chosen }, ...locked.value ? { locked: ["林澈锁定了它", "Locked"] as const } : {} }), "padding:20px");
      });
      await screen.key("Tab"); await screen.key("Enter"); await screen.rest(60);
      await screen.key("ArrowDown");
      const at = await screen.at(".orbit-layer [role=radio]", 1);
      await screen.run((change: string) => {
        const { locked, options } = window as unknown as { locked: { value: boolean }; options: { value: readonly object[] } };
        if (change === "locked") locked.value = true;
        else options.value = change === "removed" ? options.value.slice(0, 1) : options.value.map((option, index) => index ? { ...option, blocked: ["这一周不在", "Away this week"] } : option);
      }, change);
      await screen.rest(60);
      const says = await slip(screen), inside = await screen.run(() => document.querySelector(".orbit-layer")!.contains(document.activeElement));
      if (by === "keys") await screen.key("Enter"); else await screen.click(at);
      await screen.rest(300);
      seen.push([change, by, says, inside, await screen.run(() => (window as unknown as { chosen: { value: string } }).chosen.value)]);
      await screen.key("Escape");
      await screen.rest(300);
      seen.push(await slip(screen));
      await screen.run(() => { orbit.clear(); });
    }
    const says = { locked: "负责人林澈锁定了它", removed: "负责人负责人Marta", blocked: "负责人负责人Marta周牧远这一周不在" };
    assert.deepEqual(seen, (["locked", "removed", "blocked"] as const).flatMap(change => ["keys", "pointer"].flatMap(by => [[change, by, says[change], true, "marta"], null])));
  } },
  { name: "a link says what kind of thing it leads to, its name and its status, in both languages", async run({ screen }) {
    const heardIn = async (language: "zh" | "en") => {
      await screen.run((language: "zh" | "en") => { orbit.clear(); orbit.speak(language); }, language);
      await shelf(screen, "item-link", 1);
      const found: string[] = [];
      for (let turn = 0; turn < 2; turn += 1) { await screen.key("Tab"); found.push((await heard(screen)).name.replace(/\s+/g, " ")); }
      return found;
    };
    assert.deepEqual(await heardIn("en"), ["Task: 向保护区申请 2026 年的航拍底图 T-107 In progress", "Decision: 选定封面：涨潮时的黑腹滨鹬群，还是退潮后的脚印 D-12"]);
    assert.deepEqual((await heardIn("zh")).map(name => name.replace(/^(..：) /, "$1")), ["任务：向保护区申请 2026 年的航拍底图 T-107 进行中", "决策：选定封面：涨潮时的黑腹滨鹬群，还是退潮后的脚印 D-12"]);
  } },
  { name: "every word in the gallery that looks as if it could be changed does something, and Escape takes it back", async run({ screen }) {
    const idle: string[] = [], count = await screen.run(() => orbit.stock.find(one => one.declaration.id === "editable-word")!.examples.length);
    for (let example = 0; example < count; example += 1) {
      await shelf(screen, "editable-word", example, "width:300px;padding:20px");
      const words = await screen.run(() => [...document.querySelectorAll("#shelf .orbit-editable-word")].map(word => word.getAttribute("data-state")));
      for (const [index, state] of words.entries()) if (state !== "locked") {
        const says = () => screen.run((index: number) => document.querySelectorAll("#shelf .orbit-editable-word")[index]!.textContent, index), before = await says();
        await screen.run((index: number) => { document.querySelectorAll<HTMLElement>("#shelf .orbit-editable-word")[index]!.focus(); }, index);
        await screen.key("Enter");
        await screen.rest(60);
        const opened = await slip(screen) !== null;
        if (!opened && await says() === before) idle.push(`${example}: ${before}`);
        if (opened) {
          await screen.key("Escape");
          await screen.rest(300);
          assert.deepEqual([await slip(screen), await says()], [null, before]);
        } else await screen.key("Enter");
      }
      await screen.run(() => { orbit.clear(); });
    }
    assert.deepEqual(idle, []);
  } },
  { name: "a slip shows what the word means, where it counts, and Use default puts it back", async run({ screen }) {
    await shelf(screen, "editable-word", 8);
    await screen.key("Tab");
    await screen.key("Enter");
    await screen.rest(60);
    const openZh = await screen.run(() => ({
      about: document.querySelector(".orbit-layer .orbit-editable-word-about")?.textContent,
      note: document.querySelector(".orbit-layer .orbit-editable-word-note")?.textContent,
      counts: document.querySelector(".orbit-layer .orbit-editable-word-counts")?.textContent,
      reset: document.querySelector(".orbit-layer .orbit-editable-word-foot button")?.textContent,
    }));
    assert.deepEqual(openZh, {
      about: "决定链接卡片里显示多少摘要与图片。",
      note: "团队建议：完整",
      counts: "在你的所有设备上",
      reset: "恢复默认",
    });
    await screen.run(() => { orbit.speak("en"); });
    await screen.rest(40);
    assert.equal(await screen.run(() => document.querySelector(".orbit-layer .orbit-editable-word-foot button")?.textContent), "Use default");
    await screen.key("Tab");
    await screen.key("Enter");
    await screen.rest(300);
    assert.deepEqual([await slip(screen), await screen.run(() => document.querySelector("#shelf .orbit-editable-word")?.textContent)], [null, "Card layout:full"]);
    assert.equal((await heard(screen)).name, "Card layout: full");
    await screen.key("Enter");
    await screen.rest(60);
    assert.equal(await screen.run(() => document.querySelector(".orbit-layer .orbit-editable-word-foot button")), null);
    await screen.key("Escape");
    await screen.rest(300);
    await screen.run(() => { orbit.speak("zh"); });
  } },
  { name: "a value that cannot be read is put right on its slip", async run({ screen }) {
    await shelf(screen, "editable-word", 6);
    await screen.key("Tab"); await screen.key("Enter"); await screen.rest(60);
    await screen.type("24");
    await screen.rest(30);
    await screen.key("Tab"); await screen.key("Enter"); await screen.rest(300);
    assert.deepEqual([await slip(screen), await screen.run(() => { const word = document.querySelector("#shelf .orbit-editable-word")!; return [word.textContent, word.getAttribute("aria-invalid")]; })], [null, ["预计用时：24 小时", null]]);
  } },
  { name: "a word with two values turns at a press, and its sentence follows in both languages", async run({ screen }) {
    await shelf(screen, "editable-word", 1);
    const at = await screen.at("#shelf .orbit-editable-word");
    await screen.click(at);
    await screen.run(() => { orbit.speak("en"); });
    await screen.rest(40);
    assert.equal(await screen.run(() => document.querySelector(".orbit-sentence-pattern")!.textContent), "Shows Whose tasks:my tasks, the earliest due date first.");
    await screen.click(await screen.at("#shelf .orbit-editable-word"));
  } },
  { name: "at rest a line stands below every word that can be changed, and below no link", async run({ screen }) {
    const lines = await screen.run(() => {
      const drawn = (part: string) => { const parts = orbit.stock.find(one => one.declaration.id === part)!; orbit.stand(part, (ground, life) => parts.examples.map(example => example.draw(ground, life))); return [...document.querySelectorAll<HTMLElement>(`#${part} .orbit-${part}`)]; };
      const line = (element: HTMLElement) => { const { backgroundImage, textDecorationLine } = getComputedStyle(element); return backgroundImage !== "none" || textDecorationLine.includes("underline"); };
      return { words: drawn("editable-word").filter(word => word.dataset.state !== "locked").map(line), locked: [...document.querySelectorAll<HTMLElement>("[data-state=locked]")].map(line), links: drawn("item-link").flatMap(link => [link, ...link.querySelectorAll<HTMLElement>("*")]).map(line) };
    });
    assert.ok(lines.words.length > 8 && lines.links.length > 8);
    assert.deepEqual([new Set(lines.words), new Set(lines.locked), new Set(lines.links)], [new Set([true]), new Set([false]), new Set([false])]);
  } },
  { name: "a long value wraps with its sentence, stays inside, and its slip opens at it", async run({ screen }) {
    await shelf(screen, "editable-word", 7, "width:300px;padding:20px");
    const look = await screen.run(() => { const word = document.querySelector("#shelf .orbit-editable-word")!, box = document.querySelector("#shelf .orbit-sentence-pattern")!; return { lines: word.getClientRects().length, wide: Math.max(...[...word.getClientRects()].map(rect => rect.right)) <= box.getBoundingClientRect().right + 4, over: box.scrollWidth > box.clientWidth + 4 }; });
    assert.deepEqual([look.lines >= 3, look.wide, look.over], [true, true, false]);
  } },
  { name: "words and links can be hit: 24 px for a pointer, 44 px for a finger", async run({ screen }) {
    const small = (least: number) => screen.run((least: number) => {
      for (const { declaration, examples } of orbit.stock) if (!["dialog", "tree-table", "text-field"].includes(declaration.id)) orbit.stand(declaration.id, (ground, life) => examples.map(example => example.draw(ground, life)), "width:340px;padding:10px");
      const found = [...document.querySelectorAll<HTMLElement>(".bench :is(button, [role=button], [role=link])")].filter(element => getComputedStyle(element).visibility === "visible" && ![...element.getClientRects()].every(rect => rect.height >= least - 0.6 && rect.width >= 24)).map(element => `${element.className} ${element.textContent} ${[...element.getClientRects()].map(rect => `${Math.round(rect.width)}x${Math.round(rect.height)}`)}`);
      orbit.clear();
      return [...new Set(found)];
    }, least);
    assert.deepEqual(await small(24), []);
    await screen.size(360, 800, true);
    assert.deepEqual(await small(44), []);
  } },
  { name: "short buttons reach 24 px for a pointer and 44 px in both sides for a finger regardless of label width", async run({ screen }) {
    const measure = () => screen.run(() => {
      orbit.clear();
      const { createElement: e, Button } = orbit;
      orbit.stand("short", () => e("div", { class: "orbit", style: { display: "flex", gap: "8px", alignItems: "center" } },
        e(Button, { label: ["i", "i"], onPress: () => {} }),
        e(Button, { label: ["好", "OK"], onPress: () => {} }),
        e(Button, { label: ["取消", "No"], onPress: () => {} }),
        e(Button, { label: ["撤销", "Go"], tone: "main", onPress: () => {} }),
        e("span", { class: "orbit", id: "after" }, "next")), "padding:20px");
      return [...document.querySelectorAll<HTMLElement>("#short .orbit-button")].map(button => { const { width, height } = button.getBoundingClientRect(); return { text: button.textContent, width: Math.round(width), height: Math.round(height) }; });
    });
    await screen.size(1100, 800, false);
    const desktop = await measure();
    assert.deepEqual(desktop.filter(one => one.width < 24 || one.height < 24), []);
    assert.ok(desktop[0]!.width < 44, "desktop keeps compact width for a one-letter button");
    await screen.size(360, 800, true);
    const touch = await measure();
    assert.deepEqual(touch.filter(one => one.width < 44 || one.height < 44), []);
  } },
  { name: "a finger opens the slip of a word, chooses in it, and closes it with a touch beside it", async run({ screen }) {
    await screen.size(360, 800, true);
    await shelf(screen, "editable-word", 0, "width:320px;padding:20px");
    const tap = async (at: { x: number; y: number }) => { await screen.touch("touchStart", at); await screen.touch("touchEnd"); await screen.rest(320); };
    await tap(await screen.at("#shelf .orbit-editable-word", 2));
    assert.equal(await slip(screen), "截止日期截止日期1月9日1月12日没有截止日期");
    await tap(await screen.at(".orbit-layer [role=radio]", 1));
    assert.deepEqual([await slip(screen), await screen.run(() => document.querySelectorAll("#shelf .orbit-editable-word")[2]!.textContent)], [null, "截止日期：1月12日"]);
    await tap(await screen.at("#shelf .orbit-editable-word", 0));
    assert.notEqual(await slip(screen), null);
    await tap({ x: 340, y: 700 });
    assert.equal(await slip(screen), null);
  } },
  { name: "choosing another option moves nothing, although the chosen one is bold", async run({ screen }) {
    const moved: unknown[] = [];
    for (const language of ["zh", "en"] as const) for (const count of [false, true]) {
      await screen.run((language: "zh" | "en", count: boolean) => {
        orbit.clear();
        orbit.speak(language);
        const value = orbit.state("a");
        orbit.stand("shelf", () => orbit.createElement(orbit.Segmented, { label: ["布局", "Layout"], value, options: ([["a", "目录", "Contents"], ["b", "表格", "Table"], ["c", "依赖图", "Dependency graph"]] as const).map(([id, zh, en]) => ({ id, label: [zh, en] as const, count: count ? 12 : undefined })) }), "width:640px;padding:20px");
      }, language, count);
      const places = () => screen.run(() => [...document.querySelectorAll("#shelf [role=radio]")].flatMap(option => { const { left, right } = option.getBoundingClientRect(); return [left, right]; }));
      await screen.rest(60);
      const before = await places();
      for (const index of [1, 2, 0]) {
        await screen.click(await screen.at("#shelf [role=radio]", index));
        await screen.rest(30);
        assert.equal(await screen.run(() => [...document.querySelectorAll("#shelf [role=radio]")].findIndex(option => option.getAttribute("aria-checked") === "true")), index);
        const shift = Math.max(...(await places()).map((place, at) => Math.abs(place - before[at]!)));
        if (shift > 0.1) moved.push({ language, count, index, shift });
      }
    }
    assert.deepEqual(moved, []);
  } },
  { name: "row segmented options stay at least 24 px wide on desktop and leave focus-ring air without moving the row", async run({ screen }) {
    await screen.size(1100, 800, false);
    const measured = await screen.run(() => {
      orbit.clear();
      const value = orbit.state("pdf");
      orbit.stand("seg", () => orbit.createElement("div", { class: "orbit", style: { display: "grid", gap: "8px" } },
        orbit.createElement("div", { class: "orbit", id: "ref" }, "PDF"),
        orbit.createElement(orbit.Segmented, { label: ["格式", "Format"], value, options: [{ id: "pdf", label: ["PDF", "PDF"] }, { id: "word", label: ["Word", "Word"] }, { id: "one", label: ["i", "i"] }] })), "width:320px;padding:20px");
      const refLeft = document.getElementById("ref")!.getBoundingClientRect().left;
      const options = [...document.querySelectorAll<HTMLElement>("#seg [role=radio]")];
      return options.map(option => {
        const box = option.getBoundingClientRect();
        const nameEl = option.querySelector<HTMLElement>(".orbit-segmented-name")!;
        const name = nameEl.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(nameEl.firstChild!);
        const glyphs = range.getBoundingClientRect();
        return {
          text: option.textContent,
          width: Math.round(box.width),
          height: Math.round(box.height),
          padLeft: Math.round(glyphs.left - box.left),
          padRight: Math.round(box.right - glyphs.right),
          padTop: Math.round(glyphs.top - box.top),
          padBottom: Math.round(box.bottom - glyphs.bottom),
          alignDrift: Math.round(Math.abs(name.left - refLeft)),
        };
      });
    });
    assert.equal(measured[0]!.alignDrift, 0, "first option letters stay aligned with the row above");
    assert.deepEqual(measured.filter(one => one.width < 24 || one.height < 24), []);
    assert.deepEqual(measured.filter(one => one.padLeft < 6 || one.padRight < 6 || one.padTop < 4 || one.padBottom < 4), []);
  } },
  { name: "an option that cannot be chosen says why, stays reachable and is not chosen", async run({ screen }) {
    await shelf(screen, "segmented", 2);
    await screen.key("Tab"); await screen.key("ArrowRight");
    const { role, name, description, disabled } = await heard(screen);
    assert.deepEqual([role, name.replace(/\s+/g, ""), description, disabled], ["radio", "语义", "索引还在建立，大约还要 3 分钟", true]);
    await screen.key("Enter");
    assert.equal(await screen.run(() => document.activeElement!.getAttribute("aria-checked")), "false");
  } },
  { name: "a filter says whether it is on, and one in effect is removed with Delete", async run({ screen }) {
    await shelf(screen, "filter-chip", 0);
    await screen.key("Tab"); await screen.key("Tab");
    await screen.key("Enter");
    assert.deepEqual(await screen.run(() => [...document.querySelectorAll("#shelf button")].map(chip => [chip.textContent, chip.getAttribute("aria-pressed")])), [["逾期1", "true"], ["等待5", "true"], ["待验收2", "false"]]);
    await screen.key("Enter");
    await screen.run(() => { orbit.clear(); });
    await shelf(screen, "filter-chip", 1);
    await screen.key("Tab");
    assert.equal((await heard(screen)).name, "移除筛选：项目：候鸟手册");
    await screen.key("Delete");
    await screen.rest(30);
    assert.equal(await screen.run(() => document.querySelectorAll("#shelf button").length), 1);
  } },
  { name: "what does not fit into a row of actions is in More, with its words, and the arrow keys walk through both", async run({ screen }) {
    await screen.run(() => {
      Object.assign(window, { pressed: "" });
      orbit.stand("shelf", () => orbit.createElement("div", { class: "orbit", style: { display: "flex", width: "200px" } }, orbit.createElement(orbit.Toolbar, { label: ["操作", "Actions"], edge: "start", actions: orbit.taskActions().map(action => ({ ...action, onPress: () => { Object.assign(window, { pressed: action.id }); } })) })), "padding:20px");
    });
    await screen.rest(60);
    const now = () => screen.run(() => document.activeElement!.textContent);
    await screen.key("Tab");
    const walked = [await now()];
    for (let turn = 0; turn < 4; turn += 1) { await screen.key("ArrowRight"); walked.push(await now()); }
    assert.deepEqual(walked, ["写评论", "复制链接", "打开笔记", "更多", "写评论"]);
    await screen.key("ArrowLeft");
    await screen.key("Enter");
    await screen.rest(60);
    assert.equal(await screen.run(() => [...document.querySelectorAll(".orbit-layer .orbit-menu-line")].map(line => line.textContent).join()), "关注,查看修改记录,归档");
    await screen.key("End");
    await screen.key("Enter");
    await screen.rest(300);
    assert.deepEqual([await screen.run(() => (window as unknown as { pressed: string }).pressed), await slip(screen), await now()], ["archive", null, "更多"]);
  } },
];
