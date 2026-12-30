import { findingsView, lintModule, setAside } from "../../contracts/lint.ts";
import { files, implement, Refusal } from "../../kernel/index.ts";
import { screens, toast } from "../../ui/index.ts";
import { asideKey, createDesk } from "./desk.ts";
import { createMarks } from "./marks.ts";
import { findingsPage } from "./view.ts";

export default implement(lintModule, context => {
  const desk = createDesk(context);
  return {
    operations: {
      checkNotes: (input, eye) => desk.check(input, eye),
      async openChecks({ path }, { by }) {
        if (path && context.has(files)) {
          const vault = context.use(files);
          const norm = path.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
          if (norm && !vault.get(norm) && ![...vault.all()].some(f => f.path.startsWith(norm + "/"))) {
            throw new Refusal("no-note", { zh: "没有这篇笔记。", en: "There is no such note." });
          }
        }
        const ui = context.has(screens) ? context.use(screens) : undefined;
        if (!ui) return { shown: "here" };
        const open = () => ui.open(findingsView, path === undefined ? undefined : { path });
        if (!by.agent) {
          await open();
          return { shown: "here" };
        }
        toast(ui.here, {
          key: "lint.open",
          text: ["Agent 想给你看看笔记检查结果", "Your agent wants to show you the note checks"],
          action: { label: ["打开笔记检查", "Open note checks"], onPress: open },
          lasting: true,
          arrives: true,
        });
        return { shown: "offered" };
      },
      putAside(tx, { rule, words, aside }) {
        const key = asideKey(rule, words);
        if (tx.get(setAside, key)) tx.change(setAside, key, { rule, words, aside });
        else tx.create(setAside, { rule, words, aside }, { key });
      },
    },
    gives: {
      "lint.findings": findingsPage(context, desk),
      "lint.marks": createMarks(context, desk),
      "lint.rules": { check: (note, eye) => desk.ownCheck(note, eye) },
    },
  };
});
