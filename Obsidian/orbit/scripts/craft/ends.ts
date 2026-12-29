import * as ts from "typescript/ast";
import { SignatureKind, type API, type Checker, type Type } from "typescript/sync";
import { lineOf, type Source, type Spot } from "./source.ts";

type Discarded = { readonly file: string; readonly tree: ts.SourceFile; readonly call: ts.CallExpression | ts.NewExpression };

const timers = new Set(["setTimeout", "setInterval", "requestAnimationFrame", "requestIdleCallback"]);
const starters = new Set(["spawn", "exec", "execFile", "fork", "watch", "connect", "createServer"]);
const enders = ["kill", "terminate", "disconnect", "close"];
const owners = new Set(["Life", "AbortSignal", "DisposableStack", "AsyncDisposableStack"]);

const nameOf = (node: ts.Expression) => ts.isIdentifier(node) ? node.text : ts.isPropertyAccessExpression(node) ? node.name.text : "";
const shown = (node: ts.Node, tree: ts.SourceFile) => tree.text.slice(node.getStart(tree), node.end).replace(/\s+/g, " ").slice(-48);
const property = (node: ts.Node | undefined, ...names: string[]) => node && ts.isObjectLiteralExpression(node)
  && node.properties.some(one => !ts.isSpreadAssignment(one) && ts.isIdentifier(one.name) && names.includes(one.name.text));

function left(node: ts.Expression): ts.Expression[] {
  if (ts.isParenthesizedExpression(node) || ts.isVoidExpression(node) || ts.isNonNullExpression(node)) return left(node.expression);
  if (ts.isConditionalExpression(node)) return [...left(node.whenTrue), ...left(node.whenFalse)];
  if (ts.isBinaryExpression(node)) {
    const kind = node.operatorToken.kind;
    if (kind === ts.SyntaxKind.CommaToken) return [...left(node.left), ...left(node.right)];
    if (kind === ts.SyntaxKind.AmpersandAmpersandToken || kind === ts.SyntaxKind.BarBarToken || kind === ts.SyntaxKind.QuestionQuestionToken) return left(node.right);
  }
  return [node];
}

/** The kernel ends what hangs on a stay it handed over; a stay passed on to a helper outlives each call of it. */
function handedOver(call: ts.Node, stay: ts.Identifier, of: string) {
  let node = call.parent;
  while (node && !ts.isFunctionLikeDeclaration(node)) {
    if (ts.isBlock(node) && node.statements.some(one => ts.isVariableStatement(one)
      && one.declarationList.declarations.some(({ name, initializer }) => ts.isIdentifier(name) && name.text === stay.text && initializer && ts.isCallExpression(initializer)))) return true;
    node = node.parent;
  }
  if (!node?.parameters.some(one => ts.isIdentifier(one.name) && one.name.text === stay.text)) return false;
  if (ts.isConstructorDeclaration(node)) return of === "Context";
  if (node.parameters.some(one => one.type && ts.isTypeReferenceNode(one.type) && ts.isIdentifier(one.type.typeName) && one.type.typeName.text === "Screen")) return true;
  if (ts.isMethodDeclaration(node)) return ts.isObjectLiteralExpression(node.parent);
  return (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) && !(ts.isVariableDeclaration(node.parent) && !node.parent.type);
}

function discarded({ file, tree }: Source) {
  const calls: Discarded[] = [], removed = new Set<string>();
  const walk = (node: ts.Node) => {
    if (ts.isExpressionStatement(node)) {
      for (const one of left(node.expression)) if (ts.isCallExpression(one) || ts.isNewExpression(one)) calls.push({ file, tree, call: one });
    } else if (ts.isArrowFunction(node) && ts.isCallExpression(node.body) && timers.has(nameOf(node.body.expression))
      && ts.isNewExpression(node.parent) && nameOf(node.parent.expression) === "Promise") calls.push({ file, tree, call: node.body });
    else if (ts.isCallExpression(node) && nameOf(node.expression) === "removeEventListener") {
      removed.add(node.arguments.slice(0, 2).map(one => shown(one, tree)).join());
    }
    node.forEachChild(walk);
  };
  walk(tree);
  return { calls, removed };
}

