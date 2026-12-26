// Run with dist/library-check. --examples also checks every sheet and loaded xref.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createDrawing, fromJSON, toSVG } from "../src/index.ts";
import { storedPng } from "../src/raster.ts";
import { rasterSamples } from "./check-raster-samples.mjs";

const binary = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/library-check"));
const temp = mkdtempSync(join(tmpdir(), "tsdraft-scene-"));
let count = 0;

function fileJSON(data) {
  return JSON.stringify(data, (_, value) =>
    value instanceof Uint8Array ? Buffer.from(value).toString("base64") : value,
  );
}

function compare(name, drawing, xrefs, assets) {
  const input = JSON.stringify(drawing);
  const model = fromJSON(input);
  const refs = [];

  if (xrefs) {
    const path = join(temp, "references.json");
    writeFileSync(path, fileJSON(xrefs));
    refs.push("--xrefs", path);
  }

  if (assets) {
    const path = join(temp, "assets.json");
    writeFileSync(path, fileJSON(assets));
    refs.push("--assets", path);
  }

  for (const layout of [undefined, ...(model.layouts ?? []).map((l) => l.name)]) {
    const options = layout === undefined ? [] : ["--layout", layout];
    const expected = toSVG(model, { layout, xrefs, ...assets });

    const { stdout, stderr, status } = spawnSync(binary, ["svg", ...options, ...refs, "-"], {
      input,
      encoding: "utf8",
      maxBuffer: 128 * 1024 * 1024,
    });

    const title = name + " " + (layout ?? "model");

    if (status !== 0) throw Error(title + " failed (" + status + ") " + stderr);

    if (stdout !== expected) {
      let offset = 0;

      while (stdout[offset] === expected[offset]) offset++;
      const around = (s) => s.slice(Math.max(0, offset - 60), offset + 120);
      throw Error(
        title +
          " differs at " +
          offset +
          "\nnative " +
          around(stdout) +
          "\nsource " +
          around(expected),
      );
    }

    count++;
  }
}

