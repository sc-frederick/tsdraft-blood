// Make TypeScript's own answer the expected output of every saved read call.
//
//   node blood/reference/record-reads.mjs [names...]
//
// The other calls hold what Blood gave when a script had compared it with TypeScript, down to
// the order of its keys. Blood's readers were rewritten since and list some keys in another
// order, so a read is saved as the reference gives it, with its keys sorted, and the replay sorts
// Blood's before it compares. Nothing here comes from Blood but the inputs and the capacities.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { constants, zstdCompressSync, zstdDecompressSync } from "node:zlib";
import { readDWG, readDXF } from "../../src/index.ts";

const folder = join(import.meta.dirname, "calls");
const LARGE = 8192;
const CHUNK = 4096;
const digest = (bytes) => createHash("sha256").update(bytes).digest();

// As JSON.stringify, but keys are sorted and -0 stays: a program that is handed the read sees it.
function sorted(value) {
  if (Object.is(value, -0)) return "-0";
  if (Array.isArray(value)) return `[${value.map((item) => sorted(item ?? null)).join(",")}]`;
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  const keys = Object.keys(value)
    .filter((key) => value[key] !== undefined)
    .sort();
  return `{${keys.map((key) => JSON.stringify(key) + ":" + sorted(value[key])).join(",")}}`;
}

// A packet is the length of its options, the options and the file. Bit 31 says that the file was
// given as text.
function given(symbol, input) {
  if (!symbol.endsWith("_with")) {
    return { file: new Uint8Array(input), options: { geometry: symbol.endsWith("_geometry") } };
  }
  const head = input.readUInt32LE(0);
  const start = 4 + (head % 2 ** 31);
  const bytes = input.subarray(start);
  const options = JSON.parse(input.subarray(4, start));
  return { file: head >= 2 ** 31 ? bytes.toString() : new Uint8Array(bytes), options };
}

async function answer(symbol, input, capacity) {
  // No room even for the length it needs.
  if (capacity < 4) return Buffer.alloc(0);
  let read;
  try {
    const { file, options } = given(symbol, input);
    read = await (symbol.includes("dwg") ? readDWG : readDXF)(file, options);
  } catch {
    return Buffer.alloc(0);
  }
  const text = Buffer.from(sorted(read));
  const { length } = text;
  if (length > capacity) {
    // A call with too little room gives the length it needs.
    const need = Buffer.alloc(4);
    need.writeUInt32LE(length);
    return need;
  }
  return text;
}

function kept(output) {
  if (output.length <= LARGE) return output;
  const parts = [digest(output)];
  for (let i = 0; i < output.length; i += CHUNK) {
    parts.push(digest(output.subarray(i, i + CHUNK)).subarray(0, 4));
  }
  return Buffer.concat(parts);
}

const names = process.argv.length > 2 ? process.argv.slice(2) : readdirSync(folder);
for (const name of names) {
  const path = join(folder, name.replace(/(\.zst)?$/, ".zst"));
  const raw = zstdDecompressSync(readFileSync(path), {
    params: { [constants.ZSTD_d_windowLogMax]: 27 },
  });
  const out = [];
  let at = 0;
  let count = 0;
  let index = 0;
  while (at < raw.length) {
    const start = at;
    const symbol = raw.subarray(at + 1, at + 1 + raw[at]).toString();
    at += 1 + raw[at];
    const capacity = raw.readUInt32LE(at);
    const size = raw.readUInt32LE(at + 4);
    const input = raw.subarray(at + 8, at + 8 + size);
    at += 8 + size;
    const length = raw.readUInt32LE(at);
    const old = raw.subarray(
      at + 4,
      at + 4 + (length <= LARGE ? length : 32 + 4 * Math.ceil(length / CHUNK)),
    );
    const middle = at;
    at += 4 + old.length;
    if (!symbol.startsWith("tsdraft_import_")) out.push(raw.subarray(start, at));
    else {
      const output = await answer(symbol, input, capacity);
      const n = Buffer.alloc(4);
      n.writeUInt32LE(output.length);
      out.push(raw.subarray(start, middle), n, kept(output));
      count++;
      if (process.env.VERBOSE) {
        // What TypeScript says of a call the old recording has another answer to.
        const was = length > LARGE ? undefined : old.toString();
        const same =
          length === 0
            ? output.length === 0
            : length === output.length &&
              (was === undefined || length === 4 || sorted(JSON.parse(was)) === output.toString());
        if (!same) {
          console.log(`  ${name} call ${index}, ${symbol}: had ${length} bytes, TypeScript gives ${output.length}`);
        }
      }
    }
    index++;
  }
  if (count === 0) continue;
  const data = Buffer.concat(out);
  const small = zstdCompressSync(data, {
    params: {
      [constants.ZSTD_c_compressionLevel]: 19,
      [constants.ZSTD_c_windowLog]: 27,
      [constants.ZSTD_c_enableLongDistanceMatching]: 1,
    },
    pledgedSrcSize: data.length,
  });
  writeFileSync(path, small);
  console.log(`${name}: ${count} reads of ${index} calls, ${small.length} packed`);
}
