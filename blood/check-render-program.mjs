// Only an explicit trusted input mode may run code. Compare against the
// same model saved on disk under the same name in a separate directory.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { timeLimit } from "../test/time-limit.ts";

const cli = resolve(process.argv[2] ?? "dist/tsdraft-blood");
const author = resolve(process.argv[3] ?? "dist/author");
const cwd = realpathSync(mkdtempSync(join(tmpdir(), "drawing program ")));
const local = (name) => join(cwd, name);
const timeout = timeLimit(20000);
const env = { PATH: "" };
const node = { PATH: dirname(process.execPath), HOME: cwd, TSDRAFT_FEEDBACK: "off" };

const script = (body) =>
  writeFileSync(local("compiler"), "#!/bin/sh\n" + body + "\n", { mode: 0o755 });

function render(args, code = 0, environment = env) {
  const result = spawnSync(cli, ["render", "--json", ...args], {
    encoding: "utf8",
    timeout,
    env: environment,
    cwd,
    maxBuffer: 64 << 20,
  });

  assert.ifError(result.error);
  assert.equal(result.signal, null);
  const description = args.join(" ") + " " + result.stderr + " " + result.stdout.slice(-450);
  assert.equal(result.status, code, description);
  const report = JSON.parse(result.stdout);
  assert.equal(report.code, code, description);

  return report;
}

function checkProgram() {
  const name = "Café ; plan";
  const text = execFileSync(author, { cwd, env, encoding: "utf8", timeout });
  copyFileSync(author, local(name));
  writeFileSync(local(name + ".json"), text);
  const flags = ["--pdf", "--compress", "--drawing-json"];
  const saved = render([name + ".json", "--out", "saved", ...flags]);
  const native = render([name, "--input", "program", "--out", "native", ...flags]);
  assert.deepEqual(native.drawing, saved.drawing);
  assert.deepEqual(native.diagnostics, saved.diagnostics);

  for (const key of ["svg", "drawingJson", "pdf"]) {
    assert.ok(saved.outputs[key]);
    assert.deepEqual(readFileSync(native.outputs[key]), readFileSync(saved.outputs[key]));
  }

  const args = ["compiler", "--out", "unused", "--input", "program"];
  script("printf 'bad data'");
  assert.match(render(args, 2).error.message, /JSON/);
  script("exit 13");
  assert.match(render(args, 2).error.message, /failed/);
  script("exec /bin/sleep 8");
  const late = render([...args, "--timeout", "40"], 1);
  assert.equal(late.error.name, "Timeout");
  assert.match(late.error.message, /longer than 40 ms/u);
  assert.equal(late.outputs.svg, null);
  assert.equal(existsSync(local("unused")), false);
  script("echo unexpected > ran");

  for (const params of [
    ["compiler"],
    ["compiler", "--input", "module"],
    ["-", "--input", "program"],
    [...args, "--timeout", "0"],
    [...args, "--timeout", "600001"],
    ["compiler", "--input=program", "--timeout=0"],
    ["compiler", "--input=program", "--brief=false"],
    ["compiler", "--", "--input=program"],
  ]) {
    const bad = spawnSync(cli, ["render", "--json", ...params], { cwd, env, timeout, encoding: "utf8" });
    assert.ifError(bad.error);
    assert.equal(bad.signal, null);
    assert.ok(bad.status === 1 || bad.status === 2);
    assert.equal(existsSync(local("ran")), false);
  }

  // A non-program render also observes its deadline. A late queued SVG
  // must never replace the already-published one.
  const model = JSON.parse(text);
  const many = { ...model, entities: Array.from({ length: 1500 }, () => model.entities[0]) };
  writeFileSync(local(name + ".json"), JSON.stringify(many));
  const prior = readFileSync(saved.outputs.svg);
  const expired = render([name + ".json", "--out=saved", "--timeout=1"], 1);
  assert.equal(expired.error.name, "Timeout");
  assert.equal(expired.outputs.svg, null);
  assert.deepEqual(readFileSync(saved.outputs.svg), prior);

  return model;
}

