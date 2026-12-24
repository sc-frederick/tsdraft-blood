// Reading drawing files: the finding of readers, and each read in a process of its own within
// its limits.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createDrawing, toDXF } from "tsdraft";
import { frameFile, linkedFrame } from "../../test/ole-drawing.ts";
import { timeLimit } from "../../test/time-limit.ts";
import { isObject } from "../src/guards.ts";
import { readDrawingFile, readDrawingFiles } from "../src/read.ts";
import {
  editorFor,
  findReaders,
  noReader,
  OWN_FOLDER,
  readerFor,
  readerOrRefuse,
  ReaderRefusal,
} from "../src/readers.ts";

const fixtures = fileURLToPath(new URL("fixtures/read/", import.meta.url));
const readerA = join(fixtures, "reader-a");
const readerB = join(fixtures, "reader-b");

const temp = realpathSync(mkdtempSync(join(tmpdir(), "tsdraft-read-")));

after(() => rmSync(temp, { recursive: true, force: true }));

const tempDir = (): string => mkdtempSync(join(temp, "case-"));

/** A folder whose package.json lists tsdraft and each package, linked in its node_modules. */
function project(dir: string, packages: Record<string, string>, tsdraft = OWN_FOLDER): string {
  const names = ["tsdraft", ...Object.keys(packages)];
  const dependencies = Object.fromEntries(names.map((name) => [name, "*"]));
  mkdirSync(join(dir, "node_modules"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "a-project", dependencies }));

  for (const [name, folder] of Object.entries({ ...packages, tsdraft })) {
    symlinkSync(folder, join(dir, "node_modules", name), "dir");
  }

  return dir;
}

/** A file of `bytes` bytes. */
function file(name: string, bytes = 100): string {
  const path = join(tempDir(), name);
  writeFileSync(path, Buffer.alloc(bytes, 7));

  return path;
}

const reader = (folder: string) => findReaders({ cwd: temp, inputs: [], reader: folder });
const [a] = reader(readerA).packages;

test("the readers are the dependencies of the project whose tsdraft is the one running", () => {
  const dir = project(tempDir(), {
    "reader-a": readerA,
    escapes: join(fixtures, "escapes"),
  });

  const cwd = join(dir, "drawings/sheets");
  mkdirSync(cwd, { recursive: true });
  const readers = findReaders({ cwd, inputs: [] });
  assert.equal(readers.project, dir);
  // A package whose reader lies outside it names none.
  assert.deepEqual(
    readers.packages.map(({ name }) => name),
    ["reader-a"],
  );
  assert.deepEqual(readerFor(readers, ".DWG"), {
    name: "reader-a",
    version: "1.0.0",
    folder: realpathSync(readerA),
    modules: {
      ".dwg": realpathSync(join(readerA, "read.js")),
      ".dwt": realpathSync(join(readerA, "read.js")),
    },
    editors: {},
  });
  assert.equal(readerFor(readers, ".pdf"), null);
  assert.equal(readerFor(readers, ".dxf"), null);
  assert.equal(
    noReader(reader(readerA), ".pdf", "reads"),
    "--reader reader-a: it reads no .pdf files",
  );
});

test("two readers of one extension are refused, and --reader picks one", () => {
  const dir = project(tempDir(), { "reader-a": readerA, "reader-b": readerB });
  const readers = findReaders({ cwd: dir, inputs: [] });
  assert.throws(
    () => readerFor(readers, ".dwg"),
    (error) =>
      error instanceof ReaderRefusal &&
      error.message ===
        "2 packages read .dwg files: reader-a, reader-b. Pick one with --reader <package>",
  );
  assert.equal(readerFor(readers, ".dwt")?.name, "reader-a");

  const picked = (reader: string) =>
    findReaders({ cwd: dir, inputs: [], reader }).packages.map(({ name }) => name);

  assert.deepEqual(picked("reader-b"), ["reader-b"]);
  assert.deepEqual(picked("./node_modules/reader-a"), ["reader-a"]);
  assert.throws(() => picked("reader-c"), /^ReaderRefusal: --reader reader-c: no such package$/);
  assert.throws(() => picked("./node_modules/tsdraft"), /names no reader/);
  // A manifest whose field is not an object names no reader either.
  const nulled = join(tempDir(), "nulled");
  mkdirSync(nulled);
  writeFileSync(join(nulled, "package.json"), JSON.stringify({ name: "nulled", tsdraft: null }));
  assert.throws(
    () => picked(nulled),
    (e: Error) => e instanceof ReaderRefusal && /names no reader/.test(e.message),
  );
});

test("a folder that lists tsdraft and resolves another copy stops the walk", () => {
  const outer = project(tempDir(), { "reader-a": readerA });
  const copy = join(outer, "copy");
  mkdirSync(copy);
  writeFileSync(join(copy, "package.json"), JSON.stringify({ name: "tsdraft" }));
  const inner = project(join(outer, "inner"), { "reader-a": readerA }, copy);
  const found = findReaders({ cwd: inner, inputs: [] });
  assert.deepEqual([found.project, found.packages], [null, []]);
  // With no project, --reader takes a path and not a name.
  assert.throws(
    () => findReaders({ cwd: inner, inputs: [], reader: "reader-a" }),
    /no project here has this tsdraft installed/,
  );
  const named = findReaders({ cwd: inner, inputs: [], reader: "./node_modules/reader-a" });
  assert.deepEqual(
    named.packages.map(({ name }) => name),
    ["reader-a"],
  );
});

