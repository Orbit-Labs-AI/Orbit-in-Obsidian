import { identityChanged, identityReads } from "../../contracts/identity.ts";
import { listMoves, openPreview, retryMove, states, type Listed } from "../../contracts/lifecycle.ts";
import type { Screen, Stay } from "../../kernel/index.ts";
import {
  EmptyState, h, list, mount, state, Time, toast, type Words,
} from "../../ui/index.ts";

export async function showMoves(screen: Screen, stay: Stay) {
  const rows = state<readonly Listed[]>([]);
  const reload = async () => {
    if (screen.signal.aborted) return;
    const { out } = await stay.call(listMoves, { limit: 100 });
    if (!screen.signal.aborted) rows.value = out.rows;
  };
  await reload();
  if (screen.signal.aborted) return;
  const again = () => { void Promise.resolve().then(reload); };
  if (typeof stay.on === "function") stay.on(identityChanged, again);
  if (typeof stay.items === "function") stay.items(identityReads, again);

  mount(screen, stay, ui => () => [
    rows.value.length === 0
      ? h(EmptyState, { reason: ["还没有归档或删除记录。", "No archived or deleted files yet."] })
      : list<Listed>({
          label: ["归档与删除记录", "Archived and deleted files"],
          place: "lifecycle.moves",
          rows: rows.value,
          id: row => row.ticket,
          name: row => row.path,
          facts: [
            {
              id: "state",
              name: ["状态", "Status"],
              width: 150,
              draw: row => [states.options[row.state].zh, states.options[row.state].en],
            },
            {
              id: "at",
              name: ["时间", "When"],
              width: 140,
              end: true,
              draw: row => row.at ? h(Time, { at: row.at }) : "",
            },
          ],
          empty: ["还没有归档或删除记录。", "No archived or deleted files yet."],
          actions: row => {
            if (row.state === "blocked" || row.state === "changed" || row.state === "not-returned") {
              return [{
                id: "retry",
                label: ["重试", "Try again"] as Words,
                icon: "rotate-ccw",
                onPress: async (from: { readonly event: Event }) => {
                  try {
                    await stay.call(retryMove, { ticket: row.ticket }, { press: screen.pressed(from.event) });
                    await reload();
                  } catch {
                    toast(ui.ground, { text: ["重试失败，请稍后再试。", "Could not retry this move. Try again later."], tone: "crit" });
                  }
                },
              }];
            }
            if (row.state === "applied") {
              return [{
                id: "restore",
                label: ["恢复", "Restore"] as Words,
                icon: "archive-restore",
                onPress: async (from: { readonly event: Event }) => {
                  await stay.call(openPreview, { action: "restore", path: row.destination || row.path }, { press: screen.pressed(from.event) });
                },
              }];
            }
            return [];
          },
        }),
  ]);
}
