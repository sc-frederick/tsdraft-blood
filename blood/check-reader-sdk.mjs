// Run from blood/ after building tsdraft.reader.main. The example uses only
// the public native API. All comparisons use our own drawings and readers.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  createDrawing,
  editDrawing,
  editPreview,
  readSchedule,
  editDXF,
  editDWG,
  inspectReadDimensions,
  inspectReadText,
  nearPoint,
  readDXF,
  readDWG,
  readPicture,
  sheetShows,
  svgToPDF,
  toDXF,
  toDWG,
} from "../src/index.ts";

import { checkGeometry } from "./check-reader-sdk-geometry.mjs";

const binary = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/reader"));
let checks = 0;

function run(input, args, reject = false, file = "-") {
  const [op, ...rest] = args;
  const result = spawnSync(binary, [op, file, ...rest], { input, maxBuffer: 64 * 1024 * 1024 });

  if (result.error) throw result.error;
  assert.equal(result.signal, null, args.join(" "));

  if (reject) {
    assert.ok(result.status > 0, "Expected refusal for " + args.join(" "));
    assert.equal(result.stdout.length, 0);
    assert.ok(result.stderr.length > 0);
  } else {
    assert.equal(result.status, 0, args.join(" ") + " " + result.stderr);
  }

  checks++;

  return reject ? result.stderr.toString() : result.stdout;
}

// The reader refuses with the message TypeScript throws.
function refuses(input, args, fn) {
  let message;

  try {
    fn();
  } catch (error) {
    message = error.message;
  }

  assert.ok(message, "TypeScript accepts " + args.join(" "));
  const text = run(input, args, true).trim();
  assert.equal(text, message, args.join(" "));
}

function compare(actual, expected, label) {
  const bytes = Buffer.from(expected);

  if (actual.equals(bytes)) return;
  let at = 0;

  while (at < Math.min(actual.length, bytes.length) && actual[at] === bytes[at]) at++;
  const context = (b) => b.subarray(Math.max(0, at - 16), at + 48).toString();
  assert.fail(
    label + " differs at byte " + at + "\n" + JSON.stringify([context(actual), context(bytes)]),
  );
}

const rows = (entities) =>
  entities.map(({ handle, kind, layer }) => [handle ?? "", kind, layer].join("\t") + "\n").join("");

const json = (value) => JSON.parse(JSON.stringify(value));

function checkRead(input, read, label) {
  assert.deepEqual(json(JSON.parse(run(input, ["json"]))), json(read));
  compare(run(input, ["list"]), rows(read.model.entities), label + " list");
  assert.match(run(input, ["summary"]).toString(), /AC1032/);
  const first = read.model.entities[0].layer;
  compare(
    run(input, ["list", first.toLowerCase()]),
    rows(read.model.entities.filter((e) => e.layer === first)),
    label + " layer",
  );
  const nearby = nearPoint(read, [2, 3], { within: 25 });
  compare(run(input, ["near", "2", "3", "25"]), rows(nearby.entities), label + " near");
  const issues = [...inspectReadText(read), ...inspectReadDimensions(read)];
  compare(
    run(input, ["inspect"]),
    issues.map((i) => i.rule + "\t" + i.message + "\n").join(""),
    label + " inspection",
  );
  compare(run(input, ["svg"]), readPicture(read, { file: "-" }).svg, label + " model");

  const sheets = read.layouts.map(({ name }) => {
    compare(
      run(input, ["sheet", name]),
      rows(sheetShows(read, name).entities),
      label + " shown " + name,
    );
    const svg = readPicture(read, { layout: name, file: "-" }).svg;
    compare(run(input, ["svg", name]), svg, label + " " + name);

    return svg;
  });

  const pictures = JSON.parse(run(input, ["pictures"]));
  assert.equal(
    pictures.model,
    readPicture(read, { file: "-", margin: 0 }).svg,
    label + " model without margin",
  );
  assert.deepEqual(
    pictures.layouts,
    read.layouts.map(({ name }, i) => ({ name, svg: sheets[i] })),
    label + " all sheets",
  );
  compare(run(input, ["pdf"]), svgToPDF(sheets), label + " PDF");
}

