import { readFileSync } from "node:fs";

import { loadAcorn } from "../../../orbit-core/build/comments.mjs";

const FUNCTIONS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);
const CLASSES = new Set(["ClassDeclaration", "ClassExpression"]);
const BLOCKS = new Set(["Program", "BlockStatement", "StaticBlock", "ForStatement", "ForInStatement", "ForOfStatement"]);
const NAMED_PARTS = new Set(["Property", "MethodDefinition", "PropertyDefinition"]);
const WITHOUT_NAMES = new Set(["BreakStatement", "ContinueStatement", "MetaProperty"]);

const isNode = value => typeof value?.type === "string";

function childrenOf(node) {
  const children = [];
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) children.push(...value.filter(isNode));
    else if (isNode(value)) children.push(value);
  }
  return children;
}

function namesIn(pattern) {
  if (!pattern) return [];
  if (pattern.type === "Identifier") return [pattern.name];
  if (pattern.type === "ObjectPattern") return pattern.properties.flatMap(property => namesIn(property.type === "RestElement" ? property : property.value));
  if (pattern.type === "ArrayPattern") return pattern.elements.flatMap(namesIn);
  return namesIn(pattern.type === "AssignmentPattern" ? pattern.left : pattern.argument);
}

const declaredNames = declaration => declaration.declarations.flatMap(({ id }) => namesIn(id));

function hoistedNames(node) {
  if (node.type === "VariableDeclaration" && node.kind === "var") return declaredNames(node);
  return FUNCTIONS.has(node.type) || CLASSES.has(node.type) ? [] : childrenOf(node).flatMap(hoistedNames);
}

function blockNames(node) {
  const statements = [node.body, node.init, node.left, ...(node.cases ?? []).map(({ consequent }) => consequent)].flat().filter(Boolean);
  return statements.flatMap(statement => {
    if (statement.type === "FunctionDeclaration" || statement.type === "ClassDeclaration") return [statement.id.name];
    return statement.type === "VariableDeclaration" && statement.kind !== "var" ? declaredNames(statement) : [];
  });
}

function unboundNames(program, host) {
  const found = [];
  const visit = (node, scopes) => {
    const visitAll = (nodes, names) => {
      const inner = names?.length ? [...scopes, new Set(names)] : scopes;
      for (const child of nodes) if (child) visit(child, inner);
    };
    if (node.type === "Identifier") {
      if (!scopes.some(names => names.has(node.name))) found.push(node);
    } else if (node.type === "MemberExpression") visitAll([node.object, node.computed && node.property]);
    else if (NAMED_PARTS.has(node.type)) visitAll([node.computed && node.key, node.value]);
    else if (node.type === "LabeledStatement") visitAll([node.body]);
    else if (FUNCTIONS.has(node.type)) {
      const own = node.type === "ArrowFunctionExpression" ? [] : ["arguments", node.id?.name];
      const parameters = [...own, ...node.params.flatMap(namesIn)];
      visitAll(node.params, parameters);
      visitAll([node.body], [...parameters, ...hoistedNames(node.body)]);
    } else if (CLASSES.has(node.type)) visitAll([node.superClass, node.body], [node.id?.name]);
    else if (node.type === "CatchClause") visitAll([node.param, node.body], namesIn(node.param));
    else if (node.type === "SwitchStatement") {
      visit(node.discriminant, scopes);
      visitAll(node.cases, blockNames(node));
    } else if (BLOCKS.has(node.type)) visitAll(childrenOf(node), [...blockNames(node), ...(node.type === "Program" || node.type === "StaticBlock" ? hoistedNames(node) : [])]);
    else if (!WITHOUT_NAMES.has(node.type)) visitAll(childrenOf(node));
  };
  visit(program, [host]);
  return found;
}

const acorn = loadAcorn();
if (!acorn) throw new Error("Start this helper with --expose-internals, on a Node that carries acorn.");
const { host, sources } = JSON.parse(readFileSync(0, "utf8"));
const known = new Set(host);
const sites = sources.flatMap(([file, text]) => {
  const program = acorn.parse(text, { ecmaVersion: "latest", sourceType: "script", allowReturnOutsideFunction: true });
  return unboundNames(program, known).map(({ name, start }) => ({ file, name, line: text.slice(0, start).split("\n").length }));
});
process.stdout.write(JSON.stringify(sites));
