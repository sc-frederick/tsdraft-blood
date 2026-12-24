// Hold the speed of Blood's jobs. This times our package and the published
// TypeScript one on the same machine and compares their ratio with the limits
// in speed-limits.json. A time in ms would depend on the machine.
//
//   node blood/speed.mjs                 measure, and fail when a job is over its limit
//   node blood/speed.mjs limits 123 456  set the limits from the CI runs with those ids
//
// The first needs blood/dist from build.sh native and wasm, and pnpm build.
import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { pack } from "./pack.mjs";

const root = join(import.meta.dirname, "..");
const list = join(import.meta.dirname, "speed-limits.json");
const result = join(import.meta.dirname, "dist/speed.json");
const engines = ["wasm", "native"];
const rounds = 15;

// Room over the highest ratio of a few CI runs before a job fails. The same
// code has differed by 12% from one CI run to another.
const room = 1.3;

const jsonOf = (path) => JSON.parse(readFileSync(path, "utf8"));
const save = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + "\n");

// The examples import the library as ../../src/index.ts. Give each package a
// folder where that is the package, as installed.
function place(folder, side, entry) {
  mkdirSync(join(folder, side, "src"), { recursive: true });
  const from = JSON.stringify(pathToFileURL(entry).href);
  writeFileSync(join(folder, side, "src/index.ts"), `export * from ${from};\n`);
  writeFileSync(join(folder, side, "package.json"), '{ "type": "module" }\n');
  cpSync(join(root, "examples"), join(folder, side, "examples"), {
    recursive: true,
    filter: (path) => path !== join(root, "examples/out"),
  });
}

async function prepare(folder) {
  const published = realpathSync(join(root, "node_modules/tsdraft-published"));
  place(folder, "published", join(published, "dist/index.js"));
  const tarball = await pack();

  for (const side of engines) {
    mkdirSync(join(folder, side));
    execFileSync("tar", ["-xzf", tarball, "-C", join(folder, side)]);
    place(folder, side, join(folder, side, "package/blood/index.js"));
  }

  // The native package carries an addon, which takes another long build. The
  // shared library holds the same code, so call that one.
  const native = JSON.stringify(new URL("./native.mjs", import.meta.url).href);
  writeFileSync(
    join(folder, "native/package/blood/node.js"),
    `import { nativeEngine } from ${native};
import { lazyEngine } from "./load.mjs";
export const engine = lazyEngine(() => nativeEngine((call) => call));
`,
  );
}

function measure(folder, jobs = []) {
  const args = ["--expose-gc", "--experimental-ffi", "--no-warnings"];
  const run = join(import.meta.dirname, "speed-run.mjs");

  execFileSync(process.execPath, [...args, run, folder, String(rounds), jobs.join(",")], {
    stdio: "inherit",
    // A slow CI machine has taken over seven minutes.
    timeout: 900_000,
  });

  return jsonOf(join(folder, "result.json"));
}

function table(results, limits) {
  const row = (cells) =>
    console.log(cells.map((cell, i) => (i ? cell.padStart(10) : cell.padEnd(18))).join(""));

  const heads = engines.flatMap((engine) => [engine, "ratio", "limit"]);
  row(["ms", "published", ...heads]);

  for (const [name, sides] of Object.entries(results)) {
    const ours = engines.flatMap((engine) => [
      sides[engine].ms.toFixed(1),
      sides[engine].ratio.toFixed(3),
      limits[engine][name]?.toFixed(2) ?? "none",
    ]);

    row([name, sides.published.ms.toFixed(1), ...ours]);
  }
}

const over = (results, limits) =>
  engines.flatMap((engine) =>
    Object.entries(limits[engine])
      .filter(([name, limit]) => results[name] && !(results[name][engine].ratio <= limit))
      .map(([name]) => `${name} on ${engine}`),
  );

async function check() {
  const limits = jsonOf(list);
  const folder = mkdtempSync(join(tmpdir(), "tsdraft-speed-"));

  try {
    await prepare(folder);
    const first = measure(folder);
    save(result, first);

    for (const engine of engines) {
      const unknown = Object.keys(limits[engine]).filter((name) => !first[name]);

      if (unknown.length) throw new Error("No such job: " + unknown.join(", "));
    }

    console.log(`\nMedian of ${rounds} rounds. The ratio is our time over the published one.`);
    table(first, limits);
    const slow = over(first, limits);

    if (slow.length === 0) return;
    console.log(`\nOver the limit: ${slow.join(", ")}. Measuring again in a new process.`);
    const jobs = [...new Set(slow.map((entry) => entry.slice(0, entry.lastIndexOf(" on "))))];
    const second = measure(folder, jobs);
    table(second, limits);
    const still = over(second, limits).filter((entry) => slow.includes(entry));

    if (still.length === 0) return console.log("\nWithin the limit this time, so it passes.");
    console.error(`\nSlower than the limit both times: ${still.join(", ")}`);
    process.exitCode = 1;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function resultOf(run) {
  const folder = mkdtempSync(join(tmpdir(), "tsdraft-speed-"));

  try {
    // In a fork, gh looks for the run upstream unless it is told the repository.
    const git = ["remote", "get-url", "origin"];
    const origin = execFileSync("git", git, { cwd: root, encoding: "utf8" }).trim();
    const args = ["run", "download", run, "--repo", origin, "--name", "speed", "--dir", folder];
    execFileSync("gh", args, { stdio: "inherit" });

    return jsonOf(join(folder, "speed.json"));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function setLimits(runs) {
  if (new Set(runs).size < 2) throw new Error("Give at least two CI runs of the same code");
  const results = runs.map(resultOf);
  const limits = jsonOf(list);

  for (const engine of engines) {
    for (const [name, limit] of Object.entries(limits[engine])) {
      const ratios = results.map((result) => result[name][engine].ratio);
      const next = Math.ceil(Math.max(...ratios) * room * 100) / 100;
      const from = ratios.map((ratio) => ratio.toFixed(3)).join(", ");
      console.log(`${name} on ${engine}: ${limit} to ${next}, from ${from}`);
      limits[engine][name] = next;
    }
  }

  save(list, limits);
}

const [command, ...runs] = process.argv.slice(2);

if (command === "limits") setLimits(runs);
else if (command === undefined) await check();
else throw new Error("Use node blood/speed.mjs, or node blood/speed.mjs limits <run id> <run id>");
