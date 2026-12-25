// Run the Blood tests, builds and comparisons with TypeScript.
//
//   node blood/verify.mjs                     everything, in order
//   node blood/verify.mjs unit                generated files, tests and lint
//   node blood/verify.mjs build               release libraries and command
//   node blood/verify.mjs build --only wasm   one of native, wasm and command
//   node blood/verify.mjs checks --shard 1/4  a quarter of the comparisons
//
// Checks in one process run one at a time, since several measure time or
// start servers. Give each shard its own checkout or machine. Blood lets
// only one build or test own a workspace.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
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
  "raster-check": "tsdraft.raster_check.main",
  "project-fonts-check": "tsdraft.project_fonts_check.main",
  "project-media-check": "tsdraft.project_media_check.main",
  "read-fonts-check": "tsdraft.read_fonts_check.main",
  "dev-watch-check": "tsdraft.dev_watch_check.main",
  "dev-state-check": "tsdraft.dev_state_check.main",
  "write-check": "tsdraft.write_check.main",
  "tsdraft-record-check": "tsdraft.record_check.main",
  "proof-check": "tsdraft.proof_check.main",
  "publish-check": "tsdraft.publish_check.main",
  "job-xrefs-check": "tsdraft.job_xrefs_check.main",
  "edit-pictures-check": "tsdraft.edit_pictures_check.main",
  "edit-plan-check": "tsdraft.edit_plan_check.main",
  "plot-pair-check": "tsdraft.plot_pair_check.main",
  "command-parts-check": "tsdraft.command_parts_check.main",
};

