import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readDWG, toDWG } from "../src/index.ts";
import { readContainer } from "../src/read/dwg/container.ts";
import site from "../examples/site-plan.ts";
import permit from "../examples/plan-set/set.ts";
import { checkDecode } from "./check-decode.mjs";
import { checkDXFR12 } from "./check-dxf-r12.mjs";
import { checkPDF } from "./check-pdf.mjs";
import { nativeEngine } from "./native.mjs";
import { wasmEngine } from "./wasm.mjs";

const wasm = readFileSync(new URL("./dist/tsdraft.wasm", import.meta.url));

assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(wasm)), []);

const engines = [nativeEngine(), await wasmEngine(wasm)];

for (const engine of engines) {
  checkDecode(engine);
  checkDXFR12(engine);
  checkPDF(engine);
}

async function* chunks(bytes) {
  for (let i = 0; i < bytes.length; i += 4096) yield bytes.subarray(i, i + 4096);
}

for (const [name, drawing] of [
  ["site plan", site],
  ["permit set", permit],
]) {
  const bytes = toDWG(drawing);
  const expected = await readDWG(bytes);

  for (const engine of engines) {
    const written = engine.toDWG(drawing);
    assert.deepEqual(written, bytes, name + " DWG");
    assert.deepEqual(await engine.readDWG(chunks(written)), expected, name + " read");
    assert.deepEqual(written, bytes, name + " retained output");
  }

  // A bad trailer must not silently pass the accelerated path. It should
  // get the same section error from the standard reader on both backends.
  const damaged = bytes.slice();
  const objects = readContainer(damaged).sections.find((s) => s.name === "AcDb:AcDbObjects");
  const page = objects.pages[0];
  page.stored[page.consumed] = 1;
  await assert.rejects(readDWG(damaged), /two zero bytes/);

  for (const engine of engines) await assert.rejects(engine.readDWG(damaged), /two zero bytes/);
  console.log("Matched DWG write, read and diagnostics for " + name);
}

console.log("Native and Wasm passed DWG, R12 DXF and PDF checks");
