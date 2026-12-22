export const HTML = "http://www.w3.org/1999/xhtml";
export const SVG = "http://www.w3.org/2000/svg";
const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const RAW_TAGS = new Set(["script", "style", "textarea", "title", "xmp", "iframe", "noscript"]);
const UNESCAPED_TAGS = new Set(["script", "style", "xmp", "iframe", "noembed", "noframes"]);
const BLOCK_TAGS = new Set(["address", "article", "aside", "blockquote", "details", "div", "dl", "fieldset", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "main", "menu", "nav", "ol", "p", "pre", "section", "table", "ul"]);
const CLOSED_BY = { li: ["li"], dt: ["dt", "dd"], dd: ["dt", "dd"], option: ["option"], tr: ["tr", "td", "th"], td: ["td", "th"], th: ["td", "th"], tbody: ["tbody", "thead", "tr", "td", "th"] };
const SCOPES = new Set(["ul", "ol", "dl", "select", "table", "tbody", "div", "section", "article", "body"]);
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: "\u00a0", hellip: "\u2026", mdash: "\u2014", ndash: "\u2013", middot: "\u00b7", bull: "\u2022", copy: "\u00a9", reg: "\u00ae", trade: "\u2122", laquo: "\u00ab", raquo: "\u00bb", ldquo: "\u201c", rdquo: "\u201d", lsquo: "\u2018", rsquo: "\u2019", times: "\u00d7", rarr: "\u2192", larr: "\u2190", uarr: "\u2191", darr: "\u2193", deg: "\u00b0", para: "\u00b6", sect: "\u00a7", euro: "\u20ac", yen: "\u00a5", pound: "\u00a3", zwj: "\u200d", zwnj: "\u200c", ensp: "\u2002", emsp: "\u2003", thinsp: "\u2009", shy: "\u00ad" };
const ATTRIBUTE = /\s*([^\s=>/"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/y;
const NAME = /^[a-zA-Z][^\s/>]*/;

export const decodeEntities = text => text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (whole, hex, number, name) => {
  if (hex || number) return String.fromCodePoint(Number.parseInt(hex ?? number, hex ? 16 : 10));
  return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : whole;
});
const escapeText = text => text.replace(/&/g, "&amp;").replace(/\u00a0/g, "&nbsp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttribute = text => escapeText(text).replace(/"/g, "&quot;");

function attributesFrom(text, from) {
  const attributes = [];
  let at = from;
  for (;;) {
    ATTRIBUTE.lastIndex = at;
    const found = ATTRIBUTE.exec(text);
    if (!found || !found[0]) break;
    attributes.push([found[1], decodeEntities(found[2] ?? found[3] ?? found[4] ?? "")]);
    at = ATTRIBUTE.lastIndex;
  }
  const end = /^\s*(\/?)\s*>/.exec(text.slice(at));
  return end ? { attributes, selfClosing: Boolean(end[1]), end: at + end[0].length } : null;
}

export function parseMarkup(text, { document, root, xml = false, namespace = HTML }) {
  const source = String(text);
  const open = [{ node: root, name: root.localName ?? "", namespace }];
  const top = () => open.at(-1);
  const problems = [];
  let index = 0;
  const addText = value => {
    if (!value) return;
    const { node } = top();
    if (node.lastChild?.nodeType === 3) node.lastChild.data += value;
    else node.appendChild(document.createTextNode(value));
  };
  const closeWithin = names => {
    for (let depth = open.length - 1; depth > 0; depth -= 1) {
      if (names.includes(open[depth].name)) {
        open.length = depth;
        return;
      }
      if (SCOPES.has(open[depth].name)) return;
    }
  };
  while (index < source.length) {
    const next = source.indexOf("<", index);
    if (next < 0) {
      addText(decodeEntities(source.slice(index)));
      break;
    }
    addText(decodeEntities(source.slice(index, next)));
    index = next;
    if (source.startsWith("<!--", index)) {
      const end = source.indexOf("-->", index + 4);
      top().node.appendChild(document.createComment(source.slice(index + 4, end < 0 ? source.length : end)));
      index = end < 0 ? source.length : end + 3;
      continue;
    }
    if (/^<[!?]/.test(source.slice(index, index + 2))) {
      const end = source.indexOf(">", index);
      index = end < 0 ? source.length : end + 1;
      continue;
    }
    if (source[index + 1] === "/") {
      const name = NAME.exec(source.slice(index + 2))?.[0];
      const end = source.indexOf(">", index);
      index = end < 0 ? source.length : end + 1;
      const wanted = xml ? name : name?.toLowerCase();
      const at = open.findLastIndex((entry, depth) => depth > 0 && (xml || entry.namespace === SVG ? entry.name : entry.name.toLowerCase()) === wanted);
      if (at > 0) {
        if (xml && at !== open.length - 1) problems.push("</" + name + "> closes <" + top().name + ">");
        open.length = at;
      } else problems.push("</" + name + "> closes nothing");
      continue;
    }
    const name = NAME.exec(source.slice(index + 1))?.[0];
    const tag = name && attributesFrom(source, index + 1 + name.length);
    if (!tag) {
      if (xml) problems.push("a tag is not finished");
      addText("<");
      index += 1;
      continue;
    }
    index = tag.end;
    const declared = tag.attributes.find(([attribute]) => attribute === "xmlns")?.[1];
    const inSvg = xml ? (declared ?? top().namespace) === SVG : name.toLowerCase() === "svg" || (top().namespace === SVG && top().name !== "foreignObject");
    const local = xml || inSvg ? name : name.toLowerCase();
    if (!xml && !inSvg) {
      if (BLOCK_TAGS.has(local)) closeWithin(["p"]);
      if (Object.hasOwn(CLOSED_BY, local)) closeWithin(CLOSED_BY[local]);
      if (local === "tr" && top().name === "table") open.push({ node: top().node.appendChild(document.createElement("tbody")), name: "tbody", namespace: HTML });
    }
    const space = xml ? declared ?? top().namespace : inSvg ? SVG : HTML;
    const element = space === HTML ? document.createElement(local) : document.createElementNS(space, local);
    for (const [attribute, value] of tag.attributes) if (!element.hasAttribute(attribute)) element.setAttribute(attribute, value);
    top().node.appendChild(element);
    if ((inSvg || xml) && tag.selfClosing) continue;
    if (!xml && VOID_TAGS.has(local)) continue;
    if (!xml && !inSvg && RAW_TAGS.has(local)) {
      const end = new RegExp("</" + local + "\\s*>", "i").exec(source.slice(index));
      const raw = source.slice(index, end ? index + end.index : source.length);
      if (raw) element.appendChild(document.createTextNode(UNESCAPED_TAGS.has(local) ? raw : decodeEntities(raw)));
      index = end ? index + end.index + end[0].length : source.length;
      continue;
    }
    open.push({ node: element, name: local, namespace: space });
  }
  if (xml && open.length > 1) problems.push("<" + top().name + "> is not closed");
  return { root, problems };
}

export function serializeNode(node, { xml = false } = {}) {
  if (node.nodeType === 3) return UNESCAPED_TAGS.has(node.parentNode?.localName) && !xml ? node.data : escapeText(node.data);
  if (node.nodeType === 8) return "<!--" + node.data + "-->";
  if (node.nodeType !== 1) return serializeChildren(node, { xml });
  const attributes = [...node.attributes].map(({ name, value }) => " " + name + "=\"" + escapeAttribute(value) + "\"").join("");
  const start = "<" + node.localName + attributes;
  if (!xml && node.isHtml && VOID_TAGS.has(node.localName)) return start + ">";
  if (xml && !node.childNodes.length) return start + "/>";
  return start + ">" + serializeChildren(node, { xml }) + "</" + node.localName + ">";
}

export const serializeChildren = (node, options) => [...node.childNodes].map(child => serializeNode(child, options)).join("");
