// Six large photos in one set are more than Blood holds at once, so TypeScript
// plots them. Their file must be the one src/pdf.ts gives, natively and on Wasm.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import { createDrawing, svgToPDF, toSVG } from "../src/index.ts";
import { createEngine } from "./engine.mjs";
import { wasmCaller } from "./load.mjs";
import { nativeEngine } from "./native.mjs";

const [width, height] = [4000, 3000];

// Each has its own see-through color, in a file small enough for a picture to hold.
function photo(shade) {
  const pixels = Buffer.alloc((4 * width + 1) * height, Uint8Array.of(9, shade, 200, 128));

  for (let row = 0; row < height; row++) pixels[row * (4 * width + 1)] = 0;

  const chunk = (name, data) => {
    const body = Buffer.concat([Buffer.from(name), data]);
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));

    return Buffer.concat([size, body, sum]);
  };

  const head = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 6, 0, 0, 0]);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);

  return Buffer.concat([
    Buffer.from("\x89PNG\r\n\x1a\n", "latin1"),
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(pixels, { level: 1 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const d = createDrawing({ units: "in" });
const images = {};

for (let i = 0; i < 6; i++) {
  const name = `${i}.png`;
  images[name] = new Uint8Array(photo(20 * i));
  d.layout(`P${i}`, { paper: "ANSI A" }, () =>
    d.image(name, [1, 1], { pixels: [width, height], width: 6 }),
  );
}

const drawing = d.build();
const pictures = drawing.layouts.map(({ name }) => toSVG(drawing, { layout: name, images }));

const engines = {
  native: nativeEngine(),
  Wasm: createEngine(wasmCaller(readFileSync(new URL("./dist/tsdraft.wasm", import.meta.url)))),
};

for (const deflate of [(bytes) => deflateSync(bytes, { level: 1 }), undefined]) {
  const want = Buffer.from(svgToPDF(pictures, { deflate }));

  for (const [name, engine] of Object.entries(engines)) {
    const label = `${name} ${deflate ? "with" : "without"} a compressor`;
    assert.ok(want.equals(engine.svgToPDF(pictures, { deflate })), label);

    if (deflate) assert.ok(want.equals(engine.toPDF(drawing, { images, deflate })), label);
  }
}

console.log("Six large photos gave the same files natively and on Wasm.");
