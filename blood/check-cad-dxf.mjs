// Run with the standalone CLI. Optional trailing arguments are paths to
// native builder output or other format-0 models to compare in full.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createDrawing, fromJSON, toDXF } from "../src/index.ts";
import { PAPERS } from "../src/papers.ts";
import { FONTS } from "../src/fonts.ts";
import { dimensionCases } from "./dimension-cases.mjs";
import { limitCases } from "./dwg-limit-cases.mjs";

// Some builders continue after an intermediate check. Snapshot each model
// at that point so the standalone reader and writer test the same files.
export const cadFixtures = [];

function fixture(name, drawing) {
  cadFixtures.push([name, JSON.stringify(drawing)]);
}

const binary = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/tsdraft-blood"));
let count = 0;

function compare(name, input) {
  const expected = toDXF(fromJSON(input));

  const { stdout, stderr, status } = spawnSync(binary, ["write", "-"], {
    input,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });

  assert.equal(status, 0, name + ": " + stderr);

  if (stdout !== expected) {
    let at = 0;

    while (stdout[at] === expected[at]) at++;
    const around = (s) => s.slice(Math.max(0, at - 52), at + 84);
    assert.equal(around(stdout), around(expected), name + " at offset " + at);
  }

  count++;
}

const base = {
  format: 0,
  units: "in",
  dxf: "R2018",
  layers: [{ name: "0", color: 7 }],
  entities: [],
};

fixture("empty", base);

const edge = { kind: "line", layer: "0", from: [1.2345675, -0.0000004], to: [9, 7] };

fixture("line", { ...base, entities: [edge] });

fixture("extreme coordinates", {
  ...base,
  entities: [
    {
      ...edge,
      id: "Edge-1",
      from: [-9.999999999999998e99, 1e21],
      to: [4503599627.370495, 5000000000.1],
    },
  ],
});

const d = createDrawing({
  units: "ft",
  linetypeScale: 1.5,
  pointStyle: { figure: "cross", square: true, size: { percent: 2 } },
});

d.linetype({ name: "FINE", pattern: [0.125, -0.0625], description: "A^B" });

d.layer("WALL-É", { color: 6, lineweight: 0.25, locked: true, linetype: "fine" });

d.layer("VIEW", { color: 2, plot: false });

d.layer("WALL-É", () => {
  d.line([0, 0], [6, 8], {
    id: "Side",
    color: [11, 113, 225],
    transparency: 70,
    lineweight: "ByBlock",
    linetype: "fine",
    linetypeScale: 1.25,
  });
  d.circle([2, 3], 0.25, { color: "ByBlock", transparency: "ByBlock" });
  d.arc([1, 2], 3, 359.9999999, 88);
  d.point([-1, 0], { rotation: 25 });
  d.polyline(
    [
      [1, 2],
      [6, 3],
      [5, -1],
    ],
    false,
    {
      widths: [
        [0.3, 0.1],
        [0.1, 0.4],
      ],
      bulges: [0.5, -0.25],
      linetypeGeneration: true,
    },
  );
  d.hatch([
    [0, 0],
    [1, 0],
    [0, 1],
  ]);
  d.ellipse([4, 2], [3, 1], 0.6, { startParameter: 270, endParameter: 40 });
});

fixture("geometry", d.build());

for (const font of Object.keys(FONTS)) {
  const t = createDrawing();
  t.textStyle({ name: "Notes", font, widthFactor: 0.9, obliqueAngle: 10 });
  t.text([3, 4], "Ø^ \\U+00C0 A_g", {
    height: 1.15,
    rotation: 22,
    style: "notes",
    align: "middle",
  });
  fixture(font, t.build());
}

const b = createDrawing({ units: "mm" });

b.textStyle({ name: "N", font: "Arial", widthFactor: 0.875, obliqueAngle: -5 });

b.block("Étage", { base: [1, 2] }, () => {
  b.circle([0, 0], 1.5);
  b.attribute("TAG", [2, 2], {
    value: "Ø",
    prompt: "Tag^",
    height: 0.2,
    align: "center",
    style: "N",
  });
  b.attribute("NUM", [4, 0], { value: "99", rotation: 25, valign: "top" });
});

