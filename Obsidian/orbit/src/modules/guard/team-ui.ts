import { policyChanged, privateFolder } from "../../contracts/guard.ts";
import {
  beginTeam, beginTeamDialog, handOverDialog, handOverMaintainers, heldConfigChanged, pinSignersOp, protectedPathsDialog, protectionLimits,
  signersChanged, signersDialog, signerStates, signerStatusOp, teamGuardStatus, updateProtectedPaths, validProtectionEntry,
} from "../../contracts/guard-team.ts";
import { listDevices } from "../../contracts/identity.ts";
import { Refusal, undo, type Draw, type Line, type Lines, type Of, type Stay } from "../../kernel/index.ts";
import {
  ActionRow, AlertBar, asWritten, Button, confirm, h, lastPress, list, LoadingState, mount, Page, pair, Picker, PlainField,
  SettingIntro, SettingListEditor, state, Switch, toast, type From, type Words,
} from "../../ui/index.ts";

type Status = Of<typeof teamGuardStatus.output>;
const failure = (error: unknown) => error instanceof Refusal ? error.says : { zh: "操作未完成，请重试。", en: "Could not complete the action. Try again." };
const verified = (s: Status) => s.verified === true && s.maintains === true;
const admin = (s: Status, stay: Stay) => verified(s) && s.administrator === stay.me;
const git = (stay: Stay) => stay.may(signerStatusOp, {}).yes;
const roster = { zh: "维护者", en: "Maintainers" };
const maintain = { zh: "维护者可以修改整个团队共用的设置和规则。", en: "Maintainers may change the settings and rules that the whole team shares." };
const owner = { zh: "超级管理员", en: "Super administrator" };
const fallback = { zh: "当前使用默认保护规则。", en: "Default protection rules are active." };

const teamLines: Lines = (stay, show) => {
  let stop: (() => void) | undefined;
  const refresh = () => {
    stop?.();
    stop = stay.answer(teamGuardStatus, {}, s => {
      const lines: Line[] = [];
      if (s.canBegin && !s.verified && !s.diverged) {
        lines.push({ kind: "item", id: "begin", name: beginTeam.name,
          acts: [{ opens: beginTeamDialog, name: beginTeam.name, icon: beginTeamDialog.icon }] });
      } else if (!s.verified && !s.diverged) {
        lines.push({ kind: "todo", id: "unverified", says: beginTeam.refuses.existing });
      }
      if (s.founders?.length) {
        const people = s.founders.join(", "), other = s.founders.length === 2 && s.founders.includes(stay.me) && s.founders.find(id => id !== stay.me);
        lines.push({ kind: "item", id: "founders", name: { zh: `${people} 都开始了团队设置，尚未确定管理员。`, en: `${people} each started setup. Neither is in charge yet.` },
          acts: other ? [{ by: beginTeam, input: { folder: "", yieldTo: other }, icon: "user-round-check",
            name: { zh: `交由 ${other} 管理`, en: `Leave administration to ${other}` } }] : [] });
      } else if (s.diverged) lines.push({ kind: "todo", id: "diverged", says: { zh: "多台设备的名单不一致，请超级管理员核对。", en: "The lists differ across devices. The super administrator needs to check them." } });
      const people = s.maintainers.join(", ");
      lines.push({ kind: "row", id: "maintainers", name: roster, what: people ? { zh: `${maintain.zh}现有：${people}。`, en: `${maintain.en} They are: ${people}.` } : maintain,
        ...admin(s, stay) && { control: { words: handOverDialog.name, act: { opens: handOverDialog, name: handOverDialog.name } } } });
      const n = s.protection.paths.length;
      lines.push({ kind: "row", id: "paths", name: protectedPathsDialog.name,
        what: s.fallbackActive ? fallback : s.protection.topLevel
          ? { zh: `${n} 条路径及一级文件夹`, en: `${n === 1 ? "1 path" : `${n} paths`} and top-level folders` } : { zh: `${n} 条路径`, en: `Paths: ${n}` },
        ...verified(s) && { control: { words: { zh: "编辑规则", en: "Edit rules" }, act: { opens: protectedPathsDialog, name: { zh: "编辑规则", en: "Edit rules" } } } } });
      const available = git(stay);
      lines.push({ kind: "row", id: "signatures", name: signersDialog.name,
        what: available ? signerStates[s.signerState] : { zh: "需在使用 Git 的电脑上查看。", en: "Available on a computer using Git." },
        ...available && { control: { words: { zh: "查看", en: "Show" }, act: { opens: signersDialog, name: signerStatusOp.name } } } });
      for (const [i, { author, target }] of (s.refusedWrites ?? []).entries()) {
        lines.push({ kind: "todo", id: "refused-" + i, says: {
          en: `Orbit did not apply ${author}’s change to ${target}. The signature or permission could not be verified.`,
          zh: `无法核实签名或权限，未采用 ${author} 对 ${target} 的更改。`,
        } });
      }
      if (s.heldConfigCount) lines.push({ kind: "todo", id: "held", says: {
        zh: `暂缓应用 ${s.heldConfigCount} 项团队设置或插件文件。`, en: `Team settings or plugin files on hold: ${s.heldConfigCount}.`,
      } });
      show(lines);
    }, error => show([{ kind: "todo", id: "error", says: failure(error) }]));
  };
  refresh();
  for (const change of [policyChanged, signersChanged, heldConfigChanged]) stay.on(change, () => { if (stop) refresh(); });
  return () => { stop?.(); stop = undefined; };
};

