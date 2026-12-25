import { readFileSync } from "node:fs";
import { compressPage } from "./container.mjs";
import { nativeEngine } from "./native.mjs";
import { wasmEngine } from "./wasm.mjs";

const compressor = (call) => (page) => compressPage(page, call);

export function nativeCompressor() {
  return nativeEngine(compressor);
}

export async function wasmCompressor() {
  const bytes = readFileSync(new URL("./dist/tsdraft.wasm", import.meta.url));

  return wasmEngine(bytes, compressor);
}
