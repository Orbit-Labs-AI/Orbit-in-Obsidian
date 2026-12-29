import { createContext, createElement } from "preact";
import type { Child } from "./component.ts";

export interface SurfacePlaceInfo {
  readonly kind: "view" | "dialog";
  readonly features: readonly string[];
}

export const SurfacePlace = createContext<SurfacePlaceInfo | null>(null);

export function withSurfacePlace(info: SurfacePlaceInfo, child: Child): Child {
  return createElement(SurfacePlace.Provider, { value: info }, child);
}
