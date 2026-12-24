// Run against the standalone executable. Author each fixture from scratch
// and compare discovered pictures with explicit assignments and TS reads.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  linkSync,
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

const { createDrawing, readDWG, readDXF, readPicture, toDWG, toDXF } = lib;

const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const cwd = realpathSync(mkdtempSync(join(tmpdir(), "project xrefs ")));
const root = join(cwd, "job");
const flags = ["--project-dir", root];
const automatic = [...flags, "--project-xrefs"];
const path = (name) => join(root, name);
let runs = 0;

async function make(file, refs = [], sheets = false, size = 1) {
  const d = createDrawing({ units: "in" });
  d.line([0, 0], [2, size]);
  const dwg = file.toLowerCase().endsWith(".dwg");

  for (const [i, [name, target, attach = true]] of refs.entries()) {
    d.xref(name, dwg ? target : "ref" + i + ".dwg", { attach });
    d.insert(name, [i * 3 + 1, 1]);
  }

  if (sheets)
    d.layout("Sheet", { paper: "ANSI A" }, (s) =>
      s.viewport([1, 1], 8, 6, { center: [4, 3], ratio: 1 }),
    );
  const drawing = d.build();
  // CAD authors normally name a DWG. A read can contain foreign paths and DXFs.
  let bytes;

  if (dwg) bytes = toDWG(drawing);
  else {
    let text = toDXF(drawing);

    for (const [i, [, target]] of refs.entries())
      text = text.replaceAll("ref" + i + ".dwg", () => target);
    bytes = Buffer.from(text);
  }

  mkdirSync(dirname(path(file)), { recursive: true });
  writeFileSync(path(file), bytes);

  return (dwg ? readDWG : readDXF)(bytes, { geometry: true, olePictures: true });
}

function run(file, args = automatic, refused = false) {
  const target = join(cwd, "render-" + ++runs);

  const result = spawnSync(binary, ["render", path(file), ...args, "--out", target], {
    cwd,
    env: { PATH: "" },
    encoding: "utf8",
    timeout: 60000,
    maxBuffer: 16 << 20,
  });

  assert.ifError(result.error);

  if (refused) {
    assert.notEqual(result.status, 0, file + " expected refusal");
    assert.match(result.stderr, /project|xref/i);

    return;
  }

  assert.equal(result.status, 0, file + " " + result.stderr + " " + result.stdout.slice(0, 220));
  const state = JSON.parse(result.stdout);
  assert.equal(state.ok, true);
  const { svg, layouts } = state.outputs;
  const pictures = [svg, ...layouts.map((s) => s.svg)].map((p) => readFileSync(p, "utf8"));

  return { pictures, diagnostics: state.diagnostics };
}

// The worker's own search, with its readers in this process.
async function searched(file, read) {
  const readers = {
    measured: (read) => read,
    readerOf: (ext) => (ext.toLowerCase() === ".dwg" ? readDWG : readDXF),
    ReaderRefusal: class extends Error {},
    cache: {
      read: async (at, reader, _, options) => {
        try {
          return { read: await reader(readFileSync(at), options) };
        } catch (error) {
          return { skipped: "the reader threw: " + error.message };
        }
      },
    },
  };

  return (await readContext(lib, readers, path(file), read, false)).diagnostics;
}

const xrefNote = (d) => d.message.startsWith("The xref ") || / more xrefs are not /.test(d.message);
const countNote = (d) => /"an xref (whose drawing is not given|that holds itself)"/.test(d.message);

// Each reader words its own refusal, which the import checks cover.
const unworded = (d) => ({
  ...d,
  message: d.message.replace(/(is (?:not drawn|skipped): the reader threw: ).+$/, "$1"),
});

const besides = (list) => list.filter((d) => !xrefNote(d) && !countNote(d));

