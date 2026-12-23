// Compare each worker helper and the full sequence, including ordered
// selections, identity of dimensions, and suppression of old warnings.
import assert from "node:assert/strict";
import * as library from "../src/index.ts";
import * as worker from "../cli/src/worker/edit-checks.ts";
import { readDXFNow } from "../src/read/dxf.ts";
import { readDWGBytes } from "../src/read/dwg/reader.ts";
import { cliEditChecksAPI } from "./cli-edit-checks.mjs";
import { importedAPI } from "./imported.mjs";
import { requestBytes } from "./response.mjs";

function refuse() {
  assert.fail("Unexpected edit check fallback");
}

function stored(call, read, edit, shown, options) {
  const docs = [
    read,
    { edited: shown.edited, moved: [...shown.moved], added: [...shown.added] },
    { ...options, edit },
  ].map((item) => Buffer.from(JSON.stringify(item)));

  const header = Buffer.alloc(12);
  header.writeUInt32LE(10, 0);
  header.writeUInt32LE(docs[0].length, 4);
  header.writeUInt32LE(docs[1].length, 8);

  const bytes = requestBytes(
    call,
    "tsdraft_cli_edit_checks",
    Buffer.concat([header, ...docs]),
    64,
    64 << 20,
  );

  if (bytes) return JSON.parse(new TextDecoder().decode(bytes)).value;
}

export function checkCliEditCase(call, read, edit, options = {}) {
  const api = cliEditChecksAPI(call);
  const shown = library.editPreview(read, edit);
  const after = shown.edited;

  function check(name, ...args) {
    const actual = api[name](...args, refuse);
    const expected = worker[name](...args);
    assert.deepStrictEqual(actual, expected, name);

    if (expected instanceof Set || expected instanceof Map)
      assert.deepStrictEqual([...actual], [...expected], name + " order");

    return expected;
  }

  const old = check("dimensionsByHandle", read);
  const current = check("dimensionsByHandle", after);
  const dimensions = api.dimensionsByHandle(after, refuse);
  const judged = new Set();

  for (const [handle, entity] of current) {
    assert.equal(dimensions.get(handle), entity);
    const before = old.get(handle);
    const now = check("measuredOf", entity);

    if (!before || JSON.stringify(now) !== JSON.stringify(check("measuredOf", before)))
      judged.add(handle);
  }

  const warnings = check("editDimensionWarnings", library, after, judged, options);

  const placed = check(
    "placedOnly",
    read,
    after,
    new Set([...shown.moved, ...check("changedInPlace", read, after)]),
  );

  const drawn = new Set([...shown.added, ...check("ofChangedBlocks", library, read, after)]);
  const touched = new Set([...drawn, ...check("attributesOnly", read, after, placed)]);
  const scale = check("scaleOf", edit, read);
  const text = { ...options, scale, units: edit.units };
  const key = (w) => [w.rule, w.handle, w.otherHandle, w.message].join("\n");
  const previous = new Set(check("editTextWarnings", library, read, touched, drawn, text).map(key));

  const next = check("editTextWarnings", library, after, touched, drawn, {
    ...text,
    added: shown.added,
  });

  for (const w of next)
    if (w.rule === "text-check-capped" || !previous.has(key(w))) warnings.push(w);
  assert.deepStrictEqual(
    api.previewChecks(library, read, edit, shown, options, refuse),
    warnings,
    "previewChecks",
  );
  assert.deepStrictEqual(stored(call, read, edit, shown, options), warnings, "stored edit checks");

  return warnings;
}

