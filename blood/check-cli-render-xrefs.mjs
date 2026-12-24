// Compare the imported renderer to both the worker's picture pipeline
// and an independent, finite --xrefs snapshot of the same attachments.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import * as lib from "../src/index.ts";
import permit, { xrefs } from "../examples/plan-set/set.ts";
import { BORDER, BORDER_PATH } from "../examples/plan-set/lib/frame.ts";
import { framed } from "../cli/src/framed.ts";
import { collect } from "../cli/src/worker/imports.ts";
import { pictured, readContext, readSummary } from "../cli/src/worker/reads.ts";

const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const root = mkdtempSync(join(tmpdir(), "render-xrefs-"));
const abs = (file) => join(root, file);
const ABSENT = "an xref whose drawing is not given";
let compared = 0;
let renders = 0;
let refusals = 0;

async function save(file, d) {
  const dwg = file.toLowerCase().endsWith(".dwg");
  const drawing = d.build ? d.build() : d;
  const data = dwg ? lib.toDWG(drawing) : Buffer.from(lib.toDXF(drawing));
  writeFileSync(abs(file), data);

  return (dwg ? lib.readDWG : lib.readDXF)(data, { geometry: true, olePictures: true });
}

function drawing(refs = [], sheet = false) {
  const d = lib.createDrawing({ units: "in" });
  d.line([0, 0], [2, 1]);

  for (const [i, [name, path, attach = true]] of refs.entries()) {
    d.xref(name, path, { attach });
    d.insert(name, [i * 3 + 1, 1]);
  }

  if (sheet)
    d.layout("A-101", { paper: "ANSI A" }, (page) =>
      page.viewport([1, 1], 7, 7, { center: [4, 3], ratio: 1 }),
    );

  return d;
}

function run(file, args, refused = false) {
  const out = abs("out-" + renders++);

  const result = spawnSync(binary, ["render", file, "--out", out, ...args], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout: 60000,
  });

  if (result.error) throw result.error;

  if (refused) {
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /xref/i);
    refusals++;

    return;
  }

  assert.equal(result.status, 0, file + " " + result.stderr + " " + result.stdout.slice(0, 280));
  const state = JSON.parse(result.stdout);
  assert.equal(state.ok, true);

  const svgs = [state.outputs.svg, ...state.outputs.layouts.map((s) => s.svg)].map((path) =>
    readFileSync(path, "utf8"),
  );

  return { svgs, drawing: state.drawing, diagnostics: state.diagnostics };
}

async function compare(file, read, assignments, tree, worker = true, extra = []) {
  const args = assignments.flatMap((value) => ["--xref", value]);
  const actual = run(file, [...extra, ...args]);
  writeFileSync(abs("refs.json"), JSON.stringify(tree));
  const saved = run(file, [...extra, "--xrefs", "refs.json"]);
  assert.deepEqual(actual, saved, file + " differs with an explicit JSON map");
  let options = { file: basename(file), xrefs: tree };

  if (worker) {
    const readers = {
      measured: (read) => read,
      readerOf: (ext) => (ext.toLowerCase() === ".dwg" ? lib.readDWG : lib.readDXF),
      cache: {
        read: async (path, reader, _, opts) => ({ read: await reader(readFileSync(path), opts) }),
      },
    };

    const context = await readContext(lib, readers, abs(file), read, false);
    options = context.options;
    // The worker finds each file by its path, and names the ones it can't
    // draw. Here files are given by name, so there is no path to explain,
    // and the picture's own count of the missing ones stands.
    const others = context.diagnostics.filter((d) => !d.message.startsWith("The xref "));
    const left = lib.pictureDrawing(read, options).notes.notDrawn[ABSENT];

    if (left)
      others.push({
        rule: "read-picture",
        severity: "warning",
        message: `The pictures draw nothing for ${left} of "${ABSENT}", which the read does not keep or the picture cannot draw`,
      });
    assert.deepEqual(
      actual.diagnostics.filter((d) => d.rule !== "picture-far-from-origin"),
      others,
      file,
    );
    const { min, max } = framed(lib.readPicture(read, { ...options, margin: 0 }).svg);
    assert.deepEqual(
      actual.drawing,
      JSON.parse(
        JSON.stringify(
          readSummary(lib, read, context.shown, { min, max }, actual.diagnostics.length),
        ),
      ),
      file,
    );
  }

  const expected = [
    framed(lib.readPicture(read, { ...options, margin: 0 }).svg).svg,
    ...pictured(read).map((layout) => lib.readPicture(read, { ...options, layout }).svg),
  ];

  assert.deepEqual(actual.svgs, expected, file + " differs from TypeScript");
  compared++;

  return actual;
}

collect([]);

