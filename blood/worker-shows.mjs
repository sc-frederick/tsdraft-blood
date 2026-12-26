// What `tsdraft shows` answers about a sheet, a space or a point, through the xrefs given.
import assert from "node:assert/strict";
import { join } from "node:path";
import { createDrawing, toDWG, toDXF } from "../src/index.ts";

function attached(names) {
  const d = createDrawing({ units: "in" });

  for (const [i, name] of names.entries()) {
    d.xref(name, name + ".dwg", { attach: true });
    d.insert(name, [i * 5, 0]);
  }

  return d;
}

export async function cases({ record, save, folder }) {
  const { shows } = await import("../cli/src/shows.ts");
  const at = (file) => join(folder, "shows", file);

  function store(file, d) {
    const model = d.build();
    save("shows/" + file, /\.dwg$/i.test(file) ? toDWG(model) : toDXF(model));
  }

  let count = 0;

  function ask(file, { xrefs = {}, ...options } = {}) {
    const files = Object.entries(xrefs).map(([name, given]) => [name, at(given)]);
    const request = { file: at(file), xrefs: Object.fromEntries(files), ...options };
    const label = `shows ${++count} ${file} ${JSON.stringify(options)}`;

    return record(label, async () => {
      const { json, code } = await shows(request);
      const { reader, from, ...answer } = json;
      assert.ok(answer.skipped || (reader && from));

      return { answer, code };
    });
  }

  const part = createDrawing({ units: "in" });
  part.line([-6, 2], [0, 2]);
  part.circle([-3, 2], 1);
  part.text([-3, 1], "CIRCUIT", { height: 0.25 });
  store("detail.DWG", part);
  const base = attached(["DETAIL", "CYCLE"]);
  base.xref("OVER", "overlay.dwg", { attach: false });
  base.insert("OVER", [0, 2]);
  base.text([1, 1], "BASE NOTE", { height: 0.25 });
  store("BASE.dwg", base);

  const host = createDrawing({ units: "in" });
  host.xref("BASE", "../BASE.dwg", { attach: false });
  host.insert("BASE", [0, 0]);
  host.line([-3, 2], [1, -2]);
  host.layout("A-101", { paper: "ARCH D" }, (s) => {
    host.text([1, 1], "SHEET", { height: 0.25 });
    s.viewport([4, 4], 10, 10, { center: [0, 0], ratio: 1 });
  });
  const file = "floor plan.dxf";
  store(file, host);
  const xrefs = { base: "BASE.dwg", detail: "detail.DWG", over: "missing.dxf", cycle: file };
  const alone = await ask(file);
  assert.equal(alone.answer.entities.length, 1);
  await ask("detail.DWG", { near: [-0.5, 2], within: 4 });
  await ask("detail.DWG", { near: [-3, 2] });
  await ask(file, { layout: "a-101", xrefs });
  const sheet = await ask(file, { sheet: "A-101", xrefs });
  assert.ok(sheet.answer.entities.some((e) => e.text === "CIRCUIT" && e.viewport === 0));
  await ask(file, { sheet: "a-101", near: [6, 10], within: 1.25, xrefs });
  await ask(file, { layout: "A-101", near: [1, 1], within: 0.4 });
  await ask(file, { sheet: "missing" });
  await ask("missing.dxf");
  await ask(file, { xrefs: { Base: "missing.dxf" } });
  save("shows/broken.dwg", "invalid");
  await ask(file, { xrefs: { BASE: "broken.dwg" } });
  await ask("broken.dwg");

  // A repeated attachment is charged per placement, though only four files exist.
  const given = {};

  for (const [level, names] of ["ABCD", "EFGH", "IJKL"].entries()) {
    store("level" + level + ".dxf", attached([...names]));

    for (const name of names) given[name] = level === 2 ? "detail.DWG" : `level${level + 1}.dxf`;
  }

  const wide = await ask("level0.dxf", { xrefs: given });
  assert.equal(wide.answer.xrefsCapped, true);
  const deep = {};

  for (let i = 0; i < 17; i++) {
    store("deep" + i + ".dxf", attached(["NEXT" + i]));
    deep["NEXT" + i] = `deep${i + 1}.dxf`;
  }

  const cut = await ask("deep0.dxf", { xrefs: deep });
  assert.equal(cut.answer.xrefsCapped, true);
}
