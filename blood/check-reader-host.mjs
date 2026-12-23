// Run after building the npm library and the standalone executable.
// All readers, files, links and cache entries live in a disposable project.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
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
import { createDrawing, toDWG, toDXF } from "../src/index.ts";
import { readDWGBytes } from "../src/read/dwg/reader.ts";

const root = realpathSync(resolve(import.meta.dirname, ".."));
const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const top = realpathSync(mkdtempSync(join(tmpdir(), "tsdraft-reader-")));
const project = join(top, "project");
const cwd = join(project, "drawings");
const folder = join(top, "test reader");
const name = "@local/floor";
const fixture = join(top, "fixture");
const other = join(top, "other");
let count = 0;

function save(path, value) {
  writeFileSync(path, JSON.stringify(value));
}

function run(args, reference = false, dir = cwd) {
  const command = reference ? process.execPath : binary;
  const prefix = reference ? [join(root, "cli/src/cli.ts")] : [];

  const result = spawnSync(command, [...prefix, "shows", ...args], {
    cwd: dir,
    encoding: "utf8",
    timeout: 30000,
    env: {
      ...process.env,
      XDG_CACHE_HOME: join(top, "cache"),
      NODE_OPTIONS: "--no-warnings",
      TEST_NOT_FOR_READER: "private",
    },
  });

  if (result.error) throw result.error;
  assert.ok([0, 1, 64].includes(result.status), JSON.stringify(args) + " " + result.stderr);

  return result;
}

function same(args, status, dir = cwd) {
  const expected = run(args, true, dir);
  const actual = run(args, false, dir);
  const label = JSON.stringify(args);
  assert.equal(
    expected.status,
    status,
    label + " " + expected.stderr + " " + expected.stdout.slice(0, 500),
  );
  assert.equal(
    actual.status,
    status,
    label + " " + actual.stderr + " " + actual.stdout.slice(0, 500),
  );
  count++;

  if (status === 64) {
    assert.equal(actual.stdout, "");
    assert.equal(
      actual.stderr,
      expected.stderr.replace("Run tsdraft shows", "Run tsdraft-blood shows"),
    );

    return;
  }

  assert.equal(actual.stderr, "");
  const want = JSON.parse(expected.stdout);
  const got = JSON.parse(actual.stdout);

  if (want.reader) {
    assert.ok(["file", "disk", "memory"].includes(want.from));
    want.from = "file";

    if (args[0].endsWith(".dxf")) want.reader = { name: "tsdraft-blood", version: "0.1.0" };
  }

  assert.deepStrictEqual(got, want, label);

  return got;
}

function drawing(path, children = []) {
  const d = createDrawing({ units: "in" });
  d.text([0, 0], path, { height: 1 });

  for (const child of children) {
    d.xref(child, "ignore-me.dwg", { attach: true });
    d.insert(child, [0, 0]);
  }

  const model = d.build();
  const dwg = toDWG(model);
  writeFileSync(join(cwd, path), dwg);
  save(join(folder, path + ".json"), readDWGBytes(dwg, { geometry: true, oleObjects: true }).read);

  return model;
}