test("a project inside an input path is not used", () => {
  const dir = project(tempDir(), { "reader-a": readerA });
  mkdirSync(join(dir, "drawings"));

  for (const inputs of [[dir], [dirname(dir)], ["."]]) {
    const found = findReaders({ cwd: dir, inputs });
    assert.deepEqual([found.project, found.packages], [null, []]);
  }

  assert.equal(findReaders({ cwd: dir, inputs: ["drawings"] }).project, dir);
});

test("a dependency that resolves inside an input path is not a reader", () => {
  const dir = project(tempDir(), { "reader-a": readerA });
  const found = findReaders({ cwd: dir, inputs: [readerA] });
  assert.deepEqual([found.project, found.packages], [dir, []]);
});

/** A tsdraft of `version` in `dir`, which the command does not run: a package.json alone. */
function otherCopy(dir: string, version: string): string {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "tsdraft", version }));

  return dir;
}

test("a folder whose tsdraft is another copy finds readers where the running tsdraft finds them", () => {
  const ws = tempDir();
  // The running tsdraft, a copy of the command's reader lookup, in a workspace's packages.
  const own = join(ws, "packages/tsdraft");
  mkdirSync(join(own, "cli/src"), { recursive: true });
  writeFileSync(join(own, "package.json"), JSON.stringify({ name: "tsdraft", version: "9.0.0" }));

  for (const name of ["readers.ts", "guards.ts"])
    cpSync(fileURLToPath(new URL(`../src/${name}`, import.meta.url)), join(own, "cli/src", name));

  // A job whose package.json lists the reader, with its tsdraft linked to another copy.
  const job = join(ws, "job");
  mkdirSync(join(job, "node_modules"), { recursive: true });
  writeFileSync(
    join(job, "package.json"),
    JSON.stringify({ dependencies: { tsdraft: "*", "reader-a": "*", "reader-b": "*" } }),
  );
  symlinkSync(otherCopy(join(ws, "other"), "9.0.0"), join(job, "node_modules/tsdraft"), "dir");

  const script = [
    `import { findReaders, readerFor, noReader } from ${JSON.stringify(join(own, "cli/src/readers.ts"))};`,
    `const readers = findReaders({ cwd: process.cwd(), inputs: process.argv.slice(1) });`,
    `let dwg;`,
    `try { dwg = readerFor(readers, ".dwg")?.name ?? noReader(readers, ".dwg", "reads"); } catch (e) { dwg = e.message; }`,
    `console.log(JSON.stringify({ project: readers.project, dwg }));`,
  ].join("\n");

  const found = (...inputs: string[]) => {
    const run = spawnSync(process.execPath, ["--input-type=module", "-e", script, ...inputs], {
      cwd: job,
      encoding: "utf8",
    });

    assert.equal(run.status, 0, run.stderr);

    // SAFETY: the script prints this object, and the status above says it ran to the end.
    return JSON.parse(run.stdout) as { project: string | null; dwg: string };
  };

  // None beside it: the message names each place looked, and --reader.
  const none = found();
  assert.equal(none.project, null);
  assert.match(none.dwg, /^No installed package reads \.dwg files\. Looked at no project: /);
  assert.ok(none.dwg.includes(`${realpathSync(job)} lists tsdraft and resolves another copy`));
  assert.ok(none.dwg.includes(`beside this tsdraft, ${realpathSync(own)}, for reader-a, reader-b`));
  assert.match(none.dwg, /Name the package with --reader <folder>$/);
  const nothing = /^No installed package reads \.dwg files\./;

  /** reader-a in `folder`, with its tsdraft linked to `tsdraft`. */
  const readerIn = (folder: string, tsdraft: string) => {
    cpSync(readerA, folder, { recursive: true });
    mkdirSync(join(folder, "node_modules"));
    symlinkSync(tsdraft, join(folder, "node_modules/tsdraft"), "dir");
  };

  // A package of the workspace beside it, in a folder of its name, whose tsdraft is the running one.
  const sibling = join(ws, "packages/reader-a");
  readerIn(sibling, own);
  assert.equal(found().dwg, "reader-a");
  // Not one inside a path the command was given to read.
  assert.match(found(join(ws, "packages/reader-a")).dwg, nothing);
  // Not one whose tsdraft is another copy.
  rmSync(sibling, { recursive: true });
  readerIn(sibling, join(ws, "other"));
  assert.match(found().dwg, nothing);
  // Nor a link out of the folder, though it leads to such a package.
  rmSync(sibling, { recursive: true });
  readerIn(join(ws, "elsewhere/reader-a"), own);
  symlinkSync(join(ws, "elsewhere/reader-a"), sibling, "dir");
  assert.match(found().dwg, nothing);

  // One Node finds from the running tsdraft's folder, through its link.
  rmSync(sibling);
  mkdirSync(join(ws, "node_modules"));
  symlinkSync(readerB, join(ws, "node_modules/reader-b"), "dir");
  assert.equal(found().dwg, "reader-b");

  // Two found there are named with their folders, and --reader takes a folder, with no project.
  readerIn(sibling, own);
  assert.equal(
    found().dwg,
    `2 packages read .dwg files: reader-a at ${realpathSync(sibling)}, reader-b at ${realpathSync(readerB)}. Pick one with --reader <folder>`,
  );
});

