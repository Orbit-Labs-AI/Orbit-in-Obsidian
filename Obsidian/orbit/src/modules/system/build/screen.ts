import { buildStatus, checkBuild, copyUpdate, releaseNotes, restartBuild, updateGuide, type BuildStatus } from "../../../contracts/system-build.ts";
import type { Screen, Stay, Stop } from "../../../kernel/index.ts";
import { ActionRow, Button, h, mount, sentence, SettingSheet, state, type Words } from "../../../ui/index.ts";

export function showBuild(screen: Screen, stay: Stay, current: string, watch: (draw: (status: BuildStatus) => void) => Stop) {
  mount(screen, stay, ({ life }) => {
    const status = state<BuildStatus>({ phase: "unchecked" });
    const more = state(false), copied = state(false);
    life.own(watch(next => { status.value = next; copied.value = more.value = false; }));
    const label = (name: { zh: string; en: string }): Words => [name.zh, name.en];
    const link = (command: typeof releaseNotes) => h(Button, { label: copied.value && command === copyUpdate
      ? ["已复制", "Copied"] : label(command.name), onPress: async from => {
      await stay.call(command, {}, { press: screen.pressed(from.event) });
      if (command === copyUpdate) copied.value = true;
    } });
    return () => {
      const { phase, version, reason } = status.value;
      const ready = phase === "ready" || phase === "paused", waiting = phase === "waiting" || phase === "restarting";
      const action = waiting || phase === "checking" ? null : h(Button, {
        label: phase === "paused" ? ["继续等", "Keep waiting"] : label(ready ? restartBuild.name : checkBuild.name), tone: "main", icon: "refresh-cw",
        onPress: async from => {
          const press = screen.pressed(from.event);
          if (ready) {
            await stay.call(restartBuild, {}, { press });
          } else await stay.call(checkBuild, {}, { press });
        },
      });
      const actions = h(ActionRow, { label: ["更新操作", "Update actions"] },
        (phase === "waiting" || phase === "paused") && h(Button, {
          label: ["取消重启", "Cancel restart"], tone: "quiet",
          onPress: async from => { await stay.call(restartBuild, { action: "cancel" }, { press: screen.pressed(from.event) }); },
        }),
        version && !waiting && phase !== "paused" && h(Button, { label: ["说明与更新指南", "Notes and guide"], icon: more.value ? "chevron-up" : "chevron-down",
          onPress: () => { more.value = !more.value; } }),
        action,
      );
      return h(SettingSheet, { act: actions },
        sentence(version ? ["可更新到 Orbit {version}", "Orbit {version} is available"] : ["当前版本：Orbit {version}", "Running Orbit {version}"],
          { version: [version ?? current, version ?? current] }),
        sentence(label(buildStatus.fields.phase.options[phase]), {}, "side"),
        reason && sentence(label(buildStatus.fields.reason.options![reason]!), {}, "side"),
        version && more.value && h(ActionRow, { label: ["更新资料", "Release details"] }, link(releaseNotes), link(updateGuide), link(copyUpdate)),
        phase === "failed" && sentence(["如果 Orbit 无法启动，请用官方安装程序恢复。", "If Orbit cannot start, use the official installer to recover."], {}, "side"),
      );
    };
  });
}
