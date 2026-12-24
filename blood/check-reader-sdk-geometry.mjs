// Compare the public Blood example's projections with retained records from
// the TypeScript readers. Include only input made here or by our own writers.
import assert from "node:assert/strict";
import { decipherSat, fromJSON, readDWG, readDXF, toDWG, toDXF } from "../src/index.ts";
import { legacyDrawing } from "./legacy-dwg-fixtures.mjs";
import { extraFile, heavy, multiline } from "./legacy-dwg-extra.mjs";
import { cadFixtures } from "./check-cad-dxf.mjs";
import { modelerText } from "./modeler-records.mjs";

function measure(e) {
  switch (e.kind) {
    case "dimension":
      return [e.type === "aligned", e.from, e.to, e.line, e.angle];
    case "radial-dimension":
      return [e.type, e.center, e.point, e.start, e.jog];
    case "angular-dimension":
      return [e.type, e.at, e.vertex, e.from, e.to, e.first ?? [], e.second ?? []];
    case "ordinate-dimension":
      return [e.axis, e.origin, e.feature, e.leaderEnd];
    case "arc-length-dimension":
      return [e.center, e.radius, e.startAngle, e.endAngle, e.at, !!e.partial];
    default:
      assert.fail(e.kind);
  }
}

function edge(e) {
  switch (e.kind) {
    case "line":
      return [...e.from, ...e.to];
    case "ellipse":
      return [e.center, e.normal, e.majorAxis, e.ratio, e.startParameter, e.endParameter];
    case "spline":
      return [e.degree, e.knots, e.controlPoints.length, e.weights ?? []];
    default:
      assert.fail(e.kind);
  }
}

function paragraph(t, value = t.value) {
  return [
    value,
    t.at,
    t.height,
    t.rotation,
    t.style,
    [t.width, t.attachment, t.lineSpacing, t.mask?.offsetFactor],
  ];
}

function geometry(e) {
  switch (e.kind) {
    case "line":
      return [e.from, e.to];
    case "arc":
      return [e.center, e.radius, e.start, e.end];
    case "circle":
      return [e.center, e.radius];
    case "point":
      return [e.at, e.rotation];
    case "polyline":
      return [
        e.points,
        e.bulges ?? [],
        e.closed,
        e.width,
        e.widths ?? [],
        !!e.linetypeGeneration,
        !!e.heavy,
      ];
    case "ray":
      return [e.at, e.direction, e.both];
    case "mline":
      return [e.elements, e.closed];
    case "solid":
      return [e.points, !!e.trace];
    case "ellipse":
      return [e.center, e.majorAxis, e.ratio, e.startParameter, e.endParameter];
    case "spline":
      return [
        e.degree,
        e.knots,
        e.controlPoints,
        e.weights ?? [],
        e.closed,
        !!e.periodic,
        e.fitPoints ?? [],
        e.startTangent,
        e.endTangent,
        e.fitTolerance,
        e.knotSpacing,
      ];
    case "wipeout":
      return e.points;
    case "hatch": {
      const g = e.gradient;

      return [
        e.pattern,
        e.style,
        e.solid,
        !!e.associative,
        e.loops.map((l) => [
          l.points,
          l.bulges ?? [],
          l.flags,
          l.boundaries ?? [],
          l.edges?.length ?? 0,
        ]),
        (e.patternLines ?? []).map((l) => [l.angle, l.base, l.offset, l.dashes ?? []]),
        g && [g.name, g.angle, g.centered, g.colors, g.tint],
      ];
    }

    case "image":
      return [
        e.path,
        e.pixels,
        e.at,
        e.u,
        e.v,
        e.clip ?? [],
        !!e.invertClip,
        !!e.transparent,
        e.brightness,
        e.fade,
      ];
    case "underlay":
      return [
        e.path,
        e.page,
        e.at,
        e.scale,
        e.rotation,
        e.clip ?? [],
        !!e.invertClip,
        !!e.monochrome,
        e.fade,
      ];
    case "ole-frame":
      return e.corners;
    case "3dsolid":
    case "region":
    case "body":
      return [e.edges.map(edge), e.edgesUnread ?? 0, !!e.dataUnread];
    case "table":
      return [
        e.style,
        e.at,
        e.direction,
        e.rows,
        e.columns,
        e.title,
        e.header,
        e.cells.map((c) => [
          c.row,
          c.column,
          c.rowSpan,
          c.columnSpan,
          c.text,
          c.block,
          c.blockScale,
          c.alignment,
          c.textHeight,
          c.color,
          c.fill,
        ]),
      ];
    case "text":
      return [
        e.value,
        e.at,
        e.height,
        e.rotation,
        e.style,
        [e.stored, e.startFrom, e.align, e.alignAt],
      ];
    case "mtext":
      return paragraph(e);
    case "insert":
      return [
        e.block,
        e.blockHandle,
        e.at,
        e.scale,
        e.rotation,
        e.clip && [e.clip.outline, !!e.clip.inverted],
        (e.attributes ?? []).map((a) => [
          a.tag,
          a.value,
          !!a.invisible,
          a.paragraph && paragraph(a.paragraph, a.value),
        ]),
      ];
    case "dimension":
    case "radial-dimension":
    case "angular-dimension":
    case "arc-length-dimension":
    case "ordinate-dimension":
      return [e.style, e.measurement, e.text, e.textBelow, e.textAt, !!e.placed, measure(e)];
    case "leader":
      return [e.style, e.points, e.shaft, e.arrowhead, e.note, e.annotation, e.horizontal];
    case "multileader": {
      const b = e.block;

      return [
        e.style,
        e.shaft,
        e.roots.map((r) => [r.at, r.direction, r.landing, r.shafts, !!r.vertical]),
        e.text,
        e.textAt,
        e.textHeight,
        !!e.frame,
        !!e.vertical,
        e.attachments.left,
        e.attachments.right,
        b && [b.name, b.at, b.scale, b.rotation, Object.keys(b.attributes ?? {}).length],
      ];
    }

    default:
      assert.fail(e.kind);
  }
}

