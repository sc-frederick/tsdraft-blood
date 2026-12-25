// Call the compiled Node-API binary through separate Node environments.
// The public package and CLI are exercised by check-package.mjs --native.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { isMainThread, Worker, workerData } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import { decompress } from "../src/read/dwg/lz77.ts";
import { addonEngine } from "./addon.mjs";
import { addonName } from "./build-addon.mjs";
import { symbols } from "./calls.mjs";
import { compressPage } from "./container.mjs";
import { createEngine } from "./engine.mjs";

const path = fileURLToPath(new URL("./dist/" + addonName, import.meta.url));
const library = createRequire(import.meta.url)(path);
const engine = addonEngine(path, createEngine);
const encode = addonEngine(path, (call) => (page) => compressPage(page, call));
const compress = library.tsdraft_compress_page;
const size = 29696;
const pair = new Uint8Array(2 * size + 128);
const page = pair.subarray(0, size);
const destination = pair.subarray(size);

assert.deepEqual(Object.keys(library).sort(), [...symbols].sort());

const detached = new Uint8Array(size);

detached.buffer.transfer();

for (const invalid of [
  undefined,
  [],
  new Int8Array(size),
  new Uint32Array(size),
  new DataView(new ArrayBuffer(size)),
  new Uint8Array(new SharedArrayBuffer(size)),
  detached,
]) {
  assert.throws(() => compress(invalid, destination), TypeError);
  assert.throws(() => compress(page, invalid), TypeError);
}

assert.throws(() => compress(), TypeError);

assert.throws(() => compress(page, page.subarray(1)), TypeError);

assert.throws(() => compress(pair.subarray(size - 1), page), TypeError);

for (let round = 1; round <= 20; round++) {
  const step = round * (workerData ?? 1);

  for (let i = 0; i < page.length; i++) page[i] = (i * step) % 251;

  const length = compress(page, destination);
  assert.ok(length > 0 && length <= destination.length);
  const saved = destination.slice(0, length);
  const encoded = encode(page);
  const shared = new Uint8Array(new SharedArrayBuffer(size));
  shared.set(page);
  assert.deepEqual(encode(shared), encoded);
  assert.deepEqual(decompress(encoded, size).data, page);
  assert.deepEqual(encoded, saved);
}

const drawing = engine.createDrawing({ dxf: "R2018" }).line([0, 0], [1, 2]).build();
const dxf = engine.toDXF(drawing);

assert.match(dxf, /AC1032/);

assert.deepEqual(engine.lint(drawing), []);

if (isMainThread) {
  // Node closes an addon with the last thread that uses it, here before that thread has ended.
  const alone = `const { Worker } = require("node:worker_threads");
    const work = \`const compress = require(${JSON.stringify(path)}).tsdraft_compress_page;
      if (!compress(new Uint8Array(4096), new Uint8Array(8192))) throw new Error("no page");\`;
    const next = (left) => left && new Worker(work, { eval: true }).once("exit", (code) => {
      if (code) throw new Error("worker " + code);
      next(left - 1);
    });
    next(3);`;

  const { status, signal, stderr } = spawnSync(process.execPath, ["-e", alone], {
    encoding: "utf8",
  });

  assert.equal(status, 0, `Node ended with ${signal ?? status} after its workers did: ${stderr}`);

  const workers = [2, 3, 5, 7].map(
    (seed) => new Worker(new URL(import.meta.url), { workerData: seed }),
  );

  for (const [status] of await Promise.all(workers.map((worker) => once(worker, "exit")))) {
    assert.equal(status, 0);
  }

  assert.equal(engine.toDXF(drawing), dxf);
  console.log("Checked", symbols.length, "Node-API operations and four concurrent workers.");
}
