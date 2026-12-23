const programs = {};
const program = (name, run) => { programs[name] = run; };

program("inserting moves a node and refuses impossible places by name", ({ document, thrown }) => {
  const list = document.body.appendChild(document.createElement("ul"));
  const [a, b, c] = ["a", "b", "c"].map(id => { const item = document.createElement("li"); item.id = id; list.append(item); return item; });
  const order = () => [...list.childNodes].map(node => node.id || node.textContent).join("");
  const seen = [order()];
  list.insertBefore(c, a); seen.push(order());
  list.insertBefore(a, a); seen.push(order());
  list.append("x", b); seen.push(order());
  const fragment = document.createDocumentFragment();
  fragment.append(document.createElement("i"), "y");
  list.insertBefore(fragment, a); seen.push(order(), fragment.childNodes.length);
  return [seen,
    thrown(() => a.appendChild(list)), thrown(() => a.appendChild(a)), thrown(() => list.insertBefore(b, document.body)),
    thrown(() => list.removeChild(document.body)), thrown(() => list.replaceChild(b, document.body)), thrown(() => list.appendChild("text")), thrown(() => document.createTextNode("t").appendChild(a)),
    thrown(() => document.appendChild(document.createElement("div")))];
});

program("before, after, replaceWith, prepend and replaceChildren take nodes and text", ({ document }) => {
  const box = document.body.appendChild(document.createElement("div"));
  box.innerHTML = "<b>1</b><i>2</i>";
  const [bold, italic] = box.children;
  bold.before("a", document.createElement("hr"));
  italic.after("z");
  bold.replaceWith("B", document.createElement("u"));
  box.prepend("p");
  const first = box.innerHTML;
  box.replaceChildren(italic, "end");
  const second = box.innerHTML;
  italic.remove(); italic.remove();
  return [first, second, box.innerHTML, italic.isConnected, italic.parentNode === null];
});

program("childNodes and children are live, querySelectorAll is not, and none of them is an array", ({ document }) => {
  const box = document.body.appendChild(document.createElement("div"));
  box.innerHTML = "<p>1</p><p>2</p><p>3</p><p>4</p>";
  const { children, childNodes } = box;
  const found = box.querySelectorAll("p");
  for (const child of children) child.remove();
  return [children.length, childNodes.length, found.length, box.children === children, typeof children.map, typeof children.forEach, typeof childNodes.map, typeof childNodes.forEach, typeof found.filter,
    Array.isArray(children), children[0].textContent, children[9] === undefined, children.item(9), childNodes.item(0).textContent, Array.from(found, node => node.textContent), Object.prototype.toString.call(children), Object.prototype.toString.call(found)];
});

program("textContent leaves comments out and replaces every child", ({ document }) => {
  const box = document.createElement("div");
  box.append("a", document.createComment("hidden"), "b");
  const before = [box.textContent, box.childNodes.length, box.childNodes[1].nodeType, box.childNodes[1].nodeName, box.childNodes[0].nodeName, box.childNodes[1].textContent];
  box.textContent = "";
  const empty = box.childNodes.length;
  box.textContent = null;
  const none = box.childNodes.length;
  box.textContent = undefined;
  return [before, empty, none, box.textContent, document.textContent];
});

program("a clone has the attributes and what was typed, and no listeners", ({ document }) => {
  const box = document.createElement("div");
  box.className = "a b"; box.dataset.key = "1";
  let calls = 0;
  box.addEventListener("click", () => { calls += 1; });
  const input = box.appendChild(document.createElement("input"));
  input.value = "typed"; input.setAttribute("value", "first");
  const check = box.appendChild(document.createElement("input")); check.type = "checkbox"; check.checked = true;
  const area = box.appendChild(document.createElement("textarea")); area.value = "words";
  const shallow = box.cloneNode();
  const deep = box.cloneNode(true);
  deep.click();
  return [shallow.outerHTML, deep.outerHTML, deep.children[0].value, deep.children[1].checked, deep.children[2].value, calls];
});

program("text is split and joined, and places are compared", ({ document }) => {
  const box = document.body.appendChild(document.createElement("div"));
  const text = box.appendChild(document.createTextNode("hello world"));
  const tail = text.splitText(5);
  const parts = [...box.childNodes].map(node => node.data);
  box.append("!", "");
  const count = box.childNodes.length;
  box.normalize();
  const other = document.createElement("p");
  return [parts, tail.data, count, box.childNodes.length, box.firstChild.data, box.compareDocumentPosition(box.firstChild), box.firstChild.compareDocumentPosition(box), box.compareDocumentPosition(box), Boolean(box.compareDocumentPosition(other) & 1), box.contains(box), box.contains(null), text.length, text.nodeValue];
});

program("markup is written with escapes and read back", ({ document }) => {
  const box = document.createElement("div");
  box.title = "a \"q\" & <b> 'x'";
  box.append("1 < 2 & 3 > 2 \u00a0 \"q\"");
  box.append(document.createElement("br"), Object.assign(document.createElement("input"), { disabled: true }));
  const written = box.outerHTML;
  const read = document.createElement("div");
  read.innerHTML = "<p class=x data-a='1' hidden>a &amp; b &lt;c&gt; &nbsp;&quot;&#39;&#x4e2d;&hellip;</p><img src=a.png><!--c--><ul><li>1<li>2</ul>text<br/>x";
  return [written, read.innerHTML, read.children.length, read.querySelectorAll("li").length, read.firstChild.textContent, read.firstChild.hidden];
});

program("insertAdjacent puts elements, text and markup in their place", ({ document }) => {
  const box = document.body.appendChild(document.createElement("section"));
  const mid = box.appendChild(document.createElement("b"));
  mid.insertAdjacentHTML("beforebegin", "<i>1</i>"); mid.insertAdjacentHTML("afterbegin", "2"); mid.insertAdjacentText("beforeend", "<3>"); mid.insertAdjacentElement("afterend", document.createElement("u"));
  return box.innerHTML;
});

program("moveBefore keeps the focus, insertBefore loses it", ({ document, thrown, log }) => {
  const box = document.body.appendChild(document.createElement("div"));
  box.innerHTML = "<button id=a>a</button><button id=b>b</button><p id=p></p>";
  const [a, b, p] = box.children;
  for (const type of ["focus", "blur", "focusin", "focusout"]) document.addEventListener(type, event => log(type + " " + event.target.id), true);
  b.focus();
  box.moveBefore(b, a);
  const kept = document.activeElement.id;
  box.insertBefore(b, p);
  return [kept, document.activeElement.tagName, log.lines, thrown(() => box.moveBefore(document.createElement("i"), a)), [...box.children].map(node => node.id)];
});

program("classList refuses empty names and names with spaces", ({ document, thrown }) => {
  const box = document.createElement("div");
  box.className = "  a   b a ";
  const { classList } = box;
  const start = [classList.length, classList.value, [...classList], classList[1], classList.item(5)];
  const results = [classList.toggle("c"), classList.toggle("c"), classList.toggle("d", true), classList.toggle("d", true), classList.toggle("e", false), classList.replace("a", "z"), classList.replace("nothing", "y"), classList.contains("")];
  classList.add("b", "f"); classList.remove("b", "missing");
  return [start, results, box.className, box.getAttribute("class"), thrown(() => classList.add("")), thrown(() => classList.add("a b")), thrown(() => classList.toggle("a b")), thrown(() => classList.remove("")), String(classList), document.createElement("p").className, document.createElement("p").hasAttribute("class")];
});

