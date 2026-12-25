// Compare the checked JSON interface, including occurrence identities, order,
// messages and written bounds. Builder-only call sites are absent after decoding.
import { deepStrictEqual, ok } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createDrawing, fromJSON, inspectDimensions, inspectText } from "../src/index.ts";

const binary = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/library-check"));
const temp = mkdtempSync(join(tmpdir(), "tsdraft-inspect-"));
const checked = new Set();
let count = 0;

function compare(name, drawing, options, textOnly = false) {
  const input = JSON.stringify(drawing);
  const model = fromJSON(input);
  const path = join(temp, "drawing.json");
  writeFileSync(path, input);
  const config = join(temp, "options.json");

  if (options) writeFileSync(config, JSON.stringify(options));

  for (const [command, inspect] of [
    ["inspect", inspectText],
    ["inspect-dimensions", inspectDimensions],
  ]) {
    if (textOnly && inspect !== inspectText) continue;
    const file = count++ % 4 < 2;

    const expected = JSON.parse(
      JSON.stringify(inspect(model, options ? JSON.parse(JSON.stringify(options)) : undefined)),
    );

    const { stdout, stderr, status } = spawnSync(
      binary,
      [command, ...(options ? ["--options", config] : []), file ? path : "-"],
      {
        input: file ? undefined : input,
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
      },
    );

    if (status !== 0) throw Error(name + " " + command + " (" + status + ") " + stderr);
    const found = JSON.parse(stdout);

    for (const warning of expected) checked.add(warning.rule);

    for (let i = 0; i < Math.max(found.length, expected.length); i++) {
      try {
        deepStrictEqual(found[i], expected[i]);
      } catch (error) {
        throw Error(name + " " + command + " at warning " + i, { cause: error });
      }
    }

    deepStrictEqual(found, expected);
  }
}

const dim = {
  name: "D",
  textHeight: 0.125,
  arrowSize: 0.1,
  extensionOffset: 0.04,
  extensionBeyond: 0.08,
  textGap: 0.04,
  precision: 3,
};

const leader = { name: "L", textHeight: 0.2, arrowSize: 0.12, landing: 0.2, gap: 0.05 };

