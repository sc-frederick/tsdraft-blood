import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import site from "../examples/site-plan.ts";
import kitchen from "../examples/outdoor-kitchen.ts";
import { fileOutsideText } from "../src/dimensions.ts";
import { fileTables, STANDARD_STAND_IN } from "../src/edit/file-tables.ts";
import { readTextFont, textFontOf, toDWG, toDXF } from "../src/index.ts";
import { readDWGBytes } from "../src/read/dwg/reader.ts";
import { readDXFNow } from "../src/read/dxf.ts";
import { attachTextFont } from "../src/text-font.ts";
import { editFileTables } from "./edit-builder.mjs";

export function checkEditFileTables(call, workshop) {
  let completed = 0;
  const decoder = new TextDecoder();

  function native(name, input, size, optional) {
    assert.equal(name, "tsdraft_edit_builder");
    const request = JSON.parse(decoder.decode(input));
    assert.equal(request.op, "fileTables");
    assert.ok(request.read.blocks.every((b) => !Object.hasOwn(b, "entities")));
    const reply = call(name, input, size, optional);

    if (reply?.length > 4) completed++;

    return reply;
  }

  function compare(read, label) {
    const before = completed;
    const expected = fileTables(read);
    const actual = editFileTables(native, read);
    assert.equal(completed, before + 1, label + " needs a Blood reply");
    assert.deepEqual(actual, expected, label);
    assert.equal(JSON.stringify(actual), JSON.stringify(expected), label);

    for (const key of ["aliases", "undrawn"])
      assert.deepEqual([...actual[key]], [...expected[key]], label);

    for (const [i, style] of actual.textStyles.entries())
      assert.equal(textFontOf(style), textFontOf(expected.textStyles[i]));

    for (const [i, style] of actual.dimensionStyles.entries())
      assert.equal(fileOutsideText.has(style), fileOutsideText.has(expected.dimensionStyles[i]));

    return actual;
  }

  compare(workshop, "workshop DWG");

  for (const [name, drawing] of [
    ["site", site],
    ["kitchen", kitchen],
  ]) {
    compare(readDXFNow(toDXF(drawing), { geometry: true }), name + " DXF");
    compare(readDWGBytes(toDWG(drawing), { geometry: true }).read, name + " DWG");
  }

  const file = "JetBrainsMono-Regular.ttf";

  const face = readTextFont(
    file,
    readFileSync(new URL("../cli/assets/fonts/" + file, import.meta.url)),
  );

  const measured = { name: "NOTE", family: face.family, widthFactor: 1.5, oblique: -0.25 };
  attachTextFont(measured, face);
  const alias = STANDARD_STAND_IN;
  const leader = { textHeight: 1, arrowSize: 0.2, landing: 2, gap: 0.1, scale: 1 };

  const table = {
    data: { textStyle: "Standard", textHeight: 1 },
    horizontalMargin: -0,
    verticalMargin: 0.1,
  };

  const attribute = {
    tag: "TAG",
    at: [1, 2],
    layer: "0",
    style: "STANDARD",
    height: 1,
    rotation: -0,
  };

  const block = {
    name: "Frame",
    base: [-0, 3],
    entities: [],
    attributeDefinitions: [
      attribute,
      {
        ...attribute,
        tag: "FIT",
        align: "fit",
        alignAt: [3, -0],
        prompt: "",
        default: "A",
        valign: "top",
      },
      { ...attribute, tag: "PAIR", align: "aligned", alignAt: [9, 2], style: "NOTE" },
      { ...attribute, tag: "CENTER", align: "center", prompt: "Label", paragraph: { width: 3 } },
    ],
  };

  const read = {
    layers: [
      { name: "0", on: true, plot: true },
      { name: "X|A", xref: true },
      { name: "Trace", color: 3, lineweight: 35, linetype: "HIDDEN", frozen: true, locked: true },
      { name: "Default", lineweight: -1, linetype: "cOntinuous", on: true, plot: true },
    ],
    linetypes: [
      { name: "ByBlock" },
      { name: "BYLAYER" },
      { name: "Continuous" },
      { name: "HIDDEN", description: undefined, pattern: [1, -0, -0.25] },
    ],
    textStyles: [
      { name: "Standard" },
      { name: "Shapes", glyphFile: true },
      { name: "NOTE", font: "C:\\FONTS\\romans.shx" },
      measured,
      { name: "Substitute", family: "Times Extra", widthFactor: 1, oblique: 0 },
    ],
    dimensionStyles: [
      { name: "standard", textStyle: "STANDARD", lineInside: 1 },
      { name: alias },
      { name: alias.toLowerCase() + "-2" },
      {
        name: "Ø",
        lengthUnits: 4,
        arrowheadBlock: "_ARCHTICK",
        suffix: "L=<> ft<>",
        zeros: 3,
        fraction: 1,
        fractionScale: 0.75,
        scale: 2,
        textGap: -0.5,
        textMove: 2,
        lineInside: 1,
        dimensionLineweight: 25,
        extensionLineweight: 0,
      },
      {
        name: "Open",
        lengthUnits: 4,
        zeros: 1,
        fraction: 2,
        fractionScale: 2,
        arrowheadBlock: "_Oblique",
        textLevelOutside: 0,
        textStyle: "NOTE",
        textVertical: 1,
      },
      { name: "Fixed", lengthFactor: -2, zeros: 12, textMove: 1, lineInside: 1, suffix: " mm" },
      { name: "Round", textHeight: 1, arrowSize: 1.9999999, lineInside: 1 },
      { name: "Refused", lengthUnits: 7 },
      { name: "Signed zero", lengthUnits: -0 },
      { name: "Custom", arrowheadBlock: '"odd"' },
    ],
    leaderStyles: [
      {
        ...leader,
        name: "STANDARD",
        arrowheadBlock: "_Open",
        shaft: "curved",
        scale: 2,
        textStyle: "NOTE",
        direction: 1,
        attachment: 8,
        frame: true,
      },
      { ...leader, name: alias, attachment: 30 },
      { ...leader, name: "standard", shaft: "none" },
      { ...leader, name: "A-É", shaft: "none" },
      { ...leader, name: "a-é" },
      { ...leader, name: "Other", arrowheadBlock: "custom", shaft: "none" },
      { ...leader, name: "Disk", attachment: 0, arrowheadBlock: "_dOt" },
      { ...leader, name: "Tip", attachment: 4, arrowheadBlock: "_None" },
    ],
    tableStyles: [
      { ...table, name: "Standard" },
      { ...table, name: "List", data: { textStyle: "NOTE", textHeight: 2 } },
    ],
    blocks: [block, { name: "*A", anonymous: true }],
  };

  const result = compare(read, "file styles, attributes and colliding aliases");
  assert.equal(result.aliases.get("dimensionStyles:standard"), alias + "-3");
  assert.equal(result.aliases.get("leaderStyles:standard"), alias + "-2");
  assert.equal(result.aliases.get("tableStyles:standard"), alias);
  assert.equal(textFontOf(result.textStyles[1]), face);
  assert.equal(fileOutsideText.has(result.dimensionStyles[0]), true);
  assert.notEqual(result.blocks[0].base, block.base);
  assert.notEqual(result.blocks[0].attributes[0].at, attribute.at);
  assert.notEqual(result.linetypes[0].pattern, read.linetypes[3].pattern);
  compare(
    { ...read, leaderStyles: undefined, dimensionStyles: [{ name: "Standard", lengthUnits: 9 }] },
    "reserved undrawn style",
  );
  compare(
    { ...read, dimensionStyles: Array.from({ length: 350 }, (_, i) => ({ name: "D" + i })) },
    "exact-size retry",
  );

  const reject = () => assert.fail("observed non-data table");
  const unsafe = (input) => assert.equal(editFileTables(reject, input), undefined);
  unsafe({
    ...read,
    get layers() {
      return reject();
    },
  });
  unsafe({ ...read, blocks: new Proxy([], { get: reject }) });
  unsafe({ ...read, blocks: [Object.defineProperty({ ...block }, "base", { get: reject })] });
  unsafe({ ...read, blocks: Object.assign([block], { filter: reject }) });
  unsafe({
    ...read,
    textStyles: [
      {
        get name() {
          return reject();
        },
      },
    ],
  });
  unsafe({ ...read, layers: Object.assign([], { filter: reject }) });
  unsafe({ ...read, dimensionStyles: [{ name: "D", textGap: NaN }] });
  unsafe({ ...read, layers: [{ name: "\ud800" }] });
  assert.equal(editFileTables(native, { ...read, blocks: [{ ...block, base: [1] }] }), undefined);
  assert.equal(
    editFileTables(native, { ...read, leaderStyles: [{ name: "Missing fields" }] }),
    undefined,
  );
}
