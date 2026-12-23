// Older record families the drawing builder normally writes in a newer form.
import { f } from "../src/read/dwg/schema.ts";
import { ENTITY_COMMON, FIELDS_BY_CLASS, FIELDS_BY_TYPE } from "../src/read/dwg/schemas.ts";
import { DICTIONARY_FIELDS } from "../src/read/dwg/object-schemas.ts";
import { XRECORD_FIELDS } from "../src/write/dwg/edit-add.ts";
import { groups } from "./legacy-dwg-roundtrip.mjs";
import { legacyDrawing } from "./legacy-dwg-fixtures.mjs";

function ref(value, code = 4) {
  return { code, value };
}

function object(handle, owner) {
  return {
    handle: ref(handle, 0),
    eed: [],
    reactorCount: 0,
    noXDictionary: 1,
    hasDataStoreData: 0,
    owner: ref(owner),
    reactors: [],
  };
}

function geometry(records) {
  const line = records.find((r) => r.type === 19);
  const base = line.rec;
  let n = Math.max(...records.map((r) => r.handle)) + 1;

  const add = (type, values) => {
    const handle = n++;

    const rec = {
      ...base,
      handle: ref(handle, 0),
      entityMode: 0,
      owner: ref(line.handle),
      ...values,
    };

    records.push({ type, fields: FIELDS_BY_TYPE[type], handle, rec });

    return ref(handle, 3);
  };

  return { line, base, add };
}

export function heavy(three, raised = false) {
  return (records) => {
    const { line, base, add } = geometry(records);

    const vertices = [
      [2, 4, 2],
      [3, 4, 2],
      [3, 5, 2],
      [5, 7, raised ? 3 : 2],
    ].map((point, i) =>
      add(three ? 11 : 10, {
        flags: i === 1 ? 16 : 0,
        point,
        startWidth: i === 0 ? -1 : 2,
        endWidth: 0,
        bulge: i === 0 ? 0.25 : 0,
        vertexId: i,
        tangent: 0,
      }),
    );

    const sequenceEnd = add(6, {});
    const type = three ? 16 : 15;
    Object.assign(line, {
      type,
      fields: FIELDS_BY_TYPE[type],
      rec: {
        ...base,
        flags: three ? 128 : 129,
        splineFlags: 0,
        curveType: 0,
        startWidth: 0,
        endWidth: 0,
        thickness: 0,
        elevation: 0,
        extrusion: [0, 0, -1],
        vertexCount: vertices.length,
        vertices,
        sequenceEnd,
      },
    });
  };
}

export function multiline(broken) {
  return (records) => {
    const { line, base } = geometry(records);

    const vertices = [
      [2, 3, 0],
      [4, 5, 0],
      [6, 7, 0],
    ].map((point, i) => ({
      point,
      direction: [1, 0, 0],
      miter: [0, 1, 0],
      elements: [-1, 1].map((offset) => ({
        parameterCount: 2,
        parameters: [offset, i === 0 || broken ? 0.5 : 0],
        areaCount: 0,
        areaParameters: [],
      })),
    }));

    Object.assign(line, {
      type: 47,
      fields: FIELDS_BY_TYPE[47],
      rec: {
        ...base,
        scale: 1,
        justification: 0,
        base: vertices[0].point,
        extrusion: [0, 0, 1],
        openClosed: 2,
        linesInStyle: 2,
        vertexCount: vertices.length,
        vertices,
        style: ref(0),
      },
    });
  };
}

export function extraFile(drawing, v, kind) {
  const extraClasses = [];

  if (kind === "color") extraClasses.push("DBCOLOR");

  if (kind === "clip") extraClasses.push("ACDBDICTIONARYWDFLT", "SPATIAL_FILTER");

  return legacyDrawing(drawing, v, {
    maintenance: 4,
    extraClasses,
    decorate(records) {
      let next = Math.max(...records.map((r) => r.handle)) + 1;
      const first = Math.max(499, ...records.map((r) => r.type)) + 1;

      function append(type, owner, values) {
        const handle = next++;

        const fields =
          type === 42
            ? DICTIONARY_FIELDS
            : type >= 500
              ? FIELDS_BY_CLASS[extraClasses[type - first]]
              : FIELDS_BY_TYPE[type];

        records.push({ type, handle, fields, rec: { ...object(handle, owner), ...values } });

        return handle;
      }

      if (kind === "clip") {
        const insert = records.find((r) => r.type === 7);

        const dictionary = (name) => ({
          entryCount: 1,
          cloning: 1,
          hardOwner: 1,
          names: [name],
          entries: [ref(next + 1, 2)],
        });

        insert.rec.noXDictionary = 0;
        insert.rec.xDictionary = ref(next, 3);
        const root = append(42, insert.handle, dictionary("ACAD_FILTER"));
        const filters = append(first, root, { ...dictionary("SPATIAL"), defaultEntry: ref(0) });
        const inverseBlock = [2, 0, 0, 3, 0, -1, 0, 6, 0, 0, 1, 0];
        append(first + 1, filters, {
          pointCount: 2,
          points: [
            [1, 1],
            [4, 3],
          ],
          normal: [0, 0, 1],
          origin: [2, 3, 0],
          displayBoundary: 1,
          frontClip: 0,
          backClip: 0,
          inverseBlock,
          clipTransform: inverseBlock,
        });
      } else {
        const line = records.find((r) => r.type === 19);

        if (kind === "color") {
          const id = append(first, 0, {
            color: { index: 0, rgb: 0xc2345678, flags: 3, name: "Sea", book: "Palette" },
          });

          line.rec.colorBook = ref(id, 5);
          line.rec.color = { raw: 0xc001 };
        } else {
          append(80, 0, {});
          append(72, 0, {
            description: "pair",
            unnamed: 0,
            selectable: 1,
            entityCount: 1,
            entities: [ref(line.handle, 5)],
          });
        }
      }
    },
  });
}

