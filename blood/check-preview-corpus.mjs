// Run the unchanged reference tests through a forwarding module. Save
// only JSON pairs, never expected results. Replay always recomputes the
// reference from the very same bytes passed to Blood.
// From blood/, run node --experimental-ffi check-preview-corpus.mjs --capture.
// Omit --capture to replay, optionally passing a saved id prefix or --backend both.
// --invalid selects structurally valid requests with semantic errors for lint only.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { registerHooks } from "node:module";
import { basename, join, resolve } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import * as reference from "../src/index.ts";
import { isObjectOrArray } from "../src/guards.ts";
import { plainBytes, readBytes } from "./dwg-snapshot.mjs";
import { outputBytes } from "./export-model.mjs";

export * from "../src/index.ts";

const destination = process.env.TSDRAFT_PREVIEW_CAPTURE;
const root = resolve(import.meta.dirname, "..");
const actual = new URL("../src/index.ts", import.meta.url).href;
const tests = new URL("../test/", import.meta.url).href;

if (destination) {
  registerHooks({
    resolve(specifier, context, next) {
      const found = next(specifier, context);

      if (found.url === actual && context.parentURL?.startsWith(tests))
        return { url: import.meta.url, shortCircuit: true };

      return found;
    },
  });
}

function wrap(fn, editIndex, readIndex) {
  return (...args) => {
    const result = fn(...args);

    if (destination) {
      const data = readBytes(args[readIndex], true);
      const plan = plainBytes(args[editIndex], 16 * 1024 * 1024);

      if (data && plan) {
        const hash = createHash("sha256").update(data).update(plan).digest("hex").slice(0, 16);
        const source = new Error().stack.match(/([\w-]+\.test\.ts:\d+)/)?.[1] ?? fn.name;
        const file = join(destination, hash);
        writeFileSync(file + ".read", data);
        writeFileSync(file + ".edit", plan);
        writeFileSync(file + ".source", source);
      }
    }

    return result;
  };
}

export const editPreview = wrap(reference.editPreview, 1, 0);
export const editedRead = wrap(reference.editedRead, 1, 0);
export const lintEdit = wrap(reference.lintEdit, 0, 1);
export const editDXF = wrap(reference.editDXF, 1, 2);
export const editDWG = wrap(reference.editDWG, 1, 2);

function capture(dir) {
  mkdirSync(dir, { recursive: true });
  const target = mkdtempSync(join(dir, "run-"));

  const files = readdirSync(join(root, "test"))
    .filter((n) => /^edit(?:-[\w-]+)?\.test\.ts$/.test(n))
    .sort();

  const result = spawnSync(
    process.execPath,
    [
      "--import",
      import.meta.url,
      "--test",
      "--test-concurrency=1",
      ...files.map((n) => join("test", n)),
    ],
    {
      cwd: root,
      env: { ...process.env, TSDRAFT_PREVIEW_CAPTURE: target },
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    },
  );

  assert.ifError(result.error);

  if (result.status !== 0) throw Error(result.stdout + "\n" + result.stderr);
  assert.ok(readdirSync(target).length, "No edit calls captured");
  writeFileSync(join(dir, "latest"), basename(target));
}

function delta(a, b, path = "") {
  if (isDeepStrictEqual(a, b)) return;

  if (!isObjectOrArray(a) || !isObjectOrArray(b)) return [path, a, b];

  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const problem = delta(a[key], b[key], path + "." + key);

    if (problem) return problem;
  }

  return [path, "shape differs"];
}

async function replay(dir, only, backend, invalid) {
  // Take the raw ABI callback before either adapter installs a fallback.
  const calls = [];

  if (backend === "native" || backend === "both") {
    const { nativeEngine } = await import("./native.mjs");
    calls.push(["native", nativeEngine((f) => f)]);
  }

  if (backend === "wasm" || backend === "both") {
    const { wasmEngine } = await import("./wasm.mjs");
    calls.push([
      "wasm",
      await wasmEngine(readFileSync(new URL("./dist/tsdraft.wasm", import.meta.url)), (f) => f),
    ]);
  }

  assert.ok(calls.length, "Choose --backend native, wasm or both");
  const decoder = new TextDecoder("utf8", { fatal: true });
  const counts = { invalid: 0, rejected: 0, lint: 0, preview: 0, declines: 0, wrong: 0 };
  const target = resolve(dir, readFileSync(join(dir, "latest"), "utf8").trim());

  const ids = readdirSync(target)
    .filter((n) => /^[\da-f]+\.source$/.test(n))
    .map((n) => n.split(".")[0])
    .filter((id) => !only.length || only.some((s) => id.startsWith(s)))
    .sort();

  assert.ok(ids.length, "No saved edit calls");

  for (const id of ids) {
    const file = join(target, id);
    const label = readFileSync(file + ".source", "utf8");
    const data = readFileSync(file + ".read");
    const plan = readFileSync(file + ".edit");
    const read = JSON.parse(data);
    const edit = JSON.parse(plan);

    if (reference.checkEdit(edit).length || reference.checkDrawingRead(read).length) {
      counts.invalid++;
      continue;
    }

    const diagnostics = reference.lintEdit(edit, read);
    const rejected = diagnostics.some((d) => d.severity === "error");

    if (rejected) counts.rejected++;

    if (rejected !== invalid) continue;
    const checks = [["lint-edit", diagnostics, "lint"]];

    if (!rejected) {
      const expected = JSON.parse(
        JSON.stringify(reference.editPreview(read, edit), (_, v) =>
          v instanceof Set || v instanceof Map ? [...v] : v,
        ),
      );

      checks.push(["edit-preview", expected, "preview"]);
    }

    for (const [name, call] of calls)
      for (const [format, answer, key] of checks) {
        const enriched = { format };

        const output = outputBytes(
          call,
          data,
          undefined,
          enriched,
          plan,
          Buffer.from(JSON.stringify(enriched)),
        );

        if (!output) {
          console.error(id, label, name, format, "DECLINE");
          counts.declines++;
          continue;
        }

        const result = JSON.parse(decoder.decode(output));
        const diff = delta(result, answer);

        if (diff) {
          counts.wrong++;
          console.error(id, label, name, format, "DIFF", JSON.stringify(diff).slice(0, 220));
        } else counts[key]++;
      }
  }

  console.log(ids.length, "unique edit inputs", counts);
  assert.equal(counts.wrong, 0, "Incorrect Blood output");
  const successes = ids.length - counts.invalid - counts.rejected;
  const selected = invalid ? counts.rejected : successes;
  assert.ok(selected, "No selected inputs");

  if (!only.length)
    assert.ok(selected >= (invalid ? 128 : 298), "Fewer inputs than the original edit corpus");
  assert.equal(counts.declines, 0, "Every selected operation must complete in Blood");
  assert.equal(counts.lint, selected * calls.length);
  assert.equal(counts.preview, invalid ? 0 : selected * calls.length);
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      invalid: { type: "boolean", default: false },
      backend: { type: "string", default: "native" },
      dir: { type: "string", default: resolve(import.meta.dirname, "dist/preview-corpus") },
      capture: { type: "boolean" },
    },
  });

  const dir = resolve(values.dir);

  if (values.capture) capture(dir);
  await replay(dir, positionals, values.backend, values.invalid);
}
