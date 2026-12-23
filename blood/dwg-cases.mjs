// Small drawings that between them hold each kind of entity, style and object of a DWG.
import { createDrawing } from "../src/index.ts";

const layers = [
  { name: "0", color: 7 },
  { name: "A", color: 3 },
];

const base = (fields) => ({
  format: 0,
  dxf: "R2018",
  units: "ft",
  layers,
  entities: [],
  ...fields,
});

const on = (entity) => ({ layer: "A", ...entity });

function outlines() {
  const points = [
    [0, 0],
    [5, 0],
    [5, 5],
  ];

  return base({
    entities: [
      on({ kind: "line", from: [0, 0], to: [10, 5] }),
      on({ kind: "circle", center: [1, 2], radius: 3 }),
      on({ kind: "arc", center: [1, 2], radius: 3, startAngle: 30, endAngle: 200 }),
      on({ kind: "arc", center: [-8, 2], radius: 0.000001, startAngle: 270, endAngle: 0 }),
      on({ kind: "polyline", points, closed: true, width: 0.1, linetypeGeneration: true }),
      on({ kind: "polyline", points, closed: false, bulges: [1, 0] }),
      on({
        kind: "polyline",
        points,
        closed: false,
        widths: [
          [0.1, 0.2],
          [0, 0],
        ],
      }),
      on({ kind: "point", at: [2, 3], rotation: 30 }),
    ],
  });
}

function looks() {
  const line = on({ kind: "line", from: [0, 0], to: [1, 1] });

  return base({
    layers: [...layers, { name: "Ünicode", color: 5, off: true, linetype: "D", lineweight: 0.5 }],
    linetypes: [{ name: "D", description: "dash", pattern: [0.5, -0.25] }],
    entities: [
      { ...line, color: 1, lineweight: 0.5, linetype: "D", linetypeScale: 2, transparency: 40 },
      {
        ...line,
        color: [10, 20, 30],
        linetype: "Continuous",
        transparency: "ByBlock",
        lineweight: "ByBlock",
      },
      { ...line, color: "ByBlock", linetype: "ByBlock", id: "named" },
    ],
  });
}

function texts() {
  const text = on({ kind: "text", at: [1, 1], rotation: 0, height: 1 });
  const note = on({ kind: "paragraph", at: [1, 1], height: 1 });

  return base({
    textStyles: [
      { name: "S", font: "Arial", widthFactor: 0.8 },
      { name: "R", font: "romans.shx", obliqueAngle: -10 },
    ],
    entities: [
      { ...text, value: "Hello é 界 \\M+12345" },
      { ...text, value: "Mid", align: "middle", rotation: 30, style: "S" },
      { ...text, value: "Rx", align: "right", valign: "top", style: "R" },
      { ...note, rotation: 0, width: 10, value: "Some text that wraps\\Pover lines" },
      { ...note, value: "x", mask: true, align: "center", valign: "middle", rotation: 45 },
      {
        ...note,
        rotation: 0,
        value: "Stack \\S1/2; {\\H0.5x;small}",
        mask: { color: 3, offsetFactor: 1.2 },
        style: "S",
      },
    ],
  });
}

function blocks() {
  const attribute = { layer: "A", height: 0.5, rotation: 0 };

  return base({
    blocks: [
      {
        name: "B",
        base: [1, 1],
        entities: [
          { kind: "line", layer: "0", from: [0, 0], to: [1, 1] },
          on({ kind: "circle", center: [0, 0], radius: 2 }),
        ],
        attributes: [
          { ...attribute, tag: "T", value: "v", at: [0, 0] },
          { ...attribute, tag: "U", value: "Ab", at: [0, 2], align: "center", prompt: "Use" },
        ],
      },
      {
        name: "C",
        entities: [on({ kind: "insert", block: "B", at: [3, 3], scale: [2, 2], rotation: 30 })],
      },
    ],
    xrefs: [{ name: "Survey", path: "xref/survey.dwg" }],
    entities: [
      on({ kind: "insert", block: "C", at: [5, 5] }),
      on({
        kind: "insert",
        block: "b",
        at: [5, 5],
        rotation: 90,
        scale: [1, -1],
        attributes: { T: "set" },
      }),
      on({ kind: "insert", id: "i", block: "B", at: [5, 5] }),
      on({ kind: "insert", block: "Survey", at: [0, 0] }),
    ],
  });
}

