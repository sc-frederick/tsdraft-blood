import assert from "node:assert/strict";
import { DrawingError, fromJSON, lint } from "../src/index.ts";
import { dimensionCases, dimensionProblems } from "./dimension-cases.mjs";
import { lintAPI } from "./lint.mjs";

const zero = { name: "0", color: 7 };
const point = [0, 0];
const drawing = { format: 0, units: "in", dxf: "R2018", layers: [zero], entities: [] };
const line = { kind: "line", layer: "0", from: point, to: [4, 3] };
const circle = { kind: "circle", layer: "0", center: point, radius: 1 };
const insert = { kind: "insert", layer: "0", block: "BORE", at: point };

const style = {
  name: "SHOP",
  textHeight: 0.125,
  arrowSize: 0.1,
  extensionOffset: 0.04,
  extensionBeyond: 0.08,
  textGap: 0.04,
  precision: 3,
};

const dimension = {
  kind: "linear-dimension",
  style: "SHOP",
  layer: "NOTES",
  from: [0, 0.25],
  to: [8, 0.25],
  line: [0, -0.5],
};

const leader = {
  kind: "leader",
  style: "NOTE",
  layer: "NOTES",
  at: [1.5, 4.5],
  text: ["4X DIA 0.250 THRU"],
  shafts: [[[0.575, 3.6]]],
};

const view = {
  id: "front",
  layer: "WINDOW",
  corner: [0.5, 1.25],
  width: 10,
  height: 6.75,
  center: [4, 2],
  ratio: 1,
};

const sheet = {
  name: "M-01",
  paper: "ANSI A",
  plotStyle: "monochrome.ctb",
  viewports: [view],
  entities: [
    {
      kind: "text",
      layer: "0",
      height: 0.2,
      at: [0.5, 0.53],
      rotation: 0,
      value: "MOUNTING PLATE",
    },
  ],
};

const plate = {
  ...drawing,
  layers: [
    zero,
    { name: "STEEL", color: 3, lineweight: 0.35 },
    { name: "NOTES", color: 2 },
    { name: "WINDOW", color: 7, plot: false },
  ],
  dimensionStyles: [style],
  leaderStyles: [{ name: "NOTE", textHeight: 0.125, arrowSize: 0.1, landing: 0.25, gap: 0.05 }],
  blocks: [{ name: "BORE", entities: [{ ...circle, radius: 0.125 }] }],
  entities: [
    {
      kind: "polyline",
      layer: "STEEL",
      closed: true,
      points: [point, [8, 0], [8, 4], [0, 4]],
      bulges: [0.1, 0, 0, 0],
    },
    ...[
      [0.5, 0.5],
      [0.5, 3.5],
      [7.5, 0.5],
      [7.5, 3.5],
    ].map((at) => ({ ...insert, layer: "STEEL", at })),
    dimension,
    leader,
  ],
  layouts: [sheet],
};

