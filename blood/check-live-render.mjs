import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  checkDrawingRead,
  createDrawing,
  readPicture,
  readTextFont,
  toDXF,
  toPDF,
  toSVG,
  withTextFonts,
} from "../src/index.ts";
import { READ_PAPER, READ_PLOT_SCALE } from "../src/picture-marks.ts";
import { readDXFNow } from "../src/read/dxf.ts";
import { pictureDrawing } from "../src/read/picture.ts";
import { importedAPI } from "./imported.mjs";
import { storedPng } from "../src/raster.ts";
import { outputBytes } from "./export-model.mjs";
import { fileMap, liveOutput } from "./live-output.mjs";

// Compare the live branch directly. Going through the public writer here
// would let its fallback mask a refusal by Blood.
export function checkLiveRender(call) {
  const render = liveOutput(call);
  checkReadFields(call);

  const strict = (drawing, assets, format = "svg") =>
    outputBytes(
      call,
      JSON.stringify(drawing),
      undefined,
      { format },
      assets === undefined ? undefined : fileMap(assets),
      new TextEncoder().encode(JSON.stringify({ format })),
    );

  function compare(drawing, options) {
    const expected = toSVG(drawing, options);
    assert.equal(render("svg", drawing, options), expected);

    return expected;
  }

  function failure(drawing, options, format = "svg") {
    let expected;

    assert.throws(
      () => (format === "pdf" ? toPDF : toSVG)(drawing, options),
      (error) => {
        expected = error.message;

        return error instanceof RangeError;
      },
    );
    assert.throws(() => render(format, drawing, options), {
      name: "RangeError",
      message: expected,
    });
  }

  const page = createDrawing({ units: "in" });
  page.line([0, 0], [4, 2]);
  page.layout("S", { paper: "ANSI B" }, (sheet) => {
    sheet.viewport([1, 1], 8, 6, { center: [2, 1], ratio: 1 });
  });
  const drawing = page.build();

  for (const ratio of [0, -1]) {
    const layout = drawing.layouts[0];
    const viewports = [{ ...layout.viewports[0], ratio }];
    const invalid = { ...drawing, layouts: [{ ...layout, viewports }] };
    const border = compare(invalid, { layout: "S" });
    assert.match(border, /data-viewport-border="0"/);
    assert.doesNotMatch(border, /clipPath/);
    assert.equal(strict(invalid), undefined);
    assert.equal(render("dxf", invalid), undefined);
    assert.equal(render("pdf", invalid), undefined);
  }

  const lost = {
    kind: "linear-dimension",
    layer: "0",
    style: "MISSING",
    id: "width",
    from: [0, 0],
    to: [10, 0],
    line: [0, 2],
  };

  const line = drawing.entities[0];
  const incomplete = { ...drawing, entities: [lost, line] };
  assert.match(compare(incomplete), /<g data-layer="0" data-entity="0" data-id="width"\/>/);
  compare(incomplete, { layout: "S" });
  assert.equal(strict(incomplete), undefined);
  assert.equal(render("dxf", incomplete), undefined);
  assert.equal(render("pdf", incomplete), undefined);

  const malformedPoint = (at) => ({ kind: "point", layer: "0", at });
  const emptyList = () => Array(2 ** 32 - 1);

  for (const entity of [
    malformedPoint(null),
    malformedPoint([0n, 0]),
    malformedPoint([{}, 0]),
    { kind: "table", layer: "0", at: [0, 0], columns: [1], rows: [["A"]] },
    { kind: "wipeout", layer: "0", points: emptyList() },
    { kind: "polyline", layer: "0", points: emptyList(), closed: true },
    { kind: "polyline", layer: "0", points: [], closed: false },
    { kind: "hatch", layer: "0", loops: emptyList() },
    { kind: "hatch", layer: "0", loops: [{ points: emptyList() }] },
  ]) {
    const broken = { ...drawing, entities: [entity, line] };
    compare(broken);
    compare(broken, { layout: "S" });
  }

  const symbol = createDrawing({ units: "in" });
  symbol.block("A", {}, () => symbol.attribute("TAG", [0, 0], { kind: "paragraph", width: 1 }));
  symbol.insert("A", [0, 0], { scale: [2, 1] });
  const instance = symbol.build();
  const block = instance.blocks[0];
  const insert = instance.entities[0];
  const attr = block.attributes[0];
  const broken = (changes) => ({ ...instance, blocks: [{ ...block, ...changes }] });
  compare(broken({ attributes: [{ ...attr, width: "12" }] }));
  compare(broken({ entities: [null, { ...insert, block: null }] }));
  compare(broken({ attributes: [null, 1, "A"] }));
  compare(broken({ attributes: [], entities: [insert] }));
  const attrs = [undefined, undefined, attr];
  delete attrs[1];
  compare(broken({ attributes: attrs }));

  const collapsed = { ...instance, entities: [{ ...insert, scale: [0, 2] }] };
  assert.match(compare(collapsed), /data-block="A"><\/g>/);
  assert.equal(
    render("svg", { ...collapsed, blocks: [{ ...block, entities: [line] }] }),
    undefined,
  );
  const arc = { kind: "arc", layer: "0", center: [5, 5], radius: 0, startAngle: 0, endAngle: 90 };
  const dash = { name: "DASH", description: "", pattern: [1, -1] };

  const degenerate = {
    ...drawing,
    linetypes: [dash],
    entities: [{ ...arc, linetype: dash.name }, arc],
  };

  assert.match(compare(degenerate), /M 5 5 L 5 5/);
  compare(degenerate, { view: [1, 1, 8, 8] });
  compare(degenerate, { layout: "S" });

  for (const invalid of [
    collapsed,
    degenerate,
    { ...drawing, entities: [{ kind: "polyline", layer: "0", points: [], closed: true }] },
  ]) {
    assert.equal(strict(invalid), undefined);
    assert.equal(render("dxf", invalid), undefined);
    assert.equal(render("pdf", invalid), undefined);
  }

  const label = {
    kind: "text",
    layer: "0",
    style: "Lost",
    at: [1, 1],
    value: "ABC",
    height: 1,
    rotation: 0,
  };

  const missingStyles = {
    ...drawing,
    entities: [label, line],
    layers: [{ name: "0", color: 7, linetype: dash.name }],
    textStyles: emptyList(),
    linetypes: emptyList(),
  };

  compare(missingStyles);
  compare(missingStyles, { layout: "S" });
  compare({ ...missingStyles, linetypes: [{ ...dash, pattern: emptyList() }] });
  assert.equal(strict({ ...missingStyles, textStyles: [], linetypes: [] }), undefined);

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

  for (const change of [
    { rotation: 1e100 },
    { rotation: -1e100 },
    { width: 1e100 },
    { height: 1e100 },
  ]) {
    const page = { ...drawing.layouts[0], entities: [{ ...image, ...change }] };
    const large = { ...drawing, layouts: [page] };
    compare(large, { ...files, layout: "S" });
    assert.equal(strict(large), undefined);
  }

  compare({ ...drawing, entities: [{ ...plan, pageSize: [1e99, 1e99], scale: 1e99 }] }, files);
  const photo = { ...drawing, entities: [image, { ...image, transparent: true }, plan] };
  compare(photo, files);
  compare(photo, { images: 7, underlays: { "main.pdf": 7 } });
  compare(photo, { underlays: 7 });
  const missing = { images: { "a.png": null }, underlays: { "main.pdf": { 2: "missing" } } };
  compare(photo, missing);
  assert.deepEqual(render("pdf", photo, missing), toPDF(photo, missing));
  assert.throws(() => fileMap(missing));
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
    assert.deepEqual(render("pdf", model, files), toPDF(model, files));
    const settings = { ...files, plotTransparency: true };
    assert.deepEqual(render("pdf", paper, settings), toPDF(paper, settings));
    assert.equal(strict(paper, files, "pdf"), undefined);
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

  // Live image transforms preserve the sign of both basis vectors.
  // The strict model and DXF paths still require positive dimensions.
  for (const change of [{ width: -4 }, { height: -3 }, { height: -3, width: -4, rotation: 20 }]) {
    const mirrored = { ...drawing, entities: [{ ...image, ...change }] };
    compare(mirrored, files);
    compare(mirrored, {});
    assert.deepEqual(render("pdf", mirrored, files), toPDF(mirrored, files));
    assert.equal(strict(mirrored, files), undefined);
    assert.equal(render("dxf", mirrored), undefined);
  }

  for (const options of [{}, files, { underlays: { "main.pdf": { 2: Uint8Array.of(7) } } }]) {
    const bad = { ...plan, fade: { toString: 1, valueOf: 2 }, contrast: [], monochrome: 1, on: 0 };
    const underlay = { ...drawing, entities: [bad] };
    compare(underlay, options);
    assert.deepEqual(render("pdf", underlay, options), toPDF(underlay, options));
    assert.equal(strict(underlay), undefined);
  }

  // File naming and clip precision rules do not govern live lookup or
  // screen geometry. The strict writer still rejects every such model.
  for (const entity of [
    { ...image, path: "" },
    { ...image, path: "C:\\photos\\a.png" },
    { ...plan, path: "/files/plan.pdf" },
    { ...plan, pageSize: [1e-7, 1e-7] },
    {
      ...image,
      clip: [
        [1, 1],
        [1, 1],
      ],
      invertClip: true,
    },
    {
      ...plan,
      clip: [
        [1, 1],
        [1, 1],
        [1, 1],
      ],
    },
    { ...image, clip: Array.from({ length: 10001 }, (_, i) => [i, i % 2]) },
  ]) {
    const model = { ...drawing, entities: [entity] };
    compare(model, {});

    if (entity.kind === "image") compare(model, { images: { [entity.path]: pixels } });
    assert.equal(strict(model), undefined);
    assert.equal(render("dxf", model), undefined);
  }

  const absolute = { ...image, path: "C:\\a.png" };
  const markedImage = { ...drawing, entities: [{ ...absolute, _livePath: true }] };
  assert.equal(render("svg", markedImage), undefined);
  assert.equal(render("dxf", markedImage), undefined);
  const disagree = { ...absolute, path: "C:/a.png", pixels: [5, 3] };
  assert.equal(render("svg", { ...drawing, entities: [absolute, disagree] }), undefined);
  const wrong = { ...drawing, entities: [{ ...image, pixels: [5, 3] }] };

  const sharedMap = (drawing) => ({
    images: files.images,
    xrefs: { PHOTO: { drawing, images: files.images } },
  });

  failure(host.build(), sharedMap(wrong));
  compare(host.build(), sharedMap(photo));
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

  // Image definitions use the map and the exact path. Reusing the bytes
  // alone is insufficient. Page definitions use the byte object and look.
  const shared = { "main.pdf": { 1: pixels, 2: pixels } };
  const duo = createDrawing({ units: "in" });
  duo.xref("Left", "left.dwg", { attach: true }).insert("Left", [0, 0]);
  duo.xref("Right", "right.dwg", { attach: true }).insert("Right", [1, 0]);
  duo.layout("Both", { paper: "ANSI B" }, (sheet) => {
    sheet.viewport([1, 1], 8, 6, { center: [3, 2], ratio: 1 });
  });
  const double = duo.build();

  const otherPhoto = {
    ...drawing,
    layers: [...drawing.layers, { name: "Detail", color: 3 }],
    entities: [image, { ...image, layer: "Detail" }, { ...plan, path: "other.pdf", page: "1" }],
  };

  const siblings = (images, bytes, right = otherPhoto) => ({
    xrefs: {
      Left: { drawing: photo, ...files },
      Right: { drawing: right, images, underlays: { "other.pdf": { 1: bytes } } },
    },
  });

  const both = siblings(files.images, pixels);
  const definitions = (svg) => svg.match(/<image id=/g)?.length;
  assert.equal(definitions(compare(double, both)), 3);
  assert.equal(definitions(compare(double, siblings({ ...files.images }, pixels))), 4);
  assert.equal(definitions(compare(double, siblings(files.images, pixels.subarray()))), 4);
  assert.equal(definitions(compare(double, siblings({ ...files.images }, pixels.slice()))), 5);
  compare(double, { layout: "Both", ...both });
  const placed = { ...double, entities: [...double.entities, image, plan, image] };
  const placedFiles = { ...both, ...files };
  assert.equal(definitions(compare(placed, placedFiles)), 3);
  assert.deepEqual(render("pdf", placed, placedFiles), toPDF(placed, placedFiles));
  const twice = { ...placedFiles, layouts: ["Both", "Both"] };
  assert.deepEqual(render("pdf", placed, twice), toPDF(placed, twice));

  const outer = createDrawing({ units: "in" });
  outer.xref("Pair", "pair.dwg").insert("Pair", [0, 0]);
  const nested = outer.build();
  const nestedFiles = { ...files, xrefs: { Pair: { drawing: double, ...both } } };
  const model = { ...nested, entities: [image, plan, ...nested.entities] };
  assert.equal(definitions(compare(model, nestedFiles)), 3);

  const variants = {
    ...drawing,
    entities: [
      plan,
      { ...plan, page: "1" },
      { ...plan, fade: 20 },
      { ...plan, fade: 20, page: "1" },
    ],
  };

  assert.equal(definitions(compare(variants, { underlays: shared })), 2);
  const paths = { ...drawing, entities: [image, { ...image, path: "other.png" }] };
  const sameBytes = { images: { "a.png": pixels, "other.png": pixels } };
  assert.equal(definitions(compare(paths, sameBytes)), 2);

  // Reuse never suppresses the size check for the second placement.
  failure(double, siblings(files.images, pixels, wrong));

  const badPage = {
    ...drawing,
    entities: [{ ...plan, path: "other.pdf", page: "1", pageSize: [1, 9] }],
  };

  const invalidPage = siblings(files.images, pixels, badPage);
  failure(double, invalidPage);
  failure(double, invalidPage, "pdf");
  failure(double, { ...invalidPage, layouts: ["Both", "Both"] }, "pdf");

  // A live tag never supplies missing data or redirects one source to
  // another. The ordinary JSON writer accepts only untagged base64.
  const b64 = Buffer.from(pixels).toString("base64");
  const tagged = (value) => ({ images: { "a.png": value } });

  function wire(first, second, live = true) {
    const settings = { format: "svg", live };

    const refs = {
      Left: { drawing: photo, ...tagged(first) },
      Right: { drawing: photo, ...tagged(second) },
    };

    return outputBytes(
      call,
      JSON.stringify(double),
      JSON.stringify(refs),
      settings,
      undefined,
      new TextEncoder().encode(JSON.stringify(settings)),
    );
  }

  assert.equal(wire([0, b64], [0, "AQ=="]), undefined);
  assert.equal(wire([0, b64], [0]), undefined);
  assert.equal(wire([0, b64], [16384, b64]), undefined);
  assert.equal(wire([0, b64], [0, b64], false), undefined);
  assert.ok(wire(b64, b64, false));
  const unavailable = liveOutput(() => assert.fail("unexpected dispatch"));

  const columns = (heights) => ({
    ...drawing,
    entities: [
      {
        kind: "paragraph",
        layer: "0",
        at: [0, 0],
        height: 0.1,
        rotation: 0,
        value: "A\\NB",
        width: 2,
        columns: { heights },
      },
    ],
  });

  compare(columns(Object.assign([1, 2], { [Symbol.iterator]: 0, slice: 0, map: 0 })));
  const indexTrap = () => assert.fail("an indexed getter ran during projection");
  const heights = Object.defineProperty([1, 2], 1, { get: indexTrap });
  assert.equal(unavailable("svg", columns(heights)), undefined);
  const coordinate = Object.defineProperty([0n, 0], 1, { get: indexTrap });
  assert.equal(
    unavailable("svg", { ...drawing, entities: [malformedPoint(coordinate)] }),
    undefined,
  );
  const afterHole = Object.defineProperty([undefined, undefined, attr], 2, { get: indexTrap });
  delete afterHole[1];
  compare(broken({ attributes: afterHole }));

  assert.equal(unavailable("svg", double, siblings(tagged([0, b64]).images, pixels)), undefined);

  let reads = 0;

  function trap() {
    reads++;
    throw new Error("unexpected media read");
  }

  const traps = new Proxy({}, { getPrototypeOf: trap, ownKeys: trap, get: trap });

  assert.equal(unavailable("svg", double, siblings(traps, pixels)), undefined);
  assert.equal(unavailable("svg", double, siblings(files.images, traps)), undefined);
  assert.equal(unavailable("svg", double, { xrefs: traps }), undefined);

  const getter = {
    get "a.png"() {
      return trap();
    },
  };

  assert.equal(unavailable("svg", double, siblings(getter, pixels)), undefined);
  assert.equal(unavailable("svg", double, { ...both, images: getter }), undefined);
  assert.equal(reads, 0);

  const accessor = {
    get width() {
      reads++;

      return Infinity;
    },
  };

  const entity = Object.defineProperties({ ...image }, Object.getOwnPropertyDescriptors(accessor));
  assert.equal(unavailable("svg", { ...drawing, entities: [entity] }), undefined);
  // No getter, iterator or proxy trap while admitting non-index keys
  // on media arrays as evidence that the geometry is undrawable.
  const malformed = Object.assign([4, 3], { [Symbol.iterator]: null });

  const boundary = Object.defineProperty(
    [
      [1, 1],
      [2, 2],
    ],
    "map",
    Object.getOwnPropertyDescriptor(accessor, "width"),
  );

  compare({ ...drawing, entities: [{ ...image, pixels: malformed }] });
  compare({ ...drawing, entities: [{ ...image, clip: boundary }] });
  assert.equal(
    unavailable("svg", { ...drawing, entities: [{ ...image, clip: traps }] }),
    undefined,
  );
  assert.equal(reads, 0);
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

  const holes = Array(2 ** 32 - 1);
  compare({ ...drawing, entities: holes });
  compare({ ...drawing, layouts: [{ ...drawing.layouts[0], viewports: holes }] }, { layout: "S" });
  failure({ ...drawing, layouts: holes }, { layout: "S" });
  const custom = Array(2);
  Object.defineProperty(custom, "slice", Object.getOwnPropertyDescriptor(accessor, "width"));
  assert.equal(unavailable("svg", { ...drawing, entities: custom }), undefined);

  // Exercise real reader marks, including the catalog paper identity.
  const file = "JetBrainsMono-Regular.ttf";

  const font = readTextFont(
    file,
    readFileSync(new URL(`../cli/assets/fonts/${file}`, import.meta.url)),
  );

  const lettering = createDrawing({ units: "in" });
  lettering.textStyle({ name: "LABEL", font: "Arial" });
  lettering.text([8, 5], "Dog", { height: 1, style: "LABEL" });
  lettering.paragraph("Dog II", { at: [0, 1], height: 730, width: 3000, style: "LABEL" });
  lettering.leaderStyle({
    name: "TAG",
    textStyle: "LABEL",
    textHeight: 0.73,
    arrowSize: 0.1,
    gap: 0.2,
    landing: 0.4,
  });
  lettering.leader("IIII", { style: "TAG", at: [5, 5], to: [0, 0], side: "above", width: 5 });

  const fontSource = toDXF(lettering.build())
    .replace("arial.ttf", file)
    .replace("Arial", font.family);

  const measured = pictureDrawing(
    withTextFonts(readDXFNow(fontSource, { geometry: true }), [font]),
  ).drawing;

  const ink = compare(measured);
  assert.equal(ink.match(/data-font="JetBrains Mono"/g)?.length, 4);
  assert.match(ink, /textLength="2.4"[^>]*>IIII</);
  assert.match(ink, /textLength="1800"[^>]*>Dog</);
  const plain = { ...measured, textStyles: measured.textStyles.map((style) => ({ ...style })) };
  assert.doesNotMatch(compare(plain), /JetBrains Mono/);
  assert.equal(compare(measured), ink);
  assert.equal(unavailable("svg", measured, { liveFaces: [] }), undefined);
  assert.equal(unavailable("svg", measured, { layout: measured.layouts[0].name }), undefined);
  assert.equal(unavailable("pdf", measured), undefined);
  assert.equal(unavailable("dxf", measured), undefined);

  const notes = createDrawing({ units: "in" });
  notes.textStyle({ name: "NOTES", font: "Arial" });
  notes.layout("Page", { paper: "ARCH D" }, () => {
    notes.paragraph("One\nTwo\nThree", { at: [1, 20], height: 0.1, width: 3, style: "NOTES" });
  });
  const authored = notes.build();
  const source = toDXF(authored).replace("One\\PTwo\\PThree", "One^JTwo^M^JThree");
  const read = readDXFNow(source, { geometry: true });
  const imported = pictureDrawing(read).drawing;
  const paper = imported.layouts[0];
  const literal = paper.entities[0].value;
  assert.equal(literal, "One\nTwo\r\nThree");
  const { importedSVG } = importedAPI(call, { checkDrawingRead });
  const sheet = { layout: "Page" };
  assert.equal(importedSVG(read, sheet), toSVG(read, sheet));
  compare(imported, sheet);
  assert.deepEqual(render("pdf", imported), toPDF(imported));
  const fromFile = [{ drawing: imported, ...sheet }];
  assert.deepEqual(render("pdf", fromFile), toPDF(fromFile));

  const changed = (fields) => ({ ...imported, layouts: [{ ...paper, ...fields }] });
  const other = changed({ [READ_PAPER]: { ...paper[READ_PAPER] } });
  assert.equal(unavailable("svg", other, sheet), undefined);
  assert.equal(unavailable("pdf", changed({ [READ_PLOT_SCALE]: 2 })), undefined);
  const duplicate = { ...imported, textStyles: [...imported.textStyles, imported.textStyles[0]] };
  assert.equal(render("svg", duplicate, sheet), undefined);
  assert.equal(render("pdf", duplicate), undefined);
  const hiddenPaper = changed({});
  Object.defineProperty(
    hiddenPaper.layouts[0],
    READ_PAPER,
    Object.getOwnPropertyDescriptor(accessor, "width"),
  );
  assert.equal(unavailable("svg", hiddenPaper, sheet), undefined);

  const raw = structuredClone(authored);
  raw.layouts[0].entities[0].value = literal;
  assert.ok(strict(authored));
  assert.equal(strict(raw), undefined);
  assert.equal(strict(raw, undefined, "pdf"), undefined);
  assert.equal(render("dxf", raw), undefined);
  compare(raw, sheet);
  const marked = structuredClone(raw);
  marked.layouts[0].entities[0]._liveBreaks = true;
  assert.equal(render("svg", marked, sheet), undefined);
  assert.equal(strict(marked), undefined);
  assert.equal(render("dxf", marked), undefined);

  for (const value of [
    "One\n\\Q45;Two",
    "One\n{\r\nTwo",
    "One\nTwo\u0001",
    "One\rTwo",
    "One\nTwo\u007f",
  ]) {
    const ambiguous = structuredClone(raw);
    ambiguous.layouts[0].entities[0].value = value;
    assert.equal(render("svg", ambiguous, sheet), undefined);
    assert.equal(render("pdf", ambiguous), undefined);
  }

  const set = [
    { drawing: photo, layout: "S", ...files },
    { drawing, layout: "S" },
  ];

  const title = { title: "Étage 2" };
  assert.deepEqual(small("pdf", set, title), toPDF(set, title));
  assert.deepEqual(render("pdf", photo, files), toPDF(photo, files));
  assert.deepEqual(render("pdf", drawing, { layouts: ["S", "S"] }), toPDF([set[1], set[1]]));
  assert.deepEqual(render("pdf", [set[1], set[1], set[0]]), toPDF([set[1], set[1], set[0]]));
  failure([set[1], set[1], null], {}, "pdf");
  failure(createDrawing().build(), {}, "pdf");
  failure([], {}, "pdf");
  failure([null], {}, "pdf");
  failure([{ layout: "S" }], {}, "pdf");
  failure([{ drawing, layout: "Missing" }, null], {}, "pdf");
  failure(drawing, { layouts: [] }, "pdf");
  failure(drawing, { layouts: ['Missing "sheet"'] }, "pdf");
  failure(wrong, files, "pdf");
  assert.equal(strict(wrong, files, "pdf"), undefined);

  const index = createDrawing();
  index.layout("Index", { paper: "ARCH D" }, (sheet) => sheet.link([1, 1, 2, 2], { layout: "S" }));
  const linked = [{ drawing: index.build(), layout: "Index" }, set[1]];
  assert.deepEqual(render("pdf", linked), toPDF(linked));

  host.layout("Plot", { paper: "ANSI B" }, (sheet) => {
    sheet.viewport([1, 1], 8, 6, { center: [2, 1], ratio: 1 });
  });
  const library = { PHOTO: { drawing: photo, ...files } };
  const drawingSet = [{ drawing: host.build(), layout: "Plot", xrefs: library }, set[1]];
  assert.deepEqual(render("pdf", drawingSet), toPDF(drawingSet));
  assert.deepEqual(
    render("pdf", host.build(), { xrefs: library }),
    toPDF(host.build(), { xrefs: library }),
  );

  const overrides = [
    { drawing: photo, layout: "S", images: {} },
    { drawing: photo, layout: "S", underlays: {} },
  ];

  assert.deepEqual(render("pdf", overrides, files), toPDF(overrides, files));

  const callback = () => assert.fail("unexpected callback");
  assert.equal(unavailable("pdf", set, { deflate: callback }), undefined);
  assert.deepEqual(
    render("pdf", photo, { underlays: shared }),
    toPDF(photo, { underlays: shared }),
  );
  assert.equal(unavailable("pdf", photo, { images: 1 }), undefined);
  assert.equal(unavailable("pdf", drawing, { missing: callback }), undefined);
  assert.equal(unavailable("pdf", [{ drawing, layout: "S", images: accessor }]), undefined);
  const cycle = { drawing, layout: "S", xrefs: {} };
  cycle.xrefs.Loop = cycle;
  assert.equal(unavailable("pdf", [cycle]), undefined);
  const held = [set[1]];
  Object.defineProperty(held, 0, Object.getOwnPropertyDescriptor(accessor, "width"));
  assert.equal(unavailable("pdf", held), undefined);
  const sparse = [set[1]];
  sparse[2] = set[0];
  assert.equal(unavailable("pdf", sparse), undefined);
  assert.equal(reads, 0);
}

