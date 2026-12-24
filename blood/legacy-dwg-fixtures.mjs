// Synthetic, in-memory drawings only. Reuse the writer's records, selecting
// the fields and encodings of each version before joining the bit streams.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { takeRecords } from "./legacy-dwg-records.mjs";
import { newStreams, encodeFields } from "../src/write/dwg/encode-fields.ts";
import { joinStreams, CRC16_SEED } from "../src/write/dwg/object-frame.ts";
import { modularChar, modularShort } from "../src/write/dwg/bits.ts";
import { encodeObjectMap, encodeTemplate } from "../src/write/dwg/sections.ts";
import { buildContainer, DEFAULT_FILE_HEADER } from "../src/write/dwg/container.ts";
import { HEADER_START, CLASSES_START } from "../src/read/dwg/sections.ts";
import { CLASS_FIELDS, CLASSES_HEAD_FIELDS } from "../src/read/dwg/class-schema.ts";
import { HEADER_FIELDS } from "../src/read/dwg/header-schema.ts";
import { holds, R2000, R2007, R2010 } from "../src/read/dwg/schema.ts";
import { FIELDS_BY_CLASS } from "../src/read/dwg/schemas.ts";
import { crc16 } from "../src/read/dwg/checksum.ts";

// This copy of the database module hands its records to the fixture. The
// writer's own copy still encodes them.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    return specifier === "./object-frame.ts" && context.parentURL?.endsWith("/database.ts?records")
      ? next("./legacy-dwg-records.mjs", { ...context, parentURL: import.meta.url })
      : next(specifier, context);
  },
});

const { buildDatabase } = await import("../src/write/dwg/database.ts?records");

hooks.deregister();

function streams(version, fixed) {
  const s = newStreams();

  if (version < R2007) {
    if (fixed) s.handles = s.data;
    s.text = {
      tu(value) {
        const raw = value.replace(/[\x80-\x9f\u0100-\uffff]/g, (c) =>
          c === "€" ? "\x80" : "\\U+" + c.charCodeAt(0).toString(16).padStart(4, "0"),
        );

        s.data.bs(raw.length + 1);
        s.data.bytes(Buffer.from(raw, "latin1"));
        s.data.rc(0);
      },
    };
  }

  return s;
}

const nil = { code: 4, value: 0 };

// encodeFields writes fields active in R2018. Remove inapplicable
// nested members before handing it the selected older layout.
function nested(version, fields) {
  return fields
    .filter((f) => holds(f, version))
    .map((f) => {
      const field = { ...f };
      delete field.from;
      delete field.before;

      if (Array.isArray(f.type)) field.type = nested(version, f.type);

      if (version === R2000 && field.type === "CMC") field.type = "BS";

      return field;
    });
}

function indexed(fields, rec) {
  const item = { ...rec };

  for (const field of fields) {
    const value = item[field.name];

    if (value === undefined) continue;

    if (field.type === "CMC")
      item[field.name] = value.rgb >>> 24 === 195 ? value.rgb & 255 : value.index;

    if (Array.isArray(field.type))
      item[field.name] = Array.isArray(value)
        ? value.map((v) => indexed(field.type, v))
        : indexed(field.type, value);
  }

  return item;
}

