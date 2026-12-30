import { openSettings } from "../../contracts/config.ts";
import { policyChanged, privateFolder } from "../../contracts/guard.ts";
import {
  approvePluginBuild, approvedBuilds, beginTeam, beginTeamDialog, checkDevices, checkFounder, copyInvite, earlierTeamNotice, handOverDialog, handOverMaintainers, heldConfigChanged,
  pinSignersOp, pluginBuildDialog, protectedPathsDialog, protectionLimits, type ApprovedBuild,
  signersChanged, signersDialog, signerStates, signerStatusOp, teamGuardStatus, updateProtectedPaths, validProtectionEntry,
} from "../../contracts/guard-team.ts";
import { listDevices, openIdentity as showIdentity } from "../../contracts/identity.ts";
import { gitCarries, syncChanged, syncModule, syncNow, syncStatus } from "../../contracts/sync.ts";
import { Refusal, undo, updateSettings, type Context, type Draw, type Line, type Lines, type Name, type Of, type Stay } from "../../kernel/index.ts";
import {
  ActionRow, AlertBar, asWritten, Button, confirm, h, lastPress, list, LoadingState, mount, Page, pair, Picker, personNames, PlainField,
  SettingIntro, SettingListEditor, state, Switch, toast, type From, type PersonNames, type Words,
} from "../../ui/index.ts";
import { foundTeamPage } from "./found-ui.ts";
import { PLUGIN_BUILD_ASSETS, validateApprovedBuildInput } from "./plugins.ts";

type Status = Of<typeof teamGuardStatus.output>;
const failure = (error: unknown) => error instanceof Refusal ? error.says : { zh: "操作未完成，请重试。", en: "Could not complete the action. Try again." };
const verified = (s: Status) => s.verified === true && s.maintains === true;
const admin = (s: Status, stay: Stay) => verified(s) && s.administrator === stay.me;
const git = (stay: Stay) => stay.may(signerStatusOp, {}).yes;
const roster = { zh: "维护者", en: "Maintainers" };
const maintain = { zh: "维护者可以修改整个团队共用的设置和规则。", en: "Maintainers may change the settings and rules that the whole team shares." };
const owner = { zh: "超级管理员", en: "Super administrator" };
const fallback = { zh: "当前使用默认保护规则。", en: "Default protection rules are active." };
const gitOff: Name = { zh: "请先开启 Git 同步", en: "Switch on Git sync first" };
const gitOffSays: Name = { zh: "团队空间通过 Git 共用这个仓库，开启后才能继续。", en: "A team workspace shares this vault through Git; turn it on to continue." };
const turnGitOn: Name = { zh: "开启 Git 同步", en: "Turn on Git sync" };
const waitingGit: Name = { zh: "正在等待 Git 同步完成", en: "Waiting for Git sync to finish" };
const waitingSays: Name = { zh: "同步完成后，就能确认你成为首位超级管理员。", en: "Once it has finished, you can confirm that you are the first super administrator." };
const oneStep: Name = { zh: "还差一步：确认你是首位超级管理员。", en: "One step left: confirm that you are the first super administrator." };
const confirmStart: Name = { zh: "确认并开始", en: "Confirm and start" };
const inviteRow: Name = { zh: "邀请成员", en: "Invite members" };
const inviteWhat: Name = {
  zh: "把 Git 仓库的地址和这个链接发给对方。对方克隆仓库、用 Obsidian 打开并选择“新使用者”，然后在设置的“身份与设备”里用“核对设备”确认他的设备。",
  en: "Send the address of the Git repository and this link. The other person clones it, opens it in Obsidian and chooses “Somebody new”; then confirm their device with “Check devices” in Settings > Identity and devices.",
};
const checkDevicesWhat: Name = {
  zh: "对方加入后，在设置的“身份与设备”里核对并确认他的设备。",
  en: "After they join, check and confirm their device in Settings > Identity and devices.",
};
const openIdentity: Name = { zh: "打开身份与设备", en: "Open identity and devices" };