const begin: Draw = (screen, stay) => {
  mount(screen, stay, () => {
    const folder = state(""), error = state<Words | null>(null);
    const save = async ({ event }: From) => {
      try {
        await stay.call(beginTeam, { folder: folder.peek() }, { press: screen.pressed(event) });
        screen.close();
      } catch (cause) { error.value = pair(failure(cause)); }
    };
    return () => h(Page, { title: pair(privateFolder.name) },
      h(SettingIntro, { text: pair(beginTeam.what) }),
      h(PlainField, { label: pair(privateFolder.name), value: folder, kind: "path", place: "slip",
        placeholder: ["无", "None"], clearable: true, first: true }),
      error.value && h(AlertBar, { tone: "crit", text: error.value }),
      h(ActionRow, { label: pair(beginTeam.name) },
        h(Button, { label: ["确认并开始", "Confirm and start"], tone: "main", onPress: save })));
  });
};

const handOver: Draw = (screen, stay) => {
  mount(screen, stay, surface => {
    const status = surface.answer<Status>(teamGuardStatus, {});
    const people = surface.answer<Of<typeof listDevices.output>>(listDevices, {});
    const chosen = state<readonly string[]>([]), successor = state("");
    const title = pair(handOverDialog.name);
    let initial: Status | undefined;
    const save = async ({ event }: From) => {
      const { out: now } = await stay.call(teamGuardStatus, {});
      if (!admin(now, stay) || !initial || JSON.stringify(now.maintainers) !== JSON.stringify(initial.maintainers))
        throw new Refusal("changed", { zh: "维护者名单已修改，请重新打开核对。", en: "The roster changed. Reopen it to check the current list." });
      const next = chosen.peek();
      await stay.call(handOverMaintainers, {
        add: next.filter(id => !now.maintainers.includes(id)), remove: now.maintainers.filter(id => !next.includes(id)),
        successor: successor.peek(), confirmDiverged: now.diverged,
      }, { press: screen.pressed(event) });
      screen.close();
    };
    return () => {
      const s = status.value.value;
      if (status.error.value || people.error.value) return h(AlertBar, { tone: "crit", text: pair(failure(status.error.value || people.error.value)) });
      if (!s || !people.value.value) return h(LoadingState, {});
      if (!admin(s, stay)) return h(AlertBar, { tone: "warn", text: pair(handOverMaintainers.refuses.denied) });
      if (!initial) {
        initial = s;
        chosen.value = s.maintainers;
        successor.value = stay.me;
      }
      const known = people.value.value.flatMap(p => p.is === "other" && p.whose ? [p.whose] : []);
      const options = [...new Set([...s.maintainers, ...known])].map(id => ({ id, label: asWritten(id) }));
      const next = chosen.value, to = successor.value;
      const blocked = !next.length ? pair(handOverMaintainers.refuses.empty) : !next.includes(to) ? pair(handOverMaintainers.refuses.successor) : undefined;
      const keepsSelf = !!s.hasAcceptedErases && to !== stay.me && !next.includes(stay.me);
      const effective = keepsSelf ? [...next, stay.me] : next;
      const keepNotice: Words = [
        "团队里已有彻底抹除记录：本次只移交超级管理员，你仍会留在维护者名单中，直到接任者移除你。",
        "Accepted erases exist in this team: this handover names the successor and keeps you as a maintainer until they remove you.",
      ];
      const label: Words = to === stay.me ? ["更新名单", "Update maintainers"] : ["转交管理权", "Transfer authority"];
      return h(Page, { title },
        h(SettingIntro, { text: pair(handOverMaintainers.what) }),
        h(Picker, { label: pair(roster), multiple: true, selected: chosen, options, searchable: true }),
        h(Picker, { label: pair(owner), value: successor, options: options.filter(p => next.includes(p.id)) }),
        keepsSelf && h(AlertBar, { tone: "warn", text: keepNotice }),
        h(ActionRow, { label: title }, h(Button, { label, tone: "main", blocked, onPress: confirm({
          title: label, items: effective, says: keepsSelf ? keepNotice : [`超级管理员：${to}。仅以下成员保留维护权限。`, `Super administrator: ${to}. Only these people will have maintainer access.`],
          tone: "main", act: { label, onPress: save },
        }) })));
    };
  });
};

