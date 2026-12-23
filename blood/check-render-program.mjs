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
const node = { PATH: dirname(process.execPath) };

const script = (body) =>
  writeFileSync(local("compiler"), "#!/bin/sh\n" + body + "\n", { mode: 0o755 });

function render(args, code = 0, environment = env) {
  const result = spawnSync(cli, ["render", ...args], {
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
  assert.match(render([...args, "--timeout", "40"], 2).error.message, /time/i);
  assert.equal(existsSync(local("unused")), false);
  script("echo unexpected > ran");

  for (const params of [
    ["compiler"],
    ["compiler", "--input", "module"],
    ["-", "--input", "program"],
    [...args, "--timeout", "0"],
    [...args, "--timeout", "600001"],
  ]) {
    const bad = spawnSync(cli, ["render", ...params], { cwd, env, timeout, encoding: "utf8" });
    assert.ifError(bad.error);
    assert.equal(bad.signal, null);
    assert.ok(bad.status === 1 || bad.status === 2);
    assert.equal(existsSync(local("ran")), false);
  }

  return JSON.parse(text);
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
  const error = render(args, 2, node);
  assert.equal(error.ok, false);
  assert.match(error.log, /working/);
  assert.match(error.error.message, /load failed/);
  writeFileSync(file, "await new Promise(() => setInterval(() => {}, 100));");
  assert.match(render([...args, "--timeout", "250"], 2, node).error.message, /timed out/);
  assert.deepEqual(readFileSync(report.outputs.svg), before);
}

try {
  const drawing = checkProgram();
  checkModule(drawing);
  console.log(
    "Native drawing program, TypeScript module, diagnostics, timeout and input protection passed",
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
