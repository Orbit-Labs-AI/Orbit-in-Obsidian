import type { Base, DraftKey } from "../../../../src/ui/rich-field/index.ts";
import { boxes } from "./boxes.ts";
import { OTHERS, sleep, type LabHost, type Reporter } from "./harness.ts";

export const setup = { alone: true } as const;

export async function run(lab: LabHost, { check }: Reporter): Promise<void> {
  const { open, close, focus, get, state, strip, texts, button, stored, trigger, told } = boxes(lab, "en");
  const PLUGINS = ["orbit-field-lab", "nosy"];

  await lab.eval(async (filePath: string) => {
    const w = globalThis as any;
    await w.app.workspace.getLeaf(false).openFile(w.app.vault.getFileByPath(filePath), { state: { mode: "source", source: false } });
    return true;
  }, OTHERS);

  {
    const key: DraftKey = ["verdict", "b2-1-slow-send"];
    await lab.eval(async (k: DraftKey) => {
      const { store } = (globalThis as any).__lab.shared.writings;
      await store.put({ key: k, text: "IMPORTANT OLD DRAFT", at: new Date().toISOString() });
      const origGet = store.get.bind(store);
      store.get = async (arg: DraftKey) => {
        await new Promise(resolve => setTimeout(resolve, 350));
        store.get = origGet;
        return origGet(arg);
      };
      return true;
    }, key);
    const id = await lab.eval((k: DraftKey) => (globalThis as any).__lab.open({ kind: "composer", language: "en", draft: k }), key);
    await focus(id);
    await lab.type("hi", 10);
    await lab.enter({ mod: true, wait: 650 });
    const afterFirstSend = {
      sent: await texts(id),
      text: await get(id),
      st: await state(id),
      disk: await stored(key),
    };
    await focus(id);
    await lab.enter({ mod: true, wait: 250 });
    const afterSecondSend = {
      sent: await texts(id),
      text: await get(id),
      disk: await stored(key),
    };
    await close(id);
    check(
      "B2.1 slow-disk send aborts premature fragment, merges both drafts, and sends full draft on confirmation",
      afterFirstSend.sent.length === 0
        && afterFirstSend.text === "IMPORTANT OLD DRAFT\nhi"
        && afterFirstSend.disk?.text === "IMPORTANT OLD DRAFT\nhi"
        && afterFirstSend.st.state === "draft" && afterFirstSend.st.locked === false
        && afterFirstSend.st.bar.includes("Loaded an earlier draft")
        && afterSecondSend.sent.length === 1
        && afterSecondSend.sent[0]?.text === "IMPORTANT OLD DRAFT\nhi"
        && afterSecondSend.text === "" && afterSecondSend.disk === null,
      { afterFirstSend, afterSecondSend },
    );
  }

  {
    const key: DraftKey = ["verdict", "b2-5-join-pick"];
    const base: Base = { text: "base", revision: "1" };
    await lab.eval(async (k: DraftKey, b: Base) => {
      const { store } = (globalThis as any).__lab.shared.writings;
      await store.put({
        key: k,
        text: "base @AlphainO",
        base: b,
        at: new Date().toISOString(),
        picks: [{ id: "p1", trigger: "mention.name", value: "agent:AlphainO", text: "@AlphainO", from: 5, to: 14 }],
      });
      const origGet = store.get.bind(store);
      store.get = async (arg: DraftKey) => {
        await new Promise(resolve => setTimeout(resolve, 300));
        store.get = origGet;
        return origGet(arg);
      };
      return true;
    }, key, base);
    const id = await lab.eval((k: DraftKey, b: Base) => (globalThis as any).__lab.open({ kind: "composer", language: "en", draft: k, base: b }), key, base);
    await lab.eval((i: number) => {
      (globalThis as any).__lab.held[i].field.focus(0);
      return true;
    }, id);
    await lab.type("PRE ", 10);
    await sleep(500);
    const textAfterJoin = await get(id);
    const stripAfterJoin = await strip(id);
    await focus(id);
    await lab.enter({ mod: true, wait: 250 });
    const [sent] = await texts(id);
    await close(id);
    check(
      "B2.5 slow-disk #join remaps saved picks across prepended text and keeps strip and sent pick intact",
      textAfterJoin === "PRE base @AlphainO"
        && stripAfterJoin.includes("agent:AlphainO")
        && sent?.picks.length === 1
        && sent.text.slice(sent.picks[0]!.from, sent.picks[0]!.to) === "@AlphainO",
      { textAfterJoin, stripAfterJoin, sent },
    );
  }

  {
    const res11 = await lab.eval(async () => {
      const { writing: sample, leave } = (globalThis as any).__lab.shared.writings.take(["verdict", "ctor"]);
      const WritingCtor = sample.constructor;
      await leave();
      const mem = new Map<string, unknown>();
      const releasePuts: Array<() => void> = [];
      let putCalls = 0;
      const slowStore = {
        async get(key: DraftKey) {
          return mem.get(JSON.stringify(key)) ?? null;
        },
        async put(draft: { key: DraftKey }) {
          putCalls++;
          const k = JSON.stringify(draft.key);
          if (putCalls === 1) await new Promise<void>(resolve => { releasePuts.push(resolve); });
          mem.set(k, draft);
        },
        async delete(key: DraftKey) {
          mem.delete(JSON.stringify(key));
        },
        async list() {
          return [...mem.values()];
        },
      };
      const w = new WritingCtor(slowStore, ["verdict", "b2-11"], (globalThis as any).__lab.shared.writings.clock);
      await w.load(() => {});
      w.text = "should be deleted";
      w.touch();
      await new Promise(resolve => setTimeout(resolve, 30));
      const forgetDone = w.forget();
      await new Promise(resolve => setTimeout(resolve, 20));
      releasePuts[0]?.();
      await forgetDone;
      await new Promise(resolve => setTimeout(resolve, 30));
      return {
        afterAll: mem.get(JSON.stringify(["verdict", "b2-11"])) ?? null,
        kept: w.kept as string,
      };
    });
    check(
      "B2.11 serialized Writing queue prevents slow put from resurrecting a forgotten draft",
      res11.afterAll === null && res11.kept === "nothing",
      res11,
    );
  }

  {
    const key: DraftKey = ["verdict", "b2-4-unread"];
    await lab.eval(() => {
      const { store } = (globalThis as any).__lab.shared.writings;
      const origGet = store.get.bind(store);
      store.get = async () => {
        store.get = origGet;
        throw new Error("IDB busy");
      };
      return true;
    });
    const id = await open({ draft: key });
    await focus(id);
    await lab.type("sent ok", 10);
    await lab.enter({ mod: true, wait: 250 });
    const st = await state(id);
    const textAfter = await get(id);
    await close(id);
    check(
      "B2.4 failed store.get leaves no false kept-on-device banner on an empty sent composer",
      textAfter === "" && st.state === "empty" && st.bar === "",
      { textAfter, st },
    );
  }

  {
    const key: DraftKey = ["verdict", "v4-multi-unheard"];
    await lab.eval(() => {
      const w = globalThis as any;
      w.__atkSentCalls = [];
      w.__atkT2Fail = true;
      w.__atkRemoveT2 = w.__lab.triggers.add({
        id: "atk.tilde",
        opens: "~",
        find: ({ query }: { query: string }) => ["Beta"].filter(x => x.toLowerCase().includes(query.toLowerCase())),
        show: (item: string, row: HTMLElement) => row.createSpan({ text: item }),
        text: (item: string) => `~${item} `,
        value: (item: string) => `tilde:${item}`,
        sent: async ({ picks, key: sendKey }: { picks: unknown[]; key: string }) => {
          w.__atkSentCalls.push(["tilde", sendKey, picks.length]);
          if (w.__atkT2Fail) throw new Error("tilde failed");
        },
      });
      w.__lab.hears = "throws";
      return true;
    });
    const id = await open({ draft: key, made: "m:3" });
    await focus(id);
    await told();
    await lab.type("@alph", 15);
    await sleep(220);
    await lab.enter({ wait: 100 });
    await lab.type("~Be", 15);
    await sleep(220);
    await lab.enter({ wait: 100 });
    await lab.enter({ mod: true, wait: 350 });
    const barBothFailed = (await state(id)).bar;

    await lab.eval(() => {
      const w = globalThis as any;
      w.__lab.hears = "yes";
      return true;
    });
    await button("Ask again", id);
    await sleep(250);
    const barOnlyTilde = (await state(id)).bar;

    await lab.eval(() => {
      const w = globalThis as any;
      w.__atkT2Fail = false;
      return true;
    });
    await button("Ask again", id);
    await sleep(250);
    const finalCounts = await lab.eval((i: number) => {
      const w = globalThis as any;
      const out = {
        bar: w.__lab.held[i].box.el.querySelector(".orbit-writing-bar").textContent as string,
        mentionSent: (w.__lab.told as unknown[][]).filter(x => x[0] === "sent").length,
        tildeSent: (w.__atkSentCalls as unknown[][]).length,
      };
      w.__atkRemoveT2?.();
      return out;
    }, id);
    await close(id);
    check(
      "V4_fixed / B2.6 unheard retains every failed trigger, retries all, and drops each entry only on success",
      barBothFailed.includes("the agent is away")
        && barBothFailed.includes("tilde failed")
        && !barOnlyTilde.includes("the agent is away")
        && barOnlyTilde.includes("tilde failed")
        && finalCounts.bar === ""
        && finalCounts.mentionSent === 2
        && finalCounts.tildeSent === 3,
      { barBothFailed, barOnlyTilde, finalCounts },
    );
  }

  {
    const key: DraftKey = ["verdict", "chat-no-skip"];
    await trigger({ before: "throws" });
    const id = await open({ draft: key, withoutAsking: false, enter: "send" });
    await focus(id);
    await lab.type("@alph", 15);
    await sleep(200);
    await lab.enter({ wait: 80 });
    await lab.type("check this", 10);
    await lab.enter({ wait: 250 });
    const st = await state(id);
    const hasSkip = await lab.eval((i: number) => {
      const btns = [...(globalThis as any).__lab.held[i].box.el.querySelectorAll("button")] as HTMLButtonElement[];
      return btns.some(b => b.textContent === "Send without asking");
    }, id);
    await button("Back to the text", id);
    await sleep(100);
    const afterBack = await state(id), prompt = await get(id), sent = await texts(id);
    await trigger();
    await close(id);
    const draft = await stored(key);
    check(
      "withoutAsking=false hides Send without asking when before() fails and keeps the draft waiting",
      st.state === "asking"
        && !hasSkip
        && st.bar.includes("Back to the text")
        && afterBack.state === "draft"
        && prompt === "@AlphainO check this" && sent.length === 0
        && draft?.text === prompt && draft.sending === undefined,
      { st, hasSkip, afterBack, prompt, sent, draft },
    );
  }

  {
    const key: DraftKey = ["verdict", "crash-mid-send"];
    await open({ draft: key, delay: 5000 });
    await focus();
    await lab.type("@alph", 15);
    await sleep(200);
    await lab.enter({ wait: 80 });
    await lab.type("mid flight", 10);
    await lab.enter({ mod: true, wait: 350 });
    const onDiskBeforeCrash = await stored(key);
    await lab.crash();
    await lab.again(PLUGINS);
    await sleep(300);
    const sentBeforeOpen = await told();
    const id = await open({ draft: key });
    await sleep(250);
    const st = await state(id);
    const recoveredText = await get(id);
    const sentAfterOpen = await texts(id);
    const toldAfterOpen = await told();
    await button("Throw away", id);
    await sleep(150);
    const afterThrow = await stored(key);
    await close(id);
    check(
      "disk holds key, picks, and question before send leaves; crash recovery never auto-sends or auto-asks and explains state",
      Boolean(onDiskBeforeCrash?.sending)
        && onDiskBeforeCrash?.question === "agreed"
        && onDiskBeforeCrash?.picks?.length === 1
        && sentBeforeOpen.length === 0
        && sentAfterOpen.length === 0
        && toldAfterOpen.length === 0
        && recoveredText === "@AlphainO mid flight"
        && st.bar.includes("Previous send was interrupted")
        && afterThrow === null,
      { onDiskBeforeCrash, st, recoveredText, sentAfterOpen, toldAfterOpen, afterThrow },
    );
  }

  {
    const shotRoot = process.env["FIELD_SHOTS"] || "";
    const cases: readonly { readonly name: string; readonly width: number; readonly height: number; readonly theme: "light" | "dark"; readonly lang: "zh" | "en" }[] = [
      { name: "composer-desktop-light-zh", width: 1100, height: 800, theme: "light", lang: "zh" },
      { name: "composer-mobile-dark-zh", width: 360, height: 740, theme: "dark", lang: "zh" },
      { name: "composer-mobile-light-en", width: 360, height: 740, theme: "light", lang: "en" },
      { name: "composer-desktop-dark-en", width: 1100, height: 800, theme: "dark", lang: "en" },
    ];
    const results: Record<string, { overflow: boolean; sendLabel: string; cancelLabel: string; bar: string; strip: string }> = {};
    for (const c of cases) {
      await lab.size(c.width, c.height);
      await lab.eval(
        (theme: string) => {
          document.body.classList.toggle("theme-dark", theme === "dark");
          document.body.classList.toggle("theme-light", theme === "light");
          return true;
        },
        c.theme,
      );
      const id = await open({
        draft: ["shot", c.name],
        language: c.lang,
        title: c.lang === "zh" ? "回复讨论" : "Reply",
        width: "min(92vw, 560px)",
        fail: c.lang === "zh" ? "网络已断开" : "Network offline",
        cancel: true,
      });
      await focus(id);
      await lab.type("@alph", 12);
      await sleep(200);
      await lab.enter({ wait: 80 });
      await lab.type(c.lang === "zh" ? "请核对这段 **富文本** 与 $e^x$。" : "Please check this **rich text** and $e^x$.", 6);
      await lab.enter({ mod: true, wait: 250 });
      const metrics = await lab.eval((i: number) => {
        const box = (globalThis as any).__lab.held[i].box;
        const root = box.el as HTMLElement;
        const rect = root.getBoundingClientRect();
        const modal = root.closest(".modal");
        const modalRect = modal ? modal.getBoundingClientRect() : rect;
        const sendBtn = root.querySelector(".mod-cta") as HTMLButtonElement | null;
        const buttons = [...root.querySelectorAll(".orbit-composer-foot button")] as HTMLButtonElement[];
        const cancelBtn = buttons.find(b => b !== sendBtn);
        return {
          overflow: root.scrollWidth > root.clientWidth + 2 || rect.right > modalRect.right + 2,
          sendLabel: sendBtn?.textContent ?? "",
          cancelLabel: cancelBtn?.textContent ?? "",
          bar: root.querySelector(".orbit-writing-bar")?.textContent ?? "",
          strip: root.querySelector(".orbit-composer-strip")?.textContent ?? "",
        };
      }, id);
      results[c.name] = metrics;
      if (shotRoot) await lab.picture(`${shotRoot}/${c.name}.png`);
      await lab.eval(async (i: number) => {
        await (globalThis as any).__lab.held[i].box.discard();
        (globalThis as any).__lab.close(i);
        return true;
      }, id);
    }
    await lab.eval(() => {
      document.body.classList.remove("theme-dark");
      document.body.classList.add("theme-light");
      return true;
    });
    await lab.size(1280, 860);

    const noOverflow = Object.values(results).every(r => !r.overflow);
    const zhOk =
      results["composer-desktop-light-zh"]?.sendLabel === "发送"
      && results["composer-desktop-light-zh"]?.cancelLabel === "取消"
      && Boolean(results["composer-desktop-light-zh"]?.bar.includes("未发送"))
      && Boolean(results["composer-mobile-dark-zh"]?.bar.includes("重试"))
      && Boolean(results["composer-mobile-dark-zh"]?.strip.includes("询问 AlphainO"));
    const enOk =
      results["composer-mobile-light-en"]?.sendLabel === "Send"
      && results["composer-mobile-light-en"]?.cancelLabel === "Cancel"
      && Boolean(results["composer-desktop-dark-en"]?.bar.includes("Not sent:"))
      && Boolean(results["composer-desktop-dark-en"]?.bar.includes("Try again"))
      && Boolean(results["composer-desktop-dark-en"]?.strip.includes("Asks agent:AlphainO"));
    check(
      "responsive composer look: zero horizontal overflow at 360px/1100px light/dark with bilingual zh/en strip, banner, and buttons",
      noOverflow && zhOk && enOk,
      results,
    );
  }
}
