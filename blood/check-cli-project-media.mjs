// blood build tsdraft.project_media_check.main --dev -o dist/project-media-check
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import * as lib from "../src/index.ts";
import { collect } from "../cli/src/worker/imports.ts";
import {
  pageFiles,
  pageSizesOf,
  rasterFiles,
  shxFilesOf,
} from "../cli/src/worker/picture-files.ts";
import { grayPng, pdfPage } from "../cli/test/pixels.ts";
import { timeLimit } from "../test/time-limit.ts";

const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/project-media-check"));
const temp = realpathSync(mkdtempSync(join(tmpdir(), "project media ")));
const root = join(temp, "root");
const dir = join(root, "draft");
const host = join(dir, "plan.json");
const png = grayPng(2, 2);
const sheet = grayPng(110, 85);
const pdf = pdfPage(792, 612);
const base64 = (data) => Buffer.from(data).toString("base64");
let count = 0;

function run(doc, options = {}, failure) {
  const input = JSON.stringify({ root, host, authored: true, doc, ...options });

  const result = spawnSync(binary, [], {
    input,
    encoding: "utf8",
    env: { ...process.env, PATH: "" },
    timeout: timeLimit(30000),
    maxBuffer: 16 << 20,
  });

  assert.ifError(result.error);
  count++;

  if (failure) {
    assert.equal(result.status, 1);
    assert.match(result.stderr, failure);
    assert.equal(result.stdout, "");

    return;
  }

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");

  return JSON.parse(result.stdout);
}

const image = (path, pixels = [2, 2]) => ({
  kind: "image",
  layer: "0",
  path,
  pixels,
  at: [0, 0],
  width: 4,
  height: 3,
});

const page = (path, number = "1", pageSize = [11, 8.5]) => ({
  kind: "underlay",
  layer: "0",
  path,
  page: number,
  pageSize,
  at: [5, 0],
});

const drawing = (...entities) => ({
  format: 0,
  units: "in",
  dxf: "R2018",
  layers: [{ name: "0", color: 7 }],
  entities,
});

function compare(doc, authored = true) {
  const paths = [];
  collect(paths);
  const diagnostics = [];
  const budget = { total: 0 };
  const { pageSizes, pdfs } = authored ? {} : pageSizesOf(lib, host, doc, diagnostics);
  const shown = authored ? doc : lib.pictureDrawing(doc, { pageSizes }).drawing;
  const { images, diagnostics: rasters } = rasterFiles(lib, shown, host, budget);
  const { underlays, diagnostics: pages } = pageFiles(lib, shown, host, budget, pdfs);
  const actual = run(doc, { authored, picture: true });
  assert.deepEqual(actual.notes, [...diagnostics, ...rasters, ...pages]);
  const options = { margin: 0, images, underlays, pageSizes };
  const expected = authored ? lib.toSVG(doc, options) : lib.readPicture(doc, options).svg;
  assert.equal(actual.svg, expected);
  assert.deepEqual(new Set(actual.paths), new Set(paths.map(([path]) => path)));

  if (!authored) assert.deepEqual(actual.assets.pageSizes, JSON.parse(JSON.stringify(pageSizes)));
}

