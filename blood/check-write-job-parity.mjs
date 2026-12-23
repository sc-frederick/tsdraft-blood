// Compare a fresh write-job with the TypeScript writer, including the
// picture shared by the edited xref and its edited host. Run after the
// root TypeScript build. --reference-only exercises the fixture by itself.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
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
import { pathToFileURL } from "node:url";
import { inflateSync, deflateSync } from "node:zlib";
import { drawSheets } from "../cli/src/sheets.ts";
import { findReaders } from "../cli/src/readers.ts";
import { writeEdits } from "../cli/src/write.ts";
import { createDrawing, dxfEditor, svgToPDF, toDWG, toDXF } from "../src/index.ts";
import { pngPixels, rasterInfo } from "../src/raster.ts";
import { timeLimit } from "../test/time-limit.ts";

const referenceOnly = process.argv[2] === "--reference-only";
const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const cwd = realpathSync(mkdtempSync(join(tmpdir(), "write job # ")));
const root = join(cwd, "plans");
const reference = join(cwd, "reference");
const out = join(cwd, "native");
const base = join(root, "refs/floor.dwg");
const host = join(root, "sheets/A 101.dxf");
const edits = [join(root, "floor.edit.ts"), join(root, "host.edit.ts")];
const plan = join(root, "host.json");
const digest = (data) => createHash("sha256").update(data).digest("hex");
const timeout = timeLimit(30000);

process.env.XDG_CACHE_HOME = join(cwd, "cache");

function sheet(drawing, name) {
  drawing.layout(name, { paper: "ANSI A" }, (s) => {
    s.viewport([1, 1], 8, 6, { center: [4, 3], ratio: 1 });
  });
}

function edit(path, source, by, sheets) {
  const library = new URL("../src/index.ts", import.meta.url).href;

  const header = {
    name: "R1",
    file: relative(root, source),
    sha256: digest(readFileSync(source)),
    sheets,
  };

  writeFileSync(
    path,
    `import { editDrawing } from ${JSON.stringify(library)};
export default editDrawing(${JSON.stringify(header)}, (e, read) => {
  const line = read.model.entities.find(item => item.kind === "line");
  e.move([line.handle], { by: ${JSON.stringify(by)} });
});
`,
  );
}

async function fixture() {
  mkdirSync(dirname(base), { recursive: true });
  mkdirSync(dirname(host), { recursive: true });
  writeFileSync(join(root, "package.json"), '{"type":"module"}');

  const floor = createDrawing({ units: "in" });
  floor.line([1, 1], [5, 1]).circle([2, 3], 0.5);
  sheet(floor, "Base plan");
  writeFileSync(base, toDWG(floor.build()));

  const page = createDrawing({ units: "in" });
  page.xref("FLOOR", "../refs/floor.dwg", { attach: true }).insert("FLOOR", [0, 0]);
  page.line([6, 1], [6, 4]);
  sheet(page, "Level 1");
  writeFileSync(host, toDXF(page.build()));
  edit(edits[0], base, [0, 1], [relative(root, host)]);
  edit(edits[1], host, [1, 0], []);

  // writeEdits accepts modules only. Give --edit the identical builder
  // result so that the native job exercises both input forms together.
  const builder = (await import(pathToFileURL(edits[1]).href)).default;
  const read = await dxfEditor.read(readFileSync(host), undefined, undefined, true);
  writeFileSync(plan, JSON.stringify(builder.build(read)));
}

async function oracle(dir) {
  const readers = findReaders({ cwd: root, inputs: edits });

  const job = await writeEdits(edits, {
    readers,
    cwd: root,
    root,
    out: dir,
    limits: { timeoutMs: timeout },
  });

  assert.equal(job.root, root);
  assert.equal(job.out, dir);
  assert.equal(job.files.length, 2);

  for (const result of job.files) {
    assert.equal(result.written, true, JSON.stringify(result));
    assert.equal(result.checks.length, 5);
    assert.ok(result.checks.every((check) => check.passed));
    assert.equal(result.checks.at(-1).check, "sheets");
  }

  assert.deepEqual(
    job.files.map((r) => r.source),
    [base, host],
  );
  const [floor, page] = job.files.map((r) => r.checks.at(-1).sheets);
  assert.deepEqual(
    floor.map((s) => [s.file, s.layout]),
    [
      [base, "Base plan"],
      [host, "Level 1"],
    ],
  );
  assert.deepEqual(page, [floor[1]]);

  return job.files;
}

function native() {
  const result = spawnSync(
    binary,
    [
      "write-job",
      "--project-dir",
      root,
      "--out",
      out,
      "--module",
      edits[0],
      "--edit",
      host,
      plan,
      "--timeout",
      String(timeout),
    ],
    {
      cwd: root,
      encoding: "utf8",
      timeout: timeLimit(120000),
      env: { PATH: dirname(process.execPath), XDG_CACHE_HOME: process.env.XDG_CACHE_HOME },
    },
  );

  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr + result.stdout.slice(0, 2000));
  const job = JSON.parse(result.stdout);
  assert.equal(job.written, true);
  assert.equal(job.root, root);
  assert.equal(job.out, out);

  return job.results;
}

function report(results, dir, paths) {
  assert.equal(results.length, paths.length);

  return results.map(({ edit, source, copy, warnings, checks }, i) => {
    assert.equal(edit, paths[i]);
    assert.equal(copy, join(dir, relative(root, source)));

    return {
      source,
      copy: relative(dir, copy),
      warnings,
      checks: checks.map((check) => {
        if (!check.sheets) return check;

        const sheets = check.sheets.map(({ file, layout, png, pdf }) => {
          assert.equal(png, resolve(png));
          assert.equal(pdf, resolve(pdf));

          return { file, layout, png: relative(dir, png), pdf: relative(dir, pdf) };
        });

        return { ...check, sheets };
      }),
    };
  });
}

