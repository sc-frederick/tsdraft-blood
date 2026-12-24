import assert from "node:assert/strict";
import { test } from "node:test";
import sheet, { images } from "../examples/site-plan.ts";
import { isString } from "../src/guards.ts";
import { timeLimit, within } from "./time-limit.ts";
import { dataOf, wrong, type Field } from "./values.ts";
import { storedPng } from "../src/raster.ts";
import {
  createDrawing,
  joinPicture,
  PAPERS,
  pictureDrawing,
  readDWG,
  readDXF,
  readPicture,
  statementPlace,
  svgToPDF,
  toDWG,
  toDXF,
  toSVG,
  type DrawingRead,
  type PicturePiece,
  type PictureRun,
  type Point,
  type ReadBlock,
  type ReadEntity,
} from "../src/index.ts";

const read = await readDXF(toDXF(sheet), { geometry: true });

/** Xrefs given as reads, each with the reads of its own, which may hold the xref again. */
interface Pool {
  [name: string]: { read: DrawingRead; xrefs: Pool };
}

const runsOf = (pieces: readonly PicturePiece[]): PictureRun[] =>
  pieces.filter((p): p is PictureRun => !isString(p) && p.kind === "fragments");

test("DXF and DWG preserve every paper, including both orientations of the same ARCH E medium", async () => {
  const d = createDrawing();

  for (const paper of Object.keys(PAPERS)) d.layout(paper, { paper }, () => {});
  const drawing = d.build();
  const dxf = await readDXF(toDXF(drawing), { geometry: true });
  const dwg = await readDWG(toDWG(drawing), { geometry: true });

  for (const [layout, info] of Object.entries(PAPERS)) {
    // A CAD page setup stores the medium and rotation, so aliases read as their standard names.
    const canonical = Object.entries(PAPERS).find(([, paper]) => paper === info)![0];

    const drawn = toSVG(drawing, { layout }).replace(
      `data-paper="${layout}"`,
      `data-paper="${canonical}"`,
    );

    assert.ok(drawn.includes(`data-paper="${canonical}"`));
    assert.equal(toSVG(dxf, { layout }), drawn, `DXF ${layout}`);
    assert.equal(toSVG(dwg, { layout }), drawn, `DWG ${layout}`);
  }
});