async function check(file, read, xrefs, given, differs = () => false) {
  const found = run(file);
  const near = found.diagnostics.filter((d) => d.rule !== "picture-far-from-origin");
  const wanted = await searched(file, read);
  // Each xref left out is named, as the worker names it, and not counted.
  assert.deepEqual(
    near.filter((d) => !differs(d)).map(unworded),
    wanted.filter((d) => !differs(d)).map(unworded),
    file + " warnings differ from TypeScript",
  );

  const manual = run(file, [
    ...flags,
    ...Object.entries(given).flatMap(([name, src]) => ["--xref", name + "=" + path(src)]),
  ]);

  // Files given by name have no path to explain, so those stay a count.
  assert.deepEqual(found.pictures, manual.pictures, file + " explicit assignments");
  assert.deepEqual(besides(found.diagnostics), besides(manual.diagnostics), file);

  const expected = [
    framed(readPicture(read, { margin: 0, xrefs }).svg).svg,
    ...read.layouts
      .filter((s) => s.entities)
      .map((s) => readPicture(read, { layout: s.name, xrefs }).svg),
  ];

  assert.deepEqual(found.pictures, expected, file + " picture bytes");

  return found;
}

collect([]);

try {
  const detail = await make("shared/detail=1.DWG", [], false, 4);
  await make("plans/parts/skip.dwg", [], false, 18);

  const base = await make("plans/parts/base.dwg", [
    ["Detail", "..\\..\\shared\\detail=1.DWG"],
    ["Overlay", "skip.dwg", false],
  ]);

  const tree = { Base: { read: base, xrefs: { Detail: detail } } };

  for (const ext of ["dwg", "dxf"]) {
    const name = "plans/host." + ext;
    const host = await make(name, [["Base", "parts\\base.dwg", false]], true);

    const loaded = await check(name, host, tree, {
      base: "plans/parts/base.dwg",
      DETAIL: "shared/detail=1.DWG",
    });

    assert.notDeepEqual(loaded.pictures, run(name, flags).pictures, "project discovery is opt-in");
  }

  const local = await make("plans/part.dxf", [], false, 7);
  const beside = await make("plans/label.dwg", [], false, 8);

  const fallback = await make("plans/fallback.dxf", [
    ["Part", "missing\\part.dxf"],
    ["Vendor", "C:\\supplier\\label.dwg"],
    ["UNC", "\\\\files\\store\\label.dwg"],
    ["Root", "/archive/label.dwg"],
    ["Drive", "D:label.dwg"],
  ]);

  await check(
    "plans/fallback.dxf",
    fallback,
    { Part: local, Vendor: beside, UNC: beside, Root: beside, Drive: beside },
    {
      Part: "plans/part.dxf",
      Vendor: "plans/label.dwg",
      UNC: "plans/label.dwg",
      Root: "plans/label.dwg",
      Drive: "plans/label.dwg",
    },
  );
  const primary = await make("plans/missing/part.dxf", [], false, 17);
  await check(
    "plans/fallback.dxf",
    fallback,
    { Part: primary, Vendor: beside, UNC: beside, Root: beside, Drive: beside },
    {
      Part: "plans/missing/part.dxf",
      Vendor: "plans/label.dwg",
      UNC: "plans/label.dwg",
      Root: "plans/label.dwg",
      Drive: "plans/label.dwg",
    },
  );

  const a = await make("cycle/a.dxf", [["B", "b.dxf"]]);
  const b = await make("cycle/b.dxf", [["Again", "a.dxf"]]);

  const cycle = await make("cycle.dxf", [
    ["A", "cycle/a.dxf"],
    ["Self", "same.dxf"],
  ]);

  linkSync(path("cycle.dxf"), path("same.dxf"));
  await check(
    "cycle.dxf",
    cycle,
    { A: { read: a, xrefs: { B: b } } },
    { A: "cycle/a.dxf", B: "cycle/b.dxf", Again: "cycle/a.dxf" },
  );

  // A sibling can supply the name missed by a different parent. Once
  // found it is shared by CAD name, in breadth-first encounter order.
  const first = await make("west/a.dxf", [["Detail", "missing.dxf"]]);
  const second = await make("east/b.dxf", [["DETAIL", "actual.dxf"]]);
  const picked = await make("east/actual.dxf", [], false, 15);

  const together = await make("both.dxf", [
    ["West", "west/a.dxf"],
    ["East", "east/b.dxf"],
  ]);

  const pair = (part) => ({
    West: { read: first, xrefs: { Detail: part } },
    East: { read: second, xrefs: { DETAIL: part } },
  });

  const assignments = { West: "west/a.dxf", East: "east/b.dxf" };
  await check("both.dxf", together, pair(picked), { ...assignments, Detail: "east/actual.dxf" });
  const earlier = await make("west/missing.dxf", [], false, 19);
  await check("both.dxf", together, pair(earlier), { ...assignments, Detail: "west/missing.dxf" });

  // Two hard links can have different adjacent files. The shared read is
  // identical, but each name offers its own base directory for a child.
  const linked = await make("left/base.dxf", [["Label", "label.dxf"]]);
  mkdirSync(path("right"));
  linkSync(path("left/base.dxf"), path("right/base.dxf"));
  const label = await make("right/label.dxf", [], false, 21);

  const twins = await make("twins.dxf", [
    ["Left", "left/base.dxf"],
    ["Right", "right/base.dxf"],
  ]);

  const branch = { read: linked, xrefs: { Label: label } };
  await check(
    "twins.dxf",
    twins,
    { Left: branch, Right: branch },
    { Left: "left/base.dxf", Right: "right/base.dxf", Label: "right/label.dxf" },
  );

  // The 32 direct assignments include aliases of the same source and
  // take priority over a nested request queued by the first drawing.
  const aliases = Array.from({ length: 31 }, (_, i) => ["Side" + i, "shared/detail=1.DWG"]);
  const wide = await make("wide.dxf", [["First", "west/a.dxf"], ...aliases]);
  await check(
    "wide.dxf",
    wide,
    { First: first, ...Object.fromEntries(aliases.map(([name]) => [name, detail])) },
    { First: "west/a.dxf", Detail: "west/missing.dxf", ...Object.fromEntries(aliases) },
  );

  let top;
  const links = {};
  let nested = {};

  for (let i = 17; i >= 0; i--) {
    const next = "L" + (i + 1);
    const file = "depth/L" + i + ".dxf";
    const read = await make(file, i === 17 ? [] : [[next, next + ".dxf"]]);

    if (i === 0) top = read;
    else {
      links["L" + i] = file;

      if (i <= 16) nested = { ["L" + i]: { read, xrefs: nested } };
    }
  }

  await check("depth/L0.dxf", top, nested, links);

  // An edit's function is given the same reads. A written copy warns of
  // the ones it was not given, as the TypeScript command does.
  const target = "plans/edited.dwg";

  const edited = await make(target, [
    ["Gone", "gone.dwg"],
    ["Self", "edited.dwg"],
    ["Broken", "broken.dwg"],
  ]);

  writeFileSync(path("plans/broken.dwg"), "invalid");
  const library = JSON.stringify(new URL("../src/index.ts", import.meta.url).href);
  const header = JSON.stringify({ file: "./edited.dwg", sha256: edited.sha256, name: "R1" });
  writeFileSync(
    path("plans/move.edit.ts"),
    `import { editDrawing } from ${library};
export default editDrawing(${header}, (e, read, xrefs) => {
  e.move([read.model.entities[0].handle], { by: [1, 2] });
});`,
  );

  const written = [
    [process.execPath, new URL("../cli/src/cli.ts", import.meta.url).pathname],
    [binary],
  ].map(([command, ...first], i) => {
    const result = spawnSync(
      command,
      [...first, "write", "plans/move.edit.ts", "--out", "written-" + i],
      {
        cwd: root,
        env: { PATH: dirname(process.execPath), XDG_CACHE_HOME: join(cwd, "cache") },
        encoding: "utf8",
        timeout: 60000,
      },
    );

    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr + result.stdout);

    return JSON.parse(result.stdout).files[0].warnings.map((message) => unworded({ message }));
  });

  assert.equal(written[0].length, 3);
  assert.deepEqual(written[1], written[0]);

  const outside = join(cwd, "job-extra", "outside.dwg");
  await make("../job-extra/outside.dwg", [], false, 1000);
  symlinkSync(outside, path("link.dwg"));
  symlinkSync(dirname(outside), path("folder"));
  symlinkSync(path("plans/label.dwg"), path("internal.dwg"));
  writeFileSync(path("bad.dwg"), "invalid");

  const unsafe = await make("unsafe.dxf", [
    ["Escape", "../job-extra/outside.dwg"],
    ["Absolute", outside],
    ["Link", "link.dwg"],
    ["Parent", "folder/outside.dwg"],
    ["Within", "internal.dwg"],
    ["Bad", "bad.dwg"],
    ["Absent", "not-there.dxf"],
  ]);

  // The worker follows links and leaves the project. This search does
  // neither, and says so instead of calling those files missing.
  const barred = ["Escape", "Link", "Parent", "Within"];
  const differs = (d) => barred.some((name) => d.message.startsWith(`The xref "${name}"`));
  const missing = await check("unsafe.dxf", unsafe, {}, {}, differs);

  for (const name of barred)
    assert.equal(
      missing.diagnostics.filter(
        (d) => d.message.startsWith(`The xref "${name}"`) && /follows no links/.test(d.message),
      ).length,
      1,
      name,
    );
  assert.ok(missing.diagnostics.some((d) => /"Bad", .*the reader threw: /.test(d.message)));
  assert.ok(missing.diagnostics.some((d) => /"Absent" .*finds no file/.test(d.message)));
  const fixed = await make("not-there.dxf", [], false, 5);
  await check("unsafe.dxf", unsafe, { Absent: fixed }, { Absent: "not-there.dxf" }, differs);

  // CAD programs add .dwg to a path that ends in neither extension. A file
  // of the plain name comes second, and is no drawing.
  const bare = await make("bare/floor.dwg", [], false, 6);
  const dotted = await make("bare/floor.v2.dwg", [], false, 9);
  writeFileSync(path("bare/floor"), "not a drawing");
  writeFileSync(path("bare/notes.txt"), "not a drawing");
  await make("bare/late.dwg", [], false, 3);
  mkdirSync(path("bare/sub"));
  writeFileSync(path("bare/sub/late"), "not a drawing");

  const plain = await make("bare/host.dxf", [
    ["Floor", "floor"],
    ["Dotted", "..\\bare\\floor.v2"],
    ["Far", "C:\\vendor\\floor"],
    ["Notes", "notes.txt"],
    ["Late", "sub/late"],
    ["Folder", "sub"],
    ["Up", ".."],
    ["Gone", "gone"],
  ]);

  await check(
    "bare/host.dxf",
    plain,
    { Floor: bare, Dotted: dotted, Far: bare },
    { Floor: "bare/floor.dwg", Dotted: "bare/floor.v2.dwg", Far: "bare/floor.dwg" },
  );

  // A drawing's own text is escaped and cut, and 16 xrefs are named.
  const marks = await make("marks.dxf", [
    ["Turned", "plans/\u202egwd.dwg"],
    ["Long", "a".repeat(200) + "/" + "\u{1f600}".repeat(70) + ".dwg"],
  ]);

  await check("marks.dxf", marks, {}, {});

  const many = await make(
    "many.dxf",
    Array.from({ length: 20 }, (_, i) => ["Lost" + i, "lost" + i + ".dwg"]),
  );

  const told = await check("many.dxf", many, {}, {});
  assert.ok(told.diagnostics.some((d) => d.message.startsWith("4 more xrefs are not drawn")));
  run("../job-extra/outside.dwg", automatic, true);
  run("unsafe.dxf", ["--project-xrefs"], true);
  run("unsafe.dxf", [...automatic, "--xref", "Base=label.dwg"], true);
  run("unsafe.dxf", [...automatic, "--xrefs", "refs.json"], true);
  writeFileSync(path("authored.json"), JSON.stringify(createDrawing().build()));
  run("authored.json", automatic, true);
  writeFileSync(path("saved.json"), JSON.stringify(unsafe));
  run("saved.json", [...automatic, "--input", "read"], true);
  console.log(runs + " project xref renders and refusals matched.");
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
