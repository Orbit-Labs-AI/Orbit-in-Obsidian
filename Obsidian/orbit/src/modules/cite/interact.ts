import { addCitation, citeDialog, referenceDialog, references, updateCitation } from "../../contracts/cite.ts";
import type { NoteMark, NoteMarksCode, TriggerCode } from "../../contracts/editor.ts";
import { Refusal, type Context, type Key, type Speaker, type Stay } from "../../kernel/index.ts";
import type { Screens } from "../../ui/index.ts";
import { question } from "./ask.ts";
import { byLabel, find, live, type Ref } from "./records.ts";
import { entry, read, type Library } from "./text.ts";
import type { Writing } from "./note.ts";

export function pasteText(text:string) {
  const q=question(text);
  return !!q && q.key!=="title" || /^\s*@\w+\s*[{(]/.test(text);
}
export function signs(text:string,rows:Library,language:"zh"|"en"):NoteMark[] {
  const marks:NoteMark[]=[];
  for(const {label,from,to,inline} of read(text).marks) {
    const work=!inline&&rows.get(label);
    if (!work) continue;
    const warning=work.notice==="retracted"?["已撤稿","Retracted"]:work.notice?["出版方有提示","Publisher notice"]:!work.confirmed?["待核实","Not confirmed"]:null;
    const message=warning?.[language==="zh"?0:1];
    marks.push({id:label+":"+from,from,to,kind:"inline",tone:work.notice?"warn":"muted",title:(message?message+" · ":"")+entry(work,"plain"),
      ...work.notice?{label:"! "+message}:!work.confirmed?{className:"orbit-cite-unconfirmed"}:{},data:label});
  }
  return marks;
}
type Selection={path:string;instead?:string;from?:number;footnote?:string};
export async function insert(ui:Screens,writing:Writing,by:Speaker,reference:Key<"reference">,selected:Selection) {
  const {path:file,instead,footnote}=selected;
  const {version:since,text}=await writing.notes().read({file},by);
  if (footnote) return by.call(updateCitation,{file,since,reference,footnote});
  const caret=ui.notes.caret?.(file);
  const offset=selected.from??(caret==null?undefined:caret-(instead?.length??0));
  if(offset===undefined||offset<0||offset>text.length || instead && !text.startsWith(instead,offset)) throw new Refusal("changed",addCitation.refuses!.changed!);
  return by.call(addCitation,{file,since,references:[reference],offset,at:"cursor",...instead?{instead}:{}});
}
type Pick={title:string;ref?:Ref;foot?:string};
export function interact(context:Context,ui:Screens|undefined,writing:Writing) {
  let person:Stay|undefined;
  const owner=(screen:Screens)=>person??=screen.stay(context.signal);
  const report=(e:unknown)=>ui?.host.report(e,ui.here);
  const trigger=(prefix:string):TriggerCode<Pick>=>({
    find({query,note}) {
      if (!ui || !note) return [];
      const items:Pick[]=[];
      if(prefix==="[^") {
        for(const ref of find([...writing.works(note,owner(ui)).values()],query,15)) items.push({title:ref.title+" · "+ref.label,ref});
        if (!query) items.push({title:context.say({zh:"新建脚注",en:"New footnote"}),foot:""});
      }
      if(prefix!="/" || /^(cite|reference|文献|引用)?/i.test(query)) items.push({title:context.say(citeDialog.name)});
      if(prefix==="/") return items;
      return ui.notes.text(note).then(md=>{
        if(md) for(const [foot,d] of read(md).entries) if(foot.includes(query)&&!items.some(i=>i.ref?.label===foot)) items.push({title:foot+" · "+d.body.slice(0,80),foot});
        return items;
      });
    },
    show(item,row){row.textContent=item.title;},
    text(item,{query}) {return item.foot!==undefined?"[^"+item.foot+"]":prefix+query;},
    chosen(item,{asking:{query,note},at}) {
      if(!ui || item.foot!==undefined) return;
      const instead=prefix+query;
      if (item.ref) void insert(ui,writing,owner(ui),item.ref.key,{path:note,from:at,instead}).catch(report);
      else void ui.open(citeDialog,{path:note,instead,text:prefix==="/"? "":query}).catch(report);
    }
  });
  const markers:NoteMarksCode={
    watch(host) {
      const draw=()=>{
        if(!ui) return;
        const text=host.slice(0,host.length);
        host.set(text.includes("[^")?signs(text,writing.works(host.note,owner(ui)),ui.host.language.peek()):[],host.version);
      };
      const stop=host.onChange(draw),off=context.live(references,{},draw);
      draw();
      return ()=>{stop();off();};
    },
    onClick({mark,note}) {
      if(ui && typeof mark.data==="string") {
        const ref=writing.works(note,owner(ui)).get(mark.data);
        if(ref) void ui.open(referenceDialog,{reference:ref.key}).catch(report);
      }
    }
  };
  if(ui && "pasting" in ui && typeof ui.pasting==="function") context.defer(ui.pasting({
    offers({text,path}:{text:string;path:string|null}) {
      return !path || !pasteText(text)?[]:[{id:"cite.paste",label:["引用这条文献","Cite this work"],icon:"quote",order:4,
        onPress(at:{path:string|null;text:string;from:number}) {
          if(at.path && pasteText(at.text)) return ui.open(citeDialog,{path:at.path,text:at.text,instead:at.text,from:at.from});
        }}];
    }
  }));
  return {"cite.typing":trigger("[^") as TriggerCode,"cite.insert":trigger("/") as TriggerCode,"cite.marks":markers};
}