const teamLines = (names: PersonNames): Lines => (stay, show) => {
  const listed = (ids: readonly string[]): Name => {
    const said = ids.map(id => names.listed(id, stay));
    return { zh: said.map(one => one.zh).join("、"), en: said.map(one => one.en).join(", ") };
  };
  let stopStatus: (() => void) | undefined, stopSync: (() => void) | undefined;
  const clearSync = () => { stopSync?.(); stopSync = undefined; };
  const refresh = () => {
    stopStatus?.();
    stopStatus = undefined;
    clearSync();
    stopStatus = stay.answer(teamGuardStatus, {}, s => {
      clearSync();
      const render = (sync: Of<typeof syncStatus.output> | null) => {
        const lines: Line[] = [];
        if (s.canBegin && !s.verified && !s.diverged) {
          if (stay.deviceKind === "computer" && !stay.setting(gitCarries)) {
            lines.push({ kind: "state", id: "begin", tone: "warn", name: gitOff, says: gitOffSays,
              act: { by: updateSettings, input: { for: "device", set: { [gitCarries.id]: true } }, name: turnGitOn } });
          } else if (sync && typeof sync.phase === "string" && sync.phase !== "settled") {
            lines.push({ kind: "state", id: "begin", tone: "busy", name: waitingGit, says: sync.says ?? waitingSays,
              act: { by: syncNow, input: {}, name: syncNow.name } });
          } else {
            lines.push({ kind: "state", id: "begin", tone: "warn", name: oneStep,
              act: { opens: beginTeamDialog, name: confirmStart } });
          }
        } else if (s.founderDevice) {
          lines.push({ kind: "state", id: "check-founder", tone: "warn",
            name: { en: "Confirm a device first", zh: "先确认一台设备" }, says: checkFounder(s.founderDevice),
            act: { by: showIdentity, input: s.founderDevice, name: checkDevices } });
        } else if (s.earlierMaintainers?.length) {
          lines.push({ kind: "todo", id: "earlier-team", says: earlierTeamNotice(s.earlierMaintainers) });
        } else if (!s.verified && !s.diverged) {
          const says = s.waitingForRoster === "team"
            ? { en: "Waiting for the team’s maintainer list to sync to this device.", zh: "正在等待团队的维护者名单同步到这台设备。" }
            : s.waitingForRoster === "takeover"
              ? { en: "This vault contains records from an earlier team. A maintainer of that team needs to import the list first.", zh: "仓库中有旧版团队的记录，请先由原维护者接管名单。" }
              : beginTeam.refuses.existing;
          lines.push({ kind: "todo", id: "unverified", says });
        }
        if (s.founders?.length) {
          const people = listed(s.founders), other = s.founders.length === 2 && s.founders.includes(stay.me) && s.founders.find(id => id !== stay.me);
          const managing = other ? names.listed(other, stay) : null;
          lines.push({ kind: "item", id: "founders",
            name: s.founders.length > 1
              ? { zh: `${people.zh} 都开始了团队设置，尚未确定管理员。`, en: `${people.en} each started setup. Neither is in charge yet.` }
              : { zh: `${people.zh} 开始了团队设置，尚未确定管理员。`, en: `${people.en} started setup, and nobody is in charge yet.` },
            acts: other && managing ? [{ by: beginTeam, input: { folder: "", yieldTo: other }, icon: "user-round-check",
              name: { zh: `交由 ${managing.zh} 管理`, en: `Leave administration to ${managing.en}` } }] : [] });
        } else if (s.diverged) lines.push({ kind: "todo", id: "diverged", says: { zh: "多台设备的名单不一致，请超级管理员核对。", en: "The lists differ across devices. The super administrator needs to check them." } });
        const people = s.maintainers.length ? listed(s.maintainers) : null;
        lines.push({ kind: "row", id: "maintainers", name: roster, what: people ? { zh: `${maintain.zh}现有：${people.zh}。`, en: `${maintain.en} They are: ${people.en}.` } : maintain,
          ...admin(s, stay) && { control: { words: handOverDialog.name, act: { opens: handOverDialog, name: handOverDialog.name } } } });
        if (verified(s)) {
          lines.push({ kind: "row", id: "invite", name: inviteRow, what: inviteWhat,
            control: { words: copyInvite.name, act: { by: copyInvite, input: {}, name: copyInvite.name } } });
          lines.push({ kind: "row", id: "check-devices", name: checkDevices, what: checkDevicesWhat,
            control: { words: openIdentity, act: { by: openSettings, input: { page: "identity" }, name: openIdentity } } });
        }
        const n = s.protection.paths.length;
        lines.push({ kind: "row", id: "paths", name: protectedPathsDialog.name,
          what: s.fallbackActive ? fallback : s.protection.topLevel
            ? { zh: `${n} 条路径及一级文件夹`, en: `${n === 1 ? "1 path" : `${n} paths`} and top-level folders` } : { zh: `${n} 条路径`, en: `Paths: ${n}` },
          ...verified(s) && { control: { words: { zh: "编辑规则", en: "Edit rules" }, act: { opens: protectedPathsDialog, name: { zh: "编辑规则", en: "Edit rules" } } } } });
        if (verified(s) && stay.deviceKind === "computer" && stay.setting(gitCarries)) {
        const manage = { zh: "核对版本", en: "Review builds" };
        lines.push({ kind: "row", id: "plugin-builds", name: pluginBuildDialog.name,
          what: { zh: "核对通过 Git 同步的插件文件，批准指定版本或移除批准。",
            en: "Check plugin files synced through Git, then approve a specific build or remove its approval." },
          control: { words: manage, act: { opens: pluginBuildDialog, name: manage } } });
      }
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
      };
      render(null);
      if (s.canBegin && !s.verified && !s.diverged && stay.deviceKind === "computer" && stay.setting(gitCarries) && stay.isOn(syncModule))
        stopSync = stay.answer(syncStatus, {}, out => render(out), () => render(null));
    }, error => show([{ kind: "todo", id: "error", says: failure(error) }]));
  };
  refresh();
  for (const change of [policyChanged, signersChanged, heldConfigChanged]) stay.on(change, () => { if (stopStatus) refresh(); });
  stay.on(syncChanged, () => { if (stopSync) refresh(); });
  const unfollow = names.follow(stay, () => { if (stopStatus) refresh(); });
  return () => { unfollow(); clearSync(); stopStatus?.(); stopStatus = undefined; };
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

const handOverOf = (names: PersonNames): Draw => (screen, stay) => {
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
      const options = [...new Set([...s.maintainers, ...known])].map(id => ({ id, label: pair(names.listed(id, stay)) }));
      const next = chosen.value, to = successor.value, remaining = options.filter(p => next.includes(p.id) || p.id === to);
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
        h(Picker, { label: pair(owner), value: successor, options: remaining }),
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

const pluginBuilds: Draw = (screen, stay) => {
  mount(screen, stay, surface => {
    const status = surface.answer<Status>(teamGuardStatus, {});
    const id = state("");
    const files = PLUGIN_BUILD_ASSETS.map(file => ({ file, digest: state("") }));
    const title = pair(pluginBuildDialog.name);
    const review = (pluginId: string, prior: ApprovedBuild | undefined, build?: Readonly<Record<string, string>>) => {
      const remove = !build;
      const items = Object.entries(build ?? prior!.assets).map(([file, digest]) => file + ": " + digest);
      return confirm({
        title: remove ? [`移除对 ${pluginId} 的批准？`, `Remove approval for ${pluginId}?`]
          : [`批准 ${pluginId} 的这个版本？`, `Approve this build of ${pluginId}?`],
        says: remove
          ? ["团队将不再接受以下插件文件。此操作不会卸载插件。", "The team will no longer accept these files. This does not uninstall the plugin."]
          : ["团队将只接受校验值与下列值一致的插件文件，原有批准会被替换。此操作不会安装插件。",
            "Only plugin files matching these digests will be accepted for the team. This replaces any previous approval and does not install the plugin."],
        items, tone: remove ? "danger" : "main",
        act: {
          label: remove ? ["移除批准", "Remove approval"] : ["批准此版本", "Approve build"],
          onPress: async ({ event }) => {
            const current = status.value.peek(), press = screen.pressed(event);
            if (!current || !verified(current) || !press) throw new Refusal("unverified", approvePluginBuild.refuses.unverified);
            if (stay.get(approvedBuilds, `plugin:${pluginId}`)?.$.revision !== prior?.$.revision)
              throw new Refusal("changed", { zh: "批准记录已变更，请重新核对。", en: "The approval changed. Review the build again." });
            await stay.call(approvePluginBuild, build ? { pluginId, assets: build } : { pluginId, remove: true },
              { press, ...prior && { expect: prior.$.revision } });
            screen.close();
          },
        },
      });
    };
    return () => {
      const s = status.value.value;
      if (status.error.value) return h(AlertBar, { tone: "crit", text: pair(failure(status.error.value)) });
      if (!s) return h(LoadingState, {});
      if (!verified(s)) return h(AlertBar, { tone: "warn", text: pair(approvePluginBuild.refuses.unverified) });
      const pluginId = id.value.trim().toLowerCase();
      const prior = pluginId ? stay.get(approvedBuilds, `plugin:${pluginId}`) : undefined;
      const assets = Object.fromEntries(files.flatMap(({ file, digest }) => digest.value.trim() ? [[file, digest.value]] : []));
      const checked = validateApprovedBuildInput({ pluginId, assets });
      return h(Page, { title },
        h(SettingIntro, { text: ["从可信来源核对每个文件的 SHA-256 校验值。只填写此版本包含的文件。",
          "Check each SHA-256 digest against a trusted source. Include every file in this build."] }),
        h(PlainField, { label: ["插件编号", "Plugin ID"], value: id, first: true }),
        files.map(({ file, digest }) => h(PlainField, { key: file, value: digest,
          label: file === "styles.css" ? ["styles.css（如有）", "styles.css (if included)"] : asWritten(file) })),
        h(ActionRow, { label: title },
          h(Button, { label: ["核对并批准…", "Review approval"], tone: "main",
            blocked: checked.ok ? undefined : checked.reason === "invalid-plugin-id"
              ? ["请填写有效的插件编号。", "Enter a valid plugin ID."] : pair(approvePluginBuild.refuses["invalid-digest"]),
            onPress: from => checked.ok && review(pluginId, prior, checked.normalized)(from) }),
          prior && Object.keys(prior.assets).length > 0 && h(Button, {
            label: ["核对并移除…", "Review removal"], onPress: review(pluginId, prior),
          })));
    };
  });
};

export const teamUi = (context: Context) => {
  const names = personNames(context);
  return {
    "guard.team-protection": teamLines(names),
    "guard.begin-team-dialog": begin,
    "guard.found-team-dialog": foundTeamPage,
    "guard.hand-over-dialog": handOverOf(names),
    "guard.plugin-build-dialog": pluginBuilds,
    "guard.paths-dialog": paths,
    "guard.signers-dialog": signers,
  };
};
