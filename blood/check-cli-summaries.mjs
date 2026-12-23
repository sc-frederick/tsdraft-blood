import assert from "node:assert/strict";
import * as library from "../src/index.ts";
import {
  layerSummaries,
  blockSummaries,
  insertSummaries,
  dimensionSummaries,
  layoutSummaries,
} from "../cli/src/worker/summaries.ts";
import site from "../examples/site-plan.ts";
import permit, { xrefs } from "../examples/plan-set/set.ts";
import kitchen from "../examples/outdoor-kitchen.ts";
import * as shower from "../examples/shower/shower.ts";
import { full, r12 } from "../test/shape-sweep.ts";
import { dimensionProblems } from "./dimension-cases.mjs";
import { dwgCases } from "./dwg-cases.mjs";
import { cliSummariesAPI } from "./cli-summaries.mjs";

function reference(drawing) {
  return {
    layers: layerSummaries(drawing),
    blocks: blockSummaries(library, drawing),
    inserts: insertSummaries(library, drawing),
    dimensions: dimensionSummaries(library, drawing),
    layouts: layoutSummaries(library, drawing),
  };
}

function mixed(drawing) {
  const symbol = { kind: "insert", block: "symbol", at: [4, -3], layer: "Wall" };

  const detail = {
    ...symbol,
    block: "DETAIL",
    id: "side",
    attributes: { TITLE: "", UNUSED: "?" },
    scale: [-1, 2],
    rotation: 23,
  };

  const view = {
    corner: [1.2345678, 2],
    width: 20,
    height: 10,
    layer: "wall",
    center: [23.1, -8.2222222],
    ratio: 7.5,
  };

  const sheet = {
    name: "Details",
    paper: "ISO A3",
    plotStyle: "acad.ctb",
    entities: [detail, ...drawing.entities],
    viewports: [
      view,
      { ...view, ratio: 0 },
      { ...view, id: "rotated", view: "elevation", layer: "vp", twist: 37 },
      { ...view, layer: "off" },
      { ...view, layer: "frozen" },
    ],
  };

  return {
    ...drawing,
    units: "ft",
    layers: [
      { name: "Wall", color: 5, linetype: "Dashed", lineweight: 0 },
      { name: "VP", color: 1, plot: false },
      { name: "OFF", color: 3, off: true },
      { name: "Frozen", color: 7, frozen: true },
    ],
    blocks: [
      { name: "Symbol", entities: [detail] },
      {
        name: "Detail",
        attributes: [
          { tag: "TITLE", value: "A" },
          { tag: "NO", value: "B" },
        ],
        entities: [symbol],
      },
      { name: "Unused", entities: [symbol] },
    ],
    xrefs: [
      { name: "External", path: "file.dwg" },
      { name: "SYMBOL", path: "ignored.dwg" },
    ],
    entities: [
      symbol,
      { ...detail, layer: "wall" },
      { ...symbol, block: "EXTERNAL" },
      { ...symbol, block: "missing" },
      { ...drawing.entities[0], style: "d" },
      { ...drawing.entities[1], style: "missing" },
    ],
    layouts: [sheet, { ...sheet, name: "Unlisted", paper: "unknown", entities: [symbol] }],
  };
}

export function checkCliSummaries(call) {
  let calls = 0;

  const api = cliSummariesAPI((symbol, ...args) => {
    assert.equal(symbol, "tsdraft_cli_summaries");
    calls++;

    return call(symbol, ...args);
  });

  const cases = dwgCases();

  const drawings = {
    site,
    kitchen,
    shower: shower.default,
    surface: shower.makeShower(true),
    permit,
    ...xrefs,
    r12,
    ...cases,
    // These synthetic fixtures reuse arrays across records. Exercise their
    // ordinary serialized form through the same snapshot gate as the examples.
    full: JSON.parse(JSON.stringify(full)),
    curves: JSON.parse(JSON.stringify(cases.curves)),
    mixed: JSON.parse(JSON.stringify(mixed(cases.dimensions))),
  };

  let number = 0;

  for (const drawing of dimensionProblems()) {
    drawings["dimension problem " + ++number] = drawing;
  }

  for (const [name, drawing] of Object.entries(drawings)) {
    calls = 0;

    const actual = api.drawingSummaries(library, drawing, () =>
      assert.fail("Blood declined " + name),
    );

    const expected = reference(drawing);
    assert.equal(calls, 1, name);

    for (const key of Object.keys(expected)) {
      assert.deepStrictEqual(actual[key], expected[key], name + " " + key);
    }
  }

  let touched = false;

  const unsafe = {
    ...r12,
    get entities() {
      touched = true;

      return [];
    },
  };

  const fallback = (lib, drawn) => {
    assert.equal(lib, library);

    return drawn;
  };

  calls = 0;
  assert.equal(api.drawingSummaries(library, unsafe, fallback), unsafe);
  assert.equal(touched, false);
  assert.equal(calls, 0);
  assert.equal(cliSummariesAPI(() => undefined).drawingSummaries(library, site, fallback), site);
}