const paths: Draw = (screen, stay) => {
  mount(screen, stay, surface => {
    const current = state<Status | null>(null), error = state<Words | null>(null);
    const pressed = lastPress(screen.el, surface.life);
    const entry = { paths: state(""), allow: state("") };
    const title = pair(protectedPathsDialog.name);
    let generation = 0;
    const read = async () => {
      const reading = ++generation;
      try {
        const { out } = await stay.call(teamGuardStatus, {});
        if (reading === generation) current.value = out;
      } catch (e) {
        if (reading === generation) { current.value = null; error.value = pair(failure(e)); }
      }
    };
    stay.on(policyChanged, read);
    void read();
    const save = async (patch: Of<typeof updateProtectedPaths.input>) => {
      error.value = null;
      const { out, act } = await stay.call(updateProtectedPaths, patch, { press: screen.pressed(pressed()) });
      if (current.peek()) current.value = { ...current.peek()!, protection: { ...out, unproven: false }, fallbackActive: false };
      if (act) toast(surface.ground, { text: ["保护规则已更新。", "Protection rules updated."], action: {
        label: ["撤销", "Undo"], onPress: async ({ event }) => { await stay.call(undo, { act }, { press: screen.pressed(event) }); },
      } });
    };
    const edit = (field: keyof typeof entry, label: Words, items: readonly string[]) => {
      const change = async (next: readonly string[]) => {
        try { await save({ [field]: next }); return true; }
        catch (e) { error.value = pair(failure(e)); return false; }
      };
      return [h(SettingIntro, { text: label, lead: true }), h(SettingListEditor, {
        label, items, entry: entry[field], max: protectionLimits.maxEntries, length: protectionLimits.maxLength,
        onAdd: async value => {
          if (!validProtectionEntry(value)) { error.value = pair(updateProtectedPaths.refuses["invalid-path"]); return false; }
          return change([...items, value]);
        },
        onRemove: at => change(items.filter((_, i) => i !== at)),
      })];
    };
    return () => {
      const s = current.value;
      if (!s) return error.value ? h(AlertBar, { tone: "crit", text: error.value }) : h(LoadingState, {});
      if (!verified(s)) return h(AlertBar, { tone: "warn", text: pair(updateProtectedPaths.refuses.unverified) });
      const p = s.protection;
      return h(Page, { title },
        s.fallbackActive && h(AlertBar, { tone: "warn", text: pair(fallback) }),
        error.value && h(AlertBar, { tone: "crit", text: error.value }),
        h(Switch, { label: ["仅维护者可修改一级文件夹", "Restrict top-level folders to maintainers"], on: state(p.topLevel), onChange: topLevel => save({ topLevel }) }),
        git(stay) && h(Switch, { label: ["在 Git 提交前检查保护规则", "Check protection before Git commits"], on: state(p.gitHook), onChange: gitHook => save({ gitHook }) }),
        edit("paths", ["仅维护者可修改的路径", "Paths only maintainers can edit"], p.paths),
        edit("allow", ["例外路径（支持 {login} 和 {person}）", "Exceptions (supports {login} and {person})"], p.allow));
    };
  });
};

