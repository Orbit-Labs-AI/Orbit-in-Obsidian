import {
  askDialog, checkReview, enoughApprovals, enoughs, openAsk, reopenReview, reviewModule, reviews, submitReview, updateReview,
  type Enough, type ReviewCheckOutput, type ReviewKey, type ReviewSeatAsk,
} from "../../contracts/review.ts";
import { members as membersPoint } from "../../contracts/identity.ts";
import { Refusal, type Context, type Day, type Draw, type Implementation, type Name, type Of, type Stay } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import { readFrontmatter } from "../../shared/markdown/yaml.ts";
import { watchPoint } from "../../shared/points.ts";
import {
  ActionRow, AlertBar, Button, Checkbox, DateField, fill, h, mount, Picker, Segmented, state, TextField, toast,
  WritingField, type Option, type PickerOption, type Screens, type State, type Words,
} from "../../ui/index.ts";
import { screens } from "../../ui/host.ts";
import { follow } from "./follow.ts";
import type { Names } from "./names.ts";
import type { Reviews } from "./read.ts";
import { cleanPath, notePrivacy, readVaultFile, refuse } from "./state.ts";
import type { Member, Roster } from "./team.ts";
import { peopleOf } from "./told.ts";

const WORDS = {
  who: ["由谁审阅", "Reviewers"],
  whoHint: ["选择一位或多位成员", "Choose one or more members"],
  whoLoading: ["正在读取成员名单…", "Loading team members…"],
  whoSuggested: ["笔记属性中推荐", "Suggested by note"],
  whoMissing: ["请选择至少一位审阅人", "Choose at least one reviewer"],
  whoAnsweredLocked: ["已给出审阅意见的成员不能移除：{names}", "Reviewers who already answered cannot be removed: {names}"],
  due: ["截止日期（可选）", "By when (optional)"],
  note: ["一句话说明（可选）", "One sentence (optional)"],
  notePlaceholder: ["希望对方重点看哪里", "What should they focus on?"],
  enough: ["几个人通过才算数", "How many have to approve"],
  enoughLocked: ["团队要求每个人都要通过，不能放宽。", "The team requires everyone to approve, and this cannot be lowered."],
  askAction: ["请 {who} 审阅", "Ask {who}"],
  askAgainAction: ["再次请 {who} 审阅", "Ask {who} again"],
  updateAction: ["保存审阅设置", "Save changes"],
  cancel: ["取消", "Cancel"],
  noteDeleted: ["这篇笔记已删除，无法发起或修改审阅。", "This note was deleted; you cannot submit or update its review."],
  agentOffer: ["Agent 已准备好审阅请求，点此查看并确认", "An agent prepared a review request for you to check"],
  open: ["查看", "Open"],
  failed: ["未能保存审阅，请重试。", "Could not save the review. Try again."],
  leftTag: ["已离开团队", "Left the team"],
  seats: ["按席位会签", "Sign-off seats"],
  seatRole: ["席位名称", "Seat name"],
  seatRoleHint: ["例如：研发、维护", "For example: Development, Maintenance"],
  seatCount: ["需要几位", "How many"],
  seatPeople: ["可以担任的成员", "Members who may fill it"],
  seatGroup: ["或一个小组", "Or a group"],
  seatMaintainers: ["维护者也可以担任", "Maintainers may fill it too"],
  seatEmpty: ["每个席位都要选成员、小组或维护者。", "Each seat needs people, a group or the maintainers."],
  addSeat: ["添加席位", "Add a seat"],
  removeSeat: ["移除席位", "Remove seat"],
} as const satisfies Record<string, Words>;

const REVIEWER_KEYS = ["reviewer", "reviewers", "审阅人", "核对人"];

interface SeatDraft { readonly key: string; readonly id: string | undefined; readonly role: string; readonly count: number; readonly people: readonly string[]; readonly group: string; readonly maintainers: boolean }

