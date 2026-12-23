import assert from "node:assert/strict";
import * as core from "../src/index.ts";
import { fieldsMove, SPENT_FIELD } from "../cli/src/fields-preview.ts";
import { sheetPreview } from "../cli/src/sheet-preview.ts";
import { sheetPreviewAPI } from "./sheet-preview.mjs";

function decline() {
  assert.fail("Expected a sheet preview decision in Blood");
}

function notes(approximate = {}) {
  return { notes: { approximate } };
}

function files(entities = []) {
  return { model: { entities }, blocks: [], layouts: [], xrefs: [] };
}

function update({ moved = [], erased = [], added = [], drawn = files([{}]) } = {}) {
  return { moved: new Set(moved), erased: new Set(erased), added: new Set(added), drawn };
}

function picture(svg, pieces, approximate) {
  return { ...notes(approximate), svg, pieces };
}

function placement(handles, viewport = undefined, xref = "PLAN", handle = "I") {
  const run = { xref, fragments: handles.map((h) => ({ handle: h })) };

  return { kind: "fragments", space: "model", viewport, fragments: [{ handle, run }] };
}

export async function checkSheetPreview(call) {
  const replies = { Fields: 0, Plan: 0, Start: 0, Compare: 0 };
  const decoder = new TextDecoder();
  let retries = 0;

  const api = sheetPreviewAPI((symbol, input, ...args) => {
    assert.equal(symbol, "tsdraft_sheet_preview");
    const wire = decoder.decode(input);
    assert(!wire.includes("unused geometry"));
    const [op] = Object.keys(JSON.parse(wire));
    const bytes = call(symbol, input, ...args);
    assert.ok(bytes?.length, op);

    if (bytes.length === 4) retries++;
    else replies[op]++;

    return bytes;
  });

  function moved(before, read, after) {
    const count = replies.Fields;
    assert.equal(api.fieldsMove(before, read, after, decline), fieldsMove(before, read, after));
    assert.equal(replies.Fields, count + 1);
  }

  const text = { kind: "mtext", fieldText: { template: "unused geometry" } };
  const copy = { ...text };
  const other = { ...text, fieldText: { ...text.fieldText } };
  const initial = { ...files([text]), blocks: [{ entities: [copy] }], layouts: [{}] };
  const exhausted = Object.defineProperty({}, SPENT_FIELD, { value: 0 });
  moved(notes(), initial, initial);
  moved(notes(exhausted), initial, initial);
  moved(notes(exhausted), initial, files());
  moved(notes(Object.create(exhausted)), initial, files());
  moved(notes(), initial, { ...files(), layouts: [{ entities: [copy, text] }] });
  moved(notes(), initial, files([text, text, copy]));
  moved(notes(), initial, files([other]));
  moved(
    notes(),
    initial,
    files([
      { kind: "text", fieldText: {} },
      { kind: "mtext", fieldText: null },
    ]),
  );

  const insert = { kind: "insert", block: "PLAN", handle: "I" };
  const clip = { kind: "polyline", handle: "C", points: "unused geometry" };
  const model = files([text, insert]);

  const host = {
    ...model,
    xrefs: [{ name: "pLAN" }],
    layouts: [
      { viewports: [{ clipBy: "C" }, {}], entities: [text, clip, insert] },
      { viewports: [] },
    ],
  };

  const given = { read: files(), images: { opaque: new Uint8Array([1, 2, 3]) } };
  const options = { xrefs: { PLAN: given, OTHER: files() }, file: "plans.dwg" };

  function preview(library, read = host, config = options, names = ["PLAN"]) {
    const count = replies.Plan;
    const redrawing = api.sheetPreview(library, read, config, names, decline);
    assert.equal(replies.Plan, count + 1);

    return redrawing;
  }

  for (const [read, config, names] of [
    [host, options, []],
    [host, options, ["PLAN", "OTHER"]],
    [host, {}, ["PLAN"]],
    [host, options, ["OTHER"]],
    [host, { xrefs: { PLAN: given, OTHER: host } }],
    [{ ...host, blocks: [{ entities: [insert] }] }],
    [{ ...host, model: {}, layouts: [] }],
    ...[{ handle: undefined }, { array: {} }, { block: "plan" }].map((patch) => [
      { ...host, model: { entities: [{ ...insert, ...patch }] } },
    ]),
  ]) {
    const actual = preview(core, read, config, names);
    assert.equal(actual, sheetPreview(core, read, config ?? options, names ?? ["PLAN"]));
    assert.equal(actual, undefined);
  }

  const changed = update({ moved: ["B"] });
  const removal = update({ erased: ["A"], drawn: files() });
  const addition = update({ added: ["D"] });

  // Compare both callback sequences, including the exact reduced host,
  // xref assets and the absence of 'drawn' for an erasure.
  function exercise(make, before, part, change) {
    const calls = [];

    const tools = {
      layerKey: core.layerKey,
      readPicture(sheet, config) {
        if (sheet === host) {
          assert.equal(config.xrefs, options.xrefs);
          calls.push(["before", config.layout]);

          return before;
        }

        assert.equal(sheet.model.entities[0], insert);
        assert.equal(sheet.layouts[0].entities[0], clip);
        assert.equal(config.xrefs.PLAN.images, given.images);
        assert.equal(config.xrefs.PLAN.read, change.drawn);
        calls.push(["part", sheet, config]);

        return part;
      },
      editedPicture(kept, patch) {
        assert.equal(kept, before);
        assert.equal(patch.changed, change.moved);
        assert.equal(patch.erased, change.erased);
        assert.equal(Object.hasOwn(patch, "drawn"), Boolean(change.drawn.model.entities.length));
        calls.push(["edit", patch]);

        return "joined";
      },
    };

    const redraw = make(tools, host, options, ["PLAN"]);
    const shown = [redraw("A"), redraw("A", change), redraw("B", change), redraw("A")];

    return { shown, calls };
  }

  const held = placement(["A", "B"]);
  const fresh = placement(["B"]);

  for (const [old, next, change, approximate] of [
    [[held], [fresh], changed],
    [[held], [placement(["D"])], addition],
    [[held], [], removal],
    [[held], [fresh], update()],
    [[held], [fresh], changed, exhausted],
    [[placement(["A"])], [], removal],
    [[placement(["A", undefined])], [], removal],
    [[placement([])], [], removal],
    [[placement(["A"])], [fresh], changed],
    [[held], [placement(["B"], 0)], changed],
    [[held], [placement(["B"], undefined, "PLAN", "J")], changed],
    [[held, placement(["A"])], [fresh], changed],
    [[placement(["A"]), held], [fresh], changed],
    [[held], [placement(["B"], 1, "OTHER"), fresh], changed],
    [[placement(["a"])], [placement(["A"])], update({ moved: ["A"] })],
    [[held], [placement([])], update({ moved: ["B"], erased: ["A"] })],
  ]) {
    const before = picture("original", ["unused geometry", { kind: "defs" }, ...old], approximate);
    const part = picture("again", next);
    const count = replies.Start;
    assert.deepEqual(
      exercise(preview, before, part, change),
      exercise(sheetPreview, before, part, change),
    );
    assert.equal(replies.Start, count + 4);
  }

  assert.ok(replies.Compare > 0);

  // A refusal after the partial render must not replay a renderer's
  // callbacks or discard the original picture already cached by layout.
  const refuseComparison = sheetPreviewAPI((symbol, input, ...args) =>
    Object.hasOwn(JSON.parse(decoder.decode(input)), "Compare")
      ? undefined
      : call(symbol, input, ...args),
  );

  const delegated = (...args) => refuseComparison.sheetPreview(...args, sheetPreview);
  const original = picture("original", [held]);
  const part = picture("again", [fresh]);
  assert.deepEqual(
    exercise(delegated, original, part, changed),
    exercise(sheetPreview, original, part, changed),
  );

  const large = {
    ...host,
    model: { entities: Array.from({ length: 1600 }, (_, i) => ({ ...insert, handle: String(i) })) },
  };

  assert.ok(preview(core, large));
  assert.ok(retries > 0);

  for (const error of [new RangeError("drawing limit"), new Error("reader")]) {
    const fail = preview({
      layerKey: core.layerKey,
      readPicture() {
        throw error;
      },
    });

    if (error instanceof RangeError) assert.equal(fail("A"), undefined);
    else
      assert.throws(
        () => fail("A"),
        (e) => e === error,
      );
  }

  await checkFiles(preview);

  const fallback = sheetPreviewAPI(() => undefined);
  assert.equal(fallback.fieldsMove(notes(), initial, files([other]), fieldsMove), true);
  assert.equal(fallback.sheetPreview(core, host, {}, ["PLAN"], sheetPreview), undefined);
}

