// Compare the complete command, including file discovery, with public
// TypeScript exports. Run it in a different directory with no Node on PATH.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import * as lib from "../src/index.ts";
import { framed } from "../cli/src/framed.ts";
import { collect } from "../cli/src/worker/imports.ts";
import { readContext } from "../cli/src/worker/reads.ts";
import { grayPng, pdfPage } from "../cli/test/pixels.ts";
import { timeLimit } from "../test/time-limit.ts";

const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const cwd = realpathSync(mkdtempSync(join(tmpdir(), "render project ")));
const project = join(cwd, "project");
const sub = join(project, "plans");
const font = "JetBrainsMono-Regular.ttf";
const bytes = readFileSync(new URL("../cli/assets/fonts/" + font, import.meta.url));
const face = lib.readTextFont(font, bytes);
const image = grayPng(2, 2);
const page = grayPng(110, 85);
const path = (name) => join(sub, name);
const encoded = (data) => Buffer.from(data).toString("base64");
const flags = ["--project-dir", project];
const png = existsSync(join(dirname(binary), "resvg"));
let count = 0;

function run(name, args = flags, failure) {
  const result = spawnSync(binary, ["render", name, ...args, "--out", "export-" + ++count], {
    cwd,
    env: { PATH: "" },
    encoding: "utf8",
    timeout: timeLimit(25000),
    maxBuffer: 16 << 20,
  });

  assert.ifError(result.error);

  if (failure) {
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, failure);
    assert.equal(result.stdout, "");
    assert.equal(existsSync(join(cwd, "export-" + count)), false);

    return;
  }

  assert.ok(result.stdout, result.stderr);
  const state = JSON.parse(result.stdout);
  assert.equal(state.ok, true, state.error?.message);
  assert.equal(
    result.status,
    state.diagnostics.some((d) => d.severity === "error") ? 2 : 0,
    result.stderr,
  );

  return state;
}

function svg(report) {
  return readFileSync(report.outputs.svg, "utf8");
}

function equal(actual, expected) {
  if (actual === expected) return;
  let at = 0;

  while (at < actual.length && actual[at] === expected[at]) at++;
  assert.fail(
    "SVG at " +
      at +
      "\nBlood " +
      actual.slice(at, at + 140) +
      "\nTS " +
      expected.slice(at, at + 140),
  );
}

async function imported(name, read) {
  collect([]);
  const inputs = { readerOf: () => assert.fail("unexpected reference") };
  const { diagnostics, options } = await readContext(lib, inputs, name, read, false);
  const result = run(name);
  assert.deepEqual(result.diagnostics, diagnostics);
  equal(svg(result), framed(lib.readPicture(read, { ...options, margin: 0 }).svg).svg);
}

async function media() {
  const doc = {
    format: 0,
    units: "in",
    dxf: "R2018",
    layers: [{ name: "0", color: 7 }],
    entities: [
      {
        kind: "image",
        layer: "0",
        path: "seal.png",
        pixels: [2, 2],
        at: [0, 0],
        width: 4,
        height: 3,
      },
      {
        kind: "underlay",
        layer: "0",
        path: "cover.pdf",
        page: "1",
        pageSize: [11, 8.5],
        at: [5, 0],
      },
    ],
  };

  const file = path("sample.json");
  writeFileSync(file, lib.toJSON(doc));
  writeFileSync(path("seal.png"), image);
  writeFileSync(path("cover.pdf"), pdfPage(792, 612));
  writeFileSync(path("cover.pdf.page1.png"), page);

  const manual = {
    images: { "seal.png": encoded(image) },
    underlays: { "cover.pdf": { 1: encoded(page) } },
    pageSizes: { "cover.pdf": { 1: [11, 8.5] } },
  };

  const reference = path("assets.json");
  writeFileSync(reference, JSON.stringify(manual));
  const explicit = run(file, ["--assets", reference]);
  const discovered = run(file);
  equal(svg(discovered), svg(explicit));
  assert.deepEqual(discovered.diagnostics, explicit.diagnostics);
  assert.ok(svg(discovered).includes(encoded(image)));
  assert.ok(svg(discovered).includes(encoded(page)));
  assert.ok(!svg(run(file, [])).includes(encoded(image)));
  run(file, ["--project-dir", join(project, "other")], /project directory/);
  run("-", flags, /local drawing/);
  run(file, [...flags, ...flags], /only once/);
  run(file, [...flags, "--dxf", path("seal.png")], /conflicts/);
  assert.deepEqual(readFileSync(path("seal.png")), Buffer.from(image));

  const dxf = lib.toDXF(doc);
  const dwg = lib.toDWG(doc);
  writeFileSync(path("plan.dxf"), dxf);
  writeFileSync(path("plan.dwg"), dwg);
  const readDXF = await lib.readDXF(dxf, { geometry: true, olePictures: true });
  const readDWG = await lib.readDWG(dwg, { geometry: true, olePictures: true });
  await imported(path("plan.dxf"), readDXF);
  await imported(path("plan.dwg"), readDWG);

  // A wrong size still belongs in the notes. Drawing it would be misleading.
  writeFileSync(path("seal.png"), grayPng(3, 4));
  writeFileSync(path("cover.pdf.page1.png"), grayPng(85, 110));
  await imported(path("plan.dxf"), readDXF);
  await imported(path("plan.dwg"), readDWG);
  // A supplied page can override its sibling without discarding page sizes.
  writeFileSync(reference, JSON.stringify({ images: manual.images, underlays: manual.underlays }));
  equal(svg(run(file, [...flags, "--assets", reference])), svg(explicit));
  rmSync(path("seal.png"));
  writeFileSync(join(cwd, "outside.png"), image);
  symlinkSync(join(cwd, "outside.png"), path("seal.png"));
  const blocked = run(file);
  assert.ok(!svg(blocked).includes(encoded(image)));
  assert.ok(blocked.diagnostics.some((d) => d.message.includes("seal.png")));
}