const d = createDrawing({ units: "in" });

d.layer("Notes", { color: 3 });

d.line([0, 0], [5, 7]);

d.circle([10, 6], 3);

d.layer("Notes", () => {
  d.text([4, 2], "Café");
  d.text([4, 2], "North");
});

d.block("Station", {}, () => d.circle([0, 0], 1));

d.insert("Station", [18, 8]);

d.polyline([
  [1, 2],
  [2, 2],
  [4, 4],
]);

d.layout("A-101", { paper: "ANSI A" }, (s) => {
  d.line([1, 1], [8, 1]);
  s.viewport([1, 1], 7, 5, { ratio: 0.25, center: [6, 5] });
});

const drawing = d.build();

for (const [format, encode, decode, rewrite] of [
  ["dxf", toDXF, readDXF, editDXF],
  ["dwg", toDWG, readDWG, editDWG],
]) {
  const input = Buffer.from(encode(drawing));
  const read = await decode(input, { geometry: true });
  checkRead(input, read, format);
  const [line, circle, text] = read.model.entities.map((e) => e.handle);
  const path = read.model.entities.find((e) => e.kind === "polyline").handle;
  const viewport = read.layouts[0].viewports[0].handle;

  const edits = [
    [
      ["mirror", line, "0", "0", "0", "20"],
      (e) =>
        e.mirror(
          [line],
          [
            [0, 0],
            [0, 20],
          ],
        ),
    ],
    [["copy", line, "2", "3"], (e) => e.copy([line], { by: [2, 3] })],
    [
      ["stretch", line, "4", "6", "7", "9", "1", "3"],
      (e) =>
        e.stretch([line], {
          window: [
            [4, 6],
            [7, 9],
          ],
          by: [1, 3],
        }),
    ],
    [
      ["vertices", path, "1", "1", "3", "2", "4", "4"],
      (e) =>
        e.vertices(path, {
          points: [
            [1, 1],
            [3, 2],
            [4, 4],
          ],
        }),
    ],
    [["hide", "Notes"], (e) => e.layer("Notes", { on: false })],
    [["view", viewport, "3", "1"], (e) => e.viewport(viewport, { center: [3, 1] })],
    [["move", line, "2", "-3"], (e) => e.move([line], { by: [2, -3] })],
    [["text", text, "Révision"], (e) => e.change(text, { text: "Révision" })],
    [["erase", circle], (e) => e.erase(circle)],
    [
      ["note", "9", "12", "New"],
      (e) => e.model((m) => m.layer("0", () => m.text([9, 12], "New", { height: 0.125 }))),
    ],
  ];

  for (const [args, draw] of edits) {
    const edit = editDrawing({ file: "-", name: "revision", sha256: read.sha256 }, draw).build(
      read,
    );

    if (args[0] === "move") {
      const plan = JSON.parse(run(input, ["plan", ...args.slice(1)]));
      assert.equal(plan.sha256, read.sha256);
      assert.deepEqual(plan.statements, json(edit.statements));
      const preview = editPreview(read, edit);

      const expected = JSON.parse(
        JSON.stringify(preview, (_, v) => (v instanceof Set || v instanceof Map ? [...v] : v)),
      );

      assert.deepEqual(json(JSON.parse(run(input, ["preview-json", ...args.slice(1)]))), expected);

      for (const layout of [undefined, "A-101"]) {
        const svg = readPicture(preview.edited, { file: "-", layout }).svg;
        compare(
          run(input, ["preview", ...args.slice(1), ...(layout ? [layout] : [])]),
          svg,
          format + " preview",
        );
      }
    }

    if (args[0] === "erase") {
      compare(
        run(input, ["preview-erase", circle]),
        rows(editPreview(read, edit).edited.model.entities),
        format + " erased preview",
      );
    }

    const bytes = run(input, args);
    compare(bytes, rewrite(input, edit, read), format + " " + args[0]);
    const revised = await decode(bytes, { geometry: true });
    assert.notEqual(revised.sha256, read.sha256);
    compare(run(bytes, ["list"]), rows(revised.model.entities), format + " reread");
  }

  for (const note of [undefined, "Recalculate row 5"]) {
    const frame = { file: "Plans/Études.dwg", handle: "00af" };

    const edit = editDrawing({ file: "-", name: "revision", sha256: read.sha256 }, (e) =>
      note ? e.stale(frame, note) : e.unchanged(frame),
    ).build(read);

    const args = ["workbook", frame.file, frame.handle, ...(note ? [note] : [])];
    assert.deepEqual(JSON.parse(run(input, args)), json(edit));
  }

  for (const args of [
    ["workbook", "a.dwg", "0F", "  "],
    ["workbook", "a.dwg", "wrong"],
    ["preview", "DEADBEEF", "1", "2"],
    ["mirror", line, "0", "0", "0", "0"],
    ["move", "bad-handle", "1", "1"],
    ["erase", "DEADBEEF"],
    ["text", line, "oops"],
    ["near", "0", "0", "-1"],
    ["svg", "missing"],
  ])
    run(input, args, true);
}

