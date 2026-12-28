import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import type { Storage } from "@earendil-works/pi-durable";
import type { Command, Send } from "./protocol.ts";
import { Session } from "./session.ts";

type Host = {
  send: Send;
  open(name: string): Promise<Storage>;
  own(name: string, use: (owned: boolean) => Promise<void>): Promise<void>;
};

export function createWorker(host: Host) {
  let started = false;
  let session: Session | undefined;
  let stopping = false;
  let stop: () => void;
  const stopped = new Promise<void>(resolve => { stop = resolve; });
  let queue = Promise.resolve();
  let failure: unknown;

  function close() {
    stopping = true;
    stop();
  }

  function enqueue(work: () => Promise<void>) {
    queue = queue.then(() => stopping ? undefined : work()).catch(error => {
      failure = error;
      close();
    });
  }

  async function open(name: string) {
    await host.own(name, async owned => {
      if (!owned) return host.send({ kind: "refused", reason: "owned" });
      session = await Session.open(await host.open(name), host.send, enqueue);
      try {
        const current = session;
        enqueue(() => current.ready());
        const end = await Promise.race([stopped, session.harness.closed]);
        if (end?.kind === "failed") throw end.error;
      } finally {
        stopping = true;
        await queue;
        await session.harness.close(ctx);
      }
      if (failure) throw failure;
    });
    if (session) host.send({ kind: "closed" });
  }

  return (message: Command) => {
    if (message.kind === "open") {
      if (started || ![message.vaultId, message.agentId].every(value => typeof value === "string" && value.trim())) {
        return host.send({ kind: "refused", reason: "invalid" });
      }
      started = true;
      const name = "orbit.alphaino:" + JSON.stringify([message.vaultId, message.agentId]);
      void open(name).catch(() => host.send({ kind: "refused", reason: "unavailable" }));
    } else if (message.kind === "close") {
      close();
    } else if (session && !stopping) {
      const current = session;
      enqueue(() => current.handle(message));
    } else {
      host.send({ kind: "refused", reason: "stale" });
    }
  };
}
