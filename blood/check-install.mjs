// Installs the packages in dist/ from a registry on this machine, as a user would from npm. Checks
// that npm picks the platform's own package, and that Wasm takes over wherever that is no use.
// Run pack.mjs and pack.mjs --platform first. The packages of other platforms are used if there.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  copyFileSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import { images, platform, platforms } from "./build-addon.mjs";

const dist = join(import.meta.dirname, "dist");
const run = promisify(execFile);
const folder = mkdtempSync(join(tmpdir(), "tsdraft-blood-install-"));
const packages = new Map();

for (const path of globSync("tsdraft-*-blood.tgz", { cwd: dist }).map((file) => join(dist, file))) {
  const text = execFileSync("tar", ["-xzOf", path, "package/package.json"], { encoding: "utf8" });
  packages.set(JSON.parse(text).name, { path, manifest: JSON.parse(text) });
}

const { version } = packages.get("tsdraft").manifest;
const own = "@tsdraft/" + platform;

assert.ok(packages.has(own), "Pack this platform's addon first");

let published = [...packages.keys()];

const server = createServer((request, response) => {
  const name = decodeURIComponent(request.url.slice(1));
  const file = [...packages.values()].find(({ path }) => basename(path) === name);

  if (file) return response.end(readFileSync(file.path));

  if (!published.includes(name)) return response.writeHead(404).end("{}");
  const { path, manifest } = packages.get(name);
  const integrity = "sha512-" + createHash("sha512").update(readFileSync(path)).digest("base64");
  const dist = { tarball: registry + basename(path), integrity };

  response.setHeader("content-type", "application/json");
  response.end(
    JSON.stringify({
      name,
      "dist-tags": { latest: version },
      versions: { [version]: { ...manifest, dist } },
    }),
  );
});

server.listen(0, "127.0.0.1");

await once(server, "listening");

const registry = `http://127.0.0.1:${server.address().port}/`;

// Writes a DWG and prints which engine did it. A backend that fails to load prints nothing else.
const probe = `import assert from "node:assert/strict";
let used = "none";
const { dlopen } = process;
process.dlopen = (module, ...rest) => {
  dlopen(module, ...rest);
  if (module.exports.tsdraft_dwg) used = "native";
};
const { Instance } = WebAssembly;
WebAssembly.Instance = function (...given) {
  const instance = new Instance(...given);
  if (instance.exports.tsdraft_dwg) used = "wasm";
  return instance;
};
const { createDrawing, toDWG } = await import("tsdraft");
const { toDWG: expected } = await import("./node_modules/tsdraft/dist/index.js");
const drawing = createDrawing({ dxf: "R2018" }).line([0, 0], [3, 4]).build();
assert.equal(used, "none", "Building a drawing loaded the engine");
assert.deepEqual(toDWG(drawing), expected(drawing));
console.log(used);
`;

// Refuses tsdraft's settings and the addon as Deno does without --allow-env and --allow-ffi.
const refuse = `const no = () => { throw Object.assign(new Error("Requires access"), { name: "NotCapable" }); };
process.env = new Proxy(process.env, {
  get: (env, name) => (String(name).startsWith("TSDRAFT_") ? no() : env[name]),
});
process.dlopen = no;
`;

async function install(name, ...options) {
  const project = join(folder, name);
  mkdirSync(project);
  writeFileSync(join(project, "package.json"), '{ "private": true, "type": "module" }\n');
  writeFileSync(join(project, "probe.mjs"), probe);
  const quiet = ["--ignore-scripts", "--no-audit", "--no-fund", "--registry", registry];
  const cache = ["--cache", join(folder, "cache-" + name)];
  await run("npm", ["install", ...quiet, ...cache, ...options, "tsdraft"], { cwd: project });
  const modules = join(project, "node_modules");

  const scope = readdirSync(modules).includes("@tsdraft")
    ? readdirSync(join(modules, "@tsdraft"))
    : [];

  return { project, scope };
}