export function extractFrontmatterReviewers(raw: string): readonly string[] {
  const found: string[] = [];
  for (const [k, v] of Object.entries(readFrontmatter(raw))) {
    if (!REVIEWER_KEYS.includes(k.trim().toLowerCase())) continue;
    if (typeof v === "string") {
      for (const part of v.split(/[,，]/u)) {
        const clean = part.trim().replace(/^@/, "");
        if (clean) found.push(clean);
      }
    } else if (Array.isArray(v)) {
      for (const item of v) {
        if (typeof item === "string") {
          const clean = item.trim().replace(/^@/, "");
          if (clean) found.push(clean);
        }
      }
    }
  }
  return [...new Set(found)];
}

export function buildReviewerOptions(
  members: readonly Member[],
  suggestedRaw: readonly string[],
  lockedAnswered: ReadonlySet<string>,
  me: string,
  exclude: string | null = null,
): readonly PickerOption[] {
  const norm = (s: string) => s.trim().toLowerCase();
  const wanted = new Set(suggestedRaw.map(norm));
  const matchesSuggested = (m: Member) =>
    wanted.has(norm(m.key)) || wanted.has(norm(m.name)) || m.ids.some(id => wanted.has(norm(id)));

  const active = members.filter(m => (!m.left || lockedAnswered.has(m.key)) && (exclude === null || (m.key !== exclude && !m.ids.includes(exclude))));
  const sorted = [...active].sort((a, b) => {
    const sa = matchesSuggested(a) ? 0 : 1;
    const sb = matchesSuggested(b) ? 0 : 1;
    if (sa !== sb) return sa - sb;
    return a.name.localeCompare(b.name);
  });

  return sorted.map((m): PickerOption => ({
    id: m.key,
    label: [m.name, m.name],
    ...(matchesSuggested(m) ? { group: WORDS.whoSuggested } : {}),
    ...(m.left ? { note: WORDS.leftTag } : {}),
    person: {
      name: m.name,
      kind: m.key === me ? "me" : "person",
      ...(m.left ? { left: true } : {}),
    },
  }));
}

export function formatAskLabel(
  people: readonly string[],
  mode: "new" | "update" | "reopen",
  me: string,
  nameOf: (person: string) => Name,
): Words {
  if (mode === "update") return WORDS.updateAction;
  if (!people.length) return [openAsk.name.zh, openAsk.name.en];
  const who = peopleOf(people, { me, nameOf });
  return mode === "reopen"
    ? fill(WORDS.askAgainAction, { who })
    : fill(WORDS.askAction, { who });
}

export function enforceAnsweredReviewers(
  next: readonly string[],
  answered: ReadonlySet<string>,
): { readonly kept: readonly string[]; readonly blocked: readonly string[] } {
  const blocked = [...answered].filter(id => !next.includes(id));
  if (!blocked.length) return { kept: next, blocked: [] };
  return { kept: [...new Set([...blocked, ...next])], blocked };
}

function whyOf(error: unknown): Words {
  return error instanceof Refusal ? [error.says.zh, error.says.en] : WORDS.failed;
}

