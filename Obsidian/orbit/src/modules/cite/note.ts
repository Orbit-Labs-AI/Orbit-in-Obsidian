import { addCitation, folderStyles, headingSetting, styleSetting, updateBibliography, updateCitation, type CiteStyle } from "../../contracts/cite.ts";
import type { ManagedNotes, ManagedReceipt, NoteChange } from "../../contracts/docmodel.ts";
import { Refusal, type Context, type Look } from "../../kernel/index.ts";
import { find, spanOf, type Place } from "../../shared/markdown/place.ts";
import type { Span } from "../../shared/markdown/tree.ts";
import { adopt, append, bibliography, entry, made, read, styles, styleAt, type Note, type Work } from "./text.ts";
import { byLabel, live, status, type Library, type Ops } from "./records.ts";

export function citations<T extends Work>(note:Note,index:ReadonlyMap<string,T>) {
  const seen=new Set<string>(), counts=new Map<string,{work:T;number:number;shown:number;times:number;label:string}>();
  let shown=0;
  for (const m of note.marks) {
    if (m.inline) { shown++;continue; }
    if (!seen.has(m.label)) { seen.add(m.label);shown++; }
    const work=index.get(m.label);
    if (!work) continue;
    const hit=counts.get(m.label);
    if (hit) hit.times++;
    else counts.set(m.label,{work,number:counts.size+1,shown,times:1,label:m.label});
  }
  return [...counts.values()];
}
export function print(note:Note,index:ReadonlyMap<string,Work>,style:CiteStyle) {
  const numbers=new Map<string,number>(),changes:NoteChange[]=[];
  for(const {label,work} of citations(note,index)) {
    const d=note.entries.get(label);
    if(!d || note.duplicates.has(label)) continue;
    const number=numbers.size+1, length=made(d.body,work);
    numbers.set(label,number);
    const body=length?entry(work,style)+d.body.slice(length):d.body;
    changes.push({from:d.from,to:d.to,insert:"["+number+"] "+body});
  }
  for (const mark of note.marks) if (!mark.inline && numbers.has(mark.label)) changes.push({...mark,insert:"["+numbers.get(mark.label)+"]"});
  let out="",pos=0;
  for(const {from,to,insert} of changes.sort((a,b)=>a.from-b.from)) {out+=note.text.slice(pos,from)+insert;pos=to;}
  return out+note.text.slice(pos);
}
function refuse(why:"words"|"here"|"changed"|"busy"|"no-reference"|"no-note"):never { throw new Refusal(why,addCitation.refuses![why]!); }
export function positions(note:Note,span:Span,after?:string,instead?:string,offset?:number) {
  const {text,tree}=note, words=instead || after;
  if (after && instead) refuse("words");
  let from=offset??span.to,to=from;
  if (words) {
    const s=text.slice(span.from,span.to);
    const at=offset===undefined?s.indexOf(words):offset-span.from;
    if(at<0 || !s.startsWith(words,at) || offset===undefined && at!==s.lastIndexOf(words)) refuse("words");
    from=at+span.from;
    to=from+words.length;
    if (!instead) from=to;
  }
  if (from<span.from || to>span.to || to>text.length) refuse("here");
  for (const b of tree.blocks()) {
    const loc=tree.locate(b);
    if (loc.from>to || loc.to<from) continue;
    if (["properties","code","formula","comment","html","footnote"].includes(b.kind)) refuse("here");
    if (tree.literals(b).some(s=>s.from<to && s.to>from)) refuse("here");
  }
  return {from,to};
}
const receipt=({path,version,saved,back}:ManagedReceipt)=>({path,version,saved,back});
export function writing(context:Context,lib:Library) {
  let held:ManagedNotes|undefined;
  const notes=()=>held??refuse("busy");
  function style(path:string) {
    const overrides:Record<string,CiteStyle>={};
    for (const rule of context.setting(folderStyles)) {
      const at=rule.lastIndexOf("="), value=styles.find(s=>s===rule.slice(at+1).trim().toLowerCase());
      if(at>0 && value) overrides[rule.slice(0,at).trim()]=value;
    }
    return styleAt(path,context.setting(styleSetting),overrides);
  }
  const heading=()=>context.setting(headingSetting);
  function works(path:string,eye:Look) {
    return byLabel(live(eye,lib.privacy(path,eye)!=="private"));
  }
  function allowed(r:Work & {readonly $:{private:boolean}},path:string,eye:Look) {
    if (r.$.private && lib.privacy(path,eye)!=="private") refuse("no-reference");
  }
  const operations:Pick<Ops,"addCitation"|"updateCitation"|"updateBibliography"|"listCitations">={
    addCitation:{async run(input,turn) {
      const {file,since,at,offset,after,instead,pages,references}=input;
      const refs=references.map(k=>lib.requireRef(turn,k));
      if (!refs.length) refuse("no-reference");
      const written=await notes().write({file,key:turn.key,undo:"own step",make(now) {
        if (now.version!==since) refuse("changed");
        for(const ref of refs) allowed(ref,now.path,turn);
        const note=read(now.text);
        let span:Span={from:0,to:now.text.length};
        if(offset===undefined) {
          const spot=find(note.tree,at as Place,true);
          if (spot.state!=="same") refuse("changed");
          span=spanOf(note.tree,spot.at);
        }
        const where=positions(note,span,after,instead,offset);
        return append(note,refs,style(now.path),heading(),where,pages);
      }},{operation:addCitation,input,turn});
      return {...receipt(written),labels:refs.map(r=>r.label)};
    }},
    updateCitation:{async run(input,turn) {
      const ref=lib.requireRef(turn,input.reference);
      let places=0;
      const written=await notes().write({file:input.file,key:turn.key,undo:"own step",make(now) {
        if(now.version!==input.since) refuse("changed");
        allowed(ref,now.path,turn);
        const out=adopt(read(now.text),input.footnote,ref,style(now.path),heading(),!!input.drop);
        places=out.places;
        if (!places) throw new Refusal("no-footnote",updateCitation.refuses!["no-footnote"]!);
        return out.changes;
      }},{operation:updateCitation,input,turn});
      return {...receipt(written),places,label:ref.label};
    }},
    updateBibliography:{async run(input,turn) {
      const file=input.file??input.path??refuse("no-note");
      let written=0,left:string[]=[];
      const result=await notes().write({file,key:turn.key,undo:"own step",make(now) {
        if(input.since && now.version!==input.since) refuse("changed");
        const out=bibliography(read(now.text),works(now.path,turn),input.style??style(now.path),heading(),input.anyway);
        if(!out.written && !out.left.length) throw new Refusal("none",updateBibliography.refuses!.none!);
        written=out.written;left=out.left;
        return out.changes;
      }},{operation:updateBibliography,input,turn});
      return {...receipt(result),written,left};
    }},
    listCitations:{async run({file,style:which},turn) {
      const {text,path,version}=await notes().read({file},turn),note=read(text),selected=which??style(path);
      const index=works(path,turn), cited=citations(note,index);
      const ordinary=note.marks.filter(m=>m.inline || !index.has(m.label));
      return {path,version,style:selected,citations:cited.map(({work,...c})=>({...c,reference:work.key,entry:entry(work,selected),state:status(work)})),
        notes:new Set(ordinary.map(m=>m.inline?m.from:m.label)).size};
    }}
  };
  return {operations,hold:(value:ManagedNotes)=>{held=value;},notes,style,heading,works};
}
export type Writing=ReturnType<typeof writing>;
