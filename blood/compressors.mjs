import { readFileSync } from "node:fs";
import { nativeEngine } from "./native.mjs";
import { wasmEngine } from "./wasm.mjs";

export function nativeCompressor() {
  return nativeEngine().compressPage;
}

export async function wasmCompressor() {
  const bytes = readFileSync(new URL("./dist/tsdraft.wasm", import.meta.url));

  return (await wasmEngine(bytes)).compressPage;
}
