// Make TypeScript's own answer the wanted output of every saved run of read-dxf, read-dwg,
// edit-dxf, edit-dwg and write-dwg, but for a drawing over 300 KB.
//   node blood/reference/record-read-runs.mjs [names...]
// As record-reads.mjs does for calls: Blood's readers list some keys in another order, so
// the wanted JSON has its keys sorted and "repeat" sorts Blood's before it compares. An edit is
// compared by its bytes.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { constants, zstdCompressSync, zstdDecompressSync } from "node:zlib";
import { editDWG, editDXF, readDWG, readDXF, toDWG } from "../../src/index.ts";

const folder = join(import.meta.dirname, "runs");
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

// As JSON.stringify, but keys are sorted and -0 stays.
function sorted(value) {
  if (Object.is(value, -0)) return "-0";
  if (Array.isArray(value)) return `[${value.map((item) => sorted(item ?? null)).join(",")}]`;
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  const keys = Object.keys(value)
    .filter((key) => value[key] !== undefined)
    .sort();
  return `{${keys.map((key) => JSON.stringify(key) + ":" + sorted(value[key])).join(",")}}`;
}

// As sum_of in reference-runs.blood.
function sum(bytes) {
  const marks = [];
  for (let at = 0; at < bytes.length; at += 4096) {
    marks.push(digest(bytes.subarray(at, at + 4096)).slice(0, 8));
  }
  return Buffer.from(
    `length ${bytes.length}\nsha256 ${digest(bytes)}\nchunk 4096\n${marks.join("")}\n`,
  );
}

const names = process.argv.length > 2 ? process.argv.slice(2) : readdirSync(folder);
for (const name of names) {
  const path = join(folder, name.replace(/(\.zst)?$/, ".zst"));
  const raw = zstdDecompressSync(readFileSync(path), {
    params: { [constants.ZSTD_d_windowLogMax]: 27 },
  });
  const size = raw.readUInt32LE(0);
  const { blobs, shared = [], runs } = JSON.parse(raw.subarray(4, 4 + size));
  const parts = [];
  let start = 4 + size;
  for (const n of blobs) parts.push(raw.subarray(start, (start += n)));
  for (const file of shared) parts.push(zstdDecompressSync(readFileSync(join(folder, "../shared", `${file}.zst`))));
  const keep = (bytes, limit = 16384) => {
    const large = bytes.length > limit;
    parts.push(large ? sum(bytes) : bytes);
    return { blob: parts.length - 1, sum: large };
  };

  let count = 0;
  for (const run of runs) {
    const [command] = run.args;
    if (run.program !== "tsdraft-blood" || !/^((read|edit)-(dxf|dwg)|write-dwg)$/.test(command)) continue;
    const at = (file) => parts[run.files.find((f) => `{root}/${f.path}` === file).blob];
    const source = run.args.at(-1);
    const given = run.args.indexOf("--options");
    let options = {};
    try {
      if (given > 0) options = JSON.parse(at(run.args[given + 1]));
    } catch {
      // The command refuses options that are not JSON, before any read.
      continue;
    }
    if (run.args.includes("--geometry")) options.geometry = true;
    const file = new Uint8Array(source === "-" ? parts[run.stdin] : at(source));
    if (command === "write-dwg") {
      if (run.args.length !== 2 || file.length > 300_000) continue;
      let drawing;
      try {
        drawing = JSON.parse(Buffer.from(file).toString());
      } catch {
        // The words of JSON.parse are the engine's, not the library's.
        continue;
      }
      count++;
      try {
        run.stdout = keep(Buffer.from(toDWG(drawing)), 2048);
        run.status = 0;
        run.stderr = keep(Buffer.alloc(0));
      } catch (error) {
        run.status = 1;
        run.stdout = keep(Buffer.alloc(0));
        run.stderr = keep(Buffer.from(`tsdraft: ${error.message}\n`));
      }
      continue;
    }
    count++;
    if (command.startsWith("edit-")) {
      const dwg = command === "edit-dwg";
      try {
        const plan = JSON.parse(at(run.args[1]));
        const scope = { geometry: true, only: plan.only, ...(dwg ? {} : { fieldText: true }) };
        const read = await (dwg ? readDWG : readDXF)(file, scope);
        const out = Buffer.from((dwg ? editDWG : editDXF)(file, plan, read));
        run.stdout = keep(out, out.includes(0) ? 2048 : 16384);
        run.status = 0;
        run.stderr = keep(Buffer.alloc(0));
      } catch (error) {
        run.status = 1;
        run.stdout = keep(Buffer.alloc(0));
        run.stderr = keep(Buffer.from(`tsdraft: ${error.message}\n`));
      }
      continue;
    }
    try {
      const read = await (command === "read-dwg" ? readDWG : readDXF)(file, options);
      run.status = 0;
      run.stdout = { ...keep(Buffer.from(sorted(read))), sorted: true };
      run.stderr = keep(Buffer.alloc(0));
    } catch (error) {
      run.status = 1;
      run.stdout = keep(Buffer.alloc(0));
      run.stderr = keep(Buffer.from(`tsdraft: ${error.message}\n`));
    }
  }
  if (count === 0) continue;

  // Only what the runs use, each once.
  const place = new Map();
  const out = [];
  const common = [];
  const put = (i) => {
    const key = digest(parts[i]);
    // Shared files are numbered after the blobs, whose count is known at the end.
    if (shared.includes(key.slice(0, 16))) {
      if (!common.includes(key.slice(0, 16))) common.push(key.slice(0, 16));
      return -1 - common.indexOf(key.slice(0, 16));
    }
    if (!place.has(key)) place.set(key, out.push(parts[i]) - 1);
    return place.get(key);
  };
  for (const run of runs) {
    if (run.stdin != null) run.stdin = put(run.stdin);
    run.stdout.blob = put(run.stdout.blob);
    run.stderr.blob = put(run.stderr.blob);
    for (const f of run.files) if (f.blob != null) f.blob = put(f.blob);
    for (const m of run.made) if (m.want) m.want.blob = put(m.want.blob);
  }
  const number = (i) => (i < 0 ? out.length - 1 - i : i);
  for (const run of runs) {
    if (run.stdin != null) run.stdin = number(run.stdin);
    for (const want of [run.stdout, run.stderr, ...run.made.flatMap((m) => m.want ?? [])]) want.blob = number(want.blob);
    for (const f of run.files) if (f.blob != null) f.blob = number(f.blob);
  }
  const index = Buffer.from(JSON.stringify({ blobs: out.map((b) => b.length), shared: common, runs }));
  const head = Buffer.alloc(4);
  head.writeUInt32LE(index.length);
  const data = Buffer.concat([head, index, ...out]);
  const packed = zstdCompressSync(data, {
    params: {
      [constants.ZSTD_c_compressionLevel]: 19,
      [constants.ZSTD_c_windowLog]: 27,
      [constants.ZSTD_c_enableLongDistanceMatching]: 1,
    },
    pledgedSrcSize: data.length,
  });
  writeFileSync(path, packed);
  console.log(`${name}: ${count} reads and edits of ${runs.length} runs, ${packed.length} packed`);
}