program("dataset turns names into attributes and values into text", ({ document, thrown }) => {
  const box = document.createElement("div");
  box.dataset.fooBar = 12; box.dataset.x = undefined; box.dataset.n = null; box.setAttribute("data-long-name-2", "v");
  const names = Object.keys(box.dataset);
  delete box.dataset.x;
  return [box.outerHTML, names, box.dataset.longName2, box.dataset.nothing === undefined, "fooBar" in box.dataset, "none" in box.dataset, { ...box.dataset }, thrown(() => { box.dataset["a-b"] = 1; })];
});

program("attributes are text, and only HTML folds their names", ({ document, thrown }) => {
  const box = document.createElement("div");
  box.setAttribute("ID", "x"); box.setAttribute("title", null); box.setAttribute("lang", undefined); box.setAttribute("data-n", 3);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 1 1");
  const toggled = [box.toggleAttribute("open"), box.toggleAttribute("open"), box.toggleAttribute("open", false), box.toggleAttribute("inert", true)];
  return [box.outerHTML, box.getAttributeNames(), box.id, box.getAttribute("none"), svg.outerHTML, svg.getAttribute("viewbox"), svg.tagName, box.tagName, box.localName, toggled, thrown(() => box.setAttribute("a b", 1)), thrown(() => box.setAttribute("", 1)), svg.className.baseVal, typeof svg.className, box.attributes.length, box.attributes[0].name, box.hasAttribute("ID"), svg.namespaceURI];
});

program("properties and attributes reflect each other as HTML says", ({ document }) => {
  const make = (tag, set = {}) => Object.assign(document.createElement(tag), set);
  const tabs = ["div", "button", "input", "select", "textarea", "a", "summary", "span"].map(tag => document.createElement(tag).tabIndex);
  const link = make("a", { href: "https://example.com/a?b#c" });
  const button = make("button"), input = make("input"), label = make("label", { htmlFor: "x" });
  const div = make("div", { hidden: true, title: "t", tabIndex: 0, ariaLabel: "l", role: "button", draggable: true, inert: true, id: "i", lang: "zh", spellcheck: false, contentEditable: "true" });
  return [tabs, link.tabIndex, link.getAttribute("href"), link.hostname, link.hash, link.draggable, button.type, input.type, label.getAttribute("for"), div.outerHTML,
    make("div").draggable, make("div").contentEditable, make("div").isContentEditable, make("div").spellcheck, div.isContentEditable, make("div").hidden, make("div").title, make("div").ariaLabel, make("div").role, make("img").draggable,
    make("input", { type: "bogus" }).type, make("input", { type: "bogus" }).getAttribute("type"), make("input", { maxLength: 5 }).getAttribute("maxlength"), make("input").maxLength, make("textarea").rows, make("td").colSpan, make("details").open, make("progress", { max: 10, value: 4 }).position];
});

program("a form control keeps its state apart from its attribute", ({ document }) => {
  const input = document.createElement("input");
  input.setAttribute("value", "first");
  const seen = [input.value, input.defaultValue];
  input.value = "typed"; input.setAttribute("value", "second");
  seen.push(input.value, input.getAttribute("value"));
  input.value = null; seen.push(input.value);
  input.value = undefined; seen.push(input.value);
  input.value = "a\nb\r\nc"; seen.push(input.value);
  const area = document.createElement("textarea");
  area.value = "a\r\nb\rc"; seen.push(area.value, area.textContent);
  area.textContent = "new"; seen.push(area.value);
  const fresh = document.createElement("textarea"); fresh.textContent = "child"; seen.push(fresh.value);
  const check = document.createElement("input"); check.type = "checkbox";
  seen.push(check.value, check.checked); check.setAttribute("checked", ""); seen.push(check.checked); check.checked = false; seen.push(check.hasAttribute("checked"), check.checked);
  const number = document.createElement("input"); number.type = "number"; number.value = "abc"; seen.push(number.value); number.value = "12"; seen.push(number.value, number.valueAsNumber);
  const date = document.createElement("input"); date.type = "date"; date.value = "2026-13-01"; seen.push(date.value); date.value = "2026-12-01"; seen.push(date.value);
  return seen;
});

program("a select shows its first option and ignores an unknown value", ({ document }) => {
  const select = document.createElement("select");
  const empty = [select.value, select.selectedIndex];
  for (const name of ["a", "b", "c"]) { const option = select.appendChild(document.createElement("option")); option.value = name; option.textContent = " " + name.toUpperCase() + "  x "; }
  const seen = [select.value, select.selectedIndex];
  select.value = "b"; seen.push(select.selectedIndex, select.options[1].selected, select.selectedOptions.length);
  select.value = "none"; seen.push(select.value, select.selectedIndex);
  select.selectedIndex = 2; seen.push(select.value, select.options[2].text, select.length);
  select.options[2].remove(); seen.push(select.value);
  const plain = document.createElement("option"); plain.textContent = " t  t "; seen.push(plain.value, plain.text);
  return [empty, seen];
});

program("a group of radio buttons has one choice", ({ document }) => {
  const form = document.body.appendChild(document.createElement("form"));
  form.innerHTML = "<input type=radio name=n value=1><input type=radio name=n value=2><input type=radio name=m value=3>";
  const [one, two, three] = form.children;
  one.checked = true; three.checked = true; two.click();
  return [one.checked, two.checked, three.checked, form.elements.length, form.elements.n.value];
});

program("style takes only what CSS accepts", ({ document }) => {
  const box = document.createElement("div");
  const { style } = box;
  style.width = 10; const unitless = style.width;
  style.width = "10"; const text = style.width;
  style.width = "10px"; style.height = 0; style.top = "1.50em"; style.left = "calc(1px + 2px)"; style.zIndex = 5; style.opacity = "0.50"; style.lineHeight = 1.5; style.display = "bogus"; style.position = "absolute"; style.backgroundColor = "red"; style.setProperty("--x-y", " 5 "); style.setProperty("color", "blue", "important"); style.margin = "1px";
  const seen = [unitless, text, style.width, style.height, style.top, style.left, style.zIndex, style.opacity, style.lineHeight, style.display, style.getPropertyValue("background-color"), style.getPropertyValue("--x-y"), style.getPropertyPriority("color"), style.marginTop];
  style.width = "12 px"; seen.push(style.width);
  style.width = ""; seen.push(style.width, style.removeProperty("top"), style.top, style.getPropertyValue("nothing"));
  style.display = "none !important"; seen.push(style.display);
  style.cssText = "width: 3px; bad; height: 4; --k: v"; seen.push(style.cssText, style.length, box.getAttribute("style"));
  box.setAttribute("style", "height: 7px"); seen.push(style.height, style.width);
  style.height = null; seen.push(style.height); style.visibility = undefined; seen.push(style.visibility); style.cssFloat = "left"; seen.push(style.getPropertyValue("float"), style.webkitLineClamp);
  return seen;
});

