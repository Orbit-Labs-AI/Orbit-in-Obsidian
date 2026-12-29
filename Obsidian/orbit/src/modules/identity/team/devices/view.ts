import { invite, trustDevice, type DeviceRow, type Here, type Members } from "../../../../contracts/identity.ts";
import { Refusal, type Screen, type Stay } from "../../../../kernel/index.ts";
import { Button, Checkbox, fill, h, Page, SettingIntro, state, toast, type From, type Surface } from "../../../../ui/index.ts";
import { deviceLabel } from "../../words.ts";
import { available } from "./devices.ts";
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
    copy: () => h(Button, { label: W.copy, onPress: copy }),
    open(onPress: () => void) { return h(Button, { label: W.compare, onPress: () => { for (const check of checked.values()) check.value = false; onPress(); } }); },
    draw(rows: readonly DeviceRow[], info: Here, source?: string) {
      const waiting = rows.filter(available), one = source && waiting.find(row => row.source === source);
      const shown = !source ? waiting : one ? waiting.filter(row => row.person === one.person) : [];
      const picked = shown.filter(row => mark(row.source).value), [first, ...also] = picked;
      const person = first && picked.every(row => row.person === first.person) ? first.person : null;
      const confirm = async (from: From, whose?: string) => {
        if (!first) return;
        await stay.call(trustDevice, { key: first.source, seen: [], also: also.map(row => ({ key: row.source, seen: [] })), ...whose && { person: whose } }, { press: screen.pressed(from.event) });
        back();
      };
      return h(Page, { title: W.compare, says: h(SettingIntro, { text: shown.length ? W.compareWith : W.missing }) }, [
        ...shown.map(row => {
          const who = row.elsewhere.filter(one => one.state === "lets").map(one => one.device).join(", ");
          return h(Checkbox, { key: row.source, label: deviceLabel(row.name), checked: mark(row.source),
            note: fill(who ? W.knows : W.code, { code: row.code!, who }) });
        }),
        !!person && person !== info.person && h(Button, { label: fill(W.named, { name: deviceLabel(members.of(person)?.name || first!.name) }), tone: "main", onPress: from => confirm(from, person) }),
        !!shown.length && h(Button, { label: W.mine, onPress: from => confirm(from), ...!picked.length && { blocked: W.none } }),
        h(Button, { label: W.back, onPress: back }),
      ]);
    },
  };
}
