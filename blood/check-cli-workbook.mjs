import assert from "node:assert/strict";
import * as reference from "../cli/src/workbooks.ts";
import { realPath } from "../cli/src/xref-file.ts";
import { createDrawing, readPicture, sheetShows, toDXF } from "../src/index.ts";
import { readDXFNow } from "../src/read/dxf.ts";
import { frameData, frameFile, linkedFrame } from "../test/ole-drawing.ts";
import { cliWorkbookAPI } from "./cli-workbook.mjs";

const symbol = "tsdraft_cli_workbook";
const decoder = new TextDecoder("utf-8", { fatal: true });

function decline() {
  assert.fail("Expected a workbook answer from Blood");
}

function packet(value, svg = "") {
  const header = Buffer.from(JSON.stringify(value));
  const size = Buffer.alloc(4);
  size.writeUInt32LE(header.length);

  return Buffer.concat([size, header, Buffer.from(svg)]);
}

function checkWire(call) {
  function raw(input) {
    const small = call(symbol, input, 4, true);
    assert.equal(small?.length, 4);
    const size = new DataView(small.buffer, small.byteOffset, 4).getUint32(0, true);
    assert.ok(size > 4 && size < 65536);
    const result = call(symbol, input, size, true);
    assert.equal(result?.length, size);

    return decoder.decode(result);
  }

  for (const bad of [
    Buffer.alloc(3),
    Buffer.alloc(4, 255),
    packet({ op: "has", kinds: ["ole-frame"] }),
    packet({ op: "has", kinds: [] }, "extra"),
    packet({ op: "crop", handle: "B", box: [2, 3] }),
    packet({ op: "other" }),
    Buffer.concat([packet({ op: "crop", handle: "B", box: [0, 1, 2, 3] }), Buffer.of(255)]),
  ])
    assert.equal(call(symbol, bad, 128, true), undefined);

  assert.deepEqual(JSON.parse(raw(packet({ op: "has", kinds: ["ole-frame", "workbook"] }))), {
    has: true,
  });
  const file = "loads.dwg";
  const frame = { file, handle: "000a", box: [2, -8, 10, 0] };
  const svg = '<svg viewBox="original"><path/></svg>';
  assert.equal(
    raw(packet({ op: "crop", ...frame }, svg)),
    "crop:" + reference.workbookCrop(svg, frame),
  );
  assert.equal(
    JSON.parse(raw(packet({ op: "key", file, handle: frame.handle }))).key,
    file + "\0A",
  );
  const e = { object: "workbook", handle: "a", xrefs: [] };
  assert.deepEqual(
    JSON.parse(
      raw(
        packet({
          op: "views",
          file,
          found: [
            ["outer", "other"],
            ["inner", file],
          ],
          shown: {
            capped: false,
            entities: [e, { ...e, xrefs: ["outer", "inner"] }, { ...e, xrefs: ["unknown"] }, e],
          },
        }),
      ),
    ),
    {
      views: [
        [0, 0],
        [1, 2],
        [3, 0],
      ],
      incomplete: true,
    },
  );
}

function files(data) {
  return readDXFNow(frameFile(data), { geometry: true, oleObjects: true, olePictures: true });
}

