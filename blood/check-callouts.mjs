// Keep the reference outside the native implementation. Each invocation
// sends one of the three documents on stdin and reads the other two by path.
import { deepStrictEqual, ok } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  BUILT_IN_STANDARD,
  createDrawing,
  placeCallouts,
  toDXF,
  readDXF,
  toDWG,
  readDWG,
} from "../src/index.ts";

const exe = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/tsdraft-blood"));
const dir = mkdtempSync(join(tmpdir(), "tsdraft-callouts-"));
const misses = [];
let reports = 0;
let placements = 0;

function compare(name, read, list, options = { ratio: 1 }) {
  const data = [list, options, read].map((v) => JSON.stringify(v));
  const input = reports++ % 3;

  const args = data.map((json, index) => {
    if (index === input) return "-";
    const file = join(dir, index + ".json");
    writeFileSync(file, json);

    return file;
  });

  const result = spawnSync(exe, ["callouts", ...args], {
    input: data[input],
    encoding: "utf8",
    maxBuffer: 67108864,
  });

  let expected;

  try {
    expected = JSON.parse(JSON.stringify(placeCallouts(read, list, options)));
  } catch (e) {
    if (result.status === null || result.status === 0 || !result.stderr || result.stdout.trim()) {
      misses.push(name);
      console.error(name, "expected refusal", e.message.slice(0, 180), result.stdout.slice(0, 180));
    }

    return;
  }

  try {
    ok(result.status === 0, result.stderr || "exit " + result.status + " " + result.signal);
    const values = JSON.parse(result.stdout);
    deepStrictEqual(values.length, expected.length);

    for (let i = 0; i < expected.length; i++) {
      deepStrictEqual(values[i], expected[i]);
      placements++;
    }

    return values;
  } catch (e) {
    console.error(name, e.message.slice(0, 950));
    misses.push(name);
  }
}

async function load(d) {
  return readDXF(toDXF(d.build()), { geometry: true });
}

const style = { name: "N", textHeight: 0.1, arrowSize: 0.05, landing: 0.1, gap: 0.05 };
const leader = { id: "one", text: "NOTE", style: "N", to: [0, 0] };

const label = {
  id: "title",
  text: "NOTE",
  kind: "label",
  near: [0, 0],
  textHeight: 0.1,
  within: 0.25,
};

