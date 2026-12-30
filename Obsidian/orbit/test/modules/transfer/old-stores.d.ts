declare module "*orbit-testkit/old-stores/index.mjs" {
  export interface OldStoreBundle {
    readonly name: string;
    readonly meta: Record<string, unknown>;
    readonly files: ReadonlyMap<string, Buffer>;
    readonly localStorage: Readonly<Record<string, unknown>>;
    readonly secretStorage: Readonly<Record<string, string>>;
    readonly sha256: string;
  }
  export const FIXTURE_CLOCK: string;
  export function readStore(name: string): OldStoreBundle;
  export function readExpected(name: string): Record<string, unknown>;
}

declare module "*orbit-collab-core/e2e/env.mjs" {
  import type { E2EDevice } from "*orbit-collab-core/e2e/host.mjs";
  export function createEnv(options?: { readonly devices?: readonly { readonly name: string; readonly login: string }[] }): Promise<{ readonly root: string; readonly devices: readonly E2EDevice[]; readonly plugins: readonly string[] }>;
  export function destroyEnv(root: string): Promise<void>;
}