program("listeners run from the outside in and back, and at the target capture comes first", ({ document, window, log }) => {
  const outer = document.body.appendChild(document.createElement("div")); outer.id = "outer";
  const inner = outer.appendChild(document.createElement("div")); inner.id = "inner";
  const name = target => (target === window ? "window" : target === document ? "document" : target.id || target.tagName);
  for (const target of [window, document, document.body, outer, inner]) {
    target.addEventListener("ping", event => log("bubble " + name(target) + " " + event.eventPhase + " " + name(event.target) + " " + (event.currentTarget === target)));
    target.addEventListener("ping", event => log("capture " + name(target) + " " + event.eventPhase), true);
  }
  const event = new window.Event("ping", { bubbles: true, cancelable: true });
  const result = inner.dispatchEvent(event);
  const after = [event.currentTarget, event.eventPhase, name(event.target), event.composedPath().length, event.isTrusted, event.defaultPrevented];
  log.lines.push("--");
  inner.dispatchEvent(new window.Event("ping"));
  return [log.lines, result, after];
});

program("stopping, once, passive, signal and handler objects", ({ document, window, log, thrown }) => {
  const box = document.body.appendChild(document.createElement("div"));
  const child = box.appendChild(document.createElement("span"));
  const fire = (type, target = child) => { const event = new window.Event(type, { bubbles: true, cancelable: true }); return [target.dispatchEvent(event), event.defaultPrevented]; };
  const results = [];
  child.addEventListener("a", event => { log("a1"); event.stopPropagation(); }); child.addEventListener("a", () => log("a2")); box.addEventListener("a", () => log("a-box")); results.push(fire("a"));
  child.addEventListener("b", event => { log("b1"); event.stopImmediatePropagation(); }); child.addEventListener("b", () => log("b2")); results.push(fire("b"));
  const twice = () => log("c"); child.addEventListener("c", twice); child.addEventListener("c", twice); child.addEventListener("c", twice, true); fire("c");
  child.addEventListener("d", () => log("d"), { once: true }); fire("d"); fire("d");
  child.addEventListener("e", event => event.preventDefault(), { passive: true }); results.push(fire("e"));
  child.addEventListener("f", event => event.preventDefault()); results.push(fire("f"));
  const stop = new window.AbortController(); child.addEventListener("g", () => log("g"), { signal: stop.signal }); fire("g"); stop.abort(); fire("g"); child.addEventListener("g", () => log("late"), { signal: stop.signal }); fire("g");
  child.addEventListener("h", { handleEvent(event) { log("h " + (this === event.currentTarget) + " " + typeof this.handleEvent); } }); fire("h");
  child.addEventListener("i", function (event) { log("i " + (this === child)); }); fire("i");
  child.addEventListener("j", null); fire("j");
  const later = () => log("later"); child.addEventListener("k", () => { log("k"); child.addEventListener("k", later); child.removeEventListener("k", gone); }); const gone = () => log("gone"); child.addEventListener("k", gone); fire("k"); fire("k");
  const event = new window.Event("l"); child.addEventListener("l", () => { log("l " + thrown(() => child.dispatchEvent(event))); }); child.dispatchEvent(event);
  return [log.lines, results, thrown(() => child.dispatchEvent({ type: "x" })), thrown(() => child.addEventListener("m", "text"))];
});

program("an error in a listener is reported and stops nothing", ({ document, window, log }) => {
  const box = document.body.appendChild(document.createElement("div"));
  const report = event => { log("error " + event.message + " " + event.error.message); event.preventDefault(); };
  window.addEventListener("error", report);
  box.addEventListener("x", () => { throw new Error("first"); });
  box.addEventListener("x", () => log("second"));
  const result = box.dispatchEvent(new window.Event("x"));
  window.removeEventListener("error", report);
  return [log.lines, result];
});

program("an on-property is one listener, and false cancels", ({ document, window, log }) => {
  const box = document.createElement("div");
  box.addEventListener("click", () => log("1")); box.onclick = () => { log("on"); return false; }; box.addEventListener("click", () => log("2"));
  const event = new window.MouseEvent("click", { bubbles: true, cancelable: true });
  const result = box.dispatchEvent(event);
  box.onclick = () => log("other"); box.click(); box.onclick = null; box.click();
  return [log.lines, result, box.onclick, box.onfocus];
});

program("events carry the values HTML gives them", ({ window, document }) => {
  const mouse = new window.MouseEvent("click", { clientX: 3, metaKey: true, button: 1 }), key = new window.KeyboardEvent("keydown", { key: "a", code: "KeyA", isComposing: true }), custom = new window.CustomEvent("x"), pointer = new window.PointerEvent("pointerdown", { pointerId: 4 }), input = new window.InputEvent("input", { data: "x", inputType: "insertText" }), focus = new window.FocusEvent("focus", { relatedTarget: document.body }), wheel = new window.WheelEvent("wheel", { deltaY: 3 });
  return [[mouse.clientX, mouse.pageX, mouse.metaKey, mouse.shiftKey, mouse.button, mouse.buttons, mouse.bubbles, mouse.cancelable, mouse.composed, mouse.relatedTarget, mouse.detail, mouse.view], [key.key, key.code, key.isComposing, key.keyCode, key.repeat, key.location, key.getModifierState("Shift")], [custom.detail], [pointer.pointerId, pointer.pointerType, pointer.isPrimary, pointer.pressure, pointer instanceof window.MouseEvent], [input.data, input.inputType, input.isComposing], [focus.relatedTarget === document.body, focus instanceof window.UIEvent], [wheel.deltaY, wheel.deltaMode, wheel instanceof window.MouseEvent], new window.Event("x", { bubbles: true }).bubbles, new window.Event("y").cancelable];
});

program("click() toggles a checkbox before the listeners, and preventDefault takes it back", ({ document, log }) => {
  const check = document.body.appendChild(document.createElement("input")); check.type = "checkbox";
  for (const type of ["click", "input", "change"]) check.addEventListener(type, event => log(type + " " + check.checked + " " + event.bubbles + " " + event.cancelable));
  check.click();
  check.addEventListener("click", event => event.preventDefault(), { once: true });
  check.click();
  const kept = check.checked;
  check.disabled = true; check.click();
  const loose = document.createElement("input"); loose.type = "checkbox"; loose.addEventListener("change", () => log("loose change")); loose.click();
  return [log.lines, kept, check.checked, loose.checked];
});

program("a label passes a click on to its control once", ({ document, log }) => {
  document.body.innerHTML = "<label id=l>text <input id=c type=checkbox></label><label id=m for=d>other</label><input id=d>";
  for (const id of ["l", "c", "m", "d"]) document.getElementById(id).addEventListener("click", event => log(id + " from " + event.target.id));
  document.getElementById("l").click(); document.getElementById("m").click();
  return [log.lines, document.getElementById("c").checked, document.activeElement.id, document.getElementById("m").control.id];
});

program("a disabled button hears no click", ({ document, window, log }) => {
  document.body.innerHTML = "<button id=b disabled><span id=s>x</span></button>";
  const [button, span] = [document.getElementById("b"), document.getElementById("s")];
  document.body.addEventListener("click", event => log("body " + event.target.id)); button.addEventListener("click", () => log("button"));
  button.click(); span.click();
  button.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  return log.lines;
});

