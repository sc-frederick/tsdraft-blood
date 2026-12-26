// Hold the speed of Blood's jobs. This times our package and the published
// TypeScript one on the same machine and compares their ratio with the limits
// in speed-limits.json. A time in ms would depend on the machine.
//
//   node blood/speed.mjs                 measure, and fail when a job is over its limit
//   node blood/speed.mjs part draw       run one of the four CI jobs
//   node blood/speed.mjs limits 123 456  set the limits from the CI runs with those ids
//
// The first needs blood/dist from build.sh native and wasm, and pnpm build.
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { symbols } from "./calls.mjs";
import { pack } from "./pack.mjs";

const root = join(import.meta.dirname, "..");
const list = join(import.meta.dirname, "speed-limits.json");
const result = join(import.meta.dirname, "dist/speed.json");
const engines = ["wasm", "native"];
const rounds = 15;

// The installed command on the permit set, a new process each time, as a user runs it. Only Wasm:
// this job has no addon. The optional PNG renderer takes most of a render and would hide the
// rest, so the first is timed without it.
const commands = {
  "command render": { project: "plain", args: ["--out", "out"] },
  "command render --pdf --dxf": {
    project: "pngs",
    args: ["--pdf", "--dxf", "out/set.dxf", "--out", "out"],
  },
};

const commandRounds = 5;

// Split by elapsed time. Every side and every round of a comparison stay together.
const parts = {
  draw: ["build", "lint", "toDXF", "toDWG", "toPDF", "toSVG"],
  read: ["readDXF", "readDWG", "four jobs"],
  edit: ["editDXF", "lintEdit", "checkDrawingRead", "checkEditedCopy"],
  commands: Object.keys(commands),
};

// The commands that this machine can't run.
const skipped = [];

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

  placeNative(join(folder, "native"));

  for (const project of ["plain", "pngs"]) {
    install(join(folder, project), "published", published);
    install(join(folder, project), "wasm", join(folder, "wasm/package"));
  }

  if (!hasRenderer()) {
    skipped.push(...Object.keys(commands).filter((name) => commands[name].project === "pngs"));
    console.log(`Skipping ${skipped.join(", ")}: the optional @resvg/resvg-js doesn't load here.`);

    return;
  }

  const renderer = realpathSync(join(root, "node_modules/@resvg/resvg-js"));
  mkdirSync(join(folder, "pngs/node_modules/@resvg"), { recursive: true });
  symlinkSync(renderer, join(folder, "pngs/node_modules/@resvg/resvg-js"));
}

// The addon takes another long build, and the shared library holds the same code. Put that where npm
// puts the addon's own package, so that it is found and called as a user's is.
function placeNative(folder) {
  const { version } = jsonOf(join(folder, "package/package.json"));
  const name = `@tsdraft/${process.platform}-${process.arch}`;
  const to = join(folder, "node_modules", name);
  mkdirSync(to, { recursive: true });
  save(join(to, "package.json"), { name, version, main: "index.cjs" });
  const library = join(import.meta.dirname, "dist/tsdraft.so");
  writeFileSync(
    join(to, "index.cjs"),
    `const { dlopen } = require("node:ffi");
const signature = { arguments: ["buffer", "uint64", "buffer", "uint64"], return: "uint32" };
const names = ${JSON.stringify(symbols)};
const { functions } = dlopen(${JSON.stringify(library)}, Object.fromEntries(names.map((name) => [name, signature])));
for (const name of names)
  exports[name] = (input, output) =>
    functions[name](input, BigInt(input.length), output, BigInt(output.length));
globalThis.nativeEngineLoaded = true;
`,
  );
}

// Its folder can be there without the binary for this machine, so load it.
function hasRenderer() {
  try {
    createRequire(join(root, "package.json"))("@resvg/resvg-js");

    return true;
  } catch {
    return false;
  }
}

// The command finds the library and the PNG renderer in a node_modules, as npm puts them. It hands
// whole sets of pictures to Blood only for a drawing that imports the package itself, as a user's
// does, and not through another file.
function install(folder, side, from) {
  const project = join(folder, side);
  cpSync(from, join(project, "node_modules/tsdraft"), { recursive: true });
  writeFileSync(join(project, "package.json"), '{ "type": "module" }\n');
  const examples = join(project, "examples");

  for (const part of ["plan-set", "lib"])
    cpSync(join(root, "examples", part), join(examples, part), { recursive: true });

  for (const file of globSync("**/*.ts", { cwd: examples })) {
    const path = join(examples, file);
    const source = readFileSync(path, "utf8");
    writeFileSync(path, source.replace(/"(\.\.\/)+src\/index\.ts"/g, '"tsdraft"'));
  }
}

