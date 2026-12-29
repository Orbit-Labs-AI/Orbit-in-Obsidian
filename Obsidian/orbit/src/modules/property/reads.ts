import { fileRegister, type FileKey, type FileRegister } from "../../contracts/document.ts";
import { changed, refusals, type PropertyReads } from "../../contracts/property.ts";
import { Refusal, type Look } from "../../kernel/index.ts";
import type { Desk, PeoplePart } from "./parts.ts";

export function readProperties(desk: Desk): Pick<ReturnType<PeoplePart>, "getProperties" | "reads"> & { shared(path: string, eye: Look): boolean } {
  const { host, context, rules } = desk;
  let register: FileRegister | undefined;
  context.defer(context.items(fileRegister, ([item]) => { register = item?.code; }));
  const shared = (path: string, eye: Look) => register?.privacy(path, eye) === "shared";
  const reads: PropertyReads = {
    of(path) {
      const values = host.values(path);
      return values && rules.read({ path, scheme: desk.schemeOf(path) }, values);
    },
  };
  host.changed(path => context.emit(changed, { paths: [path] }), context.signal);
  return {
    reads, shared,
    getProperties({ path }, eye) {
      if (path.startsWith("file:")) {
        const file = register?.about(path as FileKey, eye);
        if (file?.is !== "here") throw new Refusal("no-note", refusals["no-note"]);
        path = file.path;
      }
      const visible = shared(path, eye) || eye.readPrivate();
      const found = visible && reads.of(path);
      if (!found) throw new Refusal("no-note", refusals["no-note"]);
      return found;
    },
  };
}