async function engine(project, { flags = [], backend = "", command = [process.execPath] } = {}) {
  const env = { ...process.env, TSDRAFT_BACKEND: backend, NODE_NO_WARNINGS: "1" };
  const [program, ...before] = command;
  const args = [...before, ...flags, "probe.mjs"];
  const { stdout, stderr } = await run(program, args, { cwd: project, env });
  assert.equal(stderr, "", "A fallback must be silent");

  return stdout.trim();
}

try {
  const { project, scope } = await install("own");
  assert.deepEqual(scope, [platform]);
  assert.equal(await engine(project), "native");
  assert.equal(await engine(project, { backend: "wasm" }), "wasm");
  assert.equal(await engine(project, { flags: ["--no-addons"] }), "wasm");
  assert.equal(await engine(project, { flags: ["--permission", "--allow-fs-read=*"] }), "wasm");
  writeFileSync(join(project, "refuse.mjs"), refuse);
  assert.equal(await engine(project, { flags: ["--import", "./refuse.mjs"] }), "wasm");

  // What npm picks for other machines. Linux on Alpine has another C library.
  const machines = [
    ...Object.entries(platforms).map(([name, { os, cpu, libc = [] }]) => [
      name,
      ...os,
      ...cpu,
      ...libc,
    ]),
    [undefined, "linux", "x64", "musl"],
    [undefined, "win32", "x64"],
    [undefined, "darwin", "x64"],
  ];

  for (const [name, os, cpu, libc] of machines) {
    if (name && !packages.has("@tsdraft/" + name)) continue;
    const options = ["--os=" + os, "--cpu=" + cpu, ...(libc ? ["--libc=" + libc] : [])];
    const picked = await install([os, cpu, libc].join("-"), ...options);
    assert.deepEqual(picked.scope, name ? [name] : [], options.join(" "));
  }

  // A registry without the platform's package.
  published = ["tsdraft"];
  const without = await install("without");
  assert.deepEqual(without.scope, []);
  assert.equal(await engine(without.project), "wasm");
  await assert.rejects(engine(without.project, { backend: "native" }), /@tsdraft/);

  if (process.platform === "linux") {
    const bind = (path, to = path) => ["-v", `${path}:${to}:ro`];
    const mounts = [...bind(project, "/project"), "-w", "/project"];
    const docker = ["docker", "run", "--quiet", "--rm", ...mounts];

    // The C library the addon is linked for, and one it can't use.
    const node = bind(dirname(dirname(process.execPath)));
    const oldest = [...docker, ...node, images[platform], process.execPath];
    assert.equal(await engine(project, { command: oldest }), "native");
    const alpine = [...docker, "node:26-alpine", "node"];
    assert.equal(await engine(project, { command: alpine }), "wasm");
  }

  const installed = join(project, "node_modules", own);
  const addon = join(installed, "tsdraft.node");
  const built = readFileSync(addon);

  if (process.platform === "linux") {
    // Ask for a C library newer than any, as this addon does on a machine older than it supports.
    const text = built.toString("latin1");
    const needs = [...text.matchAll(/GLIBC_2\.(\d+)/g)].map(([, minor]) => Number(minor));
    console.log("Needs glibc 2." + Math.max(...needs));
    assert.ok(Math.max(...needs) <= 28, "Built against a new C library");
    writeFileSync(addon, Buffer.from(text.replaceAll("GLIBC_2.17", "GLIBC_2.97"), "latin1"));
    await assert.rejects(engine(project, { backend: "native" }), /GLIBC_2\.97/);
    assert.equal(await engine(project), "wasm");
  }

  writeFileSync(addon, "not a library");
  assert.equal(await engine(project), "wasm");
  copyFileSync(packages.get(own).path, addon);
  assert.equal(await engine(project), "wasm");
  rmSync(addon);
  assert.equal(await engine(project), "wasm");

  // Another version's addon could take other input.
  writeFileSync(addon, built);
  const manifest = { ...packages.get(own).manifest, version: "0.0.1" };
  writeFileSync(join(installed, "package.json"), JSON.stringify(manifest));
  assert.equal(await engine(project), "wasm");
  await assert.rejects(engine(project, { backend: "native" }), /Expected @tsdraft/);
  console.log("npm picked", own, "and Wasm took over everywhere else", packages.size - 1, "packed");
} finally {
  server.close();
  rmSync(folder, { recursive: true, force: true });
}