function styles(r) {
  return [
    ...r.layers.map((l) => ["layer", l.name, l.color, l.trueColor, l.lineweight, l.locked, l.plot]),
    ...r.linetypes.map((l) => ["linetype", l.name, l.pattern, l.complex, l.marks?.length ?? 0]),
    ...r.textStyles.map((t) => ["text", t.name, t.font, t.height, t.widthFactor]),
    ...r.tableStyles.map((t) => [
      "table",
      t.name,
      t.horizontalMargin,
      t.verticalMargin,
      t.title.textStyle,
      t.header.textHeight,
      t.data.lineweight,
    ]),
    ...r.dimensionStyles.map((d) => [
      "dimension",
      d.name,
      d.annotative,
      d.scale,
      d.precision,
      d.textStyle,
      d.dimensionLineweight,
    ]),
    ...(r.leaderStyles ?? []).map((l) => ["leader", l.name, l.textHeight, l.shaft, l.arrowSize]),
  ];
}

function extraDXF() {
  const groups = [
    0,
    "SECTION",
    2,
    "HEADER",
    9,
    "$ACADVER",
    1,
    "AC1032",
    0,
    "ENDSEC",
    0,
    "SECTION",
    2,
    "ENTITIES",
  ];

  let handle = 16;

  function add(kind, ...pairs) {
    groups.push(0, kind, 5, (handle++).toString(16), 8, "Notes", ...pairs);
  }

  for (const kind of ["RAY", "XLINE"])
    add(kind, 10, -1, 20, 3, 11, 0.6, 21, 0.8, 420, 0x345678, 430, "Paint$Tan");

  for (const kind of ["SOLID", "TRACE"])
    add(kind, 10, 2, 20, 3, 11, 5, 21, 3, 12, 2, 22, 6, 13, 5, 23, 6);
  add(
    "LEADER",
    100,
    "AcDbLeader",
    3,
    "Standard",
    71,
    1,
    72,
    1,
    73,
    3,
    76,
    2,
    10,
    0,
    20,
    0,
    10,
    5,
    20,
    4,
    211,
    1,
    221,
    0,
  );
  const data = Buffer.alloc(102);
  data.writeUInt16LE(0x5580);
  [10, 30, 1, 40, 30, 1, 40, 10, 1, 10, 10, 1].forEach((n, i) => data.writeDoubleLE(n, 2 + 8 * i));
  add(
    "OLE2FRAME",
    100,
    "AcDbOle2Frame",
    70,
    2,
    71,
    2,
    72,
    0,
    90,
    data.length,
    310,
    data.toString("hex"),
  );

  for (const kind of ["BODY", "REGION", "3DSOLID"]) {
    add(kind, 100, "AcDbModelerGeometry", 70, 1);

    for (const line of modelerText.trimEnd().split("\n"))
      groups.push(1, decipherSat(line).replaceAll("^", "^ "));
  }

  add("REGION", 100, "AcDbModelerGeometry", 290, 1);
  groups.push(0, "ENDSEC", 0, "EOF", "");

  return Buffer.from(groups.join("\n"));
}

