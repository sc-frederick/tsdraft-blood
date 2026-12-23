// Run with the standalone executable after building the TS library.
// The reference shows() uses its normal file reader and cache. The Blood
// reader's identity and "file" origin are asserted separately.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createDrawing, toDWG, toDXF } from "../src/index.ts";
import { parseCli, cliOptions } from "../cli/src/cli-options.ts";
import { shows } from "../cli/src/shows.ts";

const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const dir = mkdtempSync(join(tmpdir(), "tsdraft-shows-"));
const original = process.cwd();
const cache = process.env.XDG_CACHE_HOME;
let matches = 0;

function run(args, code) {
  const result = spawnSync(binary, ["shows", ...args], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });

  if (result.error) throw result.error;
  assert.equal(
    result.status,
    code,
    JSON.stringify(args) + " " + result.stderr + " " + result.stdout.slice(0, 300),
  );

  return result;
}

async function same(args) {
  const parsed = parseCli(["shows", ...args]);
  const { values, positionals } = parsed;

  const request = {
    file: positionals[1],
    sheet: values.sheet,
    layout: values.layout,
    near: cliOptions("near", parsed).near,
    within: cliOptions("within", parsed).within,
    xrefs: Object.fromEntries(
      cliOptions("xrefs", parsed).xrefs.map(({ name, file }) => [name, resolve(file)]),
    ),
  };

  const { json, code } = await shows(request);
  const result = run(args, code);
  assert.equal(result.stderr, "");
  const actual = JSON.parse(result.stdout);

  if (json.reader) {
    assert.deepStrictEqual(actual.reader, { name: "tsdraft-blood", version: "0.1.0" });
    assert.equal(actual.from, "file");
    const { reader, from, ...expected } = json;
    assert.ok(reader.name && ["disk", "file", "memory"].includes(from));
    assert.deepStrictEqual(
      actual,
      { ...expected, reader: actual.reader, from: "file" },
      JSON.stringify(args),
    );
  } else assert.deepStrictEqual(actual, json);
  matches++;

  return actual;
}

function save(path, drawing) {
  const model = drawing.build();
  writeFileSync(path, path.toLowerCase().endsWith(".dwg") ? toDWG(model) : toDXF(model));
}

function attached(names) {
  const d = createDrawing({ units: "in" });

  for (const [i, name] of names.entries()) {
    d.xref(name, name + ".dwg", { attach: true });
    d.insert(name, [i * 5, 0]);
  }

  return d;
}

