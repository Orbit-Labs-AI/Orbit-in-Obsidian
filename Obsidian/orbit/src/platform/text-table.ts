import { unpack } from "./worker.ts";

declare const ORBIT_PACKED_TEXT: string;
declare let ORBIT_TEXT_TABLE: readonly string[];

ORBIT_TEXT_TABLE = JSON.parse(new TextDecoder().decode(unpack(ORBIT_PACKED_TEXT)));
