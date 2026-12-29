import type { ManagedNotes } from "../../../../src/contracts/docmodel.ts";
import { ownScheme, propertyHost, propertyModule, teamScheme } from "../../../../src/contracts/property.ts";
import { maintainers, type Maintainers } from "../../../../src/contracts/maintainers.ts";
import { contract, give, implement, type Module } from "../../../../src/kernel/index.ts";
import { credit } from "../../../../src/modules/property/credit.ts";
import { fields } from "../../../../src/modules/property/fields.ts";
import { ownerRegions } from "../../../../src/modules/property/owner.ts";
import type { Desk } from "../../../../src/modules/property/parts.ts";
import { people } from "../../../../src/modules/property/people.ts";
import { rules } from "../../../../src/modules/property/rules.ts";

const crew = contract({ id: "crew", gives: [give(maintainers, { id: "crew.maintainers", feature: maintainers.feature, order: 0, data: {} })] });
const roster: Module = { of: crew, load: async () => ({ default: implement(crew, ({ me }) => {
  const proof: Maintainers = {
    administrator: () => me, people: () => [me], maintains: person => person === me,
    maintained: stamp => stamp.by?.person === me, watch: () => () => {},
  };
  return { gives: { "crew.maintainers": proof } };
}) }) };

export const modules: readonly Module[] = [roster, { of: propertyModule, load: async () => ({ default: implement(propertyModule, context => {
  const door = Promise.withResolvers<ManagedNotes>(), inTeam = context.workspace.kind === "team", schemeOf = () => inTeam ? context.setting(teamScheme) : context.setting(ownScheme);
  const members = [{ key: context.me, name: "Ada Okafor", left: false }, { key: "ben", name: "Ben Lind", left: false }, { key: "marta", name: "Marta Silva", left: false }, { key: "gus", name: "Gus Nan", left: true }];
  const desk: Desk = {
    context, rules, host: context.use(propertyHost), notes: door.promise, members: () => inTeam ? members : [], schemeOf, isLeftAlone: path => path.startsWith("Templates/"),
  };
  fields(desk);
  const { reads, ...operations } = people(desk);
  return {
    operations: {
      ...Object.fromEntries(Object.entries(propertyModule.operations).map(([name, { id }]) => [name, { run() { throw new Error(`${id} is not built yet`); } }])),
      ...operations,
      ...credit(desk),
    },
    gives: { "property.notes": (notes: ManagedNotes) => door.resolve(notes), "property.owner": ownerRegions, "property.reads": reads, "property.maintenance": () => {}, "property.tidy-window": () => {} },
  } as never;
}) }) }];
