import { anchorModule, anchors, type Anchors } from "../../../src/contracts/anchor.ts";
import { commentModule, createComment } from "../../../src/contracts/comment.ts";
import {
  contextModule, contextPacket, packer, privacy, type Packer,
  type Ask, type PrivacyClassifier,
} from "../../../src/contracts/context.ts";
import { detailModule } from "../../../src/contracts/detail.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { docmodelModule, getBlocks } from "../../../src/contracts/docmodel.ts";
import { ensureFile, files, registeredFiles, type FileKey } from "../../../src/contracts/document.ts";
import { identityReads, type IdentityReads, type RecordProof, type Wrote } from "../../../src/contracts/identity.ts";
import { asks, type Handle } from "../../../src/contracts/mention.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { taskModule } from "../../../src/contracts/task.ts";
import {
  contract, digest, give, implement, offer, pages,
  type Guard, type Host, type Key, type Module, type Operation, type Options, type Setup,
} from "../../../src/kernel/index.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { MemoryPages } from "../docmodel/pages.ts";
import { documentEntry, sharedRegister, VaultFiles } from "../document/harness.ts";

export async function openHarness(options: {
  readonly person?: string;
  readonly workspace?: "solo" | "team";
  /** In a team: it is known that the notes are shared. Otherwise none gets a key. */
  readonly shared?: boolean | "without classifier";
  readonly classify?: PrivacyClassifier["classify"];
  readonly guard?: Guard;
  readonly privacy?: Host["privacy"];
  readonly extra?: Module[];
} = {}) {
  const world = new World(77);
  const person = options.person ?? "me";
  const workspace = options.workspace ?? "solo";
  const notes = new MemoryPages();
  const vault = new VaultFiles(() => Math.floor(world.now), () => undefined);

  const extra: Module[] = [];
  if (options.classify) {
    const c = contract({
      id: "edge-privacy",
      name: { zh: "边界隐私", en: "Edge privacy" },
      gives: [give(privacy, { id: "edge-privacy.classifier", feature: "context.privacy", data: {} })],
    });
    extra.push({
      of: c,
      load: async () => ({
        default: implement(c, () => ({
          gives: {
            "edge-privacy.classifier": {
              classify: (target: Key, path?: string) => options.classify!(target, path),
            } satisfies PrivacyClassifier,
          },
        })),
      }),
    });
  }
  if (options.guard) {
    const c = contract({
      id: "edge-guard",
      guards: true,
      name: { zh: "边界权限", en: "Edge guard" },
    });
    extra.push({
      of: c,
      load: async () => ({
        default: implement(c, () => ({ guard: options.guard! })),
      }),
    });
  }

  let engine: Anchors | undefined;
  const allModules: Module[] = [
    { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") },
    { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
    { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
    { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
    options.shared === "without classifier"
      ? { ...sharedRegister, of: { ...sharedRegister.of, gives: (sharedRegister.of.gives ?? []).filter(item => item.to !== privacy) } }
      : options.shared ? sharedRegister : documentEntry,
    { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
    { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
    { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared", anchors: () => engine }) }) },
    { of: contextModule, load: () => import("../../../src/modules/context/index.ts") },
    ...extra, ...options.extra ?? [],
  ];

  class EdgeDevice extends Device {
    override setup(): Setup {
      return {
        ...super.setup(),
        workspace: { kind: workspace, name: workspace === "solo" ? "Solo" : "Team" },
        services: [offer(files, vault.service), offer(pages, notes)],
      };
    }
  }

  const device = new EdgeDevice(world, allModules, person, options.privacy ? { privacy: options.privacy } : {});
  const orbit = await device.open();
  for (const mod of allModules) await world.finish(orbit.part(mod.of.id).start());

  const call = <I, O>(op: Operation<I, O, any>, input: I, callOptions: Options = {}) =>
    world.finish(orbit.me.call(op, input, callOptions));
  orbit.me.items(anchors, ([one]) => { engine = one?.code; });
  await world.run();
  /** Marks these words of a note as it stands in the editor, and comments on them. */
  const commentOn = async (file: FileKey, words: readonly string[], text: string) => {
    const { path } = orbit.me.get(registeredFiles, file)!, body = notes.panes(path)[0]?.text ?? notes.files.get(path)!, { version: since } = engine!.see(file, body);
    const passages = words.map(one => { const from = body.indexOf(one); return { at: file, since, span: { from, to: from + one.length } }; });
    return (await call(createComment, { on: { passages }, text })).out;
  };
  const addNote = async (path: string, text: string) => {
    notes.files.set(path, text);
    vault.seed(path, text);
    return (await call(ensureFile, { path })).out.file;
  };
  const bot = orbit.as({ person, agent: { id: "alphaino" } }, "agent");
  const code = await world.finish(new Promise<Packer>((resolve, reject) => {
    orbit.me.items(packer, items => {
      const entry = items.find(i => i.module === "context");
      if (entry) entry.load().then(resolve, reject);
    });
  }));
  const pack = async (ask: Ask, limit = 8_000, speaker = bot) => {
    const result = await world.finish(code.pack(orbit.stay(speaker, orbit.me.signal), ask, limit));
    contextPacket.check(result, "packet");
    return result;
  };
  const edit = (path: string, body: string) => {
    notes.files.set(path, body);
    vault.edit(path, body);
  };
  const version = async (file: FileKey) => (await call(getBlocks, { file, budget: 200 })).out.version;
  return { world, device, orbit, vault, notes, edit, version, call, pack, isCurrent: code.isCurrent, bot, addNote, commentOn, close: () => device.close() };
}

export function proofIdentity(me: string, proof: (wrote: Wrote) => RecordProof): Module {
  const of = contract({
    id: "identity", name: { zh: "身份", en: "Identity" }, points: [identityReads],
    gives: [give(identityReads, { id: "identity.reads", feature: "identity.me", data: {} })],
  });
  const byline: IdentityReads["byline"] = ({ by }) => {
    const person = by?.person ?? null, you = person === me && !by?.agent;
    return { you, name: person && person !== me ? person : "", person, agent: by?.agent ? { name: "", model: null, mine: person === me } : null, sure: "known" };
  };
  return {
    of,
    load: async () => ({ default: implement(of, () => ({ gives: { "identity.reads": {
      author: (input: Wrote) => input.by?.person ?? null, byline, who: (person: string) => person, mine: () => [me], localAgents: () => [], proof,
    } as unknown as IdentityReads } })) }),
  };
}

export function makeAsk(
  words: string,
  about: readonly [Handle, ...Handle[]],
  options: { readonly key?: string; readonly asker?: string; readonly toPerson?: string; readonly agent?: string } = {},
): Ask {
  const asker = options.asker ?? "me";
  const toPerson = options.toPerson ?? asker;
  const agent = options.agent ?? "alphaino";
  return asks({
    key: options.key ?? `send:${digest(words + JSON.stringify(about))}`,
    asker,
    words,
    names: [],
    to: [{ agent: { person: toPerson, agent }, wish: null }],
    about,
    answer: "reply",
  })[0]!;
}
