import assert from "node:assert/strict";
import { createDrawing, toSVG } from "../src/index.ts";
import { storedPng } from "../src/raster.ts";
import { outputBytes } from "./export-model.mjs";
import { fileMap, liveOutput } from "./live-output.mjs";

// Compare the live branch directly. Going through the public writer here
// would let its fallback mask a refusal by Blood.
export function checkLiveRender(call) {
  const render = liveOutput(call);

  const strict = (drawing, assets) =>
    outputBytes(
      call,
      JSON.stringify(drawing),
      undefined,
      { format: "svg" },
      assets === undefined ? undefined : fileMap(assets),
      new TextEncoder().encode('{"format":"svg"}'),
    );

  function compare(drawing, options) {
    const expected = toSVG(drawing, options);
    assert.equal(render("svg", drawing, options), expected);

    return expected;
  }

  function failure(drawing, options) {
    let expected;

    assert.throws(
      () => toSVG(drawing, options),
      (error) => {
        expected = error.message;

        return error instanceof RangeError;
      },
    );
    assert.throws(() => render("svg", drawing, options), { name: "RangeError", message: expected });
  }

  const page = createDrawing({ units: "in" });
  page.line([0, 0], [4, 2]);
  page.layout("S", { paper: "ANSI B" }, (sheet) => {
    sheet.viewport([1, 1], 8, 6, { center: [2, 1], ratio: 1 });
  });
  const drawing = page.build();

  const image = {
    kind: "image",
    layer: "0",
    path: "a.png",
    at: [1, 1],
    pixels: [4, 3],
    width: 4,
    height: 3,
  };

  const plan = {
    kind: "underlay",
    layer: "0",
    path: "main.pdf",
    page: "2",
    at: [1, 1],
    pageSize: [4, 3],
  };

  const pixels = storedPng(4, 3, 4, new Uint8Array(48).fill(123));
  const buffer = Buffer.concat([Buffer.of(1), pixels, Buffer.of(2)]);

  const files = {
    images: { "a.png": buffer.subarray(1, -1) },
    underlays: { "main.pdf": { 2: pixels } },
  };

  const photo = { ...drawing, entities: [image, { ...image, transparent: true }, plan] };
  compare(photo, files);
  compare(photo, { images: 7, underlays: { "main.pdf": 7 } });
  compare(photo, { underlays: 7 });
  compare(photo, { ...files, layout: "S" });
  compare(photo, { view: ["-1", null, "10", true] });
  compare(drawing, { layout: "S", ink: [300, 1], background: false, strokeWidth: Infinity });
  const host = createDrawing({ units: "in" });
  host.xref("PHOTO", "photo.dwg");
  host.insert("PHOTO", [1, 1]);
  compare(host.build(), { xrefs: { PHOTO: { drawing: photo, ...files } } });

  for (const bad of [
    { ...image, width: 0 },
    { ...image, height: Infinity },
    { ...image, at: Array(2) },
    { ...image, pixels: [4, NaN] },
    { ...image, clip: [undefined, [0, 0]] },
    { ...image, path: 7, transparency: 50 },
    { ...plan, pageSize: [0, 3] },
    { ...plan, scale: null },
  ]) {
    const line = drawing.entities[0];
    const model = { ...drawing, entities: [line, bad, { ...line, to: [3, 3] }] };

    const paper = {
      ...drawing,
      layouts: [{ ...drawing.layouts[0], entities: structuredClone(model.entities) }],
    };

    const before = structuredClone(model);
    const svg = compare(model, { ...files, plotTransparency: true });
    assert.match(svg, /data-entity="2"/);
    assert.doesNotMatch(svg, /data-entity="1"/);
    compare(model, { layout: "S" });
    compare(model, { view: [-1, -1, 8, 8] });
    compare(paper, { layout: "S", plotTransparency: true });
    assert.deepEqual(model, before);
    assert.equal(strict(model), undefined);
  }

  compare(
    {
      ...drawing,
      entities: [
        {
          ...image,
          transparent: "true",
          invertClip: 1,
          clip: [
            [0, 0],
            [2, 2],
          ],
        },
      ],
    },
    files,
  );
  const hidden = { ...image, layer: "Off", height: 0 };

  const layered = {
    ...drawing,
    layers: [...drawing.layers, { name: "Off", color: 2, off: true }],
    entities: [hidden, image, hidden],
  };

  compare(layered, files);
  const invalid = [{ ...plan, scale: 0 }];
  const blocks = [{ name: "B", base: [0, 0], entities: [image] }];
  assert.equal(render("svg", { ...host.build(), entities: invalid }), undefined);
  assert.equal(render("svg", { ...drawing, blocks, entities: invalid }), undefined);
  assert.equal(render("svg", { ...drawing, entities: [null] }), undefined);
  assert.equal(strict({ ...drawing, entities: [null] }), undefined);
  assert.ok(strict(drawing));

  for (const options of [
    { layout: 'Missing "sheet"' },
    { ink: [256, 1, 2] },
    { background: null },
    { view: [0, 0, Infinity, 10] },
    { view: [0, 0, 0, 1], layout: "Missing" },
    { ink: "red", background: [-1, 0, 0] },
  ])
    failure(drawing, options);

  const wrong = { ...drawing, entities: [{ ...image, pixels: [5, 3] }] };
  failure(wrong, files);
  assert.equal(strict(wrong, files), undefined);
  assert.ok(strict(photo, files));
  failure(wrong, { ...files, ink: 7 });
  failure(wrong, { ...files, layout: "Missing" });
  compare(wrong, { ...files, view: [200, 200, 210, 210] });
  const conflict = { ...drawing, entities: [image, { ...image, pixels: [5, 3] }] };
  assert.equal(render("svg", conflict, files), undefined);
  assert.equal(strict(conflict), undefined);
  failure({ ...drawing, entities: [plan, { ...plan, pageSize: [1.25, 9] }] }, files);

  // Each reply, including a diagnostic, advertises its exact UTF-8 length.
  const small = liveOutput((symbol, input, capacity, optional) => {
    const full = call(symbol, input, capacity, optional);
    const size = call(symbol, input, 4, optional);
    assert.equal(size.length, 4);
    assert.equal(new DataView(size.buffer, size.byteOffset, 4).getUint32(0, true), full.length);

    return full;
  });

  assert.equal(small("svg", photo, files), toSVG(photo, files));
  assert.throws(() => small("svg", drawing, { layout: "Étage" }), RangeError);

  // JSON cannot encode identity-based page reuse or safely sample getters.
  const unavailable = liveOutput(() => assert.fail("unexpected dispatch"));
  const shared = { "main.pdf": { 1: pixels, 2: pixels } };
  assert.equal(unavailable("svg", photo, { underlays: shared }), undefined);
  let reads = 0;

  const accessor = {
    get width() {
      reads++;

      return Infinity;
    },
  };

  const entity = Object.defineProperties({ ...image }, Object.getOwnPropertyDescriptors(accessor));
  assert.equal(unavailable("svg", { ...drawing, entities: [entity] }), undefined);
  const view = [NaN, 0, 3, 4];
  Object.defineProperty(view, "3", Object.getOwnPropertyDescriptor(accessor, "width"));
  assert.equal(unavailable("svg", drawing, { view }), undefined);

  const shadow = {
    valueOf() {
      reads++;

      return 1;
    },
  };

  assert.equal(unavailable("svg", drawing, { view: [0, 0, shadow, 2] }), undefined);
  assert.equal(reads, 0);
}
