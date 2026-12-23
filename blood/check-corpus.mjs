// Replay the upstream suite's saved drawings. A matching fallback is a
// failure. Every successful write must return bytes from its Blood export.
// Use --format lint --fields to also mutate the smallest eligible drawing
// for each field. These checks never invoke an adapter's fallback.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { fromJSON, lint, toDXF, toDWG, toPDF, toSVG } from "../src/index.ts";
import { nativeDWG } from "./container.mjs";
import { toDXFR12 } from "./dxf-r12.mjs";
import { liveOutput } from "./live-output.mjs";
import { requestBytes } from "./response.mjs";
import { wasmEngine } from "./wasm.mjs";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    dir: { type: "string", default: join(import.meta.dirname, "dist/corpus") },
    backend: { type: "string", default: "both" },
    format: { type: "string", default: "dwg" },
    fields: { type: "boolean" },
  },
});

const reference = { dwg: toDWG, dxf: toDXF, svg: toSVG, pdf: toPDF, lint };
const formats = values.format === "all" ? Object.keys(reference) : values.format.split(",");

if (!formats.every((name) => Object.hasOwn(reference, name))) {
  throw Error("Choose --format dwg,dxf,svg,pdf,lint or all");
}

const names = readdirSync(values.dir)
  .filter(
    (name) =>
      /^[\da-f]+\.json$/.test(name) &&
      (!positionals.length || positionals.some((id) => name.startsWith(id))),
  )
  .sort();

if (!names.length) throw Error("No saved test drawings in " + values.dir);

const backends = [];
const wasm = new URL("./dist/tsdraft.wasm", import.meta.url);

function checks(call) {
  const output = liveOutput(call, null);

  return (format, model, bytes) => {
    if (format === "dwg") return nativeDWG(bytes, call);

    if (format === "lint") {
      const data = requestBytes(
        call,
        "tsdraft_lint_input",
        bytes,
        Math.max(4096, bytes.length * 2),
        32 * 1024 * 1024,
      );

      return data && JSON.parse(new TextDecoder().decode(data));
    }

    if (format === "dxf" && model.dxf === "R12") {
      let written = false;

      const value = toDXFR12(model, (symbol, ...args) => {
        const data = call(symbol, ...args);

        if (symbol === "tsdraft_drawing_r12" && data?.length) written = true;

        return data;
      });

      return written ? value : undefined;
    }

    return output(format, model);
  };
}

if (values.backend === "both" || values.backend === "native") {
  const { nativeEngine } = await import("./native.mjs");
  backends.push(["native", nativeEngine(checks)]);
}

if (values.backend === "both" || values.backend === "wasm") {
  backends.push(["wasm", await wasmEngine(readFileSync(wasm), checks)]);
}

if (!backends.length) throw Error("Choose --backend native, wasm or both");

function same(a, b) {
  if (a instanceof Uint8Array && b instanceof Uint8Array) return Buffer.compare(a, b) === 0;

  return isDeepStrictEqual(a, b);
}

const counts = {};
let issues = 0;

function record(label, result, name, detail) {
  const row = (counts[label] ??= {});

  row[result] = (row[result] ?? 0) + 1;

  if (name) {
    issues++;
    console.error(label, result, name, detail ?? "");
  }
}

function compare(format, name, model, bytes) {
  let expected;

  try {
    expected = reference[format](model);
  } catch (error) {
    // A reference crash is not a verdict on the candidate. Keep it
    // separate from inputs the reference writer deliberately rejects.
    const overflow = /call stack/.test(error.message);

    record(format, overflow ? "reference stack limit" : "reference refusal");

    if (format === "dwg" && !overflow) {
      for (const [backend, run] of backends) {
        if (run(format, model, bytes)) record(backend + " " + format, "unexpected write", name);
      }
    }

    return;
  }

  for (const [backend, run] of backends) {
    const label = backend + " " + format;

    try {
      const actual = run(format, model, bytes);

      if (actual === undefined) record(label, "declined", name);
      else if (!same(actual, expected)) record(label, "different", name);
      else record(label, "matched");
    } catch (error) {
      record(label, "failed", name, error.message);
    }
  }
}

for (const name of names) {
  const bytes = readFileSync(join(values.dir, name));
  const text = bytes.toString("utf8");
  const raw = JSON.parse(text);
  let checked;

  if (formats.some((format) => !["dwg", "lint"].includes(format))) {
    try {
      checked = fromJSON(text);
    } catch {
      // The renderers accept a Drawing. A lint test can include a
      // deliberately malformed object that does not meet that contract.
      record("fromJSON", "invalid");
    }
  }

  for (const format of formats) {
    if (format === "dwg" || format === "lint") compare(format, name, raw, bytes);
    else if (checked) compare(format, name, checked, bytes);
  }
}

if (values.fields) {
  const { lintFieldCases } = await import("./check-lint-fields.mjs");

  function* seeds() {
    for (const name of names) yield readFileSync(join(values.dir, name), "utf8");
  }

  let count = 0;

  for (const [label, text] of lintFieldCases(seeds())) {
    const model = JSON.parse(text);
    const bytes = Buffer.from(text);
    const expected = lint(model);

    for (const [backend, run] of backends) {
      const actual = run("lint", model, bytes);

      if (actual === undefined) record(backend + " fields", "declined", label);
      else if (!same(actual, expected)) record(backend + " fields", "different", label);
      else record(backend + " fields", "matched");
    }

    count++;
  }

  console.log("Tested", count, "field variations per backend");
}

console.log("Replayed", names.length, "test drawings", JSON.stringify(counts));

if (issues) throw Error(issues + " Blood corpus checks failed");