program("a button in a form submits it unless its type says otherwise", ({ document, log, window }) => {
  document.body.innerHTML = "<form id=f><input id=i name=n value=v><button id=s>s</button><button id=p type=button>p</button><button id=r type=reset>r</button></form>";
  const form = document.getElementById("f");
  form.addEventListener("submit", event => { event.preventDefault(); log("submit by " + (event.submitter && event.submitter.id)); });
  form.addEventListener("reset", () => log("reset"));
  document.getElementById("i").value = "changed";
  document.getElementById("p").click(); document.getElementById("s").click(); document.getElementById("r").click();
  form.requestSubmit();
  document.getElementById("s").addEventListener("click", event => event.preventDefault(), { once: true }); document.getElementById("s").click();
  return [log.lines, document.getElementById("i").value, [...new window.FormData(form)]];
});

program("a summary opens its details", async ({ document, log, user }) => {
  document.body.innerHTML = "<details id=d><summary id=s>s</summary><p>x</p></details>";
  const details = document.getElementById("d");
  details.addEventListener("toggle", () => log("toggle " + details.open));
  document.getElementById("s").click();
  const atOnce = [details.open, log.lines.length];
  await user.frame();
  details.open = false;
  await user.frame();
  return [atOnce, log.lines, details.hasAttribute("open")];
});

program("focus goes where it can, tells both sides, and passes through the body", ({ document, log }) => {
  document.body.innerHTML = "<button id=a>a</button><input id=b><div id=c>c</div><div id=d tabindex=-1>d</div><button id=e disabled>e</button><div hidden><button id=f>f</button></div><div style='display:none'><button id=g>g</button></div><div inert><button id=h>h</button></div><a id=i>i</a><a id=j href=#>j</a><div id=k contenteditable>k</div><button id=l style='visibility:hidden'>l</button><fieldset disabled><button id=m>m</button></fieldset><details><summary id=n>n</summary><button id=o>o</button></details>";
  const reached = {};
  for (const id of "abcdefghijklmno") { document.activeElement.blur(); document.getElementById(id).focus(); reached[id] = document.activeElement.id === id; }
  document.activeElement.blur();
  const at = () => document.activeElement.id || document.activeElement.tagName;
  for (const type of ["focus", "blur", "focusin", "focusout"]) document.addEventListener(type, event => log(type + " " + event.target.id + " from " + (event.relatedTarget && event.relatedTarget.id) + " active " + at() + " " + event.bubbles), true);
  document.getElementById("a").focus(); document.getElementById("a").focus(); document.getElementById("b").focus(); document.getElementById("b").blur();
  const loose = document.createElement("button"); loose.focus();
  return [reached, log.lines, at()];
});

program("a handler may move the focus on", ({ document, log }) => {
  document.body.innerHTML = "<button id=a>a</button><button id=b>b</button><button id=c>c</button>";
  const [a, b, c] = document.body.children;
  for (const type of ["focus", "blur"]) document.addEventListener(type, event => log(type + " " + event.target.id), true);
  a.focus(); a.addEventListener("blur", () => c.focus(), { once: true }); b.focus();
  return [log.lines, document.activeElement.id];
});

program("removing, hiding and disabling the focused element", async ({ document, log, user }) => {
  document.body.innerHTML = "<p id=p><button id=a>a</button></p><p id=q><button id=b>b</button></p><button id=c>c</button><p id=r><button id=d>d</button></p>";
  const at = () => document.activeElement.id || document.activeElement.tagName;
  for (const type of ["focus", "blur", "focusin", "focusout"]) document.addEventListener(type, event => log(type + " " + event.target.id + " active " + at()), true);
  const seen = [];
  document.getElementById("a").focus(); document.getElementById("p").remove(); seen.push(at());
  document.getElementById("b").focus(); document.getElementById("q").hidden = true; seen.push(at()); await user.frame(); seen.push(at());
  document.getElementById("c").focus(); document.getElementById("c").disabled = true; seen.push(at()); await user.frame(); seen.push(at());
  document.getElementById("d").focus(); document.getElementById("r").inert = true; seen.push(at()); await user.frame(); seen.push(at());
  return [seen, log.lines];
});

program("focusing scrolls nothing away and hasFocus is known", ({ document }) => {
  document.body.innerHTML = "<input id=a autofocus>";
  const input = document.getElementById("a");
  return [document.activeElement.tagName, input.matches(":focus"), (input.focus(), input.matches(":focus")), document.body.matches(":focus-within"), document.hasFocus(), document.querySelectorAll(":focus").length];
});

program("the caret of a text field follows value, selection and range changes", ({ document, thrown }) => {
  const input = document.body.appendChild(document.createElement("input"));
  const at = () => [input.selectionStart, input.selectionEnd, input.selectionDirection];
  const seen = [at()];
  input.value = "hello"; seen.push(at());
  input.setSelectionRange(1, 3); seen.push(at()); input.value = "hello"; seen.push(at()); input.value = "hello!"; seen.push(at());
  input.setSelectionRange(9, 2); seen.push(at()); input.setSelectionRange(2, 1); seen.push(at());
  input.select(); seen.push(at()); input.setRangeText("X", 0, 1); seen.push(input.value, at()); input.setRangeText("YY", 1, 2, "end"); seen.push(input.value, at());
  input.selectionStart = 0; seen.push(at()); input.selectionEnd = 0; seen.push(at());
  const check = document.createElement("input"); check.type = "checkbox"; seen.push(check.selectionStart, thrown(() => check.setSelectionRange(0, 0)));
  return seen;
});

program("a range reads, moves with changes and cuts out", ({ document, thrown }) => {
  document.body.innerHTML = "<p id=p>one <b>two</b> three</p><p id=q>four</p>";
  const [p, q] = document.body.children;
  const range = document.createRange();
  range.setStart(p.firstChild, 1); range.setEnd(q.firstChild, 2);
  const seen = [range.toString(), range.collapsed, range.commonAncestorContainer.tagName, range.startOffset, range.endOffset, range.intersectsNode(p.querySelector("b")), range.isPointInRange(p.firstChild, 0), range.comparePoint(q.firstChild, 3)];
  p.firstChild.data = "o"; seen.push([range.startOffset, range.toString()]);
  q.remove(); seen.push([range.endContainer.tagName, range.endOffset, range.toString()]);
  range.selectNodeContents(p.querySelector("b")); seen.push([range.toString(), range.startContainer.tagName, range.endOffset]);
  range.selectNode(p.querySelector("b")); seen.push([range.startContainer.id, range.startOffset, range.endOffset]);
  const copy = range.cloneContents(); seen.push([copy.childNodes.length, copy.firstChild.outerHTML, p.innerHTML]);
  const taken = range.extractContents(); seen.push([taken.firstChild.outerHTML, p.innerHTML, range.collapsed]);
  range.setStart(p.lastChild, 1); range.setEnd(p.lastChild, 4); const mark = document.createElement("mark"); range.surroundContents(mark); seen.push([p.innerHTML, range.toString()]);
  range.setEnd(p.firstChild, 0); seen.push([range.collapsed, range.startOffset]);
  return [seen, thrown(() => range.setStart(p.firstChild, 99)), thrown(() => range.setStart(p, -1))];
});

