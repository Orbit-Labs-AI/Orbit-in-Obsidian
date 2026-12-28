import * as ts from "typescript/ast";
import { API } from "typescript/sync";
import type { FeatureId } from "./types.ts";

const TEST_CALLERS = new Set(["test", "it", "describe", "suite"]);

function isTestCallee(expr: ts.Expression): boolean {
  if (ts.isIdentifier(expr)) return TEST_CALLERS.has(expr.text);
  if (ts.isPropertyAccessExpression(expr) && ts.isIdentifier(expr.expression)) {
    return TEST_CALLERS.has(expr.expression.text);
  }
  return false;
}

function propName(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteralLikeNode(name)) return name.text;
  return undefined;
}

function collectFromSourceFile(sourceFile: ts.SourceFile, ids: Set<string>): void {
  const walk = (node: ts.Node) => {
    if (ts.isCallExpression(node) && isTestCallee(node.expression) && node.arguments.length >= 2) {
      const options = node.arguments[1];
      if (options && ts.isObjectLiteralExpression(options)) {
        for (const prop of options.properties) {
          if (!ts.isPropertyAssignment(prop) || propName(prop.name) !== "tags") continue;
          if (!ts.isArrayLiteralExpression(prop.initializer)) continue;
          for (const elem of prop.initializer.elements) {
            if (ts.isStringLiteralLikeNode(elem) && elem.text.trim()) ids.add(elem.text);
          }
        }
      }
    }
    node.forEachChild(walk);
  };
  walk(sourceFile);
}

export function taggedFeatures(source: string, fileName = "test.ts"): FeatureId[] {
  const ids = new Set<string>();
  const api = new API();
  try {
    const lease = api.createSourceFile(fileName, source);
    try {
      collectFromSourceFile(lease.sourceFile, ids);
    } finally {
      lease.dispose();
    }
  } finally {
    api.close();
  }
  return [...ids].sort() as FeatureId[];
}

export function taggedFeaturesMany(files: readonly { readonly testFile: string; readonly source: string }[]): Map<string, FeatureId[]> {
  const out = new Map<string, FeatureId[]>();
  if (!files.length) return out;
  const api = new API();
  try {
    for (const { testFile, source } of files) {
      const ids = new Set<string>();
      const lease = api.createSourceFile(testFile, source);
      try {
        collectFromSourceFile(lease.sourceFile, ids);
      } finally {
        lease.dispose();
      }
      if (ids.size) out.set(testFile, [...ids].sort() as FeatureId[]);
    }
  } finally {
    api.close();
  }
  return out;
}
