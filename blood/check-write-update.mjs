// After the TS build, seed an existing directory with a real npm write.
// Preserve an independent sibling for the npm update. Moving the record to
// a sibling leaves all its relative source and sheet paths valid.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { inflateSync } from "node:zlib";
import { findReaders } from "../cli/src/readers.ts";
import { writeEdits } from "../cli/src/write.ts";
import { createDrawing, dwgEditor, dxfEditor, toDWG, toDXF } from "../src/index.ts";
import { pngPixels, rasterInfo } from "../src/raster.ts";
import { timeLimit } from "../test/time-limit.ts";

const referenceOnly = process.argv[2] === "--reference-only";
const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const cwd = realpathSync(mkdtempSync(join(tmpdir(), "write update # ")));
const root = join(cwd, "plans");
const seed = join(cwd, "runs", "seed");
const reference = join(cwd, "runs", "reference");
const out = join(cwd, "runs", "native");
const record = ".tsdraft-write.json";
const floor = "refs/base.dwg";
const page = "sheets/A 101.dxf";
const other = "old.dxf";
const timeout = Math.min(600000, timeLimit(60000));
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const manifest = (dir) => JSON.parse(readFileSync(join(dir, record), "utf8"));
const put = (dir, key, contents) => writeFileSync(join(dir, key), contents);
const here = (key) => join(root, key);
let declined = 0;

function drawing(name) {
  const d = createDrawing({ units: "in" });
  d.layout(name, { paper: "ANSI A" }, (s) =>
    s.viewport([1, 1], 8, 6, { center: [4, 3], ratio: 1 }),
  );

  return d;
}

// Exercise the same plan via a saved edit in Blood and an actual edit
// module in the npm writer, with identical absolute sources in both jobs.
async function change(name, file, body, sheets = []) {
  const data = readFileSync(here(file));
  const header = { name: "R1", file, sha256: digest(data), sheets };
  const library = new URL("../src/index.ts", import.meta.url).href;
  const entry = here(name + ".edit.ts");
  const plan = here(name + ".json");
  writeFileSync(
    entry,
    `import { editDrawing } from ${JSON.stringify(library)};
export default editDrawing(${JSON.stringify(header)}, (e,read) => { ${body} });
`,
  );
  const builder = (await import(pathToFileURL(entry).href)).default;
  const editor = file.endsWith(".dwg") ? dwgEditor : dxfEditor;
  const read = await editor.read(data, undefined, undefined, true);
  writeFileSync(plan, JSON.stringify(builder.build(read)));

  return { entry, plan, source: here(file) };
}

function move(name, file, by, sheets) {
  return change(
    name,
    file,
    `e.move([read.model.entities.find(e=>e.kind==="line").handle],{by:${JSON.stringify(by)}});`,
    sheets,
  );
}

async function fixture() {
  mkdirSync(dirname(here(floor)), { recursive: true });
  mkdirSync(dirname(here(page)), { recursive: true });
  put(root, "package.json", '{"type":"module"}');
  const base = drawing("Floor");
  base.line([1, 1], [5, 1]).circle([2, 3], 0.5);
  put(root, floor, toDWG(base.build()));
  put(root, "refs/next.dwg", readFileSync(here(floor)));
  const host = drawing("Plan");
  host.xref("Floor", "../refs/base.dwg", { attach: true }).insert("Floor", [0, 0]);
  host.line([6, 1], [6, 4]);
  put(root, page, toDXF(host.build()));
  const off = drawing("Other");
  off.line([1, 1], [3, 3]);
  put(root, other, toDXF(off.build()));

  const initial = [
    await move("floor", floor, [0, 1], [page]),
    await move("page", page, [1, 0]),
    await move("other", other, [1, 1]),
  ];

  const edits = [
    await move("floor-next", floor, [0, 2], [page]),
    await move("page-next", page, [-1, 0]),
  ];

  const unchanged = await change("unchanged", floor, "");
  const repath = await change("repath", page, 'e.xref("floor",{path:"../refs/next.dwg"});');

  return { initial, edits, unchanged, repath };
}

