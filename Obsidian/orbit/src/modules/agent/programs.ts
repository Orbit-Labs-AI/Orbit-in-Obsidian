import { requests, type RequestRow } from "../../contracts/agent.ts";
import {
  crewCannot, crewLimits, OWN_MODEL, piCompany, piReceives, probes, programKinds, programPaths, programs, type connectProgram, type PiProfile, type PiSelection, type ProgramBound, type ProgramKind, type ProgramModel, type ProgramRow, type ProgramSummary, type SignIn,
} from "../../contracts/crew.ts";
import { processes, type Processes } from "../../contracts/services.ts";
import { outside, type Outside } from "../../contracts/tool.ts";
import { digest, Refusal, type Context, type Eye, type Item, type Look, type Of, type Speaker, type Tx, type Words } from "../../kernel/index.ts";
import { belongsTo } from "../../shared/model/profiles.ts";
import { folderFor, piAccount, piOwner, planAt, profileName, selectPi, signedIn } from "./pi-profile.ts";

interface Program {
  readonly provider: string | null;
  readonly receives: Words;
  readonly bounds: ProgramBound;
  /** What it can reach by itself while it answers. */
  readonly reaches: Words;
  /** The first line that only this program gives for its version. */
  readonly version: RegExp;
  readonly levels: readonly string[];
  /** Names that the program itself documents and that stay when its models change. Null: only the program can tell, when it is asked. */
  readonly models: readonly string[] | null;
}
const own = (name: string): Words => ({ zh: name, en: name });
const NOTHING: Words = { zh: "它的工具全部关闭，读不到这台电脑上的其他文件。", en: "All its tools are switched off, so it can’t read other files on this computer." };
const BY_ORBIT: Words = { zh: "它只有 Orbit 的工具，可以在它的 Agent 权限内查阅 Orbit，读不到这台电脑上的其他文件。", en: "It has only the tools of Orbit: it can look things up in Orbit as far as its agent may, and can’t read other files on this computer." };

export const PROGRAMS = {
  agy: {
    provider: "google", receives: own("Google"), bounds: "unbounded-own", version: /^(\d\S*)$/m, levels: [], models: null,
    reaches: { zh: "它按自己的权限设置运行，可能会读取这台电脑上的其他文件。Orbit 会拒绝它请求的每一项权限。", en: "It follows its own permissions and may read other files on this computer. Orbit refuses every permission that it asks for." },
  },
  claude: {
    provider: "anthropic", receives: own("Anthropic"), bounds: "read-only", version: /^(\d\S*) \(Claude Code\)$/m,
    levels: ["low", "medium", "high", "xhigh", "max"], models: ["sonnet", "opus", "fable"],
    reaches: NOTHING,
  },
  codex: {
    provider: "openai", receives: own("OpenAI"), bounds: "unbounded-own", version: /^codex(?:-cli)? (\d\S*)$/m,
    levels: ["low", "medium", "high", "xhigh"], models: [],
    reaches: { zh: "Orbit 会逐项关闭它的工具，但不能保证新版本没有增加别的工具。", en: "Orbit switches off each of its tools, but can’t promise that a newer version has no others." },
  },
  pi: {
    provider: null, receives: piReceives(undefined), bounds: "orbit-tools", version: /^(\d\S*)$/m,
    levels: ["off", "minimal", "low", "medium", "high", "xhigh", "max"], models: [], reaches: BY_ORBIT,
  },
} as const satisfies Readonly<Record<ProgramKind, Program>>;
export const offered = Object.keys(PROGRAMS) as readonly ProgramKind[];

const PATIENCE = 15_000;
const NAMES: readonly (readonly [RegExp, ProgramKind])[] = [[/^claude(?:-code)?$/i, "claude"], [/^codex$/i, "codex"], [/^(?:agy|antigravity)$/i, "agy"], [/^pi$/i, "pi"]];
const kindOf = (name: string): ProgramKind | undefined => NAMES.find(([is]) => is.test(name))?.[1];

/** Where the person says that programs are: a path that ends in the program's name, or `pi=` before any other. */
export function placesOf(entries: readonly string[]): Readonly<Partial<Record<ProgramKind, string>>> {
  const found: Partial<Record<ProgramKind, string>> = {};
  for (const entry of entries.map(one => one.trim())) {
    const [, name = "", path = ""] = /^([\w-]+)\s*=\s*(.+)$/.exec(entry) ?? [], named = kindOf(name);
    if (named) { found[named] = path; continue; }
    const last = entry.split(/[\\/]/).at(-1)!.replace(/\.\w+$/, ""), guessed = kindOf(last);
    if (guessed) found[guessed] = entry;
  }
  return found;
}

