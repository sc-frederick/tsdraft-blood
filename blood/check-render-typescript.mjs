// Run after the root TS build. Compare real tsc output and the compiler
// lifecycle with npm render. Only the explicitly trusted module may ask
// for a compiler, even when the other inputs share the same project.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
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
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { createDrawing, toDXF, toDWG } from "../src/index.ts";
import { timeLimit } from "../test/time-limit.ts";

const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const cli = join(import.meta.dirname, "../cli/src/cli.ts");
const installed = dirname(createRequire(import.meta.url).resolve("typescript/package.json"));
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "tsdraft check # ")));
const cwd = join(scratch, "client");
const config = join(cwd, "sheets (A); β");
const source = join(config, "src/Plan (R1).ts");
const entry = relative(cwd, source);
const typescript = join(cwd, "node_modules/typescript");
const manifest = join(typescript, "package.json");
const launcher = join(typescript, "bin/check project.cjs");
const marker = join(cwd, "compiler-ran");
const drawing = createDrawing().line([0, 0], [4, 2]).build();
const moduleText = "export default " + JSON.stringify(drawing) + ";\n";
const timeout = timeLimit(30000);
let compared = 0;

function invoke(native, args) {
  const command = native ? binary : process.execPath;

  const result = spawnSync(command, native ? args : [cli, ...args], {
    cwd,
    encoding: "utf8",
    timeout,
    env: { PATH: dirname(process.execPath), XDG_CACHE_HOME: join(scratch, "cache") },
  });

  assert.ifError(result.error);
  assert.equal(result.signal, null);

  return result;
}

function render(native, brief, status, kind) {
  const out = native ? "blood" : "reference";
  const args = ["render", entry, "--check", "--width", "200", "--out", out];

  if (native) args.push("--input", kind);

  if (brief) args.push("--brief");
  const result = invoke(native, args);
  const detail = args.join(" ") + "\n" + result.stderr + result.stdout.slice(-2000);
  assert.equal(result.status, status, detail);
  const state = JSON.parse(result.stdout);
  assert.equal(state.ok, true, detail);
  assert.ok(state.typescript, detail);

  if (brief || native) assert.equal(state.code, status, detail);

  if (!brief) assert.ok(existsSync(resolve(cwd, state.outputs.svg)), detail);

  if (brief && !state.typescript.ok) assert.equal(state.success, false, detail);

  return state.typescript;
}

function compare(status = 0, brief = false, kind = "module") {
  const expected = render(false, brief, status, kind);
  const actual = render(true, brief, status, kind);
  assert.deepEqual(actual, expected);
  compared++;

  return actual;
}

function project() {
  mkdirSync(dirname(source), { recursive: true });
  mkdirSync(dirname(typescript));
  writeFileSync(join(cwd, "package.json"), '{"type":"module"}');
  writeFileSync(source, moduleText);
  writeFileSync(join(scratch, "tsconfig.json"), "{}");
  assert.match(compare().error, /No tsconfig\.json/);

  // tsc is hoisted to the package root. The closest tsconfig must win
  // over both the broken config beside package.json and the one above it.
  symlinkSync(installed, typescript, "dir");
  writeFileSync(join(cwd, "tsconfig.json"), "invalid config");
  const compilerOptions = { module: "nodenext", strict: true, types: [] };
  writeFileSync(
    join(config, "tsconfig.json"),
    JSON.stringify({ compilerOptions, include: ["src/*.ts"] }),
  );
  assert.deepEqual(compare(), { ok: true, diagnostics: [] });
  writeFileSync(source, "const width: number = 'bad';\n" + moduleText);
  const error = compare(2);
  assert.equal(error.ok, false);
  assert.equal(error.diagnostics[0].file, source);
  assert.equal(error.diagnostics[0].line, 1);
  assert.equal(error.diagnostics[0].code, "TS2322");
  assert.ok(compare(2, true).diagnostics[0].at.startsWith(entry + ":1:"));
  assert.equal(existsSync(source.slice(0, -3) + ".js"), false);
  writeFileSync(source, moduleText);
  rmSync(typescript);
}

