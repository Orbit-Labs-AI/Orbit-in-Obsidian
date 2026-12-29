import { documentModule, localNotes, newNoteDialog } from "../../../../src/contracts/document.ts";
import { auto, propertyModule, teamScheme } from "../../../../src/contracts/property.ts";
import { contract, files, implement, offer, Orbit, updateSettings, type Files } from "../../../../src/kernel/index.ts";
import { h, Native, openDialog, screens, state, type Child } from "../../../../src/ui/index.ts";
import { pageHost } from "../../../ui/gallery/host.ts";
import { Pages } from "../../../ui/shell/pages.ts";
import { kernel, wear } from "../../detail/page/page.ts";

export async function start() {
  const query = new URLSearchParams(location.search);
  const team = query.has("team"), en = query.get("lang") === "en";
  const { host } = pageHost(en ? "en" : "zh");
  wear(query.get("theme") ?? "orbit-light", "16");
  const folder = en ? "Harbour" : "港口", path = folder + "/Start.md";
  const items = [folder, path].map(name => ({ path: name, folder: name === folder, bytes: 0, changed: 1 }));
  const unexpected = async (): Promise<never> => { throw new Error("A preview must not touch the file."); };
  const vault: Files = { all: () => items, get: name => items.find(item => item.path === name), read: unexpected, bytes: unexpected, write: unexpected, move: unexpected, trash: unexpected };
  const properties = contract({ id: propertyModule.id, settings: [auto, teamScheme] });
  const orbit: Orbit = await Orbit.open(kernel(), [
    { of: documentModule, load: () => import("../../../../src/modules/document/index.ts") },
    { of: properties, load: async () => ({ default: implement(properties, () => ({})) }) },
  ], {
    workspace: { kind: team ? "team" : "solo", name: "Bay" }, person: "ada",
    services: [offer(localNotes, { watch: () => () => {}, current: () => undefined }), offer(files, { for: () => vault }), offer(screens, {
      host, here: host.home, note: state({ path, selected: false }), notes: { picked: () => null, cursor: () => null, text: unexpected, show: unexpected },
      open: unexpected, lines: () => [], stay: signal => orbit.stay(orbit.me, signal), again() {}, pressed: () => orbit.press(),
    })],
  });
  if (query.has("manual")) {
    orbit.setRole("maintainer");
    await orbit.me.call(updateSettings, { for: "team", set: { [auto.id]: false } });
    orbit.setRole(null);
  }
  const pages = new Pages(orbit, host), heading = state<(() => Child) | null>(null);
  let leave = () => {};
  const layer = openDialog(host.home, host.life, {
    key: newNoteDialog.id, title: ["新建笔记", "New note"], width: "small", start: {}, heading: () => heading.value?.(),
    draw: () => h(Native, { mount(el: HTMLElement) { leave = pages.open(el, documentModule, newNoteDialog, { input: { path }, heading: draw => { heading.value = draw as (() => Child) | null; }, close: () => layer?.close("done") }); } }),
    onClose: () => { leave(); pages.end(); },
  });
}
