// A synthetic AC1032 field graph. Build it only with the project's typed
// records and writer so that frame CRCs and page checksums are valid.
import { createDrawing, toDWG } from "../src/index.ts";
import { readDWGBytes } from "../src/read/dwg/reader.ts";
import { DICTIONARY_FIELDS } from "../src/read/dwg/object-schemas.ts";
import {
  FIELD_FIELDS,
  LEADER_FIELDS,
  OLE2FRAME_FIELDS,
  SORTENTSTABLE_FIELDS,
  schemaFor,
} from "../src/read/dwg/schemas.ts";
import { readClasses } from "../src/read/dwg/sections.ts";
import { encodeClassesSection } from "../src/write/dwg/sections.ts";
import { copyOf } from "../src/write/dwg/edit.ts";
import { Records } from "../src/write/dwg/edit-records.ts";
import { encodeObject } from "../src/write/dwg/object-frame.ts";

const ref = (value, code = 3) => ({ code, value });

const common = (key, owner) => ({
  handle: ref(key, 0),
  eed: [],
  reactorCount: 0,
  noXDictionary: 1,
  hasDataStoreData: 0,
  owner: ref(owner, 4),
  reactors: [],
});

const dictionary = (key, owner, name, target) => ({
  key,
  bytes: encodeObject(42, DICTIONARY_FIELDS, {
    ...common(key, owner),
    entryCount: 1,
    cloning: 1,
    hardOwner: 1,
    names: [name],
    entries: [ref(target)],
  }),
});

function addClass(doc, cppName, dxfName, instanceCount) {
  const classes = readClasses(
    doc.container.sections.find((s) => s.name === "AcDb:Classes").data,
  ).classes;

  const type = 500 + classes.length;
  classes.push({
    classNumber: type,
    proxyFlags: 0,
    appName: "ObjectDBX Classes",
    cppName,
    dxfName,
    wasZombie: 0,
    itemClassId: 499,
    instanceCount,
    dwgVersion: 33,
    maintenanceVersion: 0,
    unknown1: 0,
    unknown2: 0,
  });

  return { type, sections: new Map([["AcDb:Classes", encodeClassesSection(classes)]]) };
}

export function withFields({
  text = "Plan A-1 / Site",
  template = "Plan %<\\_FldIdx 1>% / %<\\_FldIdx 0>%",
  block = false,
  paper = false,
} = {}) {
  const drawing = createDrawing();
  const place = () => drawing.paragraph(text, { at: [2, 3], height: 0.5, width: 7 });

  if (block) {
    drawing.block("TITLE", {}, place);
    drawing.insert("TITLE", [10, 2]);
  } else if (paper) {
    drawing.layout("A-101", { paper: "ARCH D" }, place);
  } else {
    place();
  }

  const { document: doc } = readDWGBytes(toDWG(drawing.build()));
  const records = new Records(doc);
  const { type, sections } = addClass(doc, "AcDbField", "FIELD", 4);
  const at = doc.handles.findIndex((_, i) => records.kind(i) === "MTEXT");
  const { rec, pad } = records.decoded(at);
  rec.noXDictionary = 0;
  rec.xDictionary = ref(3000);

  const field = (key, owner, evaluator, code, valueString, children = []) => ({
    key,
    bytes: encodeObject(type, FIELD_FIELDS, {
      ...common(key, owner),
      evaluator,
      code,
      childCount: children.length,
      children: children.map((k) => ref(k)),
      objectCount: 0,
      objects: [],
      evaluationOptions: 63,
      filingOptions: 0,
      state: 0,
      status: 0,
      errorCode: 0,
      errorMessage: "",
      value: { flags: 0, dataType: 0, unitType: 0, format: "", valueString: "" },
      valueString,
      valueLength: valueString.length,
      childValueCount: 0,
      childValues: [],
    }),
  });

  return copyOf(doc, {
    records: new Map([[at, records.encode(at, rec, pad)]]),
    sections,
    added: [
      dictionary(3000, doc.handles[at], "ACAD_FIELD", 3001),
      dictionary(3001, 3000, "TEXT", 3002),
      field(3002, 3001, "_text", template, text, [3003, 3004]),
      field(3003, 3002, "AcVar", '\\AcVar Filename \\f "%fn2"', "Site"),
      field(3004, 3002, "AcVar", "\\AcVar ctab", "A-1"),
      field(3005, 0, "AcVar", "\\AcVar Date", "April"),
    ],
  });
}

