import * as c from "../../contracts/cite.ts";
import { ensureFile } from "../../contracts/document.ts";
import { undo, type Context, type Draw, type Key, type Of } from "../../kernel/index.ts";
import { ActionRow, Advanced, AlertBar, asWritten, Button, Disclosure, EmptyState, fill, FilterChip, find as findOnPage, h, list, mount, Page, pair, PlainField, popover, PropertyList, screens, sentence, SettingIntro, SettingSheet, state, table, WritingField, toast, Toolbar,
  type Entries, type Fact, type From, type Property, type State, type Tool, type Words } from "../../ui/index.ts";
import { parseFile } from "./files.ts";
import { insert } from "./interact.ts";
import { find, info, live, status, type Ref } from "./records.ts";
import { address, authors, doi, entry, read, same } from "./text.ts";
import type { Writing } from "./note.ts";

const add:Words=["添加文献","Add reference"],save:Words=["保存","Save"],search:Words=["标题、作者或编号","Title, author or identifier"],findLabel:Words=["查找","Search"];
const factLabel:Record<keyof typeof c.referenceFacts,Words>={
  kind:["类型","Type"],title:["标题","Title"],authors:["作者","Authors"],issued:["出版日期","Published"],container:["出处","Published in"],
  editors:["编者","Editors"],publisher:["出版者","Publisher"],place:["出版地","Place"],volume:["卷","Volume"],issue:["期","Issue"],pages:["页码","Pages"],
  edition:["版次","Edition"],version:["版本","Version"],doi:["DOI","DOI"],arxiv:["arXiv","arXiv"],pmid:["PubMed","PubMed"],isbn:["ISBN","ISBN"],
  url:["网址","Web address"],language:["语言","Language"],seen:["访问日期","Read on"],abstract:["摘要","Abstract"],more:["其他字段","Other fields"],
};
const empty:Words=["没有匹配的文献","No matching references"];
const none:Words=["还没有文献","No references yet"], noneMore:Words=["添加的文献会列在这里，可以在任何笔记中引用。","References you add are listed here, ready to cite in any note."];
const authorText=(people:readonly c.Author[]|undefined)=>people?.map(a=>a.whole || [a.family,a.given].filter(Boolean).join(", ")).join("; ")??"";
const names=(s:string)=>s.split(/[;；]/).map(s=>s.trim()).filter(Boolean).map(s=>{
  const [family,given]=s.split(/[,，]\s*/,2);
  return given?{family:family!,given}:{whole:s};
});
type Reference=Key<"reference">;
type Args=Of<typeof c.openCite.input>;
function catalog(context:Context,writing:Writing,cite:boolean):Draw {
  return (screen,stay)=>{
    const ui=context.use(screens);
    const args=screen.input as Args|undefined;
    const path=args?.path??ui.note.peek()?.path;
    const bib=args?.text?.startsWith("@")?parseFile(args.text).rows[0]:undefined;
    const kept=(screen.look??{}) as {readonly query?:unknown;readonly unconfirmed?:unknown;readonly dupes?:unknown};
    const query=state(bib?.title??args?.text??(typeof kept.query==="string"?kept.query:"")), candidates=state<readonly c.Candidate[]>([]), last=state(""),report=state("");
    const title=pair(cite?c.citeDialog.name:c.referencesView.name), needsQuery=state(false);
    const filter=state(kept.unconfirmed===true),dupes=state(kept.dupes===true),narrow=state(true),dest=state("References.bib");
    const picked=c.openReferences.input.check(screen.input);
    if(!cite && picked.ok && picked.value.reference) void ui.open(c.referenceDialog,{reference:picked.value.reference});
    async function choose(reference:Reference) {
      if(!cite) return ui.open(c.referenceDialog,{reference});
      if(!path) return;
      await insert(ui,writing,stay,reference,{...args,path});
      screen.close();
    }
    async function lookup({event}:From) {
      const text=query.peek().trim();
      if(!text) {
        query.value="";
        if(cite) screen.el.querySelector<HTMLElement>("[data-first]")?.focus();
        else findOnPage(screen.el);
        needsQuery.value=true;
        return;
      }
      const {out}=await stay.call(c.listCandidates,{text},{press:ui.pressed(event)});
      last.value=text;
      candidates.value=out.candidates;
      report.value=out.silent.map(s=>s.who+": "+s.says).join(" · ") || (out.candidates.length?"":stay.say(c.listCandidates.refuses!.nothing!));
    }
    mount(screen,stay,surface=>{
      surface.title(title);
      surface.life.on(screen.el,"focusout",()=>{needsQuery.value=false;});
      if(!cite) surface.life.effect(()=>{screen.keep?.({query:query.value,unconfirmed:filter.value,dupes:dupes.value});});
      surface.life.size(screen.el,box=>{narrow.value=box.width<510;});
      const all=surface.live<Ref>(c.references,{where:(row:Ref)=>!row.into});
      return ()=>{
        const rows=cite&&path?[...new Set(writing.works(path,stay).values())]:all.value;
        const doubles=new Set<Ref>(), seen=new Map<string,Ref>();
        for(const row of rows) {
          const key=row.title.toLowerCase()+":"+row.issued?.slice(0,4);
          if(seen.has(key)) {doubles.add(row);doubles.add(seen.get(key)!);}
          seen.set(key,row);
        }
        const local=find(rows.filter(r=>(!filter.value||!r.confirmed)&&(!dupes.value||doubles.has(r))),query.value);
        const facts:Fact<Ref>[]=[{id:"author",name:["作者","Authors"],width:160,draw:r=>authors(r)},
          {id:"year",name:["年份","Year"],width:72,end:true,draw:r=>r.issued?.slice(0,4)}];
        const entries:Entries<Ref>={
          label:title,place:"cite.references",rows:local,id:r=>r.key,name:r=>r.title,
          facts:narrow.value?facts:[...facts,{id:"status",name:["核实状态","Verification"],width:132,draw:r=>pair(c.states[status(r)])}],
          onOpen:r=>choose(r.key),empty:h(EmptyState,{reason:query.value.trim()?empty:none})
        };
        const tools:Tool[]=[{id:"lookup",label:pair(c.listCandidates.name!),icon:"globe",onPress:lookup}];
        if(!cite) tools.push({id:"export",label:pair(c.exportReferences.name!),icon:"file-output",onPress:popover({title:pair(c.exportReferences.name!),draw:close=>[
          h(PlainField,{label:["仓库中的文件","File in the vault"],kind:"path",value:dest,first:true}),
          h(ActionRow,{label:pair(c.exportReferences.name!)},h(Button,{label:["导出","Export"],tone:"main",onPress:async()=>{
            const {out}=await stay.call(c.exportReferences,{path:dest.peek()});
            close();
            toast(ui.here,{text:fill(["已导出到 {path}","Exported to {path}"],{path:out.path})});
          }})),
        ]})});
        const prompt:Words=needsQuery.value&&!query.value?["请输入标题或编号","Enter a title or identifier"]:search;
        const results=last.value===query.value.trim()?candidates.value:[];
        const addManual=()=>ui.open(c.referenceDialog,{...cite && path?{path}:{},title:query.peek()});
        const unconfirmed=rows.filter(r=>!r.confirmed).length;
        const counts=[unconfirmed>0||filter.value?h(FilterChip,{label:pair(c.states.unconfirmed),on:filter,count:unconfirmed}):null,
          doubles.size>0||dupes.value?h(FilterChip,{label:["疑似重复","Possible duplicates"],on:dupes,count:doubles.size}):null].filter(Boolean);
        const content=[
          cite&&!path?h(AlertBar,{text:["请先打开笔记。","Open a note first."],tone:"warn"}):null,
          bib && h(Button,{label:fill(["添加 BibTeX 条目：{title}","Add BibTeX entry: {title}"],{title:bib.title}),onPress:async()=>choose((await stay.call(c.createReference,{...bib,...path?{note:path}:{}})).out.reference)}),
          last.value===query.value.trim()&&report.value.trim()?h(AlertBar,{text:asWritten(report.value),tone:"warn"}):null,
          results.length?list<c.Candidate>({label:pair(c.listCandidates.name!),place:"cite.found",rows:results,id:r=>r.id,name:r=>r.title,empty,
            facts:[{id:"source",name:["来源","Source"],width:120,draw:r=>r.register},{id:"author",name:["作者","Authors"],width:160,draw:r=>r.authors}],
            onOpen:async r=>choose(r.kept??(await stay.call(c.createReference,{id:r.id,...cite&&path?{note:path}:{}})).out.reference)}):null,
          !rows.length && !cite && !query.value.trim() && !bib?h(EmptyState,{reason:none,detail:noneMore})
            :local.length || !results.length && !bib?narrow.value?list(entries):table(entries):null
        ];
        if(cite) return h(SettingSheet,{act:h(Button,{label:add,icon:"plus",onPress:addManual}),beside:h(Button,{label:pair(c.listCandidates.name!),icon:"globe",onPress:lookup})},
          h(PlainField,{label:findLabel,place:"cell",placeholder:prompt,value:query,kind:"words",icon:"search",clearable:true,first:true}),
          ...content);
        return h(Page,{title,find:{label:prompt,value:query},tools,
          act:{label:add,icon:"plus",onPress:addManual},
          ...!cite&&counts.length?{counts}:{}},
          ...content);
      };
    });
  };
}

