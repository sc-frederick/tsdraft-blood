// Talk to one real server over stdio from an independent, empty project.
// The executable has no Node, shell or project-supplied reader on its PATH.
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
import { join, resolve } from "node:path";
import { createDrawing, toDXF, toDWG, toJSON } from "../src/index.ts";
import { timeLimit } from "../test/time-limit.ts";

const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const root = realpathSync(mkdtempSync(join(tmpdir(), "blood mcp ")));
const cwd = join(root, "project");

function run(args, input = "") {
  const result = spawnSync(binary, args, {
    cwd,
    input,
    env: { PATH: "" },
    encoding: "utf8",
    timeout: timeLimit(60000),
    maxBuffer: 32 * 1024 * 1024,
  });

  if (result.error) throw result.error;
  assert.equal(result.status, 0, args[0] + " " + result.stderr);
  assert.equal(result.stderr, "");

  return result.stdout.trim();
}

const requests = [];

function rpc(method, params) {
  const index = requests.length;
  requests.push({ jsonrpc: "2.0", id: index % 2 === 0 ? index : "job " + index, method, params });

  return index;
}

function call(name, args) {
  return rpc("tools/call", { name, arguments: args });
}

function matches(job, expected) {
  const actual = JSON.parse(job.content[0].text);
  assert.equal(job.isError, undefined, job.content[0].text);

  if ("ms" in expected) {
    assert.ok(Number.isFinite(actual.ms) && actual.ms >= 0);
    expected.ms = actual.ms;
  }

  assert.deepEqual(actual, expected);
}

