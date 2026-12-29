import type { MetricsCommand } from "../contracts/metrics.ts";
import { program } from "./metrics/protocol.ts";

const receive = program(reply => self.postMessage(reply));
self.onmessage = ({ data }: MessageEvent<MetricsCommand>) => { void receive(data); };