// The PNG encoders may choose different filters and DEFLATE streams.
// Verify each digest against its actual file before comparing pixels.
function artifacts(dir, results) {
  const record = { copies: {}, pictures: {} };
  const images = new Map();
  const files = new Set([".tsdraft-write.json"]);

  for (const { source, copy, checks } of results) {
    const data = readFileSync(join(dir, copy));
    assert.ok(!data.equals(readFileSync(source)), copy);
    record.copies[copy] = { sha256: digest(data), source: relative(dir, source) };
    files.add(copy);

    for (const { file, png, pdf } of checks.at(-1).sheets) {
      for (const path of [png, pdf]) {
        if (files.has(path)) continue;
        files.add(path);
        const bytes = readFileSync(join(dir, path));
        record.pictures[path] = { sha256: digest(bytes), sheet: relative(dir, file) };

        if (path === pdf) {
          assert.equal(bytes.toString("ascii", 0, 5), "%PDF-");
          continue;
        }

        const info = rasterInfo(bytes);
        assert.equal(info?.kind, "png");
        const image = pngPixels(info);
        assert.equal(image?.channels, 4);
        assert.equal(image.width, 1600);
        images.set(path, image);
      }
    }
  }

  assert.equal(images.size, 2);
  const [a, b] = images.values();
  assert.notEqual(digest(a.samples), digest(b.samples));
  assert.deepEqual(JSON.parse(readFileSync(join(dir, ".tsdraft-write.json"), "utf8")), record);
  const entries = readdirSync(dir, { recursive: true, withFileTypes: true });
  assert.deepEqual(
    new Set(
      entries.filter((e) => !e.isDirectory()).map((e) => relative(dir, join(e.parentPath, e.name))),
    ),
    files,
  );

  return { files, images };
}

// Both writers compress the same content. Check the actual npm bytes and
// require a second TypeScript plot with Blood's compressed streams to match
// every byte in the native file, including object offsets and document IDs.
async function sheetPlots(results) {
  const sheets = await drawSheets({
    files: [base, host],
    copies: Object.fromEntries(
      results.map(({ source, copy }) => [source, { copy: join(reference, copy), blocks: [] }]),
    ),
    shows: { [host]: [base] },
    fontRoot: root,
    fontFiles: [],
    cwd: root,
    timeoutMs: timeout,
  });

  assert.ok(Array.isArray(sheets), String(sheets));
  assert.equal(sheets.length, 2);
  const plots = new Map();

  for (const check of results) {
    for (const { file, layout, pdf } of check.checks.at(-1).sheets) {
      const sheet = sheets.find((s) => s.file === file && s.layout === layout);
      assert.ok(sheet?.svg);
      plots.set(pdf, sheet.svg);
    }
  }

  assert.equal(plots.size, 2);

  return plots;
}

function checkPlot(svg, npm, blood) {
  assert.equal(digest(svgToPDF([svg], { deflate: (bytes) => deflateSync(bytes) })), digest(npm));

  const streams = [
    ...blood
      .toString("latin1")
      .matchAll(/\/Length (\d+) \/Filter \/FlateDecode[^\r\n]* >>\nstream\n/g),
  ];

  assert.ok(streams.length > 0);
  let used = 0;

  const checked = svgToPDF([svg], {
    deflate(bytes) {
      const stream = streams[used++];
      assert.ok(stream);
      const offset = stream.index + stream[0].length;
      const data = blood.subarray(offset, offset + Number(stream[1]));
      assert.deepEqual(inflateSync(data), Buffer.from(bytes));

      return data;
    },
  });

  assert.equal(used, streams.length);
  assert.deepEqual(Buffer.from(checked), blood);
}

function compare(expected, actual, plots) {
  const mismatches = [];

  for (const file of expected.files) {
    if (file === ".tsdraft-write.json") continue;
    const image = expected.images.get(file);

    if (!image) {
      const a = readFileSync(join(reference, file));
      const b = readFileSync(join(out, file));

      if (plots.has(file)) checkPlot(plots.get(file), a, b);
      else if (!a.equals(b)) mismatches.push({ file, expected: digest(a), actual: digest(b) });
      continue;
    }

    const other = actual.images.get(file);

    if (image.height !== other.height) {
      mismatches.push({ file, height: other.height, expected: image.height });
      continue;
    }

    const diff = image.samples.findIndex((v, i) => v !== other.samples[i]);

    if (diff !== -1) {
      const pixel = Math.floor(diff / 4);
      mismatches.push({
        file,
        x: pixel % image.width,
        y: Math.floor(pixel / image.width),
        channel: "RGBA"[diff % 4],
        expected: image.samples[diff],
        actual: other.samples[diff],
      });
    }
  }

  assert.deepEqual(mismatches, []);
}

try {
  await fixture();
  const originals = [base, host, ...edits, plan].map((p) => [p, readFileSync(p)]);
  const expected = report(await oracle(reference), reference, edits);
  const files = artifacts(reference, expected);

  // Running the writer twice in reference mode checks that absolute
  // output paths and timestamps don't make the byte comparisons flaky.
  const actual = referenceOnly
    ? report(await oracle(out), out, edits)
    : report(native(), out, [edits[0], plan]);

  assert.deepEqual(actual, expected);
  compare(files, artifacts(out, actual), await sheetPlots(expected));

  for (const [path, bytes] of originals) assert.deepEqual(readFileSync(path), bytes);
  console.log(
    referenceOnly
      ? "Two TypeScript jobs matched on both copies, checks, records and rendered layouts."
      : "write-job matched TypeScript checks, records, DWG and DXF copies, PDF content and decoded PNGs.",
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
