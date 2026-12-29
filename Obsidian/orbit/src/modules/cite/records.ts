import { createReference, deleteReference, factNames, references, styleSetting, updateReference, type citeModule, type ReferenceFacts } from "../../contracts/cite.ts";
import { fileRegister, type FileKey, type FileRegister } from "../../contracts/document.ts";
import { digest, files, filesChanged, Refusal, type Context, type Files, type Implementation, type Key, type Look, type Patch, type Rec, type Values } from "../../kernel/index.ts";
import { createMatchIndex } from "../../shared/match/index.ts";
import { compact } from "./files.ts";
import { authors, entry, folded, ids, labels, legal, pickLabel, read, same, yearTitle, type Work } from "./text.ts";
import type { Answer } from "./ask.ts";

export type Ref=Rec<typeof references>;
export type Ops=Implementation<typeof citeModule>["operations"];
export type Seen=Map<string,Map<string,number>>;
export type Pending=Map<string,Answer & {mine:boolean;person:string;checked?:Ref}>;
export const live=(eye:Look,shared=false)=>[...eye.all(references,shared?"shared":undefined)].filter(r=>!r.into);
export function byLabel<T extends Work>(rows:readonly T[]) {
  const found=new Map<string,T>();
  for (const r of rows) for (const label of [r.label,...r.also??[]]) found.set(label,r);
  return found;
}
export const info=(r:Partial<Values<typeof references>>):ReferenceFacts=>Object.fromEntries(factNames.filter(k=>r[k]!=null).map(k=>[k,r[k]])) as ReferenceFacts;
export function identity(r:Work, mine:boolean):Key<"reference"> {
  return `reference:${digest((mine?"private:":"shared:")+(ids(r)[0]??yearTitle(r)+":"+folded(authors(r,"plain",r.authors.slice(0,1)))))}`;
}
export const status=(r:Work):import("../../contracts/cite.ts").ReferenceRow["state"]=>r.notice??(r.unreachable?"unreachable":r.confirmed?"confirmed":"unconfirmed");
export const summary=(r:Work)=>compact({kind:r.kind,title:r.title,issued:r.issued!,container:r.container!,authors:authors(r).slice(0,300),state:status(r)});
export function find<T extends Work>(rows:readonly T[],words="",limit=rows.length) {
  if (!words.trim()) return rows.slice(0,limit);
  return createMatchIndex(rows.map((r,i)=>({id:String(i),name:r.title,altName:[r.label,...r.also??[],authors(r),r.issued,...ids(r)].join(" "),data:r}))).search(words,{limit}).map(h=>h.entry.data!);
}
export function locations(seen:Seen,work:Work,visible:(path:string)=>boolean) {
  const notes:{path:string;times:number}[]=[];
  for(const [path,count] of seen) {
    const times=[work.label,...work.also??[]].reduce((sum,label)=>sum+(count.get(label)??0),0);
    if(times && visible(path)) notes.push({path,times});
  }
  return notes;
}
const unique=<T>(...parts:(readonly T[]|null|undefined)[])=>[...new Set(parts.flatMap(a=>a??[]))];
function missing(row:Ref,r:ReferenceFacts) {
  return Object.fromEntries(factNames.filter(k=>r[k]!=null && (!row[k] || Array.isArray(row[k])&&!row[k].length)).map(k=>[k,r[k]]));
}
const changedKeys=["title","authors","issued","doi","arxiv","isbn","pmid"] as const;
export function corrections(r:Work,set:Patch<typeof references>):Patch<typeof references> {
  const changed=changedKeys.some(k=>k in set && JSON.stringify(r[k])!==JSON.stringify(set[k]));
  const next={...r,...set} as Work;
  return {...set,...changed?{confirmed:null}:{},...set.label && set.label!==r.label?{also:unique([r.label],r.also).filter(x=>x!==set.label)}:{},made:unique(labels(next),r.made).slice(0,400)};
}
function requireRef(eye:Look,key:Key<"reference">) {
  const r=eye.get(references,key);
  if (!r||r.into) throw new Refusal("no-reference",updateReference.refuses!["no-reference"]!);
  return r;
}
export async function readForCite(source:Pick<Files,"read"|"get">,path:string,scope:()=> "private"|"shared"|"unknown") {
  const before=scope(), info=source.get(path);
  if(before==="unknown" || !info || info.folder || info.path!==path || !/\.(md|bib|json)$/i.test(path)) return;
  const data=await source.read(path);
  if(scope()===before && source.get(path)?.changed===info.changed) return data;
}
export function library(context:Context,pending:Pending) {
  let register:FileRegister|undefined, epoch=0;
  const seen:Seen=new Map(),vault=context.has(files)?context.use(files):undefined;
  context.defer(context.items(fileRegister,items=>{register=items.find(i=>i.module==="document")?.code;}));
  context.hear(filesChanged,changes=>{
    epoch++;
    for(const {path} of changes.files) seen.delete(path);
    for(const {from,to} of changes.moved) { seen.delete(from);seen.delete(to); }
  });
  function privacy(path:string,eye:Look) {
    if(path.startsWith("file:")) {
      const item=register?.about(path as FileKey,eye);
      if(item?.is!=="here") return "unknown";
      path=item.path;
    }
    return register?.privacy(path,eye)??"unknown";
  }
  const visible=(eye:Look,path:string)=>{
    const scope=privacy(path,eye);
    return scope==="shared"||scope==="private"&&eye.readPrivate();
  };
  function readVisible(path:string,eye:Look) {
    if (vault) return readForCite(vault,path,()=>visible(eye,path)?privacy(path,eye):"unknown");
  }
  async function index(eye:Look) {
    if(!vault) return;
    let i=0;
    for(const {path,folder} of vault.all()) {
      if (++i%64===0) await context.work.breathe();
      if (folder || !/\.md$/i.test(path) || seen.has(path) || !visible(eye,path)) continue;
      const at=epoch, data=await readVisible(path,eye);
      if (data===undefined || at!==epoch) continue;
      const counts=new Map<string,number>();
      if (data.includes("[^")) for(const mark of read(data).marks) if(!mark.inline) counts.set(mark.label,(counts.get(mark.label)??0)+1);
      seen.set(path,counts);
    }
  }
  const notes=(r:Work,eye:Look)=>locations(seen,r,path=>visible(eye,path));
  const operations:Pick<Ops,"createReference"|"updateReference"|"getReference"|"listReferences"|"deleteReference"|"mergeReferences">={
    async listReferences({words,kind,only,limit=50,after},eye) {
      await index(eye);
      const rows=live(eye), previous=new Map<string,Ref>(), doubles=new Set<Ref>();
      if (only==="double") for (const r of rows) for (const id of [yearTitle(r),...ids(r)]) {
        const other=previous.get(id);
        if (other) {doubles.add(r); doubles.add(other);}
        previous.set(id,r);
      }
      const result=find(rows.filter(r=>(!kind || kind===r.kind) && (!only || (only==="double"?doubles.has(r):only==="unconfirmed"?!r.confirmed:only==="warned"?!!r.notice:!notes(r,eye).length))),words);
      const start=after?result.findIndex(r=>r.key===after)+1:0;
      const page=result.slice(start,start+limit);
      return {references:page.map(r=>({...summary(r),label:r.label,reference:r.key,cited:notes(r,eye).length})),all:result.length,next:start+limit<result.length?page.at(-1)!.key:null};
    },
    async getReference(input,eye) {
      await index(eye);
      const r="reference" in input?requireRef(eye,input.reference):byLabel(live(eye)).get(input.label);
      if(!r) throw new Refusal("no-reference",updateReference.refuses!["no-reference"]!);
      return {...info(r),reference:r.key,label:r.label,also:r.also??[],origin:r.origin,...compact({register:r.register!,noticeLink:r.noticeLink!,published:r.published!}),
        confirmed:r.confirmed,state:status(r),files:r.files??[],entry:entry(r,input.style??context.setting(styleSetting)),notes:notes(r,eye).slice(0,200)};
    },
    createReference(tx,input) {
      const saved="id" in input?pending.get(input.id):undefined;
      if("id" in input && (!saved || saved.person!==tx.by.person || tx.by.agent)) throw new Refusal("look-up",createReference.refuses!["look-up"]!);
      const data=info(saved??input as ReferenceFacts);
      if (!data.title.trim()) throw new Refusal("untitled",createReference.refuses!.untitled!);
      const scope=input.note?privacy(input.note,tx.visible):"shared";
      const mine=!!saved?.mine || scope==="private";
      if (scope==="unknown" || mine&&!tx.visible.readPrivate()) throw new Refusal("no-note",createReference.refuses!["no-note"]!);
      const rows=live(tx.visible,!mine).filter(r=>r.$.private===mine);
      const key=identity({...data,label:""},mine);
      const row=saved?.checked?requireRef(tx.visible,saved.checked.key):rows.find(r=>r.key===key||same(r,data)==="same");
      if(saved?.checked && row?.$.revision!==saved.checked.$.revision) throw new Refusal("changed","Reference changed");
      const checked=saved?.sure && saved.origin==="register"?{confirmed:tx.now,notice:saved.notice??null,noticeLink:saved.noticeLink??null,published:saved.published??null}:{};
      if (row) {
        const extra=missing(row,data);
        tx.change(references,row.key,{...corrections(row,extra),...checked});
        return {reference:row.key,label:row.label,was:true};
      }
      const used=byLabel(rows),label=input.label??pickLabel(data,new Set(used.keys()));
      if (!legal(label)||used.has(label)) throw new Refusal("label",createReference.refuses!.label!);
      tx.create(references,{...data,origin:saved?.origin??"person",register:saved?.register??null,zotero:saved?.zotero??null,label,made:labels(data),...checked},{key,private:mine});
      return {reference:key,label,was:false};
    },
    updateReference(tx,{reference,set}) {
      const r=requireRef(tx.visible,reference),label=set.label??r.label;
      if (!legal(label) || live(tx.visible,!r.$.private).some(o=>o.key!==reference && (o.label===label || o.also?.includes(label)))) throw new Refusal("label",updateReference.refuses!.label!);
      if(!(set.title??r.title).trim()) throw new Refusal("untitled",updateReference.refuses!.untitled!);
      if (set.files?.some(k=>!r.$.private && privacy(k,tx.visible)!=="shared")) throw new Refusal("no-reference",updateReference.refuses!["no-reference"]!);
      tx.change(references,reference,corrections(r,set));
      return {reference,label,notes:notes(r,tx.visible).length};
    },
    deleteReference:{
      look:async(_,eye)=>index(eye),
      do(tx,{reference,cited}) {
        const r=requireRef(tx.visible,reference);
        if(!cited && notes(r,tx.visible).length) throw new Refusal("cited",deleteReference.refuses!.cited!);
        tx.delete(references,reference);
      }
    },
    mergeReferences(tx,{keep,drop}) {
      const a=requireRef(tx.visible,keep),b=requireRef(tx.visible,drop);
      if(keep===drop||a.$.private!==b.$.private) throw new Refusal("same","Choose two different references in the same library.");
      const set=corrections(a,missing(a,info(b)));
      tx.change(references,keep,{...set,also:unique(a.also,[b.label],b.also),files:unique(a.files,b.files),made:unique(set.made,b.made).slice(0,400),notice:a.notice??b.notice,noticeLink:a.noticeLink??b.noticeLink});
      tx.change(references,drop,{into:keep});
      return {reference:keep,label:a.label};
    }
  };
  return {operations,privacy,requireRef,readVisible};
}
export type Library=ReturnType<typeof library>;
