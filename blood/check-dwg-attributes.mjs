// Attributes that lean, stretch and mirror, against TypeScript byte for byte: definitions of
// every alignment, style and angle, with inserts that set some of them, in blocks and on sheets.
//
//   node check-dwg-attributes.mjs [dist/tsdraft-blood] [drawings]
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { lintDWG, toDWG } from "../src/index.ts";

const command = resolve(process.argv[2] ?? "dist/tsdraft-blood");
const count = Number(process.argv[3] ?? 60);
let seed = 5;

function random(n) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;

  return (seed >>> 8) % n;
}

const pick = (values) => values[random(values.length)];
const some = (n, make) => Array.from({ length: 1 + random(n) }, (_, i) => make(i));
const angle = () => pick([0, 0, 90, 45, -30, 359.9999999, 12.345678, 180, 271.5]);
const place = () => [(random(4000) - 2000) / 7, (random(4000) - 2000) / 9];
const values = ["A-101", "", 'Ø 3/4"', "a longer value", "é ½", "10'-6\"", "v"];

// Values that only some attributes take, or none, so a few drawings are refused.
const odd = ["é 中", " v ", "%%c3 %%uv", "\u{1F6BF}"];
const text = () => pick(random(40) === 0 ? odd : values);

const styles = [
  { name: "LEAN", font: "romans.shx", obliqueAngle: 12.5, widthFactor: 0.85 },
  { name: "WIDE", font: "Arial", widthFactor: 1.3 },
  { name: "BACK", font: "txt.shx", obliqueAngle: -20 },
];

const definition = (i) => ({
  tag: `T${i}`,
  layer: pick(["0", "NOTES"]),
  at: place(),
  height: pick([1, 0.09375, 2.5]),
  rotation: angle(),
  prompt: "",
  value: text(),
  ...pick([{}, { style: pick(["LEAN", "WIDE", "BACK"]) }]),
  ...pick([{}, { align: pick(["center", "right"]) }]),
  ...pick([{}, { valign: pick(["bottom", "middle", "top"]) }]),
  ...pick([{}, {}, { kind: "paragraph", width: pick([1.5, 6, 20]), value: "ONE two\\PTHREE" }]),
});

const sizes = () =>
  pick([{}, { scale: [2, 2] }, { scale: [-1, 1] }, { scale: [0.7, -1.9] }, { scale: [-3, -3] }]);

const insert = (block, n) => ({
  kind: "insert",
  layer: pick(["0", "NOTES"]),
  block,
  at: place(),
  ...pick([{}, { rotation: angle() }]),
  ...sizes(),
  ...pick([{}, { attributes: Object.fromEntries(some(n, () => [`T${random(n)}`, text()])) }]),
});

function compare(drawing, label) {
  const model = JSON.parse(JSON.stringify(drawing));
  const errors = lintDWG(model).filter(({ severity }) => severity === "error");

  const run = spawnSync(command, ["write-dwg", "-"], {
    input: JSON.stringify(model),
    maxBuffer: 2 ** 26,
  });

  assert.equal(
    run.status,
    errors.length === 0 ? 0 : 1,
    `drawing ${label}: ${run.stderr} ${errors[0]?.message}`,
  );

  if (errors.length > 0) return false;
  assert.ok(run.stdout.equals(Buffer.from(toDWG(model))), `drawing ${label}`);

  return true;
}

// Mix ordinary paragraphs with both kinds of attribute in blocks inserted zero,
// one and several times. Even an unused block's paragraphs must be checked.
const line = { kind: "line", layer: "0", from: [0, 0], to: [3, 1] };
const basic = { tag: "A", layer: "0", at: [0, 0], height: 1, rotation: 0, prompt: "", value: "" };

const mixed = {
  format: 0,
  dxf: "R2018",
  units: "ft",
  layers: [{ name: "0", color: 7 }],
  blocks: ["UNUSED", "ONCE", "REPEATED"].map((name, i) => ({
    name,
    entities: [line],
    attributes: [
      basic,
      { ...basic, tag: "B", kind: "paragraph", at: [1, 2], width: i + 2, value: name + "\\Ptwo" },
      { ...basic, tag: "C", value: name, rotation: 45 },
    ],
  })),
  entities: [
    { kind: "paragraph", at: [0, 8], layer: "0", height: 1, rotation: 0, value: "Ordinary" },
    { kind: "insert", block: "ONCE", at: [1, 0], layer: "0", attributes: { C: "override" } },
    { kind: "insert", block: "REPEATED", at: [2, 0], layer: "0" },
    { kind: "insert", block: "REPEATED", at: [3, 0], layer: "0", attributes: { B: "" } },
  ],
};

assert.ok(compare(mixed, "mixed uses"));

mixed.blocks[0].attributes[1].value = "{unclosed";

assert.ok(!compare(mixed, "invalid paragraph in unused block"));

let written = 0;

for (let i = 0; i < count; i++) {
  const attributes = some(12, definition);
  const place = (n) => some(n, () => insert("P", attributes.length));

  const drawing = {
    format: 0,
    dxf: "R2018",
    units: "ft",
    layers: [
      { name: "0", color: 7 },
      { name: "NOTES", color: 2 },
    ],
    textStyles: styles,
    blocks: [
      { name: "P", ...pick([{}, { base: [1.5, -2.25] }]), entities: [line], attributes },
      { name: "HOLDER", entities: place(3) },
    ],
    entities: [...place(6), { ...insert("HOLDER", 1), attributes: undefined }],
    layouts: [{ name: "One", paper: "ANSI B", entities: place(2), viewports: [] }],
  };

  if (compare(drawing, i)) written++;
}

assert.ok(written > count / 2, `only ${written} drawings passed the checks`);

console.log(
  `Checked the attributes of ${written} DWG files, and ${count - written} drawings with problems.`,
);