function cases(call, read, file) {
  const [insert, dim, old] = read.model.entities.map((e) => e.handle);
  const member = read.blocks.find((b) => b.name === "TAG").entities[0].handle;
  const source = { file, sha256: read.sha256, name: "R1", ratio: 1 };
  const move = (handle, by) => ({ kind: "move", handles: [handle], transform: { by } });
  const change = (handle, changes) => ({ kind: "change", handle, changes });

  const check = (...statements) =>
    checkCliEditCase(call, read, { ...source, format: 0, statements });

  assert.deepStrictEqual(check(change(old, { color: 2 })), []);
  check(change(insert, { attributes: { NO: "NEW" } }));
  check(move(member, [0, 2]));
  const moved = check(move(dim, [3, 3]), move(old, [0, 10]));
  assert.ok(moved.some((w) => w.point && w.handle === dim));
  assert.ok(moved.some((w) => w.rule === "text-overlaps-text"));

  const edit = library
    .editDrawing(source, (e) => {
      e.model((d) => {
        d.text([1, 1], "ADDED", { height: 0.1 });
        d.linearDimension([3, 10], [8, 10], [3, 11], { style: "D" });
        d.leader("MARK", { style: "L", at: [20, 20], to: [40, 40], target: old });
      });
    })
    .build(read);

  const added = checkCliEditCase(call, read, edit, { drawNoPlot: true });
  assert.ok(added.some((w) => w.rule === "leader-tip-off-target"));
  assert.ok(added.some((w) => w.rule === "text-overlaps-text"));
}

function heldCodes(call) {
  const d = library.createDrawing({ units: "ft" });
  d.paragraph("FIRM", { at: [0, 0], height: 1, width: 20 });
  d.paragraph("PLAIN", { at: [0, 10], height: 1, width: 20 });
  const file = library.toDXF(d.build());

  for (const [held, text, rule] of [
    ["{\\fFirm Serif|b0;FIRM}", "{\\fFirm Serif|b0;NEW NOTE}", "edit-font"],
    ["{\\fC:/Firm/romans.shx|b1;FIRM}", "{\\fC:/Firm/romans.shx|b1;X}", "edit-font"],
    ["\\pxi-3,l3,tr3;- FIRST\\P- SECOND", "\\pxi-3,l3,tr3;- ONE\\P- TWO", "edit-paragraph-code"],
  ]) {
    const read = readDXFNow(file.replace("FIRM", held), { geometry: true });
    const handle = read.model.entities[rule === "edit-font" ? 1 : 0].handle;

    const edit = {
      format: 0,
      file: "firm.dxf",
      sha256: read.sha256,
      name: "R1",
      statements: [{ kind: "change", handle, changes: { text } }],
    };

    assert.deepStrictEqual(
      library.lintEdit(edit, read).map((w) => [w.severity, w.rule]),
      [["warning", rule]],
    );
    checkCliEditCase(call, read, edit);
    // SVG still uses its normal fallback for unsupported authoring codes.
    const renderer = importedAPI(call, library);

    for (const source of [read, library.editPreview(read, edit).edited])
      assert.equal(renderer.svgReadJSON(JSON.stringify(source)), library.toSVG(source));
  }
}

function leaderCopy(call) {
  const d = library.createDrawing({ units: "in" });
  d.textStyle({ name: "UPTEXT", font: "Arial", widthFactor: 1.5, obliqueAngle: 12 });
  d.leaderStyle({ name: "NOTES", textHeight: 4, arrowSize: 3.2, landing: 4, gap: 2 });
  d.leader(["APPLIANCE", "GRILL"], { style: "NOTES", at: [-26, 66], to: [0, 55] });
  d.leader("TILE BACKSPLASH", { style: "NOTES", at: [-26, 44], to: [0, 30] });
  d.leaderStyle({
    name: "VERT",
    textStyle: "UPTEXT",
    textHeight: 2,
    arrowSize: 1,
    landing: 0,
    gap: 1,
    direction: "vertical",
  });
  d.leader("SEE FLOOR DETAIL", {
    width: 12,
    style: "VERT",
    at: [40, 16],
    to: [40, 10],
    side: "above",
  });
  d.leader("BELOW", { style: "VERT", at: [50, 6], to: [50, 12], side: "below" });
  const read = readDXFNow(library.toDXF(d.build()), { geometry: true });
  const transform = { by: [1, -2], about: [3.25, -7.5], rotate: 37.5, scale: 1.25 };

  const edit = {
    format: 0,
    file: "label.dxf",
    sha256: read.sha256,
    name: "R1",
    statements: [
      { kind: "copy", handles: [0, 2, 3].map((i) => read.model.entities[i].handle), transform },
    ],
  };

  const warnings = checkCliEditCase(call, read, edit);
  assert.ok(warnings.some((w) => w.rule === "text-overlaps-text"));
  const renderer = importedAPI(call, library);

  for (const source of [read, library.editPreview(read, edit).edited])
    assert.equal(renderer.importedSVG(source), library.toSVG(source));
}

