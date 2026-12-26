// Run the Blood tests, builds and comparisons with TypeScript.
//
//   node blood/verify.mjs                     everything, in order
//   node blood/verify.mjs unit                generated files, tests and lint
//   node blood/verify.mjs build               release libraries and the programs that checks run
//   node blood/verify.mjs build --only wasm   one of native, wasm and programs
//   node blood/verify.mjs checks --shard 1/4  a quarter of the comparisons
//
// Checks in one process run one at a time, since several measure time or
// start servers. Give each shard its own checkout or machine. Blood lets
// only one build or test own a workspace.
import { execFileSync, spawnSync } from "node:child_process";
import { join } from "node:path";
import { parseArgs } from "node:util";

const here = import.meta.dirname;

const generated = [
  "check-snapshot.mjs",
  "generate-model.mjs --check",
  "generate-builder.mjs --check",
  "generate-page.mjs --check",
  "generate-rules.mjs --check",
  "generate-cad-dxf.mjs --check",
  "generate-scene.mjs --check",
  "generate-standard.mjs --check",
  "generate-dwg-rules.mjs --check",
  "generate-import-dwg.mjs --check",
  "legacy-dwg-plans.mjs --check",
  "generate-read-guard.mjs --check",
];

// Programs that exercise one Blood module, built when a check needs them.
const helpers = {
  "ttf-check": "tsdraft.truetype_check.main",
  "mtext-check": "tsdraft.mtext_check.main",
  reader: "tsdraft.reader.main",
  "model-review": "tsdraft.review.main",
  annotate: "tsdraft.annotate.main",
  "read-fonts-check": "tsdraft.read_fonts_check.main",
};

const engine = { run: "check-engine.mjs" };

// A check names its arguments as it would on the command line. "needs" is a
// helper it opens by itself.
const checks = [
  { run: "check-truetype.mjs dist/ttf-check" },
  { run: "check-mtext.mjs dist/mtext-check" },
  { run: "check-builder.mjs" },
  { run: "check-builder-permit.mjs dist/author" },
  { run: "check-reader-sdk.mjs dist/reader" },
  { run: "check-model-review.mjs dist/model-review" },
  { run: "check-builder-callouts.mjs dist/annotate" },
  { run: "check-standard.mjs dist/library-check" },
  { run: "check-data.mjs dist/library-check" },
  { run: "check-lint-standard.mjs dist/library-check --examples" },
  { run: "check-library.mjs" },
  { run: "check-read-picture-fonts.mjs", needs: "read-fonts-check" },
  { run: "check-write-dwg.mjs dist/library-check" },
  { run: "check-empty-inserts.mjs dist/library-check" },
  { run: "check-many-attributes.mjs dist/library-check" },
  { run: "check-dwg-attributes.mjs dist/library-check 120" },
  { run: "check-plot.mjs" },
  { run: "check-cad-dxf.mjs dist/library-check dist/plate.json --examples" },
  { run: "check-embed.mjs dist/library-check" },
  { run: "--experimental-ffi check-large.mjs" },
  { run: "check-scene.mjs dist/library-check dist/plate.json --examples" },
  { run: "check-scene-options.mjs dist/library-check" },
  { run: "--experimental-ffi check-spline-inserts.mjs --stress" },
  { run: "--experimental-ffi check-scene-cost.mjs" },
  { run: "--experimental-ffi check-walk-limit.mjs" },
  { run: "check-shx.mjs dist/library-check" },
  { run: "check-import-dxf.mjs dist/library-check --examples" },
  { run: "check-import-dxf-options.mjs dist/library-check --examples" },
  { run: "check-import-dxf-codepages.mjs" },
  { run: "check-import-dxf-parity.mjs dist/library-check dist/tsdraft.wasm" },
  { run: "--experimental-ffi check-dxf-fuzz.mjs" },
  { run: "--experimental-ffi check-dwg-fuzz.mjs" },
  { run: "check-import-dwg.mjs dist/library-check" },
  { run: "check-import-dwg-legacy.mjs dist/library-check" },
  { run: "check-import-modeler.mjs dist/library-check" },
  { run: "check-read-guard.mjs dist/library-check --examples" },
  { run: "check-read-picture.mjs dist/library-check --examples" },
  { run: "check-inspect-read.mjs dist/library-check --examples" },
  { run: "check-lint-context-cli.mjs dist/library-check" },
  { run: "check-edit-audit-cli.mjs dist/library-check" },
  { run: "check-questions-cli.mjs dist/library-check" },
  { run: "check-inspect.mjs dist/library-check --examples --dense" },
  { run: "check-intent.mjs dist/library-check" },
  { run: "check-edit-shape.mjs dist/library-check" },
  { run: "check-schedule-cli.mjs dist/library-check" },
  { run: "--experimental-ffi check-lint-edit.mjs dist/library-check --live" },
  { run: "check-preview.mjs dist/library-check --live" },
  { run: "check-callouts.mjs dist/library-check --examples" },
  { run: "check-rewrite-dxf.mjs dist/library-check" },
  { run: "check-rewrite-dwg.mjs dist/library-check" },
  { run: "check-rewrite-scope.mjs dist/library-check" },
  { run: "check-raster.mjs" },
  { run: "check-compression.mjs" },
  engine,
  { run: "check-worker.mjs" },
  { run: "--experimental-ffi check-json.mjs" },
  { run: "--experimental-ffi check-held.mjs" },
  { run: "check-plot-process.mjs" },
  { run: "check-png-processes.mjs" },
];

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    shard: { type: "string", default: "1/1" },
    only: { type: "string", default: "all" },
    list: { type: "boolean" },
  },
});

