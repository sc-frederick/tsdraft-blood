// Dimensions whose text is placed or moves out of its line, and those whose marks turn outward,
// with table cells that hold blocks, and the properties of images and PDF pages.
const sizes = {
  textHeight: 0.2,
  arrowSize: 0.18,
  extensionOffset: 0.06,
  extensionBeyond: 0.12,
  textGap: 0.09,
  precision: 2,
};

const arrowheads = ["closed-filled", "architectural-tick", "oblique"];
const movements = ["line", "leader", "free"];
const placements = ["above", "centered"];

const drawing = (dimensionStyles, entities) => ({
  format: 0,
  dxf: "R2018",
  units: "in",
  layers: [{ name: "0", color: 7 }],
  dimensionStyles,
  entities: entities.map((entity) => ({ layer: "0", ...entity })),
});

/** Each way a style moves its text, but for the centered leader with closed marks lint refuses. */
function styles(fields) {
  const list = [];

  for (const arrowhead of arrowheads) {
    for (const textMove of movements) {
      for (const textPlacement of placements) {
        if (arrowhead === "closed-filled" && textMove === "leader" && textPlacement === "centered")
          continue;
        const name = `${arrowhead} ${textMove} ${textPlacement}`;
        list.push({ ...sizes, name, arrowhead, textMove, textPlacement, ...fields });
      }
    }
  }

  return list;
}

/** Spans too short for the text, the marks or both, along, across and against the page. */
function moved(textFit) {
  const list = styles({ textFit, lineExtension: 0.1 });

  const entities = list.flatMap(({ name, arrowhead, textMove }, i) =>
    // Closed marks with a leader need room for both.
    (arrowhead === "closed-filled" && textMove === "leader"
      ? [3]
      : [0.15, 0.5, 0.8, 1.1, 3]
    ).flatMap((span, j) => {
      const [x, y] = [5 * i, 4 * j];

      return [
        { kind: "linear-dimension", from: [x, y], to: [x + span, y], line: [x, y + 1] },
        { kind: "linear-dimension", from: [x + span, y], to: [x, y], line: [x, y - 1] },
        { kind: "linear-dimension", from: [x, y], to: [x, y + span], line: [x - 1, y], angle: 90 },
        {
          kind: "aligned-dimension",
          from: [x, y],
          to: [x - span * 0.8, y + span * 0.6],
          offset: 1,
        },
      ].map((entity) => ({ ...entity, style: name }));
    }),
  );

  return drawing(list, entities);
}

/** Text placed past each end, in the line, over a mark, on the middle and off to either side. */
function placed() {
  const list = styles({});

  const points = [
    [1.5, 1],
    [1.5, 1.25],
    [0.3, 1.05],
    [-2, 1],
    [3.1, 1.4],
    [5, 3],
    [1.5, -2],
    [7.123456789, 2.000000049],
  ];

  const entities = list.flatMap(({ name }, i) =>
    points.flatMap(([x, y], j) => {
      const [left, low] = [12 * i, 8 * j];
      const textAt = [left + x, low + y];
      const from = [left, low];

      return [
        { kind: "linear-dimension", from, to: [left + 3, low], line: [left, low + 1], textAt },
        { kind: "linear-dimension", from, to: [left, low + 0.4], line: from, angle: 270, textAt },
        { kind: "aligned-dimension", from, to: [left - 2, low + 1.5], offset: -1, textAt },
      ].map((entity) => ({ ...entity, style: name }));
    }),
  );

  return drawing(list, entities);
}

/** Arcs with room for the text alone, and with room for the marks too. */
function arcs() {
  const list = styles({ textFit: "outside", arcSymbol: "none" });
  const before = { ...sizes, name: "before", textFit: "outside", scale: 0.5 };

  const entities = [...list, before].flatMap(({ name }, i) =>
    [1.4, 2, 6].flatMap((reach, j) => {
      const [x, y] = [20 * i, 16 * j];

      return [
        {
          kind: "angular-dimension",
          vertex: [x, y],
          from: [x + 1, y],
          to: [x + 0.8, y + 0.8],
          at: [x + reach * 0.9, y + reach * 0.4],
        },
        {
          kind: "arc-length-dimension",
          center: [x, y],
          radius: 1.2,
          startAngle: 200,
          endAngle: 250,
          at: [x - reach * 0.7, y - reach * 0.72],
        },
      ].map((entity) => ({ ...entity, style: name }));
    }),
  );

  return drawing([...list, before], entities);
}

