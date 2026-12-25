// Compare imported scene geometry, fragment boundaries, definition ownership
// and conversion notes using only tsdraft drawings and synthetic inputs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createDrawing, readDXF, readDWG, readPicture, toDXF, toDWG, toSVG } from "../src/index.ts";

import { storedPng } from "../src/raster.ts";
import { frameData, frameFile } from "../test/ole-drawing.ts";

const binary = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/library-check"));
const temp = mkdtempSync(join(tmpdir(), "tsdraft-read-picture-"));
let count = 0;
let errors = 0;

function compare(name, actual, expected) {
  if (actual === expected) return;
  let at = 0;
  const a = String(actual);
  const b = String(expected);

  while (at < Math.min(a.length, b.length) && a[at] === b[at]) at++;
  const near = (s) => s.slice(Math.max(0, at - 55), at + 95);
  throw Error(name + " at " + at + "\nnative " + near(a) + "\nsource " + near(b));
}

function check(name, input, xrefs, assets, options = {}) {
  const json = JSON.stringify(input);
  const read = JSON.parse(json);
  const flags = [];

  for (const [key, value] of Object.entries({ xrefs, assets, options })) {
    if (!value || !Object.keys(value).length) continue;
    const path = join(temp, key + ".json");
    writeFileSync(
      path,
      JSON.stringify(value, (_, data) =>
        data instanceof Uint8Array ? Buffer.from(data).toString("base64") : data,
      ),
    );
    flags.push("--" + key, path);
  }

  for (const layout of [undefined, ...read.layouts.map((l) => l.name)]) {
    const label = name + " " + (layout ?? "model");
    const args = layout === undefined ? flags : [...flags, "--layout", layout];

    try {
      const config = { ...options, xrefs, ...assets, layout };
      const expected = readPicture(read, config);
      compare(label + " reference", expected.svg, toSVG(read, config));

      for (const cmd of ["picture", "svg-read"]) {
        const { stdout, stderr, status } = spawnSync(binary, [cmd, ...args, "-"], {
          input: json,
          encoding: "utf8",
          maxBuffer: 128 * 1024 * 1024,
        });

        if (status !== 0)
          throw Error(label + " " + cmd + " failed (" + status + ") " + stderr.slice(0, 250));

        if (cmd === "picture") {
          const picture = JSON.parse(stdout);
          compare(label + " svg", picture.svg, expected.svg);
          assert.deepEqual(
            picture,
            JSON.parse(JSON.stringify(expected)),
            label + " fragments, definitions and notes",
          );
        } else compare(label + " svg-read", stdout, expected.svg);
        count++;
      }
    } catch (error) {
      if (errors++ < 14) console.error(label, error.message.slice(0, 500));
    }
  }
}

const dxf = (drawing) => readDXF(toDXF(drawing), { geometry: true });
const dwg = (drawing) => readDWG(toDWG(drawing), { geometry: true });

async function references(xrefs, read = dxf) {
  if (!xrefs) return;

  return Object.fromEntries(
    await Promise.all(
      Object.entries(xrefs).map(async ([name, ref]) => [
        name,
        ref.drawing
          ? { read: await read(ref.drawing), xrefs: await references(ref.xrefs, read) }
          : await read(ref),
      ]),
    ),
  );
}

