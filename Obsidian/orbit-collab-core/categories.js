"use strict";
const CATEGORY_GROUPS = Object.freeze([
  Object.freeze({ id: "work", label: "Work" }),
  Object.freeze({ id: "conversation", label: "Conversation" }),
]);
const CATEGORIES = Object.freeze([
  { id: "tasks", group: "work", tab: "tasks", section: "tasks", label: "Tasks", tabLabel: "Tasks", icon: "list-checks", tone: "blue" },
  { id: "decisions", group: "work", tab: "decisions", section: "decisions", label: "Decisions", tabLabel: "Decisions", icon: "vote", tone: "purple" },
  { id: "reviews", group: "work", tab: "reviews", section: "reviews", label: "Reviews", tabLabel: "Reviews", icon: "file-check", tone: "accent" },
  { id: "mentions", group: "conversation", tab: "mentions", section: "mentions", label: "Mentions", tabLabel: "Mentions & requests", icon: "at-sign", tone: "cyan" },
  { id: "discussions", group: "conversation", tab: "posts", section: "discussions", label: "Discussions", tabLabel: "Discussions", icon: "messages-square", tone: "pink" },
  { id: "notices", group: "conversation", tab: "notices", section: "notices", label: "Notices", tabLabel: "Message board", icon: "megaphone", tone: "gray" },
].map(entry => Object.freeze(entry)));
const BOARD_TABS = Object.freeze(CATEGORIES.map(entry => Object.freeze([entry.tab, entry.tabLabel])));
const KEYS = Object.freeze(["section", "tab", "id"]);
const indexBy = key => new Map(CATEGORIES.map((entry, index) => [entry[key], index]));
const INDEX = Object.freeze(Object.fromEntries(KEYS.map(key => [key, indexBy(key)])));

const categoryOf = id => CATEGORIES[INDEX.id.get(id)] || null;
const categoryOfTab = tab => CATEGORIES[INDEX.tab.get(tab)] || null;
const categoryOfSection = section => CATEGORIES[INDEX.section.get(section)] || null;
function inCategoryOrder(ids, key = "section") {
  if (!KEYS.includes(key)) throw new TypeError(`Unknown category key: ${key}`);
  const list = [...ids], index = INDEX[key];
  const places = list.flatMap((id, at) => (index.has(id) ? [at] : []));
  const shared = places.map(at => list[at]).sort((a, b) => index.get(a) - index.get(b));
  places.forEach((at, n) => { list[at] = shared[n]; });
  return list;
}
const groupStarts = (key = "tab") => CATEGORIES.filter((entry, index) => index > 0 && CATEGORIES[index - 1].group !== entry.group).map(entry => entry[key]);

module.exports = { CATEGORY_GROUPS, CATEGORIES, BOARD_TABS, categoryOf, categoryOfTab, categoryOfSection, inCategoryOrder, groupStarts };