async function npm(dir, changes) {
  const entries = changes.map((c) => c.entry);
  const readers = findReaders({ cwd: root, inputs: entries });

  const result = await writeEdits(entries, {
    cwd: root,
    root,
    out: dir,
    readers,
    limits: { timeoutMs: timeout },
  });

  assert.equal(result.root, root);
  assert.equal(result.out, dir);

  return reports(result.files, dir, changes, false);
}

function reports(rows, dir, changes, native) {
  assert.equal(rows.length, changes.length);

  return rows.map((row, i) => {
    const { entry, plan, source } = changes[i];
    assert.equal(row.written, true, JSON.stringify(row));
    assert.equal(row.source, source);
    assert.equal(row.edit, native ? plan : entry);
    const copy = relative(root, source);
    assert.equal(row.copy, join(dir, copy));

    if (native) assert.equal(row.sha256, digest(readFileSync(row.copy)));
    assert.deepEqual(
      row.checks.map((c) => c.check),
      ["read-back", "structure", "before-after", "lint", "sheets"],
    );
    assert.ok(row.checks.every((c) => c.passed));

    const checks = row.checks.map((check) => {
      if (!check.sheets) return check;

      const sheets = check.sheets.map(({ file, layout, png, pdf }) => {
        assert.equal(resolve(png), png);
        assert.equal(resolve(pdf), pdf);

        return { file, layout, png: relative(dir, png), pdf: relative(dir, pdf) };
      });

      return { ...check, sheets };
    });

    return { source, copy, checks, warnings: row.warnings };
  });
}

function run(dir, changes, refusal) {
  const args = [
    "write-job",
    "--project-dir",
    root,
    "--out",
    dir,
    "--update",
    "--timeout",
    String(timeout),
    ...changes.flatMap((c) => ["--edit", c.source, c.plan]),
  ];

  const result = spawnSync(binary, args, {
    cwd: root,
    encoding: "utf8",
    timeout: timeout + 30000,
    env: { PATH: dirname(process.execPath), XDG_CACHE_HOME: process.env.XDG_CACHE_HOME },
  });

  assert.ifError(result.error);
  const detail = dir + "\n" + result.stderr + result.stdout.slice(0, 1500);
  assert.equal(result.status, refusal ? 1 : 0, detail);
  const job = JSON.parse(result.stdout);
  assert.equal(job.written, !refusal, detail);

  if (refusal) {
    assert.match(job.reason, refusal, detail);
    assert.deepEqual(job.results, []);
    declined++;

    return;
  }

  assert.equal(job.out, dir);
  assert.equal(job.root, root);

  return reports(job.results, dir, changes, true);
}

async function update(dir, changes) {
  return referenceOnly ? npm(dir, changes) : run(dir, changes);
}

// Freeze the names and contents without following links, including the
// filesystem identities for failed requests. A byte-identical substitution
// is observable to a caller with an open descriptor.
function tree(dir, identity = false) {
  const entries = new Map();

  function visit(key) {
    const path = join(dir, key);
    const stat = lstatSync(path, { bigint: true });
    const id = identity ? [stat.dev, stat.ino, stat.nlink, stat.mode] : [];

    if (stat.isDirectory()) {
      entries.set(key, ["dir", ...id]);

      for (const name of readdirSync(path)) visit(join(key, name));
    } else if (stat.isSymbolicLink()) entries.set(key, ["link", readlinkSync(path), ...id]);
    else {
      assert.ok(stat.isFile(), path);
      entries.set(key, ["file", digest(readFileSync(path)), ...id]);
    }
  }

  visit("");

  return entries;
}