function encode(version, s, fields, rec) {
  const selected = [];
  const values = { ...rec };

  for (const f of fields) {
    if (!holds(f, version)) continue;
    const field = { ...f };
    delete field.from;
    delete field.before;

    if (Array.isArray(f.type)) field.type = nested(version, f.type);

    if (version === R2000 && Array.isArray(f.type) && values[f.name] !== undefined) {
      const value = values[f.name];
      values[f.name] = Array.isArray(value)
        ? value.map((item) => indexed(f.type, item))
        : indexed(f.type, value);
    }

    if (f.when && !f.when(values, {})) {
      delete values[f.name];
      continue;
    }

    if (version === R2000 && f.type === "ENC") {
      // Indexed only. There is no transparency word for BYBLOCK.
      values[f.name] = { raw: values[f.name].raw & 511 };
    }

    if (version === R2000 && f.type === "CMC") {
      const { index, rgb } = values[f.name];
      values[f.name] = rgb >>> 24 === 195 ? rgb & 255 : index;
      field.type = "BS";
    }

    // The test styles use an ASCII first string (e.g. DSTYLE) followed
    // by binary, unmodified numeric groups.
    if (version < R2007 && f.type === "EED") {
      values[f.name] = values[f.name].map(({ app, data, encoded }) => {
        if (encoded) return { app, data };

        if (data[0] !== 0) return { app, data };
        const units = data[1] + 256 * data[2];
        assert.ok(units < 256);
        const text = Buffer.from(data.slice(3, 3 + units * 2)).toString("utf16le");

        return {
          app,
          data: [0, units, 30, 0, ...Buffer.from(text, "latin1"), ...data.slice(3 + units * 2)],
        };
      });
    }

    if (version < R2007 && f.name === "textArea") values.textArea = Array(256).fill(0);

    if (values[f.name] === undefined) {
      if (f.type === "H") values[f.name] = nil;
      else if (f.type === "B" || f.type === "BS") values[f.name] = 0;
      else if (f.type === "TV") values[f.name] = "";
    }

    selected.push(field);
  }

  encodeFields(selected, values, s);
}

function join(version, s) {
  if (version >= R2007) return joinStreams(s, 1);
  const handleStart = s.data.bitLength;

  if (s.data !== s.handles) s.data.append(s.handles);

  return { bytes: s.data.toBytes(), handleStart };
}

// Construct the older row and cell records independently of the native
// projection. Table entities use the same block of picture geometry.
function oldStyle(rec) {
  const [verticalMargin, horizontalMargin] = rec.table.style.margins;

  return {
    ...rec,
    flowDirection: 0,
    flags: 0,
    horizontalMargin,
    verticalMargin,
    suppressTitle: 0,
    suppressHeader: 0,
    rows: [3, 1, 2].map((id) => {
      const { style } = rec.styles.find((row) => row.id === id);
      const { textStyle, textHeight, alignment, color } = style.format;

      return {
        textStyle,
        textHeight,
        alignment,
        textColor: color,
        fillColor: style.background,
        filled: Number(style.background.rgb >>> 24 !== 200),
        dataType: 0,
        unitType: 0,
        format: "",
        borders: style.borders.map((b) => ({
          lineweight: b.lineweight,
          visible: 1,
          color: b.color,
        })),
      };
    }),
  };
}

function oldTable(rec, version) {
  const { rows, columns, merged, tableStyle } = rec.content;

  const cells = rows.flatMap((row, y) =>
    row.cells.map((cell, x) => {
      const h = cell.contents[0];
      const range = merged.find((m) => m.left === x && m.top === y);
      const wide = range ? range.right - range.left + 1 : 1;
      const tall = range ? range.bottom - range.top + 1 : 1;
      const overrides = {};
      let mask = 0;

      if (cell.style.overrides & 16) {
        mask |= 1;
        overrides.alignment = cell.style.format.alignment;
      }

      if (cell.style.overrides & 512) {
        mask |= 4;
        overrides.fillColor = cell.style.background;
      }

      if (h.format.overrides & 32) {
        mask |= 8;
        overrides.color = h.format.color;
      }

      if (h.format.overrides & 128) {
        mask |= 32;
        overrides.textHeight = h.format.textHeight;
      }

      const block = h.type === 4;

      const record = {
        type: block ? 2 : 1,
        edgeFlags: 0,
        merged: 0,
        autoFit: Number((h.format.propertyFlags & 256) !== 0),
        mergedWidth: wide,
        mergedHeight: tall,
        rotation: 0,
        content: h.block ?? nil,
        attributes: [],
        hasOverrides: Number(mask !== 0),
      };

      if (block) {
        record.blockScale = h.format.blockScale;
        record.hasAttributes = 0;
      }

      if (version >= R2007) {
        record.value = h.value ?? {
          flags: 5,
          dataType: 512,
          unitType: 0,
          format: "",
          valueString: "",
        };
        record.unknownLong = 0;
      } else if (!block) record.text = h.value.valueString;

      if (mask) Object.assign(record, overrides, { overrides: mask, virtualEdges: 0 });

      return record;
    }),
  );

  return {
    ...rec,
    flags: 0,
    columnCount: columns.length,
    rowCount: rows.length,
    tableStyle,
    columnWidths: columns.map((c) => c.width),
    rowHeights: rows.map((row) => row.height),
    cells,
    hasTableOverrides: 0,
    hasBorderColors: 0,
    hasBorderLineweights: 0,
    hasBorderVisibles: 0,
  };
}

