import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkDrawingRead, createDrawing, readDWG, readDXF, toDWG, toDXF } from "../src/index.ts";
import { isString } from "../src/guards.ts";
import { FIELD_PARTS } from "../src/read/fields.ts";
import { READ_FORMAT } from "../src/read/model.ts";
import { readSchema } from "./generate-read-guard.mjs";

const cli = process.argv[2];

assert.ok(cli, "usage: node blood/check-read-guard.mjs EXECUTABLE [--examples]");

let checked = 0;
const schema = readSchema();

// The guard sees the JSON contract alone. Include raw inputs for duplicate keys,
// non-representable numbers and signed zero that JSON.stringify cannot produce.
function compare(label, input, path = "-") {
  const expected = checkDrawingRead(JSON.parse(input));

  if (path !== "-") writeFileSync(path, input);

  const run = spawnSync(cli, ["check-read", path], {
    input: path === "-" ? input : undefined,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });

  if (run.error) throw run.error;
  assert.ok(run.stdout, label + " " + run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), expected, label);
  assert.equal(run.status, expected.length === 0 ? 0 : 1, label);
  checked++;

  return expected;
}

function check(label, value) {
  return compare(label, JSON.stringify(value));
}

function valid(label, value) {
  assert.deepEqual(check(label, value), [], label);
}

// Exercise every declared optional field as well as the required ones, including
// every entity kind. The actual oracle is the independent TypeScript checker.
function sample(type) {
  if (isString(type)) {
    switch (type) {
      case "string":
        return "text";
      case "number":
        return -2.5;
      case "count":
        return 42;
      case "alpha":
        return "ByBlock";
      case "boolean":
        return false;
      case "point":
        return [2, 3];
      case "point3":
        return [1, 2, 3];
      case "corners":
        return [
          [1, 1],
          [2, 3],
        ];
      case "entity":
        return { kind: "line", layer: "0", from: [0, 0], to: [3, 4] };
      default:
        assert.fail(type);
    }
  }

  if ("fields" in type) return record(type.fields);

  if ("oneOf" in type) return type.oneOf[0];

  if ("either" in type) return record(type.either[0]);

  if ("map" in type) return { first: sample(type.map) };

  if ("list" in type) return [sample(type.list)];

  return sample(type.orNull ?? type.or);
}

function record(fields) {
  return Object.fromEntries(
    Object.entries(fields).map(([name, type]) => [name.replace(/\?$/, ""), sample(type)]),
  );
}

const complete = {
  ...record(schema.root),
  format: READ_FORMAT,
  sha256: "0123456789abcdef".repeat(4),
};

const entities = Object.values(schema.entities).map(record);
const model = (...items) => ({ ...complete, model: { ...complete.model, entities: items } });
const entity = (kind) => record(schema.entities[kind]);

valid("all declared fields", model(...entities));

for (const item of entities) {
  const keys = Object.keys(item).filter((key) => key !== "kind");

  for (let i = 0; i < keys.length; i += schema.limit) {
    const changed = Object.fromEntries(keys.slice(i, i + schema.limit).map((key) => [key, null]));
    const errors = check(item.kind + " invalid fields " + i, model({ ...item, ...changed }));
    assert.equal(errors.length, Object.keys(changed).length);
  }
}

for (const value of [null, true, 3, "x", [], {}, { format: "1", encoding: 1 }]) {
  check("not a read", value);
}

for (const value of [0, -1, 0.1, 1e25, 1e-9]) {
  check("version " + value, { ...complete, format: value, sha256: "ABCDEF".repeat(10) });
}

const raw = JSON.stringify(complete);

compare("negative zero", raw.replace('"format":1', '"format":-0'));

compare("infinite number", raw.replace('"format":1', '"format":1e400'));

compare("last value wins", '{"format":false,' + raw.slice(1));

compare("last type wins", raw.slice(0, -1) + ',"format":false}');

compare("duplicate extra keys", raw.slice(0, -1) + ',"x":true,"3":null,"x":1,"1":false}');

check(
  "unknown entity kinds",
  model(
    ...[undefined, "bad", "__proto__", "constructor", null, [], {}, 1, false].map((kind) => ({
      kind,
    })),
    false,
    [],
  ),
);

check("integer range", {
  ...complete,
  bytes: -1,
  otherFields: { negative: -1, fraction: 1.25, tooBig: 2 ** 53, largest: Number.MAX_SAFE_INTEGER },
});

check(
  "alpha",
  model(
    ...[0, 255, 256, -1, 2.5, "ByLayer", "ByBlock", null].map((alpha) => ({
      ...entity("line"),
      alpha,
    })),
  ),
);

check("escaped and clipped keys", {
  ...complete,
  otherFields: { ['é\n"\\'.repeat(32)]: false, ["😀".repeat(35)]: true, ["a".repeat(81)]: null },
  ["b".repeat(100)]: 1,
  constructor: null,
  ["__proto__"]: true,
});