program("the selection holds one range and forgets a removed place", ({ document, window, thrown }) => {
  document.body.innerHTML = "<p id=p>hello</p><p id=q>world</p>";
  const [p, q] = document.body.children;
  const selection = document.getSelection();
  const seen = [selection === window.getSelection(), selection.rangeCount, selection.isCollapsed, String(selection), selection.anchorNode, selection.type];
  const range = document.createRange(); range.setStart(p.firstChild, 1); range.setEnd(p.firstChild, 3);
  selection.addRange(range); const other = document.createRange(); other.selectNodeContents(q); selection.addRange(other);
  seen.push(selection.rangeCount, String(selection), selection.getRangeAt(0) === range, selection.type, selection.anchorOffset, selection.focusOffset, selection.containsNode(p.firstChild, true), selection.containsNode(p.firstChild));
  selection.collapse(q.firstChild, 2); seen.push(selection.isCollapsed, selection.anchorNode === q.firstChild, selection.type);
  selection.setBaseAndExtent(q.firstChild, 3, q.firstChild, 1); seen.push(String(selection), selection.anchorOffset, selection.focusOffset, selection.getRangeAt(0).startOffset);
  q.remove(); seen.push(selection.rangeCount, selection.anchorNode && selection.anchorNode.tagName);
  selection.selectAllChildren(p); seen.push(String(selection)); selection.removeAllRanges(); seen.push(selection.rangeCount);
  return [seen, thrown(() => selection.getRangeAt(0))];
});

program("a tree walker visits what it is asked for", ({ document, window }) => {
  const box = document.createElement("div"); box.innerHTML = "a<b>b<i>c</i></b><!--x-->d<s>e</s>";
  const words = document.createTreeWalker(box, window.NodeFilter.SHOW_TEXT); const text = []; while (words.nextNode()) text.push(words.currentNode.data);
  const { FILTER_REJECT, FILTER_SKIP, FILTER_ACCEPT, SHOW_ELEMENT } = window.NodeFilter;
  const run = answer => { const walker = document.createTreeWalker(box, SHOW_ELEMENT, { acceptNode: node => (node.tagName === "B" ? answer : FILTER_ACCEPT) }); const found = []; while (walker.nextNode()) found.push(walker.currentNode.tagName); return found; };
  const back = document.createTreeWalker(box, SHOW_ELEMENT); while (back.nextNode()); const order = [back.currentNode.tagName, back.previousNode().tagName, back.parentNode().tagName, back.firstChild().tagName];
  return [text, run(FILTER_REJECT), run(FILTER_SKIP), order, SHOW_ELEMENT, FILTER_REJECT, FILTER_SKIP];
});

program("a mutation observer tells what changed, together and later", async ({ document, window, log }) => {
  const box = document.body.appendChild(document.createElement("div")); box.innerHTML = "<p>a</p><p>b</p>";
  const observer = new window.MutationObserver(records => log(records.map(record => [record.type, record.target.nodeName, record.attributeName, record.oldValue, [...record.addedNodes].map(node => node.nodeName).join(), [...record.removedNodes].map(node => node.nodeName).join(), record.previousSibling && record.previousSibling.nodeName, record.nextSibling && record.nextSibling.nodeName].join("|")).join(" ; ")));
  observer.observe(box, { childList: true, subtree: true, attributes: true, attributeOldValue: true, characterData: true, characterDataOldValue: true });
  box.className = "x"; box.className = "x"; box.children[0].firstChild.data = "c"; box.append("t", document.createElement("i")); box.children[0].remove(); box.insertBefore(box.lastChild, box.firstChild);
  const before = log.lines.length; await null; const after = log.lines.length;
  box.title = "y"; const taken = observer.takeRecords().length; observer.disconnect(); box.title = "z"; await null;
  const filtered = new window.MutationObserver(records => log("filtered " + records.map(record => record.attributeName).join())); filtered.observe(box, { attributeFilter: ["data-a"] }); box.title = "q"; box.dataset.a = "1"; box.firstChild.className = "deep"; await null;
  return [before, after, log.lines, taken];
});

program("a mutation observer needs something to watch", ({ document, window, thrown }) => [thrown(() => new window.MutationObserver(() => {}).observe(document.body, {})), thrown(() => new window.MutationObserver(() => {}).observe(null, { childList: true })), thrown(() => new window.ResizeObserver(() => {}).observe("x")), thrown(() => new window.IntersectionObserver("x"))]);

program("a resize observer calls once at the start and after a change of size", async ({ document, window, log, user }) => {
  const box = document.body.appendChild(document.createElement("div")); box.style.width = "50px"; box.style.height = "20px";
  const observer = new window.ResizeObserver(entries => log(entries.map(entry => entry.contentRect.width + "x" + entry.contentRect.height + " " + (entry.target === box)).join()));
  observer.observe(box); const atOnce = log.lines.length;
  await user.frame(); await user.frame(); box.style.width = "60px"; await user.frame(); box.style.width = "70px"; box.style.width = "60px"; await user.frame(); box.style.display = "none"; await user.frame(); observer.unobserve(box); box.style.display = ""; await user.frame();
  const gone = new window.ResizeObserver(() => log("gone")); gone.observe(box); gone.disconnect(); await user.frame();
  return [atOnce, log.lines];
});

program("an intersection observer reports the start, and every change", async ({ document, window, log, user }) => {
  document.body.style.margin = "0";
  const root = document.body.appendChild(document.createElement("div")); root.style.height = "100px"; root.style.width = "100px"; root.style.overflow = "auto";
  const make = height => { const box = root.appendChild(document.createElement("div")); box.style.height = height; return box; };
  const [near, far] = [make("150px"), make("50px")];
  const observer = new window.IntersectionObserver(entries => log(entries.map(entry => (entry.target === near ? "near " : "far ") + entry.isIntersecting + " " + Math.round(entry.intersectionRatio * 100)).join()), { root });
  observer.observe(near); observer.observe(far); const atOnce = log.lines.length;
  await user.frame(); await user.frame(); root.scrollTop = 80; await user.frame(); await user.frame(); far.style.display = "none"; await user.frame(); await user.frame(); observer.disconnect(); root.scrollTop = 0; await user.frame(); await user.frame();
  return [atOnce, log.lines];
});

program("an element that is not drawn has no size and no place", ({ document }) => {
  document.body.innerHTML = "<div id=a style='width:30px;height:10px'><b id=b>x</b></div><div id=c style='display:none'><p id=d>x</p></div><div id=e hidden>x</div><div id=f style='visibility:hidden;width:5px;height:5px'>x</div><div id=g style='position:fixed;width:5px;height:5px'></div>";
  const facts = id => { const node = document.getElementById(id); return [node.offsetWidth > 0, node.getClientRects().length > 0, node.offsetParent && node.offsetParent.tagName, node.checkVisibility()]; };
  const loose = document.createElement("div");
  return ["a", "b", "c", "d", "e", "f", "g"].map(facts).concat([[loose.offsetWidth, loose.getClientRects().length, loose.offsetParent, loose.checkVisibility()]]);
});