b.block("GROUP", {}, () =>
  b.insert("étage", [1, 4], { rotation: 35, attributes: { TAG: "Upper" } }),
);

b.insert("GROUP", [8, 3], { rotation: 50 });

b.insert("Étage", [3, 4], { id: "Spot", scale: [-2, 3], rotation: 30, attributes: { TAG: "A^B" } });

fixture("nested mirrored inserts", b.build());

const tags = createDrawing();

tags.textStyle({ name: "N", font: "Arial", widthFactor: 0.85, obliqueAngle: 9 });

tags.block("Part", { base: [1, 2] }, () => {
  tags.attribute("NUM", [1, 2], { value: "1A", height: 0.2 });
  tags.attribute("NAME", [3, 5], {
    kind: "paragraph",
    value: "FLOOR DRAIN",
    height: 0.2,
    width: 2,
    rotation: 15,
    style: "N",
    align: "center",
    valign: "middle",
    lineSpacingStyle: "exactly",
    lineSpacing: 1.5,
  });
  tags.attribute("TYPE", [-5, 2], {
    kind: "paragraph",
    value: "TYPE A",
    height: 0.25,
    valign: "bottom",
  });
});

tags.insert("Part", [2, 8], {
  attributes: { NAME: "GROUND\\PLEVEL" },
  scale: [-2, 3],
  rotation: 30,
  id: "PN",
});

tags.insert("Part", [-12, 0], { scale: [2, 2] });

fixture("mixed paragraph and one-line attributes", tags.build());

b.xref("BASE", "site.dwg", { attach: true });

b.insert("base", [1, 2]);

b.layer("VIEWS", { plot: false });

for (const [i, paper] of Object.keys(PAPERS).entries()) {
  b.layout("P-" + i, { paper }, (sheet) => {
    if (i % 3 === 1) return;
    b.layer("VIEWS", () =>
      sheet.viewport([1, 1], 4, 5, {
        center: [4, 2],
        ratio: 25,
        twist: 12,
        frozenLayers: ["base|Site"],
      }),
    );
    b.insert("GROUP", [1, 1]);
    b.line([0, 1], [5, 2]);
  });
}

fixture("all paper sizes and xref layers", b.build());

const curves = createDrawing();

curves.spline(
  [
    [0, 0],
    [3, 4],
    [6, 1],
  ],
  { startTangent: [3, 4], endTangent: [1, -1] },
);

curves.spline(
  [
    [0, 0],
    [4, 0],
    [2, 3],
  ],
  { closed: true },
);

curves.controlSpline(
  [
    [0, 0],
    [0, 1],
    [1, 1],
  ],
  { degree: 2, weights: [1, Math.SQRT1_2, 1] },
);

curves.controlSpline(
  [
    [0, 0],
    [1, 2],
    [2, 0],
    [3, 2],
  ],
  { closed: true },
);

fixture("fit, weighted and periodic splines", curves.build());

const notes = createDrawing();

notes.textStyle({ name: "N", font: "Arial" });

notes.paragraph("DO NOT SCALE\\PVERIFY ALL DIMENSIONS", {
  at: [1, 3],
  height: 0.1,
  style: "N",
  width: 1.25,
  rotation: 25,
  mask: { color: 3 },
});

notes.paragraph("FIRST\\PSECOND\\PTHIRD", {
  at: [-2, 0],
  height: 0.2,
  width: 3,
  align: "center",
  valign: "middle",
});

fixture("paragraph layout and mask", notes.build());

notes.leaderStyle({
  name: "CALLOUT",
  textHeight: 0.15,
  arrowSize: 0.1,
  landing: 0.3,
  gap: 0.06,
  textStyle: "N",
});

notes.leader(["FIELD VERIFY", "AT SITE"], {
  style: "CALLOUT",
  at: [4, 2],
  to: [3, 1],
  toFarSide: [7, 1],
  frame: true,
  color: [80, 45, 90],
});

notes.leader("OPEN", { style: "CALLOUT", at: [-2, -4], to: [0, 0], side: "below", mask: true });

fixture("framed, vertical and double-ended leaders", notes.build());

const arrows = createDrawing();

