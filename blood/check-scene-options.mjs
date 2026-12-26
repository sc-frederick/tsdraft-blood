// From blood/, run node check-scene-options.mjs dist/library-check.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createDrawing, fromJSON, toSVG } from "../src/index.ts";

const binary = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/library-check"));
const tmp = mkdtempSync(join(tmpdir(), "tsdraft-options-"));
const colors = { ink: [17, 59, 7], background: [241, 238, 219] };
const fading = { plotTransparency: true };
const all = { ...colors, ...fading, drawNoPlot: true, strokeWidth: 1.875, margin: 0.125 };
let count = 0;

function compare(name, drawing, options = {}, layout, xrefs, flag = false) {
  const input = JSON.stringify(drawing);
  const model = fromJSON(input);
  const args = ["svg"];

  if (layout !== undefined) args.push("--layout", layout);

  if (xrefs) {
    const files = join(tmp, "refs.json");
    writeFileSync(files, JSON.stringify(xrefs));
    args.push("--xrefs", files);
  }

  if (flag) args.push("--transparent");
  else {
    const file = join(tmp, "options.json");
    writeFileSync(file, JSON.stringify(options));
    args.push("--options", file);
  }

  const drawingPath = join(tmp, "drawing.json");
  writeFileSync(drawingPath, input);

  const result = spawnSync(binary, [...args, drawingPath], {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });

  if (result.error) throw result.error;
  let expected;

  try {
    expected = toSVG(model, { ...options, layout, xrefs });
  } catch (error) {
    if (!name.startsWith("invalid ") || !(error instanceof RangeError)) throw error;
    assert.equal(result.status, 1, name);
    assert.equal(result.stdout, "", name);
    assert.ok(result.stderr.includes(error.message), name + " " + result.stderr);
    count++;

    return;
  }

  assert.equal(result.status, 0, name + " " + result.stderr);
  const actual = result.stdout;

  if (actual !== expected) {
    let at = 0;

    while (actual[at] === expected[at]) at++;
    const nearby = (s) => s.slice(Math.max(0, at - 60), at + 145);
    assert.fail(
      name + " offset " + at + "\nBlood " + nearby(actual) + "\nTypeScript " + nearby(expected),
    );
  }

  count++;

  return actual;
}

