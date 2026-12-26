// From blood/, run node check-shx.mjs dist/library-check.
// Only self-contained, synthetic compiled shape records are used here.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createDrawing, parseShx, SHX_FILE_LENGTH, toPDF, toSVG } from "../src/index.ts";

const binary = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/library-check"));
let reads = 0;
let pictures = 0;

function compiled(records, kind = "shapes 1.0") {
  const words = (...values) => Buffer.from(values.flatMap((n) => [n & 255, n >> 8]));
  const header = Buffer.from("Test-86 " + kind + "\r\n\x1a");
  const index = records.map(([n, name, codes]) => words(n, name.length + 1 + codes.length));

  const bodies = records.flatMap(([, name, codes]) => [
    Buffer.from(name + "\0", "latin1"),
    Buffer.from(codes),
  ]);

  return Buffer.concat([
    header,
    words(records[0]?.[0] ?? 0, records.at(-1)?.[0] ?? 0, records.length),
    ...index,
    ...bodies,
    Buffer.from("EOF"),
  ]);
}

function run(args, input, expected) {
  const result = spawnSync(binary, [...args, "-"], {
    input,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });

  if (result.error) throw result.error;
  assert.equal(result.status, expected ? 1 : 0, args[0] + " " + result.stderr);

  if (expected) {
    assert.equal(result.stdout, "");
    assert.ok(result.stderr.includes(expected.message), expected.message + " vs " + result.stderr);
  }

  return result.stdout;
}

function read(data) {
  let parsed;

  try {
    parsed = parseShx(data);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    run(["parse-shx"], data, error);
    reads++;

    return;
  }

  assert.deepEqual(JSON.parse(run(["parse-shx"], data)), parsed);
  reads++;
}

const marks = compiled([
  [0, "METRICS", [15, 3, 0]],
  [1, "PEN", [0x44, 2, 0x4c, 1, 0x40, 0]],
  [2, "POP", [5, 0x44, 0x40, 6, 7, 1, 0]],
  [3, "VERT", [14, 8, -2, -3, 0x40, 0]],
  [4, "FRAC", [11, 56, 28, 0, 3, 0x92, 0]],
  [5, "DOT", [8, 0, 0, 0]],
  [6, "ARCS", [12, 3, -1, -127, 0x21, 13, 4, 1, 127, -1, 2, 30, 0, 0, 0]],
  [
    7,
    "VECTORS",
    [3, 3, ...Array.from({ length: 16 }, (_, i) => 32 + i), 4, 6, 9, 1, 4, -3, -5, 0, 0, 0],
  ],
  [
    8,
    "SKIP",
    [14, 14, 7, 99, 14, 13, -1, 1, -128, 0, 0, 14, 11, 2, 3, 4, 5, 6, 14, 9, 1, 1, 0, 0, 7, 4, 0],
  ],
  [133, "CIRC1", [10, 1, 0xc0, 0]],
  [65535, 'Zü"\\', [10, 2, 0x22, 11, 255, 12, 1, 4, 0x21, 0]],
]);

read(marks);

read(compiled([]));

read(compiled([[5, "", [0]]]));

read(
  compiled(Array.from({ length: 256 }, (_, i) => [i + 1, "", [10, 31, i, 11, 56, 28, 4, 9, i, 0]])),
);

const tiny = compiled([[1, "A", [0x10, 0]]]);

for (let i = 0; i < tiny.length; i++) read(tiny.subarray(0, i));

for (const kind of [
  "shapes 1.1",
  "unifont 1.0",
  "bigfont 1.0",
  "shapes 1.",
  "shapes -1.0",
  "Shapes 1.0",
])
  read(compiled([], kind));

for (const codes of [
  [7, 1, 0],
  [7, 2, 0],
  [6, 0],
  [5, 5, 5, 5, 5, 0],
  [14, 0],
  [14, 15],
  [14, 11],
  [14, 9, 1],
  [3, 0],
  [4, 0],
  [4, 255, 4, 255, 4, 255, 4, 255],
  [3, 255, 3, 255, 3, 255, 3, 255],
  [4, 255, 4, 255, 4, 255, 8, 127, 0, 0],
  [13, 1, 1, -128, 0, 0, 0],
  [15],
  [8, 1],
  [0x10],
])
  read(compiled([[1, "BAD", codes]]));

