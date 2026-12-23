import assert from "node:assert/strict";
import { createDrawing } from "../src/index.ts";
import { requestBytes } from "./response.mjs";

const at = [-0, 2.123456789];
const notes = { name: "Notes", font: "Arial", widthFactor: 0.8 };
const shx = { name: "Mark", font: "romans.shx" };

function text(value, options = {}, textStyle, dxf = "R2018") {
  return { op: "text", dxf, layer: "Labels", args: [at, value], options, textStyle };
}

function paragraph(value, options = {}, textStyle) {
  return {
    op: "paragraph",
    dxf: "R2018",
    layer: "Labels",
    args: [value],
    options: { at, ...options },
    textStyle,
  };
}

function reference({ op, dxf, layer, args, options, textStyle }) {
  const d = createDrawing({ dxf });

  if (textStyle) d.textStyle(textStyle);
  d.layer(layer, () => d[op](...args, options));
  const { id: _id, color: _color, ...entity } = d.build().entities[0];

  return entity;
}

export function checkAuthorText(call) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8", { fatal: true });

  function make(packet) {
    const json = JSON.stringify(packet, (_, v) => (Object.is(v, -0) ? JSON.rawJSON("-0") : v));
    // Exercise the short-buffer size reply on every success.
    const result = requestBytes(call, "tsdraft_author", encoder.encode(json), 4);

    return result && JSON.parse(decoder.decode(result));
  }

  function same(packet) {
    const actual = make(packet);
    const expected = reference(packet);
    assert.deepStrictEqual(actual, expected, JSON.stringify(packet));
    assert.deepStrictEqual(Object.keys(actual), Object.keys(expected));

    if (expected.columns)
      assert.deepStrictEqual(Object.keys(actual.columns), Object.keys(expected.columns));
  }

  function invalid(packet) {
    assert.throws(() => reference(packet));
    assert.equal(make(packet), undefined, JSON.stringify(packet));
  }

  same(text(""));
  same(text("測量 ° : 50%%", { height: 0.00000051, rotation: -0, id: "T", color: 5 }));
  same(text("%%c", { style: "Standard", align: "left", valign: "baseline" }, undefined, "R12"));
  same(text("A", { style: "nOtEs", align: "middle", rotation: -370 }, notes));
  same(text("B", { align: "right", valign: "middle", height: 1e21 }));
  same(paragraph(""));
  same(
    paragraph("one\ntwo\tthree\\\\\nfour", {
      style: "STANDARD",
      rotation: -0,
      width: 8,
      lineSpacing: 1,
      mask: false,
      align: "left",
      valign: "top",
      lineSpacingStyle: "at-least",
    }),
  );
  same(paragraph("{\\fArial|b1;%%c}\\P\\S1/2;"));
  same(
    paragraph(
      "%%c",
      {
        style: "NOTES",
        width: 3,
        align: "center",
        valign: "bottom",
        lineSpacing: 0.25,
        lineSpacingStyle: "exactly",
        mask: { color: 256, offsetFactor: 0.9999999 },
      },
      notes,
    ),
  );
  same(paragraph("note", { style: "mark", mask: true, lineSpacing: 4 }, shx));
  same(
    paragraph("a\\Nb", { width: 1, columns: { gutter: -0, count: 1000, height: 2 }, mask: false }),
  );
  same(paragraph("a\nb", { width: 3, columns: { heights: [1, 2, 3], gutter: -1e-7 } }));
  same(paragraph("many", { width: 3, columns: { height: 2 } }));

  for (const op of [text, paragraph]) {
    for (const value of [null, 47, {}, true, "\0A", "x\r\n", "😀", "\ue801", "\u007f", "\ud800"])
      invalid(op(value));

    for (const options of [
      { height: 0 },
      { height: -1 },
      { height: 0.0000005 },
      { height: 1e100 },
      { height: "1" },
      { rotation: "0" },
      { rotation: 1e100 },
      { align: false },
      { valign: null },
      { style: "missing" },
      { role: "body" },
      { view: "model" },
    ])
      invalid(op("A", options));

    for (const point of [null, [1], [1, 2, 3], [false, 2], [1e100, 0]]) {
      invalid(op === text ? { ...text("A"), args: [point, "A"] } : paragraph("A", { at: point }));
    }

    // Valid inline definitions have a side effect on the style table.
    assert.equal(make(op("A", { style: notes })), undefined);
    assert.equal(make(op("A", { style: "Other" }, notes)), undefined);
    assert.equal(make({ ...op("A"), standard: {} }), undefined);
  }

  invalid(text("A\nB"));
  invalid(text("A\tB"));
  invalid(text("A", { align: "middle", valign: "middle" }));
  invalid(text("A", { align: "center" }, undefined, "R12"));
  invalid(text("A", { style: "Notes" }, undefined, "R12"));
  invalid({ ...paragraph("A"), dxf: "R12" });

  for (const value of [
    "A\\\nB",
    "A\\",
    "{A",
    "A}",
    "\\Z",
    "\\H0;A",
    "\\S1/2",
    "\\U+0009",
    "\\fArial|i1;A",
    "\\Funknown;A",
    "%%c",
    "{".repeat(17) + "}".repeat(17),
  ])
    invalid(paragraph(value));
  invalid(paragraph("%%c", { style: "Mark" }, shx));
  invalid(paragraph("\\Fromans.shx;%%c", { style: "Notes" }, notes));

  for (const options of [
    { width: 1e-7 },
    { align: "middle" },
    { valign: "baseline" },
    { lineSpacingStyle: "normal" },
    { lineSpacing: 0.24999999 },
    { lineSpacing: 4.0000001 },
    { lineSpacing: "1" },
    { mask: null },
    { mask: { color: 0 } },
    { mask: { color: "2" } },
    { mask: { offsetFactor: 5.000001 } },
    { mask: { unknown: 1 } },
    { columns: { height: 1 } },
    { width: 1, columns: { height: 2 }, mask: true },
    { width: 1e98, columns: { heights: [1] } },
    { width: 1, height: 1e98, columns: { height: 1 } },
  ])
    invalid(paragraph("A", options));

  for (const columns of [
    null,
    [],
    { height: 1, other: 2 },
    { height: 1, count: null },
    { height: 1, gutter: false },
    { height: 1, count: 1001 },
    { height: 1, count: 2.5 },
    { heights: [] },
    { heights: [1], height: 1 },
    { heights: [1], count: 1 },
    { heights: [1e-7] },
    { height: 2, gutter: -1e-6 },
  ])
    invalid(paragraph("A", { width: 1, columns }));
}
