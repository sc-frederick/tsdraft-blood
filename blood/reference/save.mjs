// Write TypeScript 0.9.1 output under blood/reference/data/. See README.md.
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { constants, gzipSync, zstdCompressSync } from "node:zlib";
import * as tsdraft from "../../src/index.ts";

export const DATA = join(import.meta.dirname, "data");
export const saved = new Map();

const PLAIN = 2048;
const PACKED = 64 * 1024;
const CHUNK = 4096;
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function sum(bytes) {
  let marks = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    marks += sha256(bytes.subarray(i, i + CHUNK)).slice(0, 8);
  }
  return `length ${bytes.length}\nsha256 ${sha256(bytes)}\nchunk ${CHUNK}\n${marks}\n`;
}

// Tests repeat a drawing with small changes, so the packer looks back over the whole of it.
const repeats = (bytes) =>
  zstdCompressSync(bytes, {
    params: {
      [constants.ZSTD_c_compressionLevel]: 19,
      [constants.ZSTD_c_windowLog]: 25,
      [constants.ZSTD_c_enableLongDistanceMatching]: 1,
    },
    pledgedSrcSize: bytes.length,
  });

/** Save named parts in one file, NAME.zst: a line of JSON with the place of each, then the parts. */
export function archive(name, parts) {
  if (saved.has(name)) throw new Error("Saved twice: " + name);
  const bodies = parts.map(([, body]) => Buffer.from(body));
  const index = {};
  let at = 0;
  parts.forEach(([part], i) => {
    index[part] = [at, bodies[i].length];
    at += bodies[i].length;
  });
  const out = repeats(Buffer.concat([Buffer.from(JSON.stringify(index) + "\n"), ...bodies]));
  const path = join(DATA, name + ".zst");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, out);
  saved.set(name, out.length);
}

/**
 * Save a value. Bytes and strings are kept as they are, anything else as JSON.
 * Large values become hashes, unless `keep` says a test must read them back.
 */
export function save(name, value, { keep = false } = {}) {
  if (saved.has(name)) throw new Error("Saved twice: " + name);
  const text = typeof value === "string" ? value : undefined;
  const bytes = Buffer.from(
    text ?? (value instanceof Uint8Array ? value : JSON.stringify(value) + "\n"),
  );
  const path = join(DATA, name);
  mkdirSync(dirname(path), { recursive: true });
  for (const end of ["", ".gz", ".sum"]) rmSync(path + end, { force: true });
  if (bytes.length <= PLAIN) {
    writeFileSync(path, bytes);
    saved.set(name, bytes.length);
    return value;
  }
  const packed = gzipSync(bytes, { level: 9 });
  // Byte 9 names the operating system. Keep the file the same everywhere.
  packed[9] = 255;
  const small = keep || packed.length <= PACKED;
  const out = small ? packed : Buffer.from(sum(bytes));
  writeFileSync(path + (small ? ".gz" : ".sum"), out);
  saved.set(name, out.length);
  return value;
}

/** Saved from TypeScript that is only on the `blood` branch now, so no capture file here writes it. */
const KEPT = /^examples\/copperleaf/;

/** Remove data no capture file writes any more. Only right after a full run. */
export function prune() {
  for (const entry of readdirSync(DATA, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const name = relative(DATA, path);
    if (KEPT.test(name)) continue;
    if (!saved.has(name) && !saved.has(name.replace(/\.(gz|zst|sum)$/, ""))) rmSync(path);
  }
}

/** Save something a test reads, whatever its size. */
export const input = (name, value) => save(name, value, { keep: true });

/** Save the message of the error `run` throws. */
export function refused(name, run) {
  let value;
  try {
    value = run();
  } catch (error) {
    return save(name, error.message);
  }
  throw new Error(name + " did not throw, it gave " + JSON.stringify(value)?.slice(0, 200));
}

/**
 * Save a drawing and everything the library makes of it, in the folder `name`.
 * `make` is a drawing, or draws on a new builder made with `options`.
 */
export function drawing(name, make, options = { units: "in" }) {
  let value = make;
  if (typeof make === "function") {
    const d = tsdraft.createDrawing(options);
    make(d);
    value = d.build();
  }
  rmSync(join(DATA, name), { recursive: true, force: true });
  input(name + "/drawing.json", tsdraft.toJSON(value));
  const r12 = value.dxf === "R12";
  const outputs = {
    "out.dxf": () => tsdraft.toDXF(value),
    "model.svg": () => tsdraft.toSVG(value),
    "lint.json": () => tsdraft.lint(value),
    "text.json": () => tsdraft.inspectText(value),
    "dimensions.json": () => tsdraft.inspectDimensions(value),
    ...(!r12 && {
      "out.dwg": () => tsdraft.toDWG(value),
      "out.pdf": () => value.layouts?.length && tsdraft.toPDF(value),
    }),
  };
  value.layouts?.forEach((layout, i) => {
    outputs[`layout-${i + 1}.svg`] = () => tsdraft.toSVG(value, { layout: layout.name });
  });
  for (const [file, run] of Object.entries(outputs)) {
    let result;
    try {
      result = run();
    } catch (error) {
      // A drawing can lack one output, such as a feature DWG can't hold.
      save(`${name}/${file}.error`, error.message);
      continue;
    }
    if (result) save(`${name}/${file}`, result);
  }
  return value;
}

export { tsdraft };
