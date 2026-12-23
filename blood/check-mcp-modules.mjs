// The stdio client can request a registered entry, never grant permission.
// Compare the successful replies to the CLI, using the same module host.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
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
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createDrawing, dxfEditor, toDXF, toJSON } from "../src/index.ts";
import { timeLimit } from "../test/time-limit.ts";

const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const root = realpathSync(mkdtempSync(join(tmpdir(), "blood tools ")));
const cwd = join(root, "client");
const file = "sheet β.ts";
const edit = "revise.mjs";
const moduleArgs = ["--module", file];
const options = [...moduleArgs, "--edit-module", edit, "--check"];
const model = createDrawing().line([1, 2], [3, 4]).build();
const data = toDXF(model);
const program = { file, input: "module" };
const revision = { file: edit, input: "edit-module" };
const put = (path, source) => writeFileSync(join(cwd, path), source);
const get = (path) => readFileSync(join(cwd, path), "utf8");
const marker = () => (existsSync(join(cwd, "entries")) ? get("entries") : "");

function invoke(args, input = "", bad = false) {
  const r = spawnSync(binary, args, {
    cwd,
    input,
    env: { PATH: dirname(process.execPath) },
    encoding: "utf8",
    timeout: timeLimit(60000),
    maxBuffer: 32 * 1024 * 1024,
  });

  assert.ifError(r.error);

  if (bad) {
    assert.equal(r.status, 1, r.stderr + JSON.stringify(args));
    assert.equal(r.stdout, "");
    assert.ok(r.stderr);
  } else assert.equal(r.status, 0, r.stderr + r.stdout.slice(0, 500));

  return r.stdout;
}

function serve(flags, jobs) {
  const lines = [
    { method: "tools/list", params: {} },
    ...jobs.map((input) => ({
      method: "tools/call",
      params: { name: "render", arguments: { images: 0, ...input } },
    })),
    { method: "ping", params: {} },
  ];

  const input = lines
    .map((line, id) => JSON.stringify({ jsonrpc: "2.0", id, ...line }) + "\n")
    .join("");

  const raw = invoke(["mcp", ...flags], input);

  const replies = raw
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
    .sort((a, b) => a.id - b.id);

  assert.equal(replies.length, lines.length, raw);

  for (const [id, reply] of replies.entries()) {
    assert.equal(reply.id, id);
    assert.equal(reply.jsonrpc, "2.0");
    assert.ok(reply.result, JSON.stringify(reply));
  }

  assert.ok(replies.pop().result);
  const tools = replies.shift().result.tools;
  assert.deepEqual(
    tools.map((t) => t.name),
    ["render", "shows"],
  );
  const schema = tools[0].inputSchema.properties;
  assert.deepEqual(schema.input.enum, [
    "json",
    "read",
    "dxf",
    "dwg",
    ...(flags.includes("--module") ? ["module"] : []),
    ...(flags.includes("--edit-module") ? ["edit-module"] : []),
  ]);
  assert.equal(schema.check?.type, flags.includes("--check") ? "boolean" : undefined);

  return replies.map((reply) => reply.result);
}

function denied(flags, jobs) {
  for (const reply of serve(flags, jobs)) {
    assert.equal(reply.isError, true, JSON.stringify(reply));
    assert.ok(reply.content[0].text);
  }

  assert.equal(marker(), "");
  assert.equal(existsSync(join(cwd, "checked")), false);
}

function equivalent(result, args) {
  const expected = JSON.parse(invoke(["render", "--brief", ...args]));
  const actual = JSON.parse(result.content[0].text);
  assert.equal(result.isError, undefined);
  assert.ok(Number.isFinite(actual.ms) && actual.ms >= 0);
  assert.deepEqual(actual, { ...expected, ms: actual.ms });
  assert.equal(actual.success, true);
}