function checkOccurrences(api) {
  const embedded = frameData();
  embedded.writeUInt32LE(0x20830, 128 + 512 + 80);
  const left = files(linkedFrame("C:\\Tables\\Études\\表.xlsx", true));
  const right = files(embedded);
  const picture = files(frameData());
  const line = left.model.entities[1];
  const ole = left.model.entities[0];
  const partial = { model: {}, layouts: [{}], blocks: [] };

  for (const read of [
    left,
    right,
    picture,
    files(linkedFrame("other", false, 0x20821)),
    partial,
    { ...partial, layouts: [{ entities: [line, ole] }] },
    { ...partial, blocks: [{ entities: [ole] }] },
    { ...partial, model: { entities: [{ ...line, object: ole.object }] } },
  ])
    assert.equal(api.hasWorkbook(read, decline), reference.hasWorkbook(read));

  const sheet = createDrawing({ units: "in" });
  sheet.xref("LEFT", "a.dwg", { attach: true }).insert("LEFT", [0, 0]);
  sheet.xref("RIGHT", "b.dwg", { attach: true }).insert("RIGHT", [9, 0]);
  sheet.layout("Plan", { paper: "ARCH D" }, (s) =>
    s.viewport([2, 2], 24, 10, { center: [8, 4], ratio: 1 }),
  );
  const host = readDXFNow(toDXF(sheet.build()), { geometry: true });
  const shown = sheetShows(host, "Plan", { xrefs: { LEFT: left, RIGHT: right } });

  const paths = new Map([
    ["LEFT", "/a.dwg"],
    ["RIGHT", "/b.dwg"],
    ["empty", ""],
  ]);

  function same(shown, file = "/own.dxf") {
    const expected = reference.workbookViews(file, paths, shown);
    const actual = api.workbookViews(file, paths, shown, decline);
    assert.deepEqual(actual, expected);
    actual.views.forEach((v, i) => assert.equal(v.box, expected.views[i].box));

    return actual;
  }

  assert.equal(api.hasWorkbook(host, decline), false);
  const { views } = same(shown);
  assert.equal(views.length, 2);
  assert.equal(views[0].handle, views[1].handle);
  assert.equal(views[0].linked, true);
  assert.equal(views[1].linked, false);
  assert.equal(views[0].viewport, 0);
  assert.ok(!("source" in views[1]));
  same(undefined);
  same({ ...shown, capped: true });
  same(sheetShows(picture, "A"));
  const own = sheetShows(left, "A");
  const [frame] = same(own).views;
  assert.deepEqual(frame.box, [4, 3, 8, 7]);
  const svg = readPicture(left, { layout: "A" }).svg;
  assert.equal(api.workbookCrop(svg, frame, decline), reference.workbookCrop(svg, frame));
  same(own, "");
  const e = own.entities.find((item) => item.object?.kind === "workbook");

  const entities = [
    { ...e, viewport: undefined, handle: "0000000000000000" },
    { ...e, xrefs: ["LEFT", "RIGHT"] },
    { ...e, xrefs: ["LEFT", "unknown"] },
    { ...e, xrefs: ["empty"] },
    { ...e, xrefs: ["left"] },
    ...[undefined, "", "1".repeat(17), "x", "F\n", "aB"].map((handle) => ({ ...e, handle })),
  ];

  assert.equal(same({ capped: false, entities }).incomplete, true);
  same({ capped: false, entities: Array(12000).fill(e) });
}

function checkCrops(api) {
  const svg = '<svg viewBox="old"><image href="data:image/png;base64,AAAA"/></svg>';

  for (const box of [
    [0, -12, 1, 0],
    [3, 5, 3, 105],
    [-191, -2, 1000, -2],
    [4.3, 2.4, 3, 3.6],
    [-0, -0, 20.1, 1.03],
    [1e-12, -1e-8, 5e-7, 1e-6],
    [-1e21, 0, 1e22, 1e21],
    [0, 0, 1.5e308, 1],
    [0, 0, Number.MIN_VALUE, 0],
  ]) {
    const frame = { box, handle: "aF0c" };

    for (const text of [
      svg,
      "",
      "<svg/>",
      "\ufeff🖋" + svg + svg,
      'viewBox=""' + svg,
      "<svg viewBox='a'></svg>",
      'viewBox="unclosed',
    ])
      assert.equal(api.workbookCrop(text, frame, decline), reference.workbookCrop(text, frame));
  }

  const frame = { handle: "00af", box: [3, 5, 9, 12] };
  const big = svg.replace("AAAA", "A".repeat(180000));
  assert.equal(api.workbookCrop(big, frame, decline), reference.workbookCrop(big, frame));

  // A box is in layout coordinates, and the picture in those of the page.
  const scaled = svg.replace("<svg ", '<svg data-layout="A" data-plot-scale="25.4" ');

  for (const text of [scaled, scaled.replace("25.4", "0.0393700787402"), "<svg/>" + scaled])
    assert.equal(api.workbookCrop(text, frame, decline), reference.workbookCrop(text, frame));

  const wide = { ...frame, box: [0, 0, 1.5e308, 1] };

  for (const crop of [reference.workbookCrop, api.workbookCrop])
    assert.throws(() => crop(scaled, wide, decline), /has no usable frame on the sheet/);

  for (const invalid of [
    { handle: "F</text>" },
    { handle: "" },
    { handle: "A".repeat(17) },
    { box: [0, 0, 0, 0] },
    { box: [-1e308, 0, 1e308, 2] },
  ]) {
    const bad = { ...frame, ...invalid };

    assert.throws(
      () => reference.workbookCrop(svg, bad),
      (expected) => {
        assert.throws(() => api.workbookCrop(svg, bad, decline), {
          name: expected.name,
          message: expected.message,
        });

        return true;
      },
    );
  }
}

