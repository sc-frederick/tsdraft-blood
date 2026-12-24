// Exercise the same public DrawingRead values as a caller importing either
// binary or text drawings. Handles and additions cross the JSON boundary as lists.
import { deepStrictEqual, ok } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  createDrawing,
  measureText,
  inspectText,
  inspectReadText,
  inspectReadDimensions,
  toDWG,
  toDXF,
  readDWG,
  readDXF,
} from "../src/index.ts";

const cli = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/tsdraft-blood"));
const dir = mkdtempSync(join(tmpdir(), "tsdraft-read-check-"));
let count = 0;
const failed = [];

const reference = {
  inspect: inspectText,
  "inspect-read": inspectReadText,
  "inspect-read-dimensions": inspectReadDimensions,
};

function compare(label, command, read, options = {}) {
  const input = JSON.stringify(read);
  const file = join(dir, "drawing.json");
  const path = join(dir, "settings.json");
  const asFile = count++ % 2 === 0;
  const config = JSON.stringify(options, (_, value) => (value instanceof Set ? [...value] : value));
  writeFileSync(path, config);

  if (asFile) writeFileSync(file, input);
  const args = [command, ...(config === "{}" ? [] : ["--options", path]), asFile ? file : "-"];

  const result = spawnSync(cli, args, {
    encoding: "utf8",
    input: asFile ? undefined : input,
    maxBuffer: 64 * 1024 * 1024,
  });

  const expected = JSON.parse(JSON.stringify(reference[command](read, options)));

  try {
    ok(result.status === 0, result.stderr);
    const actual = JSON.parse(result.stdout);

    for (let i = 0; i < Math.max(actual.length, expected.length); i++)
      deepStrictEqual(actual[i], expected[i]);
    deepStrictEqual(actual.length, expected.length);
  } catch (e) {
    failed.push(label + " " + command);
    console.error(label, command, e.message.slice(0, 1050));
  }
}