/** What the models of Pi are called, which of them think, and nothing about their price. */
function modelsOf(told: string, levels: readonly string[], selected?: string): readonly ProgramModel[] {
  const found = told.split("\n").flatMap(line => {
    const [, provider, id, thinks, sees] = /^([^\s-]\S*) +([^\s-]\S*) +\S+ +\S+ +(yes|no) +(yes|no)\s*$/.exec(line) ?? [];
    return provider && id && (!selected || selected === provider)
      ? [{ provider, id, levels: thinks === "yes" ? [...levels] : ["off"], sees: sees === "yes" }]
      : [];
  }).slice(0, crewLimits.maxModels);
  const counts = new Map<string, number>();
  for (const { id } of found) counts.set(id, (counts.get(id) ?? 0) + 1);
  return found.map(({ provider, id, levels: modelLevels, sees }) => ({
    model: `${provider}/${id}`.slice(0, 200),
    name: (!selected && (counts.get(id) ?? 0) > 1 ? `${id} (${provider})` : id).slice(0, 120),
    levels: modelLevels,
    blocked: null,
    sees,
  }));
}

function noticeOf(kind: ProgramKind, bounds: ProgramBound, isTeam: boolean, profile?: PiProfile, owner?: string, checked?: string): ProgramSummary["notice"] {
  const name = profile ? profileName(profile) : programKinds[kind].en, waits = isTeam && bounds === "unbounded-own", reaches: Words = bounds === "read-only" ? NOTHING : PROGRAMS[kind].reaches;
  if (kind === "pi") {
    const plan = profile && planAt(profile), receives = piReceives(plan), hasCompany = !!piCompany(plan);
    const what = {
      zh: "你的问题和 Orbit 为回答而读到的笔记会随提问发送；选用它的模型时，AlphainO 也用这个登录回答你，对话、你写给 AlphainO 的说明和附上的图片会一起发送。",
      en: "Your questions and the notes that Orbit reads for them are sent. When you choose one of its models, AlphainO answers you with this sign-in too, sending the chat, your instructions and attached pictures.",
    };
    const who = hasCompany ? {
      zh: `内容发给 ${receives.zh}，在这台电脑上运行，由你在 Pi 中登录的 ${name} 订阅承担，不计入每月费用上限。如需停止，请在“设置 → Agent”的“这台电脑上的 Agent 程序”中断开 Pi。`,
      en: `They go to ${receives.en} on this computer, covered by the ${name} subscription you have signed in to in Pi, outside the monthly limit. To stop, disconnect Pi under Agent programs on this computer in Settings → Agents.`,
    } : {
      zh: `内容发给 ${receives.zh}，经这台电脑上的 Pi 运行，使用你在 Pi 中的登录，不计入每月费用上限。如需停止，请在“设置 → Agent”的“这台电脑上的 Agent 程序”中断开 Pi。`,
      en: `They go to ${receives.en} through Pi on this computer, using your sign-in in Pi, outside the monthly limit. To stop, disconnect Pi under Agent programs on this computer in Settings → Agents.`,
    };
    const limit = {
      zh: `它在一个空文件夹里运行。${reaches.zh}AlphainO 仍按自己的权限查阅和修改 Orbit。${waits ? "回答要写到别人能看到的地方时，会先等你确认。" : ""}`,
      en: `It runs in an empty folder. ${reaches.en} AlphainO still reads and changes Orbit within its own permissions.${waits ? " An answer for a place that others can read waits for you first." : ""}`,
    };
    const says = { zh: `${what.zh}\n${who.zh}\n${limit.zh}`, en: `${what.en}\n${who.en}\n${limit.en}` };
    return { id: digest(JSON.stringify(profile ? [kind, says, owner, profile.slot, plan, profile.slot ? checked : null] : [kind, says])), says };
  }
  const { receives } = PROGRAMS[kind];
  const says = {
    zh: `你的问题，以及 Orbit 为它读到的笔记，会由这台电脑上的 ${name} 发给 ${receives.zh}。它使用你在 ${name} 中的登录，用量算在那个账号上。它在一个空文件夹里运行。${reaches.zh}${waits ? "回答要写到别人能看到的地方时，会先等你确认。" : ""}`,
    en: `Your questions, and the notes that Orbit reads for them, go to ${receives.en} through ${name} on this computer. It uses your sign-in in ${name}, and that account pays. It runs in an empty folder. ${reaches.en}${waits ? " An answer for a place that others can read waits for you first." : ""}`,
  };
  return { id: digest(JSON.stringify([kind, says])), says };
}

