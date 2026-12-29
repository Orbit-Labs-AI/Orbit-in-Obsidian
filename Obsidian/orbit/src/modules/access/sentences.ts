import { accessWindow, edits, places, type About, type Place } from "../../contracts/access.ts";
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
const editFolder = (row: Place, path: string, here: Places, vault: Files | undefined): Line => {
  const id = row.place;
  if (!vault?.get(path)?.folder) return {
    kind: "todo", id, says: { zh: `找不到文件夹“${path}”。`, en: `The folder “${path}” is missing.` },
    act: { opens: accessWindow, name: other, input: {} },
  };
  const about = here.reads.about(path);
  const who = about ? editorsOf(about, here) : { zh: "正在读取规则", en: "Checking the rule" };
  return {
    kind: "says", id, says: { zh: "在“{folder}”里，{who}可以修改。", en: "In “{folder}”, {who} can edit." },
    places: { folder: { words: { zh: path, en: path } }, who: { words: who, act: { opens: accessWindow, input: { path } } } },
  };
};

export const folderSentences = (here: Places, vault: Files | undefined): Lines => (stay, show) => {
  const render = () => {
    const rows: Line[] = [];
    if (stay.role() === "maintainer" && inherited(here).length) rows.push({
      kind: "todo", id: "access.imported", says: { zh: "旧规则中的人还没有确认。", en: "Names in earlier rules still need confirmation." },
      act: { name: { zh: "核对人名", en: "Review the names" }, opens: accessWindow, input: { review: true } },
    });
    for (const { row, path } of here.all() ?? []) {
      if (!row.note && !row.$.private && isSet(row) && stay.get(places, row.place)) rows.push(editFolder(row, path, here, vault));
    }
    if (stay.role() === "maintainer") rows.push({ kind: "act", id: "access.choose", act: {
      opens: accessWindow, input: {}, name: { zh: "选择文件夹", en: "Choose a folder" },
    } });
    show(rows);
  };
  stay.on(filesChanged, render);
  const stop = here.reads.watch(render);
  render();
  return stop;
};