// Visit paper first, then model, then a second layout, and come back
// to both earlier spaces. The plan's definitions follow first space use,
// but writers allocate model entities before the paper entities.
async function checkBatches(format, encode, decode, rewrite) {
  const source = createDrawing({ units: "ft" });
  source.line([0, 0], [10, 0]);
  source.layout("Cover", { paper: "ANSI A" }, () => source.line([0, 0], [8, 0]));
  source.layout("Plan", { paper: "A3" }, () => source.line([0, 0], [200, 0]));
  const input = Buffer.from(encode(source.build()));
  const read = await decode(input, { geometry: true });
  const handle = read.model.entities[0].handle;
  const args = [handle, "plan", "cover"];

  const edit = editDrawing({ file: "-", name: "revision", sha256: read.sha256 }, (e) => {
    e.layout("plan", (d) =>
      d.layer("Review", { color: 3 }, () => d.line([1, 1], [2, 1], { id: "sheet-line" })),
    );
    e.model((d) => d.layer("Review", { color: 3 }, () => d.circle([6, 9], 0.5, { id: "ring" })));
    e.move([handle], { by: [1, 2] });
    e.layout("cover", (d) => d.layer("Detail", { color: 5 }, () => d.circle([3, 4], 0.5)));
    e.model((d) => d.layer("review", () => d.line([5, 9], [7, 9])));
    e.layout("PLAN", (d) =>
      d.layer("Notes", { color: 2 }, () => d.text([1, 1.5], "Checked", { height: 0.125 })),
    );
    e.model((d) => d.line([2, 3], [4, 5]));
  }).build(read);

  const plan = JSON.parse(run(input, ["batch-plan", ...args]));
  assert.deepEqual(plan, json(edit), format + " multi-batch plan");
  assert.deepEqual(Object.keys(plan.additions.layouts), ["Plan", "Cover"]);
  assert.deepEqual(
    plan.additions.definitions.layers.map((l) => l.name),
    ["Review", "Notes", "Detail"],
  );
  const expected = editPreview(read, edit);

  const preview = JSON.parse(
    JSON.stringify(expected, (_, v) => (v instanceof Set || v instanceof Map ? [...v] : v)),
  );

  assert.deepEqual(
    JSON.parse(run(input, ["batch-preview", ...args])),
    preview,
    format + " multi-batch preview",
  );
  const output = run(input, ["batches", ...args]);
  compare(output, rewrite(input, edit, read), format + " multi-batch bytes");
  const after = await decode(output, { geometry: true });
  assert.deepEqual(
    after.model.entities.map((e) => e.kind),
    ["line", "circle", "line", "line"],
  );
  assert.deepEqual(
    after.layouts.find((l) => l.name === "Plan").entities.map((e) => e.kind),
    ["line", "line", "text"],
  );
  run(input, ["batches", handle, "Plan", "Missing"], true);
}

