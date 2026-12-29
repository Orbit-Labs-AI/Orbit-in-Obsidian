import assert from "node:assert/strict";
import { commentModule, comments, threads, type CommentKey, type ThreadKey } from "../../../src/contracts/comment.ts";
import { createCommentModule, default as defaultCommentModule, type CommentOptions } from "../../../src/modules/comment/index.ts";
import type { By, Key, Module, Operation, Options } from "../../../src/kernel/index.ts";
import { modules as registered } from "../../../src/modules/index.ts";
import { carrier, Hub } from "../../kit/world/carriers.ts";
import { Device as BaseDevice, World } from "../../kit/world/world.ts";

export const NOTE_A: Key<"file"> = "file:k7m2q9xd4p";
export const NOTE_B: Key<"file"> = "file:p9x4m2q7kd";
export const PRIVATE_NOTE: Key<"file"> = "file:secret9999";
export const UNRESOLVED_NOTE: Key<"file"> = "file:pending001";
export const TASK_A: Key<"task"> = "task:it12bhwxblp5xmmv";
export const AGENT: By = { person: "gh-ann", agent: { id: "alphaino" } };

export const defaultPrivacy = (target: Key) =>
  target === PRIVATE_NOTE ? "private" as const : target === UNRESOLVED_NOTE ? "unknown" as const : "shared" as const;

export class CommentDevice extends BaseDevice {
  override setup() {
    return {
      ...super.setup(),
      workspace: { kind: this.person === "me" ? "solo" as const : "team" as const, name: "Harbour" },
    };
  }
}

interface StartOptions {
  readonly carrier?: ReturnType<typeof carrier>;
  readonly moduleOptions?: CommentOptions | ((index: number) => CommentOptions);
  readonly useDefault?: boolean | ((index: number) => boolean);
  readonly extraModules?: readonly Module[];
}

export async function start(people: readonly string[], options: StartOptions = {}) {
  const world = new World(11);
  const hub = new Hub(world);
  const all = await Promise.all(people.map(async (person, index) => {
    const useDefault = typeof options.useDefault === "function" ? options.useDefault(index) : Boolean(options.useDefault);
    const modOpts = typeof options.moduleOptions === "function" ? options.moduleOptions(index) : options.moduleOptions;
    const commentMod: Module = {
      of: registered.find(m => m.of.id === commentModule.id)!.of,
      load: async () => ({
        default: useDefault
          ? defaultCommentModule
          : createCommentModule({ privacy: defaultPrivacy, ...!modOpts?.privacy && { currentPrivacy: defaultPrivacy }, ...modOpts }),
      }),
    };
    const modules = [...registered.filter(m => m.of.id === "access"), commentMod, ...(options.extraModules ?? [])];
    const device = new CommentDevice(world, modules, person, options.carrier ? { carrier: options.carrier } : {});
    const open = async () => {
      await device.open();
      for (const mod of modules) await world.finish(device.orbit.part(mod.of.id).start());
    };
    await open();
    const call = <I, O>(operation: Operation<I, O, any>, input: I, callOptions: Options = {}) =>
      world.finish(device.orbit.me.call(operation, input, callOptions));
    const as = (by: By) => <I, O>(operation: Operation<I, O, any>, input: I, callOptions: Options = {}) =>
      world.finish(device.orbit.as(by, "agent").call(operation, input, callOptions));
    return {
      device,
      open,
      call,
      as,
      thread: (key: ThreadKey) => device.orbit.me.get(threads, key),
      comment: (key: CommentKey) => device.orbit.me.get(comments, key),
      allThreads: () => [...device.orbit.me.all(threads)],
      allComments: () => [...device.orbit.me.all(comments)],
    };
  }));
  const meet = async () => {
    for (let round = 0; round < 2; round++) {
      for (const { device } of all) {
        await world.finish(hub.meet(device, "git"));
        await world.run();
      }
    }
  };
  return { world, hub, all, meet, one: all[0]!, two: all[1]! };
}

export const refused = (code: string) => (error: unknown) => {
  assert.ok(error instanceof Error && "code" in error);
  assert.equal((error as { code: string }).code, code);
  return true;
};