const stages = positionals.length > 0 ? positionals : ["unit", "build", "checks"];
const [shard, shards] = values.shard.split("/").map(Number);

if (!(shard >= 1 && shard <= shards)) throw new RangeError("Use --shard 1/4 through --shard 4/4");

for (const stage of stages) {
  if (!["unit", "build", "checks"].includes(stage)) throw new Error("Unknown stage " + stage);
}

// No check may send feedback, whatever the settings in this home.
const env = { ...process.env, TSDRAFT_FEEDBACK: "off" };

function run(command, args, cwd = here) {
  execFileSync(command, args, { cwd, env, stdio: "inherit" });
}

const words = (text) => text.split(" ");

function unit() {
  for (const script of generated) run("node", words(script));
  run("blood", ["test"]);
  run("blood", ["test", "--engine", "native"]);
  run("blood", ["check"]);
  run("blood", ["lint"]);
}

function build() {
  // The comparisons with cli/src import tsdraft by name, from dist/.
  run("node", ["node_modules/typescript/bin/tsc", "-p", "tsconfig.build.json"], join(here, ".."));
  run("./build.sh", [values.only]);
}

function comparisons() {
  // The engine check took 131 s in CI. Deal the other 58 among the first
  // three runners (144, 145 and 134 s), leaving the fourth to the engine.
  if (shards === 4) {
    if (shard === 4) return [engine];
    return checks.filter((check) => check !== engine).filter((_, i) => i % 3 === shard - 1);
  }

  return checks.filter((_, i) => i % shards === shard - 1);
}

function compare() {
  const built = new Set();
  const failed = [];

  for (const check of comparisons()) {
    if (values.list) {
      console.log(check.run);
      continue;
    }

    const used = Object.keys(helpers).filter(
      (name) => check.needs === name || words(check.run).includes("dist/" + name),
    );

    for (const name of used) {
      if (built.has(name)) continue;
      run("blood", ["build", helpers[name], "--dev", "-o", "dist/" + name]);
      built.add(name);
    }

    const start = performance.now();
    const { status } = spawnSync("node", words(check.run), { cwd: here, env, stdio: "inherit" });
    const seconds = ((performance.now() - start) / 1000).toFixed(1);
    console.log((status === 0 ? "ok " : "FAILED ") + seconds + "s " + check.run);

    if (status !== 0) failed.push(check.run);
  }

  if (failed.length > 0) {
    console.error("\n" + failed.length + " checks failed\n  " + failed.join("\n  "));
    process.exitCode = 1;
  }
}

if (stages.includes("unit")) unit();

if (stages.includes("build")) build();

if (stages.includes("checks")) compare();
