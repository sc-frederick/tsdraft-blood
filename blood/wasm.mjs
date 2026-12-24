import { createEngine, result, symbols } from "./engine.mjs";
import { holding } from "./held.mjs";

// Accept bytes so the application controls loading in a browser or in Node.
// The instance owns a reusable pair of page buffers. Larger requests are
// freed on return, after copying the result out of linear memory.
export async function wasmEngine(bytes, make = createEngine) {
  const { instance } = await WebAssembly.instantiate(bytes);
  const wasm = instance.exports;

  for (const name of symbols) {
    if (!wasm[name]) throw new Error("Missing Blood export " + name);
  }

  wasm.__wasm_call_ctors();
  const scratchSize = 65536;
  const scratch = wasm.blood_alloc(scratchSize, 16) >>> 0;

  if (!scratch) throw new RangeError("Cannot allocate Blood page buffers");

  const call = holding((symbol, input, capacity, optional) => {
    const size = input.length + capacity;

    if (size > 0xffffffff) throw new RangeError("Request exceeds WebAssembly address space");
    const ptr = size <= scratchSize ? scratch : wasm.blood_alloc(size, 16) >>> 0;

    if (!ptr) throw new RangeError("Cannot allocate Blood buffers");

    try {
      const out = ptr + input.length;
      new Uint8Array(wasm.memory.buffer, ptr, input.length).set(input);
      const written = wasm[symbol](ptr, input.length, out, capacity) >>> 0;

      // A call may grow memory and invalidate earlier views.
      return result(symbol, new Uint8Array(wasm.memory.buffer, out, capacity), written, optional);
    } finally {
      if (size > scratchSize) wasm.blood_free(ptr, size);
    }
  });

  return make(call);
}
