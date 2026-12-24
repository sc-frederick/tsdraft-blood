// Run after the root TypeScript build. Recreate the same scratch project
// for each CLI so even absolute paths in reports must match. The edit
// modules are trusted fixtures, never taken from the input drawings.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { inflateSync } from "node:zlib";
import { createDrawing, toDWG, toDXF } from "../src/index.ts";
import { pngPixels, rasterInfo } from "../src/raster.ts";
import { timeLimit } from "../test/time-limit.ts";

const referenceOnly = process.argv[2] === "--reference-only";
const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const cli = join(import.meta.dirname, "../cli/src/cli.ts");
const library = new URL("../src/index.ts", import.meta.url).href;
const limit = Math.min(600000, timeLimit(60000));
const digest = (data) => createHash("sha256").update(data).digest("hex");
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "write cli # ")));
const cwd = join(scratch, "project");
const at = (name) => join(cwd, name);
const record = ".tsdraft-write.json";

const base = { file: "plans/refs/Floor.dwg", edit: "edits/base/move.ts", layout: "Base" };
const page = { file: "plans/sheets/A 101.dxf", edit: "edits/page/revise.ts", layout: "Plan" };
const twin = { file: "plans/refs/Floor.dxf", edit: "edits/twin.ts", layout: "Twin" };
const backup = (source) => source.slice(0, -4) + ".bak";
const lock = "plans/refs/floor.DWL2";

function put(name, data) {
  mkdirSync(dirname(at(name)), { recursive: true });
  writeFileSync(at(name), data);
}

function cad({ file, layout }) {
  const d = createDrawing({ units: "in" });

  if (file === page.file)
    d.xref("Floor", "../refs/Floor.dwg", { attach: true }).insert("Floor", [0, 0]);
  d.line([1, 1], [5, 1]).circle([2, 3], 0.5);
  d.layout(layout, { paper: "ANSI A" }, (s) =>
    s.viewport([1, 1], 8, 6, { center: [4, 3], ratio: 1 }),
  );

  return Buffer.from(file.endsWith(".dwg") ? toDWG(d.build()) : toDXF(d.build()));
}

function moduleFor({ edit, file }, data, sheets, distance = 1) {
  const fromEntry = (name) => relative(dirname(at(edit)), at(name));

  const header = {
    name: "R1",
    file: fromEntry(file),
    sha256: digest(data),
    sheets: sheets.map(fromEntry),
  };

  put(
    edit,
    `import { editDrawing } from ${JSON.stringify(library)};
console.log("fixture-load", import.meta.url);
export default editDrawing(${JSON.stringify(header)}, (e, read) => {
  console.error("fixture-build", read.sha256);
  const line = read.model.entities.find(item => item.kind === "line");
  e.move([line.handle], { by: ${JSON.stringify(file === page.file ? [distance, 0] : [0, distance])} });
});
`,
  );
}

function invoke(native, test) {
  const args = ["write", ...test.edits.map((entry) => entry.edit)];

  if (!test.defaultTimeout) args.push("--timeout", String(limit));

  if (test.setRoot) args.push("--root", test.root);

  if (test.setOut) args.push("--out", test.out);

  if (test.inPlace) args.push("--in-place");

  const result = spawnSync(native ? binary : process.execPath, native ? args : [cli, ...args], {
    cwd,
    encoding: "utf8",
    timeout: limit + 30000,
    env: { ...process.env, XDG_CACHE_HOME: join(scratch, "cache") },
  });

  assert.ifError(result.error);
  const detail = [test.name, result.stderr, result.stdout.slice(0, 2000)].join("\n");
  assert.equal(result.status, test.refusal ? 2 : 0, detail);
  // Module output on either stream must leave stdout as one JSON value.
  assert.doesNotMatch(result.stdout, /fixture-load|fixture-build/);
  const job = JSON.parse(result.stdout);
  assert.equal(job.files.length, test.edits.length, detail);
  assert.equal(job.root, at(test.root), detail);
  assert.equal(job.out, at(test.out), detail);
  assert.equal(job.inPlace, test.inPlace, detail);

  for (const [i, row] of job.files.entries()) {
    const edit = test.edits[i];
    assert.equal(row.edit, at(edit.edit), detail);
    assert.equal(row.source, at(edit.file), detail);
    const partial = test.partial && !native && i === 0;
    assert.equal(row.written, !test.refusal || !!partial, detail);
    assert.ok(Array.isArray(row.warnings), detail);

    if (!row.written) {
      assert.ok(row.reason, detail);
      assert.equal(row.backup, undefined, detail);
    }

    assert.ok(Number.isFinite(row.ms) && row.ms >= 0, detail);
    delete row.ms;
  }

  return job;
}