test("the walk from the running tsdraft's own install passes over the paths given to read", () => {
  // The running tsdraft in a workspace whose package.json lists it and reader-b.
  const ws = tempDir();
  const own = join(ws, "packages/tsdraft");
  mkdirSync(join(own, "cli/src"), { recursive: true });
  writeFileSync(join(own, "package.json"), JSON.stringify({ name: "tsdraft", version: "9.0.0" }));

  for (const name of ["readers.ts", "guards.ts"])
    cpSync(fileURLToPath(new URL(`../src/${name}`, import.meta.url)), join(own, "cli/src", name));

  writeFileSync(
    join(ws, "package.json"),
    JSON.stringify({ dependencies: { tsdraft: "*", "reader-b": "*" } }),
  );
  mkdirSync(join(ws, "node_modules"));
  symlinkSync(own, join(ws, "node_modules/tsdraft"), "dir");
  symlinkSync(readerB, join(ws, "node_modules/reader-b"), "dir");
  // Run from a folder of its own, with no package.json above it.
  const cwd = tempDir();

  const script = [
    `import { findReaders, readerFor } from ${JSON.stringify(join(own, "cli/src/readers.ts"))};`,
    `const readers = findReaders({ cwd: process.cwd(), inputs: process.argv.slice(1) });`,
    `console.log(readerFor(readers, ".dwg")?.name ?? "none");`,
  ].join("\n");

  const found = (...inputs: string[]) =>
    spawnSync(process.execPath, ["--input-type=module", "-e", script, ...inputs], {
      cwd,
      encoding: "utf8",
    }).stdout.trim();

  assert.equal(found(), "reader-b");
  // A path given to read that holds the workspace, relative to the working folder.
  assert.equal(found(relative(cwd, ws)), "none");
});

test("a found reader is used whatever tsdraft it would load: one that refers to itself, and one whose editor has its own", async () => {
  // A package that names itself tsdraft and refers to itself, under a folder with another copy.
  const up = tempDir();
  otherCopy(join(up, "node_modules/tsdraft"), "0.0.1");
  const self = join(up, "self");
  cpSync(readerA, self, { recursive: true });
  writeFileSync(join(self, "index.js"), "export const self = true;\n");
  writeFileSync(
    join(self, "package.json"),
    JSON.stringify({
      name: "tsdraft",
      version: "0.0.2",
      type: "module",
      exports: { ".": "./index.js" },
      tsdraft: { readers: { ".dwg": "./read.js" } },
    }),
  );
  // It imports tsdraft as it reads, which is itself.
  const own = await readDrawingFile(file("imports.dwg"), readerFor(reader(self), ".dwg"));
  assert.ok("read" in own, JSON.stringify(own));

  // An editor with a copy of tsdraft of another version beside it, which a read never loads.
  const edits = join(tempDir(), "reader-e");
  cpSync(readerA, edits, { recursive: true });
  mkdirSync(join(edits, "edit"));
  writeFileSync(join(edits, "edit/editor.js"), "export const editor = {};\n");
  otherCopy(join(edits, "edit/node_modules/tsdraft"), "0.0.1");
  writeFileSync(
    join(edits, "package.json"),
    JSON.stringify({
      name: "reader-e",
      version: "1.0.0",
      type: "module",
      tsdraft: { readers: { ".dwg": "./read.js" }, editors: { ".dwg": "./edit/editor.js" } },
    }),
  );
  const found = reader(edits);
  assert.equal(editorFor(found, ".dwg")?.name, "reader-e");
  const read = await readDrawingFile(file("good.dwg"), readerFor(found, ".dwg"));
  assert.ok("read" in read, JSON.stringify(read));
});

/** reader-a in a folder of `dir`, its module run after `first` when it loads. */
function loadsAfter(dir: string, first: string): string {
  const folder = join(dir, "reader-a");
  cpSync(readerA, folder, { recursive: true });
  writeFileSync(
    join(folder, "read.js"),
    `${first}\n${readFileSync(join(readerA, "read.js"), "utf8")}`,
  );

  return folder;
}

/** Why a read of a file by reader-a in `folder` was skipped. */
const skippedBy = async (folder: string): Promise<string> => {
  const result = await readDrawingFile(file("good.dwg"), readerFor(reader(folder), ".dwg"));

  return "skipped" in result ? result.skipped : "read";
};

