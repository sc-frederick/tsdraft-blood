import assert from "node:assert/strict";
import { decompress } from "../src/read/dwg/lz77.ts";
import { DEFAULT_PAGE_SIZE } from "../src/write/dwg/container.ts";
import { compress, encodeTokens } from "../src/write/dwg/lz77.ts";

export function checkDecode(engine) {
  function check(encoded, size) {
    const { data } = decompress(encoded, size);
    assert.deepEqual(engine.decompressPage(encoded, size), data, "decoded page of length " + size);
  }

  function reject(encoded, size) {
    assert.throws(() => decompress(encoded, size));
    assert.throws(() => engine.decompressPage(encoded, size));
  }

  // Use offset views and both literal-heavy and repetitive pages.
  let seed = 73;

  for (const size of [4, 5, 17, 18, 19, 273, 274, 512, 4096, 16384, DEFAULT_PAGE_SIZE]) {
    for (const mask of [0, 3, 255]) {
      const page = new Uint8Array(size);

      for (let i = 0; i < size; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        page[i] = (seed >>> 24) & mask;
      }

      const encoded = compress(page);
      const view = new Uint8Array(encoded.length + 7).subarray(7);
      view.set(encoded);
      check(view, size);
      reject(view, size - 1);

      if (size < DEFAULT_PAGE_SIZE) reject(view, size + 1);
    }
  }

  // Force match forms independently of the writer's choice of cheapest parse.
  for (const distance of [1, 4, 1024, 1025, 16384, 16385, 24579]) {
    const literals = Math.max(4, distance);

    for (const length of [3, 4, 9, 10, 14, 15, 33, 34, 264, 265, 288, 289]) {
      if (distance > 16384 && length === 3) continue;
      const tail = length % 6;
      const size = literals + length + tail;
      const page = Uint8Array.from({ length: size }, (_, i) => (i * 37) ^ (i >> 8));

      const encoded = encodeTokens(page, [
        { literals, length, distance },
        { literals: tail, length: 0, distance: 0 },
      ]);

      check(encoded, size);
    }
  }

  // The reader accepts a bare terminator and ignores any padding after it.
  const stream = Uint8Array.of(1, 65, 66, 67, 68, 0x9e, 0, 88, 89, 0x11);
  check(stream, 14);
  check(Uint8Array.of(...stream, 0xff), 14);

  for (let end = 0; end < stream.length; end++) reject(stream.subarray(0, end), 14);

  const start = [1, 65, 66, 67, 68];
  reject(Uint8Array.of(...start, 1, ...start, 0x11), 8);
  reject(Uint8Array.of(...start, 0x40, 1, 0x11), 7);
  reject(Uint8Array.of(...start, 0x21, 0), 7);
  reject(Uint8Array.of(...start, 0x20, 0, 0), 512);
  reject(new Uint8Array(256), DEFAULT_PAGE_SIZE);

  // A far match can reach exactly 0x4000 bytes back. The writer normally
  // uses a mid match there. Bit 3 would reach before the start of this page.
  const history = [...start, 0x20, ...new Uint8Array(64), 27, 12, 0];
  check(Uint8Array.of(...history, 0x12, 0, 0, 0x11), 16388);
  reject(Uint8Array.of(...history, 0x1a, 0, 0, 0x11), 16388);

  // These limits belong to data pages, while the TS reader also handles maps.
  assert.throws(() => engine.decompressPage(Uint8Array.of(0x11), 0));
  const oversized = compress(new Uint8Array(DEFAULT_PAGE_SIZE + 1));
  assert.throws(() => engine.decompressPage(oversized, DEFAULT_PAGE_SIZE + 1));
}
