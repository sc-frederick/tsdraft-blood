// Hold the TypeScript that Blood's jobs still fall back to. fallbacks.txt has a
// line for each public call and the function of src/ it reaches.
//
//   node blood/fallbacks.mjs             run the library tests on Wasm, then compare
//   node blood/fallbacks.mjs lower       drop the lines that run no longer reached
//   node blood/fallbacks.mjs lower 123   the same, from the CI run with that id
//
// The first needs blood/dist/tsdraft.wasm and dist/, from build.sh wasm and
// pnpm build:lib. Native Blood shares the adapters, so it reaches the same ones.
import { execFileSync, spawnSync } from "node:child_process";
import {
  globSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const list = join(import.meta.dirname, "fallbacks.txt");
const result = join(import.meta.dirname, "dist/fallbacks.txt");

const linesOf = (path) => readFileSync(path, "utf8").split("\n").filter(Boolean);

const textOf = (pairs) =>
  [...new Set(pairs)]
    .sort()
    .map((pair) => pair + "\n")
    .join("");

function test() {
  // Set only for the tests, so nothing they start can start them again.
  if (process.env.TSDRAFT_FALLBACKS) throw new Error("Already counting fallbacks");
  const records = mkdtempSync(join(tmpdir(), "tsdraft-fallbacks-"));

  try {
    const { status } = spawnSync(
      process.execPath,
      [
        "--import=./blood/fallback-preload.mjs",
        "--import=./blood/reference-tests.mjs",
        "--test",
        "--test-reporter=./scripts/test-reporter.ts",
        ...globSync("test/*.test.ts", { cwd: root }).sort(),
      ],
      {
        cwd: root,
        env: { ...process.env, TSDRAFT_BACKEND: "wasm", TSDRAFT_FALLBACKS: records },
        stdio: "inherit",
      },
    );

    // A failed test may have stopped before it reached a function.
    if (status !== 0) throw new Error("The tests failed, so the fallbacks were not compared");
    const reached = readdirSync(records).flatMap((name) => linesOf(join(records, name)));
    mkdirSync(join(root, "blood/dist"), { recursive: true });
    writeFileSync(result, textOf(reached));
  } finally {
    rmSync(records, { recursive: true, force: true });
  }
}

function compare() {
  const reached = linesOf(result);
  const held = linesOf(list);
  const added = reached.filter((pair) => !held.includes(pair));
  const gone = held.filter((pair) => !reached.includes(pair));

  console.log(`\n${reached.length} fallbacks to TypeScript`);

  for (const pair of reached) console.log("  " + pair);

  if (gone.length > 0) {
    const run = process.env.GITHUB_RUN_ID ? " " + process.env.GITHUB_RUN_ID : "";
    console.log(`\n${gone.length} lines of blood/fallbacks.txt are no longer reached`);

    for (const pair of gone) console.log("  " + pair);

    console.log(`Drop them with: node blood/fallbacks.mjs lower${run}`);
  }

  if (added.length > 0) {
    // On one stream, so a CI log can't mix this into the list above.
    console.log("\nThese fallbacks are new. Do the work in Blood, or add them to the list:");

    for (const pair of added) console.log("  " + pair);
    process.exitCode = 1;
  }

  if (readFileSync(list, "utf8") !== textOf(held)) {
    console.error(
      "\nblood/fallbacks.txt is out of order. Sort it with: node blood/fallbacks.mjs lower",
    );
    process.exitCode = 1;
  }
}

function lower(run) {
  if (run) {
    const folder = mkdtempSync(join(tmpdir(), "tsdraft-fallbacks-"));

    try {
      // In a fork, gh looks for the run upstream unless it is told the repository.
      const git = ["remote", "get-url", "origin"];
      const origin = execFileSync("git", git, { cwd: root, encoding: "utf8" }).trim();
      const args = ["run", "download", run, "--repo", origin, "--name", "fallbacks"];
      execFileSync("gh", [...args, "--dir", folder], { stdio: "inherit" });
      mkdirSync(join(root, "blood/dist"), { recursive: true });
      writeFileSync(result, readFileSync(join(folder, "fallbacks.txt")));
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }

  const reached = linesOf(result);
  writeFileSync(list, textOf(linesOf(list).filter((pair) => reached.includes(pair))));
}

const [command, run] = process.argv.slice(2);

if (command === "lower") lower(run);
else if (command === undefined) {
  test();
  compare();
} else throw new Error("Use node blood/fallbacks.mjs, with lower to shorten the list");