const signers: Draw = (screen, stay) => {
  mount(screen, stay, surface => {
    const status = surface.answer<Of<typeof signerStatusOp.output>>(signerStatusOp, {});
    const title = pair(signersDialog.name);
    const action = (input: Of<typeof pinSignersOp.input>, items: readonly string[]) => {
      const label: Words = [pinSignersOp.says(input, "zh", String), pinSignersOp.says(input, "en", String)];
      return { id: input.action, label, icon: "key-round", onPress: confirm({
        title: label, items, says: input.action === "clear"
          ? ["这台设备将不再固定当前的密钥指纹。", "This device will stop pinning these fingerprints."]
          : ["请先通过其他渠道向维护者核对完整指纹。", "Verify the full fingerprints with a maintainer through another channel first."],
        act: { label, onPress: async ({ event }) => {
          await stay.call(pinSignersOp, input, { press: screen.pressed(event) });
          screen.close();
        } },
      }) };
    };
    return () => {
      const s = status.value.value;
      if (status.error.value) return h(AlertBar, { tone: "crit", text: pair(failure(status.error.value)) });
      if (!s) return h(LoadingState, {});
      const rows = s.candidates.flatMap(c => c.fingerprints.map(fingerprint => ({ c, fingerprint })));
      return h(Page, { title },
        h(SettingIntro, { text: pair(signerStates[s.state]), lead: true }),
        s.signing.unavailable && h(AlertBar, { tone: "warn", text: ["这台设备暂时无法签名。", "Signing is unavailable on this device."] }),
        !!s.pinned?.fingerprints.length && h(SettingIntro, { text: asWritten(s.pinned.fingerprints.join(" · ")) }),
        rows.length > 0 && list({
          label: ["候选签名密钥", "Candidate signing keys"], place: "guard.candidates", rows,
          id: ({ c, fingerprint }) => c.commit + fingerprint, name: row => row.fingerprint, more: ({ c }) => c.author + " · " + c.commit,
          facts: [], empty: null, actions: ({ c, fingerprint }) => [
            action({ action: "trust", commit: c.commit }, [c.commit, ...c.fingerprints]),
            action({ action: "pin", fingerprint }, [fingerprint]),
          ],
        }),
        s.untrustedKeys.map(k => h(SettingIntro, { key: k.fingerprint, text: [`未受信任：${k.principal} · ${k.fingerprint}`, `Untrusted: ${k.principal} · ${k.fingerprint}`] })),
        s.pinned && h(ActionRow, { label: title }, h(Button, { label: ["清除固定", "Clear pin"], onPress: action({ action: "clear" }, s.pinned.fingerprints).onPress })));
    };
  });
};

export const teamUi = {
  "guard.team-protection": teamLines,
  "guard.begin-team-dialog": begin,
  "guard.hand-over-dialog": handOver,
  "guard.paths-dialog": paths,
  "guard.signers-dialog": signers,
};