function checkModule(drawing) {
  writeFileSync(local("package.json"), '{"type":"module"}');
  writeFileSync(local("plate.ts"), "export const plate = " + JSON.stringify(drawing) + ";\n");
  const file = local("module.ts");
  const args = [file, "--input", "module", "--out", "module", "--drawing-json"];
  writeFileSync(
    file,
    'import { plate } from "./plate.ts";\n' +
      'const name: string = "élévation"; console.log(name);\n' +
      "export default async () => plate;\n",
  );
  const report = render(args, 0, node);
  assert.match(report.log, /élévation/);
  assert.deepEqual(JSON.parse(readFileSync(report.outputs.drawingJson, "utf8")), drawing);
  const before = readFileSync(report.outputs.svg);
  assert.match(render([...args, "--dxf", "plate.ts"], 2, node).error.message, /conflict|input/);
  assert.match(readFileSync(local("plate.ts"), "utf8"), /^export const/);
  writeFileSync(file, 'console.log("working");throw new Error("load failed");');
  const error = render(args, 1, node);
  assert.equal(error.ok, false);
  assert.match(error.log, /working/);
  assert.match(error.error.message, /load failed/);
  writeFileSync(file, "await new Promise(() => setInterval(() => {}, 100));");

  // The native command needs an explicit opt-in. Everything else in a
  // timeout, including brief locations, follows the npm command.
  for (const brief of [false, true]) {
    const options = [file, "--timeout=250", "--out=expired", ...(brief ? ["--brief"] : [])];

    const reference = spawnSync(
      process.execPath,
      [resolve(import.meta.dirname, "../cli/src/cli.ts"), "render", ...options],
      {
        cwd,
        env: node,
        encoding: "utf8",
        timeout,
      },
    );

    assert.ifError(reference.error);
    assert.equal(reference.status, 1, reference.stderr);
    const expected = JSON.parse(reference.stdout);
    assert.equal(expected.error.name, "Timeout");
    const actual = render([...options, "--input=module"], 1, node);

    for (const key of ["session", "finishedAt", "ms", "timings"]) {
      delete expected[key];
      delete actual[key];
    }

    assert.deepEqual(actual, { ...expected, code: 1 });
    assert.equal(existsSync(local("expired")), false);
  }

  assert.deepEqual(readFileSync(report.outputs.svg), before);
}

function checkThrows() {
  const entry = local("failure.ts");
  const helper = local("lot + β.ts");
  const library = JSON.stringify(new URL("../src/index.ts", import.meta.url).href);
  const importer = 'import { draw } from "./lot + β.ts";\nexport default draw();\n';

  function compare(source, brief = false) {
    writeFileSync(entry, source);
    const args = [entry, "--out=failed", ...(brief ? ["--brief"] : [])];

    const reference = spawnSync(
      process.execPath,
      [resolve(import.meta.dirname, "../cli/src/cli.ts"), "render", ...args],
      { cwd, env: node, encoding: "utf8", timeout },
    );

    assert.ifError(reference.error);
    assert.equal(reference.status, 1, reference.stderr);
    const expected = JSON.parse(reference.stdout);
    const actual = render([...args, "--input=module"], 1, node);
    assert.equal(existsSync(local("failed")), false);

    if (brief) assert.deepEqual({ ...actual, ms: expected.ms }, expected);
    else {
      const { stack, ...where } = expected.error;
      assert.deepEqual({ ...actual.error, stack: undefined }, { ...where, stack: undefined });
      assert.deepEqual(actual.diagnostics, expected.diagnostics);
      assert.deepEqual(actual.outputs, expected.outputs);
      assert.equal(actual.log, expected.log);
      assert.equal(actual.ok, expected.ok);

      // The two module loaders add different internal frames.
      const userFrames = (s) =>
        s.split("\n").filter((line) => /(?:failure|lot%20).*\.ts:\d+/u.test(line));

      assert.deepEqual(userFrames(actual.error.stack), userFrames(stack));
    }

    return actual;
  }

  writeFileSync(
    helper,
    'export function draw() {\n  throw Object.assign(new TypeError("bad radius"), {code:"E_RADIUS"});\n}',
  );
  const first = compare(importer);
  assert.equal(first.error.file, helper);
  assert.equal(first.error.line, 2);
  assert.equal(first.error.code, "E_RADIUS");
  compare(importer, true);
  compare("const a = 1;\nconst b = (;\nexport default a;");
  compare('console.log("before throw"); throw "missing lot";');
  compare("throw new Error();");
  compare('import "./absent.ts";');
  writeFileSync(
    helper,
    "import {createDrawing} from " +
      library +
      ";\nexport function draw() {\n  return createDrawing().circle([0,0],-1).build();\n}",
  );
  const builder = compare(importer);
  assert.equal(builder.diagnostics[0].call.file, helper);
  assert.equal(builder.diagnostics[0].caller.file, entry);
  compare(importer, true);
}