assert.equal(
  check("capped errors", { ...complete, blocks: Array(100).fill(false) }).length,
  schema.limit,
);

check(
  "bad points",
  model(
    {
      ...entity("ole-frame"),
      corners: [
        [1, 2, 3],
        ["x", 1],
      ],
    },
    { ...entity("ole-frame"), corners: [[]] },
  ),
);

const reversed = Array.from({ length: 64 }, (_, i) => '"' + (64 - i) + '":false').join(",");

assert.equal(
  compare(
    "bounded unknown field ordering",
    raw.slice(0, -1) + ',"z":true,' + reversed + ',"2":false}',
  ).length,
  schema.limit,
);

compare(
  "map key order and duplicates",
  raw.replace(
    '"otherFields":{"first":42}',
    '"otherFields":{"z":true,' + reversed + ',"2":42,"1":false}',
  ),
);

const nested = { ...complete, header: { extra: {} } };

for (let i = 0; i < 32; i++) nested.header.extra = { deep: nested.header.extra };

check("unknown data is not walked", nested);

valid("alternate linetype mark", {
  ...complete,
  linetypes: [
    {
      name: "DASH",
      pattern: [1, -1],
      complex: true,
      marks: [{ after: 1, glyph: 3, file: "symbol.shx", scale: 1 }],
    },
  ],
});

check("alternate mark diagnostics", {
  ...complete,
  linetypes: [{ ...complete.linetypes[0], marks: [{}, null] }],
});

check("mixed enum", { ...complete, underlayFrame: "false" });

valid("string enum", { ...complete, underlayFrame: "screen" });

check("map and list", {
  ...complete,
  header: [],
  fields: {},
  otherFields: [],
  edits: [{ name: 3, additions: [{}, null] }],
});

const text = entity("mtext");

const parts = (n) => ({
  ...text,
  fieldText: { template: "", parts: Array(n).fill(text.fieldText.parts[0]) },
});

valid("maximum field parts", model(parts(FIELD_PARTS), { ...text, fieldText: "not kept" }));

check("too many field parts", model(parts(FIELD_PARTS + 1)));

valid("alternate columns", model({ ...text, columns: { heights: [1, 2] } }));

check(
  "failed alternatives",
  model({ ...text, columns: { height: 1, heights: [2] }, fieldText: "bad" }),
);

const leader = entity("multileader");
const root = (shaftColors) => ({ ...leader, roots: [{ ...leader.roots[0], shaftColors }] });

valid("nullable color", model(root([null])));

check("parallel lists", model(root([false, null]), root([])));

const body = entity("body");

const ellipse = {
  kind: "ellipse",
  center: [0, 0, 0],
  normal: [0, 0, 1],
  majorAxis: [1, 0, 0],
  ratio: 1,
};

const spline = { kind: "spline", degree: 3, knots: [0, 1], controlPoints: [[0, 1, 2]] };

valid("alternate edges", model({ ...body, edges: [ellipse, spline] }));

check(
  "edge failure rolls back candidate errors",
  model({
    ...body,
    edges: [
      { ...spline, controlPoints: Array(25).fill(null) },
      ellipse,
      { ...ellipse, normal: [0, 0] },
    ],
  }),
);

async function reads(label, drawing, dwg = true) {
  const dxf = toDXF(drawing);
  const binary = dwg ? toDWG(drawing) : undefined;

  for (const geometry of [false, true]) {
    valid(label + " DXF geometry=" + geometry, await readDXF(dxf, { geometry }));

    if (binary) valid(label + " DWG geometry=" + geometry, await readDWG(binary, { geometry }));
  }
}

for (const dxf of ["R12", "R2018"]) {
  const draft = createDrawing({ dxf });
  draft.line([0, 0], [4, 5]);
  draft.circle([2, 3], 1);
  draft.text([1, 2], "Café Ø 微");
  await reads(dxf, draft.build(), dxf === "R2018");
}

const temp = mkdtempSync(join(tmpdir(), "tsdraft-read-guard-"));

try {
  const file = join(temp, "read.json");
  const workshop = readFileSync(new URL("../test/workshop.dwg", import.meta.url));

  for (const geometry of [false, true]) {
    const read = await readDWG(workshop, { geometry });
    assert.deepEqual(compare("workshop file", JSON.stringify(read), file), []);
    check("corrupt layer records", { ...read, layers: [{ name: 5 }, null, ...read.layers] });
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}

if (process.argv.includes("--examples")) {
  for (const name of ["site-plan", "outdoor-kitchen", "shower/shower", "plan-set/set"]) {
    const { default: drawing } = await import("../examples/" + name + ".ts");
    await reads(name, drawing);
  }
}

console.log("DrawingRead guard matched the reference for " + checked + " inputs.");