/** Overrides of one dimension, over a style that keeps its text inside or lets it out. */
function overrides() {
  const list = [
    { ...sizes, name: "In", arrowhead: "oblique" },
    { ...sizes, name: "Out", arrowhead: "oblique", textFit: "outside", scale: 1.5 },
    { ...sizes, name: "Lead", textFit: "leader", arrowhead: "architectural-tick", textMask: true },
  ];

  const line = { kind: "linear-dimension", from: [0, 0], to: [0.4, 0], line: [0, 1] };

  return drawing(list, [
    { ...line, style: "Out", textMove: "leader", textPlacement: "centered" },
    { ...line, style: "Out", textMove: "free", scale: 0.5 },
    { ...line, style: "Lead", textMove: "line", text: "<> TYP" },
    { ...line, style: "Lead", scale: 2 },
    { ...line, style: "In", textAt: [3, 2], textMove: "leader", textPlacement: "centered" },
    { ...line, style: "In", textAt: [3, 2], textMove: "free", color: 3 },
  ]);
}

/** With no gap a leader's elbow stands exactly at its clearance, which lint warns of. */
function touching() {
  const style = { ...sizes, textFit: "leader", textGap: 0, arrowhead: "oblique" };

  const list = [
    { ...style, name: "D" },
    // The marks alone set how far the text stands off, whichever way it faces.
    { ...style, name: "Wide", arrowSize: 0.39, extensionBeyond: 0 },
  ];

  const line = { kind: "linear-dimension", from: [0, 0], to: [0.2, 0] };

  return drawing(
    list,
    [1, -1].flatMap((y) => list.map(({ name }) => ({ ...line, line: [0, y], style: name }))),
  );
}

/** A block in a table's cell takes the room of its attributes, with the values they are defined with. */
function cells() {
  const attribute = { layer: "0", prompt: "Mark", height: 0.5, rotation: 0 };

  const block = {
    name: "Tag",
    base: [1, 2],
    attributes: [
      { ...attribute, kind: "text", tag: "A", at: [0, 4], value: "T-1" },
      { ...attribute, kind: "paragraph", tag: "B", at: [0, -4], value: "ONE\\PTWO", width: 3 },
    ],
    entities: [{ kind: "circle", layer: "0", center: [0, 0], radius: 1 }],
  };

  const table = { kind: "table", at: [4.624, -1.557], style: "S", columns: [3, 2], rotation: 90 };

  const rows = [
    [{ block: "Tag", blockScale: 0.4 }, "A"],
    [{ block: "Tag", blockScale: 0.7, columnSpan: 2, align: "left", valign: "bottom" }, null],
  ];

  return {
    ...drawing([], [{ ...table, rows }]),
    blocks: [block],
    tableStyles: [{ name: "S", textHeight: 0.2 }],
  };
}

/** Blocks each cell fits to itself, one in another and turned, and words wider than their cells. */
function fitted() {
  const text = { kind: "text", layer: "0", height: 0.4, rotation: 0 };

  const curve = {
    kind: "ellipse",
    layer: "0",
    center: [0, 1],
    majorAxis: [1.408, 1],
    ratio: 0.531,
  };

  const outline = {
    kind: "polyline",
    layer: "0",
    points: [
      [1.846, 1.166],
      [-1.531, 0.338],
      [-1.342, 1.076],
    ],
    closed: true,
    bulges: [0, -1, 2.5],
  };

  const loops = [{ points: outline.points }];
  const tag = { ...text, tag: "A", prompt: "Mark", at: [2, -1], value: "T-1", rotation: 30 };

  const blocks = [
    { name: "Curve", entities: [curve, { ...curve, startParameter: 300, endParameter: 20 }] },
    {
      name: "Turned",
      entities: [{ kind: "insert", layer: "0", block: "Curve", at: [0, 0], rotation: 30 }],
    },
    { name: "Outline", entities: [outline, { kind: "hatch", layer: "0", loops }] },
    { name: "Words", attributes: [tag], entities: [{ ...text, at: [0, 0], value: "NOTE" }] },
  ];

  const table = { kind: "table", at: [1.7, 2.3], style: "S", columns: [0.564, 0.609, 1.3] };

  const rows = [
    ["MARK", "MARK", { block: "Curve" }],
    [{ block: "Turned" }, { block: "Outline" }, { block: "Words" }],
    [{ block: "Turned", blockScale: 1, columnSpan: 2 }, null, "TWO WORDS"],
  ];

  return {
    ...drawing([], [{ ...table, rows }]),
    blocks,
    tableStyles: [{ name: "S", textHeight: 0.2 }],
  };
}

