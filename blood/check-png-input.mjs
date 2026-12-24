import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pngInput } from "../cli/src/png-input.ts";
import { sheetCoverage } from "../cli/src/sheet-coverage.ts";
import site from "../examples/site-plan.ts";
import { createDrawing, readTextFont, toSVG } from "../src/index.ts";
import { pngInputAPI } from "./png-input.mjs";
import { rasterSamples } from "./check-raster-samples.mjs";

function refused() {
  assert.fail("PNG operation fell back to the command");
}

function checkSource(api) {
  const file = "JetBrainsMono-Regular.ttf";

  const font = readTextFont(
    file,
    readFileSync(new URL("../cli/assets/fonts/" + file, import.meta.url)),
  );

  const faces = [
    {
      family: "Arial, Helvetica, sans-serif",
      face: "Alternate",
      file,
      capHeight: 0.703125,
      bold: { file, capHeight: 0.728 },
    },
    { family: 'A<&"', face: 'B<&"', file, capHeight: 0.625 },
    { family: 'B<&"', face: 'C<&"', file, capHeight: 0.63 },
  ];

  function compare(svg, width, used = faces) {
    const args = [svg, width, used, font.capHeight];
    const expected = pngInput(...args);
    assert.deepStrictEqual(api.pngInput(...args, refused), expected);
  }

  const plan = toSVG(site);
  const page = toSVG(site, { layout: "C-101" });

  for (const width of [397, 1200, 3072]) {
    compare(plan, width);
    compare(page, width);
  }

  const drawing = createDrawing();
  drawing.text([1, 1], "Åβ 北");
  drawing.line([1, 0], [23, 45]);
  drawing.image("photo.png", [5, 1], { pixels: [17, 11], width: 3, transparent: true });
  compare(toSVG(drawing.build(), { images: { "photo.png": rasterSamples().at(-1) } }), 512);
  compare(toSVG(drawing.build(), { strokeWidth: 1.25 }), 907, []);

  const sample =
    '<svg viewBox="-2 -5 35.5 18"><g stroke-width=".2" stroke-width="0.1">' +
    '<text font-weight="bold" font-size="4" font-family="Arial, Helvetica, sans-serif" data-height="2">B</text>' +
    '<text font-size="7" font-family="A&lt;&amp;&quot;" data-height=".25">A</text>' +
    '<text font-size="9" font-family="A&lt;&amp;&quot;">Legacy</text>' +
    '<text font-weight="bold" font-size="1" font-family="Other" data-height="1e-5">Fallback</text>' +
    '<path stroke-width="2.75"/></g></svg>';

  compare(sample, 601);
  compare(sample.replace("<svg ", '<svg data-layout="A" '), 601);

  for (const scale of ["25.4", "0.03937007874", "1"])
    compare(sample.replace("<svg ", `<svg data-layout="A" data-plot-scale="${scale}" `), 601);
  compare(sample, 601, [...faces, { ...faces[1], face: "Final" }]);
  const replacement = [{ ...faces[1], face: "$&" }];
  assert.deepStrictEqual(
    api.pngInput(sample, 601, replacement, font.capHeight, pngInput),
    pngInput(sample, 601, replacement, font.capHeight),
  );
  compare('\ufeff<svg ><g ><path stroke-width="-0"/></g></svg>', 700);
  compare('<svg viewBox="0 0 8 10"><g stroke-width="0"><path stroke-width=".25"/></g></svg>', 200);
  compare(
    '<svg ><g stroke-width="1">' + '<path stroke-width="1"/>'.repeat(1000) + "</g></svg>",
    1301,
  );

  for (const svg of [
    "<svg \ud800",
    '<svg viewBox="0 0 0 12" stroke-width="1"/>',
    '<svg stroke-width="bad"/>',
  ]) {
    assert.deepStrictEqual(
      api.pngInput(svg, 200, [], font.capHeight, pngInput),
      pngInput(svg, 200, [], font.capHeight),
    );
  }

  let reads = 0;

  const accessor = {
    get family() {
      reads++;
      throw new Error("font read");
    },
  };

  assert.throws(() => api.pngInput(plan, 800, [accessor], font.capHeight, pngInput), /font read/);
  assert.equal(reads, 1);
}

function checkPixels(api) {
  function mask(width, height, across, down, ink) {
    const pixels = Buffer.alloc(width * height * 4 + 20, 255).subarray(9, -11);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = 4 * (y * width + x);
        pixels[i + ((x + y) % 3)] = ink(x, y) ? 244 : 245;
        pixels[i + 3] = x % 2 ? 255 : 0;
      }
    }

    const held = Buffer.from(pixels);
    const args = [pixels, width, height, across, down];
    const expected = sheetCoverage(...args);
    const actual = api.sheetCoverage(...args, refused);
    assert.deepStrictEqual(actual, expected);
    assert.deepStrictEqual(pixels, held);

    return actual;
  }

  mask(1, 1, 1, 1, () => true);
  mask(19, 2, 23.1234565, 0.01, () => false);
  mask(3, 4, 11, 17, (x, y) => x === 2 && y === 3);
  mask(257, 119, 36, 24, (x, y) => x === 50 || y === 31 || (x >= 140 && y < 62));
  mask(97, 203, 8.5, 11, (x, y) => (x * 23 + y * 11) % 101 === 0);
  const three = mask(48, 48, 8, 8, (x) => x % 12 === 11);
  assert.equal(three.empty.length, 3);
  mask(48, 48, 0.0000015, 0.0000005, () => false);
  mask(123, 81, 5.5, 48, (x, y) => y === 0 || x === 122);
  const short = new Uint8Array([255, 255]);
  assert.deepStrictEqual(
    api.sheetCoverage(short, 1, 1, 1, 1, sheetCoverage),
    sheetCoverage(short, 1, 1, 1, 1),
  );
}

export function checkPngInput(call) {
  const hits = new Set();

  const api = pngInputAPI((name, ...args) => {
    const reply = call(name, ...args);

    if (reply?.length > 4) hits.add(name);

    return reply;
  });

  checkSource(api);
  checkPixels(api);
  assert.deepStrictEqual(hits, new Set(["tsdraft_png_input", "tsdraft_coverage"]));

  for (const name of hits) {
    assert.equal(call(name, new Uint8Array(3), 1024, true), undefined);
    assert.equal(call(name, new Uint8Array(28), 3, true), undefined);
  }
}
