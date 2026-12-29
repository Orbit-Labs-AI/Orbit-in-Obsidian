import type { ProgramModel, ProgramSummary } from "../../contracts/crew.ts";
import type { Model } from "./strip.ts";

type Program = Pick<ProgramSummary, "agent" | "name" | "status" | "connected" | "provider"> & { readonly models: readonly (Omit<ProgramModel, "levels"> & { readonly levels: readonly string[] })[] };
export interface ProgramChoice {
  readonly agent: string;
  readonly name: string;
  readonly models: readonly Model[];
}

export function programChoices(programs: readonly Program[]): ProgramChoice[] {
  return programs.filter(one => one.status === "ready" && one.connected).map(({ agent, name, models, provider }) => ({
    agent, name, models: models.map(({ model, name: label, levels, blocked }): Model => ({
      model, name: label, levels, provider: provider ?? agent, providerName: name, blocked: blocked && [blocked.zh, blocked.en],
    })),
  }));
}
