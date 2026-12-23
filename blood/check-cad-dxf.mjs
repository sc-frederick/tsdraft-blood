// Run with the standalone CLI. Optional trailing arguments are paths to
// native builder output or other format-0 models to compare in full.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createDrawing, fromJSON, toDXF } from "../src/index.ts";
import { PAPERS } from "../src/papers.ts";
import { FONTS } from "../src/fonts.ts";

const binary = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/tsdraft-blood"));
let count = 0;

function compare(name, drawing) {
  const input = JSON.stringify(drawing);
  const expected = toDXF(fromJSON(input));
  const { stdout, stderr, status } = spawnSync(binary, ["write", "-"], {
    input,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  assert.equal(status, 0, name + ": " + stderr);
  if (stdout !== expected) {
    let at = 0;
    while (stdout[at] === expected[at]) at++;
    const around = (s) => s.slice(Math.max(0, at - 52), at + 84);
    assert.equal(around(stdout), around(expected), name + " at offset " + at);
  }
  count++;
}

const base = {
  format: 0,
  units: "in",
  dxf: "R2018",
  layers: [{ name: "0", color: 7 }],
  entities: [],
};
compare("empty", base);
const edge = { kind: "line", layer: "0", from: [1.2345675, -0.0000004], to: [9, 7] };
compare("line", { ...base, entities: [edge] });
compare("extreme coordinates", {
  ...base,
  entities: [
    {
      ...edge,
      id: "Edge-1",
      from: [-9.999999999999998e99, 1e21],
      to: [4503599627.370495, 5000000000.1],
    },
  ],
});

const d = createDrawing({
  units: "ft",
  linetypeScale: 1.5,
  pointStyle: { figure: "cross", square: true, size: { percent: 2 } },
});
d.linetype({ name: "FINE", pattern: [0.125, -0.0625], description: "A^B" });
d.layer("WALL-É", { color: 6, lineweight: 0.25, locked: true, linetype: "fine" });
d.layer("VIEW", { color: 2, plot: false });
d.layer("WALL-É", () => {
  d.line([0, 0], [6, 8], {
    id: "Side",
    color: [11, 113, 225],
    transparency: 70,
    lineweight: "ByBlock",
    linetype: "fine",
    linetypeScale: 1.25,
  });
  d.circle([2, 3], 0.25, { color: "ByBlock", transparency: "ByBlock" });
  d.arc([1, 2], 3, 359.9999999, 88);
  d.point([-1, 0], { rotation: 25 });
  d.polyline(
    [
      [1, 2],
      [6, 3],
      [5, -1],
    ],
    false,
    {
      widths: [
        [0.3, 0.1],
        [0.1, 0.4],
      ],
      bulges: [0.5, -0.25],
      linetypeGeneration: true,
    },
  );
  d.hatch([
    [0, 0],
    [1, 0],
    [0, 1],
  ]);
  d.ellipse([4, 2], [3, 1], 0.6, { startParameter: 270, endParameter: 40 });
});
compare("geometry", d.build());

for (const font of Object.keys(FONTS)) {
  const t = createDrawing();
  t.textStyle({ name: "Notes", font, widthFactor: 0.9, obliqueAngle: 10 });
  t.text([3, 4], "Ø^ \\U+00C0 A_g", {
    height: 1.15,
    rotation: 22,
    style: "notes",
    align: "middle",
  });
  compare(font, t.build());
}

const b = createDrawing({ units: "mm" });
b.textStyle({ name: "N", font: "Arial", widthFactor: 0.875, obliqueAngle: -5 });
b.block("Étage", { base: [1, 2] }, () => {
  b.circle([0, 0], 1.5);
  b.attribute("TAG", [2, 2], {
    value: "Ø",
    prompt: "Tag^",
    height: 0.2,
    align: "center",
    style: "N",
  });
  b.attribute("NUM", [4, 0], { value: "99", rotation: 25, valign: "top" });
});
b.block("GROUP", {}, () =>
  b.insert("étage", [1, 4], { rotation: 35, attributes: { TAG: "Upper" } }),
);
b.insert("GROUP", [8, 3], { rotation: 50 });
b.insert("Étage", [3, 4], { id: "Spot", scale: [-2, 3], rotation: 30, attributes: { TAG: "A^B" } });
compare("nested mirrored inserts", b.build());
b.xref("BASE", "site.dwg", { attach: true });
b.insert("base", [1, 2]);
b.layer("VIEWS", { plot: false });
for (const [i, paper] of Object.keys(PAPERS).entries()) {
  b.layout("P-" + i, { paper }, (sheet) => {
    if (i % 3 === 1) return;
    b.layer("VIEWS", () =>
      sheet.viewport([1, 1], 4, 5, {
        center: [4, 2],
        ratio: 25,
        twist: 12,
        frozenLayers: ["base|Site"],
      }),
    );
    b.insert("GROUP", [1, 1]);
    b.line([0, 1], [5, 2]);
  });
}
compare("all paper sizes and xref layers", b.build());

for (const path of process.argv.slice(3)) compare(path, fromJSON(readFileSync(path, "utf8")));
console.log("Checked " + count + " native R2018 files byte for byte.");
