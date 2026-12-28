import { inflateRawSync } from "node:zlib";

export type ZipEntry = {
  readonly name: string;
  readonly bytes: Uint8Array;
};

export function readZipEntries(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocdOffset = -1;
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("Invalid ZIP: End of Central Directory signature not found");
  }
  const cdEntries = view.getUint16(eocdOffset + 10, true);
  let cdOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder("utf-8");
  const out = new Map<string, Uint8Array>();

  for (let i = 0; i < cdEntries; i++) {
    if (view.getUint32(cdOffset, true) !== 0x02014b50) {
      throw new Error(`Invalid ZIP: bad Central Directory header at ${cdOffset}`);
    }
    const method = view.getUint16(cdOffset + 10, true);
    const compSize = view.getUint32(cdOffset + 20, true);
    const nameLen = view.getUint16(cdOffset + 28, true);
    const extraLen = view.getUint16(cdOffset + 30, true);
    const commentLen = view.getUint16(cdOffset + 32, true);
    const localOffset = view.getUint32(cdOffset + 42, true);
    const name = decoder.decode(bytes.subarray(cdOffset + 46, cdOffset + 46 + nameLen));
    cdOffset += 46 + nameLen + extraLen + commentLen;

    if (view.getUint32(localOffset, true) !== 0x04034b50) {
      throw new Error(`Invalid ZIP: bad Local File Header for ${name}`);
    }
    const lNameLen = view.getUint16(localOffset + 26, true);
    const lExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const raw = bytes.subarray(dataStart, dataStart + compSize);

    let fileBytes: Uint8Array;
    if (method === 0) {
      fileBytes = new Uint8Array(raw);
    } else if (method === 8) {
      const inflated = inflateRawSync(raw);
      fileBytes = new Uint8Array(inflated.buffer, inflated.byteOffset, inflated.byteLength);
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for ${name}`);
    }
    if (out.has(name)) {
      throw new Error(`Duplicate ZIP entry: ${name}`);
    }
    out.set(name, fileBytes);
  }
  return out;
}

export type XmlNode = {
  readonly tag: string;
  readonly attrs: Readonly<Record<string, string>>;
  readonly children: XmlNode[];
  readonly text: string;
};

const FORBIDDEN_XML_CHAR = /[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

export function findForbiddenXmlChars(xml: string): string[] {
  const hits: string[] = [];
  FORBIDDEN_XML_CHAR.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = FORBIDDEN_XML_CHAR.exec(xml)) !== null) {
    hits.push(`U+${m[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}@${m.index}`);
    if (hits.length >= 10) break;
  }
  return hits;
}

export function parseXmlStrict(xml: string, partName: string): XmlNode {
  const forbidden = findForbiddenXmlChars(xml);
  if (forbidden.length > 0) {
    throw new Error(`${partName}: forbidden XML characters: ${forbidden.join(", ")}`);
  }
  let pos = 0;
  const len = xml.length;
  const stack: XmlNode[] = [];
  let root: XmlNode | undefined;

  function skipWs() {
    while (pos < len && (xml[pos] === " " || xml[pos] === "\t" || xml[pos] === "\r" || xml[pos] === "\n")) pos++;
  }

  while (pos < len) {
    const lt = xml.indexOf("<", pos);
    if (lt < 0) {
      const tail = xml.slice(pos).trim();
      if (tail.length > 0 && stack.length === 0) {
        throw new Error(`${partName}: unexpected trailing text outside root`);
      }
      break;
    }
    if (lt > pos && stack.length > 0) {
      const top = stack[stack.length - 1]!;
      const chunk = xml.slice(pos, lt);
      if (/&(?!amp;|lt;|gt;|quot;|apos;|#[0-9]+;|#x[0-9a-fA-F]+;)/.test(chunk)) {
        throw new Error(`${partName}: unescaped ampersand in text near ${pos}`);
      }
      (top as { text: string }).text += chunk;
    }
    pos = lt;
    if (xml.startsWith("<?", pos)) {
      const end = xml.indexOf("?>", pos + 2);
      if (end < 0) throw new Error(`${partName}: unterminated processing instruction at ${pos}`);
      pos = end + 2;
      continue;
    }
    if (xml.startsWith("<!--", pos)) {
      const end = xml.indexOf("-->", pos + 4);
      if (end < 0) throw new Error(`${partName}: unterminated comment at ${pos}`);
      pos = end + 3;
      continue;
    }
    if (xml.startsWith("<![CDATA[", pos)) {
      const end = xml.indexOf("]]>", pos + 9);
      if (end < 0) throw new Error(`${partName}: unterminated CDATA at ${pos}`);
      if (stack.length > 0) {
        (stack[stack.length - 1] as { text: string }).text += xml.slice(pos + 9, end);
      }
      pos = end + 3;
      continue;
    }
    if (xml.startsWith("</", pos)) {
      const end = xml.indexOf(">", pos + 2);
      if (end < 0) throw new Error(`${partName}: unterminated closing tag at ${pos}`);
      const closeTag = xml.slice(pos + 2, end).trim();
      const top = stack.pop();
      if (!top || top.tag !== closeTag) {
        throw new Error(`${partName}: mismatched closing tag </${closeTag}> (expected </${top?.tag ?? "EOF"}>) at ${pos}`);
      }
      pos = end + 1;
      continue;
    }

    pos++;
    const tagStart = pos;
    while (pos < len && !/[\s/>]/.test(xml[pos]!)) pos++;
    const tag = xml.slice(tagStart, pos);
    if (!tag) throw new Error(`${partName}: empty tag name at ${tagStart}`);

    const attrs: Record<string, string> = {};
    let selfClosing = false;
    while (pos < len) {
      skipWs();
      if (xml.startsWith("/>", pos)) {
        selfClosing = true;
        pos += 2;
        break;
      }
      if (xml[pos] === ">") {
        pos++;
        break;
      }
      const attrStart = pos;
      while (pos < len && xml[pos] !== "=" && !/[\s/>]/.test(xml[pos]!)) pos++;
      const attrName = xml.slice(attrStart, pos);
      if (!attrName) throw new Error(`${partName}: malformed attribute in <${tag}> at ${pos}`);
      skipWs();
      if (xml[pos] !== "=") throw new Error(`${partName}: expected '=' after ${attrName} in <${tag}>`);
      pos++;
      skipWs();
      const quote = xml[pos];
      if (quote !== '"' && quote !== "'") {
        throw new Error(`${partName}: unquoted attribute ${attrName} in <${tag}>`);
      }
      pos++;
      const valStart = pos;
      const valEnd = xml.indexOf(quote, pos);
      if (valEnd < 0) throw new Error(`${partName}: unterminated attribute ${attrName} in <${tag}>`);
      const val = xml.slice(valStart, valEnd);
      if (Object.hasOwn(attrs, attrName)) {
        throw new Error(`${partName}: duplicate attribute ${attrName} on <${tag}>`);
      }
      attrs[attrName] = val;
      pos = valEnd + 1;
    }

    const node: XmlNode = { tag, attrs, children: [], text: "" };
    if (stack.length > 0) {
      stack[stack.length - 1]!.children.push(node);
    } else {
      if (root) throw new Error(`${partName}: multiple root elements`);
      root = node;
    }
    if (!selfClosing) {
      stack.push(node);
    }
  }

  if (stack.length > 0) {
    throw new Error(`${partName}: unclosed element <${stack[stack.length - 1]!.tag}>`);
  }
  if (!root) {
    throw new Error(`${partName}: empty XML document`);
  }
  return root;
}

export function walkXml(node: XmlNode, visit: (n: XmlNode, parent: XmlNode | undefined) => void, parent?: XmlNode) {
  visit(node, parent);
  for (const child of node.children) {
    walkXml(child, visit, node);
  }
}

export function collectText(node: XmlNode): string {
  let out = node.text;
  for (const child of node.children) {
    out += collectText(child);
  }
  return out;
}

const ELEMENT_ORDERS: Readonly<Record<string, readonly string[]>> = {
  "w:pPr": [
    "w:pStyle", "w:keepNext", "w:keepLines", "w:pageBreakBefore", "w:framePr",
    "w:widowControl", "w:numPr", "w:suppressLineNumbers", "w:pBdr", "w:shd",
    "w:tabs", "w:suppressAutoHyphens", "w:kinsoku", "w:wordWrap", "w:overflowPunct",
    "w:topLinePunct", "w:autoSpaceDE", "w:autoSpaceDN", "w:bidi", "w:adjustRightInd",
    "w:snapToGrid", "w:spacing", "w:ind", "w:contextualSpacing", "w:mirrorIndents",
    "w:suppressOverlap", "w:jc", "w:textDirection", "w:textAlignment",
    "w:textboxTightWrap", "w:outlineLvl", "w:divId", "w:cnfStyle", "w:rPr",
    "w:sectPr", "w:pPrChange",
  ],
  "w:rPr": [
    "w:rStyle", "w:rFonts", "w:b", "w:bCs", "w:i", "w:iCs", "w:caps", "w:smallCaps",
    "w:strike", "w:dstrike", "w:outline", "w:shadow", "w:emboss", "w:imprint",
    "w:noProof", "w:snapToGrid", "w:vanish", "w:webHidden", "w:color", "w:spacing",
    "w:w", "w:kern", "w:position", "w:sz", "w:szCs", "w:highlight", "w:u",
    "w:effect", "w:bdr", "w:shd", "w:fitText", "w:vertAlign", "w:rtl", "w:cs",
    "w:em", "w:lang", "w:eastAsianLayout", "w:specVanish", "w:oMath", "w:rPrChange",
    "w14:numForm", "w14:numSpacing",
  ],
  "w:tblPr": [
    "w:tblStyle", "w:tblpPr", "w:tblOverlap", "w:bidiVisual", "w:tblStyleRowBandSize",
    "w:tblStyleColBandSize", "w:tblW", "w:jc", "w:tblCellSpacing", "w:tblInd",
    "w:tblBorders", "w:shd", "w:tblLayout", "w:tblCellMar", "w:tblLook",
    "w:tblCaption", "w:tblDescription", "w:tblPrChange",
  ],
  "w:trPr": [
    "w:cnfStyle", "w:divId", "w:gridBefore", "w:gridAfter", "w:wBefore", "w:wAfter",
    "w:cantSplit", "w:trHeight", "w:tblHeader", "w:tblCellSpacing", "w:jc",
    "w:hidden", "w:ins", "w:del", "w:trPrChange",
  ],
  "w:tcPr": [
    "w:cnfStyle", "w:tcW", "w:gridSpan", "w:hMerge", "w:vMerge", "w:tcBorders",
    "w:shd", "w:noWrap", "w:tcMar", "w:textDirection", "w:tcFitText", "w:vAlign",
    "w:hideMark", "w:headers", "w:cellIns", "w:cellDel", "w:cellMerge", "w:tcPrChange",
  ],
  "w:style": [
    "w:name", "w:aliases", "w:basedOn", "w:next", "w:link", "w:autoRedefine",
    "w:hidden", "w:uiPriority", "w:semiHidden", "w:unhideWhenUsed", "w:qFormat",
    "w:locked", "w:personal", "w:personalCompose", "w:personalReply", "w:rsid",
    "w:pPr", "w:rPr", "w:tblPr", "w:trPr", "w:tcPr", "w:tblStylePr",
  ],
};

function resolveRelTarget(relsPart: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const relsDir = relsPart.replace(/[^/]+$/, "");
  const baseDir = relsDir.endsWith("_rels/") ? relsDir.slice(0, -"_rels/".length) : relsDir;
  const parts = (baseDir + target).split("/");
  const out: string[] = [];
  for (const p of parts) {
    if (!p || p === ".") continue;
    if (p === "..") out.pop();
    else out.push(p);
  }
  return out.join("/");
}

function relsPathForPart(partName: string): string {
  const slash = partName.lastIndexOf("/");
  if (slash < 0) return `_rels/${partName}.rels`;
  return `${partName.slice(0, slash)}/_rels/${partName.slice(slash + 1)}.rels`;
}

export type ValidationReport = {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly parts: ReadonlyMap<string, Uint8Array>;
  readonly xml: ReadonlyMap<string, XmlNode>;
};

export function validateDocxPackage(bytes: Uint8Array): ValidationReport {
  const errors: string[] = [];
  const parts = readZipEntries(bytes);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const xml = new Map<string, XmlNode>();

  const requiredParts = [
    "[Content_Types].xml",
    "_rels/.rels",
    "word/document.xml",
    "word/styles.xml",
    "word/settings.xml",
    "word/fontTable.xml",
    "docProps/core.xml",
  ];
  for (const req of requiredParts) {
    if (!parts.has(req)) errors.push(`Missing required part: ${req}`);
  }

  for (const [name, data] of parts) {
    if (!name.endsWith(".xml") && !name.endsWith(".rels")) continue;
    try {
      const text = decoder.decode(data);
      const parsed = parseXmlStrict(text, name);
      xml.set(name, parsed);
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }

  const contentTypes = xml.get("[Content_Types].xml");
  if (contentTypes) {
    const defaults = new Set<string>();
    const overrides = new Set<string>();
    for (const child of contentTypes.children) {
      if (child.tag === "Default" && child.attrs["Extension"]) {
        defaults.add(child.attrs["Extension"].toLowerCase());
      } else if (child.tag === "Override" && child.attrs["PartName"]) {
        const pn = child.attrs["PartName"].replace(/^\//, "");
        if (overrides.has(pn)) errors.push(`Duplicate Content_Types Override: ${pn}`);
        overrides.add(pn);
        if (!parts.has(pn)) errors.push(`Content_Types Override points to missing part: ${pn}`);
      }
    }
    for (const name of parts.keys()) {
      if (name === "[Content_Types].xml") continue;
      const ext = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "";
      if (!overrides.has(name) && !defaults.has(ext)) {
        errors.push(`Part not covered by [Content_Types].xml: ${name}`);
      }
    }
  }

  const relMaps = new Map<string, Map<string, { target: string; mode: string }>>();
  for (const [name, root] of xml) {
    if (!name.endsWith(".rels")) continue;
    const ids = new Map<string, { target: string; mode: string }>();
    for (const child of root.children) {
      if (child.tag !== "Relationship") continue;
      const id = child.attrs["Id"] ?? "";
      const target = child.attrs["Target"] ?? "";
      const mode = child.attrs["TargetMode"] ?? "";
      if (!id) {
        errors.push(`${name}: Relationship missing Id`);
        continue;
      }
      if (ids.has(id)) {
        errors.push(`${name}: duplicate Relationship Id ${id}`);
      }
      ids.set(id, { target, mode });
      if (mode !== "External") {
        const resolved = resolveRelTarget(name, target);
        if (!parts.has(resolved)) {
          errors.push(`${name}: Relationship ${id} targets missing part ${resolved} (raw: ${target})`);
        }
      }
    }
    relMaps.set(name, ids);
  }

  const definedStyles = new Set<string>();
  const stylesRoot = xml.get("word/styles.xml");
  if (stylesRoot) {
    for (const child of stylesRoot.children) {
      if (child.tag !== "w:style") continue;
      const id = child.attrs["w:styleId"] ?? "";
      if (!id) errors.push("word/styles.xml: w:style missing w:styleId");
      else if (definedStyles.has(id)) errors.push(`word/styles.xml: duplicate w:styleId ${id}`);
      else definedStyles.add(id);
    }
    for (const child of stylesRoot.children) {
      if (child.tag !== "w:style") continue;
      for (const sub of child.children) {
        if ((sub.tag === "w:basedOn" || sub.tag === "w:next" || sub.tag === "w:link") && sub.attrs["w:val"]) {
          const ref = sub.attrs["w:val"];
          if (!definedStyles.has(ref)) {
            errors.push(`word/styles.xml: ${sub.tag} references undefined style ${ref}`);
          }
        }
      }
    }
  }

  const definedNumIds = new Set<string>();
  const definedAbstractNumIds = new Set<string>();
  const numberingRoot = xml.get("word/numbering.xml");
  if (numberingRoot) {
    for (const child of numberingRoot.children) {
      if (child.tag === "w:abstractNum") {
        const id = child.attrs["w:abstractNumId"] ?? "";
        if (definedAbstractNumIds.has(id)) errors.push(`word/numbering.xml: duplicate abstractNumId ${id}`);
        definedAbstractNumIds.add(id);
      } else if (child.tag === "w:num") {
        const id = child.attrs["w:numId"] ?? "";
        if (definedNumIds.has(id)) errors.push(`word/numbering.xml: duplicate numId ${id}`);
        definedNumIds.add(id);
      }
    }
  }

  const definedFootnoteIds = new Set<string>();
  const footnotesRoot = xml.get("word/footnotes.xml");
  if (footnotesRoot) {
    for (const child of footnotesRoot.children) {
      if (child.tag === "w:footnote") {
        const id = child.attrs["w:id"] ?? "";
        if (definedFootnoteIds.has(id)) errors.push(`word/footnotes.xml: duplicate footnote id ${id}`);
        definedFootnoteIds.add(id);
      }
    }
  }

  const docPrIds = new Set<string>();
  const bookmarkStarts = new Map<string, string>();
  const bookmarkEnds = new Set<string>();
  const bookmarkNames = new Set<string>();

  for (const [partName, root] of xml) {
    if (!partName.startsWith("word/") || partName.endsWith(".rels")) continue;
    const partRels = relMaps.get(relsPathForPart(partName));

    walkXml(root, (node) => {
      const expectedOrder = ELEMENT_ORDERS[node.tag];
      if (expectedOrder) {
        let lastIdx = -1;
        for (const child of node.children) {
          const idx = expectedOrder.indexOf(child.tag);
          if (idx < 0) continue;
          if (idx < lastIdx) {
            errors.push(`${partName}: out-of-order element <${child.tag}> inside <${node.tag}> after <${expectedOrder[lastIdx]}>`);
          }
          lastIdx = idx;
        }
      }

      if (partRels) {
        for (const attr of ["r:id", "r:embed", "r:link"]) {
          const rid = node.attrs[attr];
          if (rid && !partRels.has(rid)) {
            errors.push(`${partName}: <${node.tag} ${attr}="${rid}"> not found in ${relsPathForPart(partName)}`);
          }
        }
      }

      if (node.tag === "wp:docPr") {
        const id = node.attrs["id"] ?? "";
        if (!id) errors.push(`${partName}: wp:docPr missing id`);
        else if (docPrIds.has(id)) errors.push(`${partName}: duplicate wp:docPr id ${id}`);
        else docPrIds.add(id);
      }

      if (partName === "word/document.xml") {
        if (node.tag === "w:bookmarkStart") {
          const id = node.attrs["w:id"] ?? "";
          const name = node.attrs["w:name"] ?? "";
          if (bookmarkStarts.has(id)) errors.push(`word/document.xml: duplicate bookmarkStart id ${id}`);
          bookmarkStarts.set(id, name);
          if (name.length > 40) errors.push(`word/document.xml: bookmark name exceeds 40 chars: ${name}`);
          if (name && bookmarkNames.has(name)) errors.push(`word/document.xml: duplicate bookmark name ${name}`);
          if (name) bookmarkNames.add(name);
        } else if (node.tag === "w:bookmarkEnd") {
          const id = node.attrs["w:id"] ?? "";
          bookmarkEnds.add(id);
        } else if (node.tag === "w:footnoteReference") {
          const id = node.attrs["w:id"] ?? "";
          if (!definedFootnoteIds.has(id)) {
            errors.push(`word/document.xml: footnoteReference id ${id} not in word/footnotes.xml`);
          }
        } else if (node.tag === "w:pStyle" || node.tag === "w:rStyle") {
          const styleId = node.attrs["w:val"] ?? "";
          if (styleId && !definedStyles.has(styleId)) {
            errors.push(`word/document.xml: ${node.tag} references undefined style ${styleId}`);
          }
        } else if (node.tag === "w:numId") {
          const numId = node.attrs["w:val"] ?? "";
          if (numId && numId !== "0" && !definedNumIds.has(numId)) {
            errors.push(`word/document.xml: numId ${numId} not in word/numbering.xml`);
          }
        } else if (node.tag === "w:tc") {
          const last = node.children[node.children.length - 1];
          if (!last || last.tag !== "w:p") {
            errors.push(`word/document.xml: w:tc does not end with w:p (ended with ${last?.tag ?? "empty"})`);
          }
        } else if (node.tag === "w:hyperlink") {
          if (!node.attrs["r:id"] && !node.attrs["w:anchor"]) {
            errors.push("word/document.xml: w:hyperlink has neither r:id nor w:anchor");
          }
        }
      }
    });
  }

  for (const id of bookmarkStarts.keys()) {
    if (!bookmarkEnds.has(id)) errors.push(`word/document.xml: bookmarkStart ${id} missing bookmarkEnd`);
  }
  for (const id of bookmarkEnds) {
    if (!bookmarkStarts.has(id)) errors.push(`word/document.xml: bookmarkEnd ${id} missing bookmarkStart`);
  }

  const docRoot = xml.get("word/document.xml");
  if (docRoot) {
    const body = docRoot.children.find((c) => c.tag === "w:body");
    if (!body) {
      errors.push("word/document.xml: missing w:body");
    } else {
      const last = body.children[body.children.length - 1];
      if (!last || last.tag !== "w:sectPr") {
        errors.push(`word/document.xml: w:body must end with w:sectPr (ended with ${last?.tag ?? "empty"})`);
      }
    }
  }

  return { ok: errors.length === 0, errors, parts, xml };
}
