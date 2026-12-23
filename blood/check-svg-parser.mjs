import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { createDrawing, svgToPDF, toPDF, toSVG } from "../src/index.ts";
import permit, { xrefs } from "../examples/plan-set/set.ts";

import { countPages } from "./check-page.mjs";

export function checkSVGParser(engine) {
  const pictures = permit.layouts.map(({ name }) => toSVG(permit, { layout: name, xrefs }));
  const options = { deflate: deflateSync };
  const expected = svgToPDF(pictures, options);
  const before = countPages(engine);
  assert.deepEqual(engine.svgToPDF(pictures, options), expected, "parsed permit set");
  assert.deepEqual(engine.toPDF(permit, { ...options, xrefs }), expected, "plotted permit set");

  if (before !== undefined)
    assert.equal(
      countPages(engine) - before,
      2 * pictures.length,
      "all permit sheets written in Blood",
    );

  const drawing = createDrawing({ units: "in" });
  drawing.layout("A", { paper: "ANSI A" }, () => {
    drawing.text([1, 2], "Café & <Ø>", { height: 0.25 });
    drawing.line([1, 2], [3, 4]);
  });

  const built = drawing.build();
  const sheet = toSVG(built, { layout: "A" });

  const unicode = sheet
    .replace("<svg ", '<svg\u2003data-note="é中🚀<>&amp;"\t')
    .replace(/<text ([^>]*)>[^<]*/, "<text $1>  🚀\uFEFF中\uD800 &quot;&#9;&#10; &amp;lt; ")
    .replace('<line x1="1"', '<line\nx1="2" data-_:9="" x1="1"')
    .replace("</svg>", "</svg\u00a0>");

  const mixed = [unicode, sheet, unicode];

  assert.deepEqual(engine.svgToPDF(mixed), svgToPDF(mixed), "Unicode, entities and repeated names");
  assert.deepEqual(engine.toPDF([{ drawing: built, layout: "A" }]), toPDF(built));

  // Compare the complete first diagnostic, including its page and UTF-16 position.
  for (const invalid of [
    "",
    unicode + "<",
    unicode.replace('x1="1"', "x1='1'"),
    sheet.replace("<text ", '<text data-a=""data-b="" '),
    sheet.replace("<text ", '<text data-a="'),
    sheet.replace("</text>", '</text data-a="">'),
    sheet.replace("</text>", "<g/></text>"),
    sheet.replace("</g>", "</svg>"),
    sheet.replace("<line ", "<unknown ") + "<",
    sheet.replace("<line ", '<line data-a="&bad;" unknown="" '),
    sheet.replace("<line ", '<line unknown="" data-a="&bad;" '),
    sheet.replace("</svg>", "🚀</svg>"),
    sheet.replace("</text>", "&bad;</text>"),
  ]) {
    const pages = [sheet, invalid];

    assert.throws(
      () => svgToPDF(pages),
      (error) => {
        assert.ok(error instanceof RangeError);
        assert.throws(() => engine.svgToPDF(pages), { name: error.name, message: error.message });

        return true;
      },
    );
  }
}