try {
  const d = createDrawing();
  compare("empty", d.build());
  d.layer("CUT", { color: 3, lineweight: 0.35 });
  d.layer("VIEW", { plot: false });
  d.textStyle({ name: "Notes", font: "Arial", widthFactor: 0.85, obliqueAngle: 12 });
  d.block("PIN", { base: [1, 2] }, () => {
    d.circle([1, 2], 0.125);
    d.attribute("TAG", [1.5, 2], { value: "A", height: 0.25, style: "Notes" });
  });
  d.block("ROW", {}, () => d.insert("pin", [1, 1], { attributes: { TAG: "A&B" } }));
  d.layer("CUT", () => {
    d.rect([0, 0], 8, 4, { radius: 0.25 });
    d.insert("row", [4, 2], { id: "Row", scale: [-2, 1], rotation: 15 });
    d.arc([2, 3], 0.75, 300, 205);
    d.text([1, 1], "%%c 1.25", { height: 0.2, style: "Notes", align: "center" });
  });
  d.layout("M-01", { paper: "ANSI A" }, (sheet) => {
    d.layer("VIEW", () => sheet.viewport([0.5, 1], 10, 6, { center: [4, 2], ratio: 1, twist: 12 }));
    d.text([0.5, 0.5], "M-01", { height: 0.2 });
  });
  compare("nested inserts", d.build());

  // Keep the definitions flat in the file. The call stack must not grow
  // with the number of blocks encountered while following inserts.
  const viewport = createDrawing();
  viewport.layout("Chain", { paper: "ANSI A" }, (sheet) => {
    sheet.viewport([1, 1], 4, 6, { center: [12000, 0], ratio: 1, twist: 12 });
    sheet.viewport([6, 1], 4, 6, { center: [8000, -1], ratio: 1 });
  });
  const deep = viewport.build();
  const place = (i) => ({ kind: "insert", block: "B" + i, at: [1, 0], layer: "0" });
  const edge = { kind: "line", layer: "0", from: [0, 0], to: [1, 1] };

  const blocks = Array.from({ length: 12000 }, (_, i) => ({
    name: "B" + i,
    base: [0, 0],
    entities: i === 0 ? [edge] : [place(i - 1)],
  }));

  // Resume at the right sibling and keep both sides of the parent's
  // local bounding box while descending with a composed transform.
  blocks[8000].entities.push({ ...edge, to: [1, 2] });
  blocks[4000].entities.unshift({ ...edge, from: [0, -5] });
  compare("deep insert walk", { ...deep, blocks, entities: [place(11999)] });

  // A different scale and two rotations make the local subtree box
  // different from the union of its corners in world coordinates.
  blocks[11990].entities[0].rotation = 30;
  blocks[11989].entities[0].rotation = -30;
  blocks[8001].entities[0].scale = [1, -2];
  compare("transformed viewport chain", { ...deep, blocks, entities: [place(11999)] });

  const notes = createDrawing();
  notes.block("KEY", { base: [1, 2] }, () => {
    notes.circle([1, 2], 0.3, { color: "ByBlock" });
    notes.attribute("NUM", [1, 2], { value: "0", height: 0.1, align: "center" });
  });
  notes.leaderStyle({ name: "NOTES", textHeight: 0.1, arrowSize: 0.12, landing: 0.2, gap: 0.05 });
  notes.leaderStyle({
    name: "CALL",
    textHeight: 0.1,
    arrowSize: 0.12,
    landing: 0.2,
    gap: 0.05,
    block: "KEY",
    blockConnection: "insertion",
    blockScale: 1.5,
  });
  notes.leader(
    { block: "KEY", attributes: { NUM: "21" } },
    { style: "NOTES", at: [2, 2], to: [0, 1], color: 1 },
  );
  notes.leader(
    { block: "KEY" },
    { style: "CALL", at: [4, 4], to: [6, 1], toFarSide: [2, 3], shaft: "curved" },
  );
  notes.leader("TYP.", { style: "NOTES", at: [4, 2], to: [1, 1], shaft: "curved" });
  notes.line([0, 1], [6, 1]);
  notes.layout("Tags", { paper: "ANSI A" }, (sheet) =>
    sheet.viewport([0.5, 0.5], 9, 6, { center: [3, 2], ratio: 1, twist: 18 }),
  );
  notes.layout("Short", { paper: "ANSI A" }, (sheet) =>
    sheet.viewport([1, 1], 1, 1, { center: [0, 1], ratio: 1 }),
  );
  compare("leader symbols", notes.build());
  const fields = createDrawing();
  fields.block("NOTE", { base: [1, 0] }, () =>
    fields.attribute("DESC", [1, 1], {
      kind: "paragraph",
      value: "AB",
      width: 2,
      height: 0.2,
      align: "center",
      valign: "middle",
      rotation: 15,
    }),
  );
  fields.insert("NOTE", [5, 3], {
    rotation: 30,
    scale: [-2, 1],
    attributes: { DESC: "ONE TWO THREE" },
  });
  fields.insert("NOTE", [2, 1], { rotation: -60, scale: [2, 2] });
  compare("paragraph attributes", fields.build());
  const grid = createDrawing();
  grid.block("RING", { base: [1, 1] }, () => grid.circle([1.5, 1], 0.3));
  grid.block("PAIR", {}, () => {
    grid.insert("RING", [0, 0]);
    grid.insert("RING", [0, 1], { rotation: 30 });
  });
  grid.tableStyle({ name: "LIST", textHeight: 0.15 });
  grid.table({
    style: "LIST",
    at: [0, 2],
    rotation: 24,
    columns: [2, 3],
    rows: [
      [{ block: "RING", blockScale: 1.25, align: "right" }, "DETAIL"],
      ["TYPE", { block: "PAIR", valign: "bottom" }],
    ],
  });
  grid.line([0, 0], [6, 0]);
  grid.layout("Schedule", { paper: "ANSI A" }, (sheet) =>
    sheet.viewport([1, 1], 9, 6, { center: [2, 2], ratio: 1, twist: 12 }),
  );
  grid.layout("Detail", { paper: "ANSI A" }, (sheet) => {
    sheet.viewport([1, 1], 2, 3, { center: [0, 1], ratio: 1 });
    sheet.viewport([4, 1], 2, 3, { center: [5, 1], ratio: 1 });
  });
  compare("table cells", grid.build());
  const assembly = createDrawing();
  assembly.xref("NOTES", "notes.dwg");
  assembly.xref("KEYS", "keys.dwg");
  assembly.insert("NOTES", [2, 1], { rotation: 15, scale: [-1.5, 1] });
  assembly.insert("KEYS", [4, 2], { rotation: -20, scale: [1.2, 1] });
  compare("oriented reference symbols", assembly.build(), {
    NOTES: notes.build(),
    KEYS: grid.build(),
  });
  const fills = createDrawing();
  fills.block("SHADING", {}, () => {
    const names = [
      "linear",
      "cylinder",
      "inverted-cylinder",
      "spherical",
      "inverted-spherical",
      "hemispherical",
      "inverted-hemispherical",
      "curved",
      "inverted-curved",
    ];

    for (const [i, name] of names.entries()) {
      fills.hatch(
        [
          {
            points: [
              [i, 0],
              [i + 0.8, 0],
              [i + 0.8, 2],
              [i, 1],
            ],
            bulges: [0, 0, 0.6, 0],
          },
        ],
        {
          gradient: {
            name,
            angle: 15 * i,
            centered: i % 2 === 0,
            colors: [
              [0, 0, 0],
              [245, 123, 50],
            ],
          },
        },
      );
    }

    fills.hatch(
      [
        [1, 2],
        [5, 2],
        [5, 3],
        [1, 3],
      ],
      {
        gradient: { name: "linear", angle: 37, color: [32, 111, 254], tint: 0.6, centered: false },
      },
    );
  });
  fills.insert("SHADING", [9, 0], { rotation: 12, scale: [-1, 1.5] });
  fills.line([0, 0], [9, 0]);
  fills.layout("Gradients", { paper: "ANSI A" }, (sheet) =>
    sheet.viewport([1, 1], 9, 6, { center: [4, 1], ratio: 1, twist: 7 }),
  );
  compare("gradient hatches", fills.build());
  const curves = createDrawing();
  curves.hatch(
    [
      {
        points: [
          [0, 0],
          [4, 0],
        ],
        bulges: [1, 1],
      },
      {
        points: [
          [1, 0],
          [3, 0],
        ],
        bulges: [1, 1],
      },
    ],
    { pattern: { spacing: 0.2, angle: 20, crossed: true } },
  );
  curves.hatch(
    [
      {
        points: [
          [5, 0],
          [5, 2],
          [8, 2],
          [8, 0],
        ],
        bulges: [0, -0.5, 0, -1.25],
      },
    ],
    { pattern: { spacing: 0.25, angle: 0, crossed: true } },
  );
  compare("patterned arcs", curves.build());
  const bands = createDrawing();
  bands.linetype({ name: "BREAK", pattern: [0.35, -0.15] });
  bands.block("TRACK", {}, () => {
    bands.polyline(
      [
        [0, -1],
        [2, -1],
        [3, -2],
      ],
      false,
      {
        widths: [
          [0, 0],
          [0, 0],
        ],
      },
    );
    bands.polyline(
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [3, 1],
      ],
      false,
      { width: 0.15 },
    );
    bands.polyline(
      [
        [0, 2],
        [3, 2],
        [4, 3],
        [5, 1],
      ],
      false,
      {
        widths: [
          [0.15, 0.05],
          [0.05, 0.3],
          [0, 0],
        ],
        bulges: [0, 0.9, -1.5],
      },
    );
    bands.polyline(
      [
        [1, 3],
        [3, 3],
        [3, 4],
        [1, 4],
      ],
      true,
      { width: 0.2, bulges: [0, 1, 0, 1] },
    );
  });
  bands.insert("TRACK", [3, 0], { scale: [-1.2, 0.75], rotation: 30 });
  compare("wide curves", bands.build());

  for (const linetypeGeneration of [false, true]) {
    const dashed = createDrawing();
    dashed.linetype({ name: "BREAK", pattern: [0.35, -0.15] });
    const opts = { linetype: "BREAK", linetypeGeneration };
    dashed.polyline(
      [
        [0, 2],
        [1, 2],
        [2, 3],
      ],
      false,
      { ...opts, bulges: [0, 0] },
    );
    dashed.polyline(
      [
        [0, 0],
        [3, 1],
        [4, 4],
      ],
      false,
      { ...opts, bulges: [0.7, 0] },
    );
    dashed.polyline(
      [
        [2, 3],
        [4, 3],
        [4, 4],
        [2, 4],
      ],
      true,
      { ...opts, width: 0.15, bulges: [0, 1, 0, 1] },
    );
    dashed.polyline(
      [
        [0, 0],
        [1, 0],
        [1, 2],
      ],
      false,
      {
        ...opts,
        widths: [
          [0.3, 0.2],
          [0.2, 0.05],
        ],
        bulges: [-0.5, 0],
      },
    );
    compare("dashed curves " + linetypeGeneration, dashed.build());
  }

  const pipe = createDrawing();
  pipe.textStyle({ name: "LT", font: "Arial" });
  pipe.linetype({
    name: "WATER",
    pattern: [0.75, -0.1, -0.1],
    marks: [
      { after: 1, text: "W", style: "LT", height: 0.1, offset: [-0.035, -0.05], orient: "upright" },
    ],
  });
  pipe.block("RUN", {}, () => {
    pipe.polyline(
      [
        [0, 0],
        [4, 0],
        [2, 1],
        [0, 3],
      ],
      false,
      { width: 0.08, bulges: [1, 0, -0.5], linetype: "WATER", linetypeGeneration: true },
    );
    pipe.arc([0, 0], 2, 60, 270, { linetype: "WATER" });
    pipe.circle([2, 0], 1, { linetype: "WATER" });
  });
  pipe.insert("RUN", [1, 1], { scale: [-2, 1.25], rotation: 27 });
  compare("oriented marks", pipe.build());
  const marks = createDrawing({ pointStyle: { figure: "plus", square: true, circle: true } });
  marks.point([1, 2], { rotation: 20 });
  marks.ellipse([1, 2], [2, 1], 0.5);
  marks.ellipse([5, 2], [0, 2], 0.75, { startParameter: 250, endParameter: 90 });
  marks.controlSpline(
    [
      [0, 0],
      [1, 2],
      [3, 2],
    ],
    { degree: 2 },
  );
  marks.controlSpline(
    [
      [0, 1],
      [1, 2],
      [3, 2],
    ],
    { degree: 2, weights: [1, Math.SQRT1_2, 1] },
  );
  marks.spline([
    [0, 0],
    [2, 1],
    [3, 0],
    [4, 3],
  ]);
  marks.wipeout([
    [0, 0],
    [0, 1],
    [1, 1],
  ]);
  marks.paragraph("First line\nSecond line\nThird line", {
    at: [2, 1],
    width: 2,
    height: 0.15,
    columns: { count: 2, height: 0.5, gutter: 0.15 },
  });
  marks.paragraph("NOTE", { at: [1, 1], height: 0.15, mask: {} });
  marks.layout("Curves", { paper: "ANSI A" }, (sheet) => {
    sheet.viewport([0.5, 0.5], 9, 6, { center: [3, 1], ratio: 1 });
  });
  compare("curves and marks", marks.build());
  const files = createDrawing();
  files.image("base/aerial.png", [1, 2], {
    pixels: [200, 150],
    width: 6,
    rotation: 17,
    clip: [
      [1, 3],
      [3, 4],
    ],
  });
  files.underlay("plans/main.pdf", [2, 6], { page: "3", pageSize: [11, 8.5], scale: 0.4 });
  files.underlay("plans/base.pdf", [4, 2], { pageSize: [11, 8.5], rotation: 20, on: false });
  compare("missing files", files.build());
  const pixels = Uint8Array.from({ length: 48 }, (_, i) => i * 31);
  const png = storedPng(4, 3, 4, pixels);

  const jpeg = Uint8Array.from([
    255, 216, 255, 225, 0, 8, 69, 120, 105, 102, 0, 0, 255, 194, 0, 8, 8, 0, 3, 0, 4, 3, 255, 217,
  ]);

  const assets = {
    images: { "A/site.png": png, "B/site.jpg": jpeg, "broken.png": new Uint8Array([1, 2, 3]) },
    underlays: { "A/main.pdf": { 1: png, 3: storedPng(4, 3, 2, pixels.subarray(0, 24)) } },
  };

  const raster = createDrawing();
  raster.image("A/site.png", [0, 0], {
    pixels: [4, 3],
    width: 4,
    transparent: true,
    rotation: 15,
    clip: [
      [0.5, 1],
      [2, 2],
    ],
    invertClip: true,
  });
  raster.image("A/site.png", [5, 0], { pixels: [4, 3], width: 2 });
  raster.image("A/site.png", [5, 2], { pixels: [4, 3], width: 2 });
  raster.image("B/site.jpg", [3, 2], { pixels: [4, 3], width: 1 });
  raster.image("broken.png", [6, 4], { pixels: [4, 3], width: 1 });
  raster.underlay("A/main.pdf", [0, 3], {
    pageSize: [4, 3],
    rotation: -10,
    clip: [
      [1, 3],
      [2, 3],
      [2, 4],
    ],
    invertClip: true,
  });
  raster.underlay("A/main.pdf", [3, 3], { pageSize: [4, 3], contrast: 75, fade: 20, scale: 0.4 });
  raster.underlay("A/main.pdf", [3, 5], {
    page: "3",
    pageSize: [4, 3],
    monochrome: true,
    fade: 10,
    scale: 0.4,
  });
  raster.line([0, 0], [7, 2]);
  raster.layout("Photos", { paper: "ANSI A" }, (sheet) => {
    sheet.viewport([0.5, 0.5], 5, 6, { center: [2, 3], ratio: 1, twist: 7 });
    sheet.viewport([6, 0.5], 4, 6, { center: [6, 3], ratio: 1 });
  });
  compare("supplied files", raster.build(), undefined, assets);
  const map = createDrawing();
  map.xref("PHOTO", "photo.dwg");
  map.insert("PHOTO", [10, 2], { rotation: 18, scale: [-1, 1.5] });
  compare(
    "xref files",
    { ...map.build(), imageFrame: false, underlayFrame: "screen" },
    { PHOTO: { drawing: raster.build(), ...assets } },
  );
  const swatches = createDrawing();
  const images = {};
  const pages = {};

  for (const [index, file] of rasterSamples().entries()) {
    const sheet = String(index + 1);
    const path = sheet + ".png";
    images[path] = file;
    pages[sheet] = file;
    swatches.image(path, [index * 20, 0], { pixels: [17, 11], width: 17 });
    swatches.underlay("samples.pdf", [index * 20, 20], {
      page: sheet,
      pageSize: [17, 11],
      contrast: 68,
      fade: 7,
    });
  }

  compare("filtered and interlaced PNGs", swatches.build(), undefined, {
    images,
    underlays: { "samples.pdf": pages },
  });
  const host = createDrawing();
  host.xref("BASE", "base.dwg");
  host.insert("BASE", [12, 3]);
  host.insert("BASE", [20, 5], { rotation: 30 });
  const site = createDrawing();
  site.layer("GRID", { color: 2 });
  site.layer("GRID", () => site.line([0, 0], [5, 2]));
  site.xref("LOCAL", "details.dwg", { attach: true });
  site.insert("LOCAL", [2, 1]);
  const detail = createDrawing();
  detail.circle([0, 0], 0.2);
  const rotated = createDrawing();
  rotated.xref("CORNER", "corner.dwg");
  rotated.insert("CORNER", [5, 7], { rotation: 45, scale: [2, 1] });
  const corner = createDrawing();
  corner.line([0, 0], [2, 0]);
  corner.line([2, 0], [2, 3]);
  compare("rotated xref bounds", rotated.build(), { CORNER: corner.build() });
  compare("unloaded xref", host.build());
  compare("nested xref", host.build(), {
    BASE: { drawing: site.build(), xrefs: { LOCAL: detail.build() } },
  });

  for (const path of process.argv.slice(3)) {
    if (path === "--examples") {
      for (const name of ["outdoor-kitchen", "shower/shower", "site-plan", "plan-set/set"]) {
        const example = await import("../examples/" + name + ".ts");
        compare(name, example.default, example.xrefs);
      }
    } else compare(path, fromJSON(readFileSync(path, "utf8")));
  }

  console.log("Matched " + count + " native SVG pictures byte for byte.");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