// A check names its arguments as it would on the command line. "needs" is a
// helper it opens by itself. "resvg" needs the optional PNG renderer.
const checks = [
  { run: "check-truetype.mjs dist/ttf-check" },
  { run: "check-mtext.mjs dist/mtext-check" },
  { run: "check-builder.mjs" },
  { run: "check-builder-permit.mjs dist/author" },
  { run: "check-reader-sdk.mjs dist/reader" },
  { run: "check-model-review.mjs dist/model-review" },
  { run: "check-builder-callouts.mjs dist/annotate" },
  { run: "check-standard.mjs dist/tsdraft-blood" },
  { run: "check-data.mjs dist/tsdraft-blood" },
  { run: "check-lint-standard.mjs dist/tsdraft-blood --examples" },
  { run: "check-command.mjs" },
  { run: "check-command-parts.mjs dist/command-parts-check" },
  { run: "check-mcp-transport.mjs dist/tsdraft-blood" },
  { run: "check-mcp-skills.mjs dist/tsdraft-blood" },
  { run: "check-mcp-native.mjs dist/tsdraft-blood" },
  { run: "check-mcp-modules.mjs dist/tsdraft-blood" },
  { run: "check-mcp-reader.mjs dist/tsdraft-blood" },
  { run: "check-mcp-execute.mjs dist/tsdraft-blood" },
  { run: "check-command-feedback.mjs dist/tsdraft-blood" },
  { run: "check-cli-raster.mjs", needs: "raster-check", resvg: true },
  { run: "check-cli-project-fonts.mjs", needs: "project-fonts-check", resvg: true },
  { run: "check-render-png.mjs dist/tsdraft-blood", resvg: true },
  { run: "check-write-job.mjs dist/tsdraft-blood", resvg: true },
  { run: "check-write-job-parity.mjs dist/tsdraft-blood", resvg: true },
  { run: "check-write-update.mjs dist/tsdraft-blood", resvg: true },
  { run: "check-write-cli.mjs dist/tsdraft-blood", resvg: true },
  { run: "check-write-races.mjs dist/tsdraft-blood" },
  { run: "check-write-place.mjs dist/tsdraft-blood" },
  { run: "check-cli-render-xrefs.mjs dist/tsdraft-blood" },
  { run: "check-cli-project-media.mjs dist/project-media-check" },
  { run: "check-read-picture-fonts.mjs", needs: "read-fonts-check" },
  { run: "check-render-project.mjs dist/tsdraft-blood" },
  { run: "check-cli-dev-watch.mjs dist/dev-watch-check" },
  { run: "check-cli-dev-state.mjs dist/dev-state-check" },
  { run: "check-cli-dev-http.mjs dist/tsdraft-blood" },
  { run: "check-dev-command.mjs dist/tsdraft-blood" },
  { run: "check-render-read.mjs dist/tsdraft-blood" },
  { run: "check-render-command.mjs dist/tsdraft-blood" },
  { run: "check-module-host.mjs" },
  { run: "check-render-program.mjs dist/tsdraft-blood dist/author" },
  { run: "check-cli-given.mjs dist/tsdraft-blood" },
  { run: "check-render-review.mjs dist/tsdraft-blood" },
  { run: "check-cli-media-ready.mjs dist/tsdraft-blood" },
  { run: "check-cli-shows.mjs dist/tsdraft-blood" },
  { run: "check-reader-host.mjs dist/tsdraft-blood" },
  { run: "check-reader-render.mjs dist/tsdraft-blood" },
  { run: "check-render-edit.mjs dist/tsdraft-blood" },
  { run: "check-command-write.mjs dist/tsdraft-blood" },
  { run: "check-edit-module.mjs dist/tsdraft-blood" },
  { run: "check-render-typescript.mjs dist/tsdraft-blood" },
  { run: "check-project-xrefs.mjs dist/tsdraft-blood" },
  { run: "check-cli-write.mjs dist/write-check" },
  { run: "check-cli-write-repath.mjs dist/write-check" },
  { run: "check-cli-record.mjs dist/tsdraft-record-check" },
  { run: "check-cli-proof.mjs dist/proof-check" },
  { run: "check-cli-publish.mjs dist/publish-check" },
  { run: "check-job-xrefs.mjs dist/job-xrefs-check" },
  { run: "check-cli-edit-pictures.mjs dist/edit-pictures-check" },
  { run: "check-cli-edit-plan.mjs dist/edit-plan-check" },
  { run: "check-write-dwg.mjs dist/tsdraft-blood" },
  { run: "check-empty-inserts.mjs dist/tsdraft-blood" },
  { run: "check-many-attributes.mjs dist/tsdraft-blood" },
  { run: "check-dwg-attributes.mjs dist/tsdraft-blood 120" },
  { run: "check-plot.mjs" },
  { run: "check-plot-pair.mjs", needs: "plot-pair-check" },
  { run: "--experimental-ffi check-large.mjs" },
  { run: "check-embed.mjs dist/tsdraft-blood" },
  { run: "check-cad-dxf.mjs dist/tsdraft-blood dist/plate.json --examples" },
  { run: "check-scene.mjs dist/tsdraft-blood dist/plate.json --examples" },
  { run: "check-scene-options.mjs dist/tsdraft-blood" },
  { run: "--experimental-ffi check-spline-inserts.mjs --stress" },
  { run: "--experimental-ffi check-scene-cost.mjs" },
  { run: "--experimental-ffi check-walk-limit.mjs" },
  { run: "check-shx.mjs dist/tsdraft-blood" },
  { run: "check-import-dxf.mjs dist/tsdraft-blood --examples" },
  { run: "check-import-dxf-options.mjs dist/tsdraft-blood --examples" },
  { run: "check-import-dxf-codepages.mjs" },
  { run: "check-import-dxf-parity.mjs dist/tsdraft-blood dist/tsdraft.wasm" },
  { run: "--experimental-ffi check-dxf-fuzz.mjs" },
  { run: "--experimental-ffi check-dwg-fuzz.mjs" },
  { run: "check-import-dwg.mjs dist/tsdraft-blood" },
  { run: "check-import-dwg-legacy.mjs dist/tsdraft-blood" },
  { run: "check-import-modeler.mjs dist/tsdraft-blood" },
  { run: "check-read-guard.mjs dist/tsdraft-blood --examples" },
  { run: "check-read-picture.mjs dist/tsdraft-blood --examples" },
  { run: "check-inspect-read.mjs dist/tsdraft-blood --examples" },
  { run: "check-lint-context-cli.mjs dist/tsdraft-blood" },
  { run: "check-edit-audit-cli.mjs dist/tsdraft-blood" },
  { run: "check-questions-cli.mjs dist/tsdraft-blood" },
  { run: "check-inspect.mjs dist/tsdraft-blood --examples --dense" },
  { run: "check-intent.mjs dist/tsdraft-blood" },
  { run: "check-edit-shape.mjs dist/tsdraft-blood" },
  { run: "check-schedule-cli.mjs dist/tsdraft-blood" },
  { run: "--experimental-ffi check-lint-edit.mjs dist/tsdraft-blood --live" },
  { run: "check-preview.mjs dist/tsdraft-blood --live" },
  { run: "check-callouts.mjs dist/tsdraft-blood --examples" },
  { run: "check-rewrite-dxf.mjs dist/tsdraft-blood" },
  { run: "check-rewrite-dwg.mjs dist/tsdraft-blood" },
  { run: "check-rewrite-scope.mjs dist/tsdraft-blood" },
  { run: "check-raster.mjs" },
  { run: "check-compression.mjs" },
  { run: "check-engine.mjs" },
  { run: "--experimental-ffi check-json.mjs" },
  { run: "--experimental-ffi check-held.mjs" },
  { run: "check-plot-process.mjs" },
  { run: "check-png-processes.mjs", resvg: true },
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

// The feedback test supplies its own temporary settings and loopback receiver.
// All other MCP checks expect the built-in default, independent of this home.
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
  // The comparison for "docs" uses the same generated reference as the
  // installed command. Its TypeScript implementation imports tsdraft by name.
  run("node", ["node_modules/typescript/bin/tsc", "-p", "tsconfig.build.json"], join(here, ".."));
  run("node", ["scripts/builder-docs.ts"], join(here, ".."));
  run("./build.sh", [values.only]);

  if (!["all", "command"].includes(values.only)) return;
  run("blood", ["build", "tsdraft.author.main", "--release", "--opt", "3", "-o", "dist/author"]);
  writeFileSync(join(here, "dist/plate.json"), execFileSync("dist/author", [], { cwd: here }));
}

function compare() {
  const resvg = existsSync(join(here, "dist/resvg"));
  const mine = checks.filter((_, i) => i % shards === shard - 1);
  const built = new Set();
  const failed = [];

  for (const check of mine) {
    if (values.list) {
      console.log(check.run);
      continue;
    }

    if (check.resvg && !resvg) {
      console.log("Skipped " + check.run + ", run blood/install-resvg.sh to include it");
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
