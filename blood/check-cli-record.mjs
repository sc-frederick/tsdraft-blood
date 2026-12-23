// Run after the TypeScript package build. The actual writer creates the
// reference record, while the planner sees only names and observed hashes.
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
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { findReaders } from "../cli/src/readers.ts";
import { readRecord, writeEdits } from "../cli/src/write.ts";
import { createDrawing, toDXF } from "../src/index.ts";
import { timeLimit } from "../test/time-limit.ts";

const binary = resolve(process.argv[2] ?? "dist/tsdraft-record-check");
const root = realpathSync(mkdtempSync(join(tmpdir(), "tsdraft record # ")));
const out = join(root, "out");
const file = join(out, ".tsdraft-write.json");
const sheet = join(root, "plan.dxf");
const source = relative(out, sheet);
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const sha256 = digest("existing");
const newer = digest("next");
const copy = { "plan.dxf": { sha256: newer, source } };
const pic = { sha256, sheet: source };
const papers = { copies: {}, pictures: { "a.png": pic } };
const here = (name) => join(out, name);
const observed = (name, hash) => ({ path: here(name), sha256: hash });
const held = observed("plan.dxf", sha256);
const absent = observed("plan.dxf", null);
const timeout = timeLimit(30000);

function plan({ old = null, fresh = { copies: {} }, sheets = [], files = [], raw }, reason) {
  const input = JSON.stringify({
    out,
    old: raw ?? (old && JSON.stringify(old)),
    fresh: JSON.stringify(fresh),
    sheets,
    files,
  });

  const result = spawnSync(binary, [], {
    input,
    encoding: "utf8",
    timeout,
    maxBuffer: 16 * 1024 * 1024,
  });

  if (result.error) throw result.error;

  if (reason) {
    assert.equal(result.status, 1, result.stderr || result.stdout);
    assert.match(result.stderr, reason);

    return;
  }

  assert.equal(result.status, 0, result.stderr);

  return JSON.parse(result.stdout);
}

function boundaries() {
  const fresh = { copies: copy };
  const old = { copies: { "plan.dxf": sha256 } };
  const files = [held];
  assert.deepEqual(JSON.parse(plan({ old, fresh, files }).text), fresh);
  assert.deepEqual(JSON.parse(plan({ fresh, files: [absent] }).text), fresh);
  plan({ fresh, files }, /a file a write did not make/);
  plan({ fresh, old, files: [observed("plan.dxf", newer)] }, /changed since/);
  plan(
    { fresh, old: { copies: { "plan.dxf": { sha256, source: "../other.dxf" } } }, files },
    /another source/,
  );
  plan({ fresh, old, files: [] }, /no safe file/);
  plan({ fresh, old, files: [{ path: held.path }] }, /explicit observations/);
  plan({ fresh, files: [absent, observed("PLAN.dxf", sha256)] }, /unique absolute/);
  plan({ fresh, files: [{ path: out + "/./plan.dxf", sha256: null }] }, /unique absolute/);
  plan({ fresh: old, files: [absent] }, /no record/);
  plan({ fresh, files: [absent, held] }, /unique absolute/);
  plan({ fresh, files: [observed("plan.dxf", "A".repeat(64))] }, /SHA-256/);
  plan({ fresh, files: [absent], sheets: [absent.path] }, /a file of the job/);
  plan(
    { fresh: { copies: { "plan.dxf": { sha256, source: "plan.dxf" } } }, files: [absent] },
    /a file of the job/,
  );
  plan({ fresh, old: { copies: { "PLAN.DXF": sha256 } }, files: [absent] }, /Conflicting/);
  plan({ fresh, old: { copies: { "PLAN.DXF/file": sha256 } }, files: [absent] }, /Conflicting/);
  plan(
    { fresh, old: { copies: { "folder/../plan.dxf": sha256 } }, files },
    /a file a write did not make/,
  );

  for (const key of [
    "",
    ".",
    "..",
    "./a",
    "../plan.dxf",
    sheet,
    "dir/../plan.dxf",
    "sub//file",
    "a\\b",
    "bad\0name",
    ".tsdraft-write.json",
    ".TSDRAFT-WRITE.JSON/x",
  ]) {
    const copies = { [key]: { sha256, source } };
    plan({ fresh: { copies } }, /Invalid output/);
    assert.deepEqual(JSON.parse(plan({ old: { copies } }).text), { copies: {} });
  }

  for (const raw of [
    "",
    "{",
    "null",
    "[]",
    "{}",
    '{"copies":{},"copies":{}}',
    '{"copies":{"a":"' + sha256 + '","\\u0061":"' + sha256 + '"}}',
    '{"copies":{},"extra":true}',
    '{"copies":{"a":{"sha256":"' + sha256 + '","source":"s","extra":true}}}',
    '{"copies":{},"pictures":{"a.png":{"sha256":"' + sha256 + '","sheet":1}}}',
    ...["", "a".repeat(63), "a".repeat(65), "A".repeat(64), "g".repeat(64)].map((hash) =>
      JSON.stringify({ copies: { a: hash } }),
    ),
  ])
    plan({ raw }, /no record/);

  const unsafe = {
    copies: {},
    pictures: {
      "a.png": pic,
      "sub/b.pdf": pic,
      "changed.png": pic,
      "gone.pdf": pic,
      "unrelated.txt": pic,
    },
  };

  const swept = plan({
    old: unsafe,
    sheets: [sheet],
    files: [
      observed("changed.png", newer),
      observed("gone.pdf", null),
      observed("unrelated.txt", sha256),
    ],
  });

  assert.deepEqual(swept.remove, []);
  assert.deepEqual(JSON.parse(swept.text), { copies: {} });
  assert.deepEqual(
    plan({ old: papers, sheets: [sheet], files: [observed("a.png", sha256)] }).remove,
    [here("a.png")],
  );
  const oldSheet = join(root, "retired.dxf");
  const prior = { copies: {}, pictures: { "a.png": { sha256, sheet: oldSheet } } };
  const previous = { sha256, sheet: relative(out, oldSheet) };
  const pair = { copies: {}, pictures: { "a.png": previous, "a.pdf": previous } };
  const reuse = { old: pair, fresh: papers, sheets: [sheet], files: [observed("a.png", null)] };
  plan(reuse, /another sheet/);
  plan({ ...reuse, files: [...reuse.files, observed("a.pdf", sha256)] }, /another sheet/);
  assert.deepEqual(
    JSON.parse(plan({ ...reuse, files: [...reuse.files, observed("a.pdf", null)] }).text),
    papers,
  );
  // An unrelated source recorded inside the output tree is never a stale picture.
  const protectedPath = { ...papers, copies: { "drawing.dxf": { sha256, source: "a.png" } } };
  assert.deepEqual(
    plan({ old: protectedPath, sheets: [sheet], files: [observed("a.png", sha256)] }).remove,
    [],
  );

  const offline = {
    old: prior,
    fresh: papers,
    sheets: [sheet],
    files: [observed("a.png", sha256)],
  };

  plan(offline, /another sheet/);
  offline.files.push({ path: oldSheet, sha256: null });
  assert.deepEqual(JSON.parse(plan(offline).text), papers);
  plan(
    {
      ...offline,
      old: { copies: {}, pictures: { "a.png": { sha256, sheet: relative(out, oldSheet) } } },
    },
    /another sheet/,
  );
  plan(
    { old: papers, fresh: papers, sheets: [sheet], files: [observed("a.png", newer)] },
    /changed since/,
  );
}

