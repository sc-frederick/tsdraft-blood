// Run after (cd blood && blood build tsdraft.author.main -o dist/author).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { sitePlan, standard } from "../examples/site-plan.ts";
import { bulgeThrough } from "../src/polylines.ts";
import {
  createDrawing,
  fromJSON,
  inspectText,
  inspectDimensions,
  lint,
  toDXF,
  toDWG,
  toJSON,
  toPDF,
  toSVG,
} from "../src/index.ts";

const binary = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/author"));

function compare(d, ...args) {
  compareDrawing(d.build(), ...args);
}

function compareDrawing(expected, ...args) {
  const json = execFileSync(binary, args, { encoding: "utf8" });
  assert.deepStrictEqual(fromJSON(json), expected);
  assert.equal(json, toJSON(expected));
  execFileSync(resolve(import.meta.dirname, "dist/library-check"), ["shape", "-"], { input: json });
}

function plate() {
  const d = createDrawing();
  d.layer("STEEL", { color: 3, lineweight: 0.35 });
  d.layer("NOTES", { color: 2 });
  d.layer("WINDOW", { plot: false });
  d.dimensionStyle({
    name: "SHOP",
    textHeight: 0.125,
    arrowSize: 0.1,
    extensionOffset: 0.04,
    extensionBeyond: 0.08,
    textGap: 0.04,
    precision: 3,
  });
  d.leaderStyle({ name: "NOTE", textHeight: 0.125, arrowSize: 0.1, landing: 0.25, gap: 0.05 });
  d.block("BORE", {}, () => d.circle([0, 0], 0.125));
  d.layer("STEEL", () => {
    d.rect([0, 0], 8, 4, { radius: 0.25 });

    for (const x of [0.5, 7.5]) for (const y of [0.5, 3.5]) d.insert("bore", [x, y]);
  });
  d.layer("NOTES", () => {
    d.linearDimension([0, 0.25], [8, 0.25], [0, -0.5], { style: "SHOP" });
    d.leader("4X DIA 0.250 THRU", { style: "NOTE", at: [1.5, 4.5], to: [0.575, 3.6] });
  });
  d.layout("M-01", { paper: "ANSI A", plotStyle: "monochrome.ctb" }, (sheet) => {
    d.rect([0.25, 0.25], sheet.width - 0.5, sheet.height - 0.5);
    d.line([0.25, 1], [sheet.width - 0.25, 1]);
    d.text([0.5, 0.53], "M-01   MOUNTING PLATE   /   1:1", { height: 0.2 });
    d.layer("WINDOW", () =>
      sheet.viewport([0.5, 1.25], 10, 6.75, { id: "front", center: [4, 2], ratio: 1 }),
    );
  });
  compare(d);

  const model = d.build();
  const output = (kind) => execFileSync(binary, ["plate", kind]);

  for (const [kind, expected] of [
    ["json", toJSON(model)],
    ["dxf", toDXF(model)],
    ["dwg", toDWG(model)],
    ["svg", toSVG(model, { layout: "M-01" })],
    ["pdf", toPDF(model)],
  ]) {
    assert.ok(output(kind).equals(Buffer.from(expected)), kind);
  }

  for (const [kind, report] of [
    ["lint", lint],
    ["inspect", inspectText],
    ["inspect-dimensions", inspectDimensions],
  ]) {
    assert.deepEqual(JSON.parse(output(kind)), JSON.parse(JSON.stringify(report(model))), kind);
  }
}

function legacy() {
  const d = createDrawing({ dxf: "R12", units: "mm" });
  d.layer("PARTS", { color: 5 });
  d.layer("parts", () => {
    d.rect([0, 0], 120, 50);
    d.circle([10, 10], 5, { id: "bore" });
    d.arc([60, 25], 12.5, -45, 405);
    d.line([-0, 0.000001], [120, 50]);
    d.text([15, 35], "PART 12", { height: 3, rotation: 15 });
  });
  compare(d, "r12");
}

function dimensions(d) {
  d.dimensionStyle({
    name: "D",
    textHeight: 1,
    arrowSize: 1,
    extensionOffset: 0.5,
    extensionBeyond: 1,
    textGap: 0.5,
    precision: 2,
    jogAngle: 30,
    units: "decimal",
    arrowhead: "closed-filled",
    scale: 1,
  });
  d.linearDimension([0, 0], [0, 40], [-4, 0], { style: "d", along: -270, scale: 1 });
  d.alignedDimension([0, 0], [40, 30], 4, { style: "D", text: "<> TYP." });
  d.radiusDimension([0, 0], [3, 4], { style: "D" });
  d.diameterDimension([10, 0], [10, 2], { style: "D", textFromCenter: 1 });
  d.joggedRadiusDimension([0, 0], [30, 40], [20, 20], [24, 30], { style: "D" });
  d.angularDimension([0, 0], [10, 0], [0, 10], [12, 12], { style: "D" });
  d.arcLengthDimension([0, 0], 10, 30, 120, [0, 13], { style: "D" });
  d.ordinateDimension([25, 2], [25, 12], { style: "D", axis: "x" });
}