function both(label, read, opts = {}) {
  compare(label, "inspect-read", read, opts);
  compare(label, "inspect-read-dimensions", read, opts);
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
const scale = { ratio: 12, units: "in" };

const formats = [
  ["DXF", async (d) => readDXF(toDXF(d), { geometry: true })],
  ["DWG", async (d) => readDWG(toDWG(d), { geometry: true })],
];

try {
  for (const [format, load] of formats) {
    const plan = createDrawing({ units: "in" });
    plan.dimensionStyle(dim);
    plan.rect([0, 0], 240, 144);
    plan.linearDimension([0, 0], [240, 0], [0, -36], { style: "D" });
    plan.linearDimension([0, 144], [252, 144], [0, 180], { style: "D" });
    plan.ordinateDimension([320, 180], [315, 175], { style: "D", axis: "x" });
    plan.alignedDimension([0, 0], [300, 360], 10, { style: "D" });
    plan.radiusDimension([400, 400], [405, 405], { style: "D" });
    plan.angularDimension([0, 0], [4, 0], [0, 4], [8, 8], { style: "D" });
    plan.arcLengthDimension([0, 0], 10, 30, 120, [0, 13], { style: "D" });
    const room = await load(plan.build());
    both(format + " dimensions", room);
    both(format + " measured handles", room, {
      handles: new Set(room.model.entities.slice(2, 4).map((e) => e.handle)),
    });
    compare(format + " unread", "inspect-read-dimensions", {
      ...room,
      model: { ...room.model, other: { ACAD_PROXY_ENTITY: 2 } },
    });
    const baseDrawing = createDrawing({ units: "in" });
    baseDrawing.line([10, 0], [30, 0]);
    baseDrawing.text([10, 5], "AREA", { height: 1 });
    const baseRead = await load(baseDrawing.build());
    const host = createDrawing({ units: "in" });
    host.xref("BASE", "base.dwg");
    host.dimensionStyle(dim);
    host.insert("BASE", [0, 0]);
    host.text([10, 5], "HOST", { height: 1 });
    host.linearDimension([10, 0], [30, 0], [10, -4], { style: "D" });
    const referenced = await load(host.build());
    both(format + " loaded xref", referenced, { xrefs: { BASE: baseRead } });
    both(format + " missing xref", referenced);
    compare(format + " blind xref", "inspect-read-dimensions", referenced, {
      xrefs: { BASE: { read: { ...baseRead, model: { ...baseRead.model, other: { MLINE: 1 } } } } },
    });
    const linework = createDrawing({ units: "in" });
    linework.dimensionStyle(dim);
    linework.linearDimension([0, 0], [240, 0], [0, -36], { style: "D" });
    linework.text([20, -37], "ON THE DIMENSION", { height: 2 });
    linework.line([0, -100], [100, -100]);
    linework.text([20, -101], "ON THE PIPE", { height: 2 });
    const scaled = await load(linework.build());
    compare(format + " linework", "inspect-read", scaled, {
      handles: new Set(scaled.model.entities.filter((e) => e.kind === "text").map((e) => e.handle)),
      scale: { ratio: 1, units: "in" },
    });
    const drawing = createDrawing({ units: "in" });
    drawing.dimensionStyle(dim);
    drawing.line([0, 0], [10, 0]);
    drawing.linearDimension([0, 0], [30, 0], [0, -5], { style: "D" });
    drawing.linearDimension([0, 0], [5000, 0], [0, -10], { style: "D" });

    if (format === "DXF") {
      const part = await readDXF(toDXF(drawing.build()), {
        geometry: true,
        only: {
          areas: [
            [
              [-200, -200],
              [200, 200],
            ],
          ],
        },
      });

      compare(format + " partial", "inspect-read-dimensions", part);
      const dxf = toDXF(drawing.build());
      const pos = dxf.indexOf("0\r\nENDSEC", dxf.indexOf("ENTITIES"));

      const groups = [
        0,
        "RAY",
        5,
        "F001",
        330,
        1,
        100,
        "AcDbEntity",
        8,
        0,
        100,
        "AcDbRay",
        10,
        30,
        20,
        -500,
        30,
        0,
        11,
        0,
        21,
        1,
        31,
        0,
      ];

      const withRay = await readDXF(
        dxf.slice(0, pos) + groups.join("\r\n") + "\r\n" + dxf.slice(pos),
        { geometry: true },
      );

      ok(withRay.model.entities.some((e) => e.kind === "ray"));
      compare(format + " construction ray", "inspect-read-dimensions", withRay);

      const old = await readDXF(
        [
          "0\nSECTION\n2\nENTITIES",
          "0\nLEADER\n5\n20\n8\n0\n3\nStandard\n71\n1\n73\n3\n76\n2",
          "10\n0\n20\n0\n10\n100\n20\n0\n340\n30",
          "0\nMTEXT\n5\n30\n8\n0\n10\n101\n20\n0\n40\n1.875\n71\n4\n1\n8 IN PVC",
          "0\nTEXT\n5\n31\n8\n0\n10\n100.2\n20\n-0.3\n40\n1\n1\n12.3",
          "72\n2\n73\n3\n11\n100.2\n21\n-0.3\n0\nENDSEC\n0\nEOF\n",
        ].join("\n"),
        { geometry: true },
      );

      const plotScale = { ratio: 240, units: "in" };
      compare("DXF old leader", "inspect-read", old, { scale: plotScale });
      compare("DXF named leader", "inspect-read", old, {
        scale: plotScale,
        handles: new Set(["20", "30"]),
      });
    }

    const notes = createDrawing({ units: "in" });
    notes.text([0, 0], "FIRST", { height: 1 });
    notes.text([0, 0], "SECOND", { height: 1 });
    notes.text([0, 0], "THIRD", { height: 0.5 });
    notes.line([0, 20], [20, 20]);
    notes.text([4, 19.5], "ON LINE", { height: 1 });
    notes.layer("off", { plot: false }, () => notes.text([0, 0], "HIDDEN", { height: 1 }));
    const labels = await load(notes.build());
    both(format + " overlaps", labels);
    const handles = new Set(labels.model.entities.slice(2).map((e) => e.handle));
    compare(format + " named", "inspect-read", labels, { handles, drawNoPlot: true });
    compare(format + " scaled", "inspect-read", labels, { handles, scale, added: handles });
    const plot = createDrawing({ units: "ft" });
    plot.layout("NOTES", { paper: "ARCH D" }, () => {
      plot.line([1, 1.98], [6, 1.98]);
      plot.text([2, 2], "NOTE", { height: 0.125 });
      plot.text([2, 13], "EDGE", { height: 0.125 });
    });
    const original = await load(plot.build());

    const custom = {
      ...original.layouts[0],
      media: "CUSTOM",
      paperSize: [457.2, 304.8],
      paperUnits: 1,
      plotScale: 25.4,
    };

    compare(
      format + " custom paper",
      "inspect-read",
      { ...original, layouts: [custom] },
      { handles: new Set(custom.entities.map((e) => e.handle)) },
    );
    const sheet = createDrawing({ units: "in" });
    sheet.leaderStyle(leader);
    sheet.line([4.6, 1], [4.6, 7]);
    sheet.text([4.25, 3.9], "MODEL", { height: 0.2 });
    sheet.layout("Sheet", { paper: "ANSI A" }, (v) => {
      v.viewport([1, 1], 8, 6, { center: [5, 4], ratio: 1 });
      sheet.leader("PAPER", { style: "L", at: [4, 4], to: [2, 1] });
      sheet.leader("MASK", { style: "L", at: [4, 2], to: [2, 2], mask: {} });
    });
    const view = await load(sheet.build());
    both(format + " viewport", view, { warnOnScreening: true, checkLeaderTips: true });

    for (const [paperUnits, plotScale] of [
      [0, 0.5],
      [1, 25.4],
      [0, 1 / 25.4],
    ]) {
      const page = { media: "CUSTOM", paperSize: [279.4, 215.9], plotRotation: 0 };
      const layouts = view.layouts.map((l) => ({ ...l, ...page, paperUnits, plotScale }));
      const all = [...view.model.entities, ...layouts.flatMap((l) => l.entities ?? [])];
      const added = new Set(all.map((e) => e.handle));
      const read = { ...view, layouts };
      const label = format + " plot scale " + plotScale;
      both(label, read, { warnOnScreening: true, checkLeaderTips: true });
      compare(label + " added", "inspect-read", read, { added, checkLeaderTips: true });
    }

    const noShaft = structuredClone(view);

    for (const item of noShaft.layouts.flatMap((l) => l.entities ?? [])) {
      if (item.kind === "multileader") item.shaft = "none";
    }

    compare(format + " shaftless notes", "inspect-read", noShaft, {
      warnOnScreening: true,
      checkLeaderTips: true,
    });
    const offices = createDrawing({ units: "in" });
    offices.paragraph("A\\PB\\PC", { at: [0, -24], height: 2 });
    offices.text([0, 0], "GENERAL", { height: 4.5 });
    offices.text([0, 20], "NOTES", { height: 4.5 });
    offices.text([0, 40], "NEW NOTE", { height: 3.5 });
    offices.layer("OTHER", {}, () => offices.text([0, 60], "NEW LAYER", { height: 3.5 }));
    offices.layout("Detail", { paper: "ARCH D" }, (p) => {
      p.viewport([1, 1], 4, 4, { center: [0, 0], ratio: 48 });
      p.viewport([7, 1], 4, 4, { center: [0, 0], ratio: 96, frozenLayers: ["OTHER"] });
      offices.text([2, 7], "SIGN", { height: 0.0625 });
    });
    const floor = await load(offices.build());

    const added = new Set(
      [...floor.model.entities.slice(3), ...floor.layouts.flatMap((l) => l.entities ?? [])].map(
        (e) => e.handle,
      ),
    );

    compare(format + " added in views", "inspect-read", floor, { added, handles: added });

    for (const [paperUnits, plotScale] of [
      [0, 0.5],
      [1, 25.4],
      [1, 40],
    ]) {
      const layouts = floor.layouts.map((l) => ({ ...l, paperUnits, plotScale }));
      const label = format + " added at plot scale " + plotScale;
      compare(label, "inspect-read", { ...floor, layouts }, { added, handles: added });
    }

    const small = createDrawing({ units: "ft" });
    small.text([0, 0], "NEW", { height: 1.5 });
    small.layout("Civil", { paper: "ARCH D" }, (v) =>
      v.viewport([1, 1], 6, 8, { center: [0, 0], ratio: 240 }),
    );
    const file = await load(small.build());
    compare(
      format + " unitless",
      "inspect-read",
      { ...file, header: { ...file.header, insunits: 0 } },
      { added: new Set([file.model.entities[0].handle]), units: "ft" },
    );
    const tag = createDrawing({ units: "in" });
    tag.block("TAG", {}, () => {
      tag.circle([0, 0], 4);
      tag.attribute("MARK", [0, 0], {
        value: "AHU-1",
        height: 4.5,
        align: "center",
        valign: "middle",
      });
    });
    tag.line([180, 0], [220, 0]);
    tag.insert("TAG", [200, 0], { attributes: { MARK: "AHU-1" } });
    const marked = await load(tag.build());
    const insert = marked.model.entities[1];

    for (const handle of [insert.handle, insert.attributes[0].handle]) {
      compare(format + " attribute " + handle, "inspect-read", marked, {
        handles: new Set([handle]),
        scale: { units: "in", ratio: 1 },
      });
    }

    // A mirrored attribute is drawn as an insert of its own, and keeps its own handle.
    const pair = createDrawing({ units: "in" });
    pair.block("PAIR", {}, () => {
      pair.circle([0, 0], 1);
      pair.attribute("A", [0, 0], { value: "a", height: 0.5 });
      pair.attribute("B", [0, 1], { value: "b", height: 0.5 });
    });
    pair.insert("PAIR", [3, 3], { attributes: { A: "FIRST", B: "SECOND" } });

    for (const x of [1.4, 3.2])
      for (const y of [3.1, 4.1]) pair.text([x, y], "OVER", { height: 0.5 });
    const twins = await load(pair.build());
    const owner = twins.model.entities[0];

    for (const mirrored of [[0], [1], [0, 1]]) {
      const read = structuredClone(twins);

      for (const i of mirrored) read.model.entities[0].attributes[i].backward = true;

      const label = format + " mirrored attributes " + mirrored;
      ok(inspectReadText(read).some((w) => w.otherHandle === owner.attributes[mirrored[0]].handle));
      compare(label, "inspect-read", read);

      for (const { handle } of [owner, ...owner.attributes])
        compare(label + " " + handle, "inspect-read", read, { handles: new Set([handle]) });
    }

    const civil = createDrawing({ units: "ft" });
    civil.layer("SURVEY", {}, () => civil.text([0, 0], "15.43", { height: 3.75 }));
    civil.layer("CONTOUR", {}, () => civil.line([0, 20], [200, 20]));
    civil.block("SPOT", {}, () => civil.line([-1, 0], [1, 0]).line([0, -1], [0, 1]));
    civil.insert("SPOT", [10, 70]);
    const base = await load(civil.build());
    const work = createDrawing({ units: "ft" });
    work.text([1, 0], "NEW", { height: 3.75 });
    work.text([100, 18], "GRADE", { height: 3.75 });
    work.text([11.8, 71.8], "LABEL", { height: 3.75 });
    const setup = { units: "ft", ratio: 480 };
    compare(format + " underlay", "inspect", work.build(), { over: { read: base } });
    compare(format + " survey symbols", "inspect", work.build(), {
      over: { read: base },
      scale: setup,
    });
    compare(format + " excluded survey", "inspect", work.build(), {
      over: { read: base, skipLayers: ["contour", "survey"] },
      scale: setup,
    });

    const tagged = createDrawing({ units: "ft" });
    tagged.layer("DETAIL", {}, () => undefined);
    tagged.layer("LABEL", {}, () => undefined);
    tagged.block("TAG", {}, () =>
      tagged.layer("LABEL", () => tagged.attribute("NO", [0, 0], { value: "MH-9", height: 3.75 })),
    );
    tagged.block("HOUSE", {}, () => tagged.layer("DETAIL", () => tagged.insert("TAG", [0, 0])));
    tagged.insert("HOUSE", [0, 0]);
    tagged.layer("DETAIL", () => tagged.insert("TAG", [100, 18]));
    const tags = await load(tagged.build());
    compare(format + " survey attributes", "inspect", work.build(), {
      scale: setup,
      over: { read: tags },
    });
    compare(format + " hidden survey attributes", "inspect", work.build(), {
      scale: setup,
      over: { read: tags, skipLayers: ["detail"] },
    });
    const linked = createDrawing({ units: "ft" });
    const x = measureText({ value: "15.43", height: 3.75, at: [0, 0] }).corners[1][0] + 1;
    linked.text([100, 0], "MH-1", { height: 3.75 });
    linked.layer("LEAD", {}, () => {
      linked.line([x, -20], [x, 1.875]);
      linked.line([x, 1.875], [99.5, 1.875]);
    });
    compare(format + " leader over survey", "inspect", linked.build(), {
      over: { read: base },
      scale: setup,
      leaderLayers: ["lead"],
    });

    if (process.argv.includes("--examples")) {
      for (const name of ["outdoor-kitchen", "site-plan", "shower/shower", "plan-set/set"]) {
        const drawing = (await import("../examples/" + name + ".ts")).default;
        const read = await load(drawing);
        both(format + " " + name, read);
      }
    }
  }

  for (const command of ["inspect-read", "inspect-read-dimensions"]) {
    const invalid = spawnSync(cli, [command, "-"], { input: "{}", encoding: "utf8" });
    ok(
      invalid.status > 0 && invalid.stderr && !invalid.stdout.trim(),
      "Incomplete DrawingRead must be refused",
    );
  }

  deepStrictEqual(failed, []);
  console.log("Matched " + count + " read inspection reports.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
