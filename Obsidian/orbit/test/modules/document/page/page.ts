import { documentModule, newNoteDialog } from "../../../../src/contracts/document.ts";
import { files, offer, Orbit, type Files } from "../../../../src/kernel/index.ts";
import { h, Native, openDialog, screens, state, type Child } from "../../../../src/ui/index.ts";
import { pageHost } from "../../../ui/gallery/host.ts";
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
  const orbit: Orbit = await Orbit.open(kernel(), [{ of: documentModule, load: () => import("../../../../src/modules/document/index.ts") }], {
    workspace: { kind: team ? "team" : "solo", name: "Bay" }, person: "ada",
    services: [offer(files, { for: () => vault }), offer(screens, {
      host, here: host.home, note: state({ path, selected: false }), notes: { picked: () => null, cursor: () => null, text: unexpected, show: unexpected },
      open: unexpected, lines: () => [], stay: signal => orbit.stay(orbit.me, signal), again() {}, pressed: () => orbit.press(),
    })],
  });
  const stop = new AbortController(), heading = state<(() => Child) | null>(null);
  const layer = openDialog(host.home, host.life, {
    key: newNoteDialog.id, title: ["新建笔记", "New note"], width: "small", start: {}, heading: () => heading.value?.(),
    draw: () => h(Native, { mount(el: HTMLElement) {
      void orbit.show(newNoteDialog, { el, host, signal: stop.signal, input: { path }, title() {}, heading: draw => { heading.value = draw as (() => Child) | null; }, close: () => layer?.close("done"), pressed: () => orbit.press() })
        .catch(error => { el.innerText = String(error); });
    } }),
    onClose: () => stop.abort(),
  });
}