try {
  mkdirSync(cwd);
  const log = 'import {appendFileSync} from "node:fs";\n';

  const source =
    log +
    'appendFileSync("entries","M");console.log("on a line");\nexport default ' +
    toJSON(model) +
    ";\n";

  put(file, source);
  put("else.ts", source);
  put("../other.ts", source);
  symlinkSync("../other.ts", join(cwd, "away.ts"));
  put("data.json", toJSON(model));
  put("source.dxf", data);
  put("taken.dxf", "kept");
  put("tsconfig.json", "{}");
  const lib = JSON.stringify(new URL("../src/index.ts", import.meta.url).href);
  const read = await dxfEditor.read(data, undefined, undefined, true);
  const plan = JSON.stringify({ file: "source.dxf", sha256: read.sha256, name: "R1" });
  put(
    edit,
    log +
      "import {editDrawing} from " +
      lib +
      ';\nappendFileSync("entries","E");\nexport default editDrawing(' +
      plan +
      ", (e,r)=>e.move([r.model.entities[0].handle],{by:[1,2]}));\n",
  );
  mkdirSync(join(cwd, "node_modules/typescript"), { recursive: true });
  put(
    "node_modules/typescript/package.json",
    JSON.stringify({ name: "typescript", version: "0.0.0", bin: { tsc: "tsc.cjs" } }),
  );
  put(
    "node_modules/typescript/tsc.cjs",
    'require("node:fs").appendFileSync("checked","!");console.log("sheet β.ts(1,2): error TS2322: deliberate type error");process.exitCode=2;',
  );

  for (const args of [
    ["--check"],
    ["--module"],
    ["--module", "data.json"],
    ["--module", "away.ts"],
    ["--module", "../other.ts"],
    [...moduleArgs, "--edit-module", file],
    [...moduleArgs, "--check", "--check"],
  ]) {
    invoke(["mcp", ...args], "", true);
  }

  denied([], [program, revision, { ...program, check: true }]);
  denied(moduleArgs, [revision, { ...program, check: true }, { file }]);
  denied(options, [
    { file },
    { file: edit },
    { ...program, input: "edit-module" },
    { ...revision, input: "module" },
    { ...program, input: "program" },
    { ...program, file: "else.ts" },
    { ...program, file: "away.ts" },
    { ...program, file: "../other.ts" },
    { ...program, file: "data.json" },
    { ...program, dxf: "taken.dxf" },
    { ...program, dxf: "../spill.dxf" },
    { file: "data.json", check: true },
    { ...program, reader: "x" },
    { ...revision, edit: "data.json" },
    { ...revision, assets: "../data.json" },
  ]);
  assert.equal(get("taken.dxf"), "kept");
  assert.ok(!existsSync(join(root, "spill.dxf")));

  const [drawn, edited, checked] = serve(options, [
    { ...program, drawingJson: true },
    { ...revision, changes: true },
    { ...program, check: true },
  ]);

  assert.equal(marker(), "MEM");
  assert.equal(get("checked"), "!");
  equivalent(drawn, [file, "--input", "module", "--drawing-json"]);
  equivalent(edited, [edit, "--input", "edit-module", "--changes"]);
  const result = JSON.parse(checked.content[0].text);
  assert.equal(result.code, 2);
  assert.equal(result.success, false);
  assert.equal(result.ok, true);
  assert.equal(result.typescript.diagnostics[0].code, "TS2322");
  assert.equal(get("source.dxf"), data);
  assert.equal(get("checked"), "!");

  if (existsSync(join(dirname(binary), "resvg"))) {
    const before = marker();

    const [copy, collision] = serve(options, [
      { ...revision, dxf: "edited.dxf", images: 1, width: 256 },
      { ...revision, dxf: "edited.dxf" },
    ]);

    assert.equal(marker(), before + "E");
    const saved = JSON.parse(copy.content[0].text);
    assert.equal(saved.success, true, JSON.stringify(saved));
    assert.equal(copy.content[1].mimeType, "image/png");
    assert.equal(saved.dxf, "edited.dxf");
    assert.equal(collision.isError, true);
    const changed = await dxfEditor.read(get("edited.dxf"), undefined, undefined, true);
    assert.deepEqual(changed.model.entities[0].from, [2, 4]);
    assert.equal(get("source.dxf"), data);
  }

  put(edit, get(edit).replace("source.dxf", "../source.dxf"));
  put("../source.dxf", data);
  const [outside] = serve(["--edit-module", edit], [revision]);
  const refusal = JSON.parse(outside.content[0].text);
  assert.equal(refusal.code, 2);
  assert.match(JSON.stringify(refusal.error), /inside the project/);
  console.log(
    "MCP matched trusted module and edit previews, compiler diagnostics and project access checks.",
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