try {
  process.chdir(dir);
  process.env.XDG_CACHE_HOME = join(dir, "cache");
  mkdirSync("drawings");
  const workshop = resolve(import.meta.dirname, "../test/workshop.dwg");
  const plan = await same(["--sheet", "A-101", workshop]);
  assert.ok(plan.entities.some((e) => e.text === "WORKSHOP" && e.viewport === 0));
  await same([workshop, "--sheet", "a-101", "--near", "5.5,6", "--within", "0.25"]);

  const part = createDrawing({ units: "in" });
  part.line([-6, 2], [0, 2]);
  part.circle([-3, 2], 1);
  part.text([-3, 1], "CIRCUIT", { height: 0.25 });
  save("detail.DWG", part);
  save("--detail.dxf", part);
  const base = attached(["DETAIL", "CYCLE"]);
  base.xref("OVER", "overlay.dwg", { attach: false });
  base.insert("OVER", [0, 2]);
  base.text([1, 1], "BASE NOTE", { height: 0.25 });
  save("BASE.dwg", base);
  const host = createDrawing({ units: "in" });
  host.xref("BASE", "../BASE.dwg", { attach: false });
  host.insert("BASE", [0, 0]);
  host.line([-3, 2], [1, -2]);
  host.layout("A-101", { paper: "ARCH D" }, (s) => {
    host.text([1, 1], "SHEET", { height: 0.25 });
    s.viewport([4, 4], 10, 10, { center: [0, 0], ratio: 1 });
  });
  const file = "drawings/floor plan.dxf";
  save(file, host);

  const refs = [
    "--xref",
    "base=BASE.dwg",
    "--xref=detail=detail.DWG",
    "--xref",
    "over=missing.dxf",
    "--xref",
    "cycle=./" + file,
  ];

  const alone = await same([file]);
  assert.deepStrictEqual(alone.xrefs, []);
  assert.equal(alone.entities.length, 1);
  await same(["--", "--detail.dxf"]);
  await same(["--near", "-.5,2", "detail.DWG", "--within", "0x4"]);
  await same(["detail.DWG", "--near=-3,2"]);
  await same([file, "--layout", "a-101", ...refs]);
  const sheet = await same(["--sheet=A-101", file, ...refs]);
  assert.ok(sheet.entities.some((e) => e.text === "CIRCUIT" && e.viewport === 0));
  assert.equal(sheet.skipped, undefined);
  await same([file, ...refs, "--sheet", "a-101", "--near", "6,10", "--within=1.25"]);
  await same([file, "--layout", "A-101", "--near", "1,1", "--within", "0.4"]);
  await same([file, "--sheet", "missing"]);
  await same(["missing.dxf"]);
  await same([file, "--xref", "Base=missing.dxf"]);
  await same([
    file,
    "--xref",
    "BASE=missing.dxf",
    "--xref",
    "base=BASE.dwg",
    "--xref",
    "BASE=detail.DWG",
  ]);
  mkdirSync("dir.dxf");
  await same(["dir.dxf"]);

  // A repeated attachment is charged per placement, though only four
  // files exist. A global visited set would silently omit most of them.
  const given = [];

  for (const [level, names] of ["ABCD", "EFGH", "IJKL"].entries()) {
    save("level" + level + ".dxf", attached([...names]));

    for (const name of names)
      given.push(
        "--xref",
        name + "=" + (level === 2 ? "detail.DWG" : "level" + (level + 1) + ".dxf"),
      );
  }

  const wide = await same(["level0.dxf", ...given]);
  assert.equal(wide.xrefsCapped, true);
  assert.ok(wide.entities.filter((e) => e.text === "CIRCUIT").length > 1);

  const deep = [];

  for (let i = 0; i < 17; i++) {
    save("deep" + i + ".dxf", attached(["NEXT" + i]));
    deep.push("--xref=NEXT" + i + "=deep" + (i + 1) + ".dxf");
  }

  const cut = await same(["deep0.dxf", ...deep]);
  assert.equal(cut.xrefsCapped, true);
  assert.equal(cut.skipped, undefined);

  for (const args of [
    [],
    [file, "other.dwg"],
    [file, "--layout", "a", "--sheet", "b"],
    [file, "--within", "2"],
    [file, "--view", "0,0,1,1"],
    [file, "--near", "1,2,3"],
    [file, "--near", "0,1", "--within=-.2"],
    [file, "--xref", "bad"],
    [file, "--xref", "B=", "--near", "foo"],
  ]) {
    const parsed = parseCli(["shows", ...args]);

    const problem =
      cliOptions("command", parsed).problem ??
      cliOptions("xrefs", parsed).xrefs.find((x) => x.problem)?.problem ??
      cliOptions("near", parsed).problem ??
      cliOptions("within", parsed).problem;

    assert.ok(problem);
    const result = run(args, 64);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr.split("\n")[0], problem);
  }

  for (const args of [
    [file, "--near"],
    [file, "--unknown"],
    [file, "-x"],
    [file, "--near", "1,2", "--within", "-1"],
    [file, "--help=false"],
  ]) {
    const result = run(args, 64);
    assert.equal(result.stdout, "");
    assert.throws(
      () => parseCli(["shows", ...args]),
      (e) => result.stderr === e.message + "\nRun tsdraft-blood shows --help for usage.\n",
    );
  }

  assert.match(
    run([file, "--reader", "custom"], 64).stderr,
    /a package name is looked up in the project/,
  );

  assert.match(run(["--help"], 0).stdout, /--xref/);
  writeFileSync("broken.dwg", "invalid");

  const broken = JSON.parse(run([file, "--xref=BASE=broken.dwg"], 0).stdout);
  assert.equal(broken.skipped[0].xref, "BASE");
  assert.ok(broken.skipped[0].skipped);
  assert.deepStrictEqual(broken.xrefs, []);
  assert.deepStrictEqual(broken.entities, alone.entities);

  for (const path of ["broken.dwg", "unknown.ext"]) {
    const result = JSON.parse(run([path], 1).stdout);
    assert.equal(result.file, resolve(path));
    assert.ok(result.skipped);
  }

  console.log(
    "Matched " + matches + " TypeScript shows results and checked usage and reader failures.",
  );
} finally {
  process.chdir(original);

  if (cache === undefined) delete process.env.XDG_CACHE_HOME;
  else process.env.XDG_CACHE_HOME = cache;
  rmSync(dir, { recursive: true, force: true });
}
