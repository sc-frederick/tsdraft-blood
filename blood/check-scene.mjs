// Run with the standalone CLI. --examples also checks every sheet and loaded xref.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createDrawing, fromJSON, toSVG } from "../src/index.ts";

const binary = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/tsdraft-blood"));
const temp = mkdtempSync(join(tmpdir(), "tsdraft-scene-"));
let count = 0;

function compare(name, drawing, xrefs) {
  const input = JSON.stringify(drawing);
  const model = fromJSON(input);
  const refs = [];
  if (xrefs) {
    const path = join(temp, "references.json");
    writeFileSync(path, JSON.stringify(xrefs));
    refs.push("--xrefs", path);
  }
  for (const layout of [undefined, ...(model.layouts ?? []).map((l) => l.name)]) {
    const options = layout === undefined ? [] : ["--layout", layout];
    const expected = toSVG(model, { layout, xrefs });
    const { stdout, stderr, status } = spawnSync(binary, ["svg", ...options, ...refs, "-"], {
      input,
      encoding: "utf8",
      maxBuffer: 128 * 1024 * 1024,
    });
    const title = name + " " + (layout ?? "model");
    if (status !== 0) throw Error(title + " failed (" + status + ") " + stderr);
    if (stdout !== expected) {
      let offset = 0;
      while (stdout[offset] === expected[offset]) offset++;
      const around = (s) => s.slice(Math.max(0, offset - 60), offset + 120);
      throw Error(
        title +
          " differs at " +
          offset +
          "\nnative " +
          around(stdout) +
          "\nsource " +
          around(expected),
      );
    }
    count++;
  }
}

try {
  const d = createDrawing();
  compare("empty", d.build());
  d.layer("CUT", { color: 3, lineweight: 0.35 });
  d.layer("VIEW", { plot: false });
  d.textStyle({ name: "Notes", font: "Arial", widthFactor: 0.85, obliqueAngle: 12 });
  d.block("PIN", { base: [1, 2] }, () => {
    d.circle([1, 2], 0.125);
    d.attribute("TAG", [1.5, 2], { value: "A", height: 0.25, style: "Notes" });
  });
  d.block("ROW", {}, () => d.insert("pin", [1, 1], { attributes: { TAG: "A&B" } }));
  d.layer("CUT", () => {
    d.rect([0, 0], 8, 4, { radius: 0.25 });
    d.insert("row", [4, 2], { id: "Row", scale: [-2, 1], rotation: 15 });
    d.arc([2, 3], 0.75, 300, 205);
    d.text([1, 1], "%%c 1.25", { height: 0.2, style: "Notes", align: "center" });
  });
  d.layout("M-01", { paper: "ANSI A" }, (sheet) => {
    d.layer("VIEW", () => sheet.viewport([0.5, 1], 10, 6, { center: [4, 2], ratio: 1, twist: 12 }));
    d.text([0.5, 0.5], "M-01", { height: 0.2 });
  });
  compare("nested inserts", d.build());
  const marks = createDrawing({ pointStyle: { figure: "plus", square: true, circle: true } });
  marks.point([1, 2], { rotation: 20 });
  marks.ellipse([1, 2], [2, 1], 0.5);
  marks.ellipse([5, 2], [0, 2], 0.75, { startParameter: 250, endParameter: 90 });
  marks.controlSpline(
    [
      [0, 0],
      [1, 2],
      [3, 2],
    ],
    { degree: 2 },
  );
  marks.controlSpline(
    [
      [0, 1],
      [1, 2],
      [3, 2],
    ],
    { degree: 2, weights: [1, Math.SQRT1_2, 1] },
  );
  marks.spline([
    [0, 0],
    [2, 1],
    [3, 0],
    [4, 3],
  ]);
  marks.wipeout([
    [0, 0],
    [0, 1],
    [1, 1],
  ]);
  marks.paragraph("First line\nSecond line\nThird line", {
    at: [2, 1],
    width: 2,
    height: 0.15,
    columns: { count: 2, height: 0.5, gutter: 0.15 },
  });
  marks.paragraph("NOTE", { at: [1, 1], height: 0.15, mask: {} });
  marks.layout("Curves", { paper: "ANSI A" }, (sheet) => {
    sheet.viewport([0.5, 0.5], 9, 6, { center: [3, 1], ratio: 1 });
  });
  compare("curves and marks", marks.build());
  const files = createDrawing();
  files.image("base/aerial.png", [1, 2], {
    pixels: [200, 150],
    width: 6,
    rotation: 17,
    clip: [
      [1, 3],
      [3, 4],
    ],
  });
  files.underlay("plans/main.pdf", [2, 6], { page: "3", pageSize: [11, 8.5], scale: 0.4 });
  files.underlay("plans/base.pdf", [4, 2], { pageSize: [11, 8.5], rotation: 20, on: false });
  compare("missing files", files.build());
  const host = createDrawing();
  host.xref("BASE", "base.dwg");
  host.insert("BASE", [12, 3]);
  host.insert("BASE", [20, 5], { rotation: 30 });
  const site = createDrawing();
  site.layer("GRID", { color: 2 });
  site.layer("GRID", () => site.line([0, 0], [5, 2]));
  site.xref("LOCAL", "details.dwg", { attach: true });
  site.insert("LOCAL", [2, 1]);
  const detail = createDrawing();
  detail.circle([0, 0], 0.2);
  const rotated = createDrawing();
  rotated.xref("CORNER", "corner.dwg");
  rotated.insert("CORNER", [5, 7], { rotation: 45, scale: [2, 1] });
  const corner = createDrawing();
  corner.line([0, 0], [2, 0]);
  corner.line([2, 0], [2, 3]);
  compare("rotated xref bounds", rotated.build(), { CORNER: corner.build() });
  compare("unloaded xref", host.build());
  compare("nested xref", host.build(), {
    BASE: { drawing: site.build(), xrefs: { LOCAL: detail.build() } },
  });
  for (const path of process.argv.slice(3)) {
    if (path === "--examples") {
      for (const name of ["outdoor-kitchen", "shower/shower", "site-plan", "plan-set/set"]) {
        const example = await import("../examples/" + name + ".ts");
        compare(name, example.default, example.xrefs);
      }
    } else compare(path, fromJSON(readFileSync(path, "utf8")));
  }
  console.log("Matched " + count + " native SVG pictures byte for byte.");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