export function* lintCases() {
  yield drawing;
  yield plate;
  yield { ...plate, dxf: "R12" };

  const views = [
    { ...view, id: "far", layer: "0", center: [500, 300], twist: 37 },
    { ...view, id: "near", layer: "0", center: [26, 4], twist: 15 },
  ];

  const details = [{ ...sheet, viewports: views }];

  const nested = {
    ...drawing,
    blocks: [
      { name: "Assembly", base: [4, 3], entities: [{ ...insert, at: [4, 3], rotation: -45 }] },
      { name: "BORE", entities: [line, circle] },
    ],
    entities: [{ ...insert, block: "Assembly", rotation: 45, at: [25, 4] }],
    layouts: details,
  };

  yield nested;
  yield { ...nested, blocks: [{ name: "Assembly", entities: [] }] };
  yield { ...nested, entities: [{ ...insert, block: "MISSING" }] };
  yield {
    ...drawing,
    layouts: details,
    xrefs: [{ name: "BORE", path: "part.dwg" }],
    entities: [{ ...insert, at: [500, 300] }],
  };
  yield { ...plate, layouts: details };
  yield { ...drawing, entities: sheet.entities, layouts: details };

  const glyph = { glyph: 25, file: "fence.shx", after: 0, scale: -1 };
  const fence = { name: "Fence", description: "", pattern: [1, -1], marks: [glyph] };

  for (const mark of [glyph, { ...glyph, glyph: "GAP" }, { ...glyph, file: " " }]) {
    yield {
      ...drawing,
      linetypes: [{ ...fence, marks: [mark] }],
      entities: [{ ...line, linetype: "FENCE" }],
    };
  }

  const mask = Array.from({ length: 128 }, (_, i) => [
    Math.cos((i * Math.PI) / 64),
    Math.sin((i * Math.PI) / 64),
  ]);

  const crossed = [...mask];
  [crossed[7], crossed[8]] = [mask[8], mask[7]];
  yield {
    ...drawing,
    entities: [mask, crossed].map((points) => ({ kind: "wipeout", layer: "0", points })),
  };

  const jog = {
    kind: "jogged-radius-dimension",
    layer: "0",
    style: "SHOP",
    center: point,
    point: [10, 0],
    jog: [1, 1],
    start: [0, 2],
  };

  const placed = { ...dimension, layer: "0", textAt: [4, 1] };

  for (const settings of [
    { radialText: "horizontal", jogAngle: 30 },
    { textFit: "outside", textMove: "free" },
    { units: "architectural", fraction: "stacked", fractionScale: 0.75 },
  ]) {
    yield {
      ...drawing,
      dimensionStyles: [{ ...style, ...settings }],
      entities: [
        jog,
        { ...jog, jog: [9.9, 0] },
        placed,
        { ...placed, textBelow: "SIDE" },
        { ...dimension, layer: "0", to: [0.125, 0.25], textBelow: "BASE" },
      ],
    };
  }

  yield {
    ...drawing,
    units: "bad",
    layers: [],
    pointStyle: { figure: "bad", size: -1 },
    underlayFrame: 1,
  };
  yield {
    ...drawing,
    layers: [
      { ...zero, frozen: true },
      { name: "Straße", color: 7 },
      { name: "STRASSE", color: 0 },
      { name: "strasse", color: 4 },
    ],
    entities: [
      { ...line, layer: "unknown", id: "Run" },
      { ...circle, id: "RUN", radius: -1 },
    ],
  };
  yield {
    ...drawing,
    blocks: [
      { name: "BORE", entities: [{ ...insert, block: "B" }] },
      { name: "B", entities: [insert] },
    ],
    xrefs: [{ name: "site", path: "survey.dxf" }],
  };
  yield {
    ...drawing,
    blocks: [
      {
        name: "A",
        entities: [line],
        attributes: [{ tag: "NUM", layer: "0", value: "42", at: point, rotation: 0, height: 1 }],
      },
    ],
    entities: [
      { ...insert, block: "a", id: "part", attributes: { NUM: "1", UNUSED: "%%" } },
      insert,
    ],
  };
  yield {
    ...drawing,
    linetypes: [{ name: "Dash", description: "", pattern: [0.5, -0.25] }],
    textStyles: [{ name: "Note", font: "Arial" }],
    entities: [
      {
        ...sheet.entities[0],
        style: "note",
        value: "%% \\P",
        align: "middle",
        valign: "top",
        linetype: "dash",
      },
    ],
  };

  for (const dxf of ["R2018", "R12"]) {
    yield {
      ...drawing,
      dxf,
      linetypeScale: 0,
      layers: [{ ...zero, locked: true, lineweight: 0.32, linetype: "ByLayer" }],
      entities: [
        {
          ...line,
          from: [4, 3],
          id: "bad id",
          lineweight: "Default",
          color: [255, 255, 256],
          transparency: 91,
        },
        { ...line, to: [1e-9, 0], linetype: "bad", linetypeScale: 0 },
        { kind: "arc", layer: "0", center: point, radius: 1, startAngle: 1e-8, endAngle: 0 },
        { kind: "ellipse", layer: "0", center: point, majorAxis: point, ratio: 0 },
        {
          kind: "polyline",
          layer: "0",
          points: [point, point],
          closed: false,
          width: -1,
          bulges: [],
          widths: [[0, -1]],
        },
      ],
    };
  }

  yield {
    ...drawing,
    layouts: [
      { ...sheet, viewports: [view, { ...view, ratio: 0 }] },
      { ...sheet, name: "m-01" },
    ],
  };
  yield { ...drawing, entities: [dimension, leader] };
  const arrows = ["dot", "open", "none"];
  yield {
    ...plate,
    layouts: [],
    leaderStyles: arrows.map((arrowhead, i) => ({
      ...plate.leaderStyles[0],
      name: "L" + i,
      arrowhead,
    })),
    entities: arrows.map((_, i) => ({
      ...leader,
      style: "L" + i,
      shaft: "curved",
      shafts: [
        [
          [0, -2],
          [-5, 4],
          [1, 4],
          [-1, 7],
        ],
      ],
    })),
  };
  const symbol = { kind: "leader", layer: "0", style: "NOTE", at: [2, 2], shafts: [[[1, 1]]] };
  yield {
    ...plate,
    layouts: [],
    leaderStyles: [
      { ...plate.leaderStyles[0], block: "BORE", blockScale: 0.5, blockConnection: "insertion" },
    ],
    entities: [
      symbol,
      { ...symbol, block: "OTHER" },
      { ...symbol, frame: true },
      { ...symbol, attributes: { UNKNOWN: "1" } },
    ],
  };
  yield {
    ...plate,
    entities: [
      { ...dimension, to: dimension.from },
      { ...dimension, to: [0.01, 0] },
      { ...leader, shafts: [] },
      { ...leader, farShafts: [[[7, 1]]], frame: true },
      {
        ...leader,
        farShafts: [
          [
            [1, 1],
            [1, 1],
          ],
        ],
      },
    ],
    layouts: [],
  };
  yield {
    ...drawing,
    dimensionStyles: [
      { ...style, textStyle: "absent", prefix: "%%" },
      { ...style, precision: -1 },
    ],
  };

  const image = {
    kind: "image",
    path: "ref/a.png",
    pixels: [64, 32],
    at: point,
    width: 2,
    height: 1,
    layer: "0",
  };

  const paragraph = {
    kind: "paragraph",
    at: point,
    height: 0.1,
    width: 3,
    rotation: 0,
    layer: "0",
    value: "A\\PB\\N",
  };

  yield {
    ...drawing,
    entities: [
      ...["C:\\Plans", "..\\Parts", "\\S1/2;", "{\\Kpart}", "A\\\\P"].map((value) => ({
        ...sheet.entities[0],
        value,
      })),
      ...["\\T1;", "\\H0;", "\\Z", "\\FNoSuchFont;", "\\fArial|i1;", "\\pxqZ;"].map((value) => ({
        ...paragraph,
        value,
      })),
    ],
  };

  const tri = [point, [1, 0], [0, 1]];
  const spline = { kind: "spline", layer: "0" };
  yield {
    ...drawing,
    entities: [
      { kind: "hatch", layer: "0", loops: [{ points: tri }, { points: [point, point] }] },
      { kind: "wipeout", layer: "0", points: [point, [1, 1], [1, 0], [0, 1]] },
      { ...spline, fitPoints: tri, closed: true },
      {
        ...spline,
        controlPoints: [
          [0, 0],
          [1, 2],
          [2, 0],
          [3, 2],
          [0, 0],
          [1, 2],
          [2, 0],
        ],
        degree: 3,
        closed: true,
        knots: [-3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7],
      },
      { ...spline, fitPoints: [point, point], startTangent: point },
      { ...spline, controlPoints: tri, degree: 2, knots: [0, 0, 0, 1, 1, 1], closed: true },
      { ...spline, controlPoints: tri, degree: 2, knots: [0, 0, 1, 0, 0, 0], weights: [0, 1, 2] },
      image,
      { ...image, path: "ref\\a.png", pixels: [32, 32], invertClip: true },
      {
        kind: "underlay",
        path: "../doc.pdf",
        page: "0",
        pageSize: [8.5, 11],
        at: point,
        layer: "0",
        fade: 81,
      },
      paragraph,
      { ...paragraph, value: "🚀" },
      { ...image, clip: tri, invertClip: true },
      { ...image, clip: [point, [1, 1]], rotation: 45 },
      {
        kind: "underlay",
        path: "ref.pdf",
        pageSize: [8.5, 11],
        layer: "0",
        at: point,
        clip: [point, point, point],
      },
      { ...paragraph, value: "a\nb", mask: true, columns: { height: 1, count: 2 } },
    ],
  };
  const note = { layer: "0", style: "SHOP" };
  yield {
    ...drawing,
    dimensionStyles: [style],
    entities: [
      { ...note, kind: "radius-dimension", center: point, point },
      { ...note, kind: "diameter-dimension", center: point, point: [2, 1] },
      {
        ...note,
        kind: "ordinate-dimension",
        axis: "x",
        origin: point,
        feature: point,
        leaderEnd: [2, 1],
      },
      { ...dimension, angle: 30, layer: "0", textBelow: "SLOT" },
      { ...note, kind: "angular-dimension", vertex: point, from: [4, 0], to: [0, 4], at: [5, 5] },
      {
        ...note,
        kind: "arc-length-dimension",
        center: point,
        radius: 10,
        startAngle: 30,
        endAngle: 120,
        at: [0, 13],
      },
      {
        ...note,
        kind: "ordinate-dimension",
        axis: "y",
        origin: point,
        feature: [6, -5],
        leaderEnd: [9, 8],
        textAt: [10, 2],
      },
    ],
  };
  yield {
    ...drawing,
    xrefs: [{ name: "Map", path: "map.dwg" }],
    entities: [line, { ...insert, block: "map" }],
    layouts: [
      {
        ...sheet,
        viewports: [{ ...view, layer: "0", twist: 12, frozenLayers: ["map|Roads"] }],
        links: [
          { at: "lost", layout: "X" },
          { at: [0, 0, 2, 1], layout: "M-01", view: [3, 0, 1, 0] },
        ],
      },
    ],
  };
  yield { ...drawing, blocks: [{ name: "BORE", entities: [insert] }], entities: [insert] };

  const schedule = {
    kind: "table",
    layer: "0",
    style: "schedule",
    at: point,
    title: "DOORS",
    columns: [2.75, 1.25],
    header: ["DESCRIPTION", "COUNT"],
    rows: [
      [{ text: "EXTERIOR" }, { text: "3", align: "right" }],
      [{ text: "END", columnSpan: 2 }, null],
    ],
  };

  const hatch = { kind: "hatch", layer: "0", loops: [{ points: tri }] };

  const tag = {
    layer: "0",
    tag: "NOTE",
    at: point,
    kind: "paragraph",
    rotation: 15,
    value: "DRAIN",
    height: 0.2,
    width: 2,
  };

  yield {
    ...drawing,
    blocks: [{ name: "BORE", attributes: [tag], entities: [circle] }],
    entities: [
      { ...insert, scale: [-2, 3], rotation: 30, attributes: { NOTE: "GROUND\\PLEVEL" } },
      { ...insert, attributes: { NOTE: "FLOOR\\N" } },
    ],
  };
  yield {
    ...drawing,
    textStyles: [{ name: "Label", font: "Arial" }],
    tableStyles: [{ name: "Schedule", textHeight: 0.125, header: { textStyle: "Label" } }],
    entities: [
      { ...schedule, header: ["%%c", "%%d"], rows: [[{ text: "%%c" }, "%%d"]] },
      { ...schedule, columns: [0.01, 1], title: "%%c" },
    ],
  };
  yield {
    ...drawing,
    tableStyles: [{ name: "Schedule", textHeight: 0.125 }],
    blocks: [
      { name: "BORE", entities: [circle] },
      { name: "Assembly", entities: [{ ...insert, rotation: 26 }] },
    ],
    entities: [
      { ...schedule, rows: [[{ block: "Assembly" }, { block: "Bore", blockScale: 0.5 }]] },
      { ...schedule, rows: [[{ block: "unknown" }, "0"]] },
    ],
  };
  yield {
    ...drawing,
    linetypes: [
      {
        name: "WATER",
        description: "W",
        pattern: [1, -1],
        marks: [{ text: "W", style: "LABEL", after: 1, height: 0.1 }],
      },
    ],
    tableStyles: [{ name: "Schedule", textHeight: 0.125, header: { lineweight: 0.35 } }],
    patterns: [{ name: "Lines", lines: [{ angle: 30, base: point, offset: [0, 1] }] }],
    entities: [
      schedule,
      { ...schedule, rows: [[{ columnSpan: 2 }, "covered"]] },
      { ...schedule, columns: [0.01, 1] },
      { ...hatch, pattern: { name: "LINES", scale: 3 } },
      { ...hatch, pattern: { spacing: 1e-6, crossed: true } },
      { ...hatch, gradient: { name: "linear", color: [0, 0, 0], tint: 2 } },
    ],
  };
  yield {
    ...drawing,
    textStyles: [{ name: "Notes", font: "Arial" }],
    dimensionStyles: [
      {
        ...style,
        textStyle: "Notes",
        textPlacement: "centered",
        arrowhead: "architectural-tick",
        units: "architectural",
      },
    ],
    entities: [
      { ...dimension, layer: "0" },
      { ...dimension, layer: "0", to: [0.1, 0] },
      { ...dimension, layer: "0", to: [1e50, 0] },
    ],
  };
  yield* Object.values(dimensionCases());
  yield* dimensionProblems();
}

