import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { using } from "../src/engine.ts";
import { createDrawing, readDWG, ReadError, toDWG } from "../src/index.ts";
import { readContainer, section } from "../src/read/dwg/container.ts";
import { decodeObject, readObjectMap, readRawObject } from "../src/read/dwg/objects.ts";
import { buildContainer, DEFAULT_PAGE_SIZE } from "../src/write/dwg/container.ts";
import { encodeObjectMap } from "../src/write/dwg/sections.ts";

import { DecodeBudget } from "../src/read/dwg/decode.ts";
import { readDWGBytes } from "../src/read/dwg/reader.ts";
import { f, num, R2007, R2010 } from "../src/read/dwg/schema.ts";
import { FIELDS_BY_TYPE, FIELDS_BY_CLASS } from "../src/read/dwg/schemas.ts";
import { BitWriter, modularShort, modularChar } from "../src/write/dwg/bits.ts";
import { newStreams } from "../src/write/dwg/encode-fields.ts";
import { infer } from "./generate-dwg-rules.mjs";
import { recordReader } from "./object-read.mjs";
import { objectPlan } from "./object-read-fields.mjs";

// Drive the schema ABI directly too. A fallback can give an identical
// public read while leaving a format or field untested.
const { instance } = await WebAssembly.instantiate(
  readFileSync(new URL("./dist/tsdraft.wasm", import.meta.url)),
);

const wasm = instance.exports;

wasm.__wasm_call_ctors();

const ptr = wasm.blood_alloc(1 << 20, 16);

const reader = recordReader((symbol, input, capacity) => {
  assert.ok(input.length + capacity <= 1 << 20);
  new Uint8Array(wasm.memory.buffer, ptr, input.length).set(input);
  const out = ptr + input.length;
  const n = wasm[symbol](ptr, input.length, out, capacity);

  return n ? new Uint8Array(wasm.memory.buffer, out, n).slice() : undefined;
});

// The same synthetic fields across both type encodings and all three
// stream arrangements. A raw-long size replaces MC before R2010.
function sample(version, count = 3) {
  const s = newStreams();
  const d = s.data;
  d.handle(0, -1);
  d.bs(-250);
  d.bl(-2147483648);
  d.bll(2n ** 56n - 1n);
  d.rd(-0);
  d.dd(1.001, -0);
  d.bl(count);

  for (const value of [-2, 1, 0]) d.bd(value);

  if (version < R2007) {
    d.bs(3);
    d.rc(0xe9);
    d.rc(65);
    d.rc(0);
  } else s.text.tu("A\ud800界");
  s.handles.handle(5, -7);

  if (version >= R2007) {
    d.append(s.text);
    d.rs(s.text.bitLength);
    d.bit(1);
  }

  const body = new BitWriter();

  if (version < R2010) {
    body.bs(19);
    body.rl(body.bitLength + 32 + d.bitLength);
  } else body.ot(19);
  body.append(d);
  const split = body.bitLength;
  body.append(s.handles);
  const bytes = body.toBytes();
  const header = modularShort(bytes.length);

  if (version >= R2010) header.push(...modularChar(bytes.length * 8 - split));

  return Uint8Array.of(...header, ...bytes, 0, 0);
}

const fields = [
  f("handle", "XH"),
  f("short", "BS"),
  f("long", "BL"),
  f("big", "BLL"),
  f("base", "RD"),
  f("value", "DD", { def: (r) => num(r, "base") }),
  f("count", "BL"),
  f("items", "BD", { count: (r) => num(r, "count") }),
  f("text", "TV"),
  f("owner", "H"),
];

for (const version of [15, 18, 21, 24, 27, 32]) {
  for (const layout of [...Object.values(FIELDS_BY_TYPE), ...Object.values(FIELDS_BY_CLASS)])
    assert.ok(objectPlan(layout, version));
  const data = sample(version);

  const format = {
    version,
    ...(version < R2007 && { decode8: (bytes) => new TextDecoder("windows-1252").decode(bytes) }),
  };

  // No table lists the rules of these fields, so make their plan first.
  assert.ok(objectPlan(fields, version, infer));
  const raw = readRawObject(data, { handle: -1, offset: 0 }, format);
  const budget = new DecodeBudget(1000);
  const reference = decodeObject(raw, new Map(), fields, true, budget);
  assert.equal(reference.problem, undefined);
  const cost = budget.units - budget.left;
  const { rec, layout, words } = reader.fields(raw, fields, 1000);
  assert.deepEqual([rec, layout, words], [reference.rec, reference.layout, cost]);
  assert.ok(reader.finite(rec));
  assert.equal(reader.fields(raw, fields, cost - 1), undefined);

  if (version >= R2007) assert.equal(reader.fields(raw, fields, cost).words, cost);

  // Replaying a failed decode must preserve the exact failing field, the
  // charge up to it, and whether a list was refused or the read aborted.
  function outcome(units, parts) {
    const left = new DecodeBudget(units);

    try {
      const result = using(parts, () => decodeObject(raw, new Map(), fields, true, left));

      return { problem: result.problem, left };
    } catch (error) {
      assert.ok(error instanceof ReadError);

      return { error: error.message, left };
    }
  }

  for (let n = 0; n <= cost; n++) assert.deepEqual(outcome(n, reader), outcome(n));

  for (const n of [-1, 0x7fffffff]) {
    const broken = readRawObject(sample(version, n), { handle: -1, offset: 0 }, format);
    assert.equal(reader.fields(broken, fields, 1000), undefined);
    const expected = decodeObject(broken, new Map(), fields);
    assert.match(expected.problem, /field items counts/);
    assert.deepEqual(
      using(reader, () => decodeObject(broken, new Map(), fields)),
      expected,
    );
  }
}

