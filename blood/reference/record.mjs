// Freeze what a comparison script checked. The script runs Blood and TypeScript
// on each case and asserts they agree. This records the bytes in and out of each
// library call, and saves them only when the whole script passes.
//
//   node --experimental-ffi blood/reference/record.mjs check-schedule.mjs [args]
//
// Calls are grouped by the outermost check-*.mjs on the stack, so check-engine.mjs
// gives one file per check it imports. Blood tests replay them: see README.md.
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { sum } from "./save.mjs";
import { constants, zstdCompressSync } from "node:zlib";

const here = import.meta.dirname;
const blood = dirname(here);
const LARGE = 8192;
const CHUNK = 4096;

const [script, ...args] = process.argv.slice(2);
const groups = new Map();
const digest = (bytes) => createHash("sha256").update(bytes).digest();

Error.stackTraceLimit = 60;

function groupOf() {
  const files = [...new Error().stack.matchAll(/\/(check-[a-z0-9-]+)\.mjs/g)].map((m) => m[1]);
  const own = files.filter((f) => f !== "check-engine");
  return (own.at(-1) ?? files.at(-1) ?? basename(script, ".mjs")).slice("check-".length);
}

globalThis.recordCall = (symbol, input, capacity, output) => {
  const key = createHash("sha256")
    .update(symbol + capacity + ":")
    .update(input)
    .digest("hex");
  const name = groupOf();
  let group = groups.get(name);
  if (!group) groups.set(name, (group = { seen: new Set(), calls: [] }));
  if (group.seen.has(key)) return;
  group.seen.add(key);
  group.calls.push({
    symbol,
    input: Buffer.from(input),
    capacity,
    output: Buffer.from(output ?? []),
  });
};

// Little-endian. A call is: name length and name, capacity, input length and input,
// output length, then the output, or for a large one its SHA-256 and four bytes of the
// SHA-256 of each 4 KB.
function packed({ symbol, input, capacity, output }) {
  const u32 = (n) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(n);
    return b;
  };
  const parts = [Buffer.from([symbol.length]), Buffer.from(symbol), u32(capacity)];
  parts.push(u32(input.length), input, u32(output.length));
  if (output.length <= LARGE) return Buffer.concat([...parts, output]);
  parts.push(digest(output));
  for (let i = 0; i < output.length; i += CHUNK) {
    parts.push(digest(output.subarray(i, i + CHUNK)).subarray(0, 4));
  }
  return Buffer.concat(parts);
}

// Some checks call the WebAssembly library without an engine.
const { instantiate } = WebAssembly;
WebAssembly.instantiate = async (...given) => {
  const made = await instantiate(...given);
  const { memory } = made.instance.exports;
  const exports = { ...made.instance.exports };
  for (const [symbol, run] of Object.entries(exports)) {
    if (!symbol.startsWith("tsdraft_") || run.length !== 4) continue;
    exports[symbol] = (at, length, out, capacity) => {
      const input = Buffer.from(new Uint8Array(memory.buffer, at, length));
      const size = run(at, length, out, capacity) >>> 0;
      recordCall(symbol, input, capacity, new Uint8Array(memory.buffer, out, size));
      return size;
    };
  }
  return { module: made.module, instance: { exports } };
};

const compress = (raw) =>
  zstdCompressSync(raw, {
    params: {
      [constants.ZSTD_c_compressionLevel]: 19,
      [constants.ZSTD_c_windowLog]: 27,
      [constants.ZSTD_c_enableLongDistanceMatching]: 1,
    },
    pledgedSrcSize: raw.length,
  });

// Keep the script's temporary files together, so a run's files can be found.
process.env.TMPDIR = mkdtempSync(join(tmpdir(), "abrec-"));