program("scrolling stops at the ends and tells about it in the next frame", async ({ document, log, user }) => {
  const box = document.body.appendChild(document.createElement("div")); Object.assign(box.style, { height: "100px", width: "50px", overflow: "auto" });
  const tall = box.appendChild(document.createElement("div")); tall.style.height = "250px";
  box.addEventListener("scroll", event => log("scroll " + box.scrollTop + " " + event.bubbles + " " + event.cancelable));
  const seen = [box.scrollHeight, box.clientHeight, box.scrollTop];
  box.scrollTop = 900; seen.push(box.scrollTop, log.lines.length); box.scrollTop = -5; seen.push(box.scrollTop); box.scrollTop = 40; await user.frame(); await user.frame();
  box.scrollTop = 40; await user.frame(); box.scrollTo({ top: 60 }); box.scrollBy(0, 10); seen.push(box.scrollTop); await user.frame(); await user.frame(); tall.style.height = "120px"; seen.push(box.scrollTop);
  return [seen, log.lines];
});

program("nested style rules count for the elements they name, in the order they are written", ({ document, window }) => {
  document.head.appendChild(document.createElement("style")).textContent = ".a { order: 1; & > .b { visibility: hidden; .c & { order: 2; } } &:not(.open) > .b { position: absolute; } @media (min-width: 10px) { flex-grow: 3; .d { flex-grow: 4; } } opacity: 0.5; > .e { order: 5; } } .x, .y { .z { order: 6; } } .f { &.open { order: 7; } order: 8; }";
  document.body.innerHTML = "<div class='a open' id=a><i class=b id=b></i><i class=d id=d></i><i class=e id=e></i></div><div class=a id=g><i class=b id=h></i></div><p class=y><i class=z id=z></i></p><p class='f open' id=f></p>";
  const of = (id, name) => id + " " + name + " " + window.getComputedStyle(document.getElementById(id)).getPropertyValue(name);
  const seen = () => [of("a", "order"), of("a", "visibility"), of("b", "visibility"), of("b", "position"), of("h", "position"), of("a", "flex-grow"), of("d", "flex-grow"), of("a", "opacity"), of("e", "order"), of("z", "order"), of("f", "order"), of("b", "order")];
  const before = seen();
  document.documentElement.className = "c";
  return [before, seen()];
});

program("computed style knows inline values, inheritance and defaults", ({ document, window }) => {
  document.body.innerHTML = "<div id=a style='color:red;--gap:4px;visibility:hidden'><span id=b style='display:flex'></span><p id=c hidden></p></div><button id=d></button>";
  const of = (id, name) => window.getComputedStyle(document.getElementById(id)).getPropertyValue(name);
  return [of("a", "display"), of("b", "display"), of("c", "display"), of("b", "visibility"), of("b", "--gap"), of("b", "color"), of("a", "position"), of("a", "opacity"), of("a", "--none"), window.getComputedStyle(document.getElementById("b")).display, of("a", "pointer-events"), window.getComputedStyle(document.createElement("div")).display];
});

program("selectors", ({ document, thrown }) => {
  document.body.innerHTML = "<main><ul class='list a' data-kind='One two'><li class=x id=l1>1</li><li class='x y' id=l2><b id=b1>2</b></li><li id=l3 lang=en-US></li></ul><p id=p1 title='a]b'></p><p id=p2 class='x'>t</p><input id=i1 checked type=checkbox disabled><input id=i2 value=v></main>";
  const ids = selector => [...document.querySelectorAll(selector)].map(node => node.id || node.tagName).join();
  const list = document.querySelector("ul");
  const queries = ["li", ".x", "li.x", "#l2 b", "ul > li", "ul > b", "li + li", "li ~ li", "p + p.x", "[class]", "[class~=y]", "[data-kind^=One]", "[data-kind$='two']", "[data-kind*='e t']", "[data-kind='one two' i]", "[lang|=en]", "[title='a]b']", "li:not(.x)", "li:not(.x, #l3)", ":is(li, p).x", ":where(li) b", "li:first-child", "li:last-child", "li:nth-child(2)", "li:nth-child(odd)", "li:nth-child(2n+1)", "li:only-child", "p:empty", "li:has(b)", "ul:has(> .y)", "input:checked", "input:disabled", "input:enabled", "p:first-of-type", "p:last-of-type", "*:not(*)", "main *", "LI", "[CLASS=x]", "li, p", "ul>li>b", "ul:not(.a) li"];
  return [queries.map(query => query + " = " + ids(query)), [...list.querySelectorAll(":scope > li")].length, [...list.querySelectorAll("main li")].length, list.querySelector("ul"), document.getElementById("b1").closest("li, main").id, document.getElementById("b1").closest(".none"), list.matches("main > .list"), ["", "li >", "..x", "li[", ":bogus", "#1a", "li,,p", "a{b"].map(selector => thrown(() => document.querySelector(selector)))];
});

program("odd names are escaped for a selector", ({ document, window }) => {
  const names = ["1a", "a.b", "a b", "-", "中文", "a\"b", "#x", "", "--x", "-1"];
  return names.map(name => { const escaped = window.CSS.escape(name); if (!name) return escaped; const box = document.body.appendChild(document.createElement("i")); box.id = name; const found = document.querySelector("#" + escaped) === box; box.remove(); return escaped + " " + found; });
});

program("a trusted click presses, focuses, releases and clicks", async ({ document, log, user }) => {
  document.body.innerHTML = "<div id=o tabindex=0><button id=b><span id=s>text</span></button><p id=p>words</p></div><input id=i><p id=q>loose</p>";
  const at = () => document.activeElement.id || document.activeElement.tagName;
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "focus", "blur", "dblclick", "contextmenu", "auxclick"]) document.addEventListener(type, event => log(type + " " + event.target.id + " " + (event.detail ?? "") + " " + (event.button ?? "") + " " + (event.buttons ?? "") + " " + event.isTrusted + " " + at()), true);
  await user.click("#s"); log("-- p"); await user.click("#p"); log("-- i"); await user.click("#i"); log("-- q"); await user.click("#q"); log("-- double"); await user.click("#b", { count: 2 }); log("-- right"); await user.click("#b", { button: 2 }); log("-- middle"); await user.click("#b", { button: 1 });
  return log.lines;
});

program("preventing mousedown keeps the focus, preventing pointerdown keeps the mouse events away", async ({ document, log, user }) => {
  document.body.innerHTML = "<input id=i><button id=b>b</button><button id=c>c</button>";
  const at = () => document.activeElement.id || document.activeElement.tagName;
  document.getElementById("b").addEventListener("mousedown", event => event.preventDefault()); document.getElementById("c").addEventListener("pointerdown", event => event.preventDefault());
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "focus", "blur"]) document.addEventListener(type, event => log(type + " " + event.target.id), true);
  await user.click("#i"); await user.click("#b"); log(at()); await user.click("#c"); log(at());
  return log.lines;
});

program("a trusted click on what is disabled, and a press that ends elsewhere", async ({ document, log, user }) => {
  document.body.innerHTML = "<div id=o><button id=b disabled><span id=s>text</span></button><button id=c>other</button></div>";
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) document.addEventListener(type, event => log(type + " " + event.target.id), true);
  await user.click("#b"); log("--"); await user.click("#s"); log("--"); await user.pressAndRelease("#c", "#o");
  return log.lines;
});