// Compare rendered data independently of PDF offsets and compression.
function picture(path, bytes) {
  if (path.endsWith(".png")) {
    const image = pngPixels(rasterInfo(bytes));
    assert.equal(image.width, 1600);
    assert.ok(image.channels >= 3);

    return [image.width, image.height, digest(image.samples)];
  }

  assert.ok(path.endsWith(".pdf"));
  const pdf = bytes.toString("latin1");
  assert.ok(pdf.startsWith("%PDF-"));
  const pages = pdf.match(/<< \/Type \/Page [^\n]+/g);
  assert.equal(pages?.length, 1);
  const streams = [];

  for (const match of pdf.matchAll(/\/Length (\d+) \/Filter \/FlateDecode[^\r\n]* >>\nstream\n/g)) {
    const start = match.index + match[0].length;
    streams.push(digest(inflateSync(bytes.subarray(start, start + Number(match[1])))));
  }

  assert.ok(streams.length);

  return [pages, streams];
}

function files() {
  const paths = readdirSync(cwd, { recursive: true }).map(at);

  return new Set(paths.filter((path) => !lstatSync(path).isDirectory()));
}

function snapshot(paths) {
  return new Map(
    [...paths].map((path) => {
      const stat = lstatSync(path, { bigint: true });
      assert.ok(stat.isFile(), path);

      return [path, [stat.dev, stat.ino, stat.nlink, stat.mode, digest(readFileSync(path))]];
    }),
  );
}

function success(test, job, originals, before) {
  const { out, inPlace } = job;
  const expected = { copies: {}, pictures: {} };
  const paths = new Set(before.keys());
  const content = new Map();
  paths.add(join(out, record));

  for (const [i, row] of job.files.entries()) {
    const { source, copy, checks } = row;
    const entry = test.edits[i];
    const key = relative(job.root, source);
    assert.equal(copy, inPlace ? source : join(out, key));
    assert.equal(row.backup, inPlace ? backup(source) : undefined);
    const data = readFileSync(copy);
    assert.ok(!data.equals(originals.get(entry)), copy);
    content.set(copy, digest(data));
    paths.add(copy);

    if (inPlace) {
      assert.deepEqual(readFileSync(row.backup), originals.get(entry));
      assert.equal(lstatSync(source).mode & 0o777, 0o640);
      paths.add(row.backup);
      before.delete(source);
      before.delete(row.backup);
    } else {
      expected.copies[key] = { sha256: digest(data), source: relative(out, source) };
    }

    assert.deepEqual(
      checks.map((c) => c.check),
      ["read-back", "structure", "before-after", "lint", "sheets"],
    );
    assert.ok(checks.every((c) => c.passed));
    const sheets = checks.at(-1).sheets;
    const changed = test.host && entry === base ? [base, page] : [entry];
    assert.deepEqual(
      sheets.map((s) => [s.file, s.layout]),
      changed.map((s) => [at(s.file), s.layout]),
    );

    for (const sheet of sheets) {
      const stem = join(
        out,
        relative(job.root, sheet.file).slice(0, -4) + ".layout-" + sheet.layout,
      );

      assert.equal(sheet.png, stem + ".png");
      assert.equal(sheet.pdf, stem + ".pdf");

      for (const path of [sheet.png, sheet.pdf]) {
        const name = relative(out, path);

        if (content.has(path)) {
          assert.equal(expected.pictures[name].sheet, relative(out, sheet.file));
          continue;
        }

        const bytes = readFileSync(path);
        expected.pictures[name] = { sha256: digest(bytes), sheet: relative(out, sheet.file) };
        content.set(path, picture(path, bytes));
        paths.add(path);
      }
    }
  }

  if (test.locked) assert.match(job.files[0].warnings.join("\n"), /floor\.DWL2.*has it open/);
  assert.deepEqual(JSON.parse(readFileSync(join(out, record), "utf8")), expected);
  assert.deepEqual(snapshot(before.keys()), before);
  assert.deepEqual(files(), paths);

  return { job, content };
}

// npm may already have made a copy before another edit fails. Blood
// refuses the entire job. Neither may touch unowned files or originals.
function refused(test, native, job, originals, before) {
  const row = job.files.at(-1);
  const problems = row.checks?.flatMap((check) => check.problems) ?? [];
  assert.match([row.reason, ...problems].join("\n"), test.refusal, JSON.stringify(job));

  if (test.refusedBy) assert.equal(row.refusedBy, test.refusedBy, JSON.stringify(job));

  if (test.partial && !native) {
    success(test, { ...job, files: [job.files[0]] }, originals, before);
  } else {
    assert.deepEqual(snapshot(before.keys()), before);
    const paths = files();
    // After declining a candidate, npm can leave an empty record when
    // it removes its provisional pictures. No pictures or copies survive.
    const saved = join(job.out, record);

    if (!native && !before.has(saved) && paths.delete(saved)) {
      const data = JSON.parse(readFileSync(saved, "utf8"));
      assert.deepEqual(data.copies, {});
      assert.deepEqual(data.pictures ?? {}, {});
    }

    assert.deepEqual(paths, new Set(before.keys()));
  }
}

