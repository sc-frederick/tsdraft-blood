// Assemble test extensions independently of the parser, using the writer's
// object schemas and synthetic in-memory group streams.
import assert from "node:assert/strict";
import { isString } from "../src/guards.ts";
import { DICTIONARY_FIELDS } from "../src/read/dwg/object-schemas.ts";
import { XRECORD_FIELDS } from "../src/write/dwg/edit-add.ts";

export function groups(version, items, eed = false) {
  const chunks = [];

  for (const [code, value] of items) {
    const tag = Buffer.alloc(eed ? 1 : 2);
    tag.writeUIntLE(code, 0, tag.length);
    chunks.push(tag);

    if (isString(value)) {
      const header = Buffer.alloc(version < 21 ? 3 : 2);

      if (eed && version < 21) {
        header[0] = value.length;
        header[1] = 30;
      } else {
        header.writeUInt16LE(value.length);

        if (version < 21) header[2] = 30;
      }

      chunks.push(header, Buffer.from(value, version < 21 ? "latin1" : "utf16le"));
    } else if (code === 340 || code === 5) {
      const ref = Buffer.alloc(8);

      if (eed) ref.writeBigUInt64BE(BigInt(value));
      else ref.writeBigUInt64LE(BigInt(value));
      chunks.push(ref);
    } else if (Array.isArray(value) || (code >= 40 && code <= 59)) {
      const values = Array.isArray(value) ? [value[0], value[1], value[2] ?? 0] : [value];
      const data = Buffer.alloc(values.length * 8);
      values.forEach((n, i) => data.writeDoubleLE(n, 8 * i));
      chunks.push(data);
    } else {
      const data = Buffer.alloc(
        eed && code === 2 ? 1 : code === 91 || code === 92 || (eed && code === 71) ? 4 : 2,
      );

      data.writeIntLE(value, 0, data.length);
      chunks.push(data);
    }
  }

  // The record encoder requires a plain number array for counted RC fields.
  return Array.from(Buffer.concat(chunks));
}

function add(records, version, record, items, broken = false) {
  assert.ok(record);
  let handle = Math.max(...records.map((r) => r.handle)) + 1;
  const dict = handle;
  record.rec.xDictionary = { code: 3, value: dict };
  record.rec.noXDictionary = 0;

  function common(id, owner) {
    return {
      handle: { code: 0, value: id },
      eed: [],
      reactorCount: 1,
      noXDictionary: 1,
      hasDataStoreData: 0,
      owner: { code: 4, value: owner },
      reactors: [{ code: 4, value: owner }],
      cloning: 1,
    };
  }

  const names = Object.keys(items);
  const entries = names.map((_, i) => ({ code: 2, value: dict + 1 + i }));
  records.push({
    handle: dict,
    type: 42,
    fields: DICTIONARY_FIELDS,
    rec: { ...common(dict, record.handle), hardOwner: 1, entryCount: names.length, names, entries },
  });

  for (const name of names) {
    const data = groups(version, items[name]);

    if (broken) data.pop();
    handle++;
    records.push({
      handle,
      type: 79,
      fields: XRECORD_FIELDS,
      rec: { ...common(handle, dict), size: data.length, data },
    });
  }
}

export function addParagraphs(records, v) {
  for (const record of records.filter((r) => r.type === 2 || r.type === 3)) {
    const items = [
      [70, record.type === 2 ? 2 : 4],
      [2, "REPLACED"],
    ];

    if (record.type === 3) items.push([340, records.find((r) => r.type === 19).handle]);
    items.push(
      [1, "Embedded Object"],
      [10, [7, 8, 0]],
      [11, [0, 1, 0]],
      [210, [0, 0, -1]],
      [7, "standard"],
      [71, 5],
      [40, 1.5],
      [41, 17],
      [73, 2],
      [44, 1.25],
      [3, "New "],
      [1, "tag"],
    );
    add(records, v, record, { ACAD_MLATT: items });
  }
}

