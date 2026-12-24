// Read broken DWG files with Blood's records and with TypeScript alone, and expect the same read,
// the same document or the same error.
//
//   node --experimental-ffi check-dwg-fuzz.mjs                  15 s of each backend
//   node --experimental-ffi check-dwg-fuzz.mjs --seed 7 --seconds 300 --backend native
//   node --experimental-ffi check-dwg-fuzz.mjs --again DIR      files an earlier run kept
//
// A file that differs is kept in --keep DIR with its options, the smallest of each kind.
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import sitePlan from "../examples/site-plan.ts";
import { isObjectOrArray } from "../src/guards.ts";
import { createDrawing, readDWG, ReadError, toDWG } from "../src/index.ts";
import { crc16 } from "../src/read/dwg/checksum.ts";
import { readContainer } from "../src/read/dwg/container.ts";
import { readObjectMap, readRawObject } from "../src/read/dwg/objects.ts";
import { DWG_READ_LIMITS, readDWGBytes } from "../src/read/dwg/reader.ts";
import { buildContainer, DEFAULT_FILE_HEADER } from "../src/write/dwg/container.ts";
import { partDrawing } from "../test/part-drawing.ts";
import { random } from "../test/read-fuzz.ts";
import { createEngine } from "./engine.mjs";
import { legacyDrawing } from "./legacy-dwg-fixtures.mjs";
import { nativeEngine } from "./native.mjs";
import { objectReader } from "./object-read.mjs";
import { containerReader } from "./read-container.mjs";
import { wasmEngine } from "./wasm.mjs";

const { values: given } = parseArgs({
  options: {
    seed: { type: "string", default: "1" },
    seconds: { type: "string", default: "15" },
    backend: { type: "string" },
    keep: { type: "string" },
    again: { type: "string" },
  },
});

const versions = [15, 18, 21, 24, 27, 32];
const OBJECTS = "AcDb:AcDbObjects";

/** A file's sections, where its format keeps them in pages this can write again. */
function opened(file) {
  const version = Number(Buffer.from(file.subarray(4, 6)).toString());

  if (version === 15 || version === 21) return;

  const sections = readContainer(file).sections.map((s, i) => ({
    name: s.name,
    data: s.data,
    id: i + 1,
    pageSize: 0x7400,
    compressed: true,
  }));

  const objects = sections.find((s) => s.name === OBJECTS).data;
  const map = readObjectMap(sections.find((s) => s.name === "AcDb:Handles").data);
  const format = { version, ...(version < 21 && { decode8: String }) };
  const records = map.entries.map((entry) => readRawObject(objects, entry, format));

  return { version, sections, records, head: file.slice(0, 0x80) };
}

const flip = (data, at, next) => {
  if (next() < 0.5) data[at] ^= 1 << Math.floor(next() * 8);
  else data[at] = [0, 1, 0x7f, 0x80, 0xff][Math.floor(next() * 5)];
};

/** Breaks a few records, mostly with their checksums made right again, or bytes of a section. */
function bend({ version, sections, records, head }, next) {
  const pick = (list) => list[Math.floor(next() * list.length)];
  const bent = sections.map((s) => ({ ...s, data: s.data.slice() }));
  const objects = bent.find((s) => s.name === OBJECTS).data;

  for (let i = 1 + Math.floor(next() * 5); i > 0; i--) {
    if (next() < 0.1) {
      const { data } = pick(bent);

      if (data.length > 0) flip(data, Math.floor(next() * data.length), next);
      continue;
    }

    const record = pick(records);
    const end = record.offset + record.bytes.length - 2;
    const from = next() < 0.95 ? record.dataStart : record.offset;
    // The front of a record holds the counts and flags that the rest depends on.
    const at = from + Math.floor(next() ** 2 * (end - from));

    if (next() < 0.1) {
      const other = pick(records);
      const size = Math.min(end - at, other.bytes.length);
      objects.set(
        sections.find((s) => s.name === OBJECTS).data.subarray(other.offset, other.offset + size),
        at,
      );
    } else flip(objects, at, next);

    if (next() < 0.1) continue;
    const crc = crc16(0xc0c1, objects, record.offset, end);
    objects[end] = crc & 255;
    objects[end + 1] = crc >>> 8;
  }

  const file = new Uint8Array(
    buildContainer(bent, { header: { ...DEFAULT_FILE_HEADER, versionCode: version } }),
  );

  file.set(head.subarray(0, 6));
  file.set(head.subarray(0x0b, 0x0c), 0x0b);
  file.set(head.subarray(0x13, 0x15), 0x13);

  return file;
}