try {
  compare("empty", createDrawing().build());

  // Live-only display recovery must never make the checked JSON accept a
  // missing table style or a non-string text value.
  for (const entity of [
    { kind: "table", layer: "0", at: [0, 0], columns: [1], rows: [["A"]] },
    { kind: "text", layer: "0", at: [0, 0], height: 1, rotation: 0, value: null },
  ]) {
    const result = spawnSync(binary, ["inspect", "-"], {
      input: JSON.stringify({ ...createDrawing().build(), entities: [entity] }),
      encoding: "utf8",
    });

    ok(result.status > 0 && result.stderr.length > 0 && !result.stdout.trim(), entity.kind);
  }

  // A tree of inserts can have millions of leaves yet contribute nothing
  // to a text search. A nonblank leaf still has to spend the walk budget.
  function tree(draw) {
    const model = createDrawing({ units: "in" });
    model.xref("ATTACHED", "detail.dwg", { attach: true });
    model.block("B0", {}, () => draw(model));

    for (let i = 1; i <= 11; i++) {
      model.block("B" + i, {}, () => {
        for (let j = 0; j < 4; j++) model.insert("B" + (i - 1), [j, 0]);
      });
    }

    model.insert("B11", [0, 0]);
    model.text([2, 3], "HERE", { height: 1 }).text([2, 3], "ALSO", { height: 1 });

    return model.build();
  }

  compare(
    "non-annotation blocks",
    tree((d) => d.line([0, 0], [1, 1])),
    undefined,
    true,
  );
  compare(
    "blank text blocks",
    tree((d) => d.text([0, 0], " ".repeat(2048), { height: 1 })),
    undefined,
    true,
  );
  compare(
    "nonblank text blocks",
    tree((d) => d.text([0, 0], "LABEL", { height: 1 })),
    undefined,
    true,
  );
  const attachment = tree((d) => d.insert("ATTACHED", [0, 0]));
  const host = createDrawing({ units: "in" }).xref("MODEL", "site.dwg").insert("MODEL", [0, 0]);
  compare("unloaded attachment", host.build(), { xrefs: { MODEL: attachment } }, true);

  const old = createDrawing({ dxf: "R12", units: "ft" });
  old.text([1, 1], "LEGACY", { height: 1 });
  old.text([1.5, 1], "TEXT", { height: 0.75 });
  compare("R12 text", old.build());

  const d = createDrawing();
  d.textStyle({ name: "Notes", font: "Arial", widthFactor: 0.85, obliqueAngle: 12 });
  d.layer("Hidden", { plot: false });
  d.layer("Hidden", () => d.text([1, 1], "Invisible", { height: 1 }));
  d.rect([0, 0], 8, 5);
  d.polyline(
    [
      [0, 0],
      [2, 0],
      [2, 2],
      [1, 4],
      [0, 2],
    ],
    true,
    { id: "cell" },
  );
  d.text([1, 1], "A & B", { height: 1, style: "Notes", rotation: 25, id: "first" });
  d.text([1, 1], "SECOND", { height: 1, rotation: 10 });
  d.paragraph("FIELD NOTE\nAnother line", {
    at: [1, 2],
    height: 0.75,
    rotation: 12,
    width: 4,
    style: "Notes",
  });
  d.layout("A", { paper: "ANSI A" }, () => {
    d.text([10.9, 0.1], "RIGHT", { height: 0.3 });
    d.paragraph("Outside", { at: [0.5, 0.1], height: 0.25 });
  });
  compare("rotated labels and clipped paper", d.build());

  const blocks = createDrawing();
  blocks.block("PIN", { base: [1, 2] }, () => {
    blocks.rect([1, 2], 1, 1);
    blocks.text([1, 2], "LABEL", { height: 0.6 });
    blocks.attribute("TAG", [1, 2], { value: "A", height: 0.6 });
  });
  blocks.block("ROW", {}, () => blocks.insert("pin", [1, 1], { attributes: { TAG: "A&B" } }));
  blocks.insert("row", [4, 2], { id: "Row", scale: [-2, 1], rotation: 15 });
  compare("mirrored nested attributes", blocks.build());

  const fields = createDrawing();
  fields.textStyle({ name: "N", font: "Arial", widthFactor: 0.85, obliqueAngle: 9 });
  fields.block("PART", { base: [1, 2] }, () => {
    fields.attribute("NAME", [3, 5], {
      kind: "paragraph",
      value: "FLOOR DRAIN",
      height: 0.2,
      width: 2,
      rotation: 15,
      style: "N",
      align: "center",
      valign: "middle",
    });
  });

  for (const id of ["one", "two"]) {
    fields.insert("PART", [2, 8], {
      attributes: { NAME: "GROUND\\PLEVEL" },
      scale: [-2, 3],
      rotation: 30,
      id,
    });
  }

  compare("paragraph attributes in mirrored blocks", fields.build());

  const bubble = createDrawing();
  bubble.leaderStyle({ name: "L", textHeight: 1, arrowSize: 0.5, landing: 1, gap: 0.5 });
  bubble.block("TAG", {}, () => bubble.circle([0, 0], 3));
  bubble.text([3.5, 4], "AB", { height: 1, id: "clear" });
  bubble.text([6, 10], "WIDE LABEL", { height: 1, id: "crossed" });
  bubble.leader(
    { block: "TAG" },
    { style: "L", at: [0, 0], to: [-5, -5], toFarSide: [8, 20], side: "right", id: "tag" },
  );
  compare("leader with a block and a far root", bubble.build());

  const notes = createDrawing();
  notes.leaderStyle(leader);
  notes.leader("Left", { style: "L", at: [4, 4], to: [0, 0] });
  notes.leader("Right", { style: "L", at: [0, 4], to: [4, 0] });
  notes.text([1.5, 1.8], "CENTER", { height: 0.4 });
  notes.leader("Curved", { style: "L", at: [4, 2], to: [0, 1], shaft: "curved" });
  compare("notes and crossing shafts", notes.build());

  compare("scaled leaders", notes.build(), { scale: { units: notes.build().units, ratio: 2 } });
  const chains = createDrawing({ units: "in" });
  chains.layer("ARROW", { color: 2 }, () => {
    chains.line([0, 0], [5, 0]);
    chains.line([10, 0], [5, 0]);
    chains.line([3, -4], [3, 5]);
    chains.polyline(
      [
        [6, 5],
        [6, -2],
        [7, -2],
      ],
      false,
    );
    chains.line([1, 0], [2.5, 0]);
  });
  chains.text([4, -0.1], "CROSSED", { height: 0.2 });
  chains.text([7, 0.015], "NEAR", { height: 0.1 });
  chains.text([10, 0], "NOTE", { height: 0.1 });
  compare("leader chains", chains.build(), { leaderLayers: ["arrow"] });
  compare("leader clearances", chains.build(), {
    leaderLayers: ["ARROW"],
    scale: { units: "in", ratio: 1 },
  });
  const sheetNotes = createDrawing();
  sheetNotes.leaderStyle(leader);
  sheetNotes.layer("FROZEN", { color: 2 });
  sheetNotes.layer("FROZEN", () => sheetNotes.line([4.5, 1], [4.5, 7]));
  sheetNotes.line([4.6, 1], [4.6, 7], { id: "stroke" });
  sheetNotes.text([4.25, 3.9], "MODEL", { height: 0.2 });
  sheetNotes.layout("Notes", { paper: "ANSI A" }, (sheet) => {
    sheet.viewport([1, 1], 8, 6, { center: [5, 4], ratio: 1, frozenLayers: ["FROZEN"] });
    sheetNotes.leader("PAPER", { style: "L", at: [4, 4], to: [2, 1] });
    sheetNotes.leader("MASK", { style: "L", at: [4, 2], to: [2, 2], mask: {} });
  });
  compare("viewport crossings and frozen layers", sheetNotes.build());

  compare("screened viewport", sheetNotes.build(), { warnOnScreening: true });
  const turned = createDrawing({ units: "ft" });
  turned.leaderStyle({ ...leader, textHeight: 0.15, landing: 0.15, gap: 0.06 });
  turned.layer("FRAME", { plot: false });
  turned.layer("BASE", {});
  turned.layer("INK", {});
  turned.block("PART", {}, () => {
    turned.layer("INK", () => {
      turned.line([-2, 0], [2, 0]);
      turned.text([-0.15, 0.5], "A", { height: 0.3, rotation: -90 });
    });
  });
  turned.block("GROUP", {}, () => turned.layer("BASE", () => turned.insert("PART", [0, 0])));
  turned.insert("GROUP", [18, 28]);
  turned.line([19, 30], [21, 30]);
  turned.layout("Turn", { paper: "ARCH B" }, (sheet) => {
    for (const [x, frozenLayers] of [
      [0, ["base"]],
      [6, []],
      [12, ["ink"]],
    ]) {
      turned.layer("FRAME", () =>
        sheet.viewport([x + 2, 1], 4, 4, { center: [20, 30], ratio: 24, twist: 90, frozenLayers }),
      );
      turned.leader("SEE PLAN", { style: "L", at: [x + 3.9, 2], to: [x + 2.4, 1.5] });
    }
  });
  compare("twisted views with nested inserts", turned.build());

  const plan = createDrawing();
  plan.dimensionStyle(dim);
  plan.line([0, 0], [6, 0]);
  plan.linearDimension([0, 0], [12, 0], [0, -1], { style: "D", id: "RUN", text: "<> TYP." });
  plan.linearDimension([0, 0], [12, 0], [0, -1], { style: "D" });
  plan.alignedDimension([0, 0], [30, 40], 3, { style: "D", textBelow: "EQUAL", scale: 2 });
  plan.radiusDimension([2, 1], [5, 5], { style: "D" });
  plan.diameterDimension([0, 0], [8, 0], { style: "D" });
  plan.angularDimension([0, 0], [4, 0], [0, 4], [5, 5], { style: "D" });
  plan.arcLengthDimension([0, 0], 10, 30, 120, [0, 13], { style: "D" });
  plan.ordinateDimension([6, -5], [9, 8], { style: "D", axis: "y" });
  compare("dimension figures and blank paper", plan.build());
  plan.arc([0, 0], 10, 30, 120);
  plan.circle([2, 1], 5);
  plan.ellipse([4, 2], [5, 0], 0.25);
  plan.spline([
    [0, 0],
    [4, 3],
    [6, -5],
  ]);
  plan.layout("Plan", { paper: "ANSI A" }, (sheet) => {
    sheet.viewport([1, 1], 8, 6, { center: [4, 3], ratio: 1 });
    plan.linearDimension([1, 1], [7, 1], [1, 0.5], { style: "D" });
  });
  compare("geometry and a viewport", plan.build());
  const walls = createDrawing();
  walls.dimensionStyle({ ...dim, scale: 48 });
  walls.layer("CONSTRUCTION", { color: 8, plot: false }, () => walls.line([300, 0], [300, 144]));
  walls.rect([0, 0], 240, 144);
  walls.linearDimension([0, -12], [240, -12], [0, -36], { style: "D" });
  walls.linearDimension([0, -48], [240, -48], [0, -36], { style: "D" });
  walls.linearDimension([0, 0], [300, 0], [0, -36], { style: "D" });
  walls.block("COLUMN", {}, () => walls.rect([-6, -6], 12, 12));
  walls.insert("COLUMN", [480, 0], { rotation: 45, scale: 2 });
  walls.alignedDimension([240, 0], [480 + 12 * Math.SQRT2, 0], -36, { style: "D" });
  walls.ordinateDimension([120, -60], [120, -84], { style: "D", axis: "x" });
  walls.polyline(
    [
      [600, 0],
      [840, 0],
      [840, 108],
      [804, 144],
      [600, 144],
    ],
    true,
    {
      bulges: [0, 0, Math.tan(Math.PI / 8), 0, 0],
    },
  );
  walls.linearDimension([600, 144], [840, 144], [600, 180], { style: "D" });
  compare("construction, extension lines, rounds and inserts", walls.build());

  const onPaper = createDrawing();
  onPaper.dimensionStyle(dim);
  onPaper.layer("WALLS", { color: 7 }, () => onPaper.rect([0, 0], 240, 144));
  onPaper.line([0, -200], [240, -200]);
  onPaper.layout("A-101", { paper: "ARCH D" }, (sheet) => {
    sheet.viewport([1, 1], 20, 12, { center: [192, 96], ratio: 48 });
    onPaper.linearDimension([7, 5], [12, 5], [7, 4.5], { style: "D" });
    onPaper.linearDimension([7, 8], [13, 8], [7, 8.5], { style: "D" });
  });
  onPaper.layout("A-102", { paper: "ARCH D" }, (sheet) => {
    sheet.viewport([1, 1], 20, 12, { center: [192, 96], ratio: 48, frozenLayers: ["WALLS"] });
    onPaper.linearDimension([7, 5], [12, 5], [7, 6], { style: "D" });
  });
  compare("paper measurements through visible and frozen views", onPaper.build());

  const external = createDrawing();
  external.dimensionStyle(dim);
  external.xref("BASE", "base.dwg");
  external.insert("BASE", [12, 3]);
  external.linearDimension([0, 0], [12, 0], [0, -1], { style: "D" });
  compare("unavailable xref", external.build());

  const ref = createDrawing();
  ref.line([-12, -3], [0, -3]);
  ref.text([-1, 0], "EXTERNAL", { height: 0.05 });
  external.text([11, 3], "HOST", { height: 0.1 });
  compare("referenced geometry and text", external.build(), { xrefs: { base: ref.build() } });
  compare("referenced text at plot scale", external.build(), {
    xrefs: { BASE: { drawing: ref.build() } },
    checkTextSize: true,
    scale: { units: external.build().units, ratio: 2 },
  });
  compare("nested heights", turned.build(), { checkTextSize: true });
  compare("non plotting geometry", d.build(), {
    drawNoPlot: true,
    checkTextSize: true,
    scale: { units: d.build().units, ratio: 10 },
  });
  const small = createDrawing({ units: "mm" });
  small.layer("NP", { plot: false });
  small.dimensionStyle(dim);
  small.layer("NP", () => small.linearDimension([0, 10], [10, 10], [0, 15], { style: "D" }));
  small.text([1, 0], "MINOR", { height: 2 });
  small.text([1, 2.25], "MAJOR", { height: 3 });
  small.layout("A", { paper: "ANSI A" }, (sheet) => {
    sheet.viewport([1, 1], 8, 6, { center: [4, 4], ratio: 10 });
    small.text([2, 1], "DIM", { height: 0.03 });
  });
  compare("model and paper scales", small.build(), {
    drawNoPlot: true,
    checkTextSize: true,
    scale: { units: "mm", ratio: 1 },
  });
  compare("only viewports", small.build(), { checkTextSize: true });
  const tips = { checkLeaderTips: true, scale: { units: "in", ratio: 12 } };
  const arrows = createDrawing({ units: "in" });
  arrows.leaderStyle(leader);
  arrows.circle([0, 0], 4);
  arrows.line([10, 0], [20, 10]);
  arrows.layer("GUIDE", { plot: false }, () => arrows.line([7, 10], [14, 10]));
  arrows.leader("FEATURES", {
    style: "L",
    at: [24, 32],
    to: [
      [0, 0],
      [4, 0],
      [10, 10],
      [15, 5],
      [0, 4.6],
      [0, 4.61],
    ],
  });
  compare("tip at stroke, center, span and tolerance", arrows.build(), {
    ...tips,
    drawNoPlot: true,
  });
  compare("zero tolerance", arrows.build(), { ...tips, leaderTipTolerance: 0 });
  const target = createDrawing({ units: "in" });
  target.leaderStyle(leader);
  target.hatch(
    [
      {
        points: [
          [0, 0],
          [-2, 2],
          [-4, 0],
          [-2, -2],
        ],
        bulges: Array(4).fill(Math.tan(Math.PI / 8)),
      },
    ],
    { id: "disconnect" },
  );
  target.rect([1, -3], 6, 6, { id: "Switch" });
  target.leader("SWITCH", { style: "L", at: [-12, 10], to: [0, 0], target: "SWITCH" });
  target.leader("DISCONNECT", { style: "L", at: [-12, -10], to: [-2, 0], target: "disconnect" });
  target.block("CIRCLE", {}, () => target.circle([0, 0], 4));
  target.insert("CIRCLE", [20, 10], { scale: [2, 1] });
  target.leader("RIM", {
    style: "L",
    at: [32, 36],
    to: [
      [20, 10],
      [28, 10],
      [20, 14],
    ],
  });
  compare("tips on named ids, hatch faces and elliptical rims", target.build(), tips);

  for (const x of [24.1, 23.9]) {
    const edge = createDrawing({ units: "in" });
    edge.leaderStyle(leader);
    edge.line([x, -13], [x, -11]);
    edge.circle([x + 1, 12], 1);
    edge.layout("EDGE", { paper: "ARCH D" }, (sheet) => {
      sheet.viewport([1, 1], 4, 4, { center: [0, 0], ratio: 12 });
      edge.leader("EQUIPMENT", {
        style: "L",
        at: [8, 7],
        to: [
          [4.99, 2],
          [4.99, 4],
        ],
      });
    });
    compare("tips clipped at viewport edge " + x, edge.build(), { checkLeaderTips: true });
  }

  const valve = createDrawing({ units: "in" });
  valve.leaderStyle(leader);
  valve.layer("V");
  valve.block("INNER", {}, () => valve.layer("V", () => valve.line([0, -3], [0, 3])));
  valve.block("GROUP", {}, () => valve.insert("INNER", [6, 0]));
  valve.insert("GROUP", [0, 0], { id: "valve", scale: [2, 1] });
  valve.leader("MODEL", { style: "L", at: [9, 3], to: [1, 1] });

  for (const frozenLayers of [[], ["V"]]) {
    valve.layout("VIEW" + frozenLayers.length, { paper: "ARCH D" }, (sheet) => {
      sheet.viewport([1, 1], 4, 4, { center: [0, 0], ratio: 12, twist: 90, frozenLayers });
      valve.leader("VALVE", { style: "L", at: [8, 7], to: [3, 4], target: "valve" });
    });
  }

  compare("model and paper arrows through twisted viewports", valve.build(), {
    checkLeaderTips: true,
  });
  const table = createDrawing();
  table.tableStyle({ name: "Schedule", textHeight: 0.2 });
  table.table({ style: "Schedule", at: [1, 2], columns: [1, 2], rows: [["A", "REVISION"]] });
  table.text([1, 1.8], "ABC", { height: 0.2 });
  compare("table cells", table.build());

  table.leaderStyle(leader);
  table.leader("GRID", {
    style: "L",
    at: [6, 5],
    to: [
      [1, 2],
      [5, 1],
    ],
  });
  compare("table border and blank space", table.build(), {
    checkLeaderTips: true,
    scale: { ratio: 1, units: table.build().units },
  });

  for (const options of [
    { scale: { ratio: 0, units: "in" } },
    { scale: { ratio: 1, units: "m" } },
    { checkLeaderTips: true, leaderTipTolerance: -1 },
    { over: { read: {} } },
  ]) {
    const config = join(temp, "invalid.json");
    writeFileSync(config, JSON.stringify(options));

    const result = spawnSync(binary, ["inspect", "--options", config, "-"], {
      input: JSON.stringify(arrows.build()),
      encoding: "utf8",
    });

    ok(
      result.status > 0 && result.stderr.length > 0 && !result.stdout.trim(),
      "Expected an explicit inspection failure for " + JSON.stringify(options),
    );
  }

  for (const rule of [
    "text-over-linework",
    "text-too-small",
    "leader-tip-off-target",
    "text-mask-covers-linework",
    "text-overlaps-text",
    "text-leaves-boundary",
    "text-off-paper",
    "leader-crosses-leader",
    "text-crossed-by-leader",
    "dimension-off-geometry",
    "dimension-not-judged",
  ]) {
    ok(checked.has(rule), "Fixture did not exercise " + rule);
  }

  for (const path of process.argv.slice(3)) {
    if (path === "--dense") {
      const pile = createDrawing();

      for (let i = 0; i < 6000; i++) pile.text([0, 0], "SAME PLACE", { height: 1 });
      compare("capped overlaps", pile.build());
      ok(checked.has("text-check-capped"));
    } else if (path === "--examples") {
      for (const name of ["outdoor-kitchen", "shower/shower", "site-plan", "plan-set/set"]) {
        const example = await import("../examples/" + name + ".ts");
        compare(name, example.default);
        compare(name + " scaled", example.default, {
          scale: { units: example.default.units, ratio: 12 },
          checkTextSize: true,
          warnOnScreening: true,
          checkLeaderTips: true,
        });
      }
    } else compare(path, fromJSON(readFileSync(path, "utf8")));
  }

  console.log("Matched " + count + " native inspection reports.");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
