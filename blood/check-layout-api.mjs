import assert from "node:assert/strict";
import permit, { xrefs } from "../examples/plan-set/set.ts";
import * as blocks from "../src/blocks.ts";
import { layerKey } from "../src/layers.ts";
import * as layouts from "../src/layouts.ts";
import { fromPaper } from "../src/paper.ts";
import { layoutAPI } from "./layout-api.mjs";

const reference = { ...blocks, ...layouts, layerKey, fromPaper };

const drawing = (refs = []) => ({
  units: "in",
  layers: [{ name: "0", color: 7 }],
  entities: [],
  xrefs: refs,
});

function outcome(fn, args) {
  try {
    return { value: fn(...args) };
  } catch (error) {
    return { error: error.constructor, message: error.message };
  }
}

export function checkLayoutAPI(call) {
  const hits = new Set();
  let completed = 0;
  let retries = 0;
  let size = 0;

  const api = layoutAPI((symbol, bytes, capacity, optional) => {
    assert.equal(symbol, "tsdraft_layout");
    size = bytes.length;
    const reply = call(symbol, bytes, capacity, optional);

    if (reply?.length === 4) retries++;
    else if (reply?.length) {
      completed++;
      hits.add(bytes[0]);
    }

    return reply;
  });

  function check(key, ...args) {
    const expected = outcome(reference[key], args);
    const before = completed;
    const actual = outcome(api[key], args);
    assert.deepEqual(actual, expected, key);
    assert.equal(completed, before + 1, key + " must finish in Blood");

    return actual.value;
  }

  for (const name of [
    "Tree",
    "TÜR",
    "Plan 1",
    "A-101",
    "あ",
    "Model",
    "A^B",
    "A:B",
    "A".repeat(256),
    "",
  ]) {
    check("layerKey", name);
    check("blockHandle", name);
    check("layoutHandles", name);
    check("attributesEndHandle", name);
    check("attributeHandle", name, "NOTE");
    check("attributeDefinitionHandle", name, "NOTE");
  }

  for (const tag of ["", "lower", "TAG", "Æ-1", "TAG\n", "🧭"]) {
    check("attributeHandle", "Id-3", tag);
    check("attributeDefinitionHandle", "Bolt", tag);
  }

  for (const sheet of permit.layouts) {
    assert.equal(check("findLayout", permit, sheet.name.toLowerCase()), sheet);
    check("layoutHandles", sheet.name);

    for (const view of sheet.viewports) check("viewportView", view, "in", permit.units);
  }

  assert.equal(check("findLayout", permit, "none"), undefined);
  const block = permit.blocks[0];
  assert.equal(check("findBlock", permit, block.name), block);
  assert.equal(check("findXref", permit, permit.xrefs[0].name), permit.xrefs[0]);
  check("drawingLayers", permit);
  const given = check("drawnXrefs", permit, xrefs);

  for (const [name, doc] of Object.entries(given)) assert.equal(doc, xrefs[name]);

  // Resolving a name must not read or copy a block's entities.
  const unused = () => {
    throw new Error("unused field");
  };

  const first = {
    name: "Tree",
    get entities() {
      return unused();
    },
  };

  assert.equal(check("findBlock", { blocks: [first, { name: "TREE" }] }, "TREE"), first);
  assert.ok(size < 100);

  const frozen = {
    ...drawing([{ name: "Ref" }, { name: "REF" }]),
    layers: [
      { name: "Wall", color: 2 },
      { name: "0", color: 7 },
    ],
    layouts: [
      {
        viewports: [
          { frozenLayers: ["ref|Wall", "REF|WALL", "missing|Door", "REF|Door", "REF|Bad/Name"] },
        ],
      },
    ],
  };

  const ordered = check("drawingLayers", frozen);
  assert.equal(ordered[0], frozen.layers[1]);
  assert.equal(ordered[1], frozen.layers[0]);
  assert.deepEqual(
    ordered.slice(2).map((l) => l.name),
    ["REF|Wall", "REF|Door"],
  );

  const root = drawing([{ name: "X" }, { name: "Y" }, { name: "__proto__" }]);

  const part = drawing([
    { name: "Owner", attach: true },
    { name: "Base", attach: true },
    { name: "Overlay" },
  ]);

  const previous = drawing();
  const base = drawing();
  const maps = { owner: root, base: previous, BASE: base, overlay: previous };
  const images = { map: new Uint8Array(1000000) };
  const underlays = { page: { width: 12 } };
  const link = { drawing: part, xrefs: maps, images, underlays };
  const links = check("drawnXrefs", root, { x: link, y: link, ["__proto__"]: previous });
  assert.ok(size < 1024);
  assert.equal(links.X.drawing, part);
  assert.equal(links.X.images, images);
  assert.equal(links.X.underlays, underlays);
  assert.equal(links.X.xrefs.Base, base);
  assert.equal(links.Y.xrefs.Base, base);
  assert.notEqual(links.X.xrefs, links.Y.xrefs);
  assert.equal(links["__proto__"], previous);
  const recursive = { drawing: part, xrefs: {} };
  recursive.xrefs.base = recursive;
  check("drawnXrefs", root, { x: recursive });
  check("drawnXrefs", root, undefined);
  check("drawnXrefs", root, { x: undefined, y: { drawing: part, images: 3 } });
  let nested = { drawing: base };

  for (let i = 0; i < 20; i++)
    nested = { drawing: drawing([{ name: "A", attach: true }]), xrefs: { A: nested } };
  check("drawnXrefs", root, { X: nested });

  // Crossing XREF_LOOKS discards previously accepted nested drawings.
  const many = Object.fromEntries(
    Array.from({ length: 4097 }, (_, i) => [i === 0 ? "Base" : "n" + i, base]),
  );

  assert.equal(check("drawnXrefs", root, { X: { drawing: part, xrefs: many } }).X, part);

  const viewport = {
    corner: [0.1234567, -3],
    width: 6.1234567,
    height: 9.8765432,
    center: [-1, 8],
    ratio: 96,
  };

  for (const paper of ["in", "mm"]) {
    for (const units of ["ft", "in", "mm", "cm", "m"]) {
      check("fromPaper", 3 / 32, paper, { units, ratio: 96 });

      for (const twist of [0, 1e-8, 90, -33.3333333, 359.9999998]) {
        const v = check("viewportView", { ...viewport, twist }, paper, units);

        if (v) assert.equal(v.center === v.displayCenter, v.twist === 0);
      }
    }
  }

  for (const change of [
    { ratio: 0 },
    { ratio: 1e-12 },
    { height: 0 },
    { width: -1 },
    { center: [1e103, 0] },
    { frozenLayers: [1] },
  ]) {
    check("viewportView", { ...viewport, ...change }, "in", "in");
  }

  for (const length of [-1, 0, 1e-9, 1e100])
    check("fromPaper", length, "in", { units: "ft", ratio: 96 });
  check("fromPaper", 1, "in", { ratio: -1, units: "cm" });
  check("fromPaper", 1, "m", { ratio: 1, units: "cm" });

  const style = { font: "Arial", widthFactor: 0.8, obliqueAngle: 47.5 };

  const note = {
    kind: "paragraph",
    tag: "NOTE",
    layer: "0",
    style: "Labels",
    value: "Label",
    width: 2.5,
    align: "center",
    valign: "bottom",
    lineSpacing: 1.5,
    lineSpacingStyle: "exactly",
    at: [1, 1],
    rotation: 15,
    height: 0.2,
  };

  for (const definition of [
    note,
    { ...note, kind: "text" },
    { ...note, width: undefined, valign: undefined },
  ]) {
    for (const scale of [
      [1, 1],
      [2, 0.5],
      [-1, 1],
      [2, -3],
    ]) {
      const insert = {
        at: [20, 11],
        scale,
        rotation: -32,
        attributes: {
          NOTE: "actual",
          get UNUSED() {
            return unused();
          },
        },
      };

      const result = check("placeAttribute", definition, style, insert, [1, 2]);
      assert.equal(result.definition, definition);
      const paragraph = check("attributeParagraph", result);

      if (paragraph) {
        assert.equal(paragraph.at, result.at);
        assert.deepEqual(Object.keys(paragraph), Object.keys(blocks.attributeParagraph(result)));
      }

      check("attributeTextStart", definition, style, result);
      check("attributeTextStart", definition);
    }
  }

  const big = "long".repeat(80000);
  const value = check("placeAttribute", note, undefined, { at: [2, 0], attributes: { NOTE: big } });
  assert.equal(value.value, big);
  assert.ok(size < 300);

  // The bridge must stay native across varied rotations, font metrics
  // and both signs of each scale. Seed the checks for repeatable failures.
  let seed = 8721;

  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;

    return seed / 4294967296;
  };

  for (let i = 0; i < 50; i++) {
    const angle = random() * 720 - 360;

    const insert = {
      at: [random(), random()],
      scale: [random() * 4 - 2, random() * 4 - 2],
      rotation: angle,
    };

    const definition = { ...note, kind: i % 2 ? "paragraph" : "text", rotation: random() * 360 };
    const placed = check("placeAttribute", definition, style, insert);
    check("attributeTextStart", definition, style, placed);
    check("viewportView", { ...viewport, twist: angle, ratio: 1 + random() * 350 }, "mm", "ft");
  }

  const manyRefs = Array.from({ length: 70 }, (_, i) => "x|" + i);
  check("drawingLayers", {
    ...frozen,
    xrefs: [{ name: "x" }],
    layouts: [{ viewports: [{ frozenLayers: manyRefs }] }],
  });
  assert.ok(retries > 0);

  for (let op = 1; op <= 16; op++) assert.ok(hits.has(op), "Missing native operation " + op);

  // An accessor is read only by the fallback. Supplying an object twice
  // must still read its referenced file map only once.
  let reads = 0;

  const shared = {
    drawing: part,
    xrefs: {
      get base() {
        reads++;

        return base;
      },
    },
  };

  const tree = api.drawnXrefs(root, { X: shared, Y: shared });
  assert.equal(tree.X.xrefs.Base, base);
  assert.equal(tree.Y.xrefs.Base, base);
  assert.equal(reads, 1);

  const hostile = {
    get blocks() {
      throw new Error("once");
    },
  };

  assert.throws(() => api.findBlock(hostile, "unused"), /once/);
  assert.throws(() => api.viewportView({ ...viewport, height: NaN }, "in", "ft"), RangeError);
  assert.equal(api.layerKey("\ud800"), layerKey("\ud800"));
  const sparse = [first];
  sparse[2] = { name: "After hole" };
  assert.equal(api.findBlock({ blocks: sparse }, "After hole"), undefined);
}