/** Breaks a few bytes of the file itself, or cuts its end off. */
function damage(file, next) {
  const bytes = next() < 0.1 ? file.slice(0, Math.floor(next() * file.length)) : file.slice();

  for (let i = 1 + Math.floor(next() * 4); i > 0 && bytes.length > 0; i--)
    flip(bytes, Math.floor((next() < 0.2 ? next() * 0.05 : next()) * bytes.length), next);

  return bytes;
}

function optionsFor(next) {
  const options = { geometry: next() < 0.6 };

  if (next() < 0.3) options.fieldText = next() < 0.5;

  if (next() < 0.2) options.olePictures = true;

  if (next() < 0.2) options.oleObjects = true;

  if (next() < 0.2) options.blocks = ["1F", "2A"];

  if (options.geometry && next() < 0.2)
    options.only =
      next() < 0.5
        ? { layouts: ["Layout1"] }
        : {
            areas: [
              [
                [0, 0],
                [20, 20],
              ],
            ],
          };

  return options;
}

function attempt(read) {
  try {
    return { value: read() };
  } catch (error) {
    if (!(error instanceof ReadError || error instanceof RangeError)) throw error;

    return { error: `${error.name}: ${error.message}` };
  }
}

/** True where a dictionary's keys, which come from the file, are in another order. */
function reordered(a, b, seen = new Set()) {
  if (!isObjectOrArray(a) || seen.has(a)) return false;
  seen.add(a);
  const keys = Object.keys(a);

  if (!Object.getPrototypeOf(a) && keys.join("\0") !== Object.keys(b).join("\0")) return true;

  return keys.some((key) => reordered(a[key], b[key], seen));
}

/** What differs between the two reads, or nothing. */
async function compare({ engine, whole }, bytes, options, limits = DWG_READ_LIMITS) {
  const want = attempt(() => readDWGBytes(bytes, options, limits));
  const got = attempt(() => whole(bytes, options, limits));
  let difference;

  if (want.error !== got.error)
    difference = `TypeScript says ${want.error ?? "it reads"}, Blood ${got.error ?? "it reads"}`;
  else if (!want.error) {
    if (want.value.decoded !== got.value.decoded) difference = "the budget spent";

    for (const part of ["read", "document"]) {
      const [a, b] = [want.value[part], got.value[part]];
      // The container's functions and the section format's differ and hold nothing of the file.
      const keys = Object.keys(a).filter((key) => key !== "format");
      const key = keys.find((k) => !isDeepStrictEqual(a[k], b[k]));

      if (key) difference = `${part}.${key}`;
    }

    if (!difference && reordered(want.value.read, got.value.read)) difference = "the order of keys";
  }

  if (limits !== DWG_READ_LIMITS) return { want, difference };

  const answer = await engine.readDWG(bytes, options).then(
    (value) => ({ value }),
    (error) => ({ error: `${error.name}: ${error.message}` }),
  );

  if (!difference && answer.error !== want.error) difference = `readDWG says ${answer.error}`;

  if (!difference && !want.error && !isDeepStrictEqual(answer.value, want.value.read))
    difference = "readDWG";

  return { want, difference };
}

const engineOf = (call) => {
  const reader = objectReader(call);
  const container = containerReader(call);

  return {
    engine: createEngine(call),
    whole: (bytes, options, limits) =>
      readDWGBytes(bytes, options, limits, undefined, reader, container),
  };
};

const engines = [];

if (given.backend !== "wasm") engines.push(["native", nativeEngine(engineOf)]);