await checkBatches("dxf", toDXF, readDXF, editDXF);

await checkBatches("dwg", toDWG, readDWG, editDWG);

function revisionSheet({
  blank = true,
  up = false,
  layers = { "G-ANNO-REVS": { color: 3 } },
  clouds = [],
} = {}) {
  const d = createDrawing({ units: "in" });

  for (const [name, options] of Object.entries(layers)) d.layer(name, options);
  d.textStyle({ name: "Tags", font: "romans.shx" });
  d.block("REVDELTA", {}, () => {
    d.polyline(
      [
        [-0.15, -0.1],
        [0.15, -0.1],
        [0, 0.16],
      ],
      true,
    );
    d.attribute("REV_NO", [0, -0.05], { value: "", height: 0.1, align: "center" });
  });
  d.block("Title", {}, () => {
    for (const n of [1, 10, 2]) {
      d.attribute("REV" + n, [30, n], { value: "", height: 0.08 });
      d.attribute("REV-DATE" + n, [31, n], { value: "", height: 0.08 });
      d.attribute("DESC" + n, [32, n], { value: "", height: 0.08 });
    }
  });
  d.circle([1, 1], 0.5);
  d.text([1, 2], "NOTE", { height: 0.2 });

  for (const layer of clouds) {
    d.layer(layer, () => {
      d.cloud(
        [
          [4, 4],
          [7, 4],
          [7, 6],
          [4, 6],
        ],
        { arc: 0.5 },
      );
    });
  }

  d.layout("PLAN", { paper: "ARCH D" }, (s) => {
    s.viewport([2, 2], 9, 12, { center: [0, 0], ratio: 2 });
    s.viewport([12, 3], 9, 12, { center: [0, 0], ratio: 2, twist: 30 });
    d.insert("Title", [0, 0], { attributes: { REV1: "1" } });
    const x = [23, 24, 27, 30, 32];
    const y = blank ? [4, 3, 2, 1] : [4, 3, 2];

    for (const v of y) d.line([x[0], v], [x.at(-1), v]);

    for (const u of x) d.line([u, y[0]], [u, y.at(-1)]);

    if (up) y.reverse();
    [
      ["NO.", "DATE", "DESCRIPTION", "BY"],
      ["1", "10/01/26", "PERMIT", "SF"],
    ].forEach((values, j) => {
      values.forEach((value, i) => {
        const at = [x[i] + 0.1, Math.min(y[j], y[j + 1]) + 0.3];

        if (j === 1 && i === 2) d.paragraph(value, { at, height: 0.15, width: 2 });
        else if (i === 3) d.text(at, value, { height: 0.1, style: "Tags", color: 2 });
        else d.text(at, value, { height: 0.1 });
      });
    });
  });

  return d.build();
}