function frame(version, type, fields, rec) {
  if (version < R2010 && rec.context?.roots) {
    rec = { ...rec, arrowheadCount: 0, arrowheads: [] };
  }

  if (version < R2010 && rec.table?.style && rec.styles) {
    fields = FIELDS_BY_CLASS.TABLESTYLE;
    rec = oldStyle(rec);
  } else if (version < R2010 && rec.content?.merged) {
    fields = FIELDS_BY_CLASS.ACAD_TABLE;
    rec = oldTable(rec, version);
  }

  const s = streams(version, false);

  if (version >= R2010) s.data.ot(type);
  encode(version, s, fields, rec);

  if (version < R2010) {
    const prefix = newStreams().data;
    prefix.bs(type);
    const { handleStart } = join(version, copyData(s));
    prefix.rl(prefix.bitLength + 32 + handleStart);
    prefix.append(s.data);
    s.data = prefix;
  }

  const { bytes, handleStart } = join(version, s);
  const head = modularShort(bytes.length);

  if (version >= R2010) head.push(...modularChar(bytes.length * 8 - handleStart));
  const out = Buffer.concat([Buffer.from(head), bytes, Buffer.alloc(2)]);
  out.writeUInt16LE(crc16(CRC16_SEED, out, 0, out.length - 2), out.length - 2);

  return out;
}

function copyData(s) {
  const data = newStreams().data;
  data.append(s.data);

  return { ...s, data };
}

function fixed(version, wide, sentinel, records) {
  const s = streams(version, true);

  if (version >= R2007) s.data.rl(0);

  for (const [fields, rec] of records) encode(version, s, fields, rec);
  const { bytes, handleStart } = join(version, s);

  if (version >= R2007) new DataView(bytes.buffer).setUint32(0, handleStart, true);
  const start = wide ? 24 : 20;
  const end = start + bytes.length;
  const out = Buffer.alloc(Math.max(end + 18, 42));
  out.set(sentinel);
  out.writeUInt32LE(bytes.length, 16);
  out.set(bytes, start);
  out.writeUInt16LE(crc16(CRC16_SEED, out, 16, end), end);
  out.set(
    sentinel.map((v) => 255 - v),
    end + 2,
  );

  return out;
}

function chains(records, cycle) {
  const byHandle = new Map(records.map(({ handle, rec }) => [handle, rec]));

  for (const { rec } of records) {
    for (const [key, type] of [
      ["ownedEntities", "Entity"],
      ["attributes", "Attribute"],
      ...(rec.vertexCount !== undefined && rec.sequenceEnd ? [["vertices", "Vertex"]] : []),
    ]) {
      const list = rec[key];

      if (!list) continue;
      rec["first" + type] = list[0] ?? nil;
      rec["last" + type] = list.at(-1) ?? nil;
      list.forEach(({ value }, i) => {
        const item = byHandle.get(value);
        const next = list[i + 1] ?? nil;
        item.noLinks = Number(!cycle && i % 2 === 0 && next.value === value + 1);

        if (!item.noLinks) {
          item.previousEntity = list[i - 1] ?? nil;
          item.nextEntity = cycle ? list[0] : next;
        }
      });
    }
  }
}

