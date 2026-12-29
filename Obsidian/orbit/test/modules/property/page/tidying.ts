import type { ManagedNotes } from "../../../../src/contracts/docmodel.ts";
import { ownScheme, propertyHost, propertyModule } from "../../../../src/contracts/property.ts";
import { implement, type Module } from "../../../../src/kernel/index.ts";
import { ownerRegions } from "../../../../src/modules/property/owner.ts";
import type { Desk } from "../../../../src/modules/property/parts.ts";
import { rules } from "../../../../src/modules/property/rules.ts";
import { windowFor } from "../../../../src/modules/property/window.ts";
import { tidy } from "../../../../src/modules/property/tidy.ts";

/** The rules and the tidying in the real package, before the other parts are there. */
export const modules: readonly Module[] = [{ of: propertyModule, load: async () => ({ default: implement(propertyModule, context => {
  const door = Promise.withResolvers<ManagedNotes>(), host = context.use(propertyHost);
  const desk: Desk = { context, host, rules, notes: door.promise, members: () => [], schemeOf: () => context.setting(ownScheme), isLeftAlone: path => host.templates().some(folder => path.startsWith(folder + "/")) };
  const window = windowFor(context);
  const unbuilt = Object.fromEntries(Object.entries(propertyModule.operations).map(([name, { id }]) => [name, { run() { throw new Error(`${id} is not built yet`); } }]));
  return {
    operations: { ...unbuilt, ...tidy(desk, window.finished), openTidy: window.open },
    gives: { "property.notes": (notes: ManagedNotes) => door.resolve(notes), "property.owner": ownerRegions, "property.reads": { of: () => null }, "property.maintenance": window.maintenance, "property.tidy-window": window.draw },
  } as never;
}) }) }];
