// Experimental Node 26 FFI on 64-bit Linux. Keep native imports out of wasm.mjs.
import { dlopen } from "node:ffi";
import { fileURLToPath } from "node:url";
import { result, symbols } from "./calls.mjs";
import { createEngine } from "./engine.mjs";
import { holding } from "./held.mjs";

export function nativeEngine(make = createEngine) {
  const path = fileURLToPath(new URL("./dist/tsdraft.so", import.meta.url));

  const signature = {
    arguments: ["buffer", "uint64", "buffer", "uint64"],
    return: "uint32",
  };

  const library = dlopen(path, Object.fromEntries(symbols.map((name) => [name, signature])));
  const scratch = new Uint8Array(65536);

  const call = holding((symbol, input, capacity, optional) => {
    const output =
      capacity <= scratch.length ? scratch.subarray(0, capacity) : new Uint8Array(capacity);

    const written = library.functions[symbol](
      input,
      BigInt(input.length),
      output,
      BigInt(capacity),
    );

    return result(symbol, output, written, optional);
  });

  return make(call);
}