function standing({ kind, status, connected, signIn, version }: Pick<ProgramSummary, "kind" | "status" | "connected" | "signIn" | "version">, isRenewed: boolean): Words {
  const name = programKinds[kind].en;
  switch (status) {
    case "unchecked": return { zh: `还没有在这台电脑上检查过 ${name}。`, en: `${name} hasn’t been checked on this computer yet.` };
    case "missing": return { zh: `这台电脑上没有找到 ${name}。`, en: `${name} wasn’t found on this computer.` };
    case "refused-wrapper": return {
      zh: `找到的 ${name} 是启动脚本或不受支持的文件，Orbit 不能启动它。请在设置中填写程序本身或它的 Node.js 脚本的位置。`,
      en: `What was found for ${name} is a launcher script or an unsupported file, which Orbit can’t start. In the settings, enter where the program itself or its Node.js script is.`,
    };
    case "failed": return { zh: `找到了 ${name}，但它没有正常回应检查。`, en: `${name} was found but didn’t answer the check.` };
    case "ready":
      if (isRenewed) return { zh: `关于 ${name} 的说明有变化，请再看一遍。`, en: `The notice about ${name} has changed. Please read it again.` };
      if (!connected) return { zh: `${name} ${version} 已安装，还没有连接。`, en: `${name} ${version} is installed but not connected yet.` };
      if (signIn === "out") return { zh: `${name} 已连接，但上次提问时没有登录。请打开它登录，再问一次。`, en: `${name} is connected but wasn’t signed in when it was last asked. Open it and sign in, then ask again.` };
      if (signIn === "in") return { zh: `${name} 已连接，上次提问时正常回答。`, en: `${name} is connected and answered when it was last asked.` };
      return { zh: `${name} 已连接。第一次提问后才知道它是否已登录。`, en: `${name} is connected. The first question will show whether it is signed in.` };
  }
}

type Checked = Pick<ProgramRow, "status" | "executable" | "version" | "why" | "place"> & { readonly kind: ProgramKind; readonly models: readonly ProgramModel[] | null; readonly pi?: PiProfile; readonly previous?: string | null };
type Seen = Pick<Look, "get" | "all">;