// Compression and PDF offsets can differ. Check the page's layout and
// compare every uncompressed graphics stream and decoded RGBA sample.
function picture(key, bytes) {
  if (key.endsWith(".png")) {
    const image = pngPixels(rasterInfo(bytes));
    assert.equal(image.width, 1600);
    assert.ok(image.channels >= 3);

    return [image.width, image.height, digest(image.samples)];
  }

  assert.ok(key.endsWith(".pdf"));
  const pdf = bytes.toString("latin1");
  assert.ok(pdf.startsWith("%PDF-"));
  const pages = pdf.match(/<< \/Type \/Page [^\n]+/g);
  assert.equal(pages?.length, 1);
  assert.match(pages[0], /\/MediaBox \[0 0 [\d.]+ [\d.]+\]/);
  const streams = [];

  for (const match of pdf.matchAll(/\/Length (\d+) \/Filter \/FlateDecode[^\r\n]* >>\nstream\n/g)) {
    const at = match.index + match[0].length;
    streams.push(digest(inflateSync(bytes.subarray(at, at + Number(match[1])))));
  }

  assert.ok(streams.length);

  return [pages, streams];
}

function artifacts(dir) {
  const files = tree(dir);
  const saved = manifest(dir);
  files.delete(record);

  for (const [key, copy] of Object.entries(saved.copies)) {
    assert.equal(copy.sha256, files.get(key)[1], key);
    assert.equal(copy.source, relative(dir, here(key)));
  }

  for (const [key, p] of Object.entries(saved.pictures ?? {})) {
    assert.equal(files.get(key)[1], p.sha256, key);
    files.set(key, picture(key, readFileSync(join(dir, key))));
    saved.pictures[key] = { sheet: p.sheet };
  }

  return { saved, files };
}

// pixels_tests.blood compares the pixels with TypeScript's, within a tolerance.
function sizes({ saved, files }) {
  const plain = [...files].map(([key, value]) => [
    key,
    key.endsWith(".png") ? value.slice(0, 2) : value,
  ]);

  return { saved, files: new Map(plain) };
}

async function compare(changes) {
  const expected = await npm(reference, changes);
  const actual = await update(out, changes);
  assert.deepEqual(actual, expected);
  assert.deepEqual(sizes(artifacts(out)), sizes(artifacts(reference)));

  return actual;
}

function clone(dir) {
  cpSync(seed, dir, { recursive: true });
}

// Pictures in an old copy of a project can still name the former
// location of their drawing. Reuse matching files only when that owner
// really is absent. Sweep a missing picture of an existing legacy owner.
async function relocated({ edits }, [prior, , unrelated]) {
  for (const dir of [out, reference]) {
    clone(dir);
    const saved = manifest(dir);

    for (const key of [prior.png, prior.pdf]) saved.pictures[key].sheet = here("former/base.dwg");
    saved.pictures[unrelated.pdf].sheet = here(other);
    rmSync(join(dir, unrelated.pdf));
    put(dir, record, JSON.stringify(saved));
  }

  const rows = await compare(edits);
  assert.deepEqual(rows[0].checks.at(-1).sheets[0], prior);
  assert.equal(manifest(out).pictures[unrelated.pdf], undefined);

  for (const dir of [out, reference]) rmSync(dir, { recursive: true });
}