// Rebuild the pages so only the map or object bytes under test are damaged.
function file(map, objects = Uint8Array.of(0xca, 0x0d, 0, 0)) {
  const pageSize = DEFAULT_PAGE_SIZE;

  return buildContainer([
    { name: "AcDb:AcDbObjects", id: 7, data: objects, pageSize, compressed: true },
    { name: "AcDb:Handles", id: 4, data: map, pageSize, compressed: true },
  ]);
}

export async function checkObjectRead(engine) {
  const workshop = readFileSync(new URL("../test/workshop.dwg", import.meta.url));
  const full = { geometry: true, fieldText: true };

  // A read gives the same result without any of these parts, only later. Count their answers.
  const answers = { fields: 0, frames: 0, finite: 0, dropped: 0 };

  const strict = {
    fields(raw, layout, left) {
      const result = reader.fields(raw, layout, left);
      assert.ok(result, "schema " + raw.type);
      answers.fields++;

      return result;
    },
    frames(...args) {
      const frame = reader.frames(...args);

      return (place) => {
        const raw = frame(place);
        assert.ok(raw, "frame " + place);
        answers.frames++;

        return raw;
      };
    },
    finite(record) {
      const finite = reader.finite(record);
      answers.finite += finite;

      return finite;
    },
    dropped(offset) {
      reader.dropped(offset);
      answers.dropped++;
    },
  };

  // Only a read without geometry drops the entities it has no use for.
  for (const options of [full, {}]) {
    const expected = readDWGBytes(workshop, options);
    const direct = using(strict, () => readDWGBytes(workshop, options));
    assert.deepEqual(direct.read, expected.read);
    assert.equal(direct.decoded, expected.decoded);

    if (options === full) {
      const { count } = direct.document;
      assert.ok(answers.fields > count && answers.frames >= count, "fields and frames");
      assert.ok(answers.finite > 0, "finite");
    } else assert.ok(answers.dropped > 0, "dropped");
  }

  const options = { geometry: true, only: { layouts: ["a-101"] } };
  assert.deepEqual(await engine.readDWG(workshop, options), await readDWG(workshop, options));

  // Multiple parts, window boundaries and a text spanning four windows.
  const drawing = createDrawing();

  for (let i = 0; i < 1600; i++) drawing.line([i, 3], [i, 5]);
  drawing.text([1, 2], "界".repeat(65534));
  drawing.line([1, 1], [3, 2]);
  const bytes = toDWG(drawing.build());
  const geometry = { geometry: true };
  assert.deepEqual(await engine.readDWG(bytes, geometry), await readDWG(bytes, geometry));

  const container = readContainer(bytes);
  const objects = section(container, "AcDb:AcDbObjects").data;
  const map = section(container, "AcDb:Handles").data;
  const { entries, sections } = readObjectMap(map);
  assert.ok(sections.length > 2);
  const large = entries.map((entry) => readRawObject(objects, entry)).find((r) => r.size > 100000);
  assert.ok(large);
  large.bytes[large.bytes.length - 1] ^= 1;
  map[sections[0].size] ^= 1;
  map[map.length - 1] ^= 1;
  const damaged = file(map, objects);
  const expected = await readDWG(damaged);
  assert.equal(expected.unread.malformed["a part of the object map whose CRC does not match"], 2);
  assert.equal(expected.unread.malformed["TEXT whose CRC does not match"], 1);
  assert.deepEqual(await engine.readDWG(damaged), expected);

  // Exact high handles, negative deltas, equal offsets and an entry
  // within another record. The sort and overlap rules still apply.
  const safe = 2n ** 53n;

  const high = file(
    encodeObjectMap([
      { handle: safe - 1n, offset: large.offset + 1 },
      { handle: safe, offset: large.offset },
      { handle: safe + 1n, offset: large.offset },
      { handle: 2n * safe - 1n, offset: -1 },
    ]),
    objects,
  );

  assert.deepEqual(await engine.readDWG(high), await readDWG(high));

  // A record with an overlong size must not hide the next valid frame.
  const first = entries[0].offset;
  objects.fill(255, first, first + 8);
  const badSize = file(map, objects);
  assert.deepEqual(await engine.readDWG(badSize), await readDWG(badSize));

  for (const bad of [
    encodeObjectMap([{ handle: 2n * safe, offset: 4 }]),
    encodeObjectMap([{ handle: 2n ** 63n - 1n, offset: 4 }]),
    Uint8Array.of(0, 3, 1, 0, 0),
    Uint8Array.of(0, 11, ...Array(9).fill(128), 0, 0),
    Uint8Array.of(0, 11, 1, ...Array(8).fill(128), 0, 0),
    map.subarray(0, map.length - 4),
    map.subarray(0, map.length - 1),
  ]) {
    const broken = file(bad);
    const error = await readDWG(broken).catch((e) => e);
    assert.ok(error instanceof ReadError);
    await assert.rejects(engine.readDWG(broken), { name: error.name, message: error.message });
  }
}
