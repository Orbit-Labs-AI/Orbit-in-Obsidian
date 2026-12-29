import { createElement } from "preact";
import { state, type Example } from "../../../../src/ui/component.ts";
import { Answers, type Answer } from "../../../../src/ui/parts/answers/answers.ts";
import { counted, type Words } from "../../../../src/ui/words.ts";

const votes = (n: number): Words => counted(n, "票", "vote", "votes");
const name = (words: string): Words => [words, words];
const tally = (names: readonly Words[], of: number) => ({ count: votes(names.length), share: names.length / of, names });
const lin = name("林澈"), shen = name("沈以宁"), marta = name("Marta Okafor"), jonas = name("Jonas Weber"), me: Words = ["我", "You"];
const paper: Words = ["用哪种纸", "Which paper"], light: Words = ["120 g 轻型纸", "120 g lightweight paper"], matte: Words = ["140 g 哑粉纸", "140 g matte coated paper"], plates: Words = ["只有 24 页彩插用 128 g 铜版纸，其余用轻型纸", "128 g coated paper for the 24 plates only, lightweight paper for the rest"];

const one = state<readonly string[]>(["matte"]), some = state<readonly string[]>(["cover", "plates"]), blind = state<readonly string[]>([]), broken = state<readonly string[]>([]), far = state<readonly string[]>(["b"]);
const choose = (chosen: typeof one) => (id: string) => { chosen.value = chosen.value.includes(id) ? [] : [id]; };
const toggle = (id: string) => { some.value = some.value.includes(id) ? some.value.filter(other => other !== id) : [...some.value, id]; };

const crowd = ["欧阳若曦", "Maximiliane Hohenstein-Brückner", "林澈", "沈以宁", "Marta Okafor", "Jonas Weber", "阿依古丽·买买提", "Bartholomew Featherstonehaugh", "陈思源", "Wei Ning", "司徒文远", "Aleksandra Wojciechowska"].map(name);
const three: Words = ["先印一百本校样，由三位审稿人各自核对彩插的颜色和页码，确认无误后再把余下的两千九百本交给同一家印厂，用同一批纸印完", "Print a hundred copies as proofs first, let the three reviewers check the colours and page numbers of the plates each on their own, and only then have the same printer do the other two thousand nine hundred on the same batch of paper"];
const long: readonly Answer[] = ["a", "b", "c", "d", "e", "f", "g", "h"].map((id, at) => ({ id, words: at % 3 === 1 ? light : three, tally: tally(at === 0 ? crowd.slice(0, 7) : at === 1 ? [me] : at === 2 ? crowd.slice(7, 9) : [], 12) }));

export const examples: readonly Example[] = [
  { name: ["投票中：我选了哑粉纸，再按一次就收回", "While people vote: I chose the matte paper, and a second press takes it back"], shows: ["one"], draw: () => createElement(Answers, { label: paper, chosen: one.value, onPick: choose(one), answers: [
    { id: "light", words: light, points: [{ side: "for", words: ["便宜两成", "A fifth cheaper"] }, { side: "against", words: ["图会透到背面", "Pictures show through"] }], tally: tally([marta], 3) }, { id: "matte", words: matte, tally: tally([shen, me], 3) }, { id: "plates", words: plates, tally: tally([], 3) },
  ] }) },
  { name: ["哪些部分用哑粉纸：可以选几个", "Which parts use matte paper: several can be chosen"], shows: ["several"], draw: () => createElement(Answers, { label: ["哪些部分", "Which parts"], several: true, chosen: some.value, onPick: toggle, answers: [
    { id: "cover", words: ["封面", "Cover"], tally: tally([marta, me], 2) }, { id: "text", words: ["正文", "Text pages"], tally: tally([marta], 2) }, { id: "plates", words: ["彩插", "Plates"], tally: tally([me], 2) },
  ] }) },
  { name: ["已经决定，只显示", "Decided, only shown"], shows: ["shown"], draw: () => createElement(Answers, { label: paper, chosen: ["matte"], answers: [
    { id: "matte", words: matte, won: true, tally: tally([shen, lin, me], 4) }, { id: "light", words: light, tally: tally([marta], 4) }, { id: "plates", words: plates, tally: tally([], 4) },
  ] }) },
  { name: ["结果公布以前，什么也不透露", "Before the result may be seen nothing gives it away"], shows: ["hidden"], draw: () => createElement(Answers, { label: paper, chosen: blind.value, onPick: choose(blind), answers: [
    { id: "light", words: light }, { id: "matte", words: matte }, { id: "plates", words: plates },
  ] }) },
  { name: ["平票：只能在票数相同的两个里选", "A tie: only the two that are tied can be chosen"], shows: ["out"], draw: () => createElement(Answers, { label: paper, chosen: broken.value, onPick: choose(broken), answers: [
    { id: "light", words: light, tally: tally([marta, jonas], 4) }, { id: "matte", words: matte, tally: tally([shen, lin], 4) }, { id: "plates", words: plates, out: true, tally: tally([], 4) },
  ] }) },
  { name: ["八个很长的选项，十二个人投票", "Eight long answers and twelve voters"], shows: ["long"], draw: () => createElement(Answers, { label: ["怎样付印", "How to print"], chosen: far.value, onPick: choose(far), answers: long }) },
];
