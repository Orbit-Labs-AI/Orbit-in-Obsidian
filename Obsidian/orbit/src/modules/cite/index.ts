import { checkZotero, citeDialog, citeModule, referencesView, styleSetting, zoteroState } from "../../contracts/cite.ts";
import { clipboard } from "../../contracts/services.ts";
import { implement, Refusal, type Eye, type Given, type Draw, type Json } from "../../kernel/index.ts";
import { pair, screens, toast } from "../../ui/index.ts";
import { interact } from "./interact.ts";
import { print, writing } from "./note.ts";
import { external } from "./operations.ts";
import { library, type Pending } from "./records.ts";
import { problems } from "./rules.ts";
import { entry, read } from "./text.ts";
import { views } from "./view.ts";

export default implement(citeModule,context=>{
  const ui=context.has(screens)?context.use(screens):undefined;
  const pending:Pending=new Map(),lib=library(context,pending),writer=writing(context,lib);
  async function show(which:Given<Draw,"view"|"dialog"> & {name:{en:string;zh:string}},input:Json,eye:Eye) {
    if(!ui) throw new Refusal("off",screens.missing);
    const open=()=>ui.open(which,input);
    if(!eye.by.agent) { await open();return {shown:"here" as const}; }
    toast(ui.here,{text:pair(which.name),action:{label:["打开","Open"],onPress:open},lasting:true,arrives:true});
    return {shown:"offered" as const};
  }
  return {
    operations:{
      ...lib.operations,...writer.operations,...external(context,pending,lib,writer),
      openReferences(input,eye) {
        if(input.reference) lib.requireRef(eye,input.reference);
        return show(referencesView,input,eye);
      },
      openCite:(input,eye)=>show(citeDialog,input,eye),
      copyReference:{async run({reference,style},turn) {
        const ref=lib.requireRef(turn,reference);
        await context.use(clipboard,turn).write({text:entry(ref,style??context.setting(styleSetting))});
      }}
    },
    gives:{
      ...interact(context,ui,writer),...views(context,writer),
      "cite.notes":writer.hold,
      "cite.check":{check:({text,path},eye)=>problems(read(text),writer.works(path??"",eye),writer.style(path??""),writer.heading())},
      "cite.print":(path,text)=>text.includes("[^") && lib.privacy(path,context)==="shared"?print(read(text),writer.works(path,context),writer.style(path)):text,
      "cite.zotero-state":(_,show)=>show([{
        kind:"row",id:"cite.check-zotero",name:zoteroState.name,what:checkZotero.what,
        control:{words:{zh:"检查",en:"Check"},act:{by:checkZotero,input:{},name:checkZotero.name!}}
      }])
    }
  };
});