read(
  compiled([
    [1, "A", [7, 2, 0]],
    [2, "B", [7, 1, 0]],
  ]),
);

read(
  compiled([
    [1, "A", [0]],
    [1, "B", [0]],
  ]),
);

read(compiled(Array.from({ length: 17 }, (_, i) => [i + 1, "", [7, i + 2, 0]])));

const noEnd = Buffer.from(tiny);

noEnd.fill(1, noEnd.length - 7);

read(noEnd);

read(Buffer.alloc(SHX_FILE_LENGTH + 1));

const calls = (n, count) => Array.from({ length: count }, () => [7, n]).flat();

read(
  compiled([
    [1, "A", [...calls(2, 600), 0]],
    [2, "B", [...calls(3, 600), 0]],
    [3, "C", [...calls(4, 600), 0]],
    [4, "D", [0]],
  ]),
);

read(
  compiled([
    [1, "A", [...calls(2, 510), 0]],
    [2, "B", [...Array(1000).fill(0x10), 0]],
  ]),
);

const dir = mkdtempSync(join(tmpdir(), "tsdraft-shx-"));

function compare(name, drawing, shx, options = {}) {
  const { layout, xrefs, ...flags } = options;
  const args = ["svg"];

  const file = (flag, data) => {
    const path = join(dir, flag + ".json");
    writeFileSync(path, JSON.stringify(data));
    args.push("--" + flag, path);
  };

  if (layout) args.push("--layout", layout);

  if (xrefs) file("xrefs", xrefs);
  file("options", flags);

  if (shx) {
    const seen = new Map();
    file("assets", {
      shx: Object.fromEntries(
        Object.entries(shx).map(([key, data], index) => {
          if (seen.has(data)) return [key, seen.get(data)];
          seen.set(data, index);

          return [key, data.toString("base64")];
        }),
      ),
    });
  }

  const input = JSON.stringify(drawing);
  let expected;

  try {
    expected = toSVG(drawing, { shx, ...options });
  } catch (error) {
    if (!(error instanceof RangeError) || name !== "duplicate") throw error;
    run(args, input, error);
    pictures++;

    return;
  }

  const actual = run(args, input);

  if (actual !== expected) {
    let i = 0;

    while (actual[i] === expected[i]) i++;
    const near = (s) => s.slice(Math.max(0, i - 65), i + 155);
    assert.fail(name + " at " + i + "\nBlood " + near(actual) + "\nTypeScript " + near(expected));
  }

  pictures++;

  return actual;
}