// Replace both the drawing and the pictures of a previous write, then
// change the copy outside the CLI. The next write must preserve the edit,
// the record, and every previously published picture.
function update(test, native, originals, previous) {
  const unrelated = join(test.out, "notes.txt");
  put(unrelated, "keep me");
  moduleFor(base, originals.get(base), [page.file], 2);
  const inputs = snapshot(files());

  for (const path of previous.content.keys()) inputs.delete(path);
  inputs.delete(join(previous.job.out, record));
  const next = success(test, invoke(native, test), originals, inputs);

  for (const [path, data] of previous.content) {
    assert.ok(next.content.has(path), path);
    assert.notDeepEqual(next.content.get(path), data, path);
  }

  writeFileSync(next.job.files[0].copy, "modified by owner");
  const changed = { ...test, refusal: /changed since a write|modified/i };
  const before = snapshot(files());
  refused(changed, native, invoke(native, changed), originals, before);

  return next;
}

// pixels_tests.blood compares the pixels with TypeScript's, within a tolerance.
function sizes(result) {
  if (Array.isArray(result)) return result.map(sizes);

  if (!result?.content) return result;

  const content = [...result.content].map(([path, data]) => [
    path,
    path.endsWith(".png") ? data.slice(0, 2) : data,
  ]);

  return { ...result, content: new Map(content) };
}

function run(test, native, originals) {
  rmSync(cwd, { recursive: true, force: true });
  put("package.json", '{"type":"module"}');

  for (const [entry, data] of originals) {
    put(entry.file, data);
    chmodSync(at(entry.file), 0o640);
  }

  for (const entry of test.edits)
    moduleFor(entry, originals.get(entry), test.host && entry === base ? [page.file] : []);

  if (test.inPlace) put(backup(base.file), "previous backup");

  if (test.locked) put(lock, "open");
  test.setup?.(test);

  const before = snapshot(files());
  const job = invoke(native, test);

  if (test.refusal) return refused(test, native, job, originals, before);

  const first = success(test, job, originals, before);

  if (test.update) return [first, update(test, native, originals, first)];

  return first;
}

const single = { edits: [base], root: "plans/refs", out: "edits/base/out" };
const inPlace = { ...single, inPlace: true };
const pair = { edits: [base, twin], root: single.root, out: "edits/out" };

const cases = [
  {
    name: "default root includes the unedited sheet, then update",
    ...single,
    host: true,
    root: "plans",
    update: true,
  },
  {
    name: "explicit cwd root and output, locked copy",
    edits: [base, page],
    host: true,
    setRoot: true,
    setOut: true,
    root: ".",
    out: "revised plans",
    locked: true,
  },
  {
    name: "new nested output folders",
    ...single,
    out: "issued/r2/checked",
    setOut: true,
    defaultTimeout: true,
  },
  {
    name: "in place with prior and new backups",
    edits: [base, page],
    host: true,
    inPlace: true,
    root: "plans",
    out: "edits/out",
  },
  {
    name: "in-place proofs preserve other files",
    ...inPlace,
    out: "proofs",
    setOut: true,
    setup: ({ out }) => put(join(out, "notes.txt"), "notes"),
  },
  {
    name: "in-place lock",
    ...inPlace,
    locked: true,
    refusal: /floor\.DWL2.*open/i,
    refusedBy: "lock",
  },
  {
    name: "two edits share a backup",
    ...pair,
    inPlace: true,
    refusal: /\.bak|same backup/i,
    refusedBy: "path",
  },
  {
    name: "stale source in place",
    ...inPlace,
    setup: () => put(base.file, cad({ ...base, layout: "Revised" })),
    refusal: /SHA-256|changed after the edit/i,
    refusedBy: "sha256",
  },
  {
    name: "hard-linked source in place",
    ...inPlace,
    setup: () => linkSync(at(base.file), at("alias.dwg")),
    refusal: /names of its file|link/i,
    refusedBy: "path",
  },
  {
    name: "backup is a directory",
    ...inPlace,
    setup: () => {
      rmSync(at(backup(base.file)));
      put(join(backup(base.file), "notes.txt"), "keep me");
    },
    refusal: /\.bak|backup/i,
    refusedBy: "path",
  },
  {
    name: "unowned picture blocks in-place write",
    ...inPlace,
    setOut: true,
    out: "proofs",
    setup: ({ out }) => put(join(out, "Floor.layout-Base.pdf"), "user plot"),
    refusal: /file a write did not make|unowned/i,
  },
  {
    name: "unowned second copy",
    ...pair,
    partial: true,
    setup: ({ out }) => put(join(out, "Floor.dxf"), "user data"),
    refusal: /file a write did not make|unowned/i,
  },
  {
    name: "root excludes the source",
    ...single,
    root: "plans/sheets",
    setRoot: true,
    defaultTimeout: true,
    refusal: /inside the (root|project)|outside.*root/i,
  },
];

try {
  const originals = new Map([base, page, twin].map((entry) => [entry, cad(entry)]));

  for (const test of cases) {
    const expected = run(test, false, originals);

    if (!referenceOnly)
      assert.deepEqual(sizes(run(test, true, originals)), sizes(expected), test.name);
  }

  console.log(
    `${cases.length} trusted write CLI cases passed ${referenceOnly ? "on TypeScript" : "against TypeScript"}.`,
  );
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