export function lostEnds(api: API, checker: Checker, sources: readonly Source[]): Spot[] {
  const found: Spot[] = [];
  const report = ({ file, tree, call }: Discarded, what = shown(call.expression, tree)) =>
    found.push({ file, line: lineOf(tree, call), what });
  const calls: Discarded[] = [], listeners: Discarded[] = [];
  for (const source of sources) {
    const { calls: all, removed } = discarded(source);
    for (const one of all) {
      const name = nameOf(one.call.expression), args = one.call.arguments ?? [];
      if (timers.has(name)) report(one, name);
      else if (name === "addEventListener") {
        if (!property(args[2], "signal", "once") && !removed.has(args.slice(0, 2).map(arg => shown(arg, one.tree)).join())) listeners.push(one);
      } else calls.push(one);
    }
  }

  type Kind = { readonly name: string; readonly ends: boolean; readonly has: ReadonlySet<string> };
  const ask = (nodes: readonly ts.Node[], members: boolean): Kind[] => {
    const types = checker.getTypeAtLocation(nodes), fresh = [...new Map(types.map(one => [one.id, one])).values()], kinds = new Map<number, Kind>();
    const plain = api.batch(...fresh.map(one => checker.getNonNullableType.gen(one))) as Type[];
    const signatures = api.batch(...plain.map(one => checker.getSignaturesOfType.gen(one, SignatureKind.Call)));
    const symbols = api.batch(...plain.map(one => one.getSymbol.gen()));
    const properties = members ? api.batch(...plain.map(one => checker.getPropertiesOfType.gen(one))) : [];
    fresh.forEach((one, i) => {
      const name = symbols[i]?.name ?? "";
      kinds.set(one.id, { name, ends: name === "EventRef" || signatures[i]!.some(own => own.parameters.length === 0), has: new Set(properties[i]?.map(own => own.name)) });
    });
    return types.map(one => kinds.get(one.id)!);
  };
  const owns = ({ name, has }: Kind) => owners.has(name) || has.has("own") && has.has("ended");
  const receiver = ({ call }: Discarded) => ts.isPropertyAccessExpression(call.expression) ? call.expression.expression : undefined;

  const given = listeners.map(one => receiver(one) ?? one.call.expression), options = listeners.flatMap(one => one.call.arguments?.[2] ?? []);
  const heard = ask([...given, ...options], true), bounded = new Set(options.filter((_, i) => ["signal", "once"].some(name => heard[given.length + i]!.has.has(name))));
  listeners.forEach((one, i) => { if (!heard[i]!.has.has("closest") && !bounded.has(one.call.arguments?.[2]!)) report(one); });

  const results = ask(calls.map(one => one.call), false), started = calls.filter(({ call }) => ts.isNewExpression(call) || starters.has(nameOf(call.expression)));
  const closing = ask(started.map(one => one.call), true), open = new Set(started.filter((_, i) => enders.some(name => closing[i]!.has.has(name))));
  const ending = calls.filter((one, i) => results[i]!.ends || open.has(one));
  const parties = ending.map(one => [receiver(one), ...one.call.arguments ?? []].filter(node => node !== undefined));
  const kinds = ask(parties.flat(), true);
  let at = 0;
  ending.forEach((one, i) => {
    const mine = kinds.slice(at, at += parties[i]!.length), from = receiver(one);
    if (mine.some((kind, n) => owns(kind) || kind.name === "Stay" && !(from && n === 0)) || one.call.arguments?.some(arg => property(arg, "signal"))) return;
    if (from && ts.isIdentifier(from) && (mine[0]!.name === "Stay" || mine[0]!.name === "Context") && handedOver(one.call, from, mine[0]!.name)) return;
    report(one);
  });
  return found;
}