function located(sections, map) {
  const head = Buffer.alloc(128);
  const objects = sections.find((s) => s.name === "AcDb:AcDbObjects").data;

  const ordered = ["Header", "Classes", "Handles", "Template"].flatMap((name, index) => {
    const entry = sections.find((s) => s.name === "AcDb:" + name);

    return entry ? [{ ...entry, id: index === 3 ? 4 : index }] : [];
  });

  let offset = head.length;
  head.writeUInt32LE(ordered.length, 21);
  const chunks = [head];

  for (const [i, s] of ordered.entries()) {
    if (s.id === 2) {
      const base = offset;
      chunks.push(objects);
      offset += objects.length;
      s.data = encodeObjectMap(
        map.map(({ handle, offset }) => ({ handle, offset: offset + base })),
      );
    }

    head[25 + i * 9] = s.id;
    head.writeUInt32LE(offset, 26 + i * 9);
    head.writeUInt32LE(s.data.length, 30 + i * 9);
    chunks.push(s.data);
    offset += s.data.length;
  }

  head.set(Buffer.from("95a04e2899821ae55e41e05f9d3a4d00", "hex"), 27 + 9 * ordered.length);

  return Buffer.concat(chunks);
}

// Invert the project's chapter 5 interleave for the data symbols. The
// reader skips parity symbols. Use both ordinary and interleaved pages.
function interleave(bytes, width, blocks = Math.ceil((Math.ceil(bytes.length / 8) * 8) / width)) {
  const out = Buffer.alloc(blocks * 255);

  for (let i = 0; i < bytes.length; i++)
    out[(i % width) * blocks + Math.floor(i / width)] = bytes[i];

  return out;
}

function longs(...numbers) {
  const buf = Buffer.alloc(8 * numbers.length);
  numbers.forEach((n, i) => buf.writeBigInt64LE(BigInt(n), 8 * i));

  return buf;
}

// A literal of complete 32-byte groups followed by a distance-one run
// of zero bytes. This exercises both the long literal count in chapter
// 5 and the extra length bit in the 0x0X instruction.
function packedZeros(prefix, run) {
  const n = prefix.length;
  assert.equal(n % 32, 0);
  assert.equal(prefix.at(-1), 0);
  const size = n < 278 ? [15, n - 23] : [15, 255, (n - 278) & 255, (n - 278) >> 8];
  const parts = [Buffer.from(size)];

  for (let i = 0; i < n; i += 32) {
    for (let k = 24; k >= 0; k -= 8) parts.push(prefix.subarray(i + k, i + k + 8));
  }

  parts.push(Buffer.from([13, 0, run === 48 ? 128 : 0]));

  return Buffer.concat(parts);
}

function interleaved(sections, corrupt, compressed) {
  const pages = [];
  const map = [];

  const add = (bytes) => {
    pages.push(bytes);

    return pages.length;
  };

  for (const [index, section] of sections.entries()) {
    const name = Buffer.from(section.name + "\0", "utf16le");
    const encoding = index % 2 === 0 ? 4 : 1;
    const refs = [];

    for (let offset = 0; offset < section.data.length; offset += 512) {
      const bytes = section.data.subarray(offset, offset + 512);
      const number = add(encoding === 4 ? interleave(bytes, 251) : bytes);
      refs.push(longs(offset, 0, number, bytes.length, bytes.length, 0, 0));
    }

    map.push(
      longs(section.data.length, 512, 0, 0, name.length, 0, encoding, refs.length),
      name,
      ...refs.toReversed(),
    );
  }

  // A compressed page containing three reversed literals followed by
  // an overlapping back-reference.
  const packed = Buffer.from([0x20, 0, 0, 3, 99, 98, 97, 0x0a, 2, 0]);

  if (corrupt === "match") packed[8] = 9;
  const number = add(interleave(packed, 251));
  const name = Buffer.from("AcDb:RevHistory\0", "utf16le");
  map.push(
    longs(32, 512, 0, 0, name.length, 0, 4, 1),
    name,
    longs(0, 0, number, 32, packed.length, 0, 0),
  );
  const sm = Buffer.concat(map);
  const padded = Buffer.alloc(Math.ceil(sm.length / 32) * 32);
  padded.set(sm);
  const stored = compressed ? packedZeros(padded, 32) : sm;
  const smId = add(interleave(stored, 239));
  const pm = Buffer.concat(pages.map((page, i) => longs(page.length, i + 1)));
  const header = Buffer.alloc(0x480);
  const plain = Buffer.alloc(239 * 3);
  plain.writeInt32LE(-272, 24);
  const word = (at, n) => plain.writeBigUInt64LE(BigInt(n), 32 + at);
  word(0, 272);
  word(24, 1);
  word(
    56,
    pages.reduce((total, p) => total + p.length, 0),
  );
  word(80, pm.length);
  word(88, pm.length);
  word(96, pages.length);
  word(160, sections.length + 1);
  word(176, stored.length);
  word(192, smId);
  word(200, compressed ? padded.length + 32 : sm.length);
  word(216, 1);

  if (corrupt === "factor") word(216, 0);

  if (corrupt === "size") word(200, 0x40000000);

  if (corrupt === "overlap") pm.writeBigInt64LE(1n, 24);

  if (compressed) {
    const payload = packedZeros(plain.subarray(32, 32 + 224), 48);
    plain.writeInt32LE(payload.length, 24);
    plain.set(payload, 32);
  }

  header.set(interleave(plain, 239, 3), 128);

  return Buffer.concat([header, ...pages, interleave(pm, 239)]);
}

