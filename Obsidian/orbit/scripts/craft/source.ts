import type * as ts from "typescript/ast";

export type Source = { readonly file: string; readonly tree: ts.SourceFile };
export type Spot = { readonly file: string; readonly line: number; readonly what: string; readonly size?: number };

export const lineOf = (tree: ts.SourceFile, node: ts.Node) => tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1;
