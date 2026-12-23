// Build valid streams covering all five row filters and the seven Adam7 passes.
// Use the same compressed bytes as inputs to the two independent PNG decoders.
import { crc32, deflateSync } from "node:zlib";

export function chunk(name, bytes) {
  const result = Buffer.alloc(bytes.length + 12);
  result.writeUInt32BE(bytes.length);
  result.write(name, 4);
  result.set(bytes, 8);
  result.writeUInt32BE(crc32(result.subarray(4, -4)), result.length - 4);

  return result;
}

function samplePng(color, depth, interlace) {
  const width = 17,
    height = 11;

  const bits = depth * [1, 0, 3, 1, 2, 0, 4][color];
  const n = Math.min(256, 2 ** depth);

  const parts = [
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", [0, 0, 0, width, 0, 0, 0, height, depth, color, 0, 0, interlace]),
  ];

  if (color === 3)
    parts.push(
      chunk("PLTE", Buffer.from(Array.from({ length: n * 3 }, (_, i) => i * 73))),
      chunk("tRNS", [0, 20, 200]),
    );

  if (color === 0 || color === 2) parts.push(chunk("tRNS", Buffer.alloc(color === 0 ? 2 : 6)));
  const rows = [];

  const passes = interlace
    ? [
        [0, 0, 8, 8],
        [4, 0, 8, 8],
        [0, 4, 4, 8],
        [2, 0, 4, 4],
        [0, 2, 2, 4],
        [1, 0, 2, 2],
        [0, 1, 1, 2],
      ]
    : [[0, 0, 1, 1]];

  for (const [x, y, dx, dy] of passes) {
    const stride = Math.ceil((Math.ceil((width - x) / dx) * bits) / 8);

    for (let row = y; row < height; row += dy) {
      const data = Buffer.alloc(stride + 1);
      data[0] = row % 5;

      for (let i = 1; i <= stride; i++) data[i] = (i + row) * 73;
      rows.push(data);
    }
  }

  const compressed = deflateSync(Buffer.concat(rows));
  parts.push(
    chunk("IDAT", compressed.subarray(0, 5)),
    chunk("IDAT", compressed.subarray(5)),
    chunk("IEND", []),
  );

  return Buffer.concat(parts);
}

export function rasterSamples() {
  const files = [];

  for (const [color, depths] of [
    [0, [1, 2, 4, 8, 16]],
    [2, [8, 16]],
    [3, [1, 2, 4, 8]],
    [4, [8, 16]],
    [6, [8, 16]],
  ]) {
    for (const depth of depths)
      for (const interlace of [0, 1]) files.push(samplePng(color, depth, interlace));
  }

  return files.map((file) => new Uint8Array(file));
}
