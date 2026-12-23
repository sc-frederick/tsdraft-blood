// Adapters for writeDwg's synchronous compressPage hook. A returned page must
// survive the next call, so each adapter copies its result out of scratch space.
import { dlopen } from "node:ffi";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DEFAULT_PAGE_SIZE } from "../src/write/dwg/container.ts";

const capacity = DEFAULT_PAGE_SIZE + 4 + Math.ceil((DEFAULT_PAGE_SIZE - 18) / 255);

function checkPage(page) {
  if (!(page instanceof Uint8Array) || page.length < 4 || page.length > DEFAULT_PAGE_SIZE) {
    throw new RangeError("Expected a DWG data page of 4 to 29,696 bytes");
  }
}

function result(buffer, length) {
  if (!length || length > capacity) throw new Error("Blood failed to compress a DWG page");

  return buffer.slice(0, length);
}

export function nativeCompressor() {
  const path = fileURLToPath(new URL("./dist/compress.so", import.meta.url));

  const library = dlopen(path, {
    tsdraft_compress_page: {
      arguments: ["buffer", "uint64", "buffer", "uint64"],
      return: "uint32",
    },
  });

  const output = new Uint8Array(capacity);

  return (page) => {
    checkPage(page);

    const size = library.functions.tsdraft_compress_page(
      page,
      BigInt(page.length),
      output,
      BigInt(capacity),
    );

    return result(output, size);
  };
}

export async function wasmCompressor() {
  const bytes = readFileSync(new URL("./dist/compress.wasm", import.meta.url));
  const { instance } = await WebAssembly.instantiate(bytes);
  const wasm = instance.exports;
  wasm.__wasm_call_ctors();
  // Reserve both slices for the lifetime of this instance.
  const input = wasm.blood_alloc(DEFAULT_PAGE_SIZE, 16);
  const output = wasm.blood_alloc(capacity, 16);

  if (!input || !output) throw new Error("Could not allocate DWG page buffers");

  return (page) => {
    checkPage(page);
    new Uint8Array(wasm.memory.buffer, input, page.length).set(page);
    const size = wasm.tsdraft_compress_page(input, page.length, output, capacity);

    // The call can grow memory and invalidate earlier views.
    return result(new Uint8Array(wasm.memory.buffer, output, capacity), size);
  };
}