function catalog() {
  const d = createDrawing({
    units: "ft",
    linetypeScale: 2.5,
    pointStyle: { figure: "plus", circle: true, size: { percent: 2 } },
  });

  d.linetype({ name: "HIDDEN", pattern: [0.25, -0.125] });
  d.layer("PIPE", { color: 4, linetype: "hidden", locked: true });
  d.layer("pipe", { locked: false, lineweight: 0.25 });
  d.textStyle({ name: "LABELS", font: "txt.shx", widthFactor: 0.9, obliqueAngle: 0 });
  d.block("MARK", { base: [1, 1] }, () => {
    d.circle([1, 1], 0.5);
    d.attribute("TAG", [1, 1], { prompt: "Number", align: "center" });
    d.attribute("INFO", [1, 0.25], { kind: "paragraph", width: 2, value: "A\nB" });
  });
  d.insert("mark", [2, 2], { scale: 2, attributes: { TAG: "P-1", INFO: "Line 1\nLine 2" } });
  d.xref("BASE", "site.dwg", { attach: true });
  d.insert("BASE", [0, 0]);

  const points = [
    [0, 0],
    [4, 0],
    [4, 3],
    [0, 3],
  ];

  d.layer("Pipe", () => {
    d.line([0, 0], [5, 1], {
      id: "run",
      linetype: "dashdot",
      linetypeScale: 0.5,
      color: [12, 34, 56],
      transparency: 25,
      lineweight: "ByBlock",
    });
    d.polyline(
      [
        [0, 0],
        [4, 2],
        [8, 0],
      ],
      false,
      {
        bulges: [0.5, -0.5],
        widths: [
          [0.1, 0.2],
          [0.2, 0.1],
        ],
        linetypeGeneration: true,
      },
    );
    const arc = bulgeThrough([0, 0], [1, -1], [2, 0]);
    d.polyline(
      [
        [0, 0],
        [2, 0],
      ],
      false,
      { bulges: [arc] },
    );
    d.point([1, 1], { rotation: -15 });
    d.ellipse([3, 4], [2, 0], 0.5, { startParameter: -10, endParameter: 390 });
    d.spline(points);
    d.controlSpline(points, { closed: true, weights: [1, 2, 1, 2] });
    d.controlSpline(points);
    d.donut([1, 1], 1, { inside: 0.5 });
    d.cloud(points, { arc: 1.5 });
  });
  d.paragraph("WATER\nSUPPLY", {
    at: [5, 6],
    style: "labels",
    width: 6,
    mask: { color: 4, offsetFactor: 1.2 },
  });
  d.patterns([{ name: "BARS", lines: [{ angle: 0, base: [0, 0], offset: [0, 0.25] }] }]);
  d.patterns("*PAVING, Running bond\n0,0,0,0,0.5\n90,0,0,0.5,0.5,0.5,-0.5");
  d.hatch(points, { pattern: { name: "bars", scale: 2 } });
  d.hatch(points, { gradient: { name: "linear", color: [40, 50, 220], tint: 0.4 } });
  d.wipeout(points);
  d.image("photo.png", [0, 6], { pixels: [640, 480], width: 12, transparent: true });
  d.underlay("survey.pdf", [0, 0], { page: "1", pageSize: [11, 8.5], fade: 0, contrast: 100 });
  dimensions(d);
  d.tableStyle({ name: "SCHEDULE", textHeight: 0.15, header: { fill: 2 } });
  d.table({
    style: "schedule",
    at: [20, 10],
    columns: [2, 4],
    title: "VALVES",
    header: ["NO.", "SERVICE"],
    rows: [["1", { text: "WATER", color: 5 }]],
    rowHeights: [null],
  });
  d.table({
    style: "schedule",
    at: [20, 4],
    columns: [3, 3],
    header: [{ text: "NOTES", columnSpan: 2 }, null],
    rows: [
      [{ text: "P-1", rowSpan: 2 }, "TEST"],
      [null, "FLUSH"],
    ],
  });
  d.leaderStyle({ name: "CALLOUT", textHeight: 0.15, arrowSize: 0.1, landing: 0.2, gap: 0.05 });
  d.leader("BOTH SIDES", {
    style: "CALLOUT",
    at: [12, 2],
    to: [10, 0],
    toFarSide: [18, 1],
    shaft: "curved",
  });
  d.layout("PLAN", { paper: "ARCH D" }, (sheet) => {
    sheet.viewport([1, 1], 34, 22, {
      center: [20, 10],
      ratio: 120,
      frozenLayers: ["Pipe", "PIPE"],
      twist: 5,
    });
    d.text([1, 0.5], "SEE NOTES", { id: "go" });
    sheet.link("GO", { layout: "NOTES", title: "Sheet notes" });
  });
  d.layout("NOTES", { paper: "Letter" }, () => d.text([1, 6], "FIELD VERIFY"));
  compare(d, "catalog");
}

function siteTag() {
  const d = createDrawing({ standard, units: "ft", pointStyle: { figure: "cross", size: 1 } });
  d.block("SITE NOTE", {}, () =>
    d.attribute("NOTE", [0, 0], { kind: "paragraph", role: "note", width: 2, value: "NOTES" }),
  );
  d.layout("C-102", { sheetFormat: "arch-d" }, () => {
    d.layer("C-ANNO-TEXT", () =>
      d.insert("SITE NOTE", [1, 20], { attributes: { NOTE: "FIELD VERIFY\nBEFORE EXCAVATION" } }),
    );
  });
  compare(d, "site-tag");
}

plate();

siteTag();

legacy();

catalog();

for (const scale of ["1in-10ft", "1in-20ft"]) {
  compareDrawing(sitePlan(scale).drawing, "site", scale);
}

console.log("Native authoring matches R12, R2018, the entity catalog and both site-plan scales.");