function layouts() {
  const view = on({ corner: [1, 1], width: 8, height: 6, center: [5, 5], ratio: 48 });
  const line = on({ kind: "line", from: [0, 0], to: [10, 5] });

  return base({
    entities: [line],
    layouts: [
      { name: "One", paper: "ANSI B", entities: [line], viewports: [{ ...view, twist: 30 }] },
      {
        name: "Two",
        paper: "ISO A3",
        entities: [],
        viewports: [{ ...view, id: "v", frozenLayers: ["A"] }],
      },
      { name: "Three", paper: "ISO A1", plotStyle: "monochrome.ctb", entities: [], viewports: [] },
    ],
  });
}

function fills() {
  const loop = {
    points: [
      [0, 0],
      [5, 0],
      [5, 5],
    ],
  };

  const hatch = on({ kind: "hatch", loops: [loop] });

  const lines = [
    { angle: 45, base: [0, 0], offset: [0.1, 0.2], dashes: [0.5, -0.25] },
    { angle: 0, base: [0.5, 0], offset: [0, 1] },
  ];

  return base({
    patterns: [{ name: "P", lines }],
    entities: [
      hatch,
      {
        ...hatch,
        loops: [{ ...loop, bulges: [0.5, 0, 0] }, loop],
        pattern: { name: "p", scale: 2, angle: 30, origin: [1, 2] },
      },
      { ...hatch, pattern: { spacing: 0.3, angle: 45, crossed: true } },
      {
        ...hatch,
        gradient: {
          name: "linear",
          colors: [
            [255, 0, 0],
            [0, 0, 0],
          ],
          angle: 45,
        },
      },
      {
        ...hatch,
        gradient: { name: "inverted-spherical", color: [200, 100, 50], tint: 0.4, centered: false },
      },
    ],
  });
}

function curves() {
  const ellipse = on({ kind: "ellipse", center: [1, 2], majorAxis: [3, 1], ratio: 0.4 });
  const spline = on({ kind: "spline" });

  const fitPoints = [
    [0, 0],
    [1, 2],
    [3, 1],
    [4, 4],
  ];

  return base({
    entities: [
      ellipse,
      { ...ellipse, startParameter: 30, endParameter: 200 },
      { ...spline, fitPoints },
      { ...spline, fitPoints, closed: true },
      { ...spline, fitPoints, startTangent: [1, 1], endTangent: [0, -2] },
      { ...spline, degree: 3, knots: [0, 0, 0, 0, 1, 1, 1, 1], controlPoints: fitPoints },
      {
        ...spline,
        degree: 2,
        knots: [0, 1, 2, 3, 4, 5, 6],
        controlPoints: fitPoints,
        weights: [1, 2, 1, 0.5],
      },
    ],
  });
}

function pictures() {
  const image = on({
    kind: "image",
    path: "a/b.png",
    pixels: [100, 50],
    at: [1, 1],
    width: 10,
    height: 5,
  });

  const page = on({ kind: "underlay", path: "p.pdf", pageSize: [36, 24], at: [0, 0] });
  const look = { fade: 20, contrast: 80, monochrome: true, on: false };

  return base({
    entities: [
      image,
      {
        ...image,
        path: "c/b.png",
        rotation: 30,
        clip: [
          [2, 2],
          [5, 4],
        ],
        transparent: true,
      },
      {
        ...image,
        id: "pic",
        clip: [
          [2, 2],
          [5, 4],
          [3, 5],
        ],
        invertClip: true,
      },
      page,
      {
        ...page,
        page: "2",
        scale: 2,
        rotation: 90,
        clip: [
          [-3, 3],
          [-10, 20],
        ],
        ...look,
      },
      on({
        kind: "wipeout",
        points: [
          [0, 0],
          [5, 0],
          [5, 3],
        ],
      }),
    ],
    blocks: [
      {
        name: "Logo",
        entities: [
          image,
          {
            ...page,
            clip: [
              [1, 1],
              [5, 5],
              [8, 2],
            ],
          },
        ],
      },
    ],
  });
}

const dimensioned = {
  textHeight: 0.125,
  arrowSize: 0.1,
  extensionOffset: 0.04,
  extensionBeyond: 0.08,
  textGap: 0.04,
};