if (given.backend !== "native") {
  const wasm = readFileSync(new URL("./dist/tsdraft.wasm", import.meta.url));
  engines.push(["Wasm", await wasmEngine(wasm, engineOf)]);
}

const kept = new Map();

function keep(found, bytes, options) {
  const kind = found.replace(/\d+/g, "#");
  const held = kept.get(kind);
  const smallest = held && held.bytes.length <= bytes.length ? held : { found, bytes, options };
  kept.set(kind, { ...smallest, count: (held?.count ?? 0) + 1 });
}

if (given.again) {
  for (const name of readdirSync(given.again).filter((n) => n.endsWith(".dwg"))) {
    const bytes = new Uint8Array(readFileSync(join(given.again, name)));
    const options = JSON.parse(readFileSync(join(given.again, name + ".json"), "utf8"));

    for (const [backend, engine] of engines) {
      const { difference } = await compare(engine, bytes, options);
      console.log(`${backend} ${name}: ${difference ?? "same"}`);

      if (difference) keep(difference, bytes, options);
    }
  }
} else {
  const small = createDrawing();
  small.line([0, 0], [5, 7]);
  small.polyline(
    [
      [0, 0],
      [3, 1],
      [4, 4],
    ],
    true,
  );
  small.text([4, 2], "Café");
  small.paragraph("Sheet A", { at: [2, 1], height: 0.2, width: 3 });
  const drawings = [small.build(), partDrawing()];

  const files = [
    ...versions.flatMap((v) => drawings.map((d) => legacyDrawing(d, v))),
    ...[...drawings, sitePlan].map((d) => new Uint8Array(toDWG(d))),
    new Uint8Array(readFileSync(new URL("../test/workshop.dwg", import.meta.url))),
  ];

  const seeds = files.map((file) => ({ file, parts: opened(file) }));

  for (const { file } of seeds) assert.ok(await readDWG(file, { geometry: true }));

  for (const [backend, engine] of engines) {
    const next = random(Number(given.seed));
    const end = performance.now() + 1000 * Number(given.seconds);
    const count = { reads: 0, malformed: 0, errors: 0 };

    for (const { file } of seeds) {
      for (const geometry of [false, true]) {
        const { difference } = await compare(engine, file, { geometry });

        if (difference) keep(difference, file, { geometry });
      }

      // Past the references a read lists, each record is charged only for those it reads.
      const few = { ...DWG_READ_LIMITS, references: 100 };
      const { difference } = await compare(engine, file, { geometry: true }, few);

      if (difference) keep(`${difference} past 100 references`, file, { geometry: true });
    }

    while (performance.now() < end) {
      const { file, parts } = seeds[Math.floor(next() * seeds.length)];
      const bytes = parts && next() < 0.8 ? bend(parts, next) : damage(file, next);
      const options = optionsFor(next);
      const { want, difference } = await compare(engine, bytes, options);

      if (want.error) count.errors++;
      else if (Object.keys(want.value.read.unread.malformed).length > 0) count.malformed++;
      else count.reads++;

      if (difference) keep(difference, bytes, options);
    }

    const total = count.reads + count.malformed + count.errors;
    console.log(
      `${backend}: ${total} broken files, ${count.malformed} read in part and ${count.errors} not at all`,
    );
    assert.ok(count.malformed > 0 && count.errors > 0);
  }
}

const list = [...kept].toSorted((a, b) => b[1].count - a[1].count);

for (const [i, [, { count, found, bytes, options }]] of list.entries()) {
  console.log(`${count} × ${found}`);

  if (!given.keep) continue;
  mkdirSync(given.keep, { recursive: true });

  const name = join(
    given.keep,
    `${given.seed}-${i}-${found.replace(/[^\w]+/g, "-").slice(0, 60)}.dwg`,
  );

  writeFileSync(name, bytes);
  writeFileSync(name + ".json", JSON.stringify(options));
}

assert.equal(list.length, 0, `seed ${given.seed}: Blood and TypeScript differ`);