test(
  "a reader denied a file it reads as it loads says which, and to link its tsdraft only for tsdraft's",
  {
    skip: process.allowedNodeEnvironmentFlags.has("--permission")
      ? false
      : "needs Node's permission model",
  },
  async () => {
    // Its import of tsdraft finds a copy outside the two folders, further up.
    const dir = tempDir();
    otherCopy(join(dir, "node_modules/tsdraft"), "0.0.1");
    assert.match(
      await skippedBy(loadsAfter(dir, `import "tsdraft";`)),
      /^the reader could not be loaded: it was denied reading .*node_modules\/tsdraft.*, which is outside its own folder and the running tsdraft's\. Link the reader's tsdraft directly to the running tsdraft's folder$/,
    );

    // A folder whose name only ends in node_modules: no advice.
    const art = join(tempDir(), "not_node_modules/tsdraft/art.txt");
    mkdirSync(dirname(art), { recursive: true });
    writeFileSync(art, "art");
    assert.equal(
      await skippedBy(
        loadsAfter(
          tempDir(),
          `import { readFileSync as read } from "node:fs"; read(${JSON.stringify(art)});`,
        ),
      ),
      `the reader could not be loaded: it was denied reading ${art}, which is outside its own folder and the running tsdraft's`,
    );

    // A file of its own choosing outside them: no advice.
    const outside = join(tempDir(), "outside.txt");
    writeFileSync(outside, "outside");
    assert.equal(
      await skippedBy(
        loadsAfter(
          tempDir(),
          `import { readFileSync as read } from "node:fs"; read(${JSON.stringify(outside)});`,
        ),
      ),
      `the reader could not be loaded: it was denied reading ${outside}, which is outside its own folder and the running tsdraft's`,
    );
  },
);

test("a reader whose error cannot be inspected, or holds a denial past eight causes, keeps its own message", async () => {
  const getter = (field: string) =>
    `const e = new Error("odd"); Object.defineProperty(e, ${JSON.stringify(field)}, { get() { throw new Error("getter"); } }); throw e;`;

  for (const field of ["cause", "code"])
    assert.equal(
      await skippedBy(loadsAfter(tempDir(), getter(field))),
      "the reader could not be loaded: odd",
    );

  /** A denial of a file read with `causes` errors wrapped around it. */
  const wrapped = (causes: number) =>
    `let e = Object.assign(new Error("denied"), { code: "ERR_ACCESS_DENIED", permission: "FileSystemRead", resource: "/x" });` +
    ` for (let i = 0; i < ${causes}; i++) e = new Error("wrap", { cause: e }); throw e;`;

  assert.equal(
    await skippedBy(loadsAfter(tempDir(), wrapped(8))),
    "the reader could not be loaded: it was denied reading /x, which is outside its own folder and the running tsdraft's",
  );
  assert.equal(
    await skippedBy(loadsAfter(tempDir(), wrapped(9))),
    "the reader could not be loaded: wrap",
  );
});

test(
  "a reader that fails to load for any other reason keeps Node's message",
  {
    skip: process.allowedNodeEnvironmentFlags.has("--permission")
      ? false
      : "needs Node's permission model",
  },
  async () => {
    const written = join(tempDir(), "written.txt");

    const loads = [
      [
        `import { writeFileSync as write } from "node:fs"; write(${JSON.stringify(written)}, "");`,
        /--allow-fs-write/,
      ],
      [
        `import { spawn as start } from "node:child_process"; start("true");`,
        /--allow-child-process/,
      ],
      [
        `import { Worker as Thread } from "node:worker_threads"; new Thread("", { eval: true });`,
        /--allow-worker/,
      ],
    ] as const;

    for (const [first, flag] of loads) {
      const skipped = await skippedBy(loadsAfter(tempDir(), first));
      assert.match(
        skipped,
        /^the reader could not be loaded: Access to this API has been restricted/,
      );
      assert.match(skipped, flag);
    }

    // An error of its own with the code of a denial.
    const own = `throw Object.assign(new Error("mine"), { code: "ERR_ACCESS_DENIED" });`;
    assert.equal(
      await skippedBy(loadsAfter(tempDir(), own)),
      "the reader could not be loaded: mine",
    );
  },
);

test(
  "a reader that cannot load gives its reason where its file is left out: an xref in render, the file in shows",
  {
    skip: process.allowedNodeEnvironmentFlags.has("--permission")
      ? false
      : "needs Node's permission model",
  },
  () => {
    // The project's reader reaches the running tsdraft through a second link, outside its folder.
    const links = tempDir();
    mkdirSync(join(links, "node_modules"));
    symlinkSync(OWN_FOLDER, join(links, "node_modules/tsdraft"), "dir");
    const folder = loadsAfter(tempDir(), `import "tsdraft";`);
    mkdirSync(join(folder, "node_modules"));
    symlinkSync(join(links, "node_modules/tsdraft"), join(folder, "node_modules/tsdraft"), "dir");
    const dir = project(tempDir(), { "reader-a": folder });
    const d = createDrawing({ units: "ft" });
    d.line([0, 0], [10, 0]);
    d.xref("BASE", "base.dwg", { attach: true }).insert("BASE", [0, 0]);
    writeFileSync(join(dir, "host.dxf"), toDXF(d.build()));
    writeFileSync(join(dir, "base.dwg"), Buffer.alloc(100, 7));
    const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

    const run = (...args: string[]) =>
      spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: "utf8", timeout: 120_000 });

    const rendered = run("render", "host.dxf", "--out", tempDir(), "--width", "200");
    assert.equal(rendered.status, 0, rendered.stderr);

    // SAFETY: render prints the JSON of a build, whose diagnostics have a rule and a message.
    const { diagnostics } = JSON.parse(rendered.stdout) as {
      diagnostics: { rule: string; message: string }[];
    };

    const denied = `the reader could not be loaded: it was denied reading `;
    assert.ok(
      diagnostics.some(
        (d) =>
          d.rule === "read-picture" &&
          d.message.startsWith(
            `The xref "BASE", ${join(dir, "base.dwg")}, is not drawn: ${denied}`,
          ),
      ),
      JSON.stringify(diagnostics),
    );
    // The xref has its own warning, so no count of xrefs not given repeats it.
    assert.ok(
      diagnostics.every((d) => !d.message.includes("an xref whose drawing is not given")),
      JSON.stringify(diagnostics),
    );

    const shown = run("shows", "base.dwg");
    assert.equal(shown.status, 1, shown.stderr);
    // SAFETY: shows prints the file and why it was skipped.
    assert.ok((JSON.parse(shown.stdout) as { skipped: string }).skipped.startsWith(denied));
  },
);