function read(readJSON, json) {
  try {
    return readJSON(json);
  } catch (error) {
    assert.ok(error instanceof DrawingError);

    return error.diagnostics;
  }
}

export function checkLint(engine) {
  for (const value of lintCases()) {
    const json = JSON.stringify(value);
    assert.deepStrictEqual(engine.lintJSON(json), lint(value));
    assert.deepStrictEqual(engine.lint(value), lint(value));
    assert.deepStrictEqual(read(engine.fromJSON, json), read(fromJSON, json));
  }

  const fallback = lintAPI(() => undefined);
  const json = JSON.stringify(plate);
  assert.deepStrictEqual(fallback.fromJSON(json), plate);
  assert.deepStrictEqual(fallback.lintJSON(json), lint(plate));
  const unsupported = { ...drawing, entities: [{ kind: "unknown" }] };
  assert.deepStrictEqual(engine.lintJSON(JSON.stringify(unsupported)), lint(unsupported));
  const noCall = lintAPI(() => assert.fail("object passed through the byte adapter"));

  const proxy = new Proxy(drawing, {
    get(target, key) {
      assert.notEqual(key, "toJSON");

      return target[key];
    },
  });

  assert.deepStrictEqual(noCall.lintJSON(proxy), lint(proxy));
  assert.equal(noCall.fromJSON(proxy), proxy);
  assert.equal(engine.fromJSON(drawing), drawing);
  assert.deepStrictEqual(
    engine.lintJSON(JSON.stringify(plate), { version: "R12" }),
    lint(plate, { version: "R12" }),
  );
}
