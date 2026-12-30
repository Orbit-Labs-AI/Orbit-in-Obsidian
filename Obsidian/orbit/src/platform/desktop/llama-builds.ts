/** The build of llama.cpp that Orbit fetches when a computer has none. The addresses are pinned: nothing looks for a newer build. */
export const llamaBuild = { name: "llama.cpp b13805", licence: "MIT" } as const;

export interface LlamaBuild {
  /** Where the official build lies, and what its bytes and their SHA-256 are. */
  readonly url: string;
  readonly bytes: number;
  readonly sha256: string;
  /** What the files that Orbit keeps of it take on disk. */
  readonly kept: number;
}

/** By system, as `process.platform` and `process.arch` name it. A system that is not listed gets no build, and is told so. */
export const llamaBuilds: Readonly<Record<string, LlamaBuild>> = {
  "darwin-arm64": { url: "https://github.com/ggml-org/llama.cpp/releases/download/b13805/llama-b13805-bin-macos-arm64.tar.gz", bytes: 17_971_972, sha256: "5b5650479549b1f7d0d0a72d3155908a367d853402b3793b78609d8e15c6841b", kept: 36_323_150 },
  "linux-x64": { url: "https://github.com/ggml-org/llama.cpp/releases/download/b13805/llama-b13805-bin-ubuntu-x64.tar.gz", bytes: 24_877_904, sha256: "6c2631f792b1e86b9da1f8b9863b8013029a0a435f6091ce5f2c0c598261fad4", kept: 50_909_134 },
  "win32-x64": { url: "https://github.com/ggml-org/llama.cpp/releases/download/b13805/llama-b13805-bin-win-cpu-x64.zip", bytes: 27_822_940, sha256: "af28a189f4e95251f042aae6cca8a7574164f8bab1f3884db5403ef808d5a1fd", kept: 56_579_357 },
};

export const buildFor = (platform = process.platform, arch = process.arch): LlamaBuild | undefined => llamaBuilds[`${platform}-${arch}`];