/** The agent programs of this computer: whether each is there, and whether the person has connected it. A program is started here only for his own press on Check. */
export class Programs {
  readonly #context: Context;
  readonly #owner: string;
  readonly #mine: ReturnType<typeof belongsTo>;
  #doors: readonly Item<Record<never, never>, Outside>[] = [];
  constructor(context: Context) {
    this.#context = context;
    this.#owner = piOwner(context);
    this.#mine = belongsTo(context);
    context.items(outside, all => { this.#doors = all; });
  }

  /** As long as Orbit opens no door to programs, one that could use its tools works without any. */
  #boundsOf(kind: ProgramKind): ProgramBound { const { bounds } = PROGRAMS[kind]; return bounds === "orbit-tools" && this.#doors.length !== 1 ? "read-only" : bounds; }
  /** A way into Orbit for one run, with the rights of its agent. It closes with `signal`. */
  async door(kind: ProgramKind, as: Speaker, signal: AbortSignal): Promise<{ readonly url: string; readonly secret: string } | undefined> {
    return this.#boundsOf(kind) === "orbit-tools" ? (await this.#doors[0]!.load()).open(as, signal) : undefined;
  }

  get canRunHere(): boolean { return this.#context.has(processes); }
  #places(): ReturnType<typeof placesOf> { return placesOf(this.#context.setting(programPaths)); }

  #key(kind: ProgramKind): ProgramRow["program"] { return `program:${kind}-${this.#owner}`; }
  #owned(row: ProgramRow | undefined, staged = false): row is ProgramRow { return !!row && (row.$ ? this.#mine(row) : staged); }
  #legacy(kind: ProgramKind, seen: Seen): ProgramRow | undefined {
    if (kind === "pi") return undefined;
    const row = seen.get(programs, `program:${kind}`);
    return this.#owned(row) ? row : undefined;
  }
  #row(kind: ProgramKind, seen: Seen, staged = false): ProgramRow | undefined {
    const own = seen.get(programs, this.#key(kind));
    return this.#owned(own, staged) ? own : this.#legacy(kind, seen);
  }
  models(kind: ProgramKind, seen: Seen = this.#context): readonly ProgramModel[] | undefined { return this.#row(kind, seen)?.models; }

  piDetails(seen: Seen = this.#context) {
    const profile = this.#row("pi", seen)?.pi;
    return profile ? { profile, folder: folderFor(this.#owner, profile) } : undefined;
  }

  async preparePi(executable: string, signal: AbortSignal): Promise<string | null> {
    const details = this.piDetails();
    if (!details) return null;
    const { folder, profile } = details, provider = planAt(profile);
    const late = new AbortController(), timer = `login:${++this.#attempt}`, life = AbortSignal.any([signal, late.signal]);
    this.#context.work.after(PATIENCE, timer, () => late.abort());
    try {
      if (provider) return await signedIn(this.#context.use(processes), executable, folder, provider, life) ? folder : null;
      const { code } = await this.#context.use(processes).run({ program: executable, args: ["--agent-dir", folder, ...probes.models] }, life);
      return code === 0 ? folder : null;
    } catch (error) {
      if (signal.aborted || !(error instanceof Refusal)) throw error;
      return null;
    } finally { this.#context.work.forget(timer); }
  }

  #attempt = 0;
  #signIn(kind: ProgramKind, seen: Seen, account?: string): SignIn {
    let last: RequestRow | undefined;
    for (const row of seen.all(requests)) {
      if (!row.$ || !this.#mine(row)) continue;
      if ((account ? row.terms?.account === account : row.agent === kind) && (row.state === "answered" || row.why === "signed-out") && (!last || row.$.made.n > last.$.made.n)) last = row;
    }
    return !last ? "unknown" : last.state === "answered" ? "in" : "out";
  }

  /** A check holds for the place that it looked at. After another one is entered, the program counts as not checked. */
  about(kind: ProgramKind, seen: Seen = this.#context): ProgramSummary { return this.#about(kind, seen, false); }
  #about(kind: ProgramKind, seen: Seen, staged: boolean): ProgramSummary {
    const { provider, levels } = PROGRAMS[kind], bounds = this.#boundsOf(kind), row = this.#row(kind, seen, staged);
    const profile = kind === "pi" ? row?.pi ?? undefined : undefined, plan = profile && planAt(profile);
    const notice = noticeOf(kind, bounds, this.#context.workspace.kind === "team", profile, this.#owner, row?.checkedAt);
    const now = row && (row.place ?? null) === (this.#places()[kind] ?? null) ? row : undefined, status = now?.status ?? "unchecked", isReady = status === "ready";
    const last = this.#signIn(kind, seen, kind === "pi" ? piAccount(notice.id) : undefined);
    const usable = isReady && (kind !== "pi" || !!profile?.ready && (!plan || last !== "out")), connected = usable && row?.agreed === notice.id;
    const signIn = plan ? usable ? "in" : "out" : last, version = now?.version ?? null;
    return {
      kind, agent: kind, name: programKinds[kind].en, provider, status, connected, signIn, bounds, notice, version,
      says: kind === "pi" && isReady && !usable
        ? plan
          ? { zh: "请在 Pi 中登录所选账号，然后重新检查。", en: "Sign in to the selected profile in Pi, then check again." }
          : { zh: "请先在终端初始化所选 Pi 配置目录，然后重新检查。", en: "Set up the selected Pi profile folder in a terminal, then check again." }
        : standing({ kind, status, connected, signIn, version }, usable && !connected && !!row?.agreed),
      act: !usable ? "check" : connected ? null : "choose",
      executable: now?.executable ?? null, why: now?.why ?? null, checkedAt: now?.checkedAt ?? null,
      models: !usable ? [] : plan ? now!.models : [{ model: OWN_MODEL, name: programKinds[kind].en, levels: [...levels.length ? levels : now!.models[0]?.levels ?? []], blocked: null }, ...now!.models],
    };
  }
  list(seen: Seen): readonly ProgramSummary[] { return this.canRunHere ? offered.map(kind => this.about(kind, seen)) : []; }

  async check(kinds: readonly ProgramKind[] | null | undefined, eye: Eye, select?: PiSelection | null): Promise<readonly Checked[]> {
    const service = this.#context.use(processes, eye), places = this.#places(), wanted: readonly ProgramKind[] = select ? ["pi"] : kinds ?? offered;
    return Promise.all(wanted.map(kind => this.#ask(kind, places[kind] ?? null, service, eye, select)));
  }

  async #ask(kind: ProgramKind, place: string | null, service: Processes, eye: Eye, select?: PiSelection | null): Promise<Checked> {
    const { signal } = eye, { levels, models, version: form }: Program = PROGRAMS[kind];
    const prior = kind === "pi" ? this.#row(kind, eye) : undefined;
    const pi = kind === "pi" ? selectPi(prior?.pi, select) : undefined;
    const nothing = { kind, place, executable: null, version: null, models: models && [], why: null, ...pi && { pi, previous: prior?.$.revision ?? null } };
    const late = new AbortController(), timer = `check:${kind}:${++this.#attempt}`, life = AbortSignal.any([signal, late.signal]);
    this.#context.work.after(PATIENCE, timer, () => { late.abort(); });
    try {
      const told = await service.run({ program: place ?? kind, args: probes.version }, life);
      const said = (out: Uint8Array): string => new TextDecoder().decode(out).replaceAll("\r", "");
      const version = told.code === 0 ? form.exec(said(told.out))?.[1] : undefined;
      if (!version || !told.program) return { ...nothing, status: "failed" };
      if (pi) {
        const [major, minor] = version.split(".").map(Number);
        if (!(major! > 1 || major === 1 && minor! >= 12)) return { ...nothing, status: "failed" };
        const folder = folderFor(this.#owner, pi), plan = planAt(pi);
        let ready = !plan || await signedIn(service, told.program, folder, plan, life);
        let list: Awaited<ReturnType<Processes["run"]>> | null = null;
        if (ready) {
          try {
            list = await service.run({ program: told.program, args: ["--agent-dir", folder, ...probes.models] }, life);
          } catch (error) {
            if (signal.aborted || !(error instanceof Refusal) || error.code !== "forbidden") throw error;
            ready = false;
          }
        }
        if (list && list.code !== 0) return { ...nothing, status: "failed" };
        const named = list ? modelsOf(said(list.out), levels, plan) : [];
        return { ...nothing, pi: { ...pi, ready }, status: "ready", executable: told.program, version: version.slice(0, 80), models: named };
      }
      const named = models && models.map(model => ({ model, name: model, levels: [...levels], blocked: null }));
      return { ...nothing, status: "ready", executable: told.program, version: version.slice(0, 80), models: named };
    } catch (error) {
      if (signal.aborted || !(error instanceof Refusal)) throw error;
      return { ...nothing, status: error.code === "missing" ? "missing" : error.code === "forbidden" ? "refused-wrapper" : "failed", why: error.says };
    } finally { this.#context.work.forget(timer); }
  }

  keep(tx: Tx, found: readonly Checked[]): readonly ProgramSummary[] {
    for (const { kind, models, previous, ...now } of found) {
      const program = this.#key(kind), own = tx.get(programs, program), legacy = this.#legacy(kind, tx);
      const had = this.#owned(own, true) ? own : legacy;
      if (kind === "pi" && previous !== (had?.$.revision ?? null)) throw crewCannot("notice-changed");
      const same = !!had && had.executable === now.executable && (had.place ?? null) === (now.place ?? null)
        && (!now.pi || now.pi.ready && now.pi.slot === 0 && had.pi?.slot === 0);
      const row = {
        ...now, checkedAt: tx.now,
        models: [...models ?? (same ? had.models : [])],
        ...own
          ? !same && own.agreed ? { agreed: null } : {}
          : same && legacy?.agreed ? { agreed: legacy.agreed } : {},
      };
      if (own) tx.change(programs, program, row);
      else tx.create(programs, row, { key: program });
      if (legacy?.agreed) tx.change(programs, legacy.program, { agreed: null });
    }
    return found.map(({ kind }) => this.#about(kind, tx, true));
  }

  connect(tx: Tx, { kind, notice }: Of<typeof connectProgram.input>): void {
    const row = this.#row(kind, tx), now = this.about(kind, tx);
    if (!row || now.status !== "ready" || now.act === "check") throw crewCannot("not-connected");
    if (now.notice.id !== notice) throw crewCannot("notice-changed");
    tx.change(programs, row.program, { agreed: notice });
  }

  note(tx: Tx, kind: ProgramKind, models: readonly ProgramModel[]): void {
    const row = kind === "pi" ? undefined : this.#row(kind, tx);
    if (row) tx.change(programs, row.program, { models: [...models] });
  }

  disconnect(tx: Tx, kind: ProgramKind): void {
    const own = tx.get(programs, this.#key(kind));
    if (this.#owned(own) && own.agreed) tx.change(programs, own.program, { agreed: null });
    const legacy = this.#legacy(kind, tx);
    if (legacy?.agreed) tx.change(programs, legacy.program, { agreed: null });
  }
}
