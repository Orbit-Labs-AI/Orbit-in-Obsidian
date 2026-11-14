"use strict";
// The options of an export, drawn with the Orbit UI kit: sections that fold, fields with a label above the control,
// rows with a switch, and segmented choices. buildOptions() draws them for one settings object and calls onChange(key)
// after each change; it keeps no state of its own.
const kit = require("../../../core/ui-kit");
const { t } = require("../../../core/i18n");
const { MAX_PAGE_MM, clamp, num } = require("./model");
const { fontChoices } = require("./fonts");

// What a header or footer place can show. The value is the template that the print window turns into text.
const SLOT_CHOICES = [
  ["", "Nothing"],
  ["{{title}}", "Note title"],
  ["{{date}}", "Date"],
  ["{{page}}", "Page number"],
  ["{{page}} / {{pages}}", "Page / total"],
];
const SLOTS = [
  ["Header", ["headerLeft", "headerCenter", "headerRight"]],
  ["Footer", ["footerLeft", "footerCenter", "footerRight"]],
];
const CUSTOM = "\u0000custom";

function buildOptions(parent, s, { onChange, multiple = false } = {}) {
  const updates = [];
  const refresh = () => { for (const update of updates) update(); };
  const set = (key, value) => { s[key] = value; refresh(); onChange?.(key); };
  const showWhen = (node, test) => { const update = () => { node.hidden = !test(); }; updates.push(update); update(); return node; };

  // A section that folds: its title is the summary of a <details>.
  const section = (title, open = true) => {
    const details = kit.el(parent, "details", "orbit-ui-section orbit-pdf-section");
    details.open = open;
    kit.el(kit.el(details, "summary", "orbit-ui-section-header"), "span", "orbit-ui-section-title", t(title));
    return kit.el(details, "div", "orbit-pdf-section-body");
  };
  // A field: a muted label, the control that `build` adds, and one line of help.
  const field = (body, label, build, { help = "", tag = "label" } = {}) => {
    const wrap = kit.el(body, tag, "orbit-ui-field orbit-pdf-field");
    kit.el(wrap, "span", "orbit-ui-field-label", t(label));
    build(wrap);
    if (help) kit.el(wrap, "span", "orbit-ui-field-help", t(help));
    return wrap;
  };
  const select = (body, label, key, choices, options) => field(body, label, wrap => {
    const control = kit.el(wrap, "select", "dropdown");
    for (const [value, text] of choices) kit.el(control, "option", "", text).value = value;
    control.value = String(s[key]);
    control.addEventListener("change", () => set(key, control.value));
    updates.push(() => { if (control.value !== String(s[key])) control.value = String(s[key]); });
  }, options);
  const choice = (body, label, key, choices, options) => field(body, label, wrap => {
    kit.segmented(wrap, { options: choices.map(([id, text]) => ({ id, label: t(text) })), value: s[key], label: t(label), onChange: value => set(key, value) });
  }, { tag: "div", ...options });
  const numberInput = (wrap, key, min, max, label) => {
    const input = kit.el(wrap, "input", "orbit-pdf-number");
    input.type = "number"; input.min = String(min); input.max = String(max); input.step = "any"; input.value = String(s[key]);
    if (label) input.setAttribute("aria-label", t(label));
    input.addEventListener("input", () => { const value = parseFloat(input.value); if (Number.isFinite(value)) set(key, clamp(value, min, max)); });
    return input;
  };
  // A row: what it turns on, on the left; the switch on the right. A click anywhere on the row turns it.
  const toggle = (body, label, key, help = "") => {
    const row = kit.el(body, "div", "orbit-pdf-row");
    const text = kit.el(row, "div", "orbit-pdf-row-text");
    kit.el(text, "span", "orbit-pdf-row-label", t(label));
    if (help) kit.el(text, "span", "orbit-ui-field-help", t(help));
    const control = kit.switchControl(row, { value: Boolean(s[key]), label: t(label), onChange: value => set(key, value) });
    row.addEventListener("click", event => { if (!control.contains(event.target)) control.click(); });
    return row;
  };

  /* Paper */
  const paper = section("Paper");
  select(paper, "Size", "pageSize", [["A4", "A4"], ["A3", "A3"], ["A5", "A5"], ["B5", "B5"], ["Letter", "Letter"], ["Legal", "Legal"], ["Tabloid", "Tabloid"],
    ["Custom", t("Custom size")], ["Single", t("One long page")]]);
  showWhen(field(paper, "Width and height (mm)", wrap => {
    const pair = kit.el(wrap, "div", "orbit-pdf-inline");
    numberInput(pair, "customWidth", 30, 3000, "Width");
    kit.el(pair, "span", "orbit-pdf-times", "×");
    numberInput(pair, "customHeight", 30, MAX_PAGE_MM, "Height");
  }, { tag: "div" }), () => s.pageSize === "Custom");
  showWhen(field(paper, "Width (mm)", wrap => { numberInput(wrap, "customWidth", 30, 3000); }), () => s.pageSize === "Single");
  showWhen(field(paper, "Orientation", wrap => {
    kit.segmented(wrap, { options: [{ id: "portrait", label: t("Portrait"), icon: "rectangle-vertical" }, { id: "landscape", label: t("Landscape"), icon: "rectangle-horizontal" }],
      value: s.landscape ? "landscape" : "portrait", label: t("Orientation"), onChange: value => set("landscape", value === "landscape") });
  }, { tag: "div" }), () => s.pageSize !== "Custom" && s.pageSize !== "Single");
  select(paper, "Margins", "margin", [["normal", t("Normal")], ["narrow", t("Narrow")], ["wide", t("Wide")], ["none", t("No margins")], ["custom", t("Custom margins")]]);
  const marginGrid = showWhen(kit.el(paper, "div", "orbit-pdf-grid-4"), () => s.margin === "custom");
  for (const [label, key] of [["Top", "marginTop"], ["Right", "marginRight"], ["Bottom", "marginBottom"], ["Left", "marginLeft"]]) {
    field(marginGrid, label, wrap => { numberInput(wrap, key, 0, 100); });
  }
  choice(paper, "Text size on paper", "zoomMode", [["manual", "Set a scale"], ["match", "Same lines as the note"]]);
  showWhen(field(paper, "Scale", wrap => {
    const line = kit.el(wrap, "div", "orbit-pdf-inline");
    const slider = kit.el(line, "input", "slider orbit-pdf-slider");
    slider.type = "range"; slider.min = "30"; slider.max = "200"; slider.step = "5"; slider.value = String(clamp(num(s.scale, 100), 30, 200));
    const value = kit.el(line, "span", "orbit-pdf-value", `${slider.value}%`);
    slider.addEventListener("input", () => { value.textContent = `${slider.value}%`; set("scale", Number(slider.value)); });
  }), () => s.zoomMode !== "match");
  showWhen(kit.el(paper, "p", "orbit-ui-field-help orbit-pdf-note", t("The page is scaled so that each line ends where it ends in the note.")), () => s.zoomMode === "match");

  /* Content */
  const content = section("Content");
  toggle(content, "File name as title", "includeTitle");
  toggle(content, "Properties of the note", "showProperties");
  toggle(content, "Bookmarks from headings", "outline", "The PDF gets an outline that readers show in their sidebar.");
  toggle(content, "Open folded callouts", "expandCallouts");
  choice(content, "Colors", "theme", [["light", "Light"], ["dark", "Dark"], ["app", "As in the app"]]);
  toggle(content, "Page in the theme's background color", "pageBackground");

  /* Page breaks and fit */
  const layout = section("Page breaks and fit", false);
  select(layout, "Start a new page", "breakBefore", [["none", t("Only when a page is full")], ["h1", t("Before each heading 1")], ["h2", t("Before each heading 1 and 2")], ["hr", t("At each horizontal line")]]);
  toggle(layout, "Keep images, tables and code blocks on one page", "avoidBreaks");
  toggle(layout, "Wrap long lines of code", "wrapCode");
  toggle(layout, "Shrink wide tables and formulas to the page", "fitWide");

  /* Header and footer: three places each. A place shows nothing, something ready-made, or the person's own text. */
  const marks = section("Header and footer");
  const captions = kit.el(marks, "div", "orbit-pdf-places orbit-pdf-places-head");
  for (const side of ["Left", "Center", "Right"]) kit.el(captions, "span", "", t(side));
  const customFields = marks.ownerDocument.createElement("div");
  customFields.className = "orbit-pdf-custom-fields";
  for (const [name, keys] of SLOTS) {
    const places = kit.el(field(marks, name, () => {}, { tag: "div" }), "div", "orbit-pdf-places");
    keys.forEach((key, index) => {
      const side = ["Left", "Center", "Right"][index];
      const control = kit.el(places, "select", "dropdown");
      control.setAttribute("aria-label", `${t(name)}: ${t(side)}`);
      for (const [value, text] of SLOT_CHOICES) kit.el(control, "option", "", t(text)).value = value;
      kit.el(control, "option", "", t("Your own text…")).value = CUSTOM;
      let custom = !SLOT_CHOICES.some(([value]) => value === s[key]);
      control.value = custom ? CUSTOM : s[key];
      // The person's own text gets a field of its own below the two rows.
      const own = field(customFields, "{place}: your own text", wrap => {
        const input = kit.el(wrap, "input");
        input.type = "text"; input.value = custom ? s[key] : ""; input.placeholder = "{{title}} · {{page}} / {{pages}}";
        input.addEventListener("input", () => set(key, input.value));
      });
      own.querySelector(".orbit-ui-field-label").textContent = t("{place}: your own text", { place: `${t(name)}${t(", ")}${t(side).toLowerCase()}` });
      own.hidden = !custom;
      control.addEventListener("change", () => {
        custom = control.value === CUSTOM;
        own.hidden = !custom;
        if (custom) { own.querySelector("input").value = s[key]; own.querySelector("input").focus(); refresh(); }
        else set(key, control.value);
      });
    });
  }
  marks.appendChild(customFields);
  showWhen(kit.el(marks, "p", "orbit-ui-field-help orbit-pdf-note", t("In your own text, {{title}} is the note's name, {{date}} is today, {{page}} is the page number and {{pages}} is the number of pages.")),
    () => Boolean(customFields.querySelector(".orbit-ui-field:not([hidden])")));
  choice(marks, "Size of this text", "hfFontSize", [[8, "Small"], [9, "Medium"], [11, "Large"]]);

  /* Fonts */
  const fonts = section("Fonts", false);
  const fontSelect = (label, key, automatic, onlyCjk, help) => {
    const choices = fontChoices(onlyCjk);
    const listed = () => !s[key] || choices.some(([value]) => value === s[key]);
    let other = !listed();
    const wrap = field(fonts, label, node => {
      const control = kit.el(node, "select", "dropdown");
      kit.el(control, "option", "", t(automatic)).value = "";
      for (const [value, text] of choices) kit.el(control, "option", "", text).value = value;
      kit.el(control, "option", "", t("Another font…")).value = CUSTOM;
      control.value = other ? CUSTOM : String(s[key] || "");
      const input = kit.el(node, "input", "orbit-pdf-font-name");
      input.type = "text"; input.placeholder = t("Name of an installed font"); input.value = other ? s[key] : ""; input.hidden = !other;
      input.addEventListener("input", () => set(key, input.value));
      control.addEventListener("change", () => {
        other = control.value === CUSTOM;
        input.hidden = !other;
        if (other) { input.value = ""; input.focus(); set(key, ""); } else set(key, control.value);
      });
    }, { help });
    return wrap;
  };
  fontSelect("Text font", "fontFamily", "Same as the note", false);
  fontSelect("Font for Chinese, Japanese and Korean", "cjkFont", "Chosen for you", true, "Used where the text font has no such characters.");
  select(fonts, "Text size", "fontSize", [["0", t("Same as the note")], ...[12, 13, 14, 15, 16, 17, 18, 20].map(size => [String(size), `${size} px`])]);

  /* More */
  const more = section("More", false);
  choice(more, "Links to other notes", "internalLinks", [["obsidian", "Open the note in Obsidian"], ["plain", "Text only"]]);
  toggle(more, "Print styles of the theme", "usePrintStyles", "Off: the PDF looks like the note on screen. On: styles that the theme and your snippets keep for printing apply as well.");
  toggle(more, "Open the PDF when it is saved", "openAfterExport");
  if (multiple) choice(more, "Several notes", "multiMode", [["merge", "One PDF"], ["separate", "One PDF for each note"]]);

  // Numbers come back from a <select> as text.
  const numeric = ["fontSize", "hfFontSize"];
  updates.push(() => { for (const key of numeric) if (typeof s[key] === "string") s[key] = num(s[key], 0); });
  refresh();
  return { refresh };
}

module.exports = { buildOptions };
