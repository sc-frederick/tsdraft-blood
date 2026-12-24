// Every call that takes or returns JSON text must give the answer of its plain version in
// TypeScript. A fixed seed picks the drawings, texts and edits, so each run compares the same ones.
//
//   node --experimental-ffi check-json.mjs [seed] [drawings]
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import * as ts from "../src/index.ts";
import { rowPlan } from "../src/edit/schedule.ts";
import { nativeEngine } from "./native.mjs";

const [seed = 1, drawings = 40] = process.argv.slice(2).map(Number);
const engine = nativeEngine();
const parse = JSON.parse;
const counts = {};
const misses = [];

// Mulberry32.
let state = seed;

function random() {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;

  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const pick = (list) => list[Math.floor(random() * list.length)];

async function answer(run) {
  try {
    const value = await run();

    return { value: ArrayBuffer.isView(value) ? Buffer.from(value) : value };
  } catch ({ name, message, diagnostics }) {
    return { error: { name, message, diagnostics } };
  }
}

async function same(name, label, saved, plain, refusal) {
  counts[name] = (counts[name] ?? 0) + 1;
  const [actual, expected] = [await answer(saved), await answer(plain)];

  if (isDeepStrictEqual(actual, expected)) return;

  if (refusal && isDeepStrictEqual(actual, refusal)) return;
  misses.push(name + ": " + label);

  if (misses.length > 3) return;

  try {
    assert.deepStrictEqual(actual, expected);
  } catch (error) {
    console.error(name, label, error.message.slice(0, 900));
  }
}

// A builder draws these.
const drawn = [
  "NOTE",
  "ДX",
  "%%X",
  "%%c5",
  " EDGE",
  "EDGE\u00a0",
  "\u3000",
  "∅ 5",
  "\\U+0416",
  "e\u0301",
  "x".repeat(300),
];

// It refuses a tab and an emoji, which JSON text can hold all the same.
const texts = [...drawn, "a\tb", "😊"];

const aligns = ["left", "center", "right", "middle"];

function sample() {
  const d = ts.createDrawing({ units: pick(["in", "ft", "mm"]) });
  d.textStyle({ name: "BODY", font: pick(["romans.shx", "Arial"]) });
  d.leaderStyle({ name: "N", textHeight: 0.1, arrowSize: 0.05, landing: 0.1, gap: 0.05 });
  d.dimensionStyle({
    name: "DIMS",
    textHeight: 0.2,
    arrowSize: 0.2,
    extensionOffset: 0.1,
    extensionBeyond: 0.1,
    textGap: 0.1,
    precision: 2,
  });
  d.block("TAG", {}, () => {
    d.circle([0, 0], 1);
    d.attribute("NO", [0, 0], { value: "1", height: 0.5 });
  });

  const parts = [
    () => d.line([0, 0], [random() * 9, 4]),
    () => d.circle([random() * 9, 2], 1),
    () => d.text([random() * 3, random()], "OVER", { height: 0.4, style: "BODY" }),
    () => d.text([2, 6], pick(drawn), { height: 0.3 }),
    () => d.paragraph("FIRST\\PSECOND", { at: [4, 9], width: 3, height: 0.2 }),
    () => d.insert("TAG", [40, 40], { attributes: { NO: pick(["7", "Ä", "12"]) } }),
    () => d.linearDimension([0, 0], [4, 0], [0, -2], { style: "DIMS" }),
    () => d.leader("CALL", { style: "N", at: [20, 20], to: [19, 18] }),
  ];

  for (let i = 0; i < 4; i++) pick(parts)();
  d.line([0, 0], [1, 1]);
  d.layout("S-1", { paper: "ANSI B" }, (s) => {
    s.viewport([1, 1], 8, 8, { center: [4, 4], ratio: 1 });

    for (const x of [10, 11, 14]) d.line([x, 2], [x, 3]);

    for (const y of [2, 2.5, 3]) d.line([10, y], [14, y]);
    d.text([10.1, 2.65], "REV", { height: 0.1 });
    d.text([11.1, 2.65], "DESCRIPTION", { height: 0.1 });
    d.text([10.1, 2.1], "1", { height: 0.1 });
  });

  return d.build();
}

const intent = {
  setbacks: [
    {
      name: "yard",
      boundary: [
        [0, 0],
        [9, 0],
        [9, 9],
        [0, 9],
      ],
      distance: 1,
    },
  ],
};

async function checkModel(label, model) {
  const json = JSON.stringify(model);
  const read = () => parse(json);
  // These calls can refuse a drawing that has an error, with the errors of `fromJSON`. The plain
  // calls take it as it is, and refuse only what they can't draw or write.
  const { error } = await answer(() => ts.fromJSON(json));
  const refusal = error && { error };
  const version = pick([undefined, "R12", "R2018"]);
  const layout = pick([undefined, "S-1"]);
  await same(
    "lintJSON",
    label,
    () => engine.lintJSON(json, { version }),
    () => ts.lint(read(), { version }),
  );
  await same(
    "lintDWGJSON",
    label,
    () => engine.lintDWGJSON(json),
    () => ts.lintDWG(read()),
  );
  await same(
    "dxfJSON",
    label,
    () => engine.dxfJSON(json),
    () => ts.toDXF(read()),
  );
  await same(
    "dwgJSON",
    label,
    () => engine.dwgJSON(json),
    () => ts.toDWG(read()),
    refusal,
  );
  await same(
    "svgJSON",
    label,
    () => engine.svgJSON(json, { layout }),
    () => ts.toSVG(read(), { layout }),
    refusal,
  );
  await same(
    "plotJSON",
    label,
    () => engine.plotJSON(json),
    () => ts.toPDF(read()),
    refusal,
  );
  await same(
    "inspectTextJSON",
    label,
    () => engine.inspectTextJSON(json),
    () => ts.inspectText(read()),
    refusal,
  );
  await same(
    "inspectDimensionsJSON",
    label,
    () => engine.inspectDimensionsJSON(json),
    () => ts.inspectDimensions(read()),
    refusal,
  );
  await same(
    "checkIntentJSON",
    label,
    () => engine.checkIntentJSON(json, JSON.stringify(intent)),
    () => ts.checkIntent(read(), intent),
    refusal,
  );
}

async function checkRead(label, file, dwg) {
  const [name, reader] = dwg ? ["readDWGJSON", ts.readDWG] : ["readDXFJSON", ts.readDXF];

  // The text lists some keys in another order, so compare what it holds.
  for (const options of [{}, { geometry: true }])
    await same(
      name,
      label,
      async () => parse(await engine[name](file, options)),
      async () => parse(JSON.stringify(await reader(file, options))),
    );
  const json = JSON.stringify(await reader(file, { geometry: true }));
  const read = () => parse(json);
  const layout = pick([undefined, "S-1"]);
  const broken = read();
  delete broken[pick(["header", "model", "sha256"])];
  broken.layers[0] = pick([null, {}, 3]);

  for (const text of [json, JSON.stringify(broken)])
    await same(
      "checkDrawingReadJSON",
      label,
      () => engine.checkDrawingReadJSON(text),
      () => ts.checkDrawingRead(parse(text)),
    );
  await same(
    "svgReadJSON",
    label,
    () => engine.svgReadJSON(json, { layout }),
    () => ts.toSVG(read(), { layout }),
  );
  await same(
    "readPictureJSON",
    label,
    () => engine.readPictureJSON(json, { layout }),
    () => ts.readPicture(read(), { layout }),
  );
  await same(
    "inspectReadTextJSON",
    label,
    () => engine.inspectReadTextJSON(json),
    () => ts.inspectReadText(read()),
  );
  await same(
    "inspectReadDimensionsJSON",
    label,
    () => engine.inspectReadDimensionsJSON(json),
    () => ts.inspectReadDimensions(read()),
  );

  const where = {
    layout: "S-1",
    window: [
      [9.9, 1.9],
      [14.1, 3.1],
    ],
  };

  const rows = [{ after: pick([0, 1, 9]), cells: ["2", pick([...texts, null])] }];
  const given = rows.map((r) => ({ ...r, cells: r.cells.map((c) => c ?? undefined) }));
  await same(
    "readScheduleJSON",
    label,
    () => engine.readScheduleJSON(json, where),
    () => ts.readSchedule(read(), where),
  );
  await same(
    "scheduleRowsJSON",
    label,
    () => engine.scheduleRowsJSON(json, { ...where, rows }),
    () => rowPlan(read(), { ...where, rows }, given, {}),
  );

  const notes = [
    { id: "tag", kind: "label", text: pick(texts), near: [1, 1], textHeight: 0.1, within: 0.1 },
    { id: "call", text: pick(texts), style: pick(["N", "N\u3000", "NONE"]), to: [0, 0] },
  ];

  await same(
    "placeCalloutsJSON",
    label,
    () => engine.placeCalloutsJSON(json, JSON.stringify(notes), '{"ratio":1}'),
    () => ts.placeCallouts(read(), notes, { ratio: 1 }),
  );
  await checkEdits(label, file, read(), dwg);
}

async function checkEdits(label, file, read, dwg) {
  const { handle, layer } = read.model.entities.at(-1);
  const text = read.model.entities.find((e) => e.kind === "text")?.handle ?? handle;
  const base = { format: 0, file: dwg ? "s.dwg" : "s.dxf", sha256: read.sha256, name: "R1" };

  const { additions } = ts
    .editDrawing({ file: base.file, sha256: read.sha256, name: "R1" }, (e) =>
      e.model((m) => {
        m.text([30, 30], "ADDED", { height: 0.2, align: pick(aligns) });
      }),
    )
    .build(read);

  // The builder would refuse some of these texts.
  additions.model[0].value = pick(texts);

  const steps = [
    { kind: "move", handles: [handle], transform: { by: [1, 2], rotate: pick([0, 30]) } },
    { kind: "copy", handles: [handle, "FFFFF"], transform: { by: [1, 2] } },
    { kind: "erase", handles: [pick([handle, "FFFFF"])] },
    { kind: "change", handle: text, changes: { text: pick(texts) } },
    { kind: "change", handle, changes: { layer: pick([layer, "NONE"]) } },
    { kind: "layer", name: "0", changes: { frozen: true } },
    { kind: "move" },
  ];

  for (const plan of [
    { ...base, statements: [], additions },
    { ...base, statements: [pick(steps)] },
    { ...base, statements: [pick(steps), pick(steps)], additions },
  ]) {
    const json = JSON.stringify(plan);
    const saved = JSON.stringify(read);
    const name = label + " " + json;
    await same(
      "checkEditJSON",
      name,
      () => engine.checkEditJSON(json),
      () => ts.checkEdit(parse(json)),
    );
    await same(
      "lintEditJSON",
      name,
      () => engine.lintEditJSON(json, saved),
      () => ts.lintEdit(parse(json), parse(saved)),
    );
    await same(
      "editPreviewJSON",
      name,
      () => engine.editPreviewJSON(saved, json),
      () => ts.editPreview(parse(saved), parse(json)),
    );

    const [call, edit, reader] = dwg
      ? ["editDWGJSON", ts.editDWG, ts.readDWG]
      : ["editDXFJSON", ts.editDXF, ts.readDXF];

    await same(
      call,
      name,
      () => engine[call](file, json),
      async () => edit(file, parse(json), await reader(file, { geometry: true })),
    );
  }
}

for (let i = 0; i < drawings; i++) {
  const model = sample();
  const label = "seed " + seed + " drawing " + i;
  await checkModel(label, model);
  const layer = pick(["NONE", "0"]);
  const value = pick([...texts, ""]);
  const text = { kind: "text", layer, value, height: 0.3, rotation: 0, at: [1, 1] };
  await checkModel(label + " changed", {
    ...model,
    dxf: pick(["R12", "R2018"]),
    entities: [...model.entities, { ...text, align: pick(aligns) }],
  });
  const dwg = i % 2 === 1;
  await checkRead(label, Buffer.from(dwg ? ts.toDWG(model) : ts.toDXF(model)), dwg);
}

for (const standard of [ts.BUILT_IN_STANDARD, { id: "s", version: "1" }, {}]) {
  const json = JSON.stringify(standard);
  await same(
    "standardJSON",
    json.slice(0, 40),
    () => engine.standardJSON(json),
    () => JSON.stringify(ts.defineStandard(parse(json), { files: {} })),
  );
}

const calls = Object.keys(engine).filter((name) => /[a-zA-Z]JSON$/.test(name) && !ts[name]);

assert.deepEqual(Object.keys(counts).sort(), calls.sort(), "every JSON call is compared");

assert.deepEqual(misses, [], "JSON calls that differ from their plain versions");

console.log(
  "Matched " + Object.values(counts).reduce((a, b) => a + b) + " answers of " + calls.length,
  "JSON calls.",
);
