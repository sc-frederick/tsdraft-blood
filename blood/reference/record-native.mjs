// The native library with every call given to record.mjs.
import { dlopen } from "node:ffi";
import { join } from "node:path";
import { createEngine, result, symbols } from "../engine.mjs";

function library() {
  const signature = { arguments: ["buffer", "uint64", "buffer", "uint64"], return: "uint32" };
  const path = join(import.meta.dirname, "../dist/tsdraft.so");
  return dlopen(path, Object.fromEntries(symbols.map((name) => [name, signature]))).functions;
}

const functions = library();
const scratch = new Uint8Array(65536);

function plain(symbol, input, capacity, optional) {
  // Always a clean buffer, so nothing from an earlier call is saved.
  const small = capacity <= scratch.length;
  const output = small ? scratch.subarray(0, capacity).fill(0) : new Uint8Array(capacity);
  const written = functions[symbol](input, BigInt(input.length), output, BigInt(capacity));

  return result(symbol, output, written, optional);
}

function recorded(symbol, input, capacity, optional) {
  // Copy first. A caller may reuse its buffer.
  const given = Buffer.from(input);
  const output = plain(symbol, input, capacity, optional);
  globalThis.recordCall(symbol, given, capacity, output);

  return output;
}

export const nativeEngine = (make = createEngine) => make(recorded);

// The WebAssembly build runs the same code. Record it once.
export const wasmEngine = (_bytes, make = createEngine) =>
  make.name === "checkedEngine" ? createEngine(plain) : make(recorded);
