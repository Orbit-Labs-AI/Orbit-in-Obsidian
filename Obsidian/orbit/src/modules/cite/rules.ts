import { citeRules, openCite, openReferences, type CiteStyle } from "../../contracts/cite.ts";
import type { NoteFinding, NoteRepair } from "../../contracts/lint.ts";
import type { Span } from "../../shared/markdown/tree.ts";
import { bibliography, entry, legal, made, type Library, type Note } from "./text.ts";

export function problems(note:Note, index:Library, style:CiteStyle, heading:string) {
  const findings:NoteFinding[]=[], used=new Set<string>(), names=new Map<string,string>();
  let last=-1, fix:NoteRepair|undefined;
  function tell(id:typeof citeRules[number]["id"], at:Span & {label:string}, tidy=false) {
    const rule=citeRules.find(r=>r.id===id)!;
    const found=index.get(at.label);
    if (tidy && !fix) fix={says:{en:"Tidy the bibliography",zh:"整理参考文献"},changes:bibliography(note,index,style,heading).changes};
    const repair:NoteRepair=tidy && fix && "changes" in fix && fix.changes.length?fix:
      found?{says:openReferences.name!,press:{by:openReferences,input:{}}}:
      {says:openCite.name!,press:{by:openCite,input:{footnote:at.label}}};
    findings.push({rule:id,from:at.from,to:at.to,says:rule.why,level:rule.level,repairs:[repair]});
  }
  for (const mark of note.marks) {
    const {label}=mark;
    if (mark.inline) { tell("cite.inline",mark);continue; }
    if (used.has(label)) continue;
    used.add(label);
    const d=note.entries.get(label),work=index.get(label);
    if (!legal(label)) tell("cite.label",mark);
    if (!d) tell("cite.no-entry",mark,!!work);
    if (!work) continue;
    if (names.has(work.label)) tell("cite.double",mark);
    names.set(work.label,label);
    if (!work.authors.length || !work.issued || work.kind==="article"&&!work.container) tell("cite.lacking",mark);
    if (work.kind==="page" && !work.seen) tell("cite.seen",mark);
    if (!work.confirmed) tell("cite.unconfirmed",mark);
    if (work.unreachable) tell("cite.unreachable",mark);
    if (work.published) tell("cite.published",mark);
    if (work.notice) tell("cite.warned",mark);
    if (d) {
      if (d.from<last || d.heading!==note.heading || !d.heading) tell("cite.order",d,true);
      if (made(d.body,work) && !d.body.startsWith(entry(work,style))) tell("cite.outdated",d,true);
      last=d.from;
    }
  }
  for (const d of note.entries.values()) if (!used.has(d.label)) tell("cite.unused",d);
  return findings;
}
