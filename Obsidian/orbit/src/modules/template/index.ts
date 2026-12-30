import type { ManagedNotes } from "../../contracts/docmodel.ts";
import { templateDialog, templateModule, templateRuns } from "../../contracts/template.ts";
import { implement } from "../../kernel/index.ts";
import { screens, toast } from "../../ui/index.ts";
import { drawTemplateDialog } from "./dialog.ts";
import { fillTemplate } from "./fill.ts";
import { startFolderTemplates } from "./for-folder.ts";
import { getTemplateHost, listVaultTemplates, loadTemplate } from "./list.ts";
import { createMaker } from "./make.ts";
import { createSaver } from "./save.ts";
import { createTemplateTrigger } from "./typing.ts";
import { createUndoer } from "./undo.ts";

export default implement(templateModule, context => {
  let managed: ManagedNotes | undefined;
  const getManaged = () => managed;
  const maker = createMaker(context, getManaged);
  const undoer = createUndoer(context, getManaged);
  const saver = createSaver(context, getManaged);

  startFolderTemplates(context);

  return {
    operations: {
      listTemplates: (input, eye) => listVaultTemplates(context, eye, input.words),
      async getTemplate(input, eye) {
        const loaded = await loadTemplate(context, eye, input.template);
        const host = getTemplateHost(context);
        const filled = fillTemplate(loaded.raw, {
          host,
          now: context.now(),
          ...(input.title ? { title: input.title } : {}),
          ...(input.answers ? { answers: input.answers } : {}),
          loadInclude: loaded.loadInclude,
        });
        return {
          template: loaded.path,
          name: loaded.name,
          ...(filled.about ? { about: filled.about } : {}),
          version: loaded.version,
          ...(filled.folder ? { folder: filled.folder } : {}),
          ...(filled.title ? { title: filled.title } : {}),
          blanks: [...filled.blanks],
          tasks: [...filled.tasks],
          left: [...filled.left],
          ...(!filled.tooLarge && (input.answers !== undefined || input.title !== undefined) ? { text: filled.text } : {}),
        };
      },
      createNote: { run: (input, turn) => maker.makeNote(input, turn) },
      insertTemplate: { run: (input, turn) => maker.insert(input, turn) },
      undoTemplate: { run: (input, turn) => undoer(input, turn) },
      createTemplate: { run: (input, turn) => saver(input, turn) },
      async openTemplates(input, { by }) {
        const ui = context.has(screens) ? context.use(screens) : undefined;
        if (!ui) return { shown: "here" };
        const open = () => ui.open(templateDialog, input);
        if (!by.agent) {
          await open();
          return { shown: "here" };
        }
        toast(ui.here, {
          key: "template.open",
          text: ["Agent 想为你打开模板弹窗", "Your agent wants to open the templates dialog"],
          action: { label: ["打开模板", "Open templates"], onPress: open },
          lasting: true,
          arrives: true,
        });
        return { shown: "offered" };
      },
      keepRun(tx, { run, ...rest }) {
        const row = { ...rest, was: rest.was ?? null };
        if (tx.get(templateRuns, run)) tx.change(templateRuns, run, row);
        else tx.create(templateRuns, row, { key: run });
      },
    },
    gives: {
      "template.notes": (notes: ManagedNotes) => { managed = notes; },
      "template.typing": createTemplateTrigger(context),
      "template.use": drawTemplateDialog(context),
    },
  };
});