async function fonts() {
  const d = lib.createDrawing({ units: "in" });
  d.textStyle({ name: "LABEL", font: "Arial" });
  d.text([2, 2], "Readable", { height: 0.6, align: "right", style: "LABEL" });
  d.layout("Label", { paper: "ANSI A" }, (s) =>
    s.viewport([0, 0], 10, 8, { center: [3, 2], ratio: 1 }),
  );
  const drawing = d.build();
  const contents = lib.toDXF(drawing).replace("arial.ttf", font).replace("Arial", face.family);
  const file = path("label.dxf");
  writeFileSync(file, contents);
  mkdirSync(join(project, "fonts"));
  writeFileSync(join(project, "fonts", font), bytes);
  const raw = await lib.readDXF(contents, { geometry: true, olePictures: true });
  const measured = lib.withTextFonts(raw, [face]);
  const args = [...flags, "--pdf", ...(png ? ["--pngs", "2", "--width", "320"] : [])];
  const report = run(file, args);
  equal(svg(report), framed(lib.readPicture(measured, { margin: 0 }).svg).svg);
  assert.notEqual(svg(report), svg(run(file, [])));
  const sheet = report.outputs.layouts[0];
  const expected = lib.readPicture(measured, { layout: sheet.name, margin: 0 }).svg;
  equal(readFileSync(sheet.svg, "utf8"), expected);
  assert.ok(sheet.pngFonts.some((f) => f.face === face.family && f.font === face.family));
  assert.ok(sheet.pdfFonts.some((f) => f.face === lib.pdfFace(face.family, bytes)));
  const pdf = lib.svgToPDF([expected], { fonts: { [face.family]: bytes } });
  assert.ok(readFileSync(report.outputs.pdf).equals(Buffer.from(pdf)));
  assert.ok(readFileSync(sheet.pdf).equals(Buffer.from(pdf)));

  if (png) assert.ok(readFileSync(sheet.png).length > 100);

  const assets = path("fonts.json");
  writeFileSync(path("label.json"), lib.toJSON(drawing));
  writeFileSync(assets, JSON.stringify({ fonts: { Arial: encoded(bytes) } }));
  const replacement = run(path("label.json"), [...args, "--assets", assets]);
  const printed = replacement.outputs.layouts[0];
  const data = lib.svgToPDF([lib.toSVG(drawing, { layout: "Label" })], { fonts: { Arial: bytes } });
  assert.ok(readFileSync(printed.pdf).equals(Buffer.from(data)));
  assert.ok(printed.pngFonts.some((f) => f.font === "Arial" && f.face === face.family));
}

try {
  mkdirSync(sub, { recursive: true });
  await media();
  await fonts();
  console.log(
    count +
      " project renders and refusals matched for JSON, DXF, DWG, images, PDF underlays and fonts.",
  );
} finally {
  rmSync(cwd, { force: true, recursive: true });
}
