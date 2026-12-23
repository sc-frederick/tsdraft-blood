// Black-box protocol checks. Run with node check-module-host.mjs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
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

function run(entry) {
  const result = spawnSync(process.execPath, ["--max-old-space-size=512", host, entry], {
    cwd: root,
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
  console.log(
    "Drawing module exports, dependency versions, log capture, failures and limits passed.",
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