function compiler(body) {
  writeFileSync(
    launcher,
    `
const fs = require("node:fs");
fs.writeFileSync(${JSON.stringify(marker)}, JSON.stringify([process.cwd(), ...process.argv.slice(2)]));
${body}
`,
  );
}

function launchers() {
  mkdirSync(dirname(launcher), { recursive: true });
  const pkg = { name: "typescript", version: "0.0.0" };
  writeFileSync(manifest, JSON.stringify(pkg));
  assert.match(compare().error, /names no tsc/);
  writeFileSync(manifest, JSON.stringify({ ...pkg, bin: { tsc: relative(typescript, launcher) } }));

  compiler(`
console.error("src/Plan (R1).ts(4,12): warning TS1001: warning");
console.error("    continued");
console.error("message TS1002: global");`);
  const warnings = compare();
  assert.equal(warnings.ok, true);
  assert.equal(warnings.diagnostics[0].message, "warning\ncontinued");
  assert.equal(warnings.diagnostics[1].file, undefined);
  assert.deepEqual(JSON.parse(readFileSync(marker, "utf8")), [
    config,
    "--noEmit",
    "--pretty",
    "false",
    "--project",
    config,
  ]);

  compiler(`
for (let i = 0; i < 14; i++) console.log("warning TS1000: warning " + i);
console.log("../shared.ts(1,2): error TS2000: late error");`);
  const brief = compare(2, true);
  assert.equal(brief.more, 3);
  assert.equal(brief.diagnostics[0].at, "shared.ts:1:2");

  compiler('console.error("x".repeat(2100) + "last words"); process.exitCode = 9;');
  assert.match(compare().error, /ended with code 9.*last words$/);

  // The launcher dies while its worker still holds both pipes. The CLI
  // should end the process group without waiting for the 60 s deadline.
  compiler(`
require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 90000)"], {stdio:"inherit"});
process.kill(process.pid, "SIGKILL");`);
  assert.equal(compare().error, "tsc was ended by a signal");
}

// Check the module, even when the drawing itself lives elsewhere. The
// compiler's nonzero exit with only warnings does not fail the preview.
function editModule() {
  const file = join(cwd, "original.dxf");
  const data = toDXF(drawing);
  writeFileSync(file, data);

  const header = {
    file: relative(dirname(source), file),
    sha256: createHash("sha256").update(data).digest("hex"),
    name: "R1",
  };

  const library = new URL("../src/index.ts", import.meta.url).href;
  writeFileSync(
    source,
    `import { editDrawing } from ${JSON.stringify(library)};
export default editDrawing(${JSON.stringify(header)}, (e, read) => {
  e.move([read.model.entities[0].handle], { by: [1,0] });
});
`,
  );
  compiler('console.log("warning TS3001: warning"); process.exitCode = 3;');
  const result = compare(0, false, "edit-module");
  assert.equal(result.ok, false);
  assert.equal(result.diagnostics[0].severity, "warning");
  assert.equal(JSON.parse(readFileSync(marker, "utf8"))[0], config);
  assert.equal(readFileSync(file, "utf8"), data);
  writeFileSync(source, moduleText);
}

function dataInputs() {
  compiler("");
  rmSync(marker, { force: true });
  writeFileSync(join(cwd, "sample.json"), JSON.stringify(drawing));
  writeFileSync(join(cwd, "sample.dxf"), toDXF(drawing));
  writeFileSync(join(cwd, "sample.dwg"), toDWG(drawing));

  for (const args of [
    ["sample.json"],
    ["sample.dxf"],
    ["sample.dwg"],
    [entry],
    ["sample.json", "--input", "module"],
    ["sample.dwg", "--input", "edit-module"],
  ]) {
    const result = invoke(true, ["render", "--json", ...args, "--check"]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /--check/);
    assert.equal(existsSync(marker), false);
  }

  const unchecked = invoke(true, ["render", entry, "--input", "module", "--out", "unchecked"]);
  assert.equal(unchecked.status, 0, unchecked.stderr);
  assert.equal(JSON.parse(unchecked.stdout).typescript, undefined);
  assert.equal(existsSync(marker), false);
}

try {
  project();
  launchers();
  editModule();
  dataInputs();
  console.log(
    `Compared ${compared} TypeScript checks with npm render and verified compiler isolation.`,
  );
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
