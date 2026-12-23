// Trusted TS code builds a plan against Blood's own byte read. Compare
// pictures, SHA and the written copy with the same edit supplied as data.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createDrawing, dwgEditor, dxfEditor, editDrawing, toDWG, toDXF } from "../src/index.ts";
import { frameData, frameFile } from "../test/ole-drawing.ts";
import { timeLimit } from "../test/time-limit.ts";

const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const cwd = realpathSync(mkdtempSync(join(tmpdir(), "edit module # ")));
const path = (file) => join(cwd, file);
const put = (file, contents) => writeFileSync(path(file), contents);
const library = JSON.stringify(new URL("../src/index.ts", import.meta.url).href);
const load = "import {editDrawing} from " + library + ";\n";
const timeout = timeLimit(30000);

function invoke(args, code = 0) {
  const p = spawnSync(binary, args, {
    cwd,
    encoding: "utf8",
    timeout,
    env: { PATH: dirname(process.execPath) },
  });

  assert.ifError(p.error);
  assert.equal(p.status, code, args.join(" ") + "\n" + p.stderr + "\n" + p.stdout.slice(0, 1500));

  return p.stdout ? JSON.parse(p.stdout) : {};
}

async function check(ext, editor, data) {
  const name = "Client floor." + ext;
  const source = path("job/" + name);
  writeFileSync(source, data);
  const before = Buffer.from(data);
  const read = await editor.read(data, undefined, undefined, true);
  const header = { file: "../" + name, sha256: read.sha256, name: "R1" };
  const entry = "job/scripts/plan-" + ext + ".ts";

  const args = [
    "render",
    entry,
    "--input",
    "edit-module",
    "--out",
    "preview",
    "--changes",
    "--pdf",
  ];

  const plan = editDrawing(header, (e, r) => {
    e.move([r.model.entities[0].handle], { by: [1, 2] });
  }).build(read);

  put("plan.json", JSON.stringify(plan));

  const baseline = invoke([
    "render",
    source,
    "--edit",
    "plan.json",
    "--out",
    "base",
    "--changes",
    "--pdf",
  ]);

  const body =
    load +
    'import { appendFileSync } from "node:fs";\n' +
    'appendFileSync("runs-' +
    ext +
    '", "1");\n' +
    "export default editDrawing(" +
    JSON.stringify(header) +
    ", (e, r) => {\n" +
    '  console.log("move on", r.sha256);\n' +
    "  e.move([r.model.entities[0].handle], {by:[1,2]});\n" +
    "});";

  put(entry, body);

  const rendered = invoke(args);
  assert.equal(rendered.file, path(entry));
  assert.match(rendered.log, new RegExp("move on " + header.sha256));
  const call = rendered.edit.statements[0].call;
  assert.equal(call.file, path(entry));
  assert.equal(body.split("\n")[call.line - 1].slice(call.column - 1, call.column + 3), "move");
  baseline.edit.statements[0].call = call;
  assert.deepEqual(rendered.edit, baseline.edit);
  assert.deepEqual(rendered.diagnostics, baseline.diagnostics);
  assert.deepEqual(rendered.drawing, baseline.drawing);
  assert.equal(rendered.edit.moved, 1);
  assert.equal(rendered.edit.source, source);

  for (const get of [(o) => o.svg, (o) => o.changes.svg, (o) => o.pdf]) {
    assert.deepEqual(readFileSync(get(rendered.outputs)), readFileSync(get(baseline.outputs)));
  }

  assert.equal(readFileSync(path("runs-" + ext), "utf8"), "1");
  const copy = "revised." + ext;
  const write = ["write-edit", "--module", entry, "--out", copy];
  const saved = invoke(write);
  assert.equal(saved.source, source);
  assert.equal(saved.edit, path(entry));
  assert.equal(saved.written, true);
  assert.equal(
    saved.checks.every((v) => v.passed),
    true,
  );
  assert.deepEqual(readFileSync(path(copy)), Buffer.from(editor.edit(data, plan, read)));
  assert.equal(readFileSync(path("runs-" + ext), "utf8"), "11");
  assert.match(invoke(write, 1).reason, /already exists/);
  assert.equal(readFileSync(path("runs-" + ext), "utf8"), "11");

  const flag = "--" + ext;
  const target = "export " + ext + "/client." + ext;
  const take = [...args, flag, target];

  if (existsSync(join(dirname(binary), "resvg"))) {
    const beforeCalls = readFileSync(path("runs-" + ext), "utf8");
    const renderedCopy = invoke(take);
    assert.equal(readFileSync(path("runs-" + ext), "utf8"), beforeCalls + "1");
    assert.equal(renderedCopy.outputs[ext], path(target));
    assert.equal(renderedCopy.outputs[ext + "Error"], null);
    assert.deepEqual(readFileSync(path(target)), readFileSync(path(copy)));
    assert.deepEqual(renderedCopy.edit, rendered.edit);
    assert.deepEqual(readdirSync(path("export " + ext)), ["client." + ext]);
    put(target, "another writer");
    const occupied = invoke(take, 1);
    assert.equal(occupied.outputs[ext], null);
    assert.match(occupied.outputs[ext + "Error"], /already exists/);
    assert.equal(readFileSync(path(target), "utf8"), "another writer");
    assert.ok(existsSync(occupied.outputs.svg));

    // The geometry edit succeeds, but an unrelated sheet cannot prove it.
    const unattached = "job/sheet." + ext;
    writeFileSync(path(unattached), data);
    const listed = { ...header, sheets: ["../sheet." + ext] };
    put(entry, body.replace(JSON.stringify(header), JSON.stringify(listed)));
    const failedProof = invoke([...args, flag, "proof." + ext], 1);
    assert.equal(failedProof.edit.applied, true);
    assert.match(failedProof.outputs[ext + "Error"], /attaches no xref/);
    assert.equal(existsSync(path("proof." + ext)), false);
    assert.ok(existsSync(failedProof.outputs.svg));
    put(entry, body);
  }

  const wrong = ext === "dxf" ? "dwg" : "dxf";
  const rejected = invoke([...args, "--" + wrong, "wrong." + wrong], 1);
  assert.equal(rejected.outputs[wrong], null);
  assert.match(rejected.outputs[wrong + "Error"], /keeps the source format/);
  assert.equal(existsSync(path("wrong." + wrong)), false);
  assert.match(invoke([...args, flag, source], 1).outputs[ext + "Error"], /distinct/);

  const other = "other." + ext;
  write[4] = other;
  put(entry, body.replace("r.model.entities[0].handle", '"FFFF"'));
  const invalid = invoke([...args, flag, other], 2);
  assert.equal(invalid.outputs[ext], null);
  assert.match(invalid.outputs[ext + "Error"], /reported errors/);
  assert.equal(existsSync(path(other)), false);
  assert.equal(invalid.edit.statements[0].call.file, path(entry));
  const diagnostic = invalid.diagnostics.find((d) => d.statement === 0);
  assert.deepEqual(diagnostic.call, invalid.edit.statements[0].call);
  put(entry, body.replace(read.sha256, "0".repeat(64)));
  assert.match(invoke(write, 1).reason, /changed after the edit was planned/);
  assert.equal(invoke(args, 2).edit.applied, false);
  assert.equal(existsSync(path(other)), false);
  assert.deepEqual(readFileSync(source), before);
}

