import { hostId } from "../../contracts/services.ts";
import { contract, implement, type Context, type Module, type Signal } from "../../kernel/index.ts";

export interface SignalBridge {
  readonly module: Module;
  emit<T>(signal: Signal<T>, value: T): boolean;
  ready(): boolean;
}

const hostContract = contract({
  id: hostId,
  fixed: true,
  name: { en: "Host services", zh: "宿主服务" },
  what: { en: "Delivers host signals to modules.", zh: "向模块传递宿主信号。" },
});

export function createSignalBridge(): SignalBridge {
  let context: Context | undefined;
  let startup: ((ctx: Context) => void)[] | undefined = [];
  const module: Module = {
    of: hostContract,
    async load() {
      return {
        default: implement(hostContract, ctx => {
          context = ctx;
          const pending = startup;
          startup = undefined;
          for (const deliver of pending ?? []) deliver(ctx);
          ctx.defer(() => {
            if (context !== ctx) return;
            context = undefined;
            startup = [];
          });
          return {};
        }),
      };
    },
  };
  return {
    module,
    ready: () => Boolean(context && !context.signal.aborted),
    emit<T>(sig: Signal<T>, value: T): boolean {
      if (!context || context.signal.aborted) {
        startup?.push(ctx => ctx.emit(sig, value));
        return false;
      }
      context.emit(sig, value);
      return true;
    },
  };
}