test("render names each xref it does not draw, and the file drawn for another of its name", () => {
  // BASE has two readers, an xref of OTHER supplies a drawing named BASE, and GONE is missing.
  const dir = project(tempDir(), { "reader-a": readerA, "reader-b": readerB });
  const host = createDrawing({ units: "ft" });
  host.line([0, 0], [10, 0]);

  for (const name of ["BASE", "GONE", "OTHER"])
    host.xref(name, `${name.toLowerCase()}.dwg`, { attach: true }).insert(name, [0, 0]);

  // The builder names only a DWG as an xref; the command also reads a DXF there.
  writeFileSync(join(dir, "host.dxf"), toDXF(host.build()).replace("other.dwg", "other.dxf"));
  writeFileSync(join(dir, "base.dwg"), Buffer.alloc(100, 7));
  const other = createDrawing({ units: "ft" });
  other.line([0, 0], [5, 5]);
  other.xref("BASE", "nested.dwg", { attach: true }).insert("BASE", [0, 0]);
  writeFileSync(join(dir, "other.dxf"), toDXF(other.build()).replace("nested.dwg", "base.dxf"));
  const base = createDrawing({ units: "ft" });
  base.line([0, 0], [1, 1]);
  writeFileSync(join(dir, "base.dxf"), toDXF(base.build()));
  const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

  const rendered = spawnSync(
    process.execPath,
    [cli, "render", "host.dxf", "--out", tempDir(), "--width", "200"],
    { cwd: dir, encoding: "utf8", timeout: 120_000 },
  );

  assert.equal(rendered.status, 0, rendered.stderr);

  // SAFETY: render prints the JSON of a build, whose diagnostics have a message.
  const messages = (
    JSON.parse(rendered.stdout) as { diagnostics: { message: string }[] }
  ).diagnostics.map((d) => d.message);

  assert.ok(
    messages.some((m) =>
      m.startsWith(
        `The xref "BASE", ${join(dir, "base.dwg")}, is not drawn: 2 packages read .dwg files`,
      ),
    ),
    JSON.stringify(messages),
  );
  const file = join(dir, "host.dxf");
  assert.ok(
    messages.includes(
      `The xref "GONE" of ${file} is not drawn: its path "gone.dwg" finds no file from that file's folder, nor by its name there`,
    ),
    JSON.stringify(messages),
  );
  assert.ok(
    messages.some((m) =>
      m.startsWith(
        `The xref "BASE" of ${file} has the path "base.dwg", ${join(dir, "base.dwg")}, but ${join(dir, "base.dxf")} is used for it: `,
      ),
    ),
    JSON.stringify(messages),
  );
  assert.ok(messages.every((m) => !m.includes("whose drawing is not given")));
});

test("render never takes a reader from the folder of the drawing it was given", () => {
  const planted = project(tempDir(), { "reader-a": readerA });
  writeFileSync(join(planted, "plan.dwg"), Buffer.alloc(100, 7));
  const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
  const out = tempDir();

  const run = spawnSync(
    process.execPath,
    [cli, "render", join(planted, "plan.dwg"), "--out", out],
    { cwd: tempDir(), encoding: "utf8", timeout: 120_000 },
  );

  assert.equal(run.status, 1, run.stderr);
  assert.match(
    JSON.parse(run.stdout).error.message,
    /was not read: the reader threw: .*DWG of version/,
  );
});

const sha256 = (bytes: number) => createHash("sha256").update(Buffer.alloc(bytes, 7)).digest("hex");

test("a read comes back checked, with the reader that read it", async () => {
  const result = await readDrawingFile(file("good.dwg", 1000), a!);
  assert.ok("read" in result, JSON.stringify(result));
  assert.deepEqual([result.read.bytes, result.read.sha256], [1000, sha256(1000)]);
  assert.deepEqual(result.reader, { name: "reader-a", version: "1.0.0" });
  // What a reader prints goes nowhere near its answer.
  assert.ok("read" in (await readDrawingFile(file("prints.dwg"), a!)));
});