async function repeated({ edits, unchanged, repath }, proofs) {
  const [prior, host, unrelated] = proofs;
  const old = artifacts(seed);

  for (const dir of [out, reference]) {
    clone(dir);
    const saved = manifest(dir);
    // Exercise a legacy copy and absolute sheet alongside a missing
    // copy and plot, without disturbing the other job’s files.
    saved.copies[floor] = saved.copies[floor].sha256;
    saved.pictures[unrelated.pdf].sheet = here(other);
    // One surviving image of another sheet reserves the whole stem.
    saved.pictures[prior.png].sheet = relative(dir, here(other));
    put(dir, record, JSON.stringify(saved));
    rmSync(join(dir, page));
    rmSync(join(dir, host.pdf));
  }

  const rows = await compare(edits);

  const base = {
    ...prior,
    png: prior.png.replace(/\.png$/, "-2.png"),
    pdf: prior.pdf.replace(/\.pdf$/, "-2.pdf"),
  };

  assert.deepEqual(rows[0].checks.at(-1).sheets, [base, host]);
  assert.deepEqual(rows[1].checks.at(-1).sheets, [host]);
  const changed = artifacts(out);

  for (const [p, previous] of [
    [base, prior],
    [host, host],
  ]) {
    assert.notDeepEqual(changed.files.get(p.png), old.files.get(previous.png));
    assert.notDeepEqual(changed.files.get(p.pdf), old.files.get(previous.pdf));
  }

  assert.equal(existsSync(join(out, prior.pdf)), false);

  for (const key of [floor, page]) assert.notDeepEqual(changed.files.get(key), old.files.get(key));
  const again = await update(out, edits);
  assert.deepEqual(again, rows);
  assert.deepEqual(artifacts(out), changed);

  // This proof is no longer needed. The unmodified PDF can go. The PNG
  // was changed outside the writer and must stay, without an ownership claim.
  // Old metadata can also name an outside file, directly or through
  // a link. Even an exact digest cannot authorize its removal.
  const archive = join(cwd, "unrelated");
  mkdirSync(archive);
  const outside = join(archive, "retired.png");
  writeFileSync(outside, "keep");
  const identity = lstatSync(outside, { bigint: true }).ino;

  for (const dir of [out, reference]) {
    put(dir, base.png, "hand edited");
    const saved = manifest(dir);
    const held = { sha256: digest("keep"), sheet: relative(dir, here(floor)) };
    symlinkSync(outside, join(dir, "retired.png"));
    symlinkSync(archive, join(dir, "archive"), "dir");

    for (const name of ["retired.png", "archive/retired.png", relative(dir, outside), outside])
      saved.pictures[name] = held;
    put(dir, record, JSON.stringify(saved));
  }

  const [plain] = await compare([unchanged]);
  assert.equal(plain.checks.at(-1).sheets, undefined);
  assert.equal(readFileSync(outside, "utf8"), "keep");
  assert.equal(lstatSync(outside, { bigint: true }).ino, identity);
  assert.equal(readlinkSync(join(out, "retired.png")), outside);
  assert.equal(readlinkSync(join(out, "archive")), archive);
  assert.equal(readFileSync(join(out, base.png), "utf8"), "hand edited");
  assert.equal(existsSync(join(out, base.pdf)), false);
  assert.equal(manifest(out).pictures[base.png], undefined);
  const [paths] = await compare([repath]);
  assert.equal(paths.checks.at(-1).sheets, undefined);

  for (const key of [host.png, host.pdf]) assert.equal(existsSync(join(out, key)), false);

  for (const key of [other, prior.png, unrelated.pdf, unrelated.png, "private notes"]) {
    assert.deepEqual(readFileSync(join(out, key)), readFileSync(join(seed, key)));
  }

  assert.equal(manifest(out).pictures[unrelated.pdf].sheet, here(other));
  assert.deepEqual(
    Object.keys(manifest(out).pictures).sort(),
    [prior.png, unrelated.pdf, unrelated.png].sort(),
  );
}

async function noRecord(repath) {
  const dir = join(cwd, "without record");
  mkdirSync(dir);
  put(dir, "keep", "user data");
  const [row] = await update(dir, [repath]);
  assert.equal(readFileSync(join(dir, "keep"), "utf8"), "user data");
  assert.deepEqual(manifest(dir), {
    copies: {
      [page]: {
        source: relative(dir, here(page)),
        sha256: digest(readFileSync(join(dir, row.copy))),
      },
    },
  });
}