export function checkCliEditChecks(call) {
  heldCodes(call);
  leaderCopy(call);
  const d = library.createDrawing({ units: "in" });
  d.dimensionStyle({
    name: "D",
    textHeight: 0.1,
    arrowSize: 0.1,
    extensionOffset: 0,
    extensionBeyond: 0,
    textGap: 0,
    precision: 0,
  });
  d.leaderStyle({ name: "L", textHeight: 0.15, arrowSize: 0.1, landing: 0.3, gap: 0.06 });
  d.block("TAG", {}, () => {
    d.text([3, 1], "LABEL", { height: 0.2 });
    d.attribute("NO", [0, 0], { value: "A", height: 0.2 });
  });
  d.insert("TAG", [5, 5], { attributes: { NO: "7" } });
  d.linearDimension([0, 0], [10, 0], [0, 2], { style: "D" });
  d.text([1, 1], "OLD", { height: 0.5 });
  d.text([1, 11], "EXISTING", { height: 0.5 });
  d.layout("Sheet", { paper: "ANSI A" }, () => {
    d.insert("TAG", [1, 1]);
    d.linearDimension([3, 1], [8, 1], [3, 2], { style: "D" });
  });
  const model = d.build();
  cases(call, readDXFNow(library.toDXF(model), { geometry: true }), "check.dxf");
  cases(call, readDWGBytes(library.toDWG(model), { geometry: true }).read, "check.dwg");
  const api = cliEditChecksAPI(call);

  for (const insunits of [0, 1, 2, 3, 4, 5, 6, 7]) {
    for (const edit of [{}, { ratio: 0 }, { ratio: 48 }, { ratio: 2, units: "ft" }]) {
      const read = { header: { insunits } };
      assert.deepStrictEqual(api.scaleOf(edit, read, refuse), worker.scaleOf(edit, read));
    }
  }

  for (const kind of [
    "angular-dimension",
    "ordinate-dimension",
    "arc-length-dimension",
    "radial-dimension",
    "line",
  ]) {
    const entity = {
      kind,
      center: [3, 4],
      from: [0, 1],
      first: [
        [0, 0],
        [1, 1],
      ],
      feature: [5, 6],
    };

    const expected = worker.measuredOf(entity);
    const actual = api.measuredOf(entity, refuse);
    assert.deepStrictEqual(actual, expected);

    for (const [i, value] of expected.entries()) assert.equal(actual[i], value);
  }

  const initial = { kind: "text", handle: "1", layer: "0" };
  const before = { model: { entities: [initial] }, layouts: [] };
  const after = { model: { entities: [{ ...initial, rotation: undefined }] }, layouts: [] };
  const handles = new Set(["1"]);
  assert.deepStrictEqual(api.placedOnly(before, after, handles, worker.placedOnly), handles);

  let touched = false;

  const unsafe = {
    get model() {
      touched = true;

      return {};
    },
  };

  assert.equal(
    api.changedInPlace(unsafe, {}, (a) => a),
    unsafe,
  );
  assert.equal(
    api.measuredOf(unsafe, (a) => a),
    unsafe,
  );
  assert.equal(touched, false);
}