// Substitute one supported synthetic frame at a line's existing location
// in the object map, retaining its handle, layer and owner.
export function withFrame(data) {
  const drawing = createDrawing();
  drawing.line([0, 0], [1, 0]);
  const { document: doc } = readDWGBytes(toDWG(drawing.build()));
  const records = new Records(doc);
  const at = doc.handles.findIndex((_, i) => records.kind(i) === "LINE");
  const { rec } = records.decoded(at);

  const corners = Array.from({ length: 4 }, (_, i) =>
    [0, 1, 2].map((j) => data.readDoubleLE(2 + 24 * i + 8 * j)),
  );

  const frame = encodeObject(74, OLE2FRAME_FIELDS, {
    ...rec,
    version: 2,
    tileMode: 1,
    dataLength: data.length,
    mark: data.readUInt16LE(),
    corners,
    object: [...data.subarray(98)],
    group73: 0,
  });

  return copyOf(doc, { records: new Map([[at, frame]]) });
}

export function withSort() {
  const d = createDrawing();
  d.line([0, 0], [1, 2]);
  d.circle([500, 300], 1);
  d.line([4, 5], [3, 2]);
  const { document: doc } = readDWGBytes(toDWG(d.build()));
  const records = new Records(doc);
  const { type, sections } = addClass(doc, "AcDbSortentsTable", "SORTENTSTABLE", 1);

  const at = doc.handles.findIndex(
    (_, i) =>
      records.kind(i) === "BLOCK_RECORD" &&
      records.decoded(i).rec.name.toUpperCase() === "*MODEL_SPACE",
  );

  const { rec, pad } = records.decoded(at);
  rec.noXDictionary = 0;
  rec.xDictionary = ref(3000);
  const block = doc.handles[at];

  const sorts = encodeObject(type, SORTENTSTABLE_FIELDS, {
    ...common(3001, 3000),
    entryCount: 3,
    sortHandles: [ref(3, 0), ref(1, 0), ref(1, 0)],
    block: ref(block, 4),
    entities: rec.ownedEntities,
  });

  return copyOf(doc, {
    sections,
    records: new Map([[at, records.encode(at, rec, pad)]]),
    added: [dictionary(3000, block, "ACAD_SORTENTS", 3001), { key: 3001, bytes: sorts }],
  });
}

// Two individually valid arrays exhaust the ordinary budget in combination.
// Keep their files small by encoding the counts in MINSERT records.
export function withArrays(mirrored = false, columnSpacing = 2) {
  const d = createDrawing();
  d.block("BASE", {}, () => d.line([1, 2], [2, 3]));

  for (const name of ["A", "B"]) {
    d.block(name, {}, () => d.insert("BASE", [0, 0]));
  }

  d.insert("A", [0, 0]);
  d.insert("B", [10, 10]);
  const { document: doc } = readDWGBytes(toDWG(d.build()));
  const records = new Records(doc);
  const changes = new Map();

  for (let i = 0; i < doc.count; i++) {
    if (records.kind(i) !== "INSERT") continue;
    const { rec } = records.decoded(i);
    const inBlock = rec.entityMode === 0;
    changes.set(
      i,
      encodeObject(8, schemaFor(8), {
        ...rec,
        columns: mirrored ? 3 : inBlock ? 500 : 900,
        rows: mirrored ? 2 : 500,
        extrusion: mirrored ? [0, 0, -1] : rec.extrusion,
        rotation: mirrored ? 0.75 : rec.rotation,
        columnSpacing,
        rowSpacing: 3,
      }),
    );
  }

  return copyOf(doc, { records: changes });
}

export function withLeaders() {
  const d = createDrawing();
  d.paragraph("Here", { at: [8, 6], height: 0.5, width: 4 });

  for (let i = 0; i < 4; i++) d.line([0, i], [8, 6]);
  const { document: doc } = readDWGBytes(toDWG(d.build()));
  const records = new Records(doc);
  const changes = new Map();
  const handleOf = (kind) => doc.handles[doc.handles.findIndex((_, i) => records.kind(i) === kind)];
  const note = handleOf("MTEXT");
  const style = handleOf("DIMSTYLE") ?? 0;

  for (let i = 0; i < doc.count; i++) {
    if (records.kind(i) !== "LINE") continue;
    const { rec } = records.decoded(i);
    const n = changes.size;
    changes.set(
      i,
      encodeObject(45, LEADER_FIELDS, {
        ...rec,
        unknownBit: 0,
        annotationType: n === 3 ? 3 : 0,
        pathType: n === 2 ? 1 : 0,
        pointCount: 2,
        points: [
          [0, n, 0],
          [8, 6, 0],
        ],
        origin: [0, 0, 0],
        extrusion: [0, 0, 1],
        xDirection: [1, 0, 0],
        blockOffset: [0, 0, 0],
        endOffset: [0, 0, 0],
        hookline: n % 2,
        arrowhead: 1,
        unknownShort: 0,
        unknownBit2: 0,
        unknownBit3: 0,
        annotation: ref(n === 3 ? 0 : note, 5),
        dimensionStyle: ref(style, 5),
      }),
    );
  }

  return copyOf(doc, { records: changes });
}