async function writer() {
  mkdirSync(out);
  const d = createDrawing({ units: "in" });
  d.line([1, 1], [5, 1]);
  d.layout("Proof", { paper: "ANSI A" }, (s) =>
    s.viewport([1, 1], 8, 6, { center: [4, 3], ratio: 1 }),
  );
  writeFileSync(sheet, toDXF(d.build()));
  const header = { name: "Rev", file: "plan.dxf", sha256: digest(readFileSync(sheet)), sheets: [] };
  const edit = join(root, "rev.edit.ts");
  writeFileSync(join(root, "package.json"), '{"type":"module"}');
  const library = new URL("../src/index.ts", import.meta.url).href;
  writeFileSync(
    edit,
    `import {editDrawing} from ${JSON.stringify(library)};
export default editDrawing(${JSON.stringify(header)}, (e,r) => {
  e.move([r.model.entities.find(item=>item.kind==="line").handle],{by:[0,1]});
});`,
  );

  const old = {
    copies: {
      "plan.dxf": sha256,
      ["__proto__"]: sha256,
      "other/測量🌏.dwg": sha256,
      "other.dwg": { sha256, source: "../else.dwg" },
    },
    pictures: {
      "prior.png": pic,
      "changed.pdf": pic,
      "offline.png": { sha256, sheet: "../offline.dxf" },
      "legacy.pdf": { sha256, sheet: join(root, "other.dxf") },
      "../escape.png": pic,
    },
  };

  writeFileSync(file, JSON.stringify(old));

  for (const key of ["plan.dxf", "prior.png", "offline.png", "legacy.pdf"])
    writeFileSync(here(key), "existing");
  writeFileSync(here("changed.pdf"), "next");
  const before = readRecord(out);
  assert.equal(before.copies.get("plan.dxf"), sha256);
  assert.equal(before.pictures.get("legacy.pdf").legacy, true);
  assert.equal(before.pictures.has("../escape.png"), false);

  const files = [
    held,
    observed("prior.png", sha256),
    observed("changed.pdf", newer),
    observed("offline.png", sha256),
    observed("legacy.pdf", sha256),
  ];

  const readers = findReaders({ cwd: root, inputs: [edit] });

  const result = await writeEdits([edit], {
    readers,
    cwd: root,
    root,
    out,
    limits: { timeoutMs: timeout },
  });

  const done = result.files[0];
  assert.equal(done.written, true, JSON.stringify(done));
  assert.equal(existsSync(here("prior.png")), false);
  assert.equal(readFileSync(here("changed.pdf"), "utf8"), "next");
  const pictures = {};
  const [proof] = done.checks.at(-1).sheets;

  for (const path of [proof.png, proof.pdf]) {
    files.push({ path, sha256: null });
    pictures[relative(out, path)] = { sha256: digest(readFileSync(path)), sheet };
  }

  const fresh = {
    copies: { "plan.dxf": { sha256: digest(readFileSync(held.path)), source } },
    pictures,
  };

  const actual = plan({ old, fresh, sheets: [sheet], files });
  assert.deepEqual(actual.remove, [here("prior.png")]);
  assert.equal(actual.text, readFileSync(file, "utf8"));
  assert.deepEqual(plan({ raw: actual.text }), { text: actual.text, remove: [] });
}

try {
  process.env.XDG_CACHE_HOME = join(root, "cache");
  boundaries();
  await writer();
  console.log("Write record planning matches the npm writer.");
} finally {
  rmSync(root, { recursive: true, force: true });
}