const normalize = (x) => JSON.parse(JSON.stringify(x));

export async function checkGeometry(run) {
  const kinds = new Set();

  function check(input, r, name) {
    const checkSpace = (entities, args) => {
      const rows = run(input, args)
        .toString()
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line));

      const expected = entities.map((e) => {
        kinds.add(e.kind);

        return [
          e.kind,
          e.layer,
          [
            e.color,
            e.trueColor,
            e.alpha,
            e.linetype,
            e.lineweight,
            e.linetypeScale,
            e.colorBook && [e.colorBook.book, e.colorBook.name],
          ],
          geometry(e),
        ];
      });

      assert.deepEqual(normalize(rows), normalize(expected), name + " " + args.join(" "));
    };

    checkSpace(r.model.entities, ["geometry"]);

    for (const l of r.layouts) if (l.entities?.length) checkSpace(l.entities, ["geometry", l.name]);
    assert.deepEqual(
      normalize(JSON.parse(run(input, ["styles"]))),
      normalize(styles(r)),
      name + " styles",
    );
  }

  const fixtures = new Map(cadFixtures);

  for (const name of [
    "geometry",
    "Arial",
    "nested mirrored inserts",
    "mixed paragraph and one-line attributes",
    "fit, weighted and periodic splines",
    "framed, vertical and double-ended leaders",
    "block leaders, insertion crossings and attributes",
    "fixed and fitted blocks in model and a second sheet",
    "PDF and wipeout frame variables",
    "user pattern and gradients",
  ]) {
    const d = fromJSON(fixtures.get(name));

    const dxf = Buffer.from(toDXF(d)),
      dwg = Buffer.from(toDWG(d));

    check(dxf, await readDXF(dxf, { geometry: true }), name + " DXF");
    check(dwg, await readDWG(dwg, { geometry: true }), name + " DWG");
  }

  // DXF MLINE isn't accepted by the standalone importer. Exercise the typed
  // projection through this project's complete synthetic DWG records.
  const simple = fromJSON(fixtures.get("line"));
  const insert = fromJSON(fixtures.get("mixed paragraph and one-line attributes"));

  for (const [name, bytes] of [
    ["multiline", legacyDrawing(simple, 32, { maintenance: 4, decorate: multiline(false) })],
    ["heavy polyline", legacyDrawing(simple, 32, { maintenance: 4, decorate: heavy(false) })],
    ["color book", extraFile(simple, 32, "color")],
    ["spatial clip", extraFile(insert, 32, "clip")],
  ]) {
    const input = Buffer.from(bytes);
    const read = await readDWG(input, { geometry: true });

    if (name === "spatial clip") assert.ok(read.model.entities.some((e) => e.clip?.outline.length));

    if (name === "color book")
      assert.ok(read.model.entities.some((e) => e.colorBook?.name === "Sea"));

    if (name === "heavy polyline") assert.ok(read.model.entities.some((e) => e.heavy));
    check(input, read, name);
  }

  const extra = extraDXF();
  const r = await readDXF(extra, { geometry: true });
  check(extra, r, "additional DXF");
  assert.deepEqual(
    r.model.entities.filter((e) => e.kind === "ray").map((e) => e.both),
    [false, true],
  );
  assert.deepEqual(
    r.model.entities.filter((e) => e.kind === "solid").map((e) => !!e.trace),
    [false, true],
  );
  assert.deepEqual(
    kinds,
    new Set([
      "line",
      "ray",
      "mline",
      "polyline",
      "circle",
      "point",
      "arc",
      "ellipse",
      "spline",
      "text",
      "insert",
      "mtext",
      "dimension",
      "radial-dimension",
      "angular-dimension",
      "arc-length-dimension",
      "ordinate-dimension",
      "multileader",
      "leader",
      "solid",
      "image",
      "underlay",
      "hatch",
      "wipeout",
      "table",
      "3dsolid",
      "body",
      "region",
      "ole-frame",
    ]),
  );
}