program("typing into a field sends keys, input and, when it is left, one change", async ({ document, log, user }) => {
  document.body.innerHTML = "<input id=i value=ab><textarea id=t></textarea>";
  for (const type of ["keydown", "keypress", "beforeinput", "input", "keyup", "change"]) document.addEventListener(type, event => log([type, event.target.id, event.key ?? "", event.inputType ?? "", event.data === undefined ? "" : String(event.data), event.target.value, event.isTrusted].join(" ")), true);
  await user.click("#i"); await user.press("End"); await user.type("x"); await user.press("Backspace"); await user.press("Backspace"); await user.click("#t"); await user.type("y"); await user.press("Enter");
  document.getElementById("i").addEventListener("keydown", event => { if (event.key === "z") event.preventDefault(); }); await user.click("#i"); await user.type("z"); document.getElementById("i").addEventListener("beforeinput", event => event.preventDefault(), { once: true }); await user.type("w");
  return [log.lines, document.getElementById("i").value, document.getElementById("t").value];
});

program("an input method composes before it commits", async ({ document, log, user }) => {
  document.body.innerHTML = "<input id=i value=a>";
  for (const type of ["compositionstart", "compositionupdate", "compositionend", "beforeinput", "input"]) document.addEventListener(type, event => log([type, event.data, event.inputType ?? "", event.isComposing ?? "", event.target.value].join(" ")), true);
  await user.click("#i"); await user.press("End"); await user.compose(["n", "ni"], "你");
  return [log.lines, document.getElementById("i").value];
});

program("Enter and Space work on buttons, links, checkboxes and forms", async ({ document, log, user }) => {
  document.body.innerHTML = "<form id=f><input id=i><button id=s>s</button></form><button id=b>b</button><a id=a href='#x'>a</a><input id=c type=checkbox><div id=d tabindex=0>d</div>";
  document.getElementById("f").addEventListener("submit", event => { event.preventDefault(); log("submit " + (event.submitter && event.submitter.id)); });
  for (const type of ["keydown", "keyup", "click"]) document.addEventListener(type, event => log(type + " " + event.target.id + " " + (event.key === " " ? "Space" : event.key ?? event.detail)), true);
  for (const [id, key] of [["b", "Enter"], ["b", " "], ["a", "Enter"], ["a", " "], ["c", " "], ["c", "Enter"], ["i", "Enter"], ["d", "Enter"]]) { document.getElementById(id).focus(); log("-- " + id + " " + (key === " " ? "Space" : key)); await user.press(key); }
  return [log.lines, document.getElementById("c").checked];
});

program("Tab walks through what can take the focus, in order", async ({ document, user }) => {
  document.body.innerHTML = "<a id=a href='#'>a</a><a id=b>b</a><button id=c>c</button><button id=d disabled>d</button><input id=e tabindex=-1><input id=f tabindex=2><input id=g tabindex=1><div id=h tabindex=0>h</div><div hidden><button id=i>i</button></div><div inert><button id=j>j</button></div><select id=k><option>1</option></select><p id=l contenteditable>l</p>";
  const at = () => document.activeElement.id || document.activeElement.tagName;
  const seen = [];
  document.getElementById("a").focus();
  for (let turn = 0; turn < 4; turn += 1) { await user.press("Tab"); seen.push(at()); }
  await user.press("Tab", { shift: true }); seen.push(at());
  document.getElementById("f").focus(); await user.press("Tab", { shift: true }); seen.push(at());
  return seen;
});

program("the pointer enters from the outside in and leaves from the inside out", async ({ document, log, user }) => {
  document.body.innerHTML = "<div id=o style='padding:20px'><div id=i style='height:20px'>x</div></div><div id=e style='height:40px'>e</div>";
  for (const id of ["o", "i", "e"]) for (const type of ["pointerenter", "mouseenter", "pointerleave", "mouseleave", "pointerover", "mouseover", "mouseout", "pointerout"]) document.getElementById(id).addEventListener(type, event => { if (event.target.id === id) log(type + " " + id + " " + (event.relatedTarget && (event.relatedTarget.id || event.relatedTarget.tagName))); });
  await user.hover("#i"); log("--"); await user.hover("#e");
  return log.lines;
});

program("a dragged element is offered, and dropped only where the place agrees", async ({ document, log, user }) => {
  document.body.innerHTML = "<div id=a draggable=true style='height:30px'>drag</div><div id=b style='height:30px'>no</div><div id=c style='height:30px'>yes</div>";
  const [a, , c] = document.body.children;
  a.addEventListener("dragstart", event => { event.dataTransfer.setData("text/plain", "words"); event.dataTransfer.effectAllowed = "move"; });
  c.addEventListener("dragover", event => { event.preventDefault(); event.dataTransfer.dropEffect = "move"; });
  c.addEventListener("drop", event => log("data " + event.dataTransfer.getData("text/plain")));
  const kinds = new Set(["dragstart", "dragenter", "dragleave", "drop", "dragend"]);
  for (const type of kinds) document.addEventListener(type, event => log(type + " " + event.target.id), true);
  await user.drag("#a", "#b"); log("--"); await user.drag("#a", "#c");
  return log.lines;
});

program("storage keeps text only", ({ window }) => {
  const storage = window.localStorage; storage.clear();
  storage.setItem("a", 1); storage.setItem("b", { x: 1 }); storage.c = null;
  const seen = [storage.getItem("a"), storage.getItem("b"), storage.getItem("c"), storage.getItem("none"), storage.length, typeof storage.key(0), storage.key(9), storage.none === undefined, Object.keys(storage).sort(), "a" in storage];
  storage.removeItem("a"); delete storage.b; seen.push(storage.length); storage.clear(); seen.push(storage.length);
  return seen;
});

program("documents parse markup apart, and SVG has its own rules", ({ window }) => {
  const parser = new window.DOMParser();
  const page = parser.parseFromString("<p>a</p><script>x</script>", "text/html");
  const svg = parser.parseFromString("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 2 2'><g/><path d='M0 0'/></svg>", "image/svg+xml");
  const broken = parser.parseFromString("<svg xmlns='http://www.w3.org/2000/svg'><g></svg>", "image/svg+xml");
  return [page.body.innerHTML, page.querySelector("p").ownerDocument === page, page.defaultView, svg.documentElement.tagName, svg.documentElement.children.length, svg.documentElement.getAttribute("viewBox"), new window.XMLSerializer().serializeToString(svg.documentElement), Boolean(broken.querySelector("parsererror"))];
});

program("the window knows its size and answers media questions", ({ window }) => [typeof window.innerWidth, window.matchMedia("(min-width: 10px)").matches, window.matchMedia("(min-width: 99999px)").matches, window.matchMedia("(max-width: 99999px) and (min-width: 5px)").matches, window.matchMedia("print").matches, window.matchMedia("(prefers-reduced-motion: reduce)").matches, window.matchMedia("(prefers-color-scheme: dark)").matches, window.matchMedia("screen").matches, window.document.visibilityState, window.document.hidden, window.document.readyState, window === window.self, window.document.defaultView === window, window.window === window]);

program("constructors know their elements", ({ document, window }) => {
  const is = (tag, name) => document.createElement(tag) instanceof window[name];
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "path");
  return [is("div", "HTMLDivElement"), is("div", "HTMLElement"), is("div", "Element"), is("div", "Node"), is("div", "EventTarget"), is("input", "HTMLInputElement"), is("button", "HTMLButtonElement"), is("a", "HTMLAnchorElement"), is("x-y", "HTMLElement"), is("bogus", "HTMLUnknownElement"), svg instanceof window.SVGElement, svg instanceof window.HTMLElement, document instanceof window.Document, document.createTextNode("") instanceof window.Text, document.createTextNode("") instanceof window.CharacterData, document.createDocumentFragment() instanceof window.DocumentFragment, window instanceof window.Window, window instanceof window.EventTarget, document.createElement("div").constructor.name, document.createElement("section").constructor.name];
});

