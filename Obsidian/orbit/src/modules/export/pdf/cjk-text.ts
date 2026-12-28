const RADICALS = "⺂乛⺃乚⺅亻⺉刂⺋㔾⺎兀⺏尣⺐尢⺒巳⺓幺⺔彑⺕彐⺖忄⺗㣺⺘扌⺙攵⺛旡⺞歺⺟母⺠民⺡氵⺢氺⺣灬⺤爫⺥爫⺦丬⺨犭⺩王⺫罒⺭礻⺯糹⺰纟⺱罓⺲罒⺴网⺸羋⺹耂⺺肀⺽臼⺾艹⺿艹⻀艹⻁虎⻂衤⻃覀⻄西⻅见⻆角⻈讠⻉贝⻋车⻌辶⻍辶⻎辶⻏阝⻐钅⻑長⻒镸⻓长⻔门⻖阝⻘青⻙韦⻚页⻛风⻜飞⻝食⻟飠⻠饣⻢马⻣骨⻤鬼⻥鱼⻦鸟⻧卤⻨麦⻩黄⻪黾⻫斉⻬齐⻭歯⻮齿⻯竜⻰龙⻱龜⻲亀⻳龟";

function pairs(text: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const pair of text.match(/../gu) ?? []) {
    const chars = [...pair];
    if (chars[0] && chars[1]) map.set(chars[0], chars[1]);
  }
  return map;
}

const IDEOGRAPH = pairs(RADICALS);

const DRAWN_OTHERWISE: readonly (readonly [RegExp, Map<string, string>])[] = [
  [/STHeiti/, "⺫目⻧鹵⻯龍⼲广⾶飘⿐鼸"],
  [/STSong(?!.*Black)/, "⼜口"],
  [/Hira(?!ginoSansGB)/, "⼾戸⿊黒"],
  [/ST(?:Libian|BaoliSC)/, "⾇舜"],
].map(([font, text]) => [font as RegExp, pairs(text as string)] as const);

function plainIn(own: Map<string, string> | undefined): (ch: string) => string {
  return ch => own?.get(ch) ?? IDEOGRAPH.get(ch) ?? (ch >= "\u2F00" && ch <= "\u2FD5" ? ch.normalize("NFKC") : ch);
}

function hex(code: number): string {
  return code.toString(16).toUpperCase().padStart(4, "0");
}

function units(value: string): string[] {
  return value.match(/.{4}/g) ?? [];
}

function plainHex(value: string, plain: (ch: string) => string): string {
  if (value.length % 4) return value;
  return units(value)
    .map(u => hex(plain(String.fromCharCode(parseInt(u, 16))).charCodeAt(0)))
    .join("");
}

function plainRange(
  line: string,
  first: string,
  last: string,
  value: string,
  plain: (ch: string) => string,
): string {
  const from = parseInt(first, 16);
  const size = parseInt(last, 16) - from + 1;
  const all = units(value);
  const tail = all.pop();
  if (!tail || !(size > 0 && size <= 256)) return line;
  const start = parseInt(tail, 16);
  const lead = all.join("");
  const values = Array.from({ length: size }, (_, i) => lead + hex(start + i));
  const mended = values.map(v => plainHex(v, plain));
  return mended.every((v, i) => v === values[i])
    ? line
    : "<" + first + "> <" + last + "> [" + mended.map(v => "<" + v + ">").join(" ") + "]";
}

export function plainIdeographs(cmap: string, font = ""): string {
  const own = DRAWN_OTHERWISE.find(([name]) => name.test(font))?.[1];
  const plain = plainIn(own);
  return cmap.replace(
    /^<([0-9A-F]+)> <([0-9A-F]+)>(?: <([0-9A-F]+)>)?(?=\s*$)/gim,
    (line, first: string, second: string, value: string | undefined) => {
      if (value === undefined) {
        const mended = plainHex(second, plain);
        return mended === second ? line : "<" + first + "> <" + mended + ">";
      }
      return value.length % 4 ? line : plainRange(line, first, second, value, plain);
    },
  );
}