try {
  mkdirSync(path("job/scripts"), { recursive: true });
  put("package.json", '{"type":"module"}');
  const d = createDrawing().line([0, 1], [4, 3]).circle([100, 100], 1);
  d.layout("Plan", { paper: "ANSI B" }, (s) => {
    s.viewport([1, 1], 10, 7, { center: [2, 2], ratio: 1 });
  });
  const drawing = d.build();
  await check("dxf", dxfEditor, new TextEncoder().encode(toDXF(drawing)));
  await check("dwg", dwgEditor, toDWG(drawing));

  // The edit callback receives geometry only, but its preview must retain
  // the optional bitmap. Compare the full preview with the saved plan.
  const framed = new TextEncoder().encode(frameFile(frameData()));
  const framedRead = await dxfEditor.read(framed, undefined, undefined, true);
  const frameHeader = { file: "frame.dxf", sha256: framedRead.sha256, name: "Image" };
  const line = framedRead.model.entities.find((e) => e.kind === "line").handle;
  const moveLine = `e.move([${JSON.stringify(line)}], { by: [1, 2] });`;

  const framedEdit = editDrawing(frameHeader, (e) => {
    e.move([line], { by: [1, 2] });
  }).build(framedRead);

  put("frame.dxf", framed);
  put("frame.json", JSON.stringify(framedEdit));
  put(
    "frame.ts",
    load +
      `export default editDrawing(${JSON.stringify(frameHeader)}, (e, r) => {
    const frame = r.model.entities.find(x => x.kind === "ole-frame");
    if (!frame || "bitmap" in frame || "object" in frame) throw new Error("Preview payload changed builder input");
    ${moveLine}
  });`,
  );
  const fromPlan = invoke(["render", "frame.dxf", "--edit", "frame.json", "--out", "images"]);

  const fromCode = invoke([
    "render",
    "frame.ts",
    "--input",
    "edit-module",
    "--out",
    "module-images",
  ]);

  const svg = readFileSync(fromCode.outputs.svg, "utf8");
  assert.match(svg, /data:image\/png;base64,/);
  assert.equal(svg, readFileSync(fromPlan.outputs.svg, "utf8"));

  const entry = "problem.ts";
  const render = ["render", entry, "--input", "edit-module"];
  const write = ["write-edit", "--module", entry, "--out", "copy.dxf"];
  const helper = "job/scripts/refuse.ts";
  put(helper, 'export function refuse() {\n  throw new RangeError("cannot revise");\n}');
  put(
    entry,
    load +
      'import {refuse} from "./job/scripts/refuse.ts";\nexport default editDrawing(' +
      JSON.stringify(frameHeader) +
      ", () => refuse());",
  );

  const ref = spawnSync(
    process.execPath,
    [resolve(import.meta.dirname, "../cli/src/cli.ts"), "render", entry],
    {
      cwd,
      encoding: "utf8",
      timeout,
      env: { PATH: dirname(process.execPath), HOME: cwd, TSDRAFT_FEEDBACK: "off" },
    },
  );

  assert.ifError(ref.error);
  assert.equal(ref.status, 1, ref.stderr);
  const expected = JSON.parse(ref.stdout);
  const actual = invoke(render, 1);
  assert.equal(actual.error.file, path(helper));
  assert.equal(actual.error.line, 2);
  assert.deepEqual({ ...actual.error, stack: expected.error.stack }, expected.error);
  assert.match(actual.error.stack, /refuse\.ts:2:/u);
  assert.deepEqual(actual.diagnostics, expected.diagnostics);
  assert.deepEqual(actual.outputs, expected.outputs);
  put(entry, 'throw new Error("broken dependency");');
  assert.match(invoke(render, 1).error.message, /broken dependency/);
  assert.match(invoke(write, 1).reason, /broken dependency/);
  put(entry, load + 'export default editDrawing({file:"source.txt", sha256:"", name:"A"});');
  assert.match(invoke(write, 1).reason, /DXF or a DWG/);
  put(entry, load + 'export default editDrawing({file:"missing.dxf", sha256:"", name:"A"});');
  assert.match(invoke(render, 2).error.message, /missing\.dxf/);
  put(
    entry,
    load +
      'export default editDrawing({file:"job/Client floor.dxf", sha256:"", name:"A"}, () => {throw Error("build refused")});',
  );
  assert.match(invoke(write, 1).reason, /build refused/);
  put(entry, "await new Promise(() => setInterval(() => {}, 1000));");
  assert.match(invoke([...write, "--timeout", "100"], 1).reason, /timed out/i);
  put(entry, 'import {writeFileSync} from "node:fs"; writeFileSync("ran","");');
  invoke(["render", entry], 1);
  invoke(["write-edit", "job/Client floor.dxf", entry, "--out", "copy.dxf"], 1);
  invoke([...write, "--unexpected"], 1);
  invoke([...render, "--edit", "plan.json"], 1);
  invoke([...render, "--dxf", "copy.dxf", "--dwg", "copy.dwg"], 1);
  invoke([...render, "--drawing-json", "--dxf", "copy.dxf"], 1);
  assert.equal(existsSync(path("ran")), false);
  assert.equal(existsSync(path("copy.dxf")), false);
  console.log(
    "Trusted edit modules matched DXF and DWG render, overlays, plots and read-back copies. Failure and input guards passed.",
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
