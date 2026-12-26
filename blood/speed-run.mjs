// Time each job on the permit set with every package in one process, taking
// turns. speed.mjs prepares the folder and starts this. It starts nothing.
//
//   node --expose-gc --experimental-ffi blood/speed-run.mjs <folder> <rounds> [job,job] [all-jobs]
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [folder, rounds, only, plan] = process.argv.slice(2);
const sides = ["published", "wasm", "native"];
const load = (side, path) => import(pathToFileURL(join(folder, side, path)));

// Each package builds its own copy of the drawing, as a user's file would.
const packages = await Promise.all(
  sides.map(async (side) => {
    const api = await load(side, "src/index.ts");
    const { buildSet } = await load(side, "examples/plan-set/set.ts");
    const { borderDrawing } = await load(side, "examples/plan-set/lib/titleblock.ts");
    const { BORDER } = await load(side, "examples/plan-set/lib/frame.ts");

    return { side, api, build: () => [buildSet(), { xrefs: { [BORDER]: borderDrawing() } }] };
  }),
);

// Read and check the same bytes on every side.
const [drawing] = packages[0].build();
const dxf = packages[0].api.toDXF(drawing);
const dwg = packages[0].api.toDWG(drawing);
const bytes = Buffer.from(dxf);
const { name: layout } = drawing.layouts[2];

for (const one of packages) {
  one.read = await one.api.readDXF(dxf, { geometry: true });
  const header = { file: "permit.dxf", sha256: one.read.sha256, name: "R1" };

  one.edit = one.api
    .editDrawing(header, (e, r) => e.move([r.model.entities[0].handle], { by: [1, 2] }))
    .build(one.read);
  one.copy = one.api.dxfEditor.edit(bytes, one.edit, one.read);
}

// Set by the library that speed.mjs gives the native side, which the edit above has loaded. Without
// it that side would run on Wasm, and its times would say nothing of native.
if (!globalThis.nativeEngineLoaded) throw new Error("The native package didn't load its library");

// A drawing is built again for each run, untimed, so a job never starts from
// what an earlier one left behind. "four jobs" is where that can be shared.
const jobs = {
  build: { run: ({ build }) => build() },
  lint: { drawn: true, run: ({ api }, [d, options]) => api.lint(d, options) },
  toDXF: { drawn: true, run: ({ api }, [d]) => api.toDXF(d) },
  toDWG: { drawn: true, run: ({ api }, [d]) => api.toDWG(d) },
  toPDF: { drawn: true, run: ({ api }, [d, options]) => api.toPDF(d, options) },
  readDXF: { run: ({ api }) => api.readDXF(dxf, { geometry: true }) },
  readDWG: { run: ({ api }) => api.readDWG(dwg, { geometry: true }) },
  "four jobs": {
    run({ api, build }) {
      const [d, options] = build();

      return [api.lint(d, options), api.toPDF(d, options), api.toDWG(d)];
    },
  },
  toSVG: { drawn: true, run: ({ api }, [d, options]) => api.toSVG(d, { ...options, layout }) },
  editDXF: { run: ({ api, read, edit }) => api.editDXF(bytes, edit, read) },
  lintEdit: { run: ({ api, edit, read }) => api.lintEdit(edit, read) },
  checkDrawingRead: { run: ({ api, read }) => api.checkDrawingRead(read) },
  checkEditedCopy: {
    run: ({ api, read, edit, copy }) => api.checkEditedCopy(api.dxfEditor, bytes, read, edit, copy),
  },
};

// A new benchmark, including one with no limit yet, must run exactly once in CI.
if (plan) assert.deepEqual(plan.split(",").sort(), Object.keys(jobs).sort());

// Every order in turn, so no package always follows the same one.
const orders = [
  [0, 1, 2],
  [2, 0, 1],
  [1, 2, 0],
  [2, 1, 0],
  [0, 2, 1],
  [1, 0, 2],
];

const warm = 3;

const median = (list) => {
  const sorted = list.toSorted((a, b) => a - b);
  const half = sorted.length >> 1;

  return sorted.length % 2 === 1 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
};

const names = only ? only.split(",") : Object.keys(jobs);
const results = {};

for (const name of names) {
  const { drawn, run } = jobs[name];
  const times = packages.map(() => []);

  for (let round = 0; round < warm + Number(rounds); round++) {
    for (const i of orders[round % orders.length]) {
      const input = drawn ? packages[i].build() : undefined;
      // Clear what the last run left, or the next one pays for it.
      globalThis.gc();
      const start = performance.now();
      const made = await run(packages[i], input);
      const ms = performance.now() - start;

      if (made === undefined) throw new Error(`${name} gave nothing on ${packages[i].side}`);

      if (round >= warm) times[i].push(ms);
    }
  }

  results[name] = Object.fromEntries(
    sides.map((side, i) => [
      side,
      { ms: median(times[i]), ratio: median(times[i].map((ms, k) => ms / times[0][k])) },
    ]),
  );
}

writeFileSync(join(folder, "result.json"), JSON.stringify(results));
