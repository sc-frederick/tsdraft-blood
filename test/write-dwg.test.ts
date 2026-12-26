// toDWG and the DWG editor on the examples and on drawings made here. The SHA-256 of each example's
// DWG is fixed: a change to any byte the writer emits fails the first test, and a change that
// means to make one states the new hashes.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import kitchen from "../examples/outdoor-kitchen.ts";
import planSet, { xrefs } from "../examples/plan-set/set.ts";
import sitePlan from "../examples/site-plan.ts";
import {
  createDrawing,
  DrawingError,
  dwgEditor,
  editDrawing,
  editDWG,
  FONT_METRICS,
  lintDWG,
  readDWG,
  toDWG,
  type Drawing,
  type DrawingRead,
  type FontMetrics,
} from "../src/index.ts";
import { activeView } from "../src/write/dwg/view.ts";

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

test("toDWG writes the examples' DWGs byte for byte", () => {
  const examples: [string, Drawing, string][] = [
    [
      "outdoor-kitchen",
      kitchen,
      "24e9830e95fa74b64bde2a2ba3c64776436d0363f85941521c4bb087b8657c60",
    ],
    ["site-plan", sitePlan, "21e2d20f4776d709bab962679c5a8f7d10398f33806a8ae911c03fd7e9e90a3a"],
    ["plan-set", planSet, "f70a7f82dcc8c7df4d5b3e10fcbcbc5ccb52416f2e1210fc74a192d0a7e96320"],
    [
      "plan-set border",
      xrefs["TB-ARCHD"],
      "64d63c6fbf9cd8b42b74c18f8c6f40eeb06dd527bd6bb3a170e0622dd506959f",
    ],
  ];

  for (const [name, drawing, hash] of examples) {
    assert.deepEqual(lintDWG(drawing), [], name);
    assert.equal(sha256(toDWG(drawing)), hash, name);
  }
});

test("a block that draws nothing leaves the opening view to the rest, however deep it nests", () => {
  const open = (nested: boolean, line: boolean, tag?: string) => {
    const d = createDrawing();
    d.block("B0", {}, () => {});

    // Each block places the one before it twice, so the last takes more than 4 million steps.
    for (let i = 1; nested && i <= 22; i++) {
      d.block(`B${i}`, {}, () => {
        d.insert(`B${i - 1}`, [1, 0]);
        d.insert(`B${i - 1}`, [0, 1]);
      });
    }

    d.block("TOP", {}, () => {
      if (tag) d.attribute("TAG", [40, 30], { value: tag, height: 2 });
      d.insert(nested ? "B22" : "B0", [0, 0]);
    });
    d.insert("TOP", [5, 5]);

    if (line) d.line([0, 0], [3, 1]);
    const drawing = d.build();
    assert.ok(toDWG(drawing).length > 0);

    return activeView(drawing.entities, drawing.textStyles, drawing.blocks);
  };

  for (const line of [true, false])
    for (const tag of [undefined, "T-1"])
      assert.deepEqual(open(true, line, tag), open(false, line, tag), `${line} ${tag}`);

  // The tag's text is in the view, so it is wider than the line alone gives.
  assert.ok(open(true, true, "T-1").height > open(true, true).height);
});

test("a DWG toDWG writes reads back with its layers, texts and layouts", async () => {
  const d = createDrawing({ units: "ft" });
  d.layer("A-WALL", { color: 1 }, () => {
    d.rect([0, 0], 20, 12);
    d.text([2, 2], "SHOP", { height: 1 });
  });
  d.layout("A-101", { paper: "ARCH D" }, () => {});

  const bytes = toDWG(d.build());
  const read = await readDWG(bytes);

  assert.equal(read.version, "AC1032");
  assert.equal(read.sha256, sha256(bytes));
  assert.deepEqual({ ...read.model.census.layers["A-WALL"]?.kinds }, { LWPOLYLINE: 1, TEXT: 1 });
  assert.equal(read.model.census.texts[0]?.layer, "A-WALL");
  assert.deepEqual(
    read.layouts.map((l) => l.name),
    ["A-101"],
  );
});

test("toDWG refuses what lintDWG names, and writes the same bytes each time", () => {
  const long = createDrawing().text([0, 0], "x".repeat(65_535), { height: 1 }).build();

  assert.match(lintDWG(long)[0]?.message ?? "", /at most 65534/);
  assert.throws(() => toDWG(long), DrawingError);
  assert.equal(sha256(toDWG(sitePlan)), sha256(toDWG(sitePlan)));
});

test("lintDWG and toDWG suggest working fixes for missing font widths", () => {
  const label = (font: "Verdana" | "txt.shx", align: "center" | "left") =>
    createDrawing()
      .textStyle({ name: "Notes", font })
      .text([0, 0], "SHOP", { style: "NOTES", align, valign: "baseline" })
      .build();

  const metrics: Record<string, FontMetrics> = FONT_METRICS;
  const verdana = metrics["Verdana"]!;
  delete metrics["Verdana"];

  try {
    const drawing = label("Verdana", "center");
    const problems = lintDWG(drawing);
    assert.equal(
      problems[0]?.message,
      'text #0: toDWG has no widths for the font "Verdana", so it cannot place justified text. Choose another font from FONTS for this text style, or set align to "left" and valign to "baseline".',
    );
    assert.throws(() => toDWG(drawing), { name: "DrawingError", diagnostics: problems });
    toDWG(label("txt.shx", "center"));
    toDWG(label("Verdana", "left"));
  } finally {
    metrics["Verdana"] = verdana;
  }
});

test("editDWG and dwgEditor make the same edited copy of a DWG, which reads back", async () => {
  const bytes = toDWG(sitePlan);
  const read = await dwgEditor.read(bytes);
  const layer = sitePlan.layers[0]!.name;
  const lines = (r: DrawingRead) => r.model.census.layers[layer]?.kinds["LINE"] ?? 0;

  const edit = editDrawing({ file: "plan.dwg", sha256: sha256(bytes), name: "rev-1" }, (e) =>
    e.model((m) => m.layer(layer, () => m.line([0, 5], [10, 5]))),
  ).build(read);

  const copy = editDWG(bytes, edit, read);

  assert.deepEqual(dwgEditor.edit(bytes, edit, read), copy);
  const again = await readDWG(copy);
  assert.equal(lines(again), lines(read) + 1);
});