try {
  const sub = join(dir, "sub");
  mkdirSync(sub, { recursive: true });
  writeFileSync(host, "{}");

  for (const [name, bytes] of [
    ["logo.png", png],
    ["sub/印.png", png],
    ["sheet.pdf", pdf],
    ["sheet.pdf.page1.png", sheet],
    ["invalid.png", "invalid"],
    ["blank.pdf", pdf],
    ["wrong.pdf", pdf],
    ["wrong.pdf.page1.png", grayPng(85, 110)],
    ["bad.pdf", "broken"],
    ["bad.pdf.page1.png", sheet],
    ["pipe.ShX", "shape"],
    ["1.shx", "numeric"],
    ["big.shx", ""],
    ["large.png", ""],
  ])
    writeFileSync(join(dir, name), bytes);
  truncateSync(join(dir, "big.shx"), 4_000_001);
  truncateSync(join(dir, "large.png"), 100 << 20);
  symlinkSync("logo.png", join(dir, "link.png"));
  symlinkSync("sub", join(dir, "alias"));

  const good = drawing(image("logo.png"), page("sheet.pdf"));
  compare(good);
  compare(await lib.readDXF(lib.toDXF(good), { geometry: true }), false);
  compare(await lib.readDWG(lib.toDWG(good), { geometry: true }), false);
  const mismatch = drawing(image("logo.png", [3, 3]), page("wrong.pdf"));
  compare(await lib.readDXF(lib.toDXF(mismatch), { geometry: true }), false);
  compare(await lib.readDWG(lib.toDWG(mismatch), { geometry: true }), false);
  compare(drawing(image("link.png"), image("alias\\印.png"), image("logo.png"), image("logo.png")));
  compare(drawing(image("missing/sub/image.png"), page("missing.pdf"), page("blank.pdf")));
  compare(
    drawing(image("invalid.png"), image("logo.png", [3, 3]), page("bad.pdf"), page("wrong.pdf")),
  );
  compare(drawing(page("sheet.pdf"), page("sheet.pdf", "1", [8.5, 11]), page("sheet.pdf", "9")));

  const lineStyles = {
    linetypes: [
      {
        marks: [
          "Pipe",
          "pipe.shx",
          "styles\\PIPE.shx",
          "big.shx",
          "missing",
          "styles/1.shx",
          "1",
        ].map((file) => ({
          file,
          glyph: 1,
        })),
      },
    ],
  };

  const paths = [];
  collect(paths);
  const expected = shxFilesOf(lib, lineStyles, host);
  const actual = run(lineStyles);
  assert.deepEqual(new Set(actual.paths), new Set(paths.map(([path]) => path)));
  assert.deepEqual(Object.keys(actual.assets.shx), Object.keys(expected.shx));
  const values = Object.values(actual.assets.shx);

  for (const [name, bytes] of Object.entries(expected.shx)) {
    const value = actual.assets.shx[name];
    assert.equal(Number.isInteger(value) ? values[value] : value, base64(bytes));
  }

  const refs = {
    BASE: {
      drawing: {
        ...drawing(image("印.png")),
        xrefs: [{ name: "ATT", path: "other.dwg", attach: true }],
      },
      xrefs: { ATT: drawing(image("印.png")) },
    },
    UNUSED: drawing(image("logo.png")),
  };

  const model = { ...drawing(), xrefs: [{ name: "base", path: "sub/base.dwg" }] };
  const enriched = run(model, { refs });
  assert.deepEqual(enriched.paths, [join(sub, "印.png")]);
  assert.equal(enriched.refs.BASE.images["印.png"], base64(png));
  assert.equal(enriched.refs.BASE.xrefs.ATT.images["印.png"], base64(png));
  assert.deepEqual(enriched.refs.UNUSED, refs.UNUSED);

  const imported = run(model, {
    authored: false,
    refs: { base: { model: { entities: [image("印.png")] } } },
  });

  assert.equal(imported.refs.base.images["印.png"], base64(png));

  // The worker is deliberately not called on the refusal fixtures.
  const outside = join(temp, "root-other");
  mkdirSync(outside);
  writeFileSync(join(outside, "secret.png"), png);
  symlinkSync(outside, join(dir, "escape"));
  symlinkSync(join(outside, "secret.png"), join(dir, "outside.png"));
  symlinkSync(join(outside, "secret.png"), join(dir, "leak.shx"));
  symlinkSync(join(outside, "secret.png"), join(dir, "blank.pdf.page1.png"));

  const blocked = run({
    ...drawing(
      ...[
        "../../root-other/secret.png",
        "..\\..\\root-other\\secret.png",
        "escape/secret.png",
        "outside.png",
        join(outside, "secret.png"),
        "C:\\image.png",
      ].map((p) => image(p)),
      page("blank.pdf"),
      page("sheet.pdf", "1/../bad"),
    ),
    linetypes: [{ marks: [{ glyph: 2, file: "leak.shx" }] }],
  });

  assert.deepEqual(blocked.paths, [join(dir, "blank.pdf")]);
  assert.deepEqual(blocked.assets, { pageSizes: { "blank.pdf": { 1: [11, 8.5] } } });
  run(good, { host: join(outside, "x.json") }, /inside the project directory/);
  run(good, { host: "-" }, /local drawing/);
  const pipe = join(dir, "pipe.png");
  const fifo = spawnSync("mkfifo", [pipe]);
  assert.equal(fifo.status, 0);
  const unavailable = run(drawing(image("large.png"), image("pipe.png"), image("sub")));
  assert.deepEqual(unavailable.assets, {});
  assert.deepEqual(unavailable.paths, [join(dir, "large.png"), pipe, sub]);
  run(
    drawing(...Array.from({ length: 1025 }, (_, i) => image("missing-" + i + ".png"))),
    {},
    /Too many project media dependencies/,
  );
  console.log("Project media passed " + count + " discovery, render and confinement cases");
} finally {
  collect(undefined);
  rmSync(temp, { recursive: true, force: true });
}
