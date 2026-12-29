import { cleanDevice, cleanupRefusals, inspectCleanup, type CleanupSummary } from "../../../contracts/system-care.ts";
import { Refusal, type Screen, type Stay } from "../../../kernel/index.ts";
import { ActionRow, Button, counted, h, mount, sentence, SettingSheet, state, type Words } from "../../../ui/index.ts";

type Step = { is: "inspecting" } | { is: "rebuilding" } | { is: "review"; plan: CleanupSummary }
  | { is: "failed"; reason: Words } | { is: "done"; read: number };

export function reviewCleanup(screen: Screen, stay: Stay, forget: (preview: string) => void) {
  mount(screen, stay, ({ life }) => {
    const step = state<Step>({ is: "inspecting" });
    const { signal } = screen;
    life.own(() => {
      const now = step.value;
      if (now.is === "review") forget(now.plan.preview);
    });

    async function inspect() {
      step.value = { is: "inspecting" };
      try {
        const { out } = await stay.call(inspectCleanup, {}, { signal });
        if (signal.aborted) forget(out.preview);
        else step.value = { is: "review", plan: out };
      } catch {
        if (!signal.aborted) step.value = { is: "failed", reason: ["暂时无法检查本机索引。", "Could not check this device’s indexes."] };
      }
    }

    void inspect();
    return () => {
      const now = step.value;
      const close = (label: Words) => h(Button, { label, onPress: () => screen.close() });
      if (now.is === "inspecting") return sentence(["正在检查本机索引…", "Checking local indexes…"], {});
      if (now.is === "rebuilding") return sentence(["正在重新读取记录并重建索引…", "Reading records and rebuilding indexes…"], {});
      if (now.is === "done") return h(SettingSheet, { act: close(["完成", "Done"]) },
        sentence(["已重建本机索引，共读取了 {count}。", "Rebuilt the local indexes from {count}."], {
          count: counted(now.read, "条记录", "log entry", "log entries"),
        }));
      if (now.is === "failed") return h(SettingSheet, {
        act: h(Button, { label: ["重新查看", "Review again"], onPress: inspect }),
      }, sentence(now.reason, {}));
      const { preview, indexes, bytes } = now.plan;
      if (!indexes) return h(SettingSheet, { act: close(["关闭", "Close"]) },
        sentence(["这台设备没有需要重建的索引。", "There are no local indexes to rebuild."], {}));
      const confirm = h(Button, {
        label: ["重建缓存", "Rebuild caches"], tone: "main", icon: "refresh-cw",
        onPress: async from => {
          step.value = { is: "rebuilding" };
          try {
            const { out } = await stay.call(cleanDevice, { preview }, { press: screen.pressed(from.event), signal });
            if (!signal.aborted) step.value = { is: "done", read: out.read };
          } catch (error) {
            const why = error instanceof Refusal && error.code === "stale" ? cleanupRefusals.stale : cleanupRefusals.failed;
            if (!signal.aborted) step.value = { is: "failed", reason: [why.zh, why.en] };
          }
        },
      });
      return h(SettingSheet, { act: h(ActionRow, { label: ["本机清理", "Device cleanup"] }, close(["取消", "Cancel"]), confirm) },
        sentence(["将替换 {indexes}本机索引，原文件共 {size}。", "Replace {indexes} on this device ({size})."], {
          indexes: counted(indexes, "个", "index", "indexes"), size: counted(bytes, "字节", "byte", "bytes"),
        }),
        sentence(["新索引也会占用空间。记录多时可能需要几分钟。笔记、草稿、设置和未同步的修改都会保留。", "New indexes also take up space. A large vault may take a few minutes. Notes, drafts, settings and unsynced changes stay intact."], {}, "side"),
      );
    };
  });
}
