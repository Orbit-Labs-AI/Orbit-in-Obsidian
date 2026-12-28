import type { Done, Gesture, Operation, Options, Revision, Speaker } from "../kernel/index.ts";

export type Send = <O>(act: { readonly by: Operation<any, O, any>; readonly input: unknown; readonly expect?: readonly Revision[] }, event: unknown, options?: Omit<Options, "press" | "expect">) => PromiseLike<Done<O>>;

/** The press of a person goes with every act that is made of it. The gate takes a press only once, so of several acts it goes with the first. */
export function sends(speaker: Pick<Speaker, "call">, pressed: (event: unknown) => Gesture | undefined): Send {
  const spent = new WeakSet<Gesture>();
  return ({ by, input, expect }, event, options) => {
    const press = pressed(event), first = press && !spent.has(press);
    if (first) spent.add(press);
    return speaker.call(by, input, { ...options, ...expect && { expect }, ...first && { press } });
  };
}
