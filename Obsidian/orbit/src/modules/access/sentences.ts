import { accessWindow, edits, foldersPart, places, type About, type Place } from "../../contracts/access.ts";
import { filesChanged, type Files, type Line, type Lines, type Name } from "../../kernel/index.ts";
import { isSet, type Places } from "./places.ts";
import { inherited } from "./confirm.ts";

export function people(ids: readonly string[], here: Places, empty: Name): Name {
  const names = [...new Set(ids)].map(id => here.nameOf(id));
  return names.length ? { zh: names.map(one => one.zh).join("、"), en: names.map(one => one.en).join(", ") } : empty;
}

export function editorsOf(about: About, here: Places): Name {
  if (about.unconfirmed) return { zh: "只有维护者", en: "Only maintainers" };
  if (about.edits.is === "everyone") return edits.everyone;
  return people([...about.owners.map(entry => entry.person), ...about.editors], here, edits.owners);
}

const other = { zh: "另选文件夹", en: "Choose another folder" };
const editFolder = (row: Place, path: string, here: Places, vault: Files | undefined, maintains: boolean): Line => {
  const id = row.place;
  if (!vault?.get(path)?.folder) return {
    kind: "todo", id, says: { zh: `找不到文件夹“${path}”。`, en: `The folder “${path}” is missing.` },
    act: { opens: accessWindow, name: other, input: {} },
  };
  const about = here.reads.about(path);
  const who = about ? editorsOf(about, here) : { zh: "正在读取规则", en: "Checking the rule" };
  return {
    kind: "item", id, name: { zh: path, en: path }, beside: { zh: `可以修改：${who.zh}`, en: `Can edit: ${who.en}` },
    acts: [{ opens: accessWindow, input: { path }, ...maintains
      ? { icon: "pencil", name: { zh: "修改规则", en: "Change the rule" } }
      : { icon: "eye", name: { zh: "查看规则", en: "Show the rule" } } }],
  };
};

export const folderSentences = (here: Places, vault: Files | undefined): Lines => (stay, show) => {
  const render = () => {
    const rows: Line[] = [], maintains = stay.role() === "maintainer";
    if (maintains && inherited(here).length) rows.push({
      kind: "todo", id: "access.imported", says: { zh: "旧规则中的人还没有确认。", en: "Names in earlier rules still need confirmation." },
      act: { name: { zh: "核对人名", en: "Review the names" }, opens: accessWindow, input: { review: true } },
    });
    for (const { row, path } of here.all() ?? []) {
      if (!row.note && !row.$.private && isSet(row) && stay.get(places, row.place)) rows.push(editFolder(row, path, here, vault, maintains));
    }
    show([...maintains || rows.length ? [{
      kind: "row", id: "access.choose", name: foldersPart.name,
      what: { zh: "指定哪些成员可以修改文件夹中的笔记。没有单独规则的子文件夹沿用上级文件夹的规则。", en: "Sets which members may change the notes in a folder. A subfolder without a rule of its own follows the folder above." },
      ...maintains && { control: { words: { zh: "选择文件夹", en: "Choose a folder" }, act: { opens: accessWindow, input: {}, name: { zh: "选择文件夹", en: "Choose a folder" } } } },
    } as const] : [], ...rows]);
  };
  stay.on(filesChanged, render);
  const stop = here.reads.watch(render);
  render();
  return stop;
};
