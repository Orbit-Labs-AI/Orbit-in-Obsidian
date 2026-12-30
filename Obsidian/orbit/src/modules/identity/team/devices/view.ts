import { invite, trustDevice, type DeviceRow, type Here, type Members } from "../../../../contracts/identity.ts";
import { Refusal, type Screen, type Stay } from "../../../../kernel/index.ts";
import { ActionRow, Button, Checkbox, fill, h, Page, SettingIntro, state, toast, type From, type Surface, type Tool } from "../../../../ui/index.ts";
import { deviceLabel } from "../../words.ts";
import { available, colleague } from "./devices.ts";
import { W } from "./words.ts";

export function comparison({ screen, stay, ground }: Surface<Screen, Stay>, members: Members, back: () => void) {
  const checked = new Map<string, ReturnType<typeof state<boolean>>>();
  const mark = (key: string) => checked.get(key)!;
  const copy = async () => {
    const { out } = await stay.call(invite, {});
    try { await ground.win.peek().navigator.clipboard.writeText(out.address); }
    catch { throw new Refusal("clipboard", { zh: W.noClipboard[0], en: W.noClipboard[1] }); }
    toast(ground, { text: W.copied });
  };
  return {
    prepare(rows: readonly DeviceRow[]) {
      const keys = new Set(rows.filter(available).map(row => row.source));
      for (const key of checked.keys()) if (!keys.has(key)) checked.delete(key);
      for (const key of keys) if (!checked.has(key)) checked.set(key, state(false));
    },
    copy: () => ({ label: W.copy, icon: "link", tone: "main" as const, onPress: copy }),
    tool(count: number, onPress: () => void): Tool {
      return { id: "identity.compare", icon: "shield-check", label: W.compare, count, onPress: () => { for (const check of checked.values()) check.value = false; onPress(); } };
    },
    draw(rows: readonly DeviceRow[], info: Here, source?: string, invitedBy?: string) {
      const waiting = rows.filter(available), one = source ? waiting.find(row => row.source === source) : undefined;
      const shown = !source ? waiting : one ? waiting.filter(row => row.person === one.person) : [];
      const picked = shown.filter(row => mark(row.source).value), [first, ...also] = picked;
      const ownerOf = (row: DeviceRow) => row.person ? colleague(members, row.person, info.person, row.person === one?.person ? invitedBy : undefined) : null;
      const target = first ?? one, owner = target && ownerOf(target), whole = !target || !!owner && picked.every(row => ownerOf(row)?.person === owner.person);
      const confirm = async (from: From, whose?: string) => {
        if (!first) return;
        await stay.call(trustDevice, { key: first.source, seen: [], also: also.map(row => ({ key: row.source, seen: [] })), ...whose && { person: whose } }, { press: screen.pressed(from.event) });
        back();
      };
      return h(Page, { title: W.compare, back: { label: W.back, onPress: back } }, [
        h(SettingIntro, { key: "how", text: shown.length ? W.compareWith : W.missing }),
        ...shown.map(row => {
          const who = row.elsewhere.filter(one => one.state === "lets").map(one => one.device).join(", ");
          return h(Checkbox, { key: row.source, label: deviceLabel(row.name), checked: mark(row.source),
            note: fill(who ? W.knows : W.code, { code: row.code!, who }) });
        }),
        shown.length > 0 && h(ActionRow, { key: "acts", label: W.compare }, whole && h(Button, {
          label: target ? fill(W.named, { name: deviceLabel(owner?.name || target.name) }) : W.chosen, tone: "main", onPress: from => confirm(from, owner?.person),
          ...!first && { blocked: W.none },
        }),
        !!first && h(Button, { label: W.mine, onPress: from => confirm(from) })),
      ]);
    },
  };
}
