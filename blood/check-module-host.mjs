// Black-box protocol checks. Run with node check-module-host.mjs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const host = join(import.meta.dirname, "module-host.mjs");
const root = realpathSync(mkdtempSync(join(tmpdir(), "module host-")));
const model = { format: 0, dxf: "R2018", units: "ft", layers: [], entities: [] };
const source = JSON.stringify(model);

function file(name, text) {
  const path = join(root, name);
  writeFileSync(path, text);

  return path;
}

function stamp(path) {
  const s = statSync(path, { bigint: true });

  return [path, `${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}:${realpathSync.native(path)}`];
}

function run(entry, args = [], cwd = root) {
  const result = spawnSync(process.execPath, ["--max-old-space-size=512", host, entry, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 15000,
    maxBuffer: 64 * 1024 * 1024,
  });

  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  const reply = JSON.parse(result.stdout);
  assert.ok(reply.files.length > 0);
  assert.equal(reply.files[0][0], entry);
  assert.ok(reply.log.length <= 8000);

  return reply;
}

function reject(code, reason) {
  const reply = run(file("invalid.mjs", code));
  assert.deepEqual(Object.keys(reply).sort(), ["error", "files", "log"]);
  assert.match(reply.error, reason);

  return reply;
}

function checkCalls() {
  // Never seek a package on the project's behalf, even if import.meta.resolve
  // named it. Nor should another module's callOf serve as the library's.
  const folder = join(root, "node_modules/tsdraft");
  mkdirSync(folder);
  file("node_modules/tsdraft/package.json", '{"type":"module","exports":"./index.js"}');
  file("node_modules/tsdraft/index.js", "process.exit(17)");

  const plain = file(
    "plain.mjs",
    [
      'import.meta.resolve("tsdraft");',
      "export function callOf() { process.exit(18); }",
      "export default " + source + ";",
    ].join("\n"),
  );

  assert.equal(run(plain, ["--calls"]).calls, undefined);
  rmSync(folder, { recursive: true });

  const library = new URL("../src/index.ts", import.meta.url).href;

  const author = (name) =>
    file(
      "drawing #β.ts",
      [
        "import {createDrawing} from " + JSON.stringify(name) + ";",
        'const d = createDrawing({ units: "in" });',
        "d.line([0,0], [2,3]);",
        'd.layout("A-01", {paper: "ANSI B"}, sheet => {',
        "  d.circle([3,3], 1);",
        "  sheet.viewport([1,1], 8,5, {center: [0,0], ratio: 1});",
        "});",
        "export default () => d.build();",
      ].join("\n"),
    );

  const expected = (path) => ({
    entities: [path + ":3:3"],
    layouts: [{ name: "A-01", entities: [path + ":5:5"], viewports: [path + ":6:9"] }],
  });

  const entry = author(library);
  const regular = run(entry);
  const dev = run(entry, ["--calls"]);
  assert.ok(!regular.error, regular.error);
  assert.ok(!dev.error, dev.error);
  assert.equal(regular.calls, undefined);
  assert.deepEqual(dev.calls, expected("drawing #β.ts"));
  assert.deepEqual(dev.drawing, regular.drawing);
  assert.deepEqual(dev.files, regular.files);

  if (existsSync(new URL("../dist/index.js", import.meta.url))) {
    symlinkSync(join(import.meta.dirname, ".."), folder, "junction");
    const outside = join(root, "project");
    mkdirSync(outside);
    const built = run(author("tsdraft"), ["--calls"], outside);
    assert.ok(!built.error, built.error);
    assert.deepEqual(built.calls, expected(entry));
  }

  const imported = "import " + JSON.stringify(library) + ";\n";

  const malformed = file(
    "shape.ts",
    imported +
      'Object.defineProperty(Number.prototype,"entities",{get(){process.exit(20)}});\n' +
      "export default { ..." +
      source +
      ", entities:[null,42,{}], layouts:[4,{name:8,entities:3,viewports:[{}]}] };",
  );

  assert.deepEqual(run(malformed, ["--calls"]).calls, {
    entities: [null, null, null],
    layouts: [
      { name: "", entities: [], viewports: [] },
      { name: "", entities: [], viewports: [null] },
    ],
  });

  const accessor = file(
    "getter.ts",
    imported + "export default { ..." + source + ", layouts:[{get name(){process.exit(19)}}] };",
  );

  assert.match(run(accessor, ["--calls"]).error, /data fields/);
}

