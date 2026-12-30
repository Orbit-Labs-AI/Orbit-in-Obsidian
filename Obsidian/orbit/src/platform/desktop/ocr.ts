import { stat } from "node:fs/promises";
import type { Ocr, OcrPauseGate, ProcessOpenCommand, Processes } from "../../contracts/services.ts";
import { Refusal } from "../../kernel/index.ts";

const STOP = { en: "Reading stopped.", zh: "读取已停止。" };
const NO_READER = { en: "Local text recognition is not available on this computer.", zh: "这台电脑不支持本地文字识别。" };
const TOO_LARGE = { en: "The recognized text is too long.", zh: "识别出的文字过长。" };
const BAD_IMAGE = { en: "Local text recognition could not read this picture.", zh: "本地文字识别无法读取这张图片。" };
const TIMEOUT = { en: "Local text recognition took too long.", zh: "本地文字识别超时。" };
const MAX_TEXT = 512_000;

async function defaultExists(path: string): Promise<boolean> {
  if (!path) return false;
  try { return (await stat(path)).isFile(); }
  catch { return false; }
}

export function createDesktopOcr(options: {
  readonly processes: Processes;
  readonly command: (image: Uint8Array) => ProcessOpenCommand;
  readonly binary: string;
  readonly platform: string;
  readonly exists?: (path: string) => Promise<boolean>;
  readonly gate?: OcrPauseGate | undefined;
  readonly timeoutMs?: number;
  readonly report?: (error: unknown) => void;
}): Ocr {
  const kind = options.platform === "win32" ? "winrt-ocr-1" : options.platform === "darwin" ? "vision-fast-1" : "none";
  const exists = options.exists ?? defaultExists;
  const timeoutMs = options.timeoutMs ?? 20_000;
  let checked: Promise<boolean> | undefined;
  let chain: Promise<unknown> = Promise.resolve();

  const supported = (): Promise<boolean> => {
    if (options.platform !== "darwin" && options.platform !== "win32") return Promise.resolve(false);
    return checked ??= exists(options.binary).catch(() => false);
  };

  const once = async (image: Uint8Array, signal: AbortSignal): Promise<string> => {
    if (signal.aborted) throw new Refusal("stopped", STOP);
    if (!await supported()) throw new Refusal("no-reader", NO_READER);
    if (signal.aborted) throw new Refusal("stopped", STOP);
    const limit = AbortSignal.timeout(timeoutMs);
    const proc = new AbortController();
    const runSignal = AbortSignal.any([signal, proc.signal, limit]);
    const child = options.processes.open(options.command(image), runSignal);
    const close = child.closeInput?.();
    if (close) void close.catch(() => undefined);
    try {
      const work = (async () => {
        const decoder = new TextDecoder("utf-8");
        let text = "";
        try {
          for await (const chunk of child.out) {
            text += decoder.decode(chunk, { stream: true });
            if (text.length > MAX_TEXT) throw new Refusal("too-large", TOO_LARGE);
          }
          text += decoder.decode();
          const code = await child.ended;
          if (signal.aborted) throw new Refusal("stopped", STOP);
          if (runSignal.aborted) throw new Refusal("damaged", TIMEOUT);
          if (code === 3) throw new Refusal("no-reader", NO_READER);
          if (code !== 0) throw new Refusal("damaged", BAD_IMAGE);
          return text.replace(/\r?\n$/, "");
        } catch (error) {
          if (signal.aborted) throw new Refusal("stopped", STOP);
          if (runSignal.aborted && !(error instanceof Refusal && error.code === "too-large")) throw new Refusal("damaged", TIMEOUT);
          throw error;
        }
      })();
      const aborted = new Promise<never>((_resolve, reject) => {
        const stop = () => reject(signal.aborted ? new Refusal("stopped", STOP) : new Refusal("damaged", TIMEOUT));
        if (runSignal.aborted) stop();
        else runSignal.addEventListener("abort", stop, { once: true });
      });
      return await Promise.race([work, aborted]);
    } catch (error) {
      proc.abort();
      if (signal.aborted) throw new Refusal("stopped", STOP);
      throw error;
    } finally {
      await child.ended.catch(() => undefined);
    }
  };

  return {
    kind,
    ...(options.gate ? { gate: options.gate } : {}),
    supported,
    async report(error: unknown) { options.report?.(error); },
    recognize(image, signal) {
      const task = chain.then(() => once(image, signal), () => once(image, signal));
      chain = task.then(() => undefined, () => undefined);
      return task;
    },
  };
}