try {
  const d = createDrawing({ units: "in" });
  d.line([0, 0], [2.6, 0], {
    linetype: {
      name: "FENCE",
      pattern: [0.25, -0.1, -0.1, 1],
      marks: [{ after: 1, glyph: 133, file: "fence.shx", scale: 0.1, offset: [-0.1, 0] }],
    },
  });
  const fence = d.build();
  const files = { "FenCE.SHX": marks };
  assert.match(compare("fence", fence, files), / A 0\.1 0\.1 0 0 0 /);
  compare("alias", fence, { other: marks, FENCE: marks });
  compare("absent", fence);
  compare("unreadable", fence, { FENCE: Buffer.from([1, 2, 3]) });
  compare("missing shape", fence, { FENCE: tiny });
  compare("empty glyph", fence, { FENCE: compiled([[133, "", [0]]]) });
  compare("duplicate", fence, { FENCE: tiny, "fence.shx": marks });

  for (const pattern of [
    [0.5, 0.5],
    [0.25, 0.5, 0.25],
    [-0.1, 0.2, -0.3],
    [0, -0.1, -0.3],
  ]) {
    const solid = createDrawing();
    solid.line([3.5, 1], [0, 1], {
      linetype: {
        name: "PATH",
        pattern,
        marks: [{ after: 0, glyph: 1, file: "Fence", scale: -0.05, orient: "upright" }],
      },
    });
    compare("pattern " + pattern, solid.build(), files);
  }

  // The bytes under two names must be read only once. Distinct copies
  // would exceed the shared step budget, so only one file would draw.
  const big = compiled([
    [133, "CIRC1", [10, 1, 0xc0, 0]],
    [1, "A", [...calls(2, 940), 0]],
    [2, "B", [...calls(3, 940), 0]],
    [3, "C", [0]],
  ]);

  const two = createDrawing();

  for (const [i, file] of ["A", "B"].entries()) {
    two.line([0, i], [2.6, i], {
      linetype: {
        name: "TEST" + i,
        pattern: [0.25, -0.1, -0.1, 1],
        marks: [{ after: 1, glyph: 133, file, scale: 0.1 }],
      },
    });
  }

  compare("shared budget", two.build(), { A: big, B: Buffer.from(big) });
  compare("shared identity", two.build(), { A: big, B: big });

  // Each sheet gets a fresh reader. Taken together these copies would use
  // more than one picture's SHX step budget.
  for (const i of [0, 1]) {
    two.layout("Sheet " + i, { paper: "ANSI A" }, () =>
      two.line([1, 1], [3.6, 1], { linetype: "TEST" + i }),
    );
  }

  const sheets = two.build();
  const assetsPath = join(dir, "sheets.json");
  writeFileSync(
    assetsPath,
    JSON.stringify({ shx: { A: big.toString("base64"), B: big.toString("base64") } }),
  );

  const plotted = spawnSync(binary, ["plot", "--assets", assetsPath, "-"], {
    input: JSON.stringify(sheets),
  });

  if (plotted.error) throw plotted.error;
  assert.equal(plotted.status, 0, plotted.stderr.toString());
  assert.ok(
    plotted.stdout.equals(toPDF(sheets, { shx: { A: big, B: Buffer.from(big) } })),
    "two-sheet SHX plot",
  );
  const pipe = createDrawing({ units: "in", linetypeScale: 1.25 });
  pipe.textStyle({ name: "LT", font: "Arial" });
  pipe.linetype({
    name: "WATER",
    pattern: [0.75, -0.1, -0.1, -0.25],
    marks: [
      {
        after: 0,
        glyph: 2,
        file: "FENCE",
        scale: 0.02,
        rotation: 12,
        orient: "upright",
        offset: [0.03, -0.1],
      },
      { after: 1, text: "W", style: "LT", height: 0.1, offset: [-0.035, -0.05], orient: "upright" },
      { after: 2, glyph: 6, file: "FENCE", scale: 0.01, rotation: -20, orient: "absolute" },
      { after: 3, glyph: 4, file: "fence.shx", scale: 0.05 },
    ],
  });
  const style = { linetype: "WATER", color: 5, lineweight: 0.5, transparency: 30 };
  pipe.block("RUN", {}, () => {
    pipe.line([6, -1], [0, 0], style);
    pipe.polyline(
      [
        [0, 0],
        [4, 0],
        [2, 1],
        [0, 3],
      ],
      false,
      { ...style, width: 0.08, bulges: [1, 0, -0.5], linetypeGeneration: true },
    );
    pipe.arc([0, 0], 2, 60, 270, style);
    pipe.circle([2, 0], 1, style);
  });
  pipe.insert("RUN", [1, 1], { scale: [-2, 1.25], rotation: 27 });
  pipe.layout("View", { paper: "ANSI A" }, (sheet) =>
    sheet.viewport([0.5, 1], 9, 6, { center: [0, 1], ratio: 2, twist: 11 }),
  );
  const model = pipe.build();
  compare("mixed marks", model, files, { plotTransparency: true, strokeWidth: 2 });
  compare("rebase", model, files, { view: [-8, -7, 8, 7] });
  compare("viewport", model, files, { layout: "View" });
  const host = createDrawing({ units: "in" });
  host.xref("BASE", "base.dwg");
  host.insert("BASE", [8, 3], { rotation: 30 });
  const child = createDrawing({ units: "in" });
  child.xref("NESTED", "pipe.dwg", { attach: true });
  child.insert("NESTED", [3, 3]);
  compare("attached xref", host.build(), files, {
    xrefs: { BASE: { drawing: child.build(), xrefs: { NESTED: model } } },
  });
  console.log(
    "Matched " + reads + " SHX reads and " + pictures + " SVG checks and a two-sheet PDF.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