try {
  const empty = createDrawing().build();
  compare("empty", empty, all);
  compare("empty window", empty, { ...all, view: [100.1234567, 0, 105, 2] });

  for (const opt of [
    { ink: [-1, 0, 0] },
    { background: [1, 2.5, 3] },
    { ink: "#fff" },
    { view: [0, 0, 0, 2] },
    { view: [0, 0, 2] },
    { view: [1, 2, 3, 2.0000001] },
  ]) {
    compare("invalid " + JSON.stringify(opt), empty, opt);
  }

  const d = createDrawing({ units: "in" });
  d.layer("AUX", { color: 7, plot: false, lineweight: 0.5 });
  d.layer("CUT", { color: 3, lineweight: 0.35 });
  d.layer("SKIP", { color: 4, frozen: true }, () => d.line([-300, 0], [-300, 1]));
  d.layer("AUX", () => d.line([-1, 1], [7, 3], { transparency: 90 }));
  d.line([0, 0], [5, 1], { transparency: 1 });
  d.line([0, 1], [5, 2], { color: [1, 2, 3], lineweight: 0, transparency: 50 });
  d.point([1, 1]);
  d.wipeout(
    [
      [0, 0],
      [2, 0],
      [2, 2],
      [0, 2],
    ],
    { transparency: 30 },
  );
  d.paragraph("MASK", { at: [0, 4], height: 0.25, mask: true, transparency: 65 });
  d.paragraph("COLOR", { at: [0, 5], height: 0.25, mask: { color: 3 } });
  d.block("NOTE", {}, () => {
    d.circle([1, 1], 0.25, { transparency: "ByBlock", color: "ByBlock" });
    d.text([0, 1], "±0.25", { height: 0.2, transparency: 10 });
    d.attribute("TAG", [1, 0], { value: "A", height: 0.1 });
  });
  d.block("PAIR", {}, () => {
    d.insert("NOTE", [0, 0], { transparency: "ByBlock" });
    d.insert("NOTE", [2, 1], { transparency: 60 });
  });
  d.layer("CUT", () => d.insert("PAIR", [2, 1], { rotation: 17, transparency: 75 }));
  d.layer("AUX", () => d.insert("PAIR", [8, 1], { transparency: 40 }));
  d.layout("S", { paper: "ANSI A" }, (sheet) => {
    d.layer("AUX", () => sheet.viewport([0.5, 1], 9, 6, { center: [3, 2], ratio: 1, twist: 12 }));
    sheet.viewport([9.5, 1], 1, 4, { center: [0, 0], ratio: 3, frozenLayers: ["CUT"] });
    d.text([1, 0.5], "Sheet S", { height: 0.25, transparency: 40 });
  });
  const drawing = d.build();
  compare("colors", drawing, colors);
  compare("model", drawing, all);
  compare("opacity flag", drawing, fading, undefined, undefined, true);
  compare("fractional margin", drawing, { margin: 0.0000015, strokeWidth: 0.333333333 });
  compare("model view", drawing, { ...all, view: [2.5, 1, 3.75, 2.5] });
  compare("outside", drawing, { view: [-120, -130, -119, -128] });
  compare("sheet ignores screen colors", drawing, colors, "S");
  compare("sheet", drawing, all, "S");

  for (const view of [
    [0, 0, 11, 8.5],
    [1, 2, 4, 3],
    [8, 1, 10, 6],
    [-7, 4, -3, 8],
    [0.015625, -2.2345678, 4.5, 4.125],
  ]) {
    compare("paper view " + view.join(","), drawing, { ...all, view }, "S");
  }

  const far = createDrawing({ units: "ft" });

  const x = 37496366,
    y = 22110894;

  far.line([0, 0], [1, 1]);
  far.text([x + 0.1, y], "A", { height: 0.2 });
  far.text([x + 0.6, y], "B", { height: 0.2 });
  far.arc([x + 0.2, y], 0.5, 25, 170, { transparency: 40 });
  far.line([x + 6, y], [x + 7, y]);
  const view = [x, y - 1, x + 1, y + 1];
  compare("far origin", far.build(), { ...all, view });
  compare("wide pen", far.build(), { view, strokeWidth: 4 });
  const a = createDrawing({ units: "in" });
  const note = { textHeight: 0.125, arrowSize: 0.125, landing: 0.125, gap: 0.06 };
  a.block("INNER", {}, () => a.line([0, 0], [0.1, 0], { transparency: 50 }));
  a.block("TAG", {}, () => {
    a.circle([0, 0], 0.2);
    a.insert("INNER", [0, 0]);
  });
  a.insert("TAG", [5, 1], { transparency: 50 });
  a.leaderStyle({ name: "S", ...note });

  for (const [i, arrowhead] of ["open", "dot"].entries()) {
    a.leaderStyle({ name: arrowhead, ...note, arrowhead });
    a.leader("Note", {
      style: arrowhead,
      at: [4, 2 + i],
      to: [1, 1],
      transparency: 50,
      mask: true,
    });
  }

  a.leader("LABEL", { style: "S", at: [3, 5], to: [2, 4], transparency: 25 });
  a.layout("Tags", { paper: "ANSI B" }, () => {
    a.leader({ block: "TAG" }, { style: "S", at: [3, 5], to: [2, 4], transparency: 50 });
    a.insert("TAG", [6, 5], { transparency: 50 });
  });
  compare("leaders", a.build(), all);
  compare("leader block and insert", a.build(), fading, "Tags");
  const host = createDrawing({ units: "in" }).xref("BASE", "base.dwg");
  host.insert("BASE", [0, 0], { transparency: 10 });
  compare("xref leader", host.build(), all, undefined, { BASE: { drawing: a.build() } });

  const points = createDrawing({
    pointStyle: { figure: "plus", circle: true, size: { percent: 25 } },
  });

  points.point([10, 2], { transparency: 5 });
  compare("zero height", points.build(), { margin: 0, plotTransparency: true });
  points.xref("EXT", "external.dwg");
  points.insert("EXT", [10, 2], { transparency: 65 });
  points.layout("Crop", { paper: "ANSI A" }, (sheet) =>
    sheet.viewport([1, 1], 8, 5, { center: [10, 2], ratio: 1 }),
  );
  const ext = createDrawing();
  ext.point([1, 1], { transparency: "ByBlock" });
  const refs = { EXT: ext.build() };
  compare("xref point style", points.build(), { ...all, view: [9, 1, 11, 3] }, undefined, refs);
  compare("cropped points", points.build(), { ...all, view: [1, 1, 7, 3] }, "Crop", refs);
  // A block's layer 0 inherits the host insert's linetype, even when the
  // xref defines a different pattern of the same name.
  const linework = createDrawing();
  linework.linetype({ name: "BREAK", pattern: [0.35, -0.15] });
  linework.xref("BASE", "base.dwg");
  linework.layer("A", { linetype: "BREAK" }, () =>
    linework.insert("BASE", [0, 0], { transparency: 40 }),
  );
  const base = createDrawing();
  base.linetype({ name: "BREAK", pattern: [0.6, -0.4] });
  base.layer("B", { color: 1 });
  base.block("ROUTE", {}, () => {
    base.line([0, 0], [10, 0], { transparency: "ByBlock" });
    base.line([0, 1], [10, 1], { linetype: "BREAK" });
    base.layer("B", () => base.line([0, 2], [10, 2], { linetype: "ByBlock" }));
  });
  base.insert("ROUTE", [1, 1], { transparency: "ByBlock" });
  compare("inherited dashes", linework.build(), all, undefined, { BASE: base.build() });
  const ticks = createDrawing({ units: "in" });

  for (const [i, arrowhead] of ["architectural-tick", "oblique", undefined].entries()) {
    const style = "D" + i;
    ticks.dimensionStyle({
      name: style,
      textHeight: 0.125,
      arrowSize: 0.125,
      extensionOffset: 0.0625,
      extensionBeyond: 0.125,
      textGap: 0.0625,
      precision: 2,
      arrowhead,
    });
    ticks.linearDimension([1, 1], [4, 1], [2.5, 1.5 + i], { style, transparency: 50 });
  }

  compare("dimension heads", ticks.build(), all);
  console.log("Matched " + count + " SVG option checks.");
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
