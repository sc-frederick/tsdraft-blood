import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  createDrawing,
  readDXF,
  toDXF,
  sheetShows,
  spaceShows,
  nearPoint,
  xrefAreas,
} from "../src/index.ts";

const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/library-check"));
const temp = mkdtempSync(join(tmpdir(), "tsdraft-questions-"));

try {
  const readFile = join(temp, "read.json");
  const requestFile = join(temp, "request.json");
  const model = createDrawing({ units: "in" });
  model.line([0, 0], [3, 2]);
  model.text([1, 1], "Label", { height: 0.25 });
  const base = await readDXF(toDXF(model.build()), { geometry: true });
  const d = createDrawing({ units: "in" });
  d.xref("BASE", "base.dwg", { attach: true });
  d.insert("BASE", [0, 0]);
  d.layout("A-101", { paper: "ARCH D" }, (s) => {
    d.text([1, 1], "SHEET", { height: 0.25 });
    s.viewport([4, 4], 10, 10, { center: [0, 0], ratio: 1 });
  });
  const read = await readDXF(toDXF(d.build()), { geometry: true });
  const source = JSON.stringify(read);
  writeFileSync(readFile, source);

  function run(request, expected, stdin = false) {
    writeFileSync(requestFile, JSON.stringify(request));

    const result = spawnSync(binary, ["shows", requestFile, stdin ? "-" : readFile], {
      encoding: "utf8",
      input: stdin ? source : undefined,
    });

    if (result.error) throw result.error;

    if (expected === undefined) {
      assert.notEqual(result.status, 0);
      assert.equal(result.stdout, "");
      assert.ok(result.stderr.length);

      return;
    }

    assert.equal(result.status, 0, result.stderr);
    assert.deepStrictEqual(JSON.parse(result.stdout), expected);
  }

  const layout = "a-101";
  const xrefs = { BASE: base };
  const at = [9, 9];
  run({ kind: "sheet", layout, xrefs }, sheetShows(read, layout, { xrefs }));
  run({ kind: "space", layout }, spaceShows(read, { layout }));
  run(
    { kind: "near", at, sheet: layout, xrefs, within: 2 },
    nearPoint(read, at, { sheet: layout, xrefs, within: 2 }),
    true,
  );
  const wide = { sheet: layout, xrefs, within: 100 };
  assert.ok(nearPoint(read, at, wide).entities.length > 1);
  run({ kind: "near", at, ...wide, most: 1 }, nearPoint(read, at, { ...wide, most: 1 }));
  run({ kind: "areas", layout, xref: "BASE" }, xrefAreas(read, layout, "BASE"));
  run({ kind: "sheet", layout: "missing" }, null);
  run({ kind: "near", at: [1] });
  run({ kind: "sheet", layout, xrefs: { BASE: {} } });
  run({ kind: "unknown" });
  console.log("Checked space, sheet, near and areas questions.");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
