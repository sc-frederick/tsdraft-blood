// A script that a bundler has made one file of leaves the engine's files behind, so TypeScript does
// its work, with the same answers. Only missing files may do that: a damaged one is an error. Run
// after pnpm build and build.sh wasm.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { build } from "esbuild";
import { bundleCalls } from "./bundle-calls.mjs";
import { pack } from "./pack.mjs";

const folder = mkdtempSync(join(tmpdir(), "tsdraft-bundles-"));
const project = join(folder, "project");
const installed = join(project, "node_modules/tsdraft");
const engineFiles = ["tsdraft-engine.cjs", "tsdraft.wasm"];

// Counts the engines that are loaded, and prints the answers after it.
const script = `import * as api from "tsdraft";
import { bundleCalls } from ${JSON.stringify(join(import.meta.dirname, "bundle-calls.mjs"))};
let engines = 0;
const { Module } = WebAssembly;
WebAssembly.Module = function (...given) { engines++; return new Module(...given); };
bundleCalls(api).then((results) => console.log(JSON.stringify({ engines, results })));
`;

/** Runs a script from the root folder, where nothing of the package is. */
async function run(file, backend = "") {
  const env = { ...process.env, TSDRAFT_BACKEND: backend };
  const { stdout, stderr } = await promisify(execFile)(process.execPath, [file], { cwd: "/", env });
  assert.equal(stderr, "");

  return JSON.parse(stdout);
}

/** A copy of the package without a file, or with other contents in it. */
function packageWith(name, file, contents) {
  const to = join(folder, name);
  cpSync(project, to, { recursive: true });
  const path = join(to, "node_modules/tsdraft/blood", file);

  if (contents === undefined) rmSync(path);
  else writeFileSync(path, contents);

  return join(to, "script.mjs");
}

try {
  mkdirSync(installed, { recursive: true });
  const archive = await pack();
  execFileSync("tar", ["xzf", archive, "-C", installed, "--strip-components=1"]);
  writeFileSync(join(project, "script.mjs"), script);
  // Node 22.0 to 22.2 has no such function, and there the engine can't tell a proxy.
  writeFileSync(join(project, "older.mjs"), "process.getBuiltinModule = undefined;\n");
  writeFileSync(join(project, "in-older.mjs"), 'import "./older.mjs";\nimport "./script.mjs";\n');

  const reference = await import(pathToFileURL(join(installed, "dist/index.js")));
  const packaged = await import(pathToFileURL(join(installed, "blood/index.js")));
  const expected = await bundleCalls(reference);

  // A call that Blood takes and this check doesn't make would go unnoticed.
  for (const name of Object.keys(packaged)) {
    if (packaged[name] === reference[name]) continue;
    const made = Object.keys(expected).some((key) => key.split(/[ .]/)[0] === name);
    assert.ok(made, "No bundle calls " + name);
  }

  async function matches(what, file, engines) {
    const { results, engines: loaded } = await run(file);
    assert.equal(loaded, engines, what + ": engines loaded");
    assert.deepEqual(results, expected, what);
  }

  async function checkBundle(format, minify) {
    const what = `a bundle, ${format}, minify ${minify}`;
    const to = join(folder, `${format}-${minify}`);
    const file = join(to, "script." + (format === "esm" ? "mjs" : "cjs"));

    await build({
      entryPoints: [join(project, "script.mjs")],
      outfile: file,
      bundle: true,
      platform: "node",
      format,
      minify,
      // A CommonJS file has no import.meta, which esbuild warns of.
      logOverride: { "empty-import-meta": "silent" },
    });

    await matches(what, file, 0);
    // A script that asks for the engine by name is told that it isn't there.
    await assert.rejects(run(file, "wasm"), /TSDRAFT_BACKEND is wasm/);

    if (format === "cjs") return;

    // With its two files beside it, a bundle has the engine again.
    for (const name of engineFiles) cpSync(join(installed, "blood", name), join(to, name));
    await matches(what + ", with the engine", file, 1);
  }

  async function checkFile(name, error) {
    await matches("without " + name, packageWith("no-" + name, name), 0);
    const whole = readFileSync(join(installed, "blood", name));
    const half = packageWith("cut-" + name, name, whole.subarray(0, whole.length >> 1));
    await assert.rejects(run(half), error, name + " cut short");
  }

  const checks = [
    () => matches("the package", join(project, "script.mjs"), 1),
    () => matches("the package in an older Node", join(project, "in-older.mjs"), 1),
    () => checkBundle("esm", false),
    () => checkBundle("esm", true),
    () => checkBundle("cjs", false),
    () => checkBundle("cjs", true),
    () => checkFile("tsdraft-engine.cjs", /SyntaxError/),
    () => checkFile("tsdraft.wasm", /CompileError: WebAssembly/),
  ];

  // Three at a time, as each process takes a few hundred megabytes.
  const next = async () => {
    for (let check = checks.shift(); check; check = checks.shift()) await check();
  };

  await Promise.all([next(), next(), next()]);

  console.log("Matched", Object.keys(expected).length, "calls in the package and in bundles of it");
} finally {
  rmSync(folder, { recursive: true, force: true });
}
