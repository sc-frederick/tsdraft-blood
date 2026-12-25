import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FONTS, lineSpacing, measureText, readTextFont, textStartOffset } from "../src/index.ts";
import { layoutText } from "../src/measure.ts";
import { FONT_METRICS_RANGES } from "../src/font-metrics.ts";
import { measureAPI } from "./measure.mjs";

const file = "JetBrainsMono-Regular.ttf";

const fileFont = readTextFont(
  file,
  readFileSync(new URL(`../cli/assets/fonts/${file}`, import.meta.url)),
);

export function checkMeasure(call) {
  const engine = measureAPI(call);

  for (const height of [0, -0, 0.09375, 2.5, -3, Number.MAX_VALUE, NaN, Infinity]) {
    assert.equal(engine.lineSpacing(height), lineSpacing(height));
  }

  const labels = [];

  function check(text) {
    assert.deepEqual(engine.layoutText(text), layoutText(text));
    assert.deepEqual(engine.measureText(text), measureText(text));
    assert.deepEqual(engine.textStartOffset(text), textStartOffset(text));
    labels.push(text);
  }

  check({ value: "GENERAL NOTES", height: 0.125 });
  check({ value: "6%%c PVC  @  2%%D   %%p0.05", height: 2.5, rotation: 90 });
  check({ value: "A🙂%%d".repeat(12000), height: 1, align: "middle" });

  for (const font of Object.keys(FONTS)) {
    for (const align of ["left", "center", "right", "middle"]) {
      for (const valign of ["baseline", "top", "middle", "bottom"]) {
        check({
          value: 'Åg ~ Ø5/8"  TYP.',
          height: 0.09375,
          font,
          align,
          valign,
          widthFactor: 0.72,
          obliqueAngle: -17.5,
          rotation: -33.12345651,
          at: [33.75, -0.007],
        });
      }
    }
  }

  // Isolate each glyph's bearings and ink. A longer word can hide a bad
  // Middle placement behind a taller capital or a deeper descender.
  const styles = [...Object.keys(FONTS).map((font) => ({ font })), { fileFont }];

  for (const style of styles) {
    const glyphs = [];

    for (const [first, last] of FONT_METRICS_RANGES) {
      for (let code = first; code <= last; code++) {
        const value = String.fromCharCode(code);
        glyphs.push({ ...style, value, height: 1, align: "middle" });
        glyphs.push({ ...style, value: value + "a", height: 1, align: "middle" });
      }
    }

    assert.deepEqual(engine.measureTexts(glyphs), glyphs.map(measureText));

    for (const value of [
      "",
      " ",
      "\u00a0",
      " a",
      "a\u00a0",
      "a b",
      "~",
      "∅",
      "¨",
      "go",
      "_",
      "%%",
      "%%%D",
      "%%P%%c",
      "%%?",
      "\0",
      "λ🚧漢",
      "\ud800A\udc00",
      "x\ny",
    ]) {
      check({ ...style, value, height: 2, align: "middle" });
    }
  }

  for (const extra of [
    { value: ["bad"] },
    { font: "__proto__" },
    { font: {} },
    { fileFont: { ...fileFont } },
    { fileFont: null },
    { align: "bogus", valign: "bad" },
    { obliqueAngle: Infinity, rotation: NaN },
    { widthFactor: -2, height: -0, at: [Infinity, -0] },
    { height: "2" },
    { at: ["3", 2] },
  ]) {
    check({ value: "x", height: 1, ...extra });
  }

  assert.deepEqual(engine.measureTexts([]), []);
  assert.deepEqual(engine.measureTexts(labels), labels.map(measureText));
  // Offsets ignore both rotation and insertion point.
  assert.deepEqual(engine.textStartOffset({ value: "A", height: 1, at: 3, rotation: {} }), [0, 0]);

  for (const text of [null, {}, { value: 42 }, { value: null }, { value: [1] }]) {
    for (const fn of [layoutText, measureText, textStartOffset]) {
      assert.throws(() => fn(text), TypeError);
      assert.throws(() => engine[fn.name](text), TypeError);
    }
  }
}
