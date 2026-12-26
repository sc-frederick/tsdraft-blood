// Internal to the package. Only wasm.mjs is a public entry.
import { failedAllocations, result, symbols } from "./calls.mjs";
import { holding } from "./held.mjs";

// The instance owns a reusable pair of page buffers. Larger requests are
// freed on return, after copying the result out of linear memory.
export function callerOf(wasm) {
  for (const name of symbols) {
    if (!wasm[name]) throw new Error("Missing Blood export " + name);
  }

  wasm.__wasm_call_ctors();
  const scratchSize = 65536;
  const scratch = wasm.blood_alloc(scratchSize, 16) >>> 0;

  if (!scratch) throw new RangeError("Cannot allocate Blood page buffers");

  return holding((symbol, input, capacity, optional) => {
    const size = input.length + capacity;

    if (size > 0xffffffff) throw new RangeError("Request exceeds WebAssembly address space");
    const ptr = size <= scratchSize ? scratch : wasm.blood_alloc(size, 16) >>> 0;

    if (!ptr) {
      const error = new RangeError("Cannot allocate Blood buffers");
      failedAllocations.set(error, capacity);

      throw error;
    }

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
}

// Node can compile without waiting, so an engine there can leave loading to
// its first call. A program that only builds a drawing never pays for it.
export function lazyCaller(load) {
  let call;

  return (...args) => (call ??= load())(...args);
}

export function wasmCaller(bytes) {
  return callerOf(new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports);
}
