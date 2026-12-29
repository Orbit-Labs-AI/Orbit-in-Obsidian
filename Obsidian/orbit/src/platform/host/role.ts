import type { Orbit } from "../../kernel/index.ts";
import { maintainers, type Maintainers } from "../../contracts/maintainers.ts";

/**
 * Host-only bridge between `guard.maintainers` and `Orbit.setRole`.
 *
 * - Alone: sets `role = "maintainer"` immediately (the person of this device maintains their own workspace).
 * - In a team: starts fail-closed (`role = undefined`), watches `guard.maintainers`, and promotes to
 *   `"maintainer"` only when `maintains(orbit.person) === true`. `false` and `null` both clear the role.
 */
export function attachRole(orbit: Orbit, signal: AbortSignal): () => void {
  const stop = new AbortController();
  const abort = (): void => { stop.abort(); };
  if (signal.aborted) {
    stop.abort();
    return () => undefined;
  }
  signal.addEventListener("abort", abort, { once: true });

  if (orbit.me.workspace.kind === "solo") {
    orbit.setRole("maintainer");
    return () => {
      signal.removeEventListener("abort", abort);
      stop.abort();
    };
  }

  // Team workspace starts fail-closed until guard.maintainers verifies this person.
  orbit.setRole(undefined);

  let unwatch: (() => void) | undefined;
  let activeService: Maintainers | undefined;
  let generation = 0;

  const detach = (): void => {
    unwatch?.();
    unwatch = undefined;
    activeService = undefined;
  };

  const applyFrom = (service: Maintainers | undefined): void => {
    if (stop.signal.aborted) return;
    if (!service) {
      orbit.setRole(undefined);
      return;
    }
    const verdict = service.maintains(orbit.person);
    orbit.setRole(verdict === true ? "maintainer" : undefined);
  };

  const bind = (service: Maintainers): void => {
    if (stop.signal.aborted || activeService === service) {
      applyFrom(service);
      return;
    }
    detach();
    activeService = service;
    unwatch = service.watch(() => applyFrom(service));
    applyFrom(service);
  };

  const stay = orbit.stay(orbit.me, stop.signal);
  const stopItems = stay.items(maintainers, items => {
    const turn = ++generation;
    const item = items[0];
    if (!item) {
      detach();
      orbit.setRole(undefined);
      return;
    }
    if (item.code) {
      bind(item.code);
    } else {
      void item.load().then(loaded => {
        if (stop.signal.aborted || turn !== generation) return;
        if (loaded) bind(loaded);
        else { detach(); orbit.setRole(undefined); }
      }).catch(() => {
        if (stop.signal.aborted || turn !== generation) return;
        detach();
        orbit.setRole(undefined);
      });
    }
  });

  stop.signal.addEventListener("abort", () => {
    detach();
    stopItems();
  }, { once: true });

  return () => {
    signal.removeEventListener("abort", abort);
    stop.abort();
  };
}