try {
  mkdirSync(abs("drawings"));
  const leaf = await save("drawings/detail=1.DWG", drawing().circle([2, 4], 1));
  await save("drawings/overlay.dwg", drawing().circle([100, 100], 20));

  const base = await save(
    "drawings/base.dwg",
    drawing([
      ["Detail", "detail=1.DWG"],
      ["Hide", "overlay.dwg", false],
    ]),
  );

  const given = [
    "base=drawings/base.dwg",
    "DETAIL=" + abs("drawings/detail=1.DWG"),
    "Hide=drawings/overlay.dwg",
  ];

  const tree = { Base: { read: base, xrefs: { Detail: leaf } } };

  for (const ext of ["dxf", "dwg"]) {
    const host = "drawings/host." + ext;
    const read = await save(host, drawing([["Base", "base.dwg", false]], true));
    const full = await compare(host, read, given, tree);
    // Embedded paths are real files. Neither an absent assignment
    // nor an explicitly missing file may fall back to those paths.
    const partial = await compare(host, read, [given[0]], { Base: base }, false);
    assert.notEqual(full.svgs[0], partial.svgs[0]);
    const none = await compare(host, read, ["Base=missing.dxf", given[1]], {}, false);
    assert.notEqual(none.svgs[0], partial.svgs[0]);
    assert.ok(none.diagnostics.some((d) => d.message.includes(ABSENT)));
    await compare(host, read, ["Base=missing.dxf", ...given, "Base=absent.dwg"], tree);
    writeFileSync(abs("snapshot.json"), JSON.stringify(read));
    await compare("snapshot.json", read, given, tree, false, ["--input", "read"]);
  }

  const host = await save(
    "root.dwg",
    drawing([
      ["First", "first.dwg"],
      ["Other", "other.dwg"],
      ["Self", "root.dwg"],
    ]),
  );

  const first = await save("first.dwg", drawing([["Other", "other.dwg"]]));
  const other = await save("other.dwg", drawing().circle([4, 3], 1));
  const both = { First: { read: first, xrefs: { Other: other } }, Other: other };
  linkSync(abs("root.dwg"), abs("alias.dwg"));
  symlinkSync("root.dwg", abs("link.dwg"));

  for (const alias of ["alias.dwg", "link.dwg"]) {
    await compare("root.dwg", host, ["First=first.dwg", "Other=other.dwg", "Self=" + alias], both);
  }

  // File assignments override embedded labels and support DXF even
  // though authored references normally name a DWG.
  const alt = await save("alt file.DXF", drawing().circle([6, 7], 3));
  await compare(
    "root.dwg",
    host,
    ["First=alt file.DXF", "Other=unrelated.txt"],
    { First: alt },
    false,
  );
  writeFileSync(abs("bad.dwg"), "invalid");
  await compare("root.dwg", host, ["First=bad.dwg", "Other=missing.dwg"], {}, false);

  // The first 32 names consume the worker's read budget, even when
  // several keys select one cached file. Give the host priority.
  const siblings = Array.from({ length: 31 }, (_, i) => ["Near" + i, "other.dwg"]);
  const wide = await save("wide.dxf", drawing([["First", "first.dwg"], ...siblings]));
  const assignments = siblings.map(([name, path]) => name + "=" + path);
  const direct = Object.fromEntries(siblings.map(([name]) => [name, other]));

  const capped = await compare(
    "wide.dxf",
    wide,
    ["First=first.dwg", "Other=other.dwg", ...assignments],
    { First: first, ...direct },
  );

  assert.ok(capped.diagnostics.some((d) => d.message.includes(ABSENT)));

  // The host is depth zero. The sixteenth attachment still draws,
  // and reports a missing seventeenth one even when its path is valid.
  const levels = [];
  const mapped = [];

  for (let i = 0; i <= 17; i++) {
    const name = "Level" + i;
    const file = name + ".dwg";
    levels.push(
      await save(file, drawing(i === 17 ? [] : [["Level" + (i + 1), "Level" + (i + 1) + ".dwg"]])),
    );

    if (i) mapped.push(name + "=" + file);
  }

  let nested = {};

  for (let i = 16; i > 0; i--) nested = { ["Level" + i]: { read: levels[i], xrefs: nested } };
  const chain = await compare("Level0.dwg", levels[0], mapped, nested);
  assert.ok(chain.diagnostics.some((d) => d.message.includes(ABSENT)));

  const cyclic = await save("cycle.dwg", drawing([["First", "first.dwg"]]));
  await compare(
    "root.dwg",
    host,
    ["First=first.dwg", "Other=cycle.dwg"],
    {
      First: { read: first, xrefs: { Other: cyclic } },
      Other: { read: cyclic, xrefs: { First: first } },
    },
    false,
  );

  // One physical file requested through two different extensions cannot
  // share a successful decode across the DXF and DWG readers.
  linkSync(abs("other.dwg"), abs("incorrect.dxf"));
  await compare(
    "root.dwg",
    host,
    ["First=other.dwg", "Other=incorrect.dxf"],
    { First: other },
    false,
  );

  mkdirSync(dirname(abs(BORDER_PATH)), { recursive: true });
  const border = await save(BORDER_PATH, xrefs[BORDER]);
  const set = await save("permit.dxf", permit);

  const built = await compare("permit.dxf", set, [BORDER + "=" + BORDER_PATH], {
    [BORDER]: border,
  });

  assert.equal(built.svgs.length, 16);

  for (const arg of ["empty", "=blank.dxf", "Base=", "Base=-"])
    run("root.dwg", ["--xref", arg], true);
  run("root.dwg", ["--xrefs", "refs.json", "--xref", "First=first.dwg"], true);
  run("root.dwg", ["--xref"], true);
  console.log("render --xref agrees on " + compared + " renders and " + refusals + " refusals");
} finally {
  rmSync(root, { recursive: true, force: true });
}