async function checkFiles(preview) {
  const drawing = core.createDrawing({ units: "ft" });
  drawing.layer("NOTES", { color: 3 }, () => {
    drawing.text([5, 10], "NORTH", { height: 2 });
    drawing.text([25, 10], "EAST", { height: 2 });
    drawing.text([205, 10], "SOUTH", { height: 2 });
    drawing.line([0, 0], [280, 0]);
  });
  const model = drawing.build();
  const sheets = core.createDrawing({ units: "ft" });
  sheets.xref("PLAN", "plan.dwg", { attach: true });
  sheets.insert("PLAN", [0, 0]);
  sheets.line([0, 0], [500, 0]);
  sheets.layout("Windows", { paper: "ARCH D" }, (l) => {
    sheets.text([1, 1], "SHEET", { height: 0.2 });
    l.viewport([2, 2], 10, 8, { center: [40, 20], ratio: 120 });
    l.viewport([15, 2], 10, 8, { center: [240, 20], ratio: 120 });
  });
  sheets.layout("Repeated", { paper: "ARCH D" }, () => {
    sheets.insert("PLAN", [1, 1], { scale: 0.05 });
    sheets.insert("PLAN", [1, 11], { scale: 0.05 });
  });
  const drawingSet = sheets.build();

  for (const load of [
    (d) => core.readDXF(core.toDXF(d), { geometry: true }),
    (d) => core.readDWG(core.toDWG(d), { geometry: true }),
  ]) {
    const source = await load(model);
    const host = await load(drawingSet);
    const [first, second, far] = source.model.entities.map((e) => e.handle);

    const edit = (draw) => {
      const e = core.editDrawing({ file: "plan.dwg", name: "plan", sha256: source.sha256 }, draw);

      return core.editPreview(source, e.build(source));
    };

    const changes = [
      edit((e) => e.erase(first)),
      edit((e) => e.move([second], { by: [0, 4] })),
      edit((e) => e.model((m) => m.layer("NOTES", () => m.text([5, 20], "NEW", { height: 2 })))),
      edit((e) => e.move([far], { by: [-200, 0] })),
      undefined,
    ];

    for (const given of [source, { read: source }]) {
      const options = { xrefs: { PLAN: given } };
      const actual = preview(core, host, options, ["PLAN"]);
      const expected = sheetPreview(core, host, options, ["PLAN"]);

      for (const layout of ["Windows", "Repeated"]) {
        for (const change of changes) {
          const svg = actual(layout, change);
          assert.equal(svg, expected(layout, change));

          if (svg !== undefined)
            assert.equal(
              svg,
              core.readPicture(host, { layout, xrefs: { PLAN: change?.edited ?? source } }).svg,
            );
        }
      }
    }
  }
}