// An unsafe destination in either member aborts the entire set, including
// any stale pictures that would otherwise be retired. Check outside the
// directory too, where a link or a substituted parent may lead.
function guards({ edits, repath }, [, host]) {
  const single = [repath];

  function refuse(name, prepare, reason, changes = single) {
    const test = join(cwd, name);
    const dir = join(test, "out");
    mkdirSync(test);
    clone(dir);
    assert.equal(manifest(dir).copies[page].source, relative(dir, here(page)));
    const at = (key) => join(dir, key);
    prepare(at, test);
    const before = tree(test, true);
    run(dir, changes, reason);
    assert.deepEqual(tree(test, true), before, name);
    rmSync(test, { recursive: true, force: true });
  }

  function alter(at, change) {
    const value = JSON.parse(readFileSync(at(record), "utf8"));
    change(value);
    writeFileSync(at(record), JSON.stringify(value));
  }

  refuse("unowned copy", (at) => rmSync(at(record)), /did not make|unowned|record/i);
  refuse("broken record", (at) => writeFileSync(at(record), "{"), /record/i);
  refuse(
    "inconsistent hash",
    (at) =>
      alter(at, (r) => {
        r.copies[page].sha256 = "G".repeat(64);
      }),
    /record|sha-?256/i,
  );
  refuse(
    "other source",
    (at) =>
      alter(at, (r) => {
        r.copies[page].source = relative(seed, here(other));
      }),
    /another source|different source/i,
  );
  refuse(
    "unowned spelling",
    (at) =>
      alter(at, (r) => {
        r.copies["refs/../" + page] = r.copies[page];
        delete r.copies[page];
      }),
    /record|did not make|unowned/i,
  );
  refuse(
    "second copy changed",
    (at) => writeFileSync(at(page), "my changes"),
    /changed|modified/i,
    edits,
  );
  refuse(
    "second picture changed",
    (at) => writeFileSync(at(host.pdf), "my drawing"),
    /changed|modified/i,
    edits,
  );

  const linkReason = /link|alias|regular|unsafe|safe file|folder|directory/i;

  // The substituted objects have exactly the recorded bytes. The record
  // alone must never authorize a write through a link.
  for (const [kind, link] of [
    ["symlink", symlinkSync],
    ["hardlink", linkSync],
  ]) {
    for (const [label, key] of [
      ["record", record],
      ["copy", page],
      ["picture", host.png],
    ]) {
      refuse(
        kind + " " + label,
        (at, test) => {
          const victim = join(test, "elsewhere");
          renameSync(at(key), victim);
          link(victim, at(key));
        },
        linkReason,
        label === "picture" ? edits : single,
      );
    }
  }

  refuse(
    "parent linked",
    (at, test) => {
      const place = join(test, "elsewhere");
      renameSync(at("sheets"), place);
      symlinkSync(place, at("sheets"), "dir");
    },
    linkReason,
  );
  refuse(
    "directory in place of a file",
    (at) => {
      rmSync(at(page));
      mkdirSync(at(page));
    },
    /file|directory/i,
  );

  const alias = join(cwd, "alias");
  symlinkSync(seed, alias, "dir");
  const baseline = tree(seed, true);
  run(alias, single, linkReason);
  assert.deepEqual(tree(seed, true), baseline);
  assert.equal(readlinkSync(alias), seed);

  // An apparently sound record must not turn a project input into a
  // replaceable output. This is an already existing project directory.
  put(root, record, JSON.stringify({ copies: { [page]: digest(readFileSync(here(page))) } }));
  const before = tree(root, true);
  run(root, single, /source|input|project|record|job|output/i);
  assert.deepEqual(tree(root, true), before);
  rmSync(here(record));
}

try {
  process.env.XDG_CACHE_HOME = join(cwd, "cache");
  const jobs = await fixture();
  const originals = tree(root, true);
  mkdirSync(seed, { recursive: true });
  put(seed, "private notes", "preserve me");
  const [base, host, unrelated] = await npm(seed, jobs.initial);
  const sheets = base.checks.at(-1).sheets;
  assert.deepEqual(
    sheets.map((s) => s.file),
    [here(floor), here(page)],
  );
  assert.deepEqual(host.checks.at(-1).sheets, [sheets[1]]);
  const proofs = [...sheets, unrelated.checks.at(-1).sheets[0]];
  await relocated(jobs, proofs);
  await repeated(jobs, proofs);
  await noRecord(jobs.repath);

  if (!referenceOnly) guards(jobs, proofs);
  assert.deepEqual(tree(root, true), originals);
  console.log(
    referenceOnly
      ? "npm write updates matched on repeated jobs and cleanup."
      : `Updated npm directories and refused ${declined} unsafe writes.`,
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