const native = pathToFileURL(join(here, "record-native.mjs")).href;
const child = pathToFileURL(join(here, "record-process.mjs")).href;
registerHooks({
  resolve(name, context, next) {
    const wrapped = name.endsWith("/native.mjs") || name.endsWith("/wasm.mjs");
    if (wrapped && !context.parentURL?.includes("record-native")) {
      return { url: native, shortCircuit: true };
    }
    if (name === "node:child_process" && !context.parentURL?.includes("/reference/")) {
      return { url: child, shortCircuit: true };
    }
    return next(name, context);
  },
});

process.argv = [process.argv[0], join(blood, script), ...args];
process.on("exit", (code) => {
  if (process.env.UNSTABLE)
    for (const [name, given, why] of unstable)
      console.log("left out", name, given.join(" ").slice(0, 200), "-", why);
  if (unstable.length > 0) console.log(`${script}: ${unstable.length} runs left out`);
  if (code === 0) saveRuns();
  rmSync(process.env.TMPDIR, { recursive: true, force: true });
  if (code !== 0) {
    console.error(`${script} failed, nothing saved`);
    return;
  }
  mkdirSync(join(here, "calls"), { recursive: true });
  for (const [name, { calls }] of groups) {
    const raw = Buffer.concat(calls.map(packed));
    const small = compress(raw);
    writeFileSync(join(here, "calls", name + ".zst"), small);
    const refused = calls.filter((c) => c.output.length === 0).length;
    console.log(
      `${name}: ${calls.length} calls, ${refused} declined, ${raw.length} bytes, ${small.length} packed`,
    );
  }
});
const { base, cases, unstable } = await import(child);

// A file of runs is: the length of a JSON index, the index, then its blobs in order.
function saveRuns() {
  const blobs = [];
  const at = new Map();
  function blob(bytes) {
    const key = digest(bytes).toString("hex");
    if (!at.has(key)) {
      at.set(key, blobs.length);
      blobs.push(bytes);
    }
    return at.get(key);
  }
  // Larger expected output is kept as a .sum, see save.mjs. Text packs well, pictures don't.
  const wanted = (bytes) =>
    bytes.length > (bytes.includes(0) ? 2048 : 16384)
      ? { blob: blob(Buffer.from(sum(bytes))), sum: true }
      : { blob: blob(bytes) };
  const moved = (bytes) =>
    bytes.includes(base) ? Buffer.from(bytes.toString("utf8").replaceAll(base, "{root}")) : bytes;
  const runs = [...cases.values()].map((c) => ({
    program: c.program,
    args: c.args,
    cwd: c.cwd,
    env: c.env,
    ...(c.stdin && { stdin: blob(moved(c.stdin)) }),
    files: [...c.files].map(([path, f]) => ({
      path,
      ...(f.link === undefined ? {} : { link: f.link.replaceAll(base, "{root}") }),
      ...(f.program && { program: f.program }),
      ...(f.bytes &&
        !f.program && { blob: blob(moved(f.bytes)), ...(f.mode !== 0o644 && { mode: f.mode }) }),
    })),
    status: c.wanted.status,
    stdout: wanted(c.wanted.stdout),
    stderr: wanted(c.wanted.stderr),
    made: c.wanted.made.map(({ path, link, bytes }) => ({
      path,
      ...(link !== undefined && { link }),
      ...(bytes && { want: wanted(bytes) }),
    })),
    gone: c.wanted.gone,
  }));
  if (runs.length === 0) return;
  const index = Buffer.from(JSON.stringify({ blobs: blobs.map((b) => b.length), runs }));
  const size = Buffer.alloc(4);
  size.writeUInt32LE(index.length);
  const raw = Buffer.concat([size, index, ...blobs]);
  const small = compress(raw);
  mkdirSync(join(here, "runs"), { recursive: true });
  const name = basename(script, ".mjs").slice("check-".length);
  writeFileSync(join(here, "runs", name + ".zst"), small);
  console.log(`${name}: ${runs.length} runs, ${raw.length} bytes, ${small.length} packed`);
}

await import(pathToFileURL(join(blood, script)).href);