for (const [options, encode, decode] of [
  [{}, toDXF, readDXF],
  [{ blank: false }, toDXF, readDXF],
  [{}, toDWG, readDWG],
  [{ up: true }, toDXF, readDXF],
  [{ up: true, blank: false }, toDXF, readDXF],
]) {
  const input = Buffer.from(encode(revisionSheet(options)));
  const read = await decode(input, { geometry: true });
  const source = { file: "-", name: "revision", sha256: read.sha256 };
  const circle = read.model.entities[0].handle;
  const title = read.layouts[0].entities.find((e) => e.kind === "insert").handle;
  const revision = { number: "2", date: "12/01/26", description: "MEP", by: "AB" };
  const command = ["revision", revision.number, revision.date, revision.description, revision.by];

  const grid = {
    window: [
      [22.9, 0.9],
      [32.1, 4.1],
    ],
    layout: "PLAN",
  };

  const where = [grid.layout, ...grid.window.flat().map(String)];
  const table = readSchedule(read, grid);

  const lines = [
    [table.columns, table.rows],
    ...table.cells.map((c) => [c.row, c.column, c.rows, c.columns, c.text, c.handles]),
  ];

  const view = run(input, ["schedule", ...where])
    .toString()
    .trimEnd()
    .split("\n")
    .map((line) => line.split("\t").map((cell) => JSON.parse(cell)));

  assert.deepEqual(view, lines);

  const same = (args, draw) => {
    const expected = editDrawing(source, draw).build(read);
    assert.deepEqual(json(JSON.parse(run(input, args))), json(expected), args.join(" "));
  };

  const mark = (args, draw) => same([...command, ...args], (e) => draw(e.revision(revision), e));

  for (const layer of ["G-ANNO-NEW", "g-anno-revs"]) {
    same([...command, "layer", layer, "cloud", "-", circle], (e) => {
      e.revision({ ...revision, layer });
      e.cloud([circle], { model: true });
    });
  }

  mark(["layout", "plan"], (r) => r.row({ layout: "plan" }));
  mark(["title", title], (r) => r.row({ titleBlock: title }));
  mark(["grid", ...where], (r) => r.row({ grid }));
  mark(
    [
      "circle",
      "plan",
      "6",
      "6",
      "1",
      "grid",
      ...where,
      "cloud",
      "-",
      circle,
      "circle",
      "PLAN",
      "9",
      "6",
      "1",
      "circle",
      "-",
      "4",
      "4",
      "1",
    ],
    (r, e) => {
      e.layout("plan", (d) => d.circle([6, 6], 1));
      r.row({ grid });
      r.cloud([circle], { model: true });
      e.layout("PLAN", (d) => d.circle([9, 6], 1));
      e.model((d) => d.circle([4, 4], 1));
    },
  );
  mark(["window", "-", "6", "6", "9", "8", "delta", "-", "2", "5"], (r) => {
    r.cloud(
      {
        window: [
          [6, 6],
          [9, 8],
        ],
      },
      { model: true },
    );
    r.delta([2, 5], { model: true });
  });

  for (const space of ["PLAN", "-"]) {
    mark(["mark", space, circle, "move", circle, "0.5", "0"], (r, e) => {
      const cloud = r.cloud([circle], space === "-" ? { model: true } : { layout: space });
      r.delta({ cloud });
      e.move([circle], { by: [0.5, 0] });
    });
  }

  const cells = Object.values(revision);

  for (const edge of ["before", "after"]) {
    same(["row", ...where, edge, "1", ...cells], (e) => e.row(grid, { [edge]: 1, cells }));
  }

  same(["row", ...where, "revise", "1", "-", "-", "TEXT", "-"], (e) =>
    e.row(grid, [], { revise: [{ row: 1, cells: [undefined, undefined, "TEXT", undefined] }] }),
  );

  const missing = ["Missing", ...where.slice(1)];

  const flat = [
    [0, 0],
    [0, 1],
  ];

  for (const [args, draw] of [
    [
      ["title", title, "layout", "PLAN"],
      (r) => (r.row({ titleBlock: title }), r.row({ layout: "PLAN" })),
    ],
    [["title", circle], (r) => r.row({ titleBlock: circle })],
    [["layout", "Missing"], (r) => r.row({ layout: "Missing" })],
    [["grid", ...where, "grid", ...where], (r) => (r.row({ grid }), r.row({ grid }))],
    [["grid", ...missing], (r) => r.row({ grid: { ...grid, layout: "Missing" } })],
    [["window", "-", "0", "0", "0", "1"], (r) => r.cloud({ window: flat }, { model: true })],
    [["cloud", "-", "DEADBEEF"], (r) => r.cloud(["DEADBEEF"], { model: true })],
    [["cloud", "-", title], (r) => r.cloud([title], { model: true })],
    [["cloud", "Missing", circle], (r) => r.cloud([circle], { layout: "Missing" })],
    [["delta", "Missing", "0", "0"], (r) => r.delta([0, 0], { layout: "Missing" })],
  ])
    refuses(input, [...command, ...args], () =>
      editDrawing(source, (e) => draw(e.revision(revision))).build(read),
    );

  // The two word this one differently.
  run(input, ["row", ...where, "after", "1", "too few"], true);
  refuses(input, ["schedule", ...missing], () =>
    readSchedule(read, { ...grid, layout: "Missing" }),
  );
}

