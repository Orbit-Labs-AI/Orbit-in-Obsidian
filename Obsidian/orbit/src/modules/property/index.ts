import type { ManagedNotes } from "../../contracts/docmodel.ts";
import { noteScope, type NoteScope } from "../../contracts/document.ts";
import { members, type Members } from "../../contracts/identity.ts";
import { ownScheme, propertyHost, propertyModule, teamScheme, type PropertyHost } from "../../contracts/property.ts";
import { implement, type Stop } from "../../kernel/index.ts";
import { credit } from "./credit.ts";
import { fields } from "./fields.ts";
import { ownerRegions } from "./owner.ts";
import type { Desk } from "./parts.ts";
import { people } from "./people.ts";
import { rules } from "./rules.ts";
import { tidy } from "./tidy.ts";
import { windowFor } from "./window.ts";

const absentHost: PropertyHost = {
  values: () => null,
  changed: () => {},
  kinds: () => {},
  draw: () => {},
  drawTitle: () => {},
  isEditing: () => false,
  templates: () => [],
};

export default implement(propertyModule, context => {
  const hasHost = context.has(propertyHost), host = hasHost ? context.use(propertyHost) : absentHost, door = Promise.withResolvers<ManagedNotes>();
  const team = context.workspace.kind === "team";
  let directory: Members | undefined, scope: NoteScope | undefined, stop: Stop | undefined;
  const desk: Desk = {
    context, rules, host, notes: door.promise,
    members: () => directory?.list() ?? [],
    schemeOf: () => team ? context.setting(teamScheme) : context.setting(ownScheme),
    isLeftAlone(path) {
      const why = scope?.why(path);
      if (why !== null && why !== "outside") return true;
      const normalized = path.normalize("NFC").toLowerCase();
      return host.templates().some(folder => {
        const root = folder.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "").normalize("NFC").toLowerCase();
        return root !== "" && normalized.startsWith(root + "/");
      });
    },
  };
  const redraw = hasHost ? fields(desk) : undefined;
  context.defer(context.items(noteScope, ([item]) => {
    stop?.();
    scope = item?.code;
    stop = redraw && scope?.watch(redraw);
    redraw?.();
  }));
  context.defer(() => stop?.());
  if (team) context.defer(context.items(members, ([item]) => { directory = item?.code; redraw?.(); }));
  const { reads, ...edit } = people(desk), tidyWindow = windowFor(context);
  return {
    operations: { ...edit, ...credit(desk), ...tidy(desk, tidyWindow.finished), openTidy: tidyWindow.open },
    gives: {
      "property.notes": notes => door.resolve(notes), "property.owner": ownerRegions, "property.reads": reads,
      "property.maintenance": tidyWindow.maintenance, "property.tidy-window": tidyWindow.draw,
    },
  };
});