export function legacyDrawing(
  drawing,
  version,
  { maintenance = 0, corrupt, template = true, decorate, extraClasses = [], pdfAlias = false } = {},
) {
  const db = buildDatabase(drawing);
  const first = db.map.reduce((least, { offset }) => Math.min(least, offset), Infinity);
  const records = takeRecords();
  assert.equal(records.length, db.map.length);

  for (const { handle, offset } of db.map) records[offset - first].handle = handle;
  decorate?.(records, version);

  if (version === R2000) chains(records, corrupt === "chain");
  const objects = [db.objects.subarray(0, first)];
  db.map = [];
  let offset = first;

  for (const { handle, type, fields, rec } of records) {
    const bytes = frame(version, type, fields, rec);
    objects.push(bytes);
    db.map.push({ handle, offset });
    offset += bytes.length;
  }

  db.objects = Buffer.concat(objects);
  db.map.sort((a, b) => a.handle - b.handle);
  assert.ok(db.map.length > 0);
  const wide = version >= R2010 && maintenance > 3;
  const header = fixed(version, wide, HEADER_START, [[HEADER_FIELDS, db.header]]);

  const definitions = db.classes.map((c) =>
    pdfAlias && c.dxfName === "PDFUNDERLAY" ? { ...c, dxfName: "PDFREFERENCE" } : c,
  );

  for (const dxfName of extraClasses) {
    definitions.push({
      classNumber: 500 + definitions.length,
      proxyFlags: 0,
      appName: "Fixture",
      cppName: dxfName,
      dxfName,
      wasZombie: 0,
      itemClassId: dxfName.startsWith("AECC_") ? 0x1f2 : 0x1f3,
      instanceCount: 1,
      dwgVersion: 25,
      maintenanceVersion: 0,
      unknown1: 0,
      unknown2: 0,
    });
  }

  const classes = fixed(version, wide, CLASSES_START, [
    [
      CLASSES_HEAD_FIELDS,
      { maxClassNumber: 499 + definitions.length, zero1: 0, zero2: 0, trueBit: 1 },
    ],
    ...definitions.map((c) => [CLASS_FIELDS, c]),
  ]);

  if (corrupt === "header") header[16] ^= 1;

  if (corrupt === "object") db.objects[db.map[0].offset + 3] ^= 1;

  const sections = [
    ["AcDbObjects", db.objects],
    ["Handles", encodeObjectMap(db.map)],
    ["Classes", classes],
    ["Header", header],
    ...(template ? [["Template", encodeTemplate(db.measurement)]] : []),
  ].map(([name, data], i) => ({
    name: "AcDb:" + name,
    data,
    id: i + 1,
    pageSize: 4096,
    compressed: true,
  }));

  const file =
    version === R2000
      ? located(sections, db.map)
      : version === R2007
        ? interleaved(sections, corrupt, maintenance > 0)
        : buildContainer(sections, {
            header: {
              ...DEFAULT_FILE_HEADER,
              maintenanceVersion: maintenance,
              versionCode: version,
            },
          });

  file.set(Buffer.from("AC10" + version));
  file[11] = maintenance;
  file[19] = 30;

  return new Uint8Array(file);
}