for (const [units, per, paperUnits, plotScale] of [
  ["in", 1, 1, 25.4],
  ["mm", 25.4, 0, 1 / 25.4],
] as const) {
  test(`a layout (${units}) plots lines and a clipped viewport at scale ${plotScale}`, async () => {
    const d = createDrawing({ units });
    d.line([-per, 0], [per / 2, 0]);
    d.layout("Plan", { paper: units === "in" ? "ANSI B" : "A3" }, (s) => {
      s.viewport([14 * per, 2 * per], 4 * per, 4 * per, { center: [0, 0], ratio: 1 });
      d.line([per, per], [16 * per, per], { lineweight: 0.5 });
    });
    const source = await readDXF(toDXF(d.build()), { geometry: true });

    const layout = {
      ...source.layouts[0]!,
      media: "CUSTOM",
      paperSize: [431.8, 279.4] as const,
      plotRotation: 0,
      paperUnits,
      plotScale,
    };

    const file = { ...source, layouts: [layout] };
    const svg = toSVG(file, { layout: "Plan" });
    const pdf = Buffer.from(svgToPDF([svg])).toString("latin1");

    const k = paperUnits === 1 ? 25.4 : 1;
    const scale = Number(svg.match(/<g transform="scale\(([^ ]+)/)?.[1]);
    const line = svg.match(/<line x1="([^"]+)" y1="[^"]+" x2="([^"]+)"[^>]*stroke-width="([^"]+)"/);

    assert.ok(line);
    assert.ok(Math.abs((Number(line[2]) - Number(line[1])) * scale - 15 * k) < 1e-6);
    assert.ok(Math.abs(Number(line[3]) * scale * (25.4 / k) - 0.5) < 1e-6);
    assert.match(pdf, /\/MediaBox \[0 0 1224 792\]/);
    assert.ok(pdf.includes("72 72 m\n1152 72 l"), "15 in layout line");
    assert.ok(pdf.includes("1080 288 m\n1188 288 l"), "model line through the viewport");
    assert.ok(
      pdf.includes("1008 144 m\n1224 144 l\n1224 432 l\n1008 432 l"),
      "clip at the right edge",
    );
    assert.ok(pdf.includes("1.417 w"), "0.5 mm pen");

    const cropped = toSVG(file, { layout: "Plan", view: [15 * per, 3 * per, 16 * per, 5 * per] });

    assert.ok(
      cropped.includes(
        `<clipPath id="tsdraft-viewport-0"><rect x="${15 * per}" y="${per === 1 ? 3 : 76.2}" width="${per}" height="${2 * per}"`,
      ),
    );
  });
}

test("an imported sheet plots dashes and crops a statement box in layout units", async () => {
  const d = createDrawing({ units: "in" });
  d.line([-2, 0], [2, 0], { linetype: "HIDDEN" });
  d.layout("Plan", { paper: "ANSI B" }, (s) => {
    s.viewport([2, 2], 4, 4, { center: [0, 0], ratio: 2 });
    d.line([3, 1], [5, 1], { linetype: "HIDDEN" });
    d.rect([3, 3], 2, 2);
  });
  const source = await readDXF(toDXF(d.build()), { geometry: true });

  const layout = { ...source.layouts[0]!, paperUnits: 1, plotScale: 25.4 };
  const file = { ...source, layouts: [layout] };
  const svg = toSVG(file, { layout: "Plan" });
  const pdf = Buffer.from(svgToPDF([svg])).toString("latin1");

  // Interior dashes measure 1/4 inch (18 points) on paper in both spaces.
  assert.ok(svg.includes("M 3.3125 1 L 3.5625 1"));
  assert.ok(svg.includes("M 0.125 0 L 0.625 0"));
  assert.ok(pdf.includes("238.5 72 m\n256.5 72 l"));
  assert.ok(pdf.includes("238.5 288 m\n256.5 288 l"));

  const handles = [layout.entities![1]!.handle!];
  const [place] = statementPlace(file, { kind: "erase", handles }).layouts;
  assert.deepEqual(place?.box, [3, 3, 5, 5]);

  const crop = toSVG(file, { layout: "Plan", view: place!.box, margin: 0.25 });
  assert.ok(crop.includes('viewBox="69.85 -133.35 63.5 63.5"'));
  assert.ok(crop.includes('<rect x="2.75" y="2.75" width="2.5" height="2.5"'));
});

test("a layout turned on a medium that PAPERS holds unturned is read at its turned size", async () => {
  const d = createDrawing();
  d.layout("Sheet", { paper: "ARCH D" }, () => {});

  const setup = "\r\n72\r\n0\r\n73\r\n0\r\n";
  const [start, ...rest] = toDXF(d.build()).split("ARCH_full_bleed_D_(36.00_x_24.00_Inches)");
  assert.equal(rest.length, 1);
  assert.ok(rest[0]!.includes(setup));

  const turned = rest[0]!.replace(setup, "\r\n72\r\n0\r\n73\r\n1\r\n");
  const dxf = `${start}ARCH_full_bleed_D_(36.00_x_24.00_Inches)${turned}`;
  const svg = toSVG(await readDXF(dxf, { geometry: true }), { layout: "Sheet" });
  const [, width, height] = /viewBox="\S+ \S+ (\S+) (\S+)"/.exec(svg)!;
  assert.deepEqual([Math.round(Number(width)), Math.round(Number(height))], [24, 36]);
});

test("a read's picture joins back from its fragments, one for each entity that shows", () => {
  for (const layout of [undefined, ...read.layouts.map((l) => l.name)]) {
    const options = { images, ...(layout !== undefined && { layout }) };
    const picture = readPicture(read, options);
    assert.equal(joinPicture(picture.pieces, picture.defs), picture.svg);
    assert.equal(toSVG(read, options), picture.svg);

    for (const run of runsOf(picture.pieces)) {
      // An entity's fragment holds all that was made of it: an insert and its attributes are one.
      const handles = run.fragments.map((f) => f.handle);
      assert.equal(new Set(handles).size, handles.length, `${layout} ${run.space} ${run.viewport}`);
      assert.ok(handles.every((h) => h !== undefined));
    }
  }

  const sheetRuns = runsOf(readPicture(read, { images, layout: "C-101" }).pieces);
  assert.deepEqual(
    sheetRuns.map((run) => [run.space, run.viewport]),
    [
      ["model", 0],
      ["model", 1],
      ["paper", undefined],
    ],
  );
  // The paper's fragments are in the order of the layout's entities, and each shows.
  const paper = sheetRuns[2]!;
  assert.deepEqual(
    paper.fragments.map((f) => f.index),
    read.layouts[0]!.entities!.map((_, i) => i),
  );
});

test("a fragment's ids are its own, so it keeps whatever is drawn around it", async () => {
  const d = createDrawing({ units: "ft" });
  d.layer("FILL", { color: 3 });

  const loop = (x: number) => ({
    points: [
      [x, 0],
      [x + 10, 0],
      [x + 10, 10],
      [x, 10],
    ] satisfies Point[],
  });

  const gradient = {
    name: "linear",
    colors: [
      [255, 0, 0],
      [0, 0, 255],
    ],
  } as const;

  d.hatch([loop(0)], { gradient });
  d.hatch([loop(20)], { gradient });
  const both = await readDXF(toDXF(d.build()), { geometry: true });
  const picture = readPicture(both);
  const [first, second] = runsOf(picture.pieces)[0]!.fragments;
  assert.equal(first!.defs.length, 1);
  assert.match(first!.defs[0]!, new RegExp(`^tsdraft-gradient-h${first!.handle}-`));

  // Drawn without the first, the second's fragment is the same.
  const alone: DrawingRead = {
    ...both,
    model: { ...both.model, entities: both.model.entities!.slice(1) },
  };

  const again = runsOf(readPicture(alone).pieces)[0]!.fragments[0]!;
  assert.equal(
    again.svg!.replaceAll(/data-entity="\d+"/g, ""),
    second!.svg!.replaceAll(/data-entity="\d+"/g, ""),
  );
  assert.deepEqual(again.defs, second!.defs);
});

test("an xref at the top of a space is a run of its own, a fragment for each of its entities", () => {
  // A host whose model space overlays the example's as the xref BASE, which a sheet shows.
  const host: DrawingRead = {
    ...read,
    xrefs: [{ name: "BASE", path: "base.dwg", overlay: true }],
    model: {
      ...read.model,
      entities: [
        {
          kind: "insert",
          handle: "F00",
          layer: "0",
          block: "BASE",
          at: [0, 0],
          scale: [1, 1],
          rotation: 0,
          tags: {},
        },
      ],
      drawOrder: [],
    },
  };

  for (const layout of [undefined, "C-101"]) {
    const picture = readPicture(host, { images, xrefs: { BASE: read }, ...(layout && { layout }) });
    assert.equal(joinPicture(picture.pieces, picture.defs), picture.svg);
    const run = runsOf(picture.pieces)[0]!;
    assert.equal(run.fragments[0]!.handle, "F00");
    const xref = run.fragments[0]!.run!;
    assert.equal(xref.xref, "BASE");
    // Each of the xref's entities that shows, by its handle in the xref's file.
    const handles = xref.fragments.map((f) => f.handle);
    assert.ok(handles.length > 50, `${handles.length}`);
    assert.equal(new Set(handles).size, handles.length);
    assert.ok(handles.every((h) => read.model.entities!.some((e) => e.handle === h)));
  }
});

test("an insert's clip hides what lies wholly outside it", async () => {
  const d = createDrawing({ units: "in" });
  d.line([1, 1], [2, 2]);
  d.line([100, 100], [101, 101]);
  d.line([-5, 5], [15, 5]);
  d.line([11, 1], [12, 1]);
  const base = await readDXF(toDXF(d.build()), { geometry: true });

  const outline: Point[] = [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
  ];

  const insert: ReadEntity = {
    kind: "insert",
    handle: "F00",
    layer: "0",
    block: "BASE",
    at: [0, 0],
    scale: [1, 1],
    rotation: 0,
    tags: {},
    clip: { outline },
  };

  const sheet = read.layouts[0]!;
  const viewport = sheet.viewports[0]!;

  const host: DrawingRead = {
    ...base,
    xrefs: [{ name: "BASE", path: "base.dwg", overlay: false }],
    model: { ...base.model, entities: [insert], drawOrder: [] },
    layouts: [
      {
        ...sheet,
        name: "SHEET",
        viewports: [
          {
            ...viewport,
            center: [5, 4],
            width: 10,
            height: 8,
            viewCenter: [5, 4],
            viewHeight: 8,
            ratio: 1,
            twist: 0,
            on: true,
            frozenLayers: [],
          },
        ],
        entities: [],
      },
    ],
  };

  const svg = readPicture(host, { layout: "SHEET", xrefs: { BASE: base } }).svg;
  assert.doesNotMatch(svg, /<clipPath id="tsdraft-insert-clip-/);
  assert.match(svg, /<line x1="-4" y1="-3" x2="-3" y2="-2"/);
  assert.doesNotMatch(svg, /<line x1="100"/);
  assert.match(svg, /<line x1="-10" y1="1" x2="10" y2="1"/);

  const scaled: DrawingRead = {
    ...host,
    model: {
      ...host.model,
      entities: [{ ...insert, scale: [0.5, 0.5] }],
    },
  };

  const scaledSvg = readPicture(scaled, { layout: "SHEET", xrefs: { BASE: base } }).svg;

  assert.match(scaledSvg, /<line x1="-4.5" y1="-3.5" x2="-4" y2="-3"/);
  assert.doesNotMatch(scaledSvg, /<line x1="0.5" y1="-3.5" x2="1" y2="-3.5"/);

  const sheet0 = host.layouts[0]!;
  const viewport0 = sheet0.viewports[0]!;

  const inverted: DrawingRead = {
    ...host,
    model: {
      ...host.model,
      entities: [{ ...insert, clip: { outline, inverted: true } }],
    },
    layouts: [
      {
        ...sheet0,
        viewports: [
          { ...viewport0, center: [10, 4], width: 20, viewCenter: [10, 4], viewHeight: 8 },
        ],
      },
    ],
  };

  const invertedSvg = readPicture(inverted, { layout: "SHEET", xrefs: { BASE: base } }).svg;

  assert.doesNotMatch(invertedSvg, /<line x1="-9" y1="-3" x2="-8" y2="-2"/);
  assert.match(invertedSvg, /<line x1="1" y1="-3" x2="2" y2="-3"/);
});

test("an insert's clip is read once as the walk enters it, not again for each entity inside", () => {
  // A clipped insert that nests a block 4,000 deep, the last holding 50,000 lines: the cull asks
  // of the clips above each line, so it must not read the whole chain of inserts for each.
  const depth = 4_000;

  const lines = Array.from({ length: 50_000 }, (_, i): ReadEntity => ({
    kind: "line",
    layer: "0",
    from: [i % 8, 1],
    to: [i % 8, 2],
  }));

  const block = (k: number): ReadBlock => ({
    name: `B${k}`,
    base: [0, 0],
    anonymous: false,
    attributeDefinitions: [],
    other: {},
    entities:
      k + 1 < depth
        ? [
            {
              kind: "insert",
              layer: "0",
              block: `B${k + 1}`,
              at: [0, 0],
              scale: [1, 1],
              rotation: 0,
              tags: {},
            },
          ]
        : lines,
  });

  const insert: ReadEntity = {
    kind: "insert",
    handle: "F00",
    layer: "0",
    block: "B0",
    at: [0, 0],
    scale: [1, 1],
    rotation: 0,
    tags: {},
    clip: {
      outline: [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
      ],
    },
  };

  const sheet = read.layouts[0]!;
  const viewport = sheet.viewports[0]!;

  const host: DrawingRead = {
    ...read,
    blocks: Array.from({ length: depth }, (_, k) => block(k)),
    model: { ...read.model, entities: [insert], drawOrder: [] },
    layouts: [
      {
        ...sheet,
        name: "SHEET",
        viewports: [
          {
            ...viewport,
            center: [5, 4],
            width: 10,
            height: 8,
            viewCenter: [5, 4],
            viewHeight: 8,
            ratio: 1,
            twist: 0,
            on: true,
            frozenLayers: [],
          },
        ],
        entities: [],
      },
    ],
  };

  const { svg } = within(timeLimit(3000), () => readPicture(host, { layout: "SHEET" }));
  assert.match(svg, /<line /);
});

test("the notes count what a read keeps and the picture cannot draw as the file holds it", () => {
  const firm: DrawingRead = {
    ...read,
    textStyles: read.textStyles.map((s) =>
      s.name === "Standard" ? { ...s, font: "romans2.shx" } : s,
    ),
    model: { ...read.model, other: { AEC_WALL: 2 } },
  };

  const { notes } = readPicture(firm);
  assert.deepEqual(notes.fonts, [
    { style: "Standard", font: "romans2.shx", drawnIn: "romans.shx" },
  ]);
  assert.equal(notes.notDrawn["AEC_WALL"], 2);
});

test("an underlay whose page size is not given draws as a missing file", () => {
  const underlay: ReadEntity = {
    kind: "underlay",
    layer: "0",
    path: "missing.pdf",
    page: "2",
    at: [10, 20],
    scale: [2, 2],
    rotation: 30,
  };

  const withUnderlay: DrawingRead = {
    ...read,
    model: { ...read.model, entities: [underlay] },
  };

  const { notes, svg } = readPicture(withUnderlay);

  assert.equal(notes.notDrawn["an underlay whose page's size is not given"], undefined);
  assert.match(svg, />Missing or invalid reference</);
  assert.match(svg, />File: missing\.pdf</);
  assert.match(svg, />Sheet: 2</);

  // A picture of the page may be given without the page's size. It is not the missing file's,
  // so it is neither drawn nor measured against a nominal page.
  const pixels = new Uint8Array(2 * 1 * 4);
  pixels[3] = 255;
  const page = storedPng(2, 1, 4, pixels);
  const given = readPicture(withUnderlay, { underlays: { "missing.pdf": { "2": page } } });

  assert.match(given.svg, />Missing or invalid reference</);
  assert.doesNotMatch(given.svg, /data:image\/png/);

  // The lines are placed as a sized underlay places them when its page picture is missing.
  const sized = readPicture(withUnderlay, { pageSizes: { "missing.pdf": { "2": [11, 8.5] } } });

  for (const at of [
    "translate(9.333333 21.154701)",
    "translate(9.666667 20.57735)",
    "translate(10 20)",
  ]) {
    assert.ok(sized.svg.includes(at), at);
  }

  const hidden = readPicture({
    ...withUnderlay,
    model: { ...read.model, entities: [{ ...underlay, hidden: true }] },
  });

  assert.equal(hidden.notes.notDrawn["an underlay whose page's size is not given"], undefined);
  assert.doesNotMatch(hidden.svg, />Missing or invalid reference</);
});

test("a value that is not a read is refused with a RangeError", () => {
  assert.throws(
    () => readPicture(wrong<DrawingRead>({ ...dataOf(read), layers: 5 })),
    (error) => error instanceof RangeError && /not a DrawingRead/.test(error.message),
  );
});

test("an xref whose drawing is not given is counted, as it draws nothing", () => {
  const host: DrawingRead = { ...read, xrefs: [{ name: "BASE", path: "base.dwg", overlay: true }] };
  assert.equal(readPicture(host).notes.notDrawn["an xref whose drawing is not given"], 1);
  assert.equal(
    readPicture(host, { xrefs: { BASE: read } }).notes.notDrawn[
      "an xref whose drawing is not given"
    ],
    undefined,
  );
});

test("an xref is given by its name in any case, under any name, and only as a read", () => {
  const notGiven = (r: DrawingRead, xrefs: Field) => ({
    ...pictureDrawing(r, { xrefs: wrong(xrefs) }).notes.notDrawn,
  });

  const host: DrawingRead = {
    ...read,
    xrefs: [{ name: "Base", path: "base.dwg", overlay: false }],
  };

  assert.deepEqual(notGiven(host, { BASE: dataOf(read) }), {});

  const proto: DrawingRead = {
    ...read,
    xrefs: [{ name: "__proto__", path: "p.dwg", overlay: false }],
  };

  const given = JSON.parse(`{"__proto__": ${JSON.stringify(read)}}`);
  const made = pictureDrawing(proto, { xrefs: given });

  assert.ok(Object.hasOwn(made.xrefs, "__proto__"));
  assert.equal(Object.getPrototypeOf(made.xrefs), null);

  assert.deepEqual(notGiven(host, { Base: { ...dataOf(read), unread: undefined } }), {
    "an xref whose read is not a DrawingRead": 1,
  });
});

test("a viewport takes its id from its handle only where the handle is hexadecimal", () => {
  const layout = read.layouts[0]!;
  const viewport = layout.viewports[0]!;

  const odd: DrawingRead = {
    ...read,
    layouts: [{ ...layout, viewports: [{ ...viewport, handle: '1"x' }] }, ...read.layouts.slice(1)],
  };

  const options = { images, layout: layout.name };

  assert.match(readPicture(read, options).svg, new RegExp(`data-id="vp${viewport.handle}"`));
  assert.doesNotMatch(readPicture(odd, options).svg, /data-id="vp1/);
});

test("a solid's spline edge of a degree past the most a spline has is counted, as it draws nothing", () => {
  const knots = [...Array<number>(13).fill(0), ...Array<number>(13).fill(1)];

  const controlPoints = Array.from({ length: 13 }, (_, i): [number, number, number] => [
    i,
    i % 2,
    0,
  ]);

  const solid: DrawingRead = {
    ...read,
    model: {
      ...read.model,
      entities: [
        {
          kind: "3dsolid",
          handle: "F01",
          layer: "0",
          edges: [{ kind: "spline", degree: 12, knots, controlPoints }],
        },
      ],
      drawOrder: [],
    },
  };

  assert.equal(readPicture(solid).notes.notDrawn["a spline edge of a degree over 11"], 1);
});

test("an old leader's arrowhead is closed and filled, whatever its style's DIMBLK", () => {
  const leader = {
    kind: "leader",
    handle: "F01",
    layer: "0",
    style: "Standard",
    points: [
      [0, 0],
      [5, 5],
      [8, 5],
    ],
    shaft: "straight",
    arrowhead: true,
  } as const;

  const dotted: DrawingRead = {
    ...read,
    dimensionStyles: [{ name: "Standard", annotative: false, arrowheadBlock: "_Dot" }],
    model: { ...read.model, entities: [leader], drawOrder: [] },
  };

  const svg = readPicture(dotted).svg;
  assert.doesNotMatch(svg, /<circle[^>]*data-part="arrowhead"/);
  assert.match(svg, /data-part="arrowhead"/);
});

test("an old leader's arrowhead is suppressed when its first segment is too short", () => {
  const leader = () =>
    ({
      kind: "leader",
      handle: "F01",
      layer: "0",
      style: "Standard",
      points: [
        [0, 0],
        [1, 0],
        [3, 0],
      ],
      shaft: "straight",
      arrowhead: true,
    }) as const;

  const withSize = (arrowSize: number): DrawingRead => ({
    ...read,
    dimensionStyles: [{ name: "Standard", annotative: false, arrowSize }],
    model: { ...read.model, entities: [leader()], drawOrder: [] },
  });

  assert.doesNotMatch(readPicture(withSize(0.6)).svg, /data-part="arrowhead"/);
  assert.match(readPicture(withSize(0.5)).svg, /data-part="arrowhead"/);
});

test("a multileader with no root draws its note where the file places it", () => {
  // A schedule's notes, held as a multileader of no leader, as in a firm's floor plan.
  const note = {
    kind: "multileader",
    handle: "F02",
    layer: "0",
    style: "Standard",
    shafts: [],
    at: [0, 0],
    direction: [1, 0],
    landing: 0,
    roots: [],
    shaft: "straight",
    text: "NOTES:\\P1.\tFIELD VERIFY",
    textAt: [10, 20],
    textAttachment: 1,
    width: 50,
    textDirection: [1, 0],
    lineSpacing: 1,
    lineSpacingStyle: "at-least",
    overallScale: 1,
    textHeight: 2,
    textStyle: "Standard",
    arrowSize: 2,
    attachments: { left: 1, right: 1, top: 9, bottom: 9 },
  } as const;

  const noted: DrawingRead = {
    ...read,
    model: { ...read.model, entities: [note], drawOrder: [] },
  };

  const picture = readPicture(noted);
  assert.match(picture.svg, /NOTES:/);
  assert.match(picture.svg, /FIELD VERIFY/);
  assert.equal(picture.notes.notDrawn["a multileader with no root"], undefined);
});

test("a multileader with no root keeps a framed note or a block with its own tag", async () => {
  const d = createDrawing({ units: "in" });
  const sizes = { textHeight: 0.2, arrowSize: 0.15, landing: 0.3, gap: 0.07 };
  d.leaderStyle({ name: "NOTES", ...sizes, frame: true });
  d.block("KEY", {}, () => d.circle([0, 0], 0.35).attribute("REF", [-0.1, -0.1], { height: 0.2 }));
  d.leaderStyle({ name: "KEYS", ...sizes, block: "KEY", blockScale: 2 });
  d.leader("ROOM", { style: "NOTES", at: [2, 2], to: [1, 1] });
  d.leader({ block: "KEY", attributes: { REF: "42" } }, { style: "KEYS", at: [6, 2], to: [5, 1] });
  // Leave each context's content in place and take its one root away.

  const source = toDXF(d.build()).replace(
    /^ *302\r?\nLEADER\{\r?\n[\s\S]*?^ *303\r?\n\}\r?\n/gm,
    "",
  );

  const file = await readDXF(source, { geometry: true });
  const [note, key] = file.model.entities!;
  assert.ok(note?.kind === "multileader" && key?.kind === "multileader" && key.block);
  assert.deepEqual([note.roots, key.roots], [[], []]);
  assert.equal(note.landingGap, 0.07);
  const picture = pictureDrawing(file);
  const [text, border, insert] = picture.drawing.entities;
  assert.deepEqual(
    picture.drawing.entities.map((e) => e.kind),
    ["paragraph", "polyline", "insert"],
  );
  assert.ok(text?.kind === "paragraph" && border?.kind === "polyline" && insert?.kind === "insert");
  assert.deepEqual(text.at, [2.37, 2.1]);
  assert.ok(border.closed);
  assert.deepEqual(
    border.points[0]?.map((n) => +n.toFixed(6)),
    [2.3, 1.83],
  );
  assert.deepEqual(
    border.points[3]?.map((n) => +n.toFixed(6)),
    [2.3, 2.17],
  );
  assert.equal(picture.handles.get(border), note.handle);
  assert.equal(picture.handles.get(insert), key.handle);
  assert.deepEqual(insert.at, [7, 2]);
  assert.deepEqual(insert.scale, [2, 2]);
  assert.equal(insert.attributes?.["REF"], "42");
  const { svg, notes } = readPicture(file);
  assert.match(svg, />ROOM<\/text>/);
  assert.match(svg, />42<\/text>/);
  assert.deepEqual(Object.keys(notes.notDrawn), []);
  assert.deepEqual(Object.keys(notes.approximate), []);

  const turned: DrawingRead = {
    ...file,
    model: {
      ...file.model,
      entities: [
        {
          ...note,
          textDirection: [0, 1],
          lineSpacing: 1.5,
          lineSpacingStyle: "exactly",
          mask: { offsetFactor: 1.5 },
          textColor: { color: 4 },
          color: 5,
        },
        { ...key, block: { ...key.block, rotation: 60, trueColor: 0x113377 } },
      ],
    },
  };

  const [p, frame, symbol] = pictureDrawing(turned).drawing.entities;
  assert.ok(p?.kind === "paragraph" && frame?.kind === "polyline" && symbol?.kind === "insert");
  assert.equal(p.rotation, 90);
  assert.equal(p.lineSpacing, 1.5);
  assert.equal(p.lineSpacingStyle, "exactly");
  assert.deepEqual(p.mask, { offsetFactor: 1.5 });
  assert.equal(p.color, 4);
  assert.equal(frame.color, 5);
  assert.deepEqual(
    frame.points[3]?.map((n) => +n.toFixed(6)),
    [2.3, 2.03],
  );
  assert.equal(symbol.rotation, 60);
  assert.deepEqual(symbol.color, [17, 51, 119]);

  // The frame alone touches this window. The read must keep its note.
  const wide = source.replace(
    /(\n *145\r?\n)0\.07(?:0*)?\r?\n/g,
    (_, code: string) => code + "20000\n",
  );

  const part = await readDXF(wide, {
    geometry: true,
    only: {
      areas: [
        [
          [20003, 1],
          [20004, 2],
        ],
      ],
    },
  });

  const kept = part.model.entities!.find((e) => e.kind === "multileader" && e.frame);
  assert.ok(kept?.kind === "multileader");
  assert.equal(kept.landingGap, 20000);
});

test("a plot style table a read names and tsdraft does not have plots as no table", () => {
  const layout = read.layouts[0]!;

  const withTable = (plotStyleTable: string): DrawingRead => ({
    ...read,
    layouts: [{ ...layout, plotStyleTable }, ...read.layouts.slice(1)],
  });

  const options = { images, layout: layout.name };

  assert.equal(
    readPicture(withTable("nosuch.ctb"), options).svg,
    readPicture(withTable("acad.ctb"), options).svg,
  );
});

test("a handle the readers do not make keys nothing and scopes no id", () => {
  // Hatches whose handles are long and of one length, which V8 hashes by their length alone, and
  // one whose handle holds markup.
  const long = (i: number) => "A".repeat(19_992) + String(i).padStart(8, "0");
  const base = read.model.entities!.find((e) => e.kind === "polyline")!;

  const hatch = (handle: string) => ({
    kind: "hatch" as const,
    handle,
    layer: base.layer,
    pattern: "SOLID",
    solid: true,
    style: "normal" as const,
    loops: [
      {
        points: [
          [0, 0],
          [1, 0],
          [1, 1],
        ] satisfies Point[],
        flags: 1,
      },
    ],
    gradient: { name: "LINEAR", angle: 0, centered: true, colors: [0xff0000, 0x0000ff] },
  });

  const entities = [
    ...Array.from({ length: 2000 }, (_, i) => hatch(long(i))),
    hatch('1"/><script>x</script>'),
  ];

  const hostile: DrawingRead = {
    ...read,
    model: { ...read.model, entities, drawOrder: [long(0), long(1)] },
  };

  const picture = within(timeLimit(4000), () => readPicture(hostile));
  assert.doesNotMatch(picture.svg, /<script/);
  assert.equal(joinPicture(picture.pieces, picture.defs), picture.svg);
});

test("picture conversion orders entities however their handles are spelled", () => {
  const lines = read.model.entities!.filter((e) => e.kind === "line").slice(0, 2);

  const entities = [
    { ...lines[0]!, handle: "00A" },
    { ...lines[1]!, handle: "0B" },
  ];

  const picture = readPicture({
    ...read,
    model: { ...read.model, entities, drawOrder: ["0b", "a"] },
  });

  const run = runsOf(picture.pieces).find((r) => r.space === "model")!;

  assert.deepEqual([...new Set(run.fragments.map((f) => f.index))], [1, 0]);
});

test("blocks whose handles collide after canonicalizing keep their own names", () => {
  const line = (handle: string, x: number): ReadEntity => ({
    kind: "line",
    handle,
    layer: "0",
    from: [x, 0],
    to: [x, 1],
  });

  const block = (handle: string, name: string, x: number): ReadBlock => ({
    handle,
    name,
    base: [0, 0],
    anonymous: false,
    attributeDefinitions: [],
    entities: [line(name === "FIRST" ? "10" : "11", x)],
    other: {},
  });

  const colliding: DrawingRead = {
    ...read,
    blocks: [block("00a", "SECOND", 2), block("A", "FIRST", 0)],
    model: {
      ...read.model,
      entities: [
        {
          kind: "insert",
          handle: "E",
          layer: "0",
          block: "FIRST",
          blockHandle: "A",
          at: [0, 0],
          scale: [1, 1],
          rotation: 0,
          tags: {},
        },
      ],
    },
  };

  const picture = pictureDrawing(colliding);
  const insert = picture.drawing.entities[0];
  const first = picture.drawing.blocks?.find((b) => b.name === "FIRST");
  const lineOfFirst = first?.entities[0];

  assert.equal(insert?.kind === "insert" && insert.block, "FIRST");
  assert.deepEqual(lineOfFirst?.kind === "line" && lineOfFirst.from, [0, 0]);
});

test("xrefs given as a cycle, or shared by many, are converted once and draw", () => {
  const host: DrawingRead = { ...read, xrefs: [{ name: "BASE", path: "base.dwg", overlay: true }] };
  const xrefs: Pool = {};
  xrefs["BASE"] = { read: host, xrefs };
  assert.match(readPicture(host, { xrefs }).svg, /^<svg /);
  let shared: Pool = {};

  for (let i = 0; i < 24; i++) {
    const node = { read: host, xrefs: shared };
    shared = { BASE: node, OTHER: node };
  }

  within(timeLimit(2000), () => readPicture(host, { xrefs: shared }));
});

test("a viewport freezes an xref's layer by the name its host holds it by", () => {
  const sheet = read.layouts[0]!;

  const host: DrawingRead = {
    ...read,
    xrefs: [{ name: "BASE", path: "base.dwg", overlay: true }],
    model: {
      ...read.model,
      entities: [
        {
          kind: "insert",
          handle: "F00",
          layer: "0",
          block: "BASE",
          at: [0, 0],
          scale: [1, 1],
          rotation: 0,
          tags: {},
        },
      ],
      drawOrder: [],
    },
    layouts: [
      {
        ...sheet,
        viewports: sheet.viewports.map((v) => ({
          ...v,
          frozenLayers: read.layers.map((l) => `BASE|${l.name}`),
        })),
        entities: [],
      },
    ],
  };

  const svg = readPicture(host, { layout: sheet.name, xrefs: { BASE: read } }).svg;
  assert.doesNotMatch(svg, /data-layer="BASE\|/);
});

test("an xref's own attachment draws from the reads given, and a mirrored fitted text spans its points", () => {
  const insertOf = (block: string) =>
    ({
      kind: "insert",
      handle: "F0" + block.length,
      layer: "0",
      block,
      at: [0, 0],
      scale: [1, 1],
      rotation: 0,
      tags: {},
    }) as const;

  const base: DrawingRead = {
    ...read,
    xrefs: [{ name: "SURVEY", path: "survey.dwg", overlay: false }],
    model: { ...read.model, entities: [insertOf("SURVEY")], drawOrder: [] },
  };

  const host: DrawingRead = {
    ...read,
    xrefs: [{ name: "BASE", path: "base.dwg", overlay: false }],
    model: { ...read.model, entities: [insertOf("BASE")], drawOrder: [] },
  };

  const pool: Pool = {};
  pool["BASE"] = { read: base, xrefs: pool };
  pool["SURVEY"] = { read, xrefs: pool };
  assert.match(readPicture(host, { xrefs: pool }).svg, /data-layer="SURVEY\|/);
  assert.equal(
    readPicture(host, { xrefs: { BASE: base } }).notes.notDrawn[
      "an xref whose drawing is not given"
    ],
    1,
  );

  const text = {
    kind: "text",
    handle: "F10",
    layer: "0",
    value: "EXIT",
    at: [1000, 1000],
    stored: [1000, 1000],
    alignAt: [1010, 1000],
    align: "fit",
    startFrom: "file",
    height: 1,
    rotation: 0,
    style: "Standard",
  } as const;

  const drawnWith = (backward: boolean) =>
    readPicture(
      { ...read, model: { ...read.model, entities: [{ ...text, backward }], drawOrder: [] } },
      { margin: 0 },
    ).svg;

  const box = (svg: string) => /viewBox="([^"]+)"/.exec(svg)![1];
  assert.equal(box(drawnWith(true)), box(drawnWith(false)));
});

test("a faded image, clipped or not, is drawn faded and plots", () => {
  const faded: DrawingRead = {
    ...read,
    layouts: read.layouts.map((l) => ({
      ...l,
      entities: l.entities!.map((e) =>
        e.kind === "image"
          ? { ...e, fade: 50, clip: [e.at, [e.at[0] + 1, e.at[1] + 1]] satisfies Point[] }
          : e,
      ),
    })),
  };

  const sheet = readPicture(faded, { images, layout: "C-101" }).svg;
  assert.match(sheet, /<g opacity="0\.50196"><g clip-path=/);
  assert.ok(svgToPDF([sheet]).length > 1000);
});

test("an xref draws its own images, given beside its read", () => {
  const host: DrawingRead = {
    ...read,
    xrefs: [{ name: "BASE", path: "base.dwg", overlay: true }],
    layouts: read.layouts.map((l) => ({
      ...l,
      entities: [
        {
          kind: "insert",
          handle: "F00",
          layer: "0",
          block: "BASE",
          at: [0, 0],
          scale: [1, 1],
          rotation: 0,
          tags: {},
        },
      ],
    })),
  };

  const sheetOnly: DrawingRead = {
    ...read,
    model: { ...read.model, entities: read.layouts[0]!.entities!, drawOrder: [] },
  };

  const without = readPicture(host, { layout: "C-101", xrefs: { BASE: sheetOnly } }).svg;

  const withImages = readPicture(host, {
    layout: "C-101",
    xrefs: { BASE: { read: sheetOnly, images } },
  }).svg;

  assert.doesNotMatch(without, /data:image\/png/);
  assert.match(withImages, /data:image\/png/);
});

test("an xref insert drawn with its attributes keeps the definitions the xref uses", async () => {
  const d = createDrawing({ units: "ft" });

  const square: Point[] = [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
  ];

  const colors = [
    [255, 0, 0],
    [0, 0, 255],
  ] as const;

  d.hatch([{ points: square }], { gradient: { name: "linear", colors } });
  const base = await readDXF(toDXF(d.build()), { geometry: true });
  const h = createDrawing({ units: "ft" });
  h.block("TAGGED", {}, () => h.attribute("TAG", [0, 0], { value: "T", height: 1 }));
  h.insert("TAGGED", [0, 0], { attributes: { TAG: "X-1" } });
  const tagged = await readDXF(toDXF(h.build()), { geometry: true });
  const { blockHandle: _, ...insert } = tagged.model.entities!.find((e) => e.kind === "insert")!;

  const host: DrawingRead = {
    ...tagged,
    xrefs: [{ name: "BASE", path: "base.dwg", overlay: true }],
    model: { ...tagged.model, entities: [{ ...insert, block: "BASE" }] },
  };

  const { svg } = readPicture(host, { xrefs: { BASE: base } });
  const used = [...svg.matchAll(/url\(#([^)]+)\)/g)].map((m) => m[1]);
  assert.equal(used.length, 1);
  assert.ok(used.every((id) => svg.includes(` id="${id}"`)));
});
