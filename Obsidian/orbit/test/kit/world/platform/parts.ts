// Heavy parts travel inside main.js as compressed text, because no other file of a plugin reaches every device.
const bytes = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text), one => one.charCodeAt(0));
const through = (data: Uint8Array<ArrayBuffer>, how: TransformStream<BufferSource, Uint8Array>): Promise<Uint8Array<ArrayBuffer>> => new Response(new Blob([data]).stream().pipeThrough(how as any)).bytes() as any;

export const unpack = async (packed: string): Promise<string> => new TextDecoder().decode(await through(bytes(packed), new DecompressionStream("deflate-raw") as any));

export function part<T>(packed: string, require: (name: string) => unknown = () => { throw new Error("this part needs nothing from outside"); }): () => Promise<T> {
  let ready: Promise<T> | undefined;
  return () => ready ??= unpack(packed).then(code => {
    const module = { exports: {} as T };
    new Function("module", "exports", "require", code)(module, module.exports, require);
    return module.exports;
  }).catch(error => { ready = undefined; throw error; });
}