// MTEXT is decided separately on the host and in its attachments.
// Repeated names for the same raw read share decisions, not placements.
function checkReadFields(call) {
  const api = importedAPI(call, {
    checkDrawingRead,
    readPicture: () => assert.fail("readPicture fallback"),
  });

  const doc = createDrawing({ units: "in" });
  doc.paragraph("A Model", { at: [1, 1], height: 0.2 });
  doc.xref("A", "a.dwg", { attach: true });
  doc.xref("B", "b.dwg");
  doc.layout("S", { paper: "ANSI A" }, () => {
    doc.insert("A", [0, 0]);
    doc.insert("B", [2, 0]);
  });
  const read = readDXFNow(toDXF(doc.build()), { geometry: true });
  const text = read.model.entities[0];

  const field = (prefix, code) => ({
    ...text,
    value: prefix + "Model",
    fieldText: {
      template: prefix + "%<\\_FldIdx 0>%",
      parts: [{ code, value: "Model", evaluation: 63 }],
    },
  });

  const withField = (prefix, code = "\\AcVar ctab") => ({
    ...read,
    model: { ...read.model, entities: [field(prefix, code)] },
  });

  const compare = (source, xrefs, count) => {
    const options = { layout: "S", file: "sheet.dxf", xrefs };
    const expected = readPicture(source, options);
    assert.equal(expected.notes.approximate["a field drawn as saved"], count);
    assert.deepEqual(api.readPicture(source, options), expected);
    assert.equal(api.importedSVG(source, options), expected.svg);
  };

  const self = withField("A ");
  compare(self, { A: self }, 1);
  const saved = withField("S ", "\\AcVar SaveDate");
  compare(read, { A: saved, B: saved }, 1);
  compare(read, { A: saved, B: structuredClone(saved) }, 2);
  compare(read, { A: withField("\\U+00") }, 1);
  const overlay = { ...read, xrefs: read.xrefs.map((x) => ({ ...x, overlay: true })) };
  const cycle = {};
  cycle.A = { read: overlay, xrefs: cycle };
  compare(overlay, cycle, undefined);
}