try {
  const d = createDrawing({ units: "in" });
  d.layer("CUT", { color: 3 }, () => d.line([1, 4], [3, 1]));
  d.text([1, 2], "Hello", { height: 1 });
  d.layout("P", { paper: "ANSI A" }, (s) => s.viewport([1, 1], 7, 5, { ratio: 1, center: [2, 1] }));
  const sample = await dxf(d.build());
  check("dxf", sample);

  const withModel = (...entities) => ({
    ...sample,
    model: { ...sample.model, entities, drawOrder: [] },
  });

  const line = (handle, from, to) => ({ kind: "line", layer: "0", handle, from, to });

  const lines = withModel(
    line("0A", [0, 0], [2, 1]),
    line("B", [3, 0], [3, 1]),
    line("CD", [-1, 1], [4, 1]),
  );

  lines.model.drawOrder = ["00b", "a"];
  check("draw order", lines, undefined, undefined, { view: [-0.5, -0.5, 3.5, 2], margin: 0.05 });

  const outline = [
    [0, 0],
    [2, 0],
    [2, 2],
    [0, 2],
  ];

  const host = createDrawing({ units: "in" });
  host.xref("BASE", "source.dwg");
  host.insert("BASE", [0, 0]);
  host.layout("Sheet", { paper: "ANSI A" }, (s) =>
    s.viewport([0, 0], 10, 8, { center: [3, 2], ratio: 1 }),
  );
  const imported = await dxf(host.build());

  for (const inverted of [false, true]) {
    imported.model.entities[0].clip = { outline, inverted };
    check("clipped xref " + inverted, imported, { base: lines });
  }

  delete imported.model.entities[0].clip;
  const graphic = createDrawing({ units: "in" });

  const gradient = {
    name: "linear",
    colors: [
      [255, 0, 0],
      [0, 0, 255],
    ],
  };

  graphic.hatch([{ points: outline }], { gradient });
  graphic.hatch([{ points: outline.map(([x, y]) => [x + 3, y]) }], { gradient });
  graphic.image("img.png", [0, 0], { width: 2, pixels: [2, 1] });
  graphic.image("img.png", [0, 2], { width: 2, pixels: [2, 1] });
  const base = await dxf(graphic.build());
  const pixels = storedPng(2, 1, 3, new Uint8Array([12, 23, 34, 56, 67, 78]));
  const images = { "img.png": pixels };

  for (const e of base.model.entities)
    if (e.kind === "image") {
      e.fade = 50;
      e.clip = [e.at, [e.at[0] + 1, e.at[1] + 1]];
    }

  check("image and gradient", base, undefined, { images });
  check("xref defs", imported, { BASE: { read: base, images } });
  const raster = base.model.entities.at(-1);
  check("image frame", withModel({ ...raster, hidden: true }), undefined, { images });
  check("mirrored image", withModel({ ...raster, v: [0, -1] }), undefined, { images });

  const underlay = {
    kind: "underlay",
    layer: "0",
    path: "missing.pdf",
    page: "2",
    at: [10, 20],
    scale: [2, 3],
    rotation: 30,
  };

  check("missing page", withModel(underlay));
  const pageSizes = { "missing.pdf": { 2: [2, 1] } };
  check("page", withModel(underlay), undefined, {
    pageSizes,
    underlays: { "missing.pdf": { 2: pixels } },
  });

  const leader = {
    kind: "leader",
    handle: "F01",
    layer: "0",
    style: "Standard",
    points: [
      [0, 0],
      [1, 0],
      [3, 0],
    ],
    shaft: "straight",
    arrowhead: true,
  };

  check("old leader", withModel(leader));

  const ellipse = {
    kind: "ellipse",
    center: [1, 1, 0],
    majorAxis: [1, 0, 0],
    normal: [0, 0, 1],
    ratio: 1,
  };

  const solid = {
    kind: "3dsolid",
    handle: "F01",
    layer: "0",
    edges: [
      { kind: "line", from: [1, 2, 3], to: [4, 1, 2] },
      ellipse,
      { ...ellipse, normal: [0, 1, 0] },
      { ...ellipse, ratio: 0.5, startParameter: 30, endParameter: 150 },
    ],
  };

  check("modeler", withModel(solid));
  const notes = createDrawing();
  notes.block("TAG", {}, () => {
    notes.circle([0, 0], 0.3);
    notes.attribute("NUM", [0, 0], { value: "0", height: 0.1 });
  });
  notes.leaderStyle({ name: "CALLOUT", textHeight: 0.1, arrowSize: 0.12, landing: 0.2, gap: 0.05 });
  notes.leader(
    { block: "TAG", attributes: { NUM: "21" } },
    { style: "CALLOUT", at: [2, 2], to: [0, 1], color: 1 },
  );
  check("leader with block", await dxf(notes.build()));

  const custom = {
    ...sample,
    layouts: sample.layouts.map((l) => ({
      ...l,
      media: "CUSTOM size",
      paperSize: [210, 297],
      paperUnits: 1,
      plotRotation: 1,
    })),
  };

  check("paper units", custom);
  const scaled = createDrawing({ units: "in" });
  scaled.line([-2, 0], [2, 0], { linetype: "HIDDEN" });
  scaled.arc([0, 0], 1.5, 20, 250, { linetype: "HIDDEN" });
  scaled.point([1, 1]);
  scaled.layout("Plan", { paper: "ANSI B" }, (s) => {
    s.viewport([14, 2], 4, 4, { center: [0, 0], ratio: 2 });
    scaled.line([1, 1], [16, 1], { lineweight: 0.5 });
    scaled.arc([5, 5], 2, 10, 200, { linetype: "HIDDEN" });
    scaled.point([3, 3]);
    scaled.text([3, 8], "PLOTTED", { height: 0.25 });
  });
  const sheets = await dxf(scaled.build());
  const settings = { media: "CUSTOM", paperSize: [431.8, 279.4], plotRotation: 0 };

  // A sheet can keep a paper tsdraft names, and still have a plot scale.
  for (const [paperUnits, plotScale, page] of [
    [1, 25.4],
    [0, 1 / 25.4],
    [0, 0.5, settings],
    [1, 25.4, settings],
    [1, 1 / 3, settings],
    [0, 1e-320],
    [0, -2],
  ]) {
    const layouts = sheets.layouts.map((l) => ({ ...l, ...page, paperUnits, plotScale }));
    const name = "plot scale " + plotScale + (page ? " custom" : "");
    check(name, { ...sheets, layouts });

    for (const plotStyleTable of ["DWF Virtual Pens.ctb", "monochrome.ctb"])
      check(name + " " + plotStyleTable, {
        ...sheets,
        layouts: layouts.map((l) => ({ ...l, plotStyleTable })),
      });
    check(name + " cropped", { ...sheets, layouts }, undefined, undefined, {
      view: [3, 1, 16.5, 5],
      margin: 0.25,
    });
  }

  const ole = frameFile(frameData(24));

  for (const olePictures of [false, true])
    check("ole " + olePictures, await readDXF(ole, { geometry: true, olePictures }));
  const detached = createDrawing();
  detached.leaderStyle({
    name: "note",
    textHeight: 0.2,
    arrowSize: 0.12,
    landing: 0.3,
    gap: 0.07,
    frame: true,
  });
  detached.leader("ROOM", { style: "note", at: [2, 2], to: [1, 1] });

  const plain = toDXF(detached.build()).replace(
    /^ *302\r?\nLEADER\{\r?\n[\s\S]*?^ *303\r?\n\}\r?\n/gm,
    "",
  );

  check("detached leader", await readDXF(plain, { geometry: true }));

  const text = {
    kind: "text",
    handle: "F10",
    layer: "0",
    value: "EXIT",
    at: [2, 2],
    stored: [2, 2],
    alignAt: [6, 2],
    align: "fit",
    startFrom: "file",
    height: 1,
    rotation: 0,
    style: "Standard",
  };

  check("text", withModel(text, { ...text, align: "aligned", backward: true, handle: "F11" }));

  const mtext = {
    kind: "mtext",
    handle: "F12",
    layer: "0",
    value: "old / first",
    at: [2, 2],
    height: 0.5,
    rotation: 0,
    style: "Standard",
    width: 10,
    attachment: 1,
    lineSpacing: 1,
    lineSpacingStyle: "at-least",
    fieldText: {
      template: "%<\\_FldIdx 0>% / %<\\_FldIdx 1>%",
      parts: [
        { code: '\\AcVar Filename \\f "%tc1%fn2"', value: "old", evaluation: 63 },
        { code: "\\AcVar ctab", value: "first", evaluation: 63 },
      ],
    },
  };

  check("fields", imported, { BASE: withModel(mtext) }, undefined, { file: "s-1.dxf" });
  check("host fields", withModel(mtext));

  // A sheet's name that no field can show leaves only the texts that show it as saved.
  const [file, sheet] = mtext.fieldText.parts;

  const alone = (part, at) => ({
    ...mtext,
    at,
    value: part.value,
    fieldText: { template: "%<\\_FldIdx 0>%", parts: [part] },
  });

  const titles = withModel(mtext, alone(file, [2, 3]), alone(sheet, [2, 4]));
  const outer = createDrawing({ units: "in" });
  outer.xref("BASE", "source.dwg", { attach: true });
  outer.insert("BASE", [0, 0]);
  const attached = { BASE: { read: await dxf(outer.build()), xrefs: { BASE: titles } } };

  for (const name of ["", "n".repeat(255), "n".repeat(256), "A\tB", "A\x7fB"]) {
    const layouts = imported.layouts.map((l) => ({ ...l, name }));

    for (const [kind, xrefs] of [
      ["", { BASE: titles }],
      ["nested ", attached],
    ])
      check(
        kind + "fields on " + JSON.stringify(name.slice(-4) + name.length),
        { ...imported, layouts },
        xrefs,
        undefined,
        { file: "q.dwg" },
      );
  }

  for (const [code, evaluation] of [
    ["\u3000\\AcVar\u00a0ctab", 63],
    ["\\AcVar\u200bctab", 63],
    ["\\AcVar\u2003Date", 32],
    ["\\AcVar Date\u0085", 32],
    ["\\AcVar Dates", 32],
  ])
    check("field code " + JSON.stringify(code), {
      ...withModel({
        ...mtext,
        value: "old",
        fieldText: { template: "%<\\_FldIdx 0>%", parts: [{ code, value: "old", evaluation }] },
      }),
    });
  const inner = createDrawing({ units: "in" });
  inner.xref("ATTACHED", "drawing.dwg", { attach: true });
  inner.insert("ATTACHED", [0, 0]);
  check("nested", imported, {
    BASE: { read: await dxf(inner.build()), xrefs: { ATTACHED: sample } },
  });
  const grid = createDrawing({ units: "in" });
  grid.tableStyle({ name: "CELLS", textHeight: 0.2 });
  grid.table({ style: "CELLS", at: [0, 0], columns: [1], rows: [["UNBROKENWORD"]] });
  check("table cells", await dxf(grid.build()));
  const colors = { ink: [7, 11, 21], background: [240, 242, 244] };
  check("far view", withModel(line("FA", [4e7, 0], [4e7 + 10, 5])), undefined, undefined, {
    view: [4e7, 0, 4e7 + 10, 5],
    ...colors,
  });
  check("dwg", await dwg(d.build()));
  check(
    "workshop",
    await readDWG(readFileSync(new URL("../test/workshop.dwg", import.meta.url)), {
      geometry: true,
    }),
  );

  if (process.argv.includes("--examples")) {
    for (const name of ["outdoor-kitchen", "shower/shower", "site-plan", "plan-set/set"]) {
      const example = await import("../examples/" + name + ".ts");
      const reader = process.argv.includes("--dwg") ? dwg : dxf;
      check(
        name,
        await reader(example.default),
        await references(example.xrefs, reader),
        example.images ? { images: example.images } : undefined,
      );
    }
  }

  if (errors) throw Error(errors + " sets differ after " + count + " matches");
  console.log("Matched " + count + " imported SVG and read pictures.");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