test("a reader is given none of the command's secrets, proxies or NODE_OPTIONS", async () => {
  const given = {
    TSDRAFT_TEST_TOKEN: "a-token",
    AWS_SECRET_ACCESS_KEY: "a-key",
    HTTPS_PROXY: "http://user:password@proxy.example:8080",
    npm_config__authToken: "an-npm-token",
    NODE_OPTIONS: "--no-warnings",
    TZ: "America/New_York",
    LC_ALL: "C",
  };

  const before = Object.fromEntries(Object.keys(given).map((name) => [name, process.env[name]]));
  Object.assign(process.env, given);

  try {
    const result = await readDrawingFile(file("environment.dwg"), a!);
    const names = /^the reader threw: (.*)$/.exec("skipped" in result ? result.skipped : "");
    assert.ok(names, JSON.stringify(result));
    const passed = names[1]!.split(" ");
    assert.ok(passed.includes("TZ") && passed.includes("LC_ALL"), names[1]);

    for (const name of passed) {
      assert.match(name, /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|TZ|LANG|LANGUAGE|LC_.*)$/i);
    }
  } finally {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test("a read in format 0 comes back in the current format, and one with format 1's fields or a later format is refused", async () => {
  const old = await readDrawingFile(file("old-names.dwg"), a!);
  assert.ok("read" in old, JSON.stringify(old));
  assert.equal(old.read.format, 1);
  // Each object it renames keeps no prototype, as every object of an answer.
  assert.deepEqual(old.read.linetypes[0]?.marks, [
    Object.assign(Object.create(null), { after: 0, glyph: 132, file: "ltypeshp.shx", scale: 0.1 }),
  ]);
  assert.equal(old.read.textStyles[0]?.glyphFile, true);
  assert.ok(!("shapes" in old.read.textStyles[0]!));
  assert.ok("read" in (await readDrawingFile(file("current.dwg"), a!)));

  // A field of format 1 in a read that says format 0 is refused, beside its old name or alone.
  for (const [name, field] of [
    ["both-mark.dwg", "a linetype mark's glyph"],
    ["glyph-mark.dwg", "a linetype mark's glyph"],
    ["glyph-style.dwg", "a text style's glyphFile"],
  ] as const) {
    const mixed = await readDrawingFile(file(name), a!);
    assert.equal(
      "skipped" in mixed && mixed.skipped,
      `the reader's answer is malformed: it gives read format 0 and names ${field}, which is read format 1's`,
    );
  }

  const later = await readDrawingFile(file("later.dwg"), a!);
  assert.equal(
    "skipped" in later && later.skipped,
    "the reader gives read format 99, and this tsdraft reads format 1, and format 0 from older readers",
  );
});

test("a read that fails is skipped with the reason, and the next file is read", async () => {
  const files = [
    "throws.dwg",
    "malformed.dwg",
    "wrong-sha256.dwg",
    "wrong-bytes.dwg",
    "silent.dwg",
    "busy.dwg",
    "big.dwg",
    "good.dwg",
    "a.pdf",
  ];

  const results = await readDrawingFiles(
    [
      ...files.map((name) => ({ file: file(name, name === "big.dwg" ? 2000 : 100), reader: a! })),
      { file: file("plan.dgn"), reader: null },
    ],
    { timeoutMs: 2000, maxFileBytes: 1000 },
  );

  const outcomes = results.map((result) => ("read" in result ? "read" : result.skipped));
  assert.deepEqual(outcomes, [
    // The reader gets the file's name, never its path.
    "the reader threw: cannot read throws.dwg",
    outcomes[1],
    // The right shape, with another file's hash or size.
    "the reader's answer is malformed: its size or SHA-256 is not the file's",
    "the reader's answer is malformed: its size or SHA-256 is not the file's",
    "the read took longer than 2 s, and was ended",
    "the read took longer than 2 s, and was ended",
    "the file is 2000 bytes, over the limit of 1000 bytes",
    "read",
    "reader-a does not read a.pdf",
    "no installed reader reads plan.dgn",
  ]);
  assert.match(outcomes[1]!, /^the reader's answer is malformed: /);
  const big = await readDrawingFile(file("good.dwg"), a!, { maxAnswerBytes: 100 });
  assert.equal(
    "skipped" in big && big.skipped,
    "the reader's answer is over the limit of 100 bytes",
  );
});

test("at most two reads run at once, across callers", async () => {
  const held = (names: string[]) =>
    readDrawingFiles(names.map((name) => ({ file: file(name), reader: a! })));

  const results = await Promise.all([held(["held-1.dwg", "held-2.dwg"]), held(["held-3.dwg"])]);

  const steps = results.flat().flatMap((result) => {
    const times = /^the reader threw: (\d+) (\d+)$/.exec("skipped" in result ? result.skipped : "");
    assert.ok(times, JSON.stringify(result));

    return [
      [Number(times[1]), 1],
      [Number(times[2]), -1],
    ];
  });

  // A read that ends as another starts is not counted with it.
  steps.sort(([t, step], [u, other]) => t! - u! || step! - other!);
  let now = 0;
  let most = 0;

  for (const [, step] of steps) most = Math.max(most, (now += step!));
  assert.equal(most, 2);
});

const prlimit = spawnSync("prlimit", ["--version"]).status === 0;

// A core limit of one byte keeps the kernel from writing a dump of the process V8 aborts.
test(
  "a reader that holds ever more memory is ended at its heap, with no core",
  { skip: prlimit ? false : "needs prlimit, to keep the abort from leaving a core" },
  async () => {
    const result = await readDrawingFile(file("greedy.dwg"), a!, { maxMemoryMb: 64 });
    assert.equal(
      "skipped" in result && result.skipped,
      "the reading process ran out of memory, over its heap of 64 MB",
    );
  },
);

const permission = process.allowedNodeEnvironmentFlags.has("--permission");

test(
  "a reader may not write files, and may import tsdraft through pnpm's link",
  { skip: permission ? false : "needs Node's permission model" },
  async () => {
    const name = `writes-${process.pid}.dwg`;
    const result = await readDrawingFile(file(name), a!);
    assert.match(
      "skipped" in result ? result.skipped : "",
      /^the reader threw: .*--allow-fs-write/,
    );
    assert.equal(existsSync(join(tmpdir(), `${name}.written`)), false);

    // pnpm's layout: the package in its own folder of the store, and its dependencies as links
    // beside it.
    const store = join(tempDir(), "node_modules/.pnpm/reader-a@1.0.0/node_modules");
    cpSync(readerA, join(store, "reader-a"), { recursive: true });
    symlinkSync(OWN_FOLDER, join(store, "tsdraft"), "dir");
    const [installed] = reader(join(store, "reader-a")).packages;
    const imported = await readDrawingFile(file("imports.dwg"), installed!);
    assert.ok("read" in imported, JSON.stringify(imported));
  },
);

test(
  "a reader may not start a process or a worker, or read outside the two packages",
  { skip: permission ? false : "needs Node's permission model" },
  async () => {
    const outside = `reads-outside-${process.pid}.dwg`;
    writeFileSync(join(tmpdir(), `${outside}.txt`), "outside");

    try {
      const results = await readDrawingFiles(
        ["spawns.dwg", "starts-worker.dwg", outside].map((name) => ({
          file: file(name),
          reader: a!,
        })),
      );

      assert.deepEqual(
        results.map((result) =>
          "skipped" in result
            ? /^the reader threw: .*(--allow-[a-z-]+)/.exec(result.skipped)?.[1]
            : "read",
        ),
        ["--allow-child-process", "--allow-worker", "--allow-fs-read"],
      );
    } finally {
      rmSync(join(tmpdir(), `${outside}.txt`), { force: true });
    }
  },
);

/** Whether a process is running, and not a zombie. */
function running(pid: number): boolean {
  try {
    return !/^\d+ \(.*\) Z /.test(readFileSync(`/proc/${pid}/stat`, "utf8"));
  } catch {
    return false;
  }
}

test(
  "a command ended by SIGTERM ends its reads, and then ends by SIGTERM",
  { skip: process.platform === "linux" ? false : "finds the reading process in /proc" },
  async () => {
    const script = [
      `import { readDrawingFile } from ${JSON.stringify(fileURLToPath(new URL("../src/read.ts", import.meta.url)))};`,
      `import { findReaders } from ${JSON.stringify(fileURLToPath(new URL("../src/readers.ts", import.meta.url)))};`,
      `const [reader] = findReaders({ cwd: process.cwd(), inputs: [], reader: process.argv[1] }).packages;`,
      `await readDrawingFile(process.argv[2], reader, { timeoutMs: 60_000 });`,
    ].join("\n");

    const command = spawn(
      process.execPath,
      ["--input-type=module", "-e", script, readerA, file("busy.dwg")],
      { cwd: temp, stdio: "ignore" },
    );

    const exited = once(command, "exit");
    const children = `/proc/${command.pid}/task/${command.pid}/children`;
    let child = 0;

    try {
      while (!child) {
        await delay(20);
        child = Number(readFileSync(children, "utf8").trim().split(" ")[0]);
      }

      // A busy reader never runs its process's own check on its parent.
      await delay(500);
      command.kill("SIGTERM");
      assert.deepEqual(await exited, [null, "SIGTERM"]);

      for (let tries = 0; running(child) && tries < 100; tries++) await delay(20);
      assert.equal(running(child), false);
    } finally {
      command.kill("SIGKILL");

      if (child && running(child)) process.kill(child, "SIGKILL");
    }
  },
);

test("a DWG needs no package and still respects the user's choice of reader", async () => {
  const dir = project(tempDir(), {});
  const path = join(dir, "plan.DWG");
  cpSync(new URL("../../test/workshop.dwg", import.meta.url), path);
  const readers = findReaders({ cwd: dir, inputs: [path] });
  const core = readerOrRefuse(readers, ".DWG");
  assert.equal(core, null);
  assert.equal(editorFor(readers, ".DWG"), null);
  const result = await readDrawingFile(path, core, {}, { geometry: true });
  assert.ok("read" in result, JSON.stringify(result));
  assert.equal(result.reader.name, "tsdraft");
  assert.equal(result.read.model.entities?.[1]?.kind, "circle");
  assert.equal(readerOrRefuse(reader(readerA), ".dwg")?.name, "reader-a");

  const other = tempDir();
  writeFileSync(
    join(other, "package.json"),
    JSON.stringify({
      name: "other",
      tsdraft: { readers: { ".dgn": "./read.js" } },
    }),
  );
  assert.throws(
    () => readerOrRefuse(reader(other), ".dwg"),
    /--reader other: it reads no \.dwg files/,
  );
  assert.equal(readerOrRefuse(reader(other), ".dxf"), null);
  assert.throws(() => readerOrRefuse(readers, ".dgn"), /No installed package reads \.dgn files/);
});

test("the core reads a DXF in a process of its own", async () => {
  const d = createDrawing({ units: "ft" });
  d.layer("WALLS", { color: 3 }, () => d.line([0, 0], [10, 0]));
  const path = join(tempDir(), "plan.dxf");
  writeFileSync(path, toDXF(d.build()));
  const result = await readDrawingFile(path, null);
  assert.ok("read" in result, JSON.stringify(result));
  assert.equal(result.reader.name, "tsdraft");
  assert.ok(result.read.layers.some((layer) => layer.name === "WALLS"));
  // The answer's maps have no prototype, as readDXF's own have.
  assert.equal(Object.getPrototypeOf(result.read.model.census.layers), null);
  assert.equal(result.read.model.census.layers["constructor"], undefined);
});

test(
  "the reader gets the entire input pipe even when Node presents an empty stdin",
  { skip: process.platform !== "linux" },
  () => {
    const d = createDrawing({ units: "in" });
    d.line([0, 0], [12, 6]);
    const input = "999\nA long drawing\n".repeat(8000) + toDXF(d.build());
    const child = new URL("../src/read-child.ts", import.meta.url).href;

    const script = `
      import { Readable } from "node:stream";
      Object.defineProperty(process, "stdin", { value: Readable.from([]) });
      await import(process.argv[1]);
    `;

    const result = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", script, child, "plan.dxf", "{}"],
      {
        input,
        encoding: "utf8",
        stdio: ["pipe", "ignore", "pipe", "pipe"],
        timeout: timeLimit(15_000),
      },
    );

    assert.equal(result.status, 0, result.stderr);
    const reply = JSON.parse(result.output[3] ?? "");

    assert.equal(reply.read?.bytes, Buffer.byteLength(input));
    assert.equal(reply.read?.sha256, createHash("sha256").update(input).digest("hex"));
  },
);

test("shows identifies a linked workbook by its frame on paper without an available source", async () => {
  const { shows } = await import("../src/shows.ts");
  const file = join(tempDir(), "sheet.dxf");
  const source = "C:\\Office\\Plans.xlsx";
  writeFileSync(file, frameFile(linkedFrame(source, true)));
  const { code, json } = await shows({ file, sheet: "A", xrefs: {} });
  assert.equal(code, 0);
  assert.ok(isObject(json) && "entities" in json && Array.isArray(json.entities));
  const frame: unknown = json.entities.find((e) => isObject(e) && "object" in e);
  assert.ok(isObject(frame) && "object" in frame && isObject(frame.object));
  assert.deepEqual(
    { ...frame.object },
    {
      kind: "workbook",
      classId: "00020830-0000-0000-c000-000000000046",
      linked: true,
      source,
    },
  );
});

test("shows says when an xref given lies deeper than it follows", async () => {
  const { shows } = await import("../src/shows.ts");
  const dir = tempDir();
  const xrefs: Record<string, string> = {};

  // Each file attaches the next, 17 deep.
  for (let i = 0; i <= 17; i++) {
    const d = createDrawing({ units: "ft" });
    d.line([0, 0], [1, 0]);

    if (i < 17) {
      const name = `X${i + 1}`;
      d.xref(name, `x${i + 1}.dwg`, { attach: true }).insert(name, [0, 0]);
    }

    writeFileSync(join(dir, `x${i}.dxf`), toDXF(d.build()));

    if (i > 0) xrefs[`X${i}`] = join(dir, `x${i}.dxf`);
  }

  const { json } = await shows({ file: join(dir, "x0.dxf"), xrefs });
  // SAFETY: shows answers with an object, which has xrefsCapped when it stopped short.
  assert.equal((json as { xrefsCapped?: boolean }).xrefsCapped, true);
});

test("shows prints the whole of a long answer into a pipe", () => {
  const dir = tempDir();
  const d = createDrawing({ units: "ft" });

  for (let i = 0; i < 1500; i++) d.text([i * 10, 0], `NOTE ${i}`, { height: 1 });
  writeFileSync(join(dir, "long.dxf"), toDXF(d.build()));
  const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

  const run = spawnSync(process.execPath, [cli, "shows", join(dir, "long.dxf")], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });

  assert.equal(run.status, 0, run.stderr);
  assert.ok(run.stdout.length > 4 * 65_536, `${run.stdout.length} characters`);
  // SAFETY: shows prints an object with the entities it found.
  assert.equal((JSON.parse(run.stdout) as { entities: unknown[] }).entities.length, 1500);
});
