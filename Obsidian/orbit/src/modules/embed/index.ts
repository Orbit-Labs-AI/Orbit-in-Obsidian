import type { ManagedNotes } from "../../contracts/docmodel.ts";
import { embedModule } from "../../contracts/embed.ts";
import { implement } from "../../kernel/index.ts";
import { createFormOps } from "./form.ts";
import { createInserter } from "./insert.ts";
import { KnownItems } from "./known.ts";
import { screens } from "../../ui/index.ts";
import { createEmbedMarks } from "./marks.ts";
import { wireEmbedPasting } from "./paste.ts";
import { createPickerDialog } from "./picker.ts";
import { createPlaces } from "./places.ts";
import { createReader } from "./read.ts";
import { createTitleTools } from "./titles.ts";

export default implement(embedModule, context => {
  let managed: ManagedNotes | undefined;
  const getManaged = () => managed;
  const known = new KnownItems(context);
  const reader = createReader(context, known, getManaged);
  const forms = createFormOps(context, known, getManaged);
  const titles = createTitleTools(context, known, getManaged, reader.isPrivatePath, reader.isPrivatePathAsync, reader.watchPrivacy);
  const places = createPlaces(context, known);
  const inserter = createInserter(context, known, getManaged, reader.isPrivatePath, reader.isPrivatePathAsync);
  const ui = context.has(screens) ? context.use(screens) : undefined;
  if (ui?.pasting) context.defer(wireEmbedPasting(ui, context, known, reader.isPrivatePath, inserter.formatPastedAddress));

  return {
    operations: {
      listItems: (input, eye) => reader.list(input, eye),
      getLink: (input, eye) => reader.get(input, eye),
      listPlaces: (input, eye) => places.findPlaces(input.item, eye),
      openHere: (input, eye) => forms.openAtCursor(input, eye),
      openPicker: (input, eye) => inserter.open(input, eye),
      updateLink: { run: (input, turn) => forms.update(input, turn) },
      updateTitles: { run: (input, turn) => titles.update(input, turn) },
    },
    gives: {
      "embed.notes": (notes: ManagedNotes) => { managed = notes; },
      "embed.marks": createEmbedMarks(context, known),
      "embed.picker": createPickerDialog(context, reader.isPrivatePathAsync, reader.watchPrivacy, inserter.insertItemAtCursor),
      "embed.paper": (path: string, text: string) => reader.prepareForExport(path, text),
      "embed.rules": titles.lintRule,
      "embed.where": places.detailPart,
    },
  };
});
