// End-to-end PNG selection and image attachments. Run after install-resvg.sh.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { brief } from "../cli/src/brief.ts";
import { PNG_SKIPPED } from "../cli/src/brief-constants.ts";
import { renderResult } from "../cli/src/brief-mcp.ts";
import { createDrawing, toJSON } from "../src/index.ts";
import { timeLimit } from "../test/time-limit.ts";

const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const cwd = realpathSync(mkdtempSync(join(tmpdir(), "blood png ")));
const name = "Shop.json";
const args = ["render", name, "--width", "288"];

function run(argv, input = "", program = binary) {
  const child = spawnSync(program, argv, {
    cwd,
    input,
    encoding: "utf8",
    env: { PATH: "" },
    maxBuffer: 32 * 1024 * 1024,
    timeout: timeLimit(60000),
  });

  if (child.error) throw child.error;
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stderr, "");

  return JSON.parse(child.stdout);
}

function read(path) {
  return {
    type: "image",
    mimeType: "image/png",
    data: readFileSync(join(cwd, path)).toString("base64"),
  };
}

function send(fields) {
  const params = { name: "render", arguments: { file: name, width: 288, ...fields } };

  const reply = run(
    ["mcp"],
    JSON.stringify({ jsonrpc: "2.0", id: 27, method: "tools/call", params }) + "\n",
  );

  assert.equal(reply.id, 27);
  assert.equal(reply.error, undefined);

  return reply.result;
}

function png(picture) {
  const buffer = readFileSync(picture.png);
  assert.deepEqual([...buffer.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.deepEqual(picture.pngSize, {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  });
  assert.equal(picture.pngSize.width, 288);
  assert.equal(picture.pngError, null);
}

try {
  const d = createDrawing({ units: "in" });
  d.layer("EDGE", { color: 3 }, () => d.rect([0, 0], 8, 5));
  d.layout("Reserved", { paper: "ANSI A" }, () => {});
  d.layout("Plan A", { paper: "ANSI A" }, () => d.line([1, 2], [3, 5]));
  d.layout("Détail", { paper: "ANSI B" }, () => d.circle([3, 4], 0.5));
  writeFileSync(join(cwd, name), toJSON(d.build()));

  const none = run([...args, "--pngs", "0"]);
  assert.equal(none.outputs.pngError, PNG_SKIPPED);
  assert.equal(none.outputs.layouts[1].pngError, PNG_SKIPPED);
  assert.equal(readdirSync(join(cwd, "out")).filter((x) => x.endsWith(".png")).length, 0);
  const one = run([...args, "--pngs", "1"]);
  assert.equal(one.outputs.png, null);
  const [blank, first, next] = one.outputs.layouts;
  assert.equal(blank.png, null);
  assert.equal(next.png, null);
  png(first);
  assert.ok(first.coverage);
  assert.equal(first.name, "Plan A");
  assert.ok(one.timings.png > 0);

  const two = run([...args, "--pngs", "2", "--pdf", "--compress"]);
  const firstTwo = brief(two, 0, cwd);
  const result = send({ pdf: true, compress: true });
  const made = JSON.parse(result.content[0].text);
  assert.ok(made.ms >= 0);
  firstTwo.ms = made.ms;
  const expected = renderResult(firstTwo, 0, 2, read);
  assert.deepEqual(JSON.parse(expected.content[0].text), made);
  assert.deepEqual(result.content.slice(1), expected.content.slice(1));
  assert.equal(result.content.length, 3);
  assert.equal(made.pictures[0].attached, true);
  assert.equal(made.pictures[1].attached, true);
  assert.equal(made.pictures[2].attached, undefined);
  assert.equal(made.pictures[3].attached, undefined);

  const three = run([...args, "--pngs", "3"]);
  png(three.outputs);
  assert.equal(three.outputs.coverage, undefined);
  assert.equal(three.outputs.layouts[0].png, null);
  const all = run([...args, "--pngs", "4"]);

  for (const sheet of all.outputs.layouts) {
    png(sheet);
    assert.ok(sheet.coverage);
  }

  const view = send({ images: 1, view: [0, 0, 4, 5], layout: "Plan A" });
  assert.equal(view.content.length, 2);
  assert.equal(view.content[1].data, read("out/Shop.view.png").data);
  assert.equal(send({ images: 0 }).content.length, 1);
  assert.equal(send({ images: 9 }).isError, true);

  // An installation without the optional files can always produce SVGs.
  const bare = join(cwd, "without-optional-renderer");
  copyFileSync(binary, bare);
  const missing = run([...args, "--pngs", "2", "--out", "elsewhere"], "", bare);
  assert.equal(missing.ok, true);
  assert.ok(existsSync(missing.outputs.svg));
  assert.ok(existsSync(missing.outputs.layouts[1].svg));
  assert.equal(missing.outputs.layouts[1].png, null);
  assert.match(missing.outputs.layouts[1].pngError, /No PNG/);
  assert.equal(missing.diagnostics.filter((item) => item.rule === "png-failed").length, 1);
  assert.equal(brief(missing, 0, cwd).success, false);
  console.log(
    "Matched standalone PNG selection, coverage, viewport, missing renderer and MCP image attachments.",
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