for (const [i, arrowhead] of ["dot", "open", "none"].entries()) {
  arrows.leaderStyle({
    name: "L" + i,
    textHeight: 0.2,
    arrowSize: 0.3,
    gap: 0.1,
    landing: 0.5,
    arrowhead,
  });
  arrows.leader("VALVE", { style: "L" + i, at: [5, i * 4], to: [0, i * 4 - 1], shaft: "curved" });
}

const bent = arrows.build();

bent.entities[1].shafts = [
  [
    [0, -2],
    [-5, 4],
    [1, 4],
    [-1, 7],
  ],
];

fixture("curved leaders and block arrowheads", bent);

const keys = createDrawing();

keys.block("RING", { base: [1, 0] }, () => keys.circle([1, 0], 0.65));

keys.block("KEY", {}, () => {
  keys.insert("RING", [0.1, 0.2]);
  keys.attribute("REF", [-0.1, -0.1], { height: 0.2, value: "3" });
});

keys.leaderStyle({
  name: "BUBBLE",
  textHeight: 0.2,
  arrowSize: 0.15,
  landing: 0.3,
  gap: 0.07,
  block: "KEY",
  blockScale: 2,
  blockConnection: "insertion",
  arrowhead: "dot",
});

keys.leader(
  { block: "KEY", attributes: { REF: "42" } },
  { style: "BUBBLE", at: [6, 2], to: [5, 1], toFarSide: [10, 1] },
);

keys.leader({ block: "RING" }, { style: "BUBBLE", at: [-2, 4], to: [1, 2], side: "left" });

fixture("block leaders, insertion crossings and attributes", keys.build());

const plan = createDrawing();

plan.dimensionStyle({
  name: "D",
  textHeight: 0.125,
  arrowSize: 0.1,
  extensionOffset: 0.04,
  extensionBeyond: 0.08,
  textGap: 0.04,
  precision: 3,
  suppressZeros: "trailing",
});

plan.linearDimension([0, 0], [12, 0], [0, -1], { style: "D", id: "RUN", text: "<> TYP." });

plan.alignedDimension([0, 0], [30, 40], 3, { style: "D", textBelow: "EQUAL", scale: 2 });

plan.radiusDimension([2, 1], [5, 5], { style: "D" });

plan.diameterDimension([0, 0], [8, 0], { style: "D" });

fixture("linear, aligned, radius and diameter dimensions", plan.build());

plan.angularDimension([0, 0], [4, 0], [0, 4], [5, 5], { style: "D", id: "ANGLE" });

plan.arcLengthDimension([0, 0], 10, 30, 120, [0, 13], { style: "D", id: "ARC-LENGTH" });

fixture("angular and arc-length dimensions", plan.build());

plan.ordinateDimension([3, 4], [3, -5], { style: "D", axis: "x" });

plan.ordinateDimension([-4, 3], [4, -8], {
  style: "D",
  axis: "y",
  origin: [1, 1],
  textBelow: "TYP.",
});

plan.ordinateDimension([6, -5], [9, 8], { style: "D", axis: "y", textAt: [10, 2] });

fixture("ordinate leaders", plan.build());

const ticks = createDrawing();

for (const [i, arrowhead] of ["architectural-tick", "oblique"].entries()) {
  ticks.dimensionStyle({
    name: "T" + i,
    arrowhead,
    textHeight: 0.2,
    arrowSize: 0.1,
    extensionOffset: 0.05,
    extensionBeyond: 0.1,
    textGap: 0.05,
    precision: 2,
  });
  ticks.linearDimension([0, 0], [6, 0], [0, 2 + i], { style: "T" + i });
}

fixture("architectural and oblique ticks", ticks.build());

for (const [name, drawn] of Object.entries(dimensionCases())) fixture(name, drawn);

plan.tableStyle({
  name: "Schedule",
  textHeight: 0.14,
  header: { fill: 6, color: 2 },
  data: { lineweight: 0.25 },
});

plan.layout("Sheet", { paper: "ANSI A" }, () => {
  plan.table({
    style: "Schedule",
    at: [3, 6],
    rotation: 15,
    columns: [1, 2, 1],
    title: "REVISION LOG",
    header: ["NO.", "DESCRIPTION", "BY"],
    rows: [
      [
        { text: "A", rowSpan: 2 },
        { text: "PLAN^1", color: 3, align: "left", textHeight: 0.12 },
        "AB",
      ],
      [null, { text: "REVIEW", columnSpan: 2, fill: 4 }, null],
    ],
  });
});