export function addText(records, v, broken = false, prefix = "older ") {
  const mtext = records.find((r) => r.type === 44);

  const items = {
    ACAD_MTEXT_2008_RT: [
      [3, prefix],
      [1, "format"],
    ],
  };

  if (v >= 21) {
    delete items.ACAD_MTEXT_2008_RT;
    items.ACAD_MTEXT_2013_RT = [
      [3, "Σ "],
      [1, "format"],
    ];
    items.ACAD_MTEXT_STRIKE_RT = [[340, records.find((r) => r.type === 19).handle]];
  }

  add(records, v, mtext, items, broken);
}

export function addClip(records, v) {
  const image = records.find((r) => r.rec.clipPoints?.length);
  const ring = image.rec.clipPoints;

  const items = [
    [102, "ACAD_INVERTEDCLIP_ROUNDTRIP"],
    [10, [1, 2]],
    [10, [2, 3]],
    [10, [3, 4]],
    [10, [1, 2]],
    [102, "ACAD_INVERTEDCLIP_ROUNDTRIP_COMPARE"],
  ];

  for (const point of [...ring, ring[0]]) items.push([10, point]);
  add(records, v, image, { ACAD_XREC_ROUNDTRIP: items });
}

export function addLeader(records, v) {
  const leader = records.find((r) => r.rec.context?.roots);
  const root = leader.rec.context.roots[0];
  add(records, v, leader, {
    ACAD_XREC_ROUNDTRIP: [
      [102, "ROUNDTRIP_MLCONTEXT"],
      [272, 1],
      [174, 3],
      [175, 2],
      [273, 7],
      [274, 8],
      [91, root.index],
      [40, 1.75],
      [102, "ACAD_ROUNDTRIP_2010_MLEADER"],
      [272, 1],
      [41, 2],
      [102, "Leaderline1"],
      [91, root.lines[0].index],
      [92, 0xc3000001 | 0],
    ],
  });
}

export function addColumns(records, v, fixed = false, cycle = false) {
  const [main, other] = records.filter((r) => r.type === 44);
  const app = { code: 5, value: records.find((r) => r.rec.name === "ACAD").handle };

  const data = groups(
    v,
    [
      [0, "ACAD_MTEXT_COLUMN_INFO_BEGIN"],
      [70, 75],
      [70, fixed ? 1 : 2],
      [70, 76],
      [70, 2],
      [70, 79],
      [70, 0],
      [70, 48],
      [40, 4],
      [70, 49],
      [40, 1.25],
      [70, 50],
      [70, 2],
      [40, 7.5],
      [40, 6],
      [0, "ACAD_MTEXT_COLUMN_INFO_END"],
      [0, "ACAD_MTEXT_DEFINED_HEIGHT_BEGIN"],
      [70, 46],
      [40, 12],
      [0, "ACAD_MTEXT_DEFINED_HEIGHT_END"],
      [0, "ACAD_MTEXT_COLUMNS_BEGIN"],
      [5, cycle ? main.handle : other.handle],
      [0, "ACAD_MTEXT_COLUMNS_END"],
    ],
    true,
  );

  main.rec.eed = [{ app, data, encoded: true }];
}

export function addStyleData(records, v) {
  const source = records.find((r) => r.type === 67);
  const control = records.find((r) => r.type === 66).rec;

  function register(name, items) {
    const handle = Math.max(...records.map((r) => r.handle)) + 1;
    const rec = { ...source.rec, handle: { code: 0, value: handle }, name };
    records.push({ ...source, handle, rec });
    control.entryCount++;
    control.entries = [...control.entries, { code: 2, value: handle }];

    return { app: { code: 5, value: handle }, data: groups(v, items, true), encoded: true };
  }

  const annotative = register("AcadAnnotative", [
    [70, 0],
    [70, 1],
  ]);

  const dimension = records.find((r) => r.type === 69).rec;
  dimension.eed = [annotative];

  if (v < 21) {
    const ref = records.find(
      (r) => r.type === 57 && r.rec.name.toUpperCase() === "CONTINUOUS",
    ).handle;

    dimension.eed.push(
      register("ACAD_DSTYLE_DIM_LINETYPE", [
        [70, 380],
        [5, ref],
      ]),
    );
  }

  const text = records.find((r) => r.type === 53).rec;
  text.eed = [
    annotative,
    {
      app: { code: 5, value: source.handle },
      data: groups(
        v,
        [
          [0, "Font family\0"],
          [71, 12],
        ],
        true,
      ),
      encoded: true,
    },
  ];
}
