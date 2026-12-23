// Exercise the public Blood example outside the tsdraft namespace.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  BUILT_IN_STANDARD,
  checkIntent,
  createDrawing,
  defineStandard,
  inspectDimensions,
  inspectText,
  lint,
  readDXF,
  toDXF,
} from "../src/index.ts";

const binary = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/model-review"));
let checks = 0;

function run(drawing, args, expected) {
  const result = spawnSync(binary, args, { encoding: "utf8", input: JSON.stringify(drawing) });

  if (result.error) throw result.error;
  const label = args[0] + " #" + (checks + 1);
  assert.equal(result.signal, null, label);

  if (expected === undefined) {
    assert.equal(result.status, 1, label);
    assert.equal(result.stdout, "", label);
    assert.ok(result.stderr, label);
  } else {
    assert.equal(result.status, 0, label + ": " + result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), JSON.parse(JSON.stringify(expected)), label);
  }

  checks++;
}

const model = (builder) => JSON.parse(JSON.stringify(builder.build()));
const draft = createDrawing();

draft.layer("C-ANNO-DIMS", { color: 8, lineweight: 0.18 }, () => {
  draft.line([0, 0], [4, 3], { id: "span" });
});

const plan = model(draft);

for (const discipline of [undefined, "C", "unknown"]) {
  const args = discipline ? ["standard", discipline] : ["standard"];
  run(plan, args, lint(plan, { standard: BUILT_IN_STANDARD, discipline }));
}

run(
  plan,
  ["r12-standard", "C"],
  lint(plan, { standard: BUILT_IN_STANDARD, discipline: "C", version: "R12" }),
);

const specification = {
  id: "office",
  version: "1",
  extends: "tsdraft/standard.json",
  minTextHeight: 0.08,
  sheetFiles: "sheet-per-file",
  layers: {
    "C-ANNO-DIMS": {
      color: 8,
      linetype: "Continuous",
      pen: "fine",
      byDiscipline: { C: { color: 1 } },
    },
  },
};

const office = defineStandard(specification);
const authored = createDrawing({ standard: office });

authored.line([0, 0], [4, 3]);

run(specification, ["author"], lint(model(authored), { standard: office }));

run(
  plan,
  ["resolved", JSON.stringify(office), "C"],
  lint(plan, { standard: office, discipline: "C" }),
);

run(plan, ["resolved", JSON.stringify(office)], lint(plan, { standard: office }));

run(plan, ["resolved", JSON.stringify({ ...office, hash: "0".repeat(64) })]);

const legacy = createDrawing({ dxf: "R12" });

legacy.line([0, 0], [4, 3]);

const old = model(legacy);

run(old, ["r2018"], lint(old, { version: "R2018" }));

const site = createDrawing();

site.polyline(
  [
    [0, 0],
    [20, 0],
    [20, 20],
    [0, 20],
  ],
  true,
  { id: "Lot" },
);

site.polyline(
  [
    [3, 2],
    [9, 2],
    [9, 10],
    [3, 10],
  ],
  true,
  { id: "Shop" },
);

site.polyline(
  [
    [16, 4],
    [21, 4],
    [21, 12],
    [16, 12],
  ],
  true,
  { id: "Shed" },
);

const parcel = model(site);

for (const [id, ...values] of [
  ["Shop", 1],
  ["shop", 4],
  ["Shop", 2.25, 1, 1, 5],
  ["Shed", 0],
  ["Missing", 1],
  ["Shop", -1],
  ["Shop", 1, 2],
]) {
  const distance = values.length === 1 ? values[0] : values;
  const rule = { property: "LOT", footprints: [id], distance };
  run(
    parcel,
    ["setback", "LOT", id, ...values.map(String)],
    checkIntent(parcel, { setbacks: [rule] }),
  );
}

const settings = {
  scale: { ratio: 1, units: "in" },
  checkTextSize: true,
  checkLeaderTips: true,
  leaderLayers: ["LEADS"],
};