fixture("rotated merged table on paper", plan.build());

plan.block("Device", { base: [5, 6] }, () => plan.circle([7, 7], 1));

plan.block("Assembly", {}, () => plan.insert("device", [1, 2], { rotation: 26 }));

plan.table({
  style: "Schedule",
  at: [-2, -4],
  columns: [1, 3],
  rows: [
    [{ block: "device", blockScale: 0.8 }, "A"],
    ["B", { block: "Assembly" }],
  ],
});

plan.layout("Legend", { paper: "ANSI B" }, () => {
  plan.table({
    style: "Schedule",
    at: [2, 5],
    rotation: 25,
    columns: [1, 2],
    rows: [[{ block: "Device", align: "left", valign: "bottom" }, "DEV"]],
  });
  plan.line([3, 1], [4, 3]);
  plan.table({
    style: "Schedule",
    at: [3, 2],
    columns: [2],
    rows: [[{ block: "Assembly", blockScale: 0.25 }]],
  });
});

fixture("fixed and fitted blocks in model and a second sheet", plan.build());

const refs = createDrawing({ units: "cm" });

refs.image("maps/A.png", [1, 2], {
  pixels: [64, 32],
  width: 4,
  id: "MAP",
  clip: [
    [1, 2],
    [3, 3],
  ],
});

refs.image("maps\\A.png", [0, 0], { pixels: [64, 32], width: 4, rotation: 23, transparent: true });

refs.image("other/A.png", [10, 2], {
  pixels: [3, 3],
  width: 1,
  clip: [
    [10, 2],
    [11, 2],
    [11, 3],
  ],
  invertClip: true,
});

fixture("shared image definitions, names, clips and reactors", {
  ...refs.build(),
  imageFrame: false,
});

refs.underlay("refs/arch.pdf", [1, 2], {
  page: "2",
  pageSize: [17, 11],
  scale: 0.25,
  rotation: -45,
  clip: [
    [1.5, 2.5],
    [3, 2],
  ],
  fade: 30,
  contrast: 60,
  monochrome: true,
});

refs.underlay("refs/arch.pdf", [10, 2], { page: "2", pageSize: [17, 11] });

refs.underlay("other/arch.pdf", [8, 5], { page: "2", pageSize: [21, 13] });

fixture("shared PDF definitions", { ...refs.build(), underlayFrame: "screen" });

refs.wipeout([
  [1, 3],
  [4, 1],
  [2, 0],
  [-0.5, 2],
]);

fixture("PDF and wipeout frame variables", {
  ...refs.build(),
  wipeoutFrame: false,
  underlayFrame: false,
});

const fills = createDrawing();

const outline = [
  [1, 1],
  [4, 1],
  [2, 3],
];

fills.hatch(outline, { pattern: { spacing: 0.2, angle: 45, crossed: true } });

fills.hatch(outline, { gradient: { name: "linear", angle: 62, color: [30, 80, 150], tint: 0.75 } });

fills.hatch(outline, {
  gradient: {
    name: "spherical",
    colors: [
      [0, 0, 0],
      [50, 60, 240],
    ],
  },
});

fixture("user pattern and gradients", fills.build());

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  for (const [name, input] of cadFixtures) compare(name, input);

  // The DWG check's drawings past the walks of the inserts, which cadFixtures leaves out.
  for (const [name, drawing] of Object.entries(limitCases()))
    compare(name, JSON.stringify(drawing));

  for (const path of process.argv.slice(3)) {
    if (path === "--examples") {
      for (const source of ["outdoor-kitchen", "site-plan", "shower/shower", "plan-set/set"]) {
        const example = await import("../examples/" + source + ".ts");
        compare(source, JSON.stringify(example.default));

        for (const [name, xref] of Object.entries(example.xrefs ?? {})) {
          compare(name, JSON.stringify(xref));
        }
      }
    } else compare(path, JSON.stringify(fromJSON(readFileSync(path, "utf8"))));
  }

  console.log("Checked " + count + " native R2018 files byte for byte.");
}