export function askDialogDraw(context: Context, reads: Reviews, names: Names, roster: Roster): Draw {
  return (screen, stay) => {
    mount(screen, stay, ({ life, ground }) => {
      const initial = (screen.input ?? {}) as Of<typeof openAsk.input>;
      const draftKey = `review-ask:${stay.me}:${stay.workspace.name}:${initial.review ?? initial.file ?? initial.path ?? "note"}`;
      const keep = ground.host.keep;
      const savedDraft = (keep.read(draftKey) as { readonly note?: string } | null)?.note ?? "";

      const selected = state<readonly string[]>(initial.people ? [...initial.people] : []);
      let seatSerial = 0;
      const seatDrafts = (all: readonly ReviewSeatAsk[]): readonly SeatDraft[] => all.map(one => ({
        key: `s${++seatSerial}`, id: one.id, role: one.role, count: one.count ?? 1, people: [...one.people ?? []], group: one.group ?? "", maintainers: one.maintainers === true,
      }));
      const seats = state<readonly SeatDraft[]>(initial.seats?.length ? seatDrafts(initial.seats) : []);
      const seatRoles = new Map<string, State<string>>(), seatCounts = new Map<string, State<string>>(),
        seatPeople = new Map<string, State<readonly string[]>>(), seatGroups = new Map<string, State<string>>(), seatMaintainers = new Map<string, State<boolean>>();
      const roleOf = (one: SeatDraft): State<string> => { let hit = seatRoles.get(one.key); if (!hit) { hit = state(one.role); seatRoles.set(one.key, hit); } return hit; };
      const countOf = (one: SeatDraft): State<string> => { let hit = seatCounts.get(one.key); if (!hit) { hit = state(String(one.count)); seatCounts.set(one.key, hit); } return hit; };
      const peopleOfSeat = (one: SeatDraft): State<readonly string[]> => { let hit = seatPeople.get(one.key); if (!hit) { hit = state<readonly string[]>([...one.people]); seatPeople.set(one.key, hit); } return hit; };
      const groupOfSeat = (one: SeatDraft): State<string> => { let hit = seatGroups.get(one.key); if (!hit) { hit = state(one.group); seatGroups.set(one.key, hit); } return hit; };
      const maintainersOfSeat = (one: SeatDraft): State<boolean> => { let hit = seatMaintainers.get(one.key); if (!hit) { hit = state(one.maintainers); seatMaintainers.set(one.key, hit); } return hit; };
      const seatInputs = (): readonly ReviewSeatAsk[] => seats.peek().map(one => ({
        ...one.id ? { id: one.id } : {}, role: (seatRoles.get(one.key)?.peek() ?? one.role).trim(),
        count: Math.max(1, Math.min(20, Number(seatCounts.get(one.key)?.peek() ?? one.count) || 1)),
        people: [...(seatPeople.get(one.key)?.peek() ?? one.people)], group: (seatGroups.get(one.key)?.peek() ?? one.group).trim() || null,
        maintainers: seatMaintainers.get(one.key)?.peek() ?? one.maintainers,
      }));
      const seatsValid = (): boolean => seats.peek().length === 0 || seatInputs().every(one => one.role !== "" && ((one.people?.length ?? 0) > 0 || Boolean(one.group) || one.maintainers === true));
      const addSeat = () => { seats.value = [...seats.peek(), { key: `s${++seatSerial}`, id: undefined, role: "", count: 1, people: [], group: "", maintainers: false }]; };
      const removeSeat = (key: string) => { seats.value = seats.peek().filter(one => one.key !== key); seatRoles.delete(key); seatCounts.delete(key); seatPeople.delete(key); seatGroups.delete(key); seatMaintainers.delete(key); };
      const due = state<string>(initial.due ?? "");
      const note = state<string>(initial.note ?? savedDraft);
      const enough = state<string>(initial.enough ?? "one");
      const current = state<ReviewCheckOutput | null>(null);
      const suggested = state<readonly string[]>([]);
      const people = state<readonly Member[] | undefined>(roster());
      const problem = state<Words | null>(null);
      const lockedNotice = state<Words | null>(null);
      const busy = state(false);
      let submitted = false;
      let initializedFromReview = false;

      const today = localDay(context.now()) as Day;
      const teamRequiresEvery = (): boolean => {
        try {
          return context.setting(enoughApprovals) === "every";
        } catch {
          return false;
        }
      };

      const saveDraft = (text: string) => {
        void keep.write(draftKey, text ? { note: text } : null);
      };

      life.effect(() => {
        const text = note.value;
        if (!submitted) saveDraft(text);
      });

      const refresh = async () => {
        const target = initial.review
          ? { review: initial.review }
          : initial.file
            ? { file: initial.file }
            : initial.path
              ? { path: initial.path }
              : null;
        if (!target) return;
        try {
          const { out } = await stay.call(checkReview, target);
          if (life.ended || stay.signal.aborted) return;
          current.value = out;
          if (out.path) {
            const register = await reads.register();
            const read = await readVaultFile(out.path, stay, register, reads.vault).catch(() => null);
            if (!life.ended && read?.is === "ok") suggested.value = extractFrontmatterReviewers(read.note.raw);
          }
          if (!initializedFromReview && out.exists) {
            initializedFromReview = true;
            if (!initial.seats?.length && out.review) {
              const row = stay.get(reviews, out.review), was = row?.seats ?? [];
              if (was.length && seats.peek().length === 0) seats.value = seatDrafts(was.map(one => ({ ...one, group: one.group ?? "" })));
            }
            if (!initial.people?.length && out.people.length) {
              selected.value = out.people.filter(one => one.is !== "left").map(one => one.person);
            }
            if (!initial.due && out.due) due.value = out.due;
            if (!initial.enough && out.enough) enough.value = out.enough;
          }
        } catch {
          if (!life.ended) problem.value = WORDS.failed;
        }
      };

      life.own(watchPoint(stay, membersPoint, () => { people.value = roster(); }).dispose);
      life.own(follow(stay, () => { people.value = roster(); void refresh(); }));
      void refresh();

      const answeredSet = (): ReadonlySet<string> => {
        const out = current.value;
        if (!out?.exists || (out.state !== "waiting" && out.state !== "revised" && out.state !== "sent-back")) return new Set();
        return new Set(out.people.filter(one => one.is === "approved" || one.is === "sent-back" || one.is === "changed").map(one => one.person));
      };

      life.effect(() => {
        const answered = answeredSet();
        if (!answered.size) return;
        const { kept, blocked } = enforceAnsweredReviewers(selected.value, answered);
        if (blocked.length) {
          selected.value = kept;
          const lockedNames = peopleOf(blocked, { me: stay.me, nameOf: person => names.of(person) });
          lockedNotice.value = fill(WORDS.whoAnsweredLocked, { names: lockedNames });
        }
      });

      const modeOf = (): "new" | "update" | "reopen" => {
        const out = current.value;
        if (!out?.exists || out.state === "withdrawn") return "new";
        if (out.state === "approved" || out.state === "changed") return "reopen";
        return "update";
      };

      const submit = async ({ event }: { readonly event: Event | null }) => {
        if (busy.peek()) return;
        const out = current.value;
        if (out?.fileState === "deleted") {
          problem.value = WORDS.noteDeleted;
          return;
        }
        const chosen = selected.peek(), seatList = seats.peek();
        if (seatList.length === 0 && !chosen.length) {
          problem.value = WORDS.whoMissing;
          return;
        }
        if (!seatsValid()) {
          problem.value = WORDS.seatEmpty;
          return;
        }
        const seatPayload = seatList.length ? seatInputs() : [];
        const press = screen.pressed(event);
        const mode = modeOf();
        const target = out?.review
          ? { review: out.review }
          : initial.file
            ? { file: initial.file }
            : { path: out?.path ?? initial.path! };
        const chosenEnough: Enough = teamRequiresEvery() ? "every" : (enough.peek() === "every" ? "every" : "one");
        const dueValue = due.peek().trim() ? (due.peek().trim() as Day) : null;
        const noteText = note.peek().trim();

        busy.value = true;
        problem.value = null;
        try {
          if (mode === "update" && out?.review && stay.may(updateReview, { review: out.review }).yes) {
            const existing = new Set(out.people.filter(one => one.is !== "left").map(one => one.person));
            const add = chosen.filter(id => !existing.has(id));
            const remove = [...existing].filter(id => !chosen.includes(id));
            await stay.call(updateReview, {
              review: out.review,
              ...seatPayload.length ? { seats: seatPayload } : {},
              ...(!seatPayload.length && (add.length || remove.length) ? { people: { ...(add.length ? { add } : {}), ...(remove.length ? { remove } : {}) } } : {}),
              ...(!seatPayload.length && chosen.length >= 2 ? { enough: chosenEnough } : {}),
              due: dueValue,
            }, { press });
          } else if (mode === "reopen" && out?.review) {
            await stay.call(reopenReview, { review: out.review, ...seatPayload.length ? { seats: seatPayload } : { people: chosen, enough: chosenEnough }, due: dueValue }, { press });
          } else {
            const payload: Record<string, unknown> = {
              ...target,
              ...(noteText ? { note: noteText } : {}),
              ...(dueValue ? { due: dueValue } : {}),
            };
            if (submitReview.input.fields && "people" in submitReview.input.fields) {
              if (seatPayload.length) payload.seats = seatPayload;
              else {
                payload.people = chosen;
                if (chosen.length >= 2) payload.enough = chosenEnough;
              }
            }
            await stay.call(submitReview, payload as Of<typeof submitReview.input>, { press });
          }
          submitted = true;
          void keep.write(draftKey, null);
          screen.close();
        } catch (error) {
          problem.value = whyOf(error);
        } finally {
          busy.value = false;
        }
      };

      const enoughOptions = (locked: boolean): readonly Option[] => [
        { id: "one", label: [enoughs.one.zh, enoughs.one.en], ...(locked ? { disabled: true } : {}) },
        { id: "every", label: [enoughs.every.zh, enoughs.every.en] },
      ];

      return () => {
        const out = current.value;
        const deleted = out?.fileState === "deleted";
        const mode = modeOf();
        const answered = answeredSet();
        const members = people.value;
        const rosterMap = new Map<string, Member>();
        for (const m of members ?? []) rosterMap.set(m.key, m);
        for (const p of out?.people ?? []) {
          if (!rosterMap.has(p.person)) {
            const label = stay.say(names.of(p.person));
            rosterMap.set(p.person, { key: p.person, name: label, ids: [], also: [], left: p.is === "left" });
          }
        }
        const excluded = mode === "update" ? out?.askedBy?.person ?? null : stay.me;
        const options = buildReviewerOptions([...rosterMap.values()], suggested.value, answered, stay.me, excluded);
        const seatOptions = buildReviewerOptions([...rosterMap.values()], suggested.value, answered, stay.me, stay.me);
        const groups = (reads.reviewers.groups() ?? []).map((group): PickerOption => ({ id: group.key, label: [group.name, group.name] }));
        const lockedEvery = teamRequiresEvery();
        if (lockedEvery && enough.peek() !== "every") enough.value = "every";
        const chosen = selected.value, seatList = seats.value, custom = seatList.length > 0;
        const mainLabel: Words = custom && mode === "new" ? [openAsk.name.zh, openAsk.name.en] : formatAskLabel(chosen, mode, stay.me, person => names.of(person));
        const blocked = deleted ? WORDS.noteDeleted : !custom && members === undefined && !chosen.length ? WORDS.whoLoading : !custom && !chosen.length ? WORDS.whoMissing : undefined;
        const seatRows = seatList.flatMap((one, at) => {
          const role = roleOf(one), count = countOf(one), picked = peopleOfSeat(one), group = groupOfSeat(one), keepers = maintainersOfSeat(one);
          const counts = [1, 2, 3].includes(Number(count.value)) ? [1, 2, 3] : [1, 2, 3, Number(count.value)];
          const countOptions = counts.map(n => ({ id: String(n), label: [String(n), String(n)] as Words }));
          return [
            h(TextField, { key: `seat-role-${one.key}`, label: WORDS.seatRole, value: role, placeholder: WORDS.seatRoleHint, first: at === 0 && custom }),
            h(Segmented, { key: `seat-count-${one.key}`, label: WORDS.seatCount, options: countOptions, value: count }),
            h(Picker, { key: `seat-people-${one.key}`, label: WORDS.seatPeople, options: seatOptions, selected: picked, multiple: true, kind: "people", workspace: "team", searchable: true }),
            groups.length > 0 ? h(Picker, { key: `seat-group-${one.key}`, label: WORDS.seatGroup, options: groups, value: group, clearable: true, searchable: true }) : null,
            h(Checkbox, { key: `seat-keepers-${one.key}`, label: WORDS.seatMaintainers, checked: keepers }),
            h(ActionRow, { key: `seat-remove-${one.key}`, label: WORDS.removeSeat, end: [h(Button, { key: "remove", label: WORDS.removeSeat, onPress: () => removeSeat(one.key) })] }),
          ];
        });

        return [
          deleted ? h(AlertBar, { key: "deleted", tone: "crit", text: WORDS.noteDeleted }) : null,
          problem.value ? h(AlertBar, { key: "problem", tone: "crit", text: problem.value }) : null,
          lockedNotice.value ? h(AlertBar, { key: "locked", tone: "warn", text: lockedNotice.value }) : null,
          members === undefined
            ? h(AlertBar, { key: "people-loading", tone: "ink", text: WORDS.whoLoading })
            : custom ? null : h(Picker, {
                key: "people",
                label: WORDS.who,
                options,
                selected,
                multiple: true,
                kind: "people",
                workspace: "team",
                searchable: true,
                placeholder: WORDS.whoHint,
              }),
          ...seatRows,
          h(ActionRow, {
            key: "add-seat",
            label: WORDS.seats,
            end: [h(Button, { key: "add", label: WORDS.addSeat, onPress: addSeat })],
          }),
          h(DateField, {
            key: "due",
            label: WORDS.due,
            value: due,
            today,
            clearable: true,
          }),
          mode !== "update"
            ? h(WritingField, {
                key: "note",
                label: WORDS.note,
                value: note,
                placeholder: WORDS.notePlaceholder,
              })
            : null,
          !custom && chosen.length >= 2
            ? h(Segmented, {
                key: "enough",
                label: WORDS.enough,
                options: enoughOptions(lockedEvery),
                value: enough,
              })
            : null,
          !custom && chosen.length >= 2 && lockedEvery
            ? h(AlertBar, { key: "enough-lock", tone: "ink", text: WORDS.enoughLocked })
            : null,
          h(ActionRow, {
            key: "acts",
            label: mainLabel,
            end: [
              h(Button, { key: "cancel", label: WORDS.cancel, onPress: () => { screen.close(); } }),
              h(Button, { key: "main", label: mainLabel, tone: "main", blocked, onPress: submit }),
            ],
          }),
        ];
      };
    });
  };
}

export function openAskOperation(
  context: Context,
  reads: Reviews,
): Pick<Implementation<typeof reviewModule>["operations"], "openAsk"> {
  return {
    async openAsk(input, eye) {
      if (!input.review && !input.file && !input.path) refuse("no-target");
      if (input.path) {
        const clean = cleanPath(input.path);
        const register = await reads.register();
        if (!clean || !clean.toLowerCase().endsWith(".md")) refuse("no-note");
        if (notePrivacy(clean, eye, register) === "private") refuse("private");
        const info = reads.vault.get(clean);
        if (!info || info.folder) refuse("no-note");
      }
      const ui: Screens = context.use(screens);
      const open = () => ui.open(askDialog, input);
      if (eye.by.agent) {
        toast(ui.here, { key: "review.open-new", text: WORDS.agentOffer, action: { label: WORDS.open, onPress: open }, lasting: true, arrives: true });
        return { shown: "offered" };
      }
      await open();
      return { shown: "here" };
    },
  };
}
