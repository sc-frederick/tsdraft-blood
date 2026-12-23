// Run with the npm library built. The package is disposable and explicitly
// selected. A DXF under a DWG name can only work through its reader.
import assert from "node:assert/strict";
import { spawnSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { createDrawing, toDWG, toDXF, dwgEditor, dxfEditor } from "../src/index.ts";
import { timeLimit } from "../test/time-limit.ts";

const root = realpathSync(resolve(import.meta.dirname, ".."));
const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const top = realpathSync(mkdtempSync(join(tmpdir(), "reader render ")));
const cwd = join(top, "project");
const folder = join(top, "reader");
const name = "@local/custom";
const core = JSON.stringify(pathToFileURL(join(root, "dist/index.js")).href);
const timeout = timeLimit(60000);
const env = { ...process.env, XDG_CACHE_HOME: join(top, "cache"), NODE_OPTIONS: "--no-warnings" };
const save = (file, value) => writeFileSync(join(cwd, file), value);
const data = (file) => readFileSync(join(cwd, file));

const plugin = `import {readDXF} from ${core};
export async function readDrawingFile(chunks,name,options){
  console.log("not part of the report");
  if(!options.geometry || !options.fieldText || !name.endsWith(".dwg") || name.includes("/")) throw new Error("incorrect reader options");
  const read=await readDXF(chunks,options);
  if(name==="bad.dwg") return {...read,sha256:"0".repeat(64)};
  if(name==="fail.dwg") throw new Error("reader deliberately refused");
  return read;
}`;

function manifest(paired) {
  writeFileSync(
    join(folder, "package.json"),
    JSON.stringify({
      name,
      type: "module",
      tsdraft: {
        readers: { ".dwg": "./read.js" },
        ...(paired && { editors: { ".dwg": "./edit.js" } }),
      },
    }),
  );
}

function run(reference, args, status) {
  const r = spawnSync(
    reference ? process.execPath : binary,
    reference ? [join(root, "cli/src/cli.ts"), ...args] : args,
    { cwd, env, timeout, encoding: "utf8" },
  );

  const label = (reference ? "npm " : "Blood ") + args.join(" ");
  assert.ifError(r.error);
  assert.equal(
    r.status,
    status,
    label + " " + r.stderr.slice(0, 650) + " " + r.stdout.slice(0, 500),
  );

  return r.stdout ? JSON.parse(r.stdout) : {};
}

function preview(file, extra = [], status = 0, choice = folder) {
  const args = ["render", file, "--reader", choice, "--width", "240", "--timeout", "30000"];
  const expected = run(true, [...args, "--out", "npm-out"], status);

  const native = file.endsWith(".ts")
    ? ["--input", "edit-module"]
    : file === "host.dxf"
      ? ["--project-dir", cwd, "--project-xrefs"]
      : [];

  const actual = run(false, [...args, ...native, ...extra, "--out", "native-out"], status);
  assert.equal(actual.schema, expected.schema);
  assert.equal(actual.ok, expected.ok);

  if (!status) {
    assert.deepEqual(actual.drawing, expected.drawing, file);
    assert.ok(readFileSync(actual.outputs.svg, "utf8").includes("<svg"));
  } else {
    assert.equal(actual.error.name, expected.error.name);
    assert.equal(actual.error.file, expected.error.file);
  }

  return { actual, expected };
}

async function dev() {
  const child = spawn(binary, ["dev", "plan.dwg", "--port", "0", "--reader", folder], {
    cwd,
    env,
    timeout,
    killSignal: "SIGKILL",
  });

  const done = once(child, "close");
  const banner = createInterface({ input: child.stdout });
  let err = "";
  child.stderr.on("data", (d) => {
    err += d;
  });

  try {
    const line = await Promise.race([once(banner, "line").then(([s]) => s), done.then(() => "")]);
    const base = /^tsdraft dev +(http:\/\/127\.0\.0\.1:\d+) /.exec(line)?.[1];
    assert.ok(base, line + err);

    async function state(after) {
      const r = await fetch(base + "/state.json?after=" + after + "&timeout=10000");
      const s = await r.json();
      assert.ok(s.build > after, JSON.stringify(s.error));

      return s;
    }

    const first = await state(0);
    assert.equal(first.ok, true, JSON.stringify(first.error));
    writeFileSync(join(folder, "read.js"), 'throw new Error("denied by reader");');
    const failed = await state(first.build);
    assert.equal(failed.ok, false);
    writeFileSync(join(folder, "read.js"), plugin);
    assert.equal((await state(failed.build)).ok, true);
    child.kill("SIGTERM");
    assert.deepEqual(await done, [0, null]);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await done;
  }
}

function paired(bytes) {
  manifest(true);

  const install = (code) =>
    writeFileSync(
      join(folder, "edit.js"),
      `import {dxfEditor} from ${core};
  export const editor={...dxfEditor,${code}};`,
    );

  install("");
  const args = ["write", "rev.edit.ts", "--reader", folder];
  const expected = run(true, [...args, "--out", "npm-write"], 0).files[0];
  const native = run(false, [...args, "--out", "native-write"], 0).files[0];
  const summary = (row) => row.checks.map((c) => [c.check, c.passed, c.problems]);
  assert.deepEqual(summary(native), summary(expected));
  assert.equal(native.written, true);
  const copy = readFileSync(native.copy);
  assert.deepEqual(copy, readFileSync(expected.copy));
  assert.notDeepEqual(copy, bytes);
  assert.deepEqual(data("plan.dwg"), bytes);
  const sheets = native.checks.at(-1).sheets;
  assert.deepEqual(
    sheets.map((s) => s.layout),
    ["Sheet"],
  );

  for (const sheet of sheets) {
    assert.equal(readFileSync(sheet.pdf).subarray(0, 4).toString(), "%PDF");
    assert.equal(readFileSync(sheet.png).subarray(1, 4).toString(), "PNG");
  }

  const render = [
    "render",
    "rev.edit.ts",
    "--input",
    "edit-module",
    "--out",
    "preview",
    "--reader",
    folder,
    "--dwg",
    "copy.dwg",
  ];

  run(false, render, 0);
  assert.deepEqual(data("copy.dwg"), copy);

  // No output of a failed, unauditable or untrusted editor reaches disk.
  for (const change of [
    'edit(){throw new Error("no edit")}',
    "edit(bytes){return bytes}",
    "async read(...args){const r=await dxfEditor.read(...args);r.model.entities[0].radius=99;return r}",
    "edit(){return Uint8Array.of(1,2,3)}",
  ]) {
    install(change);
    const failure = run(false, [...args, "--in-place"], 2).files[0];
    assert.equal(failure.written, false);
    assert.deepEqual(data("plan.dwg"), bytes);
    assert.ok(!existsSync(join(cwd, "plan.bak")));
  }

  install("");
  const placed = run(false, [...args, "--in-place"], 0).files[0];
  assert.deepEqual(readFileSync(placed.backup), bytes);
  assert.deepEqual(data("plan.dwg"), copy);
}

async function actualDwg(drawing) {
  manifest(true);
  const bytes = Buffer.from(toDWG(drawing));
  save("part.dwg", bytes);
  const source = await dwgEditor.read(bytes, undefined, undefined, true);
  const sheet = createDrawing().line([0, 0], [1, 1]);
  sheet.xref("Part", "part.dwg", { attach: true });
  sheet.insert("Part", [0, 0]);
  sheet.layout("Assembly", { paper: "ANSI A" }, (s) =>
    s.viewport([1, 1], 8, 6, { center: [4, 3], ratio: 1 }),
  );
  save("assembly.dxf", toDXF(sheet.build()));

  const header = JSON.stringify({
    file: "part.dwg",
    sha256: source.sha256,
    name: "Actual",
    sheets: ["assembly.dxf"],
  });

  save(
    "move.edit.ts",
    `import {editDrawing} from ${core};
  export default editDrawing(${header},(e,r)=>{e.move([r.model.entities[0].handle],{by:[1,1]});});`,
  );
  const readFile = join(folder, "read.js");

  const reader = `import {readDWG} from ${core};
    export async function readDrawingFile(chunks,name,options){
      const r=await readDWG(chunks,options);
      return r;
    }`;

  writeFileSync(readFile, reader);
  writeFileSync(join(folder, "edit.js"), `export {dwgEditor as editor} from ${core};`);
  const args = ["write", "move.edit.ts", "--reader", name];
  const native = run(false, [...args, "--out", "actual"], 0).files[0];
  const expected = run(true, [...args, "--out", "reference"], 0).files[0];
  assert.deepEqual(readFileSync(native.copy), readFileSync(expected.copy));
  assert.deepEqual(
    native.checks.map((c) => c.check),
    expected.checks.map((c) => c.check),
  );
  assert.ok(native.checks.every((c) => c.passed));
  assert.deepEqual(
    native.checks.at(-1).sheets.map((s) => s.layout),
    ["Sheet", "Assembly"],
  );
  // A source digest alone cannot vouch for the sheet proof. Simulate
  // a reader that substitutes a different view only during proof.
  writeFileSync(
    readFile,
    reader.replace("return r;", "if(options.oleObjects)r.model.entities[0].radius=77;return r;"),
  );
  const failed = run(false, [...args, "--in-place"], 2).files[0];
  assert.match(failed.reason, /does not match the drawing bytes/);
  assert.deepEqual(data("part.dwg"), bytes);
  assert.ok(!existsSync(join(cwd, "part.bak")));
  writeFileSync(readFile, plugin);
}

try {
  mkdirSync(join(cwd, "node_modules/@local"), { recursive: true });
  mkdirSync(folder);
  symlinkSync(root, join(cwd, "node_modules/tsdraft"), "dir");
  symlinkSync(folder, join(cwd, "node_modules", name), "dir");
  save(
    "package.json",
    JSON.stringify({ type: "module", dependencies: { tsdraft: "*", [name]: "*" } }),
  );
  manifest(false);
  writeFileSync(join(folder, "read.js"), plugin);
  const d = createDrawing().circle([3, 2], 1);
  d.layout("Sheet", { paper: "ANSI A" }, (s) =>
    s.viewport([1, 1], 8, 6, { center: [4, 3], ratio: 1 }),
  );
  const bytes = Buffer.from(toDXF(d.build()));
  const read = await dxfEditor.read(bytes);
  save("plan.dwg", bytes);
  save("bad.dwg", toDXF(createDrawing().circle([3, 2], 2).build()));
  save("fail.dwg", toDXF(createDrawing().circle([3, 2], 3).build()));
  const header = JSON.stringify({ file: "plan.dwg", sha256: read.sha256, name: "R1" });
  save(
    "rev.edit.ts",
    `import {editDrawing} from ${core};
 export default editDrawing(${header},(e,r)=>{e.move([r.model.entities[0].handle],{by:[1,2]});});`,
  );
  const host = createDrawing().line([0, 0], [1, 1]);
  host.xref("Part", "plan.dwg", { attach: true });
  host.insert("Part", [9, 10]);
  save("host.dxf", toDXF(host.build()));

  await actualDwg(d.build());
  manifest(false);

  const direct = preview("plan.dwg");
  assert.equal(direct.actual.log, direct.expected.log);
  preview("plan.dwg", [], 0, name);
  const hostRead = preview("host.dxf");

  const given = run(
    false,
    ["render", "host.dxf", "--reader=" + folder, "--xref", "Part=plan.dwg", "--out", "given"],
    0,
  );

  assert.deepEqual(given.drawing, hostRead.actual.drawing);

  for (const kind of ["module", "program", "json", "read"]) {
    const rejected = spawnSync(
      binary,
      ["render", "rev.edit.ts", "--input", kind, "--reader", folder],
      { cwd, env, timeout, encoding: "utf8" },
    );

    assert.ifError(rejected.error);
    assert.ok(rejected.status !== 0);
    assert.match(rejected.stderr, /--reader/);
  }

  preview("rev.edit.ts");

  for (const file of ["fail.dwg", "bad.dwg"]) preview(file, [], 1);

  const fail = run(
    false,
    [
      "render",
      "rev.edit.ts",
      "--input",
      "edit-module",
      "--reader",
      folder,
      "--out",
      "refused",
      "--dwg",
      "copy.dwg",
    ],
    1,
  );

  assert.match(fail.outputs.dwgError, /it edits no .dwg files/);
  assert.ok(!existsSync(join(cwd, "copy.dwg")));

  for (const reference of [true, false]) {
    const r = run(reference, ["write", "rev.edit.ts", "--reader", folder, "--in-place"], 2);
    assert.match(JSON.stringify(r), /it edits no .dwg files/);
    assert.deepEqual(data("plan.dwg"), bytes);
    assert.ok(!existsSync(join(cwd, "plan.bak")));
  }

  await dev();

  paired(bytes);
  console.log(
    "Selected reader render, dev, project xrefs, paired writes and proof refusals passed",
  );
} finally {
  rmSync(top, { recursive: true, force: true });
}
