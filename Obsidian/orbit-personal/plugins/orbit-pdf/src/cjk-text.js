"use strict";

const RADICALS = "⺂乛⺃乚⺅亻⺉刂⺋㔾⺎兀⺏尣⺐尢⺒巳⺓幺⺔彑⺕彐⺖忄⺗㣺⺘扌⺙攵⺛旡⺞歺⺟母⺠民⺡氵⺢氺⺣灬⺤爫⺥爫⺦丬⺨犭⺩王⺫罒⺭礻⺯糹⺰纟⺱罓⺲罒⺴网⺸羋⺹耂⺺肀⺽臼⺾艹⺿艹⻀艹⻁虎⻂衤⻃覀⻄西⻅见⻆角⻈讠⻉贝⻋车⻌辶⻍辶⻎辶⻏阝⻐钅⻑長⻒镸⻓长⻔门⻖阝⻘青⻙韦⻚页⻛风⻜飞⻝食⻟飠⻠饣⻢马⻣骨⻤鬼⻥鱼⻦鸟⻧卤⻨麦⻩黄⻪黾⻫斉⻬齐⻭歯⻮齿⻯竜⻰龙⻱龜⻲亀⻳龟";
const pairs = text => new Map((text.match(/../gu) || []).map(([radical, ideograph]) => [radical, ideograph]));
const IDEOGRAPH = pairs(RADICALS);
const DRAWN_OTHERWISE = [[/STHeiti/, "⺫目⻧鹵⻯龍⼲广⾶飘⿐鼸"], [/STSong(?!.*Black)/, "⼜口"], [/Hira(?!ginoSansGB)/, "⼾戸⿊黒"], [/ST(?:Libian|BaoliSC)/, "⾇舜"]].map(([font, text]) => [font, pairs(text)]);

const plainIn = own => c => own?.get(c) || IDEOGRAPH.get(c) || (c >= "\u2F00" && c <= "\u2FD5" ? c.normalize("NFKC") : c);
const hex = code => code.toString(16).toUpperCase().padStart(4, "0");
const units = value => value.match(/.{4}/g) || [];
const plainHex = (value, plain) => (value.length % 4 ? value : units(value).map(u => hex(plain(String.fromCharCode(parseInt(u, 16))).charCodeAt(0))).join(""));

function plainRange(line, first, last, value, plain) {
  const from = parseInt(first, 16), size = parseInt(last, 16) - from + 1, all = units(value), start = parseInt(all.pop(), 16);
  if (!(size > 0 && size <= 256)) return line;
  const lead = all.join(""), values = Array.from({ length: size }, (_, i) => lead + hex(start + i)), mended = values.map(v => plainHex(v, plain));
  return mended.every((v, i) => v === values[i]) ? line : `<${first}> <${last}> [${mended.map(v => `<${v}>`).join(" ")}]`;
}

function plainIdeographs(cmap, font = "") {
  const plain = plainIn(DRAWN_OTHERWISE.find(([name]) => name.test(font))?.[1]);
  return cmap.replace(/^<([0-9A-F]+)> <([0-9A-F]+)>(?: <([0-9A-F]+)>)?(?=\s*$)/gim, (line, first, second, value) => {
    if (value === undefined) { const mended = plainHex(second, plain); return mended === second ? line : `<${first}> <${mended}>`; }
    return value.length % 4 ? line : plainRange(line, first, second, value, plain);
  });
}

module.exports = { plainIdeographs };