try {
  const d = createDrawing({ units: "in" });
  d.leaderStyle(style);
  d.leaderStyle({ ...style, name: "LONG", landing: 0.5 });
  d.leaderStyle({ ...style, name: "VERT", direction: "vertical" });
  d.leaderStyle({ ...style, name: "ARC", shaft: "curved" });
  d.line([100, 100], [101, 101]);
  const file = await load(d);
  compare("bare", file, [leader]);
  compare("DWG", await readDWG(toDWG(d.build()), { geometry: true }), [leader]);
  compare("sides", file, [
    { ...leader, side: "right", text: ["NOTE", "AND"], textHeight: 0.2, width: 0.7 },
  ]);
  compare("vertical", file, [{ ...leader, style: "VERT", text: ["First", "Next"] }]);

  for (const reachInches of [0.2, 0.3, 12])
    compare("reach " + reachInches, file, [{ ...leader, reachInches }]);
  compare("bad inputs", file, [
    null,
    leader,
    leader,
    ...[
      { style: "missing" },
      { width: 0 },
      { arrowSize: -1 },
      { textHeight: -1 },
      { textStyle: "HH" },
      { text: "a\nb" },
      { text: "\\P{}" },
      { landing: null },
      { text: "" },
      { text: [] },
      { style: null },
      { side: "x" },
      { style: "ARC" },
      { style: "VERT", side: "left" },
      { reachInches: 0 },
      { along: [] },
      { within: 1.1 },
      { maxLines: 10 },
      { to: [1e26, 0] },
    ].map((v, i) => ({ ...leader, ...v, id: "bad-" + i })),
  ]);
  compare("wide spaces", file, [
    { ...leader, text: "\u3000" },
    { ...leader, id: "two", text: ["\u3000", "\u3000"] },
    { ...leader, id: "spaces", text: "  " },
    { ...leader, id: "vertical", style: "VERT", text: "\u3000" },
    { ...leader, id: "edge", style: "N\u3000" },
    { ...leader, id: "blank", style: "\u3000" },
  ]);
  // The text is refused before the style and the sizes.
  compare("two faults", file, [
    { ...leader, text: "😊", style: "missing" },
    { ...leader, id: "delete", text: "\u007f", width: -1 },
    { ...leader, id: "second line", text: ["A", "😊"], style: "" },
  ]);
  const blocked = createDrawing({ units: "in" });
  blocked.leaderStyle(style);
  blocked.text([-0.1, -0.04], "BOX", { height: 0.1 });
  const text = await load(blocked);
  compare("blocked tip", text, [leader]);
  compare("ring", text, [{ ...leader, within: 0.35 }]);
  compare("along", file, [
    {
      id: "path",
      style: "N",
      text: "CAP",
      along: [
        [-1, 0],
        [3, 1],
        [4, 6],
      ],
    },
  ]);
  const extra = createDrawing({ units: "in" });
  extra.leaderStyle({ ...style, name: "OWN" });
  extra.line([-0.5, 0], [-0.5, -3]);
  compare("drawing", file, [{ ...leader, style: "OWN" }], { ratio: 1, drawing: extra.build() });
  const host = createDrawing({ units: "in" });
  host.leaderStyle(style);
  host.xref("ARCH", "arch.dwg");
  host.insert("ARCH", [0, 0]);
  const hostRead = await load(host);
  compare("missing xref", hostRead, [leader]);
  compare("provided xref", hostRead, [leader], { ratio: 1, xrefs: { ARCH: text } });
  compare(
    "frozen current layer",
    { ...file, layers: file.layers.map((l) => (l.name === "0" ? { ...l, frozen: true } : l)) },
    [leader],
  );

  for (const change of [{ shaft: "none" }, { arrowheadBlock: "NOPE" }, { scale: 2 }])
    compare(
      "file styles",
      {
        ...file,
        leaderStyles: file.leaderStyles.map((s) => (s.name === "N" ? { ...s, ...change } : s)),
      },
      [leader],
    );
  const standard = BUILT_IN_STANDARD;
  const view = createDrawing({ units: "ft", standard }).view("plan", { scale: "1in-10ft" });
  const plain = await load(createDrawing({ units: "ft" }));
  compare("standard", plain, [{ ...leader, style: "notes", view }], { ratio: 120, standard });
  compare(
    "standard errors",
    plain,
    [
      { ...leader, style: "notes" },
      { ...leader, id: "bad", style: "missing", view },
      { ...leader, id: "height", style: "notes", view, textHeight: 0.5 },
      { ...leader, id: "wide", style: "\u3000", view },
    ],
    { ratio: 120, standard },
  );
  compare("empty", file, []);
  compare("bad ratio", file, [], { ratio: 0 });
  compare("count limit", file, Array(1001).fill(leader));

  if (!process.argv.includes("--quick")) {
    compare("label", file, [label]);
    compare("invalid labels", file, [
      { ...label, within: 3 },
      { ...label, id: "zero", textHeight: 0 },
      { ...label, id: "turn", turn: "either" },
      { ...label, id: "missing", textStyle: "MISSING" },
      { ...label, id: "empty", text: "" },
      { ...label, id: "wide", text: "\u3000" },
      { ...label, id: "wides", text: ["\u3000", "\u00a0"] },
      { ...label, id: "feed", text: "a\nb" },
      { ...label, id: "diameter", text: "%%c5" },
    ]);
    compare("label with a tab", file, [{ ...label, text: "A\tB" }]);
    compare("rotated", file, [{ ...label, rotation: 30 }]);
    compare("shorter", file, [{ ...leader, style: "LONG", reachInches: 0.4 }]);
    compare("no room", file, [{ ...leader, style: "LONG", landing: 0.5, reachInches: 0.4 }]);
    const dim = createDrawing({ units: "in" });
    dim.dimensionStyle({
      name: "DIMS",
      textHeight: 0.1,
      arrowSize: 0.1,
      extensionOffset: 0.05,
      extensionBeyond: 0.1,
      textGap: 0.05,
      precision: 2,
    });
    dim.linearDimension([-2, 1], [20, 1], [0, -0.125], { style: "DIMS" });
    compare("dimension", file, [leader], { ratio: 1, drawing: dim.build() });

    const nested = createDrawing({ units: "in" });
    nested.leaderStyle(style);
    nested.xref("FLOOR", "floor.dwg");
    nested.block("L1", {}, () => nested.insert("FLOOR", [0, 0]));
    nested.insert("L1", [0, 0]);
    const sheet = await load(nested);
    compare("missing nested reference", sheet, [leader], { ratio: 1, xrefs: { FLOOR: hostRead } });
    compare("nested references", sheet, [leader], {
      ratio: 1,
      xrefs: { FLOOR: { read: hostRead, xrefs: { ARCH: text } } },
    });

    const steep = {
      id: "slope",
      kind: "label",
      textHeight: 0.125,
      text: "PIPE",
      within: 0.5,
      along: [
        [-2, -1],
        [-0.5, 0.5],
        [3, 3],
      ],
    };

    compare("sloped path", file, [steep, leader]);
    compare("tight tips", file, [
      ...Array.from({ length: 4 }, (_, k) => ({
        ...leader,
        id: "tight-" + k,
        text: "ONE TWO THREE FOUR",
        to: [20 * k, 0],
        reachInches: 0.100001,
        landing: 0.0999,
        maxLines: 2,
      })),
      {
        ...leader,
        id: "tiny",
        text: "ONE TWO THREE FOUR",
        to: [20, 10],
        reachInches: 0.0625,
        landing: 0.0624,
        maxLines: 2,
      },
      { ...leader, to: [0, 20] },
    ]);
    const wide = createDrawing({ units: "in" });
    wide.textStyle({ name: "WIDE", font: "Arial", widthFactor: 1.5 });
    wide.leaderStyle({ ...style, textStyle: "WIDE" });
    wide.line([25, 0], [25, 30]);
    compare("styled", await load(wide), [
      { ...leader, text: ["AIR HANDLER", "REPLACE"], width: 0.75 },
      { ...label, textStyle: "WIDE", near: [3, 0] },
    ]);
    const scaled = createDrawing({ units: "mm" });
    scaled.leaderStyle({ name: "N", textHeight: 2.5, arrowSize: 2.5, landing: 3, gap: 1.2 });
    scaled.circle([0, 0], 8);
    scaled.arc([20, 1], 9, 0, 270);
    scaled.rect([-50, -50], 100, 100);
    compare("metric", await load(scaled), [
      leader,
      { ...label, near: [15, 10], textHeight: 2.5, within: 15 },
    ]);
    const areas = createDrawing({ units: "in" });
    areas.leaderStyle(style);

    for (let y = -5; y <= 5 + 1e-9; y += 0.15) areas.line([-5, y], [5, y]);
    const field = await load(areas);

    const deep = [
      { ...leader, text: "DEEP" },
      { ...leader, id: "own", text: "OWN", to: [0.5, 0], reachInches: 4 },
      { ...leader, id: "near", text: "NEAR", to: [8, -8] },
    ];

    compare("no gap", field, deep);
    compare("extend reach", field, deep, { ratio: 1, tryLongerReaches: true });
    const foot = createDrawing({ units: "ft" });
    const firm = { name: "FIRM", textHeight: 1.875, arrowSize: 2, landing: 2.5, gap: 1.25 };
    foot.leaderStyle(firm);
    foot.line([-100, -100], [-99, -100]);
    const simple = await load(foot);

    // Every second row is offset by a third of the spacing. Keep the
    // full comparison above, including path, order and refusal reason.
    for (const [n, spacing, floor] of [
      [4, 4, 16],
      [5, 5, 25],
      [6, 8, 36],
      [10, 8, 90],
      [8, 3, 36],
    ]) {
      const name = "cluster " + n + "x" + n + " at " + spacing + "ft";

      const cluster = Array.from({ length: n * n }, (_, k) => ({
        id: "v" + k,
        text: "GV " + (k + 1),
        to: [Math.floor(k / n) * spacing + ((k % n) % 2) * (spacing / 3), (k % n) * spacing],
        style: "FIRM",
      }));

      const actual = compare(name, simple, cluster, { ratio: 240 });
      ok(actual?.filter((p) => p.placed).length >= floor, name);
      deepStrictEqual(
        actual.some((p) => p.code === "work-limit"),
        floor < n * n,
        name,
      );
    }

    const existing = createDrawing({ units: "ft" });
    existing.leaderStyle({ ...firm, name: "NOTE", arrowSize: 2.5 });
    existing.paragraph("FIRST NOTE HERE", { at: [2.5, 8.4], height: 1.875, align: "right" });
    existing.layer("LEAD", {}, () =>
      existing.polyline([
        [10, 10],
        [5, 7.5],
        [2.5, 7.5],
      ]),
    );
    const across = { id: "across", text: "SECOND", to: [7.5, 8], style: "NOTE" };

    for (const leaderLayers of [[], ["lead"]])
      compare("existing leaders", simple, [across], {
        ratio: 240,
        drawing: existing.build(),
        leaderLayers,
      });
    compare(
      "short path",
      simple,
      [
        {
          kind: "label",
          id: "l",
          text: "MH",
          textHeight: 1.875,
          along: [
            [0, 0],
            [0.1, 0],
          ],
          within: 3,
        },
      ],
      { ratio: 240 },
    );
    const pipes = createDrawing({ units: "ft" });

    const left = [
      [0, 0],
      [60, 0],
    ];

    const right = [
      [0, 8],
      [60, 8],
    ];

    pipes.polyline(left);
    pipes.polyline(right);
    const blank = createDrawing({ units: "ft" });

    const row = (x0, x1, y) => {
      for (let x = x0; x < x1; x += 15) blank.text([x, y], "XXXXXXXX", { height: 1.5 });
    };

    row(-20, 80, 1.2);
    row(-20, 80, -4.6);
    const piping = await load(blank);

    for (const nearest of [true, false])
      compare(
        "pipes " + nearest,
        piping,
        [
          {
            id: "a",
            kind: "label",
            text: "60 LF 8 IN PVC",
            textHeight: 1.875,
            along: left,
            within: 10,
            nearest,
          },
          { id: "b", kind: "label", text: "B", textHeight: 1.875, along: right, within: 10 },
        ],
        { ratio: 240, drawing: pipes.build() },
      );
    const trench = createDrawing({ units: "ft" });

    for (let x = -30; x < 90; x += 15)
      for (const y of [3.1, -4.6]) trench.text([x, y], "XXXXXXXX", { height: 1.5 });
    const run = createDrawing({ units: "ft" });
    run.polyline(left);
    run.line([30, -1], [30, 1]);
    const rows = await load(trench);

    for (const onPath of [true, false])
      compare(
        "own path " + onPath,
        rows,
        [
          {
            kind: "label",
            id: "run",
            text: "60 LF 8 IN",
            textHeight: 1.875,
            along: left,
            within: 4,
            onPath,
          },
        ],
        { ratio: 240, drawing: run.build() },
      );
    const pocket = createDrawing({ units: "ft" });

    for (let k = 0; k < 17; k++)
      for (const [x0, x1] of [
        [6, 30],
        [-40, -12],
      ])
        for (let x = x0; x < x1; x += 15) pocket.text([x, -3 + 2 * k], "XXXXXXXX", { height: 1.5 });

    for (const x of [5.5, -4]) pocket.text([x, -3], "X".repeat(24), { height: 1.5, rotation: 90 });

    for (const [lo, hi, y] of [
      [-6, 6, 8],
      [-70, 70, -7.9],
    ])
      for (let x = lo; x < hi; x += 3) pocket.text([x, y], "XXXX", { height: 1.5 });
    const busy = createDrawing({ units: "ft" });
    busy.leaderStyle(firm);
    busy.block("BOX", {}, () => busy.circle([0, 0], 1).line([-1, 0], [1, 0]));

    for (let i = 0; i < 11; i++)
      for (let j = 0; j < 18; j++) {
        const x = j * 12 + (i % 2) * 6;
        const y = i * 12;
        busy.line([x - 0.4, y - 0.4], [x + 0.4, y + 0.4]);
        busy.text([x + 0.8, y - 0.6], (9 + ((i * 17 + j) % 97) / 100).toFixed(2), { height: 1.5 });
      }

    busy.line([-10, -8], [210, 22]);
    busy.line([-10, -2], [210, 28]);
    busy.rect([40, 60], 70, 40);
    busy.text([60, 80], "PROPOSED BUILDING", { height: 3 });
    busy.leader("EX. LIGHT POLE", { style: "FIRM", at: [150, 50], to: [140, 40] });

    const boxes = Array.from({ length: 8 }, (_, k) => [
      20 + k * 22,
      29 + (k % 2) * 36 + (k % 3) * 2,
    ]);

    for (const point of boxes) busy.insert("BOX", point);

    const words = [
      "HANDHOLE 17X30 TIER 15",
      "LIGHT POLE BASE TYPE A",
      "PULL BOX WITH GROUND ROD",
      "SPLICE IN HANDHOLE",
      "STUB UP FOR FUTURE EV CHARGER",
    ];

    const crowded = [
      ...boxes.map((to, k) => ({
        id: "box-" + k,
        text: words[k % words.length],
        to,
        style: "FIRM",
        maxLines: 3,
      })),
      ...boxes.slice(1).map((p, k) => ({
        id: "run-" + k,
        text: '22 LF 2" PVC CONDUIT IN TRENCH',
        along: [boxes[k], p],
        style: "FIRM",
        maxLines: 3,
      })),
    ];

    const crowdedRead = await load(busy);
    compare("crowded", crowdedRead, crowded, { ratio: 240 });
    compare(
      "mixed crowd",
      crowdedRead,
      [
        { id: "blocked", text: "ROOF DRAIN", style: "FIRM", to: [66, 80.5] },
        { id: "missing", text: "BOX", to: boxes[0], style: "NO SUCH STYLE" },
        { id: "fits", text: "BOX", to: boxes[2], style: "FIRM", side: "left" },
        { id: "tall", text: Array(20).fill("NOTE"), to: boxes[4], style: "FIRM", reachInches: 1 },
      ],
      { ratio: 240 },
    );
    const conduit = createDrawing({ units: "ft" });
    conduit.layer("E-COND", {}, () => conduit.polyline(boxes));
    conduit.leaderStyle({ ...firm, name: "NOTE", arrowSize: 2.5 });
    compare(
      "crowded additions",
      crowdedRead,
      crowded.map((x) => ({ ...x, style: "NOTE" })),
      { ratio: 240, drawing: conduit.build() },
    );
    const sketch = createDrawing({ units: "ft" });
    sketch.leaderStyle({ ...firm, name: "NOTE", textHeight: 2.5, arrowSize: 2.5 });
    compare(
      "routed",
      await load(pocket),
      [{ id: "pocket", text: "SEE DETAIL 3", to: [0, 0], style: "NOTE", landing: 2.5 }],
      { ratio: 240, drawing: sketch.build() },
    );
  }

  if (process.argv.includes("--examples")) {
    for (const model of ["outdoor-kitchen", "site-plan", "shower/shower", "plan-set/set"]) {
      const drawing = (await import("../examples/" + model + ".ts")).default;
      const imported = await readDXF(toDXF(drawing), { geometry: true });
      const lines = imported.model.entities.filter((e) => e.kind === "line");
      const start = lines[0]?.from ?? [0, 0];
      const end = lines.at(-1)?.to ?? [12, 12];

      const note = {
        id: "example",
        to: start,
        text: "FIELD VERIFY",
        style: "Standard",
        maxLines: 2,
      };

      const tag = {
        id: "size",
        kind: "label",
        textHeight: 0.125,
        text: "SEE PLAN",
        near: end,
        within: 0.5,
      };

      compare(model, imported, [note, tag], { ratio: 12 });
    }
  }

  deepStrictEqual(misses, []);
  console.log("Matched " + placements + " callout results across " + reports + " comparisons.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
