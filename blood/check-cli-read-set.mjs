import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as library from "../src/index.ts";
import permit, { xrefs } from "../examples/plan-set/set.ts";
import { readSet as reference } from "../cli/src/worker/read-set.ts";
import { readSummary } from "../cli/src/worker/reads.ts";
import { layoutPictures } from "../cli/src/worker/sheet-set.ts";
import { cliReadSetAPI } from "./cli-read-set.mjs";

const symbol = "tsdraft_cli_read_set";
const fontsOf = (svg) => [String(svg.length)];

export async function checkCliReadSet(call) {
  let batches = 0;
  let attempts = 0;
  let retry = false;
  let capacityNeeded;

  const api = cliReadSetAPI((name, input, capacity, optional) => {
    assert.equal(name, symbol);
    assert.equal(optional, true);
    attempts++;

    if (capacityNeeded !== undefined) assert.equal(capacity, capacityNeeded);
    const result = call(name, input, capacity, optional);

    if (retry) assert.equal(result?.length, 4);
    retry = false;
    capacityNeeded = undefined;

    if (result?.length === 4) {
      capacityNeeded = new DataView(result.buffer, result.byteOffset, 4).getUint32(0, true);
    } else if (result) batches++;

    return result;
  });

  function compare(label, read, options, force = false) {
    const before = batches;
    const start = attempts;
    retry = force;
    const expected = reference(library, read, options, fontsOf, 1024);
    const shown = library.pictureDrawing(read, options).drawing;

    const { extents, ...listing } = readSummary(
      library,
      read,
      shown,
      { min: expected.min, max: expected.max },
      0,
    );

    const result = api.readSet(library, read, options, fontsOf, 1024, reference);

    assert.equal(batches, before + 1, label + " must reach Blood");
    assert.equal(attempts, start + (force ? 2 : 1), label + " request count");
    assert.ok(result.listing, label + " must use the whole set");
    assert.deepEqual(result.listing, listing, label + " summary");
    assert.deepEqual({ min: result.min, max: result.max }, extents, label + " extents");
    assert.equal(result.svg, expected.svg, label + " model");
    assert.deepEqual(result.far, expected.far, label + " origin");
    assert.deepEqual(result.sheets, expected.sheets, label + " sheets");

    // A write asks for each sheet by itself, and Blood draws them all at the first.
    const asked = attempts;
    const sheet = api.layoutPictures(library, read, options, layoutPictures);
    assert.equal(attempts, asked, label + " drew before a sheet was asked for");

    for (const { name, svg } of expected.sheets.toReversed())
      assert.equal(sheet(name), svg, label + " sheet " + name);

    assert.equal(batches, before + (expected.sheets.length ? 2 : 1), label + " one set of sheets");
  }

  const d = library.createDrawing({ units: "mm" });
  d.layer("Hidden", { plot: false }, () => d.line([0, 2], [1, 3]));
  d.circle([1, 2], 2);
  d.layout("Plan", { paper: "ISO A4" }, (sheet) =>
    sheet.viewport([12, 10], 155, 110, { center: [1, 2], ratio: 1, twist: 20 }),
  );
  d.layout("Détail", { paper: "ANSI A" }, () => d.line([1, 2], [9, 3]));
  d.layout("空", { paper: "ANSI B" }, () => {});
  const model = d.build();

  const options = {
    xrefs: Object.create(null),
    pageSizes: Object.create(null),
    file: "plan.dxf",
    drawNoPlot: false,
  };

  const read = await library.readDXF(library.toDXF(model), { geometry: true });
  compare("DXF", read, options);
  compare("DWG", await library.readDWG(library.toDWG(model), { geometry: true }), {
    ...options,
    drawNoPlot: true,
    file: "plan.dwg",
  });
  compare(
    "workshop",
    await library.readDWG(readFileSync(new URL("../test/workshop.dwg", import.meta.url)), {
      geometry: true,
    }),
    options,
  );

  // A compact block can place far more linework than fits in the first buffer.
  const dense = library.createDrawing();
  dense.block("Grid", {}, () => {
    for (let i = 0; i < 96; i++) dense.line([0, i], [12, i]);
  });

  for (let i = 0; i < 96; i++) dense.insert("Grid", [15 * i, 0]);
  compare(
    "expanded inserts",
    await library.readDXF(library.toDXF(dense.build()), { geometry: true }),
    options,
    true,
  );

  const partial = structuredClone(read);
  delete partial.layouts[0].entities;
  partial.layouts.push(structuredClone(partial.layouts[1]));
  compare("partial with duplicate name", partial, options);

  // The worker places its entire map on each attachment, including itself.
  const attachments = Object.create(null);

  for (const [name, drawing] of Object.entries(xrefs)) {
    attachments[name] = {
      read: await library.readDXF(library.toDXF(drawing), { geometry: true }),
      xrefs: attachments,
    };
  }

  const set = await library.readDXF(library.toDXF(permit), { geometry: true });
  compare("permit with title block", set, { ...options, file: "Permit.dxf", xrefs: attachments });

  // A caller's library may change between pictures. Preserve each call,
  // the untouched options for each layout and the order of font lookups.
  const sequence = [];

  const custom = {
    ...library,
    readPicture(source, args) {
      assert.equal(source, read);
      const label = args.layout ?? "model";
      assert.deepEqual(
        args,
        args.layout === undefined ? { ...options, margin: 0 } : { ...options, layout: label },
      );
      sequence.push(label);

      return { svg: label };
    },
  };

  const foreign = reference(
    custom,
    read,
    options,
    (svg) => {
      sequence.push("font " + svg);

      return [svg];
    },
    700,
  );

  assert.deepEqual(sequence, [
    "model",
    "Plan",
    "font Plan",
    "Détail",
    "font Détail",
    "空",
    "font 空",
  ]);
  assert.equal(foreign.sheets.at(-1).blank, true);

  let attempted = false;

  const unreachable = cliReadSetAPI(() => {
    attempted = true;
  });

  let touched = 0;

  const getter = {
    ...read,
    get layers() {
      touched++;

      return read.layers;
    },
  };

  const sentinel = {};

  const fallback = (who, source, files, fonts, width, prepared) => {
    assert.equal(who, library);
    assert.equal(source, getter);
    assert.equal(files, options);
    assert.equal(fonts, fontsOf);
    assert.equal(width, 700);
    assert.equal(prepared, undefined);

    return sentinel;
  };

  assert.equal(unreachable.readSet(library, getter, options, fontsOf, 700, fallback), sentinel);

  const unsafe = {
    ...options,
    get file() {
      touched++;

      return "unsafe";
    },
  };

  const refused = (...args) => assert.equal(args.at(-1), undefined);
  unreachable.readSet(library, read, unsafe, fontsOf, 700, refused);
  unreachable.readSet(library, read, { ...options, layout: "Plan" }, fontsOf, 700, refused);
  assert.equal(touched, 0);
  assert.equal(attempted, false);

  for (const bad of [undefined, new Uint8Array([1, 0, 0, 0]), new Uint8Array(8)]) {
    const broken = cliReadSetAPI(() => bad);
    assert.deepEqual(
      broken.readSet(library, read, options, fontsOf, 500, reference),
      reference(library, read, options, fontsOf, 500),
    );
  }

  // One sheet that can't be drawn doesn't keep the others from being drawn.
  const torn = {
    ...library,
    readPicture(source, args) {
      if (args.layout === "Plan") throw new Error("no Plan");

      return library.readPicture(source, args);
    },
  };

  const refusing = cliReadSetAPI(() => undefined);
  const drawn = refusing.layoutPictures(torn, read, options, layoutPictures);
  assert.throws(() => drawn("Plan"), /no Plan/);
  assert.equal(drawn("Détail"), layoutPictures(library, read, options)("Détail"));

  let fonts = 0;
  assert.throws(
    () =>
      api.readSet(
        library,
        read,
        options,
        () => {
          fonts++;
          throw Error("font failure");
        },
        800,
        reference,
      ),
    /font failure/,
  );
  assert.equal(fonts, 1);
  console.log("Matched", batches, "CLI read sets in", attempts, "calls");
}