function checkLocations() {
  const name = local("detail:plan #β.ts");
  const library = JSON.stringify(new URL("../src/index.ts", import.meta.url).href);

  const lines = [
    "import { createDrawing } from " + library + ";",
    'const d = createDrawing({ units: "in" });',
    'd.text([1, 1], "MAIN", { height: 0.3 });',
    'd.text([1, 1], "COPY", { height: 0.05 });',
    'd.block("B", {}, () => d.circle([0, 0], 1));',
    'd.insert("B", [2, 2]);',
    'd.layout("A", {paper:"ANSI B"},sheet => {',
    '  d.text([1,1], "L1", {height: 0.2});',
    '  d.text([1,1], "L2", {height: 0.2});',
    "  sheet.viewport([1,1], 8,5, {center: [0,0], ratio: 1});",
    "});",
    "const drawing = d.build();",
    "export default drawing;",
  ];

  const args = [name, "--input", "module", "--out", "marked", "--drawing-json"];
  writeFileSync(name, lines.join("\n"));
  const report = render(args, 0, node);
  const overlaps = report.diagnostics.filter((d) => d.rule === "text-overlaps-text");
  assert.ok(overlaps.some((d) => d.layout === "A"));
  assert.ok(overlaps.some((d) => d.layout === undefined));

  for (const d of overlaps) {
    assert.equal(d.call.file, name);
    assert.equal(d.call.line, (d.layout === "A" ? 8 : 3) + d.entity);
    assert.equal(lines[d.call.line - 1].slice(d.call.column - 1, d.call.column + 3), "text");
  }

  const brief = render([...args, "--brief"], 0, node);

  for (const { call } of overlaps) {
    const at = `detail:plan #β.ts:${call.line}:${call.column}`;
    assert.ok(
      brief.diagnostics.some((d) => d.at === at),
      at,
    );
  }

  assert.ok(!readFileSync(report.outputs.drawingJson, "utf8").includes(name));
  lines.splice(
    -1,
    1,
    "drawing.blocks[0].entities[0].radius = -1;",
    "drawing.layouts[0].viewports[0].ratio = -1;",
    "export default drawing;",
  );
  writeFileSync(name, lines.join("\n"));
  const invalid = render(args, 2, node);
  const block = invalid.diagnostics.find((d) => d.block === "B" && d.entity === 0);
  const view = invalid.diagnostics.find((d) => d.layout === "A" && d.viewport === 0);
  assert.equal(block?.call?.line, 5, JSON.stringify(invalid.diagnostics));
  assert.equal(view?.call?.line, 10, JSON.stringify(invalid.diagnostics));
}

try {
  const drawing = checkProgram();
  checkLocations();
  checkModule(drawing);
  checkThrows();
  console.log(
    "Native drawing program, TypeScript module, diagnostics, timeout and input protection passed",
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