try {
  file("package.json", '{"type":"module"}');

  const entry = file(
    "plan #1.ts",
    [
      'import { model } from "./link.ts";',
      'import { unit } from "installed";',
      "export default async function () {",
      '  const { value } = await import("./async helper.ts");',
      "  return { ...model, units: unit, value, optional: undefined, zero: -0 };",
      "}",
      "export const intent = { where: process.cwd() };",
      'export const standard = { id: "standard" };',
      'export const xrefs = { BASE: { drawing: model, xrefs: { ["__proto__"]: model } } };',
      "export const other = new Uint8Array([0]);",
      "setInterval(() => {}, 1000);",
    ].join("\n"),
  );

  const dep = file("model.ts", "export const model: object = " + source + ";");
  const link = join(root, "link.ts");
  symlinkSync(dep, link, "file");
  mkdirSync(join(root, "node_modules/installed"), { recursive: true });
  file("node_modules/installed/package.json", '{"type":"module","main":"index.js"}');
  file("node_modules/installed/index.js", 'export const unit = "in";');

  const missing = run(entry);
  const helper = join(root, "async helper.ts");
  assert.match(missing.error, /async helper\.ts/);
  assert.deepEqual(missing.files, [stamp(entry), stamp(link), stamp(dep), [helper, null]]);

  file(
    "async helper.ts",
    [
      'import { appendFileSync } from "node:fs";',
      'appendFileSync(new URL(import.meta.url), "// saved during import\\n");',
      'export const value: string = "a β";',
    ].join("\n"),
  );
  const before = stamp(helper);
  const ready = run(entry);
  assert.notDeepEqual(stamp(helper), before);
  assert.deepEqual(ready, {
    drawing: { ...model, units: "in", value: "a β", zero: -0 },
    xrefs: { BASE: { drawing: model, xrefs: { ["__proto__"]: model } } },
    intent: { where: root },
    standard: { id: "standard" },
    files: [stamp(entry), stamp(link), stamp(dep), before],
    log: "",
  });

  const js = file(
    "log.js",
    [
      'import {writeSync} from "node:fs";',
      'console.log("drawing loaded");',
      'console.error("drawing warning");',
      'writeSync(1, "{direct output}");',
      'writeSync(2, "direct error");',
      'process.send({body: "unrelated"});',
      "export default () => (" + source + ");",
    ].join("\n"),
  );

  const logged = run(js);
  assert.deepEqual(logged.drawing, model);

  for (const message of ["drawing loaded", "drawing warning", "{direct output}", "direct error"]) {
    assert.ok(logged.log.includes(message), logged.log);
  }

  const loud = run(
    file(
      "tail.mjs",
      'process.stdout.write("x".repeat(300000)+"end"); export default ' + source + ";",
    ),
  );

  assert.equal(loud.log, "x".repeat(7997) + "end");
  const astral = "x".repeat(32767) + "🌀";

  const unicode = run(
    file("unicode.mjs", "export default { ..." + source + ', value: "x".repeat(32767) + "🌀" }'),
  );

  assert.equal(unicode.drawing.value, astral);
  const common = run(file("common.cjs", "module.exports = " + source + ";"));
  assert.deepEqual(common.drawing, model);

  reject("export const other = 2", /no default/);
  reject("export default new class {build() {}}", /d\.build/);
  reject("export default async () => 2", /default export/);
  reject("export default " + source + "; export const xrefs = { BAD: { drawing: 4 } };", /BAD/);
  reject("export default " + source + "; export const standard = [];", /standard/);
  reject("export default " + source + "; export const intent = () => 1;", /intent/);
  reject("process.exit(6)", /code 6/);
  reject("process.exit(0)", /without returning/);
  reject("process.exitCode = 7; export default " + source + ";", /code 7/);
  reject('process.kill(process.pid, "SIGKILL")', /SIGKILL/);
  const thrown = reject('console.error("details"); throw Error("author error")', /author error/);
  assert.match(thrown.log, /details/);

  const extra = "const d = " + source + "; export default d; d.extra = ";

  for (const expression of [
    "NaN",
    "Infinity",
    "1n",
    "[undefined]",
    "new Uint8Array(8)",
    "d",
    "new Map()",
    "Array(2)",
    "Symbol()",
  ]) {
    reject(extra + expression, /extra/);
  }

  reject(extra + "{ toJSON() { process.exit(9); } }", /toJSON/);
  reject(extra + "{ get value() { process.exit(9); } }", /data fields/);
  reject(extra + 'Array(8192).fill("x".repeat(8192))', /64 MiB/);

  const many = reject(
    'for (let i=0;i<4100;i++) import.meta.resolve("./d"+i+".mjs"); export default ' + source + ";",
    /4096/,
  );

  assert.equal(many.files.length, 4096);

  const long = reject(
    'for (let i=0;i<1200;i++) import.meta.resolve("./"+"x".repeat(3800)+i); export default ' +
      source +
      ";",
    /4 MiB/,
  );

  assert.ok(long.files.length < 1200);
  checkCalls();
  console.log(
    "Drawing module exports, call sites, dependency versions, log capture, failures and limits passed.",
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