function dimensions() {
  const d = createDrawing();
  d.dimensionStyle({ ...dimensioned, name: "D", precision: 3, suppressZeros: "trailing" });
  d.dimensionStyle({
    ...dimensioned,
    name: "T",
    precision: 2,
    arrowhead: "architectural-tick",
    textMove: "leader",
  });
  d.dimensionStyle({ ...dimensioned, name: "O", precision: 2, arrowhead: "oblique", prefix: "~" });
  d.linearDimension([0, 0], [12, 0], [0, -1], { style: "D", id: "RUN", text: "<> TYP." });
  d.linearDimension([0, 0], [0, 6], [2, 0], { style: "T", along: "y" });
  d.linearDimension([0, 0], [6, 0], [0, 2], { style: "O" });
  d.alignedDimension([0, 0], [30, 40], 3, { style: "D", textBelow: "EQUAL", scale: 2 });
  d.radiusDimension([2, 1], [5, 5], { style: "D" });
  d.diameterDimension([0, 0], [8, 0], { style: "D" });
  d.angularDimension([0, 0], [4, 0], [0, 4], [5, 5], { style: "D" });
  d.arcLengthDimension([0, 0], 10, 30, 120, [0, 13], { style: "D" });
  d.ordinateDimension([-4, 3], [4, -8], {
    style: "D",
    axis: "y",
    origin: [1, 1],
    textBelow: "TYP.",
  });
  d.layout("Sheet", { paper: "ANSI A" }, () =>
    d.linearDimension([1, 1], [6, 1], [0, 2], { style: "D" }),
  );

  return d.build();
}

function leaders() {
  const d = createDrawing();

  d.block("KEY", {}, () => {
    d.circle([0, 0], 0.6);
    d.attribute("REF", [-0.1, -0.1], { height: 0.2, value: "3" });
  });

  const style = { textHeight: 0.15, arrowSize: 0.1, landing: 0.3, gap: 0.06 };
  d.leaderStyle({ ...style, name: "CALLOUT" });
  d.leaderStyle({
    ...style,
    name: "DOT",
    arrowhead: "dot",
    block: "KEY",
    blockScale: 2,
    blockConnection: "insertion",
  });
  d.leader(["FIELD VERIFY", "AT SITE"], {
    style: "CALLOUT",
    at: [4, 2],
    to: [3, 1],
    toFarSide: [7, 1],
    frame: true,
    color: [80, 45, 90],
  });
  d.leader("OPEN", { style: "CALLOUT", at: [-2, -4], to: [0, 0], side: "below", mask: true });
  d.leader("VALVE", { style: "CALLOUT", at: [5, 4], to: [0, 3], shaft: "curved" });
  d.leader({ block: "KEY", attributes: { REF: "42" } }, { style: "DOT", at: [6, 2], to: [5, 1] });

  return d.build();
}

function tables() {
  const d = createDrawing();
  d.block("Device", { base: [5, 6] }, () => d.circle([7, 7], 1));
  d.block("Assembly", {}, () => d.insert("device", [1, 2], { rotation: 26 }));
  d.tableStyle({
    name: "Schedule",
    textHeight: 0.14,
    header: { fill: 6, color: 2 },
    data: { lineweight: 0.25 },
  });
  const table = { style: "Schedule", at: [3, 6], columns: [1, 2, 1] };

  d.table({
    ...table,
    rotation: 15,
    title: "REVISION LOG",
    header: ["NO.", "DESCRIPTION", "BY"],
    rows: [
      [
        { text: "A", rowSpan: 2 },
        { text: "PLAN^1", color: 3, align: "left", textHeight: 0.12 },
        "AB",
      ],
      [null, { text: "REVIEW", columnSpan: 2, fill: 4 }, null],
    ],
  });

  d.layout("Legend", { paper: "ANSI B" }, () => {
    d.table({
      ...table,
      rows: [
        [
          { block: "device", blockScale: 0.8 },
          { block: "Assembly", align: "left", valign: "bottom" },
          "A",
        ],
      ],
    });
  });

  return d.build();
}

/** Drawings that Blood doesn't write yet, so their files still come from TypeScript. */
export function standardCases() {
  const outside = createDrawing();
  outside.dimensionStyle({ ...dimensioned, name: "Out", precision: 2, textFit: "outside" });
  outside.linearDimension([0, 0], [0.2, 0], [0, 1], { style: "Out" });

  const placed = createDrawing();
  placed.dimensionStyle({ ...dimensioned, name: "D", precision: 2 });
  placed.linearDimension([0, 0], [6, 0], [0, 1], { style: "D", textAt: [2, 3] });

  return { "text outside": outside.build(), "placed text": placed.build() };
}

export function dwgCases() {
  return {
    empty: base({}),
    "R12 drawing": base({ dxf: "R12", entities: [on({ kind: "point", at: [1, 2] })] }),
    outlines: outlines(),
    looks: looks(),
    texts: texts(),
    blocks: blocks(),
    layouts: layouts(),
    fills: fills(),
    curves: curves(),
    pictures: pictures(),
    "PDF frames on screen": base({
      underlayFrame: "screen",
      imageFrame: false,
      entities: [on({ kind: "underlay", path: "p.pdf", pageSize: [36, 24], at: [0, 0] })],
    }),
    dimensions: dimensions(),
    leaders: leaders(),
    tables: tables(),
  };
}