try {
  mkdirSync(cwd, { recursive: true });
  mkdirSync(folder);
  mkdirSync(other);
  mkdirSync(join(project, "node_modules/@local"), { recursive: true });
  save(join(project, "package.json"), { devDependencies: { tsdraft: "*", [name]: "*" } });
  symlinkSync(root, join(project, "node_modules/tsdraft"), "dir");
  symlinkSync(folder, join(project, "node_modules", name), "dir");
  cpSync(join(root, "cli/test/fixtures/read/reader-a"), fixture, { recursive: true });
  save(join(folder, "package.json"), {
    name,
    version: "2.1",
    tsdraft: { readers: { ".DWG": "./read.mjs", ".dwt": "./read.mjs", ".dxf": "./read.mjs" } },
  });

  // Give a stored, synthetic read back only for its own byte stream.
  writeFileSync(
    join(folder, "read.mjs"),
    `
    import { readFileSync } from "node:fs";
    import { createHash } from "node:crypto";
    export async function readDrawingFile(stream,name,options) {
      console.log("This must not be in the answer.");
      if (process.env.TEST_NOT_FOR_READER || process.env.NODE_OPTIONS) throw Error("environment");
      if (name.includes("/") || name.endsWith(".dxf")) throw Error("unexpected file");
      if (JSON.stringify(options)!=='{"geometry":true,"fieldText":true,"oleObjects":true}') throw Error("options");
      const hash=createHash("sha256");
      for await(const bytes of stream) hash.update(bytes);
      if(name.startsWith("throw")) throw Error("refused " + name);
      if(name.startsWith("bigint")) return {x:1n};
      if(name.startsWith("empty")) return undefined;
      const result=JSON.parse(readFileSync(new URL(name+".json",import.meta.url)));
      if(hash.digest("hex")!==result.sha256) throw Error("bytes");
      return result;
    }
  `,
  );

  const model = drawing("plan.DWG", ["Base", "Skipped"]);
  drawing("base.dwt", ["Detail"]);
  drawing("detail.dwg");
  writeFileSync(join(cwd, "plan.dxf"), toDXF(model));
  writeFileSync(join(cwd, "throws.dwg"), "bad");
  writeFileSync(join(cwd, "bigint.dwg"), "bigint");
  writeFileSync(join(cwd, "empty.dwg"), "empty");
  const refs = ["--xref=BASE=base.dwt", "--xref=detail=detail.dwg", "--xref=skipped=throws.dwg"];
  const plan = same(["plan.DWG", "--reader", name, ...refs], 0);
  assert.deepStrictEqual(plan.reader, { name, version: "2.1" });
  assert.deepStrictEqual(plan.xrefs, ["Base"]);
  assert.ok(plan.entities.some((item) => item.text === "detail.dwg"));
  assert.match(plan.skipped[0].skipped, /refused throws.dwg/);
  same(["plan.dxf", "--reader=" + folder, ...refs], 0);
  same(["plan.DWG", "--reader", folder, "--near", "0,0", "--within", "1"], 0);
  same(["plan.DWG", "--reader", folder, "--layout", "absent"], 1);
  same(["plan.DWG", "--reader", "../../test reader", "--xref", "base=missing.dwg"], 0);
  same(["one.other", "--reader", name], 1);
  same(["absent.dwg", "--reader", folder], 1);
  same(["bigint.dwg", "--reader", name], 1);
  same(["empty.dwg", "--reader", name], 1);
  same(["a.dwg", "--reader", "missing"], 64);
  same(["a.dwg", "--reader", "not/a/package"], 64);
  same(["a.dwg", "--reader", name], 64, other);
  same(["a.dwg", "--reader", "./missing"], 64);
  same(["a.dwg", "--reader", other], 64);
  const automatic = JSON.parse(run(["plan.DWG"]).stdout);
  assert.equal(automatic.reader.name, "tsdraft-blood");

  // The command's mock reader includes legacy fields and refusal modes.
  mkdirSync(join(fixture, "node_modules"));
  symlinkSync(root, join(fixture, "node_modules/tsdraft"), "dir");

  for (const label of [
    "good",
    "imports",
    "current",
    "old-names",
    "prints",
    "later",
    "malformed",
    "both-mark",
    "glyph-style",
    "wrong-sha256",
    "wrong-bytes",
    "throws",
    "reads-outside",
    "writes",
    "spawns",
    "starts-worker",
    "environment",
  ]) {
    const file = label + ".dwg";
    writeFileSync(join(cwd, file), label);
    const success = ["good", "imports", "current", "old-names", "prints"].includes(label);
    same([file, "--reader", fixture], success ? 0 : 1);
  }

  const huge = join(cwd, "huge.dwg");
  writeFileSync(huge, "");
  truncateSync(huge, 1025 * 1024 * 1024);
  assert.match(
    JSON.parse(run(["huge.dwg", "--reader", name]).stdout).skipped,
    /over the limit of 1024 MB/,
  );

  // Relative paths, including symlinks, must stay inside the reader.
  symlinkSync(join(folder, "read.mjs"), join(other, "escape.mjs"));

  for (const module of ["../test reader/read.mjs", "./escape.mjs", join(folder, "read.mjs")]) {
    save(join(other, "package.json"), { tsdraft: { readers: { ".dwg": module } } });
    same(["plan.DWG", "--reader", other], 64);
  }

  save(join(other, "package.json"), {
    name: "other",
    tsdraft: { readers: { ".dwt": "./bad.mjs" } },
  });
  assert.match(same(["plan.DWG", "--reader", other], 1).skipped, /it reads no .dwg files/);
  // A nearer project listing a different copy ends the walk.
  const nested = join(cwd, "nested");
  mkdirSync(join(nested, "node_modules/tsdraft"), { recursive: true });
  save(join(nested, "package.json"), { dependencies: { tsdraft: "*" } });
  same(["../plan.DWG", "--reader", name], 64, nested);
  same(["../plan.DWG", "--reader", folder], 0, nested);
  save(join(other, "package.json"), { tsdraft: { readers: { ".dwg": "./bad.mjs" } } });
  writeFileSync(join(other, "bad.mjs"), "export const notAReader = true;");
  same(["plan.DWG", "--reader", other], 1);
  writeFileSync(
    join(other, "bad.mjs"),
    'import {readFileSync} from "node:fs"; readFileSync(' +
      JSON.stringify(join(resolve(root, ".."), "not-a-reader-file")) +
      ");",
  );
  assert.match(same(["plan.DWG", "--reader", other], 1).skipped, /it was denied reading/);
  writeFileSync(
    join(other, "bad.mjs"),
    'const failure = new Error("odd"); Object.defineProperty(failure,"cause",{get(){throw Error("getter")}}); throw failure;',
  );
  assert.match(same(["plan.DWG", "--reader", other], 1).skipped, /could not be loaded: odd/);
  console.log(
    "Matched " +
      count +
      " explicit reader cases with the npm CLI and checked the default reader and file limit.",
  );
} finally {
  rmSync(top, { recursive: true, force: true });
}