const drawing = createDrawing();

drawing.text([0, 0], "small", { id: "Note", height: 0.05 });

drawing.text([0, 0], "label", { id: "Label", height: 0.1 });

drawing.layer("LEADS", { color: 1 }, () => drawing.line([0.1, 0], [0.2, 0.2]));

drawing.dimensionStyle({
  name: "D",
  textHeight: 0.125,
  arrowSize: 0.1,
  extensionOffset: 0.04,
  extensionBeyond: 0.08,
  textGap: 0.04,
  precision: 3,
});

drawing.linearDimension([0, 0], [12, 0], [0, -1], { style: "D", id: "Run" });

const notes = model(drawing);

run(notes, ["text"], inspectText(notes, settings));

run(notes, ["dimensions"], inspectDimensions(notes));

drawing.xref("BASE", "base.dwg");

drawing.insert("BASE", [12, 0]);

const attached = model(drawing);

run(attached, ["dimensions"], inspectDimensions(attached));

const detail = createDrawing();

detail.line([-12, 0], [0, 0]);

detail.text([-12, 0], "external", { height: 0.1 });

const base = model(detail);

for (const [op, expected] of [
  ["text", inspectText(attached, { ...settings, xrefs: { BASE: base } })],
  ["dimensions", inspectDimensions(attached, { xrefs: { BASE: base } })],
]) {
  run(attached, [op, JSON.stringify(base)], expected);
}

detail.xref("Inner", "inner.dwg", { attach: false });

detail.insert("Inner", [0, 0]);

const overlay = model(detail);
const refs = { BASE: { drawing: overlay, xrefs: { Inner: base } } };
const issues = lint(attached, { xrefs: refs });

assert.ok(issues.some((issue) => issue.rule === "xref"));

run(attached, ["references", JSON.stringify(overlay), JSON.stringify(base)], issues);

const tmp = mkdtempSync(join(tmpdir(), "tsdraft-review-"));

try {
  const path = join(tmp, "over.dxf");
  const bg = createDrawing();
  bg.text([0, 0], "overlap", { height: 0.175 });
  bg.layer("SKIP", { color: 3 }, () => bg.text([0, 0], "hidden", { height: 0.15 }));
  const bytes = Buffer.from(toDXF(model(bg)));
  writeFileSync(path, bytes);
  const over = { read: await readDXF(bytes, { geometry: true }), skipLayers: ["SKIP"] };
  const warnings = inspectText(notes, { ...settings, over });
  assert.ok(warnings.some((w) => w.overHandle));
  run(notes, ["over", path], warnings);

  const pipe = join(tmp, "pipe.shx");

  const pipes = {
    format: 0,
    units: "in",
    dxf: "R2018",
    entities: [],
    layers: [{ name: "0", color: 7, linetype: "Water" }],
    linetypes: [
      {
        name: "Water",
        description: "",
        pattern: [1, -1],
        marks: [{ after: 0, glyph: 22, file: "PIPE.shx", scale: 1 }],
      },
    ],
    layouts: [
      {
        name: "A",
        paper: "ANSI A",
        viewports: [],
        entities: [],
        links: [{ at: [0, 0, 2, 1], layout: "other", view: [0, 0, 100, 100] }],
      },
    ],
  };

  // One synthetic glyph with a displacement and end code.
  const good = new Uint8Array([
    ...new TextEncoder().encode("Test-86 shapes 1.0\r\n\x1a"),
    22,
    0,
    22,
    0,
    1,
    0,
    22,
    0,
    4,
    0,
    65,
    0,
    0x10,
    0,
  ]);

  for (const [name, data] of [
    ["OTHER", good],
    ["B", good.slice(0, 12)],
  ]) {
    writeFileSync(pipe, data);
    run(pipes, ["context", name, pipe], lint(pipes, { sheets: [name], shx: { "PIPE.shx": data } }));
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log(`Model review passed ${checks} differential checks`);