export function edits(records, version) {
  const root = records.find((r) => r.type === 42 && r.rec.names.includes("ACAD_LAYOUT"));
  const h = Math.max(...records.map((r) => r.handle)) + 1;
  root.rec.entryCount++;
  root.rec.names = [...root.rec.names, "TSDRAFT"];
  root.rec.entries = [...root.rec.entries, ref(h, 2)];
  records.push({
    handle: h,
    type: 42,
    fields: DICTIONARY_FIELDS,
    rec: {
      ...object(h, root.handle),
      entryCount: 1,
      names: ["Changes"],
      entries: [ref(h + 1, 2)],
      hardOwner: 0,
      cloning: 1,
    },
  });

  const data = groups(version, [
    [70, 1],
    [1, "New"],
    [2, " 000bc "],
    [1, "Bad"],
    [2, "not hex"],
  ]);

  const fields =
    version === 15
      ? XRECORD_FIELDS.map((field) =>
          field.name === "noXDictionary" ? { ...field, from: 15 } : field,
        )
      : XRECORD_FIELDS;

  records.push({
    handle: h + 1,
    type: 79,
    fields,
    rec: { ...object(h + 1, h), cloning: 1, data, size: data.length },
  });
}

export function overrides(records, v) {
  const dim = records.find((r) => r.type === 21);
  const style = records.find((r) => r.type === 53);
  const app = ref(records.find((r) => r.type === 67).handle, 5);
  dim.rec.eed = [
    {
      app,
      data: groups(
        v,
        [
          [0, "DSTYLE"],
          [2, 0],
          [70, 41],
          [40, 2],
          [70, 41],
          [40, 9],
          [70, 3],
          [0, " mm"],
          [70, 371],
          [70, -2],
          [70, 340],
          [5, style.handle],
          [2, 1],
        ],
        true,
      ),
      encoded: true,
    },
  ];
}

export function edges(records) {
  const hatch = records.find((r) => r.type === 78).rec;

  const paths = [
    [
      { type: 1, start: [1, 2], end: [4, 3] },
      { type: 1, start: [4, 3], end: [2, 5] },
      { type: 1, start: [2, 5], end: [1, 2] },
    ],
    [
      {
        type: 2,
        center: [4, 4],
        radius: 2,
        startAngle: 0,
        endAngle: Math.PI * 2,
        counterclockwise: 0,
      },
    ],
    [
      {
        type: 3,
        center: [4, 4],
        ratio: 0.5,
        majorEnd: [2, 0],
        startAngle: 0,
        endAngle: Math.PI * 2,
        counterclockwise: 1,
      },
    ],
    [
      {
        type: 4,
        degree: 2,
        rational: 1,
        periodic: 0,
        knotCount: 6,
        controlCount: 3,
        knots: [0, 0, 0, 1, 1, 1],
        controls: [
          { point: [1, 2], weight: 1 },
          { point: [4, 5], weight: 0.5 },
          { point: [1, 2], weight: 1 },
        ],
        fitCount: 0,
        fitPoints: [],
      },
    ],
  ];

  hatch.extrusion = [0, 0, -1];
  hatch.pathCount = paths.length;
  hatch.paths = paths.map((items) => ({
    flags: 1,
    edgeCount: items.length,
    edges: items,
    boundaryCount: 0,
    boundaries: [],
  }));
}

export function civil(drawing, v, proxy, ambiguous = false) {
  const name = proxy ? "AECC_COGO_POINT" : "AECC_POINT";

  return legacyDrawing(drawing, v, {
    maintenance: 4,
    extraClasses: [name],
    decorate(records) {
      const line = records.find((r) => r.type === 19);
      line.type = Math.max(499, ...records.map((r) => r.type)) + 1;
      line.fields = ENTITY_COMMON;

      if (proxy) {
        const bytes = Buffer.alloc(128);
        bytes.writeUInt32LE(bytes.length, 0);
        bytes.writeUInt32LE(2, 4);

        const cross = [
          [2, 4, 0, 6, 4, 0],
          [4, 2, 0, 4, ambiguous ? 7 : 6, 0],
        ];

        cross.forEach((points, i) => {
          const at = 8 + i * 60;
          bytes.writeUInt32LE(60, at);
          bytes.writeUInt32LE(6, at + 4);
          bytes.writeUInt32LE(2, at + 8);
          points.forEach((n, j) => bytes.writeDoubleLE(n, at + 12 + j * 8));
        });
        Object.assign(line.rec, {
          hasGraphics: 1,
          graphicsSize: v >= 24 ? 128n : 128,
          graphics: Array.from(bytes),
        });
      } else {
        const triples = [
          [27.5, 83.25, 0],
          [13.25, 44.5, 2],
          [13.25, 44.5, 0],
        ];

        if (ambiguous) triples.push(triples[0]);
        line.fields = [...ENTITY_COMMON, ...triples.map((p, i) => f("point" + i, "3BD"))];
        triples.forEach((p, i) => {
          line.rec["point" + i] = p;
        });
      }
    },
  });
}
