import { items as detailItems, type ItemCode, type ItemData } from "../../contracts/detail.ts";
import { fileRegister, type FileRegister } from "../../contracts/document.ts";
import { oldPlaces } from "./old.ts";
import { canvasDialog, explainTask, graphModule, mapLayout, oldPlaceWriter, planeLayout } from "../../contracts/graph.ts";
import { projects as projectRecords, type ProjectKey } from "../../contracts/project.ts";
import { deletedPlaces, nameOfAssignee, tasks as taskRecords, TieSources, type DeletedPlace, type Task, type TaskKey } from "../../contracts/task.ts";
import { implement, Refusal, type Eye, type Item } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import { heldOf, identities } from "../../shared/held.ts";
import { watchPoint } from "../../shared/points.ts";
import { taskReading } from "../../shared/tasks.ts";
import { screens } from "../../ui/index.ts";
import { check, explain, nextTasks, stepsTo } from "./answers.ts";
import { drawCanvasDialog } from "./canvas/dialog.ts";
import { exportToCanvas } from "./canvas/export.ts";
import { mountMap } from "./map/view.ts";
import { readPlaces, writePlaces } from "./plane/places.ts";
import { mountPlane } from "./plane/view.ts";

export default implement(graphModule, context => {
  const ties = new TieSources(context);
  const register = watchPoint(context, fileRegister);
  let itemProviders: readonly Item<ItemData, ItemCode>[] = [];
  context.defer(context.items(detailItems, items => { itemProviders = items; }));

  const getRegister = async (): Promise<FileRegister | undefined> => {
    await register.ready;
    return register.now;
  };

  const getItemCode = async (kind: string): Promise<ItemCode | undefined> => {
    const found = itemProviders.find(one => one.data.kind === kind);
    return found ? found.load() : undefined;
  };

  const deleted = async () => {
    const { promise, resolve, reject } = Promise.withResolvers<readonly DeletedPlace[]>(),
      stop = context.answer(deletedPlaces, {}, ({ places }) => resolve(places), reject);
    try { return await promise; } finally { stop(); }
  };
  const reading = async (eye: Eye) => {
    const places = await deleted();
    const today = localDay(context.now());
    const index = taskReading([...eye.all(taskRecords)], {
      today,
      deleted: new Map(places.map(one => [one.key, one])),
      isDeleted: key => eye.fate(taskRecords, key) === "deleted",
      other: ties.reader(eye),
    });
    const sees = new Map<ProjectKey, boolean>();
    const projectOf = (key: TaskKey): ProjectKey | null => {
      const project = index.project(key);
      if (project && !sees.has(project)) sees.set(project, eye.get(projectRecords, project) !== undefined);
      return project && sees.get(project) ? project : null;
    };
    return { index, projectOf };
  };
  return {
    operations: {
      importTeam: oldPlaceWriter.take, importSolo: oldPlaceWriter.take,
      async explainTask({ task }, eye) {
        const { index } = await reading(eye);
        const out = explain(index, task);
        if (!out) throw new Refusal("missing", explainTask.refuses!.missing!);
        return out;
      },
      async listNext({ project, mine, limit }, eye) {
        const { index, projectOf } = await reading(eye);
        const who = identities(context.workspace.kind, eye.by.person, context.device, { old: true });
        const filter = mine
          ? (row: Task) => heldOf(row, who, (field, member) => eye.wrote(taskRecords, row.key, field, member), nameOfAssignee)
              .assignees.some(one => one.person === eye.by.person)
          : undefined;
        return nextTasks(index, { project, projectOf, mine: filter, limit });
      },
      async listSteps({ to, project }, eye) {
        const { index, projectOf } = await reading(eye);
        return stepsTo(index, { to, project, projectOf });
      },
      async checkRelations({ project }, eye) {
        const { index, projectOf } = await reading(eye);
        return check(index, { project, projectOf });
      },
      listPlaces: (_input, eye) => readPlaces(eye),
      moveCards: (tx, { cards }) => writePlaces(tx, cards),
      createCanvas: {
        run: (input, turn) => exportToCanvas({
          context,
          getRegister,
          getItemCode,
          stayForItem: () => context.has(screens) ? context.use(screens).stay(context.signal) : undefined,
        }, input, turn),
      },
    },
    gives: {
      "graph.old": oldPlaces,
      [mapLayout.id]: mountMap,
      [planeLayout.id]: mountPlane,
      [canvasDialog.id]: drawCanvasDialog,
    },
  };
});