program("a click elsewhere ends a selection of text, a button that keeps the focus away does not", async ({ document, log, user }) => {
  document.body.innerHTML = "<p id=p>some words here</p><button id=b>b</button><button id=c>c</button><p id=q>other</p>";
  const [p, , c] = document.body.children;
  c.addEventListener("mousedown", event => event.preventDefault());
  const choose = () => { const range = document.createRange(); range.setStart(p.firstChild, 5); range.setEnd(p.firstChild, 10); document.getSelection().removeAllRanges(); document.getSelection().addRange(range); };
  for (const id of ["#c", "#b", "#q"]) { choose(); await user.click(id); log(id + " " + String(document.getSelection()) + " " + document.getSelection().isCollapsed); }
  return log.lines;
});

program("a field keeps to its maxlength and readonly when a person types", async ({ document, log, user }) => {
  document.body.innerHTML = "<input id=a maxlength=3><input id=b readonly value=fixed><textarea id=c maxlength=2></textarea>";
  for (const type of ["beforeinput", "input", "change"]) document.addEventListener(type, event => log(type + " " + event.target.id + " " + event.target.value), true);
  await user.click("#a"); await user.type("abcd"); await user.click("#b"); await user.type("x"); await user.click("#c"); await user.type("xyz"); document.getElementById("a").value = "longer";
  return [log.lines, [...document.body.children].map(element => element.value)];
});

program("Enter in a field tells about the change and then submits", async ({ document, log, user }) => {
  document.body.innerHTML = "<form id=f><input id=i><input id=j></form><form id=g><input id=k></form>";
  for (const type of ["change", "submit", "input"]) document.addEventListener(type, event => { if (type === "submit") event.preventDefault(); log(type + " " + event.target.id); }, true);
  await user.click("#i"); await user.type("a"); await user.press("Enter"); log("--"); await user.click("#k"); await user.type("b"); await user.press("Enter"); await user.click("#i");
  return log.lines;
});

program("a trusted click on a label's text reaches the box, and focuses a field", async ({ document, log, user }) => {
  document.body.innerHTML = "<label id=l>words <input id=c type=checkbox></label><br><label id=m for=d>name</label><input id=d>";
  for (const type of ["click", "change", "focus"]) document.addEventListener(type, event => log(type + " " + event.target.id + " " + event.isTrusted), true);
  await user.click("#m"); log("--"); await user.click("#l");
  return [log.lines, document.getElementById("c").checked, document.activeElement.id];
});

program("typing into an editable element changes its text at the caret", async ({ document, log, user }) => {
  document.body.innerHTML = "<div id=e contenteditable>ab</div>";
  const [box] = document.body.children;
  for (const type of ["beforeinput", "input"]) document.addEventListener(type, event => log(type + " " + event.inputType + " " + event.data + " " + event.target.textContent), true);
  box.focus(); document.getSelection().collapse(box.firstChild, 1); await user.type("x"); await user.press("Backspace"); await user.type("yz");
  return [log.lines, box.innerHTML, document.getSelection().anchorOffset, document.activeElement.id];
});

program("stylesheets: weight, order, importance, variables and media", ({ document, window }) => {
  const style = document.head.appendChild(document.createElement("style"));
  style.textContent = "/* note */ :root { --gap: 4px; --row: calc(10px + 2px); } .a { color: red; display: flex } div.a { color: blue } .a { color: green } #x { position: absolute } .b { visibility: hidden !important } .c > p, .c ~ .d { display: none } @media (min-width: 99999px) { .a { opacity: 0.5 } } @media (min-width: 10px) { .a { opacity: 0.7 } } .e:not(.f) { width: 30px; height: var(--row); margin-top: var(--none, 7px) } .g::before { content: 'x' } @keyframes k { from { opacity: 0 } }";
  document.body.innerHTML = "<div id=x class='a b' style='visibility: visible'></div><div class=c><p id=p>t</p></div><div class=d id=d></div><div id=e class=e></div><div id=f class='e f'></div>";
  const of = (id, name) => window.getComputedStyle(document.getElementById(id)).getPropertyValue(name);
  const seen = [of("x", "color"), of("x", "display"), of("x", "position"), of("x", "visibility"), of("x", "opacity"), of("p", "display"), of("d", "display"), of("e", "width"), of("e", "height"), of("e", "margin-top"), of("x", "--gap"), document.getElementById("e").offsetHeight, document.getElementById("p").offsetParent];
  style.textContent = ".a { display: inline }"; seen.push(of("x", "display")); style.remove(); seen.push(of("x", "display"));
  return seen;
});

program("what lies on top is hit, unless it lets the pointer through", ({ document }) => {
  document.body.style.margin = "0";
  document.body.innerHTML = "<div id=a style='height:50px'>a</div><div id=b style='position:absolute;left:10px;top:10px;width:20px;height:20px'></div><div id=c style='position:absolute;left:15px;top:15px;width:20px;height:20px;pointer-events:none'></div><div id=d style='position:absolute;left:60px;top:0;width:20px;height:20px;z-index:2'></div><div id=e style='position:absolute;left:60px;top:0;width:20px;height:20px'></div>";
  const at = (x, y) => document.elementFromPoint(x, y)?.id ?? null;
  return [at(5, 5), at(12, 12), at(20, 20), at(33, 33), at(65, 5), at(5, 2000), document.elementsFromPoint(20, 20).map(element => element.id || element.tagName)];
});

program("scrollIntoView moves only as far as asked", ({ document }) => {
  document.body.style.margin = "0";
  document.body.innerHTML = "<div id=s style='height:100px;overflow:auto'><div style='height:150px'></div><div id=t style='height:20px'></div><div style='height:300px'></div></div>";
  const [box] = document.body.children;
  const target = document.getElementById("t");
  const seen = [];
  target.scrollIntoView({ block: "nearest" }); seen.push(box.scrollTop); target.scrollIntoView({ block: "nearest" }); seen.push(box.scrollTop); target.scrollIntoView(); seen.push(box.scrollTop); target.scrollIntoView({ block: "center" }); seen.push(box.scrollTop); target.scrollIntoView(false); seen.push(box.scrollTop); box.scrollTop = 400; target.scrollIntoView({ block: "nearest" }); seen.push(box.scrollTop);
  return seen;
});

program("an animation settles its promise when it ends and rejects when it is cancelled", async ({ document, log, user }) => {
  const box = document.body.appendChild(document.createElement("div"));
  const first = box.animate([{ opacity: 0 }, { opacity: 1 }], 20); first.onfinish = () => log("finish"); first.finished.then(() => log("finished"));
  const seen = [first.playState, box.getAnimations().length];
  for (let turn = 0; turn < 6; turn += 1) await user.frame();
  const second = box.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 100000 }); second.finished.catch(error => log("rejected " + error.name)); second.oncancel = () => log("cancel"); second.cancel(); await user.frame();
  return [seen, first.playState, second.playState, box.getAnimations().length, log.lines.sort()];
});

export const DOM_PROGRAMS = Object.freeze(programs);
