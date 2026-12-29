import { incidentDays, logsModule, recordIncident, recordRun, runs } from "../../contracts/logs.ts";
import { implement, type AnyCollection, type Asked, type By, type May } from "../../kernel/index.ts";
import { createStoreHandlers } from "./store.ts";

export default implement(logsModule, context => {
  const may = (asked: Asked): May => {
    if (asked.operation !== recordIncident && asked.operation !== recordRun) return { yes: true };
    if (asked.by.agent || asked.via !== "automatic" || asked.by.person !== context.me) {
      return { yes: false, code: "not-allowed", says: recordIncident.refuses["not-allowed"] };
    }
    return { yes: true };
  };

  const sees = (by: By, of: AnyCollection): boolean =>
    (of !== incidentDays && of !== runs) || by.person === context.me;

  return {
    guard: { may, sees },
    operations: createStoreHandlers(context),
  };
});