function runCommand(folder, side, name) {
  const { project, args } = commands[name];
  const cwd = join(folder, project, side);
  rmSync(join(cwd, "out"), { recursive: true, force: true });
  mkdirSync(join(cwd, "out"));
  const cli = join(cwd, "node_modules/tsdraft/cli/dist/cli.js");
  const all = [cli, "render", "examples/plan-set/set.ts", ...args];
  const env = { ...process.env, XDG_CACHE_HOME: join(cwd, "cache") };
  const start = performance.now();
  const options = { cwd, env, encoding: "utf8", timeout: 120_000, maxBuffer: 64 * 1024 * 1024 };
  const { status, stderr } = spawnSync(process.execPath, all, options);
  const ms = performance.now() - start;

  if (status !== 0) throw new Error(`${name} on ${side} ended with ${status}: ${stderr}`);

  // A render that couldn't load the renderer ends well and far sooner, so its time means nothing.
  const pngs = globSync("**/*.png", { cwd: join(cwd, "out") }).length;

  if (pngs > 0 !== (project === "pngs"))
    throw new Error(`${name} on ${side} wrote ${pngs} PNGs: ${stderr}`);

  return ms;
}

// The two take turns, and the first round is left out.
function measureCommands(folder, only) {
  const sides = ["published", "wasm"];
  const results = {};

  for (const name of Object.keys(commands)) {
    if (skipped.includes(name) || (only.length && !only.includes(name))) continue;
    const times = { published: [], wasm: [] };

    for (let round = 0; round <= commandRounds; round++) {
      for (const side of round % 2 ? sides : sides.toReversed()) {
        const ms = runCommand(folder, side, name);

        if (round) times[side].push(ms);
      }
    }

    const ratios = times.wasm.map((ms, i) => ms / times.published[i]);
    results[name] = {
      published: { ms: median(times.published), ratio: 1 },
      wasm: { ms: median(times.wasm), ratio: median(ratios) },
    };
  }

  return results;
}

const median = (list) => list.toSorted((a, b) => a - b)[list.length >> 1];

function measure(folder, only = []) {
  const jobs = only.filter((name) => !commands[name]);
  const library = only.length && !jobs.length ? {} : measureLibrary(folder, jobs);

  return { ...library, ...measureCommands(folder, only) };
}

function measureLibrary(folder, jobs) {
  const args = ["--expose-gc", "--experimental-ffi", "--no-warnings"];
  const run = join(import.meta.dirname, "speed-run.mjs");

  const plan = Object.values(parts)
    .flat()
    .filter((name) => !commands[name]);

  const inputs = [run, folder, String(rounds), jobs.join(","), plan.join(",")];

  execFileSync(process.execPath, [...args, ...inputs], {
    stdio: "inherit",
    // A slow CI machine has taken over seven minutes.
    timeout: 900_000,
  });

  return jsonOf(join(folder, "result.json"));
}

function table(results, limits) {
  const row = (cells) =>
    console.log(cells.map((cell, i) => (i ? cell.padStart(10) : cell.padEnd(28))).join(""));

  const heads = engines.flatMap((engine) => [engine, "ratio", "limit"]);
  row(["ms", "published", ...heads]);

  for (const [name, sides] of Object.entries(results)) {
    const ours = engines.flatMap((engine) => [
      sides[engine]?.ms.toFixed(1) ?? "",
      sides[engine]?.ratio.toFixed(3) ?? "",
      limits[engine][name]?.toFixed(2) ?? (sides[engine] ? "none" : ""),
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

async function check(only) {
  const limits = jsonOf(list);
  const folder = mkdtempSync(join(tmpdir(), "tsdraft-speed-"));

  try {
    await prepare(folder);
    const first = measure(folder, only);
    save(result, first);

    const elsewhere = only
      ? Object.values(parts)
          .filter((group) => group !== only)
          .flat()
      : [];

    for (const engine of engines) {
      const unknown = Object.keys(limits[engine]).filter(
        (name) => !first[name] && !skipped.includes(name) && !elsewhere.includes(name),
      );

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
      const highest = Math.ceil(Math.max(...ratios) * room * 100) / 100;
      // The command is never slower than the published one.
      const next = commands[name] ? Math.min(1, highest) : highest;
      const from = ratios.map((ratio) => ratio.toFixed(3)).join(", ");
      console.log(`${name} on ${engine}: ${limit} to ${next}, from ${from}`);
      limits[engine][name] = next;
    }
  }

  save(list, limits);
}

const [command, ...runs] = process.argv.slice(2);

if (command === "limits") setLimits(runs);
else if (command === "part" && runs.length === 1 && Object.hasOwn(parts, runs[0]))
  await check(parts[runs[0]]);
else if (command === undefined) await check();
else
  throw new Error(
    "Use node blood/speed.mjs [part draw|read|edit|commands | limits <run id> <run id>]",
  );
