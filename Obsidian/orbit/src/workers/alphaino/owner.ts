import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import type { Storage } from "@earendil-works/pi-durable";
import { list } from "./catalogue.ts";
import type { Command, Send } from "./protocol.ts";
import { Session } from "./session.ts";

type Host = {
  send: Send;
  open(name: string): Promise<Storage>;
  own(name: string, use: (owned: boolean) => Promise<void>): Promise<void>;
};

function validProviders(providers: unknown): providers is readonly string[] {
  if (!Array.isArray(providers)) return false;
  for (let index = 0; index < providers.length; index++) {
    if (!Object.hasOwn(providers, index)) return false;
    const id = providers[index];
    if (typeof id !== "string" || id.length === 0 || id !== id.trim()) return false;
  }
  return true;
}

export function createWorker(host: Host) {
  let started = false;
  let session: Session | undefined;
  let stopping = false;
  let stop: () => void;
  let fail: (error: unknown) => void;
  const stopped = new Promise<void>((resolve, reject) => { stop = resolve; fail = reject; });
  let queue = Promise.resolve();

  function close() {
    stopping = true;
    stop();
    if (!started) host.send({ kind: "closed" });
  }

  function enqueue(work: () => Promise<void>, finishOnClose = false) {
    queue = queue.then(() => stopping && !finishOnClose ? undefined : work()).catch(error => {
      stopping = true;
      fail(error);
    });
  }

  async function open(name: string) {
    let acquired = false;
    await host.own(name, async owned => {
      if (!owned) {
        stopping = true;
        return host.send({ kind: "refused", reason: "owned" });
      }
      acquired = true;
      const current = await Session.open(await host.open(name), event => {
        if (!stopping || event.kind === "abort") host.send(event);
      }, enqueue);
      session = current;
      try {
        enqueue(() => current.ready());
        const end = await Promise.race([stopped, current.harness.closed]);
        if (end?.kind === "failed") throw end.error;
      } finally {
        stopping = true;
        session = undefined;
        await queue;
        await current.harness.close(ctx);
      }
    });
    if (acquired) host.send({ kind: "closed" });
  }

  return (message: Command) => {
    if (stopping) return;
    if (!message || typeof message !== "object") return host.send({ kind: "refused", reason: "invalid" });
    if (message.kind === "list") {
      const { providers } = message;
      if (providers !== undefined && !validProviders(providers)) {
        return host.send({ kind: "refused", reason: "invalid" });
      }
      host.send({ kind: "catalogue", ...list(providers) });
    } else if (message.kind === "open") {
      if (started || ![message.vaultId, message.agentId].every(value => typeof value === "string" && value.trim())) {
        return host.send({ kind: "refused", reason: "invalid" });
      }
      started = true;
      const name = "orbit.alphaino:" + JSON.stringify([message.vaultId, message.agentId]);
      void open(name).catch(() => {
        stopping = true;
        host.send({ kind: "refused", reason: "unavailable" });
      });
    } else if (message.kind === "close") {
      close();
    } else if (session) {
      const current = session;
      const cancelling = message.kind === "cancel";
      if (cancelling) current.requestCancellation(message.callId);
      enqueue(() => current.handle(message), cancelling);
    } else {
      host.send({ kind: "refused", reason: "stale" });
    }
  };
}
