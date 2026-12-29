import { bothVersions, hostId, pagesId } from "../contracts/services.ts";
import { telemetryModule } from "../contracts/telemetry.ts";
import { reasons, type Module } from "../kernel/index.ts";
import { own } from "../kernel/own.ts";
import { sender } from "./telemetry/index.ts";

export function usageBuild(parts: readonly Module[], version: string) {
  const contracts = [own, ...parts.map(part => part.of), telemetryModule];
  const operations = contracts.flatMap(of => Object.values(of.operations ?? {}));
  operations.push(bothVersions);
  return {
    version,
    operations: operations.map(op => op.id).sort(),
    modules: [...contracts.map(of => of.id), hostId, pagesId].sort(),
    reasons: [...new Set([...reasons, ...operations.flatMap(op => Object.keys(op.refuses ?? {}))])].sort(),
  };
}

export function withUsage(parts: readonly Module[], options: { readonly version: string; readonly to: string }): readonly Module[] {
  const build = usageBuild(parts, options.version);
  return [...parts, { of: telemetryModule, load: async () => ({ default: sender(build, options.to) }) }];
}
