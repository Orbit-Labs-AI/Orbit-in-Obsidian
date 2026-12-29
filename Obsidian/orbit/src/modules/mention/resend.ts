import { commentOf, createComment, said } from "../../contracts/comment.ts";
import { ensureFile } from "../../contracts/document.ts";
import { GITHUB_LOGIN, personOfLogin } from "../../contracts/identity.ts";
import { resendMentions, resendRefusals, type MentionReads } from "../../contracts/mention.ts";
import { Refusal, type Context, type Of, type Reach } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import type { YamlMap } from "../../shared/markdown/yaml.ts";
import { propertiesOf } from "./called.ts";
import { audience, type Team } from "./team.ts";

const refuse = (code: keyof typeof resendRefusals): never => { throw new Refusal(code, resendRefusals[code]); };

export function mayResend(mine: readonly string[], fields: YamlMap | null, maintains: boolean): boolean {
  if (maintains) return true;
  if (!fields) return false;
  const login = (value: unknown) => typeof value === "string" ? value.trim().replace(/^@/, "").toLowerCase() : "";
  const matches = (value: unknown): boolean => {
    const id = login(value);
    return GITHUB_LOGIN.test(id) && id !== "agent" && (mine.includes(id) || mine.includes(personOfLogin(id)));
  };
  const owner = Object.hasOwn(fields, "Owner") ? fields.Owner : fields.orbit_owner;
  const authors = Object.hasOwn(fields, "Author") ? fields.Author : typeof fields.orbit_author === "string" ? fields.orbit_author : [];
  const more = fields.orbit_notify_senders;
  return matches(owner) || (Array.isArray(authors) ? authors : [authors]).some(matches)
    || (Array.isArray(more) ? more : [more]).some(value => login(value) === "all" || matches(value));
}

type Resend = Reach<Of<typeof resendMentions.input>, Of<typeof resendMentions.output>, never>;

export function resend(context: Context, team: Team | undefined, reads: MentionReads): Resend {
  return {
    async run({ path, file, seenVersion }, turn) {
      if (!team || !context.me || turn.by.person !== context.me) return refuse("other-person");
      if ((!path && !file) || path && file) return refuse("changed");
      const register = team.register.peek(), notes = team.notes.peek(), members = team.members.peek();
      if (!register || !notes || !members) return refuse("not-allowed");
      const state = file && register.about(file, turn);
      const at = path ?? (state && state.is === "here" ? state.path : null);
      if (!at || !at.toLowerCase().endsWith(".md")) return refuse("changed");
      const editable = () => team.access.peek()?.may({ does: "edit", path: at }, turn.by).yes
        && team.register.peek() === register && register.privacy(at, turn) === "shared";
      if (!editable()) return refuse("not-allowed");
      const stamp = notes.of(at), page = await notes.read({ file: file ?? at }, turn);
      if (page.path !== at || seenVersion !== undefined && seenVersion !== page.version) return refuse("changed");
      const properties = propertiesOf(parse(page.text));
      const permitted = () => editable() && mayResend([context.me, ...team.identity.peek()?.mine() ?? []], properties, context.role() === "maintainer");
      if (!permitted()) return refuse("not-allowed");
      const people = audience(reads.called("", page.text, context.me), members).filter(member => !member.me && member.key !== context.me);
      if (!people.length) return refuse("nobody");
      const told = people.map(({ key }) => ({ to: "person" as const, person: key }));
      let text = "";
      const names = told.map(target => {
        if (text) text += " ";
        const from = text.length;
        text += reads.written(target);
        return { from, to: text.length, target };
      });
      if (!said.check({ text, names }).ok) return refuse("too-many");
      const key = file ?? register.keyOf(at, turn) ?? (await turn.call(ensureFile, { path: at })).out.file;
      if (team.notes.peek() !== notes || stamp !== notes.of(at) || team.members.peek() !== members) return refuse("changed");
      if (!permitted()) return refuse("not-allowed");
      const { out } = await turn.call(createComment, { on: { item: key }, text, names, comment: commentOf(turn.key) }, { key: turn.key + "/comment" });
      return { told, comment: out.comment };
    },
  };
}