// Which layer a cloud or a delta goes on when the edit names none.
for (const [accepted, names, clouds] of [
  [true, ["REV-1", "REV-2"]],
  [true, ["CLOUD"], ["CLOUD"]],
  [false, []],
  [false, ["SHRUB-REV", "CLOUD"]],
  [false, ["REV", "A-REV"]],
  [false, ["REV-1", "REV-3"]],
  [false, ["REV", "A-REV"], ["REV", "A-REV"]],
  [false, ["CLOUD-A", "CLOUD-B"], ["CLOUD-A", "CLOUD-B"]],
  [false, ["CLOUD", "G-ANNO-REVS"], ["CLOUD"]],
  [false, ["REV-OFF"]],
]) {
  const layers = Object.fromEntries(names.map((n) => [n, { frozen: n === "REV-OFF" }]));
  const input = Buffer.from(toDXF(revisionSheet({ layers, clouds })));
  const read = await readDXF(input, { geometry: true });
  const source = { file: "-", name: "revision", sha256: read.sha256 };
  const circle = read.model.entities[0].handle;
  const revision = { number: "2", date: "", description: "", by: "" };

  for (const [args, draw] of [
    [["cloud", "-", circle], (r) => r.cloud([circle], { model: true })],
    [["delta", "-", "0", "0"], (r) => r.delta([0, 0], { model: true })],
  ]) {
    const command = ["revision", "2", "", "", "", ...args];
    const build = () => editDrawing(source, (e) => draw(e.revision(revision))).build(read);

    if (accepted) assert.deepEqual(json(JSON.parse(run(input, command))), json(build()));
    else refuses(input, command, build);
  }
}

const fixture = resolve(import.meta.dirname, "../test/workshop.dwg");
const bytes = readFileSync(fixture);
const workshop = await readDWG(bytes, { geometry: true });

checkRead(bytes, workshop, "workshop");

compare(run(undefined, ["list"], false, fixture), rows(workshop.model.entities), "file input");

const host = createDrawing({ units: "in" });

host.xref("Base", "base.dwg");

host.insert("Base", [0, 0]);

host.layout("Sheet", { paper: "ARCH D" }, (s) =>
  s.viewport([1, 1], 30, 20, { center: [0, 0], ratio: 0.01 }),
);

const hostBytes = Buffer.from(toDXF(host.build()));
const hostRead = await readDXF(hostBytes, { geometry: true });
const sheet = sheetShows(hostRead, "Sheet", { xrefs: { Base: workshop } });

assert.ok(sheet.entities.length > 0);

compare(
  run(hostBytes, ["sheet", "Sheet", "Base", fixture]),
  rows(sheet.entities),
  "explicit sheet reference",
);

const repath = editDrawing({ file: "-", name: "revision", sha256: hostRead.sha256 }, (e) =>
  e.xref("Base", { path: "moved.dwg" }),
).build(hostRead);

compare(
  run(hostBytes, ["xref", "Base", "moved.dwg"]),
  editDXF(hostBytes, repath, hostRead),
  "xref path",
);

run(Buffer.alloc(0), ["json"], true);

run(Buffer.from("AC1032"), ["json"], true);

await checkGeometry(run);

console.log(checks + " public reader SDK checks passed");