function checkFallback(api) {
  const fallback = cliWorkbookAPI(() => undefined);
  const frame = { file: import.meta.filename, handle: "00af", box: [0, 2, 7, 3] };
  assert.equal(
    fallback.workbookKey(frame, realPath, reference.workbookKey),
    reference.workbookKey(frame),
  );
  const svg = "<svg></svg>";
  assert.equal(
    fallback.workbookCrop(svg, frame, reference.workbookCrop),
    reference.workbookCrop(svg, frame),
  );
  const read = { model: {}, layouts: [], blocks: [] };
  assert.equal(fallback.hasWorkbook(read, reference.hasWorkbook), false);
  assert.deepEqual(fallback.workbookViews("f", new Map(), undefined, reference.workbookViews), {
    views: [],
    incomplete: true,
  });
  let gets = 0;
  const object = { kind: "workbook", linked: true };

  const getter = {
    kind: "ole-frame",
    get object() {
      gets++;

      return object;
    },
  };

  assert.equal(
    api.hasWorkbook({ ...read, model: { entities: [getter] } }, reference.hasWorkbook),
    true,
  );
  assert.equal(gets, 1);
  const map = new Map();
  map.get = () => "from custom map";
  const shown = { capped: false, entities: [{ ...frame, object, xrefs: ["x"] }] };
  assert.deepEqual(
    api.workbookViews("f", map, shown, reference.workbookViews),
    reference.workbookViews("f", map, shown),
  );
  const broken = svg + "\ud800";
  assert.equal(
    api.workbookCrop(broken, frame, reference.workbookCrop),
    reference.workbookCrop(broken, frame),
  );
  const unusual = { ...frame, handle: "0ß" };
  assert.equal(
    api.workbookKey(unusual, realPath, reference.workbookKey),
    reference.workbookKey(unusual),
  );
  const failedRetry = cliWorkbookAPI(() => Buffer.alloc(4, 255));
  assert.equal(
    failedRetry.workbookCrop(svg, frame, reference.workbookCrop),
    reference.workbookCrop(svg, frame),
  );
}

export function checkCliWorkbook(call) {
  checkWire(call);
  let retries = 0;

  const api = cliWorkbookAPI((name, ...args) => {
    assert.equal(name, symbol);
    const bytes = call(name, ...args);

    if (bytes?.length === 4) retries++;

    return bytes;
  });

  checkOccurrences(api);
  checkCrops(api);

  for (const handle of ["00abc", "00000", "0", "0A01", "ffffffffffffffff", ""]) {
    for (const file of [import.meta.filename, "missing/表.dwg"]) {
      const frame = { file, handle };
      assert.equal(api.workbookKey(frame, realPath, decline), reference.workbookKey(frame));
    }
  }

  assert.ok(retries >= 2);
  checkFallback(api);
}
