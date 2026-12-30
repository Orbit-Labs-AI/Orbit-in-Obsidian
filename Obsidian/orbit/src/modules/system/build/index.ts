import { clipboard, net } from "../../../contracts/services.ts";
import { diagnostic } from "../../../contracts/system.ts";
import {
  buildContract, buildDialog, builds, buildStatus, checkBuild, newer, releaseRoot, type BuildStatus, type Release,
} from "../../../contracts/system-build.ts";
import { Refusal, type Context, type Implementation } from "../../../kernel/index.ts";
import { Reload } from "./reload.ts";
import { official } from "./verify.ts";

export function buildHandlers(context: Context): Implementation<{ id: "system" } & typeof buildContract> {
  const host = context.has(builds) ? context.use(builds) : undefined;
  const watchers = new Set<(status: BuildStatus) => void>();
  let state: BuildStatus = { phase: "unchecked" }, release: Release | undefined;
  let request: AbortController | undefined, reload: Reload | undefined;
  const show = (value: BuildStatus) => {
    state = value;
    for (const watch of watchers) watch(value);
    return value;
  };
  const watch = (draw: (value: BuildStatus) => void) => {
    watchers.add(draw);
    draw(state);
    return () => { watchers.delete(draw); };
  };
  const reset = () => {
    reload?.stop();
    context.work.forget("restart");
    request?.abort();
    release = undefined;
  };
  const required = () => {
    if (!release || !host) throw new Refusal("stale", buildStatus.fields.phase.options.unchecked);
    return release;
  };
  context.defer(reset);
  if (host) {
    const result = host.rollback();
    if (result) context.work.once("rollback-result", "soon", () => {
      context.emit(diagnostic, { step: "system.rollback", level: result === "restored" ? "info" : "error" });
    });
    context.defer(host.changed(() => {
      reset();
      show({ phase: "unchecked" });
      if (context.has(net)) context.work.once("verify-change", "idle", async run => {
        if (newer(await host.installed(), host.version)) await run.call(checkBuild, {});
      });
    }));
  }

  return {
    operations: {
      checkBuild: {
        async run(_, turn) {
          reset();
          const active = request = new AbortController();
          const signal = AbortSignal.any([context.signal, active.signal, turn.signal]);
          show({ phase: "checking" });
          try {
            if (!host || !context.has(net)) return show({ phase: "offline" });
            const source = context.use(net, turn);
            if (!source.online) return show({ phase: "offline" });
            const running = host.version, local = await host.installed();
            if (local !== running && !newer(local, running)) return show({ phase: "failed" });
            const installed = await official(source, local, signal, host.hash);
            signal.throwIfAborted();
            if (!host.accepts(installed.minAppVersion)) return show({ phase: "incompatible" });
            await host.verify(installed, signal);
            signal.throwIfAborted();
            if (running !== local) {
              release = installed;
              context.emit(diagnostic, { step: "system.update", level: "info" }, turn);
              return show({ phase: "ready", version: local });
            }
            const latest = await official(source, undefined, signal, host.hash);
            signal.throwIfAborted();
            if (!latest || !newer(latest.version, running)) return show({ phase: "current" });
            if (!host.accepts(latest.minAppVersion)) return show({ phase: "incompatible" });
            release = latest;
            return show({ phase: "available", version: latest.version });
          } catch (error) {
            if (signal.aborted) {
              if (!active.signal.aborted && !context.signal.aborted) show({ phase: "unchecked" });
              throw new Refusal("cancelled", buildStatus.fields.phase.options.unchecked);
            }
            context.emit(diagnostic, { step: "system.update", level: "refused" }, turn);
            return show({ phase: error instanceof Refusal && (error.code === "off" || error.code === "failed") ? "offline" : "failed" });
          }
        },
      },
      copyUpdate: {
        async run(_, turn) {
          const { version } = required(), url = releaseRoot + "/tag/orbit-v" + version;
          await context.use(clipboard, turn).write({ text: context.say({
            zh: `请按官方指南将 Orbit 更新到 ${version}，核对官方校验值，保留笔记和设置。发布页：${url}`,
            en: `Update Orbit to ${version} using the official guide. Verify the official checksums and keep my notes and settings. Release: ${url}`,
          }) });
        },
      },
      releaseNotes: { async run() { const { version } = required(); host!.open("notes", version); } },
      updateGuide: { async run() { const { version } = required(); host!.open("guide", version); } },
      restartBuild: {
        async run({ action }) {
          const target = required();
          if (action === "cancel" && (state.phase === "waiting" || state.phase === "paused")) {
            reload?.stop();
            context.work.forget("restart");
            show({ phase: "ready", version: target.version });
            return;
          }
          if (action || !host || (state.phase !== "ready" && state.phase !== "paused") || !request) throw new Refusal("stale", buildStatus.fields.phase.options.unchecked);
          const signal = AbortSignal.any([context.signal, request.signal]);
          reload = new Reload({
            once: run => context.work.once("restart", "idle", run),
            retry: (ms, run) => context.work.after(ms, "restart", run),
            deadline(run) {
              context.work.after(60_000, "wait-limit", run);
              return () => context.work.forget("wait-limit");
            },
            idle: run => host.idle(run),
            blocked: () => host.blocked(),
            save: () => host.save(),
            verify: () => host.verify(target, signal),
            restart: () => host.restart(),
          }, (phase, reason) => {
            if (signal.aborted) return;
            if (phase === "failed") {
              release = undefined;
              context.emit(diagnostic, { step: "system.update", level: "error" });
            }
            show({ phase, ...(phase !== "failed" && { version: target.version }), ...(reason && { reason }) });
          });
          reload.request();
        },
      },
    },
    gives: {
      "system.build": (_, draw) => {
        if (!host) return draw([]);
        return watch(status => draw([{
          kind: "state", id: "system.running-build", tone: status.phase === "failed" ? "warn" : status.version || status.phase === "waiting" ? "busy" : "good",
          name: { zh: "Orbit " + host.version, en: "Orbit " + host.version },
          ...(status.version ? { says: { zh: "新版本 " + status.version, en: "Update " + status.version } }
            : status.phase === "waiting" || status.phase === "failed" ? { says: buildStatus.fields.phase.options[status.phase] } : {}),
          act: { opens: buildDialog, name: buildDialog.name },
        }]));
      },
      "system.version": async (screen, stay) => {
        if (!host) throw new Refusal("off", builds.missing);
        (await import("./screen.ts")).showBuild(screen, stay, host.version, watch);
      },
    },
  };
}