try {
  mkdirSync(cwd);
  const d = createDrawing({ units: "in" });
  d.layer("edge", { color: 2 }, () => d.rect([2, 3], 12, 5));
  d.layout("Plan A", { paper: "ANSI A" }, () => d.line([1, 2], [3, 5]));
  const model = d.build();
  const file = "Shop é.json";
  const source = toJSON(model);
  writeFileSync(join(cwd, file), source);
  writeFileSync(join(cwd, "items.dxf"), toDXF(model));
  writeFileSync(join(cwd, "items.dwg"), toDWG(model));
  const host = createDrawing({ units: "in" });
  host.xref("Items", "elsewhere.dwg", { attach: true });
  host.insert("Items", [4, 8]);
  writeFileSync(join(cwd, "host.dxf"), toDXF(host.build()));
  writeFileSync(join(cwd, "unsafe.ts"), "throw Error('should not run')");
  writeFileSync(join(root, "outside.json"), source);
  symlinkSync(root, join(cwd, "outside"));
  symlinkSync("new.dwg", join(cwd, "link.dwg"));
  mkdirSync(join(cwd, "nested"));
  writeFileSync(join(cwd, "nested", "link.json"), source);
  symlinkSync(root, join(cwd, "nested", "out"));

  const options = ["--pdf", "--compress", "--drawing-json"];
  const expected = JSON.parse(run(["render", "--brief", file, ...options]));
  const expectedPDF = readFileSync(join(cwd, expected.pdf));
  rmSync(join(cwd, "out"), { recursive: true });
  const list = rpc("tools/list", {});
  const saved = call("render", { file, images: 0, pdf: true, compress: true, drawingJson: true });
  const published = call("render", { file, images: 0, dxf: "made.dxf", dwg: "made.dwg" });
  const view = call("render", { file, images: 0, view: [0, 0, 6, 8], layout: "Plan A" });
  const fromCAD = call("render", { file: "items.dxf", images: 0, width: 1000 });
  const attached = call("render", { file: "host.dxf", images: 0, xrefs: { Items: "items.dwg" } });
  const shown = call("shows", { file: "items.dwg", near: [2, 3], within: 1 });
  const sheet = call("shows", { file: "items.dxf", sheet: "Plan A" });

  const declined = [
    ...[
      { file: "unsafe.ts" },
      { file: "-" },
      { file: "../outside.json" },
      { file: join(root, "outside.json") },
      { file: "outside/outside.json" },
      { file: "nested/link.json" },
      { file, assets: "../outside.json" },
      { file, input: "dwg" },
      { file, check: true },
      { file, reader: "external" },
      { file, xrefs: { Items: "items.dwg" } },
      { file: "host.dxf", xrefs: { Items: "../outside.dwg" } },
      { file: "host.dxf", xrefs: { Items: "unsafe.ts" } },
      { file: "host.dxf", xrefs: { "Bad=key": "items.dwg" } },
      { file, compress: true },
      { file, view: [4, 0, 2, 0] },
      { file, dxf: "../spill.dxf" },
      { file, dwg: "outside/spill.dwg" },
      { file, dwg: "made.dwg" },
      { file, timeout: 600001 },
      { file, out: "../" },
      { file, pngz: 1 },
      { file, dwg: "link.dwg" },
    ].map((args) => call("render", args)),
    call("shows", { file: "items.dxf", xrefs: { other: "../outside.dwg" } }),
    call("shows", { file: "items.dwg", within: 2 }),
    call("shows", { file: "-" }),
  ];

  const execute = call("execute", { code: "throw Error()" });
  const ping = rpc("ping", {});
  const again = call("render", { file, images: 0, pdf: true, compress: true, drawingJson: true });

  const lines = run(["mcp"], requests.map((j) => JSON.stringify(j) + "\n").join(""))
    .split("\n")
    .map((line) => JSON.parse(line));

  // Queueable calls can be overtaken by validation errors and pings.
  assert.equal(lines.length, requests.length);
  const byId = new Map(lines.map((reply) => [reply.id, reply]));
  assert.equal(byId.size, requests.length);
  const response = requests.map((job) => byId.get(job.id));

  for (const [index, reply] of response.entries()) {
    assert.equal(reply.jsonrpc, "2.0");
    assert.equal(reply.id, requests[index].id);
  }

  assert.deepEqual(
    response[list].result.tools.map((t) => t.name),
    ["render", "shows"],
  );
  assert.equal(response[execute].error.code, -32602);
  assert.ok(response[ping].result);

  for (const i of declined) {
    assert.equal(response[i].result?.isError, true, JSON.stringify([requests[i], response[i]]));
    assert.ok(response[i].result.content[0].text);
  }

  assert.ok(!existsSync(join(root, "spill.dxf")));
  assert.ok(!existsSync(join(root, "spill.dwg")));
  assert.ok(!existsSync(join(root, "link.svg")));
  assert.ok(!existsSync(join(cwd, "new.dwg")));
  assert.equal(readFileSync(join(root, "outside.json"), "utf8"), source);
  matches(response[saved].result, expected);
  matches(response[again].result, expected);
  assert.deepEqual(readFileSync(join(cwd, expected.pdf)), expectedPDF);
  const outputs = JSON.parse(response[published].result.content[0].text);
  assert.equal(outputs.success, true);
  assert.equal(readFileSync(join(cwd, outputs.dxf), "utf8"), toDXF(model));
  assert.deepEqual(readFileSync(join(cwd, outputs.dwg)), Buffer.from(toDWG(model)));
  matches(
    response[view].result,
    JSON.parse(run(["render", "--brief", file, "--view", "[0,0,6,8]", "--layout", "Plan A"])),
  );
  matches(
    response[fromCAD].result,
    JSON.parse(run(["render", "--brief", "items.dxf", "--width", "1000"])),
  );
  matches(
    response[shown].result,
    JSON.parse(run(["shows", "items.dwg", "--near", "2,3", "--within", "1"])),
  );
  matches(
    response[attached].result,
    JSON.parse(run(["render", "--brief", "host.dxf", "--xref", "Items=items.dwg"])),
  );
  matches(response[sheet].result, JSON.parse(run(["shows", "items.dxf", "--sheet", "Plan A"])));
  console.log(
    "Matched native MCP drawing, sheet, viewport and CAD queries, exports and " +
      declined.length +
      " tool refusals.",
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
