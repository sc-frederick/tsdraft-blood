// Exercise the public Blood SDK through a native example, including the
// layers and geometry that are written after a callout is placed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  createDrawing,
  defineStandard,
  drawCallouts,
  lint,
  placeCallouts,
  readDXF,
  readDWG,
  toDXF,
  toDWG,
} from "../src/index.ts";

const exe = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/annotate"));
const dir = mkdtempSync(join(tmpdir(), "tsdraft-annotate-"));
const style = { name: "N", textHeight: 0.1, arrowSize: 0.05, landing: 0.1, gap: 0.05 };

const notes = [
  {
    id: "cut",
    style: "N",
    text: ["CUT", "HERE"],
    side: "right",
    to: [0, 0],
    within: 0.35,
    arrowSize: 0.08,
    landing: 0.15,
  },
  {
    id: "edge",
    style: "N",
    text: ["EASE EXPOSED EDGE"],
    maxLines: 2,
    along: [
      [6, 0],
      [10, 1],
    ],
  },
  {
    kind: "label",
    id: "title",
    text: ["PLAN"],
    textHeight: 0.2,
    layer: "TITLE",
    near: [4, 5],
    rotation: 15,
    within: 0.25,
  },
  {
    kind: "label",
    id: "run",
    text: ["PIPE"],
    textHeight: 0.1,
    within: 0.5,
    along: [
      [10, 5],
      [14, 8],
    ],
    onPath: true,
    turn: "along",
  },
  { id: "hidden", style: "N", text: ["CLASH"], to: [0, 0] },
];

function compare(path, read, lines) {
  const d = createDrawing({ units: "in" });
  d.leaderStyle(style);
  let placements;
  d.layer("NOTES", { color: 3 });
  d.layer("NOTES", () => {
    d.text([4, 3], "EXISTING", { height: 0.12 });
    d.leader("OVERLAY", { style: "N", at: [14, 14], to: [13, 13] });
    const options = { ratio: 1, tryLongerReaches: true };
    placements = drawCallouts(
      d,
      read,
      notes,
      lines ? { ...options, as: "lines", leaderLayer: "ARROWS" } : options,
    );
  });
  const drawing = d.build();
  const placed = placements.filter((p) => p.placed).length;
  assert.ok(placed >= 3);
  assert.ok(placements.some((p) => !p.placed));
  const out = execFileSync(exe, lines ? [path, "lines"] : [path], { encoding: "utf8" });
  const actual = JSON.parse(out);
  assert.deepStrictEqual(actual.placements, JSON.parse(JSON.stringify(placements)));
  assert.equal(actual.placed, placed);
  assert.deepStrictEqual(actual.drawing, JSON.parse(JSON.stringify(drawing)));
  assert.deepStrictEqual(lint(actual.drawing), lint(drawing));
}

try {
  const base = createDrawing({ units: "in" });
  // The annotation's style must win over the file's namesake.
  base.leaderStyle({ ...style, textHeight: 0.7, landing: 1 });
  base.text([-0.1, -0.04], "BOX", { height: 0.1 });
  base.line([10, 5], [14, 8]);
  base.leader("SOURCE", { style: "N", at: [44, 33], to: [43, 32] });
  const drawing = base.build();

  for (const dwg of [false, true]) {
    const path = join(dir, dwg ? "plan.dwg" : "plan.dxf");
    const data = dwg ? toDWG(drawing) : toDXF(drawing);
    writeFileSync(path, data);

    const read = dwg
      ? await readDWG(data, { geometry: true })
      : await readDXF(data, { geometry: true });

    const fileOnly = placeCallouts(read, notes, { ratio: 1, tryLongerReaches: true });
    const preview = execFileSync(exe, [path, "preview"], { encoding: "utf8" });
    assert.deepStrictEqual(JSON.parse(preview), JSON.parse(JSON.stringify(fileOnly)));

    const standard = defineStandard({
      id: "annotate",
      version: "1",
      extends: "tsdraft/standard.json",
    });

    const sheet = createDrawing({ standard, units: "in" });
    const view = sheet.view("plan", { scale: "1in-10ft" });
    const tag = { id: "pipe", text: ["PIPE"], style: "notes", view, role: "note", to: [200, 100] };
    const placements = drawCallouts(sheet, read, [tag], { ratio: view.ratio });
    const measured = execFileSync(exe, [path, "standard"], { encoding: "utf8" });
    assert.deepStrictEqual(
      JSON.parse(measured),
      JSON.parse(JSON.stringify({ placements, drawing: sheet.build() })),
    );

    for (const lines of [false, true]) compare(path, read, lines);
  }

  console.log(
    "Typed callout placement and drawing matched DXF and DWG backgrounds in both output modes.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
