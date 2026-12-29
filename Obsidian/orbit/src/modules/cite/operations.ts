import { askRegisters, checkReferences, createReference, exportReferences, listCitations, referenceFiles, zoteroSetting, type Candidate } from "../../contracts/cite.ts";
import { net, web } from "../../contracts/services.ts";
import { digest, files, Refusal, type Caller, type Context, type Eye, type Words } from "../../kernel/index.ts";
import { guidance, lookup, question, requests, sure, zotero, type Answer } from "./ask.ts";
import { parseFile, serialize } from "./files.ts";
import type { Writing } from "./note.ts";
import { find, info, live, summary, type Library, type Ops, type Pending, type Ref } from "./records.ts";
import { ids, same } from "./text.ts";

const unavailable={zh:"未收到有效答复，请稍后重试。",en:"No valid reply. Try again later."};
const bad={zh:"请只输入文献编号或标题。",en:"Enter just a work’s identifier or title."};
function offline():never { throw new Refusal("off",checkReferences.refuses!.off!); }
const failed=(reason:"ending"|"none"|"exists"|"no-note"):never=>{throw new Refusal(reason,exportReferences.refuses![reason]!);};
type User=Eye & Caller;
export function external(context:Context,pending:Pending,lib:Library,notes:Writing) {
  const local=zotero(context.now), ask=requests(context.now);
  function manual(turn:User) {
    const via=context.look(turn).requested;
    if(turn.by.agent || !(via==="window"||via==="note")) offline();
  }
  const client=(turn:User)=>{
    manual(turn);
    if(!context.setting(askRegisters)) offline();
    return ask(context.use(web,turn),turn.signal);
  };
  const search=(turn:User,text:string)=>{
    manual(turn);
    if(!context.setting(zoteroSetting)) offline();
    const port=context.use(net,turn);
    return local(text,request=>port.open(request,turn.signal));
  };
  function remember(value:Answer,turn:User,mine:boolean,checked?:Ref) {
    const id="cite:"+digest(JSON.stringify([value,mine,checked?.key,checked?.$.revision,turn.by.person]));
    if(pending.size>=200) pending.delete(pending.keys().next().value!);
    pending.set(id,{...value,person:turn.by.person,mine,...checked?{checked}:{}});
    return id;
  }
  const operations:Pick<Ops,"checkZotero"|"checkReferences"|"listCandidates"|"exportReferences">={
    checkZotero:{async run(_,turn) { return {state:(await search(turn,"")).state}; }},
    listCandidates:{async run({text,from},turn) {
      manual(turn);
      const q=question(text), rows=live(turn),candidates:Candidate[]=[],silent:{who:string;says:string}[]=[];
      const tell=(who:string,message:Words)=>{if(silent.length<10)silent.push({who,says:context.say(message)});};
      function add(a:Answer,mine=false) {
        if(candidates.length>=50 || !createReference.input.check(info(a)).ok) return;
        const kept=rows.find(row=>row.$.private===mine && same(row,a)==="same")?.key??null;
        const id=remember(a,turn,mine);
        candidates.push({...summary({...a,label:""}),state:a.notice??(a.sure&&a.origin==="register"?"confirmed":"unconfirmed"),id,origin:a.origin,register:a.register,kept,sure:a.sure});
      }
      const want=(source:"files"|"zotero"|"registers")=>!from || from.includes(source);
      if(want("files") && context.setting(referenceFiles).length) {
        for(const path of context.setting(referenceFiles)) {
          if(!/\.(?:bib|json)$/i.test(path)) continue;
          const mine=lib.privacy(path,turn)!=="shared";
          if (mine&&!turn.readPrivate()) continue;
          try {
            const raw=await lib.readVisible(path,turn);
            if(raw===undefined) continue;
            const data=parseFile(raw);
            if (!mine && lib.privacy(path,turn)!=="shared") continue;
            for(const row of find(data.rows.map((r,i)=>({...r,label:String(i)})),q?.value??text,30)) {
              add({...info(row),origin:"file",register:/\.bib$/i.test(path)?"BibTeX":"CSL JSON",sure:!!q && ids(row).includes(q.key+":"+q.value)},mine);
            }
            if (data.errors.length) tell("BibTeX",{en:"Skipped: "+data.errors.join(", ").slice(0,350),zh:"已跳过："+data.errors.join("、").slice(0,350)});
          } catch { tell("BibTeX",unavailable); }
        }
      }
      if(q && want("zotero") && context.setting(zoteroSetting) && context.has(net)) {
        const reply=await search(turn,text);
        if(reply.state!=="ready") tell("Zotero",guidance[reply.state]);
        for(const a of reply.rows) add(a);
      }
      if(want("registers") && context.setting(askRegisters)) {
        if(!q) tell("DOI",bad);
        else {
          const load=client(turn);
          try { for(const a of await lookup(text,load)) add(a); }
          catch { turn.signal.throwIfAborted();tell("DOI",unavailable); }
        }
      } else if(from?.length===1 && from[0]==="registers") offline();
      return {candidates,silent};
    }},
    checkReferences:{async run(input,turn) {
      const load=client(turn), checked:{reference:Ref["key"];state:Candidate["state"];published?:string}[]=[],silent:{who:string;says:string}[]=[];
      for(const key of input.references) {
        const r=lib.requireRef(turn,key);
        const query=r.doi??(r.arxiv?"arxiv:"+r.arxiv:r.pmid?"pmid:"+r.pmid:r.isbn?"isbn:"+r.isbn:r.title);
        if (!question(query)) {silent.push({who:r.label.slice(0,60),says:context.say(bad)});continue;}
        let answer:Answer|undefined;
        try { answer=(await lookup(query,load)).find(a=>sure(info(r),a)); }
        catch { turn.signal.throwIfAborted(); }
        if(!answer) {silent.push({who:r.label.slice(0,60),says:context.say(unavailable)});continue;}
        const id=remember({...answer,sure:true},turn,r.$.private,r);
        await turn.call(createReference,{id},{expect:r.$.revision});
        checked.push({reference:key,state:answer.notice??"confirmed",...answer.published?{published:answer.published}:{}});
      }
      return {checked,silent:silent.slice(0,10)};
    }},
    exportReferences:{async run({path,of,replace},turn) {
      if(!/\.(bib|json)$/i.test(path)||/(^|[\\/])\.|[\\:\p{Cc}]/u.test(path)) failed("ending");
      if(lib.privacy(path,turn)!=="shared") failed("no-note");
      let rows=live(turn,true);
      if(of && "file" in of) {
        const note=await notes.notes().read({file:of.file},turn);
        if(lib.privacy(note.path,turn)!=="shared") failed("no-note");
        const keys=new Set((await turn.call(listCitations,{file:of.file})).out.citations.map(c=>c.reference));
        rows=rows.filter(r=>keys.has(r.key));
      } else if (of) rows=rows.filter(r=>of.references.includes(r.key));
      if(!rows.length) failed("none");
      const vault=context.use(files,turn);
      const seen=replace && vault.get(path)?await lib.readVisible(path,turn):null;
      const allowed=turn.may(exportReferences,{path,...of && {of},replace:seen!==null},"permission");
      if(!allowed.yes) throw new Refusal(allowed.code,allowed.says);
      if (seen===undefined || lib.privacy(path,turn)!=="shared" || !await vault.write(path,seen,serialize(rows.map(info),/\.bib$/i.test(path)))) failed("exists");
      return {path,count:rows.length};
    }}
  };
  return operations;
}
