// Exercise the release entry point directly so a JS fallback cannot hide
// a declined small picture. Run from blood/ after build.sh.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import site from "../examples/site-plan.ts";
import { createDrawing, toSVG } from "../src/index.ts";
import { outputBytes } from "./export-model.mjs";
import { nativeEngine } from "./native.mjs";
import { wasmEngine } from "./wasm.mjs";

const plain = createDrawing({ units: "in" }).build();
const line = { kind: "line", layer: "0", from: [0, 0], to: [1, 1] };
const insert = (block, x = 0, layer = "0") => ({ kind: "insert", block, at: [x, 0], layer });

function nested(drawing, depth, leaf = line) {
  const blocks = [...(drawing.blocks ?? []), { name: "Row0", base: [0, 0], entities: [leaf] }];

  for (let i = 1; i <= depth; i++) {
    const name = "Row" + (i - 1);
    blocks.push({ name: "Row" + i, base: [0, 0], entities: [insert(name), insert(name, 1)] });
  }

  return { ...drawing, blocks, entities: [...drawing.entities, insert("Row" + depth)] };
}

const huge = nested(site, 24);

const lettering = nested(site, 24, {
  kind: "text",
  layer: "0",
  at: [0, 0],
  height: 1,
  value: "A".repeat(100_000),
  rotation: 0,
});

const repeated = nested(plain, 24);

assert.throws(() => toSVG(huge), /it stopped at insert/);

const small = nested(plain, 4);
const base = { ...plain, xrefs: [{ name: "BASE", path: "base.dwg" }], entities: [insert("BASE")] };

const sheet = {
  name: "Letter",
  paper: "ANSI A",
  entities: [],
  viewports: [{ corner: [1, 1], width: 5, height: 4, ratio: 1, center: [0, 0], layer: "0" }],
};

function check(driver, call) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  function picture(drawing, options = {}, refs) {
    const settings = { format: "svg", ...options };

    return outputBytes(
      call,
      JSON.stringify(drawing),
      JSON.stringify(refs),
      settings,
      undefined,
      encoder.encode(JSON.stringify(settings)),
    );
  }

  function compare(label, drawing, options = {}, xrefs) {
    const bytes = picture(drawing, options, xrefs);
    assert.ok(bytes, driver + " declined " + label);
    assert.equal(decoder.decode(bytes), toSVG(drawing, { ...options, xrefs }), label);
  }

  compare("nested", small);
  compare("cropped", small, { view: [3000, 3000, 3010, 3010] });
  compare("sheet", { ...small, layouts: [sheet] }, { layout: sheet.name });
  compare("unloaded", base);
  compare("loaded", base, {}, { BASE: small });
  const overlay = { ...base, xrefs: [{ name: "MAP", path: "map.dwg" }], entities: [insert("MAP")] };
  compare("nested overlay", base, {}, { BASE: { drawing: overlay, xrefs: { MAP: repeated } } });

  const hidden = {
    ...repeated,
    layers: [
      ...plain.layers,
      { name: "N", color: 1, plot: false },
      { name: "F", color: 2, frozen: true },
    ],
    entities: [line, insert("Row24", 0, "N"), insert("Row24", 5, "F")],
  };

  compare("hidden branches", hidden);

  // One visit per insert and leaf. At depth 20, measurement alone fits,
  // but measurement plus the uncropped output pass exceeds the limit.
  for (const [label, drawing, options, refs] of [
    ["site", huge],
    ["long text", lettering],
    ["both passes", nested(plain, 20)],
    ["plot override", hidden, { drawNoPlot: true }],
    ["loaded xref", base, {}, { BASE: repeated }],
    [
      "paper",
      { ...repeated, entities: [], layouts: [{ ...sheet, entities: [insert("Row24")] }] },
      { layout: sheet.name },
    ],
  ]) {
    const start = performance.now();
    assert.equal(picture(drawing, options, refs), undefined, driver + " " + label);
    const ms = performance.now() - start;
    assert.ok(ms < 5000, driver + " spent " + ms + " ms expanding " + label);
    console.log(driver, label, ms.toFixed(1) + " ms");
  }
}

check(
  "native",
  nativeEngine((call) => call),
);

const wasm = readFileSync(new URL("./dist/tsdraft.wasm", import.meta.url));

check("wasm", await wasmEngine(wasm, (call) => call));