function form(context:Context):Draw {
  return (screen,stay)=>{
    const ui=context.use(screens),args=screen.input as {reference?:Reference;title?:string;path?:string};
    const r=args?.reference?stay.get(c.references,args.reference):undefined;
    const facts=r?info(r):{title:args?.title??"",authors:[],kind:"article" as const};
    const data=new Map<keyof c.ReferenceFacts,State<string>>();
    for(const key of c.factNames) {
      const val=(facts as c.ReferenceFacts)[key];
      data.set(key,state(key==="authors"||key==="editors"?authorText(val as c.Author[]|undefined):key==="more"&&val?JSON.stringify(val):String(val??"")));
    }
    const label=state(r?.label??""),pdf=state(""),problem=state(""),title=pair(c.referenceDialog.name);
    function field(key:keyof c.ReferenceFacts):Property {
      const name=factLabel[key],about=pair(c.referenceFacts[key].says!),value=data.get(key)!;
      if(key==="kind") return {id:key,name,value:pair(c.referenceKinds[value.value as c.ReferenceKind]),change:{options:Object.entries(c.referenceKinds).map(([id,val])=>({id,label:pair(val)})),value}};
      const person=key==="authors"||key==="editors";
      return {id:key,name,value:value.value.trim()?asWritten(value.value):undefined,missing:["未填写","Not set"],change:{slip:close=>h(PlainField,{label:name,value,kind:"literal",first:true,placeholder:about,onCommit:close,
        ...person?{note:["姓, 名; 机构名称","Family, Given; Organization"] as Words}:{}})}};
    }
    async function submit() {
      const change:Record<string,unknown>={};
      for(const [key,field] of data) {
        const value=field.peek().trim(),previous=(facts as c.ReferenceFacts)[key];
        if(key==="authors"||key==="editors") {
          if(value!==authorText(previous as c.Author[]|undefined) || !r && key==="authors") change[key]=names(value);
        } else if(key==="more") {
          if(value!==(previous?JSON.stringify(previous):"")) change[key]=value?JSON.parse(value):null;
        } else if(!r && value || r && value!==String(previous??"")) change[key]=value||null;
      }
      if (label.peek() && r?.label!==label.peek()) change.label=label.peek();
      if(!r) {
        const parsed=c.createReference.input.check({...change,...args?.path?{note:args.path}:{}});
        if(!parsed.ok) throw new Error(stay.say(c.createReference.refuses!.untitled!));
        await stay.call(c.createReference,parsed.value);
      } else {
        if(pdf.peek()) {
          const {out}=await stay.call(ensureFile,{path:pdf.peek()});
          change.files=[...new Set([...r.files??[],out.file])];
        }
        const input=c.updateReference.input.check({reference:r.key,set:change});
        if(!input.ok) throw new Error(stay.say(c.updateReference.refuses!.label!));
        if(Object.keys(change).length) await stay.call(c.updateReference,input.value,{expect:r.$.revision});
      }
      screen.close();
    }
    const after=async (work:PromiseLike<{act?:string}>)=>{
      const {act}=await work;
      if(act) toast(ui.here,{text:["已更新文献","References updated"],action:{label:["撤销","Undo"],onPress:()=>ui.stay(context.signal).call(undo,{act})}});
      screen.close();
    };
    mount(screen,stay,surface=>{
      surface.title(title);
      const detail=r?surface.answer<Of<typeof c.getReference.output>>(c.getReference,{reference:r.key}):null;
      return ()=>{
        const acts:Tool[]=[];
        const link=r?.doi?"https://doi.org/"+doi(r.doi):address(r?.url);
        if(r) {
          if(link) acts.push({id:"open",label:["打开原文","Open source"],icon:"external-link",onPress:()=>ui.here.win.peek().open(link,"_blank","noopener,noreferrer")});
          acts.push({id:"copy",label:pair(c.copyReference.name!),icon:"copy",onPress:({event})=>stay.call(c.copyReference,{reference:r.key},{press:ui.pressed(event)})},
            {id:"check",label:pair(c.checkReferences.name!),icon:"check-check",onPress:async({event})=>{
              const {out}=await stay.call(c.checkReferences,{references:[r.key]},{press:ui.pressed(event)});
              problem.value=out.silent[0]?.says??"";
            }});
          acts.push({id:"delete",label:pair(c.deleteReference.name!),icon:"trash-2",onPress:()=>after(stay.call(c.deleteReference,{reference:r.key},{expect:r.$.revision}))});
        }
        const basic=["kind","authors","issued","container","doi"] as const;
        const advanced=c.factNames.filter(key=>key!=="title"&&!basic.some(k=>k===key));
        const citation=r?(detail?.value.value?.entry??entry(r,stay.setting(c.styleSetting))):"";
        const notes=detail?.value.value?.notes??[];
        const duplicates=r?live(stay).filter(other=>other.key!==r.key&&other.$.private===r.$.private&&same(r,other)!=="no"):[];
        return h(SettingSheet,{act:h(Button,{label:save,tone:"main",onPress:submit})},
          r?.notice?h(AlertBar,{text:pair(c.states[r.notice]),tone:"warn"}):null,
          h(WritingField,{label:factLabel.title,value:data.get("title")!,lines:"one",first:!r}),
          citation.trim()?h(SettingIntro,{text:asWritten(citation)}):null,
          r?h(Toolbar,{label:title,actions:acts}):null,
          h(PropertyList,{label:title,properties:basic.map(field)}),
          h(Advanced,{holds:["出版信息、其他编号和附件","Publication details, other identifiers and attachments"],place:"cite.fields"},
            h(PropertyList,{label:title,properties:advanced.map(field)}),
            h(PlainField,{label:["引用写法","Citation label"],value:label}),
            r && h(PlainField,{label:["仓库中 PDF 的路径","PDF path in the vault"],value:pdf,kind:"path"})),
          !!problem.value.trim() && h(AlertBar,{text:asWritten(problem.value),tone:"warn"}),
          notes.length?list({place:"cite.where",label:["引用笔记","Cited in"],rows:notes,id:n=>n.path,name:n=>n.path,empty:null,
            facts:[{id:"count",name:["次数","Citations"],width:60,draw:n=>n.times}],
            onOpen:async n=>{const s=await ui.notes.text(n.path);const mark=s&&read(s).marks.find(m=>m.label===r?.label || r?.also?.includes(m.label));await ui.notes.show(n.path,mark||undefined);}}):null,
          r&&duplicates.length?h(Disclosure,{label:["可能重复","Possible duplicates"],place:"cite.same",
            folds:[{id:"same",says:fill(["{n} 条可能重复","{n} possible duplicates"],{n:duplicates.length}),
              draw:()=>duplicates.map(other=>{
                const name=asWritten(other.title.trim()?other.title:other.label.trim()||other.key);
                return h(ActionRow,{key:other.key,label:name,
                  end:h(Button,{
                    label:["合并到这条","Merge into this one"],
                    onPress:()=>after(stay.call(c.mergeReferences,{keep:r.key,drop:other.key},{expect:[r.$.revision,other.$.revision]})),
                  }),
                },sentence(name,{}));
              })}]}):null);
      };
    });
  };
}
export function views(context:Context,writing:Writing) {
  return {"cite.references":catalog(context,writing,false),"cite.cite":catalog(context,writing,true),"cite.reference":form(context)};
}
