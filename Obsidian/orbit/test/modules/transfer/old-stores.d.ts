declare module "*orbit-testkit/old-stores/index.mjs" {
  export interface OldStoreBundle {
    readonly name: string;
    readonly meta: Record<string, unknown>;
    readonly files: ReadonlyMap<string, Buffer>;
    readonly localStorage: Readonly<Record<string, unknown>>;
    readonly secretStorage: Readonly<Record<string, string>>;
    readonly sha256: string;
  }
  export function readStore(name: string): OldStoreBundle;
  export function readExpected(name: string): Record<string, unknown>;
}