/** What an image and a PDF page keep of their properties, which each format writes its own way. */
function pages() {
  const look = {
    linetype: "DASHED",
    linetypeScale: 2,
    lineweight: 0.25,
    color: 3,
    transparency: 40,
  };

  const image = {
    kind: "image",
    path: "photo.png",
    pixels: [40, 30],
    at: [0, 0],
    width: 4,
    height: 3,
  };

  const page = { kind: "underlay", path: "site.pdf", pageSize: [8.5, 11], at: [5, 0] };

  return {
    ...drawing(
      [],
      [image, page].map((entity) => ({ ...entity, ...look })),
    ),
    linetypes: [{ name: "DASHED", description: "Dashed", pattern: [0.5, -0.25] }],
  };
}

/** Points just under an axis, which are written as on it: a zero with a sign would turn them round. */
function signs() {
  const under = -1e-7;

  const entities = [
    { kind: "aligned-dimension", from: [0, 0], to: [-5, under], offset: 1 },
    { kind: "aligned-dimension", from: [9, 0], to: [under, under], offset: -1, textAt: [4, under] },
    { kind: "linear-dimension", from: [0, under], to: [-5, 0], line: [0, under], angle: under },
    { kind: "radius-dimension", center: [0, 0], point: [-3, under] },
    { kind: "diameter-dimension", center: [0, 0], point: [-2, under] },
    { kind: "angular-dimension", vertex: [0, 0], from: [-2, under], to: [0, 2], at: [-1, 1] },
    {
      kind: "arc-length-dimension",
      center: [0, 0],
      radius: 2,
      startAngle: 90,
      endAngle: 180,
      at: [-2, 2],
    },
    {
      kind: "ordinate-dimension",
      origin: [0, 0],
      feature: [-3, under],
      leaderEnd: [-5, under],
      axis: "y",
    },
  ];

  return drawing(
    arrowheads.map((arrowhead) => ({ ...sizes, name: arrowhead, arrowhead })),
    arrowheads.flatMap((style, i) =>
      entities.map((entity) => ({ ...entity, style, id: `${entity.kind}-${i}-${entity.offset}` })),
    ),
  );
}

/** A line drawn against its angle, with a corner of an arrowhead halfway between two last digits. */
function halfway() {
  return drawing(
    [
      {
        ...sizes,
        name: "D",
        arrowSize: 0.505951,
        extensionOffset: 0,
        extensionBeyond: 0,
        textGap: 0,
      },
    ],
    [
      {
        kind: "linear-dimension",
        style: "D",
        scale: 1.5,
        text: "W",
        from: [-3.375, -4.875],
        to: [-3.875, 0.376058],
        line: [3.125, -6.26411],
        textAt: [-7.701837, -10.25],
        textMove: "free",
      },
    ],
  );
}

/** Drawings each writer draws. */
export function dimensionCases() {
  return {
    "text outside": moved("outside"),
    "text led out": moved("leader"),
    "placed text": placed(),
    "text outside arcs": arcs(),
    "text overrides": overrides(),
    "leaders at their clearance": touching(),
    "attributes in cells": cells(),
    "fitted cells": fitted(),
    "images and pages": pages(),
    "points just under an axis": signs(),
    "a corner halfway between digits": halfway(),
  };
}

/** Drawings lint refuses for where their text would go. */
export function* dimensionProblems() {
  const vertex = [0, 0];
  const angle = { kind: "angular-dimension", vertex, from: [1, 0], to: [1, 1], at: [0.5, 0.2] };
  const wide = { kind: "angular-dimension", vertex, from: [1, 0], to: [1, -0.4], at: [-0.5, 0] };

  const arc = {
    kind: "arc-length-dimension",
    center: vertex,
    radius: 1,
    startAngle: 0,
    endAngle: 60,
    at: [1.1, 0.7],
  };

  const line = { kind: "linear-dimension", from: [0, 0], to: [0.4, 0], line: [0, 1] };

  for (const arrowhead of arrowheads) {
    for (const textFit of ["inside", "outside", "leader"]) {
      for (const textPlacement of placements) {
        for (const fields of [{}, { arrowSize: 0.5 }, { arrowSize: 0, arcSymbol: "none" }]) {
          const style = { ...sizes, name: "D", arrowhead, textFit, textPlacement, ...fields };

          yield drawing(
            [style],
            [angle, wide, arc, line].flatMap((entity) => [
              { ...entity, style: "D" },
              { ...entity, style: "D", text: "SEE NOTE 4", textBelow: "TYP." },
              { ...entity, style: "D", scale: 0.3 },
            ]),
          );
        }
      }
    }
  }
}
