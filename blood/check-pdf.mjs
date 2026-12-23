import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { createDrawing, svgToPDF, toPDF, toSVG } from "../src/index.ts";
import sitePlan from "../examples/site-plan.ts";
import permitSet, { xrefs } from "../examples/plan-set/set.ts";

export function checkPDF(engine) {
  function check(label, drawing, options) {
    const expected = toPDF(drawing, options);
    assert.deepEqual(engine.toPDF(drawing, options), expected, label);
  }

  check("uncompressed site plan", sitePlan);
  check("compressed permit set with external references", permitSet, {
    xrefs,
    deflate: deflateSync,
  });

  const drawing = createDrawing({ units: "in" });
  drawing.textStyle({ name: "NOTE", font: "Arial" });
  drawing.layout("A", { paper: "ANSI A" }, () => {
    drawing.text([1, 2], "45° ±½ Ø", { height: 0.25, style: "NOTE" });
  });

  const picture = toSVG(drawing.build(), { layout: "A" });
  const pictures = [picture, picture];
  assert.deepEqual(engine.svgToPDF(pictures), svgToPDF(pictures));
  assert.throws(() => engine.svgToPDF([]), /at least one picture/);
  assert.throws(() => engine.toPDF(drawing.build(), { layouts: [] }), /no layout/);

  const font = readFileSync(
    new URL("../cli/assets/fonts/JetBrainsMono-Regular.ttf", import.meta.url),
  );

  check("binary font subset and document title", drawing.build(), {
    fonts: { Arial: font },
    title: "Détail (A)",
  });
}
