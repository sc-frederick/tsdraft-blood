// Exercise the actual live adapter. A successful JS fallback would mask a
// missing native implementation and must fail these comparisons.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  checkDrawingRead,
  createDrawing,
  EditError,
  editDrawing,
  editDXF,
  lintEdit,
  readDXF,
  readTextFont,
  toDXF,
  withTextFonts,
} from "../src/index.ts";
import { fileOutsideText } from "../src/dimensions.ts";
import { adler32 } from "../src/raster.ts";
import { screened, packedTable } from "../test/plot-table.ts";
import { drawingBytes, editPathBytes, plainBytes } from "./dwg-snapshot.mjs";
import { dxfEdits } from "./edit-dxf.mjs";
import { readOperations } from "./read-operations.mjs";

export async function checkLintEditOptions(call) {
  let count = 0;

  const native = readOperations(
    (name, input, size) => {
      const result = call(name, input, size);

      if (name === "tsdraft_output" && result?.length && result.length !== 4) count++;

      return result;
    },
    { checkDrawingRead, lintEdit: () => assert.fail("unexpected lint fallback") },
  );

  const d = createDrawing({ units: "in" });
  d.textStyle({ name: "FIRM", font: "romans.shx" });
  d.text([10, 5], "OLD", { height: 1, style: "FIRM", align: "center" });
  d.layer("STAMP", { color: 2 });
  d.layout("Plan", { paper: "ARCH D", plotStyle: "Grayscale.ctb" }, (page) => {
    page.viewport([1, 1], 4, 4, { center: [0, 0], ratio: 12 });
    page.viewport([6, 1], 4, 4, { center: [0, 0], ratio: 12 });
  });

  const read = await readDXF(toDXF(d.build()).replace("romans.shx", "firm.shx"), {
    geometry: true,
  });

  const plan = (draw) =>
    editDrawing({ file: "plan.dxf", sha256: read.sha256, name: "R1" }, draw).build(read);

  const handle = read.model.entities[0].handle;
  const change = plan((e) => e.change(handle, { text: "LONGER" }));

  function check(edit, options, original = read) {
    const before = count;
    const expected = lintEdit(edit, original, options);
    const result = native.lintEdit(edit, original, options);
    assert.equal(count, before + 1);
    assert.deepEqual(result, expected);
    assert.equal(JSON.stringify(result), JSON.stringify(expected));

    return result;
  }

  assert.deepEqual(check(change, { format: "dxf" }), []);
  assert.ok(check(change, { format: "dwg" })[0].call);
  assert.deepEqual(check(change, { format: "dxf" }, { ...read, fileFormat: "dwg" }), []);

  const base = createDrawing({ units: "in" });
  base.xref("BASE", "before.dwg");
  base.insert("BASE", [1, 1]);
  const xrefFile = new TextEncoder().encode(toDXF(base.build()));
  const host = await readDXF(xrefFile, { geometry: true });

  const edits = dxfEdits(call);

  for (const path of [
    "real.dwg",
    "site\ufffd.dwg",
    "site\\ud800.dwg",
    "site\\udc00.dwg",
    "site😊.dwg",
    "site\ud800.dwg",
    "site\udc00.dwg",
    "site\ud800.dxf",
    "site*\udc00.dwg",
    "site\u0001\ud800.dwg",
    "site\udc00\\M+10041.dwg",
  ]) {
    const step = { kind: "xref", name: "BASE", changes: { path } };
    const edit = { ...change, sha256: host.sha256, statements: [step] };
    const reports = check(edit, undefined, host);
    check(edit, { most: 0 }, host);
    const ordinary = plainBytes(edit);
    assert.deepEqual(drawingBytes(edit), ordinary);

    if (reports.some((r) => r.severity === "error")) {
      assert.throws(() => edits.editDXF(xrefFile, edit, host), EditError);
    } else {
      const copy = edits.editDXF(xrefFile, edit, host);
      assert.deepEqual(copy, editDXF(xrefFile, edit, host));
      assert.equal((await readDXF(copy)).xrefs[0].path, path);
    }

    if (path.isWellFormed()) {
      assert.equal(editPathBytes(edit), undefined);
      assert.equal(new TextDecoder().decode(ordinary), JSON.stringify(edit));
    } else {
      assert.equal(ordinary, undefined);
      const tagged = editPathBytes(edit);
      assert.equal(tagged[0], 0);
      assert.equal(new TextDecoder().decode(tagged.subarray(1)), JSON.stringify(edit));
      assert.equal(editPathBytes({ ...edit, path }), undefined);
      assert.equal(
        editPathBytes({ ...edit, statements: [{ ...step, kind: "change" }] }),
        undefined,
      );
    }
  }

  const conflict = plan((e) => {
    e.erase(handle);
    e.erase(handle);
    e.erase("ABC");
  });

  for (const most of [-1, 0, 0.5, 1, 2, 1001]) check(conflict, { most });

  assert.equal(check({ ...change, format: 9 }, { most: 0 })[0].rule, "edit-limit");
  assert.equal(check({ ...change, format: 9 }, { most: 1 })[0].rule, "edit-malformed");

  const many = {
    ...conflict,
    statements: [
      { kind: "erase", handles: Array.from({ length: 1004 }, (_, i) => (4096 + i).toString(16)) },
    ],
  };

  assert.equal(check(many, { most: 1002 }).length, 1003);

  const additions = plan((e) => {
    e.model((m) =>
      m.layer("STAMP", () => {
        m.line([0, 0], [5, 0], { id: "visible" });
        m.line([80, 0], [81, 0], { id: "elsewhere" });
        m.line([0, 1], [5, 1], { id: "other", color: 1 });
      }),
    );
    e.layout("Plan", (p) => p.layer("STAMP", () => p.line([3, 3], [4, 3], { id: "paper" })));
  });

  for (const maxPlotGray of [-1, 0, 75.5, 204, 224.9, 225, 255, 256]) {
    check(additions, { maxPlotGray });
  }

  check(additions, { most: 0 });
  check(additions, { most: 1 });

  const mixed = plan((e) => {
    e.model((m) =>
      m.layer("STAMP", () => {
        m.block("INK", {}, () => {
          m.line([0, 0], [4, 0], { color: "ByBlock" });
          m.line([0, 1], [4, 1], { color: 1 });
        });
        m.insert("INK", [0, 0], { id: "stamp" });
      }),
    );
  });

  check(mixed, {});
  check(mixed, { maxPlotGray: 0 });

  const frozen = plan((e) => {
    for (const view of read.layouts[0].viewports) e.viewport(view.handle, { freeze: ["STAMP"] });
    e.model((m) => m.layer("STAMP", () => m.line([0, 0], [5, 0], { id: "hidden" })));
  });

  check(frozen, {});
  check({ ...additions, revision: { number: "2" } }, { maxPlotGray: 1, most: 2 });

  const project = (file) => ({ plotStyleTables: { "GRAYSCALE.CTB": file } });
  const bytes = screened(2, 10);
  const padded = Buffer.concat([Buffer.from([1, 2]), bytes, Buffer.from([3])]);

  const trailing = Buffer.concat([bytes, Buffer.from([0, 1])]);
  trailing.writeUInt32LE(trailing.length - 60, 56);
  trailing.writeUInt32LE(adler32(trailing.subarray(60)), 48);
  check(additions, project(trailing));
  check(mixed, project(bytes));
  const tables = {};

  const layouts = Array.from({ length: 17 }, (_, i) => {
    const name = "Project " + i;
    const plotStyleTable = name + ".ctb";
    tables[plotStyleTable] = bytes;
    const view = read.layouts[0].viewports[0];

    return {
      ...read.layouts[0],
      name,
      tab: i + 1,
      plotStyleTable,
      viewports: [{ ...view, handle: (512 + i).toString(16).toUpperCase() }],
    };
  });

  check(
    mixed,
    { plotStyleTables: tables },
    { ...read, header: { ...read.header, handseed: "FFF" }, layouts },
  );

  for (const file of [
    bytes,
    padded.subarray(2, -1),
    Uint8Array.from(bytes),
    screened(2, 20),
    screened(2, 100, -1, 3),
    screened(2, 100, -65536),
    screened(2, 100, -1, 0),
    screened(2, 100, 4294967295),
    screened(2, 101),
    screened(2, 100, 0, 5),
    screened(2, 100, -1, 9),
    packedTable("plot_style{\n1{\nscreen=40\nscreen=50\ncolor_policy=1\n}\n}"),
    packedTable("plot_style{\n1{\nscreen=40\ncolor_policy=1\n}\n1{\n}\n}"),
    packedTable("plot_style{\n1{\nscreen=40\ncolor_policy=1\n}"),
    new Uint8Array(),
    new Uint8Array(1048577),
  ])
    check(additions, project(file));

  for (const index of [0, 48, 52, 56, 60, bytes.length - 1]) {
    const broken = Uint8Array.from(bytes);
    broken[index] ^= 1;
    check(additions, project(broken));
  }

  check(additions, { plotStyleTables: { "grayscale.ctb": bytes, "Grayscale.ctb": bytes } });
  check(
    additions,
    { plotStyleTables: Object.assign(Object.create(null), { "office.ctb": bytes }) },
    {
      ...read,
      layouts: read.layouts.map((l) => ({ ...l, plotStyleTable: "C:\\Firm\\Office.ctb" })),
    },
  );

  // Supplied metrics belong to the original read, including when both
  // reads have identical JSON. Require an actual reply for each one.
  const file = "JetBrainsMono-Regular.ttf";

  const face = readTextFont(
    file,
    readFileSync(new URL(`../cli/assets/fonts/${file}`, import.meta.url)),
  );

  const drawing = createDrawing({ units: "in" });
  drawing.textStyle({ name: "CAPTION", font: "Arial" });
  drawing.layer("NOTES", { color: 7 }, () => drawing.line([0, 0], [20, 0]));

  const leader = {
    textStyle: "CAPTION",
    textHeight: 0.73,
    arrowSize: 0.1,
    gap: 0.2,
    landing: 0.4,
  };

  drawing.leaderStyle({ name: "EXISTING", ...leader });
  drawing.leader("II", { style: "EXISTING", at: [5, 5], to: [0, 0], side: "above", width: 5 });

  const plain = await readDXF(
    toDXF(drawing.build()).replace("arial.ttf", file).replace("Arial", face.family),
    { geometry: true },
  );

  const measured = withTextFonts(plain, [face]);
  const note = plain.model.entities.find((e) => e.kind === "multileader");

  const projectEdit = (draw) =>
    editDrawing({ file: "firm.dxf", name: "rev", sha256: plain.sha256 }, draw).build(measured);

  for (const value of ["IIII", "Ж", "🙂"]) {
    const revision = projectEdit((e) => e.change(note.handle, { text: value }));
    check(revision, undefined, measured);
    check(revision, undefined, plain);
  }

  for (const value of ["Dog", "Ж"]) {
    const labels = projectEdit((e) =>
      e.model((m) => {
        m.leaderStyle({ name: "TAG", ...leader });
        m.layer("NOTES", () => {
          m.text([10, 5], value, { height: 1, align: "center", style: "CAPTION", id: "label" });
          m.leader(value, {
            style: "TAG",
            at: [6, 4],
            to: [1, 0],
            side: "above",
            width: 5,
            id: "arrow",
          });
          m.paragraph(value + "\\NII", {
            at: [10, 0],
            height: 0.73,
            width: 5,
            style: "CAPTION",
            columns: { count: 2, height: 2 },
            id: "columns",
          });
        });
      }),
    );

    assert.equal(check(labels, undefined, measured).length, value === "Dog" ? 0 : 3);
    assert.equal(check(labels, undefined, plain).length, 3);
  }

  // A file-only dimension rule must still decline the whole request.
  // Do not let a supplied face bypass descriptor or Unicode guards.
  const hiddenRule = { name: "FILE" };
  fileOutsideText.add(hiddenRule);

  const unsupported = readOperations(() => assert.fail("unsafe lint input"), {
    checkDrawingRead,
    lintEdit: (edit, source) => [edit, source],
  });

  const measuredEdit = projectEdit((e) => e.change(note.handle, { text: "AB" }));
  const lazy = { ...measured };
  Object.defineProperty(lazy, "layers", { get: () => assert.fail("read accessor") });

  for (const [edit, input] of [
    [measuredEdit, lazy],
    [measuredEdit, { ...measured, dimensionStyles: [hiddenRule] }],
    [measuredEdit, { ...measured, unknown: undefined }],
    [{ ...measuredEdit, name: "\ud800" }, measured],
  ]) {
    const [plan, original] = unsupported.lintEdit(edit, input);
    assert.equal(plan, edit);
    assert.equal(original, input);
  }

  let unsafe;

  const guarded = readOperations(() => assert.fail("unsafe native options"), {
    checkDrawingRead,
    lintEdit: (edit, source, options) => {
      assert.equal(edit, change);
      assert.equal(source, read);
      assert.equal(options, unsafe);

      return [];
    },
  });

  const fail = () => assert.fail("observed option accessor");
  const shadowed = Uint8Array.from(bytes);
  Object.defineProperty(shadowed, "length", { get: fail });

  for (unsafe of [
    {
      get most() {
        return fail();
      },
    },
    {
      plotStyleTables: {
        get name() {
          return fail();
        },
      },
    },
    new Proxy({}, { ownKeys: fail }),
    project(shadowed),
    project(new Uint16Array(4)),
    { most: Infinity },
    { format: "pdf" },
    { extra: 1 },
    { textInk: [] },
  ])
    assert.deepEqual(guarded.lintEdit(change, read, unsafe), []);
  console.log(`Checked ${count} native lint options reports.`);
}
