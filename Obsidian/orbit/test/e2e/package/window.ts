type Keyed = { key: string; $?: { private?: boolean } };
type Task = { title: string; key?: string; task?: string; status?: string };
type OrbitUnderTest = {
  named(name: string): unknown;
  still(): Promise<void>;
  parts(): { id: string }[];
  part(id: string): { start(): Promise<void> };
  person: unknown;
  host: { device?: { id: string } };
  health(): { unwritten?: number };
  problems: { where: string; error: unknown }[];
  as(identity: { person: unknown; agent: { id: string } }, role: "agent"): Pick<OrbitUnderTest["me"], "call">;
  me: {
    me: unknown;
    workspace?: { kind: string };
    call(operation: unknown, input: unknown): Promise<{ out: { tasks: Task[]; text?: string } }>;
    text(table: unknown, key: string, field: string): Promise<{ text: string }>;
  };
  store: {
    has(kind: { id: string }): boolean;
    table(kind: { id: string }): { of: unknown; all(): Iterable<Keyed> };
    log: { waiting: number };
  };
};

export interface WalkWindow {
  app: {
    isMobile: boolean;
    emulateMobile(touch: boolean): void;
    commands: { executeCommandById(id: string): boolean; commands: Record<string, unknown> };
    workspace: {
      getLeaf(newLeaf: boolean): { openFile(file: unknown): Promise<void> };
      layoutReady: boolean;
      iterateAllLeaves(visit: (leaf: { view: { getViewType(): string } }) => void): void;
      activeEditor?: { file?: { path: string } };
    };
    setting: { close(): void };
    vault: {
      getAbstractFileByPath(path: string): unknown;
      setConfig(name: string, value: unknown): void;
      create(path: string, contents: string): Promise<unknown>;
    };
    plugins: { disablePlugin(id: string): Promise<void>; enablePlugin(id: string): Promise<void>; plugins: { orbit: { close?(): Promise<void>; running: {
      host: { space?: { kind?: string }; person?: { id: string } };
      orbit: OrbitUnderTest;
    } } } };
  };
  require(name: "electron"): { remote: { dialog: { showSaveDialog: unknown } } };
  asked?: unknown[];
}
