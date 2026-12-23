import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as reference from "../src/index.ts";
import { changesAPI } from "./changes-api.mjs";

export function checkChangesAPI(call) {
  let completed = 0;

  const api = changesAPI((symbol, ...args) => {
    assert.equal(symbol, "tsdraft_changes");
    const answer = call(symbol, ...args);

    if (answer?.length && answer.length !== 4) completed++;

    return answer;
  });

  const methods = new Set(Object.keys(api));

  function compare(op, ...args) {
    const before = completed;
    const result = api[op](...args);
    assert.deepEqual(result, reference[op](...args), op);
    assert.equal(completed - before, 1, op + " should complete in Blood");
    methods.delete(op);

    return result;
  }

  const layer = { name: "Main", color: 2, trueColor: 0xabcd, meta: {} };

  const textStyles = [
    { name: "Body", font: "Arial" },
    { name: "Old", font: "example.shx" },
  ];

  const read = {
    layers: [layer, { name: "MAIN" }, { name: "Test" }],
    linetypes: [{ name: "Center" }],
    textStyles,
    model: { entities: [] },
    layouts: [],
    blocks: [],
  };

  const small = {
    layers: read.layers,
    get model() {
      throw new Error("unrelated model");
    },
  };

  assert.equal(api.layerNamed(small, "main"), layer);
  assert.equal(compare("layerNamed", read, "MAIN"), layer);
  compare("layerNamed", read, "missing");

  for (const name of ["bylayer", "BYblock", "CENTER", "?"]) compare("linetypeNamed", read, name);
  compare("attributeNamed", 'My "Tag"\n', "AA");
  compare("attributeNamed", "中".repeat(5000), "AA");
  compare("layerNamed", { layers: [{ name: "Ångström" }] }, "ångström");

  for (const changes of [
    {},
    {
      frozen: true,
      plot: false,
      on: false,
      locked: true,
      lineweight: "Default",
      linetype: "center",
    },
    { color: 6 },
    { trueColor: 0x8041ff, color: 7 },
  ]) {
    const out = compare("changedLayer", layer, changes, read);
    assert.equal(out.meta, layer.meta);
    assert.notEqual(out, layer);
  }

  const viewport = {
    width: 20,
    height: 10,
    center: [5, 2],
    viewCenter: [1, 3],
    ratio: 1,
    viewHeight: 10,
    frozenLayers: ["Main", "OLD"],
  };

  const center = [1, 2];

  for (const c of [
    {},
    { ratio: 3 },
    { center, corner: [3, 9], width: 33, height: 4, twist: 30, on: false, ratio: 7 },
    { height: 22 },
    { freeze: ["Main", "test", "other", "OTHER"], thaw: ["OLD"] },
  ]) {
    const out = compare("changedViewport", viewport, c, read);

    if (c.center) assert.notEqual(out.viewCenter, c.center);
    else assert.equal(out.viewCenter, viewport.viewCenter);

    if (!c.freeze) assert.equal(out.frozenLayers, viewport.frozenLayers);
  }

  for (const value of ["", "😀\\M+103FF\\m+50000\\m+61234", "\\P{\\Labc\\l}\\S1/2;"])
    compare("storedLength", value);

  for (const value of ["plain", "a\\Pb", "{\\Lbig\\l} \\S3/4;", "A\\~B", "{\\C4;red}"])
    compare("paragraphReads", value);

  for (const change of [
    "a\\Pb",
    "{\\C4;red}",
    "a\nb",
    { replace: ["old", "new\n{note}"] },
    { replace: ["bad", ""] },
    { replace: ["a", "x"] },
  ]) {
    compare("changedParagraph", "a old a", change);
  }

  const stored = "\\pxi-3,l3,tr3;- FIRST\\P- SECOND";

  for (const value of [
    "\\pxi-3,l3,tr3;- ONE\\P- TWO",
    "- ONE\\P\\pxi-3,l3,tr3;- TWO",
    "\\pxi-3,l4,tr3;- ONE",
    "\\pqc;ONE\\P\\pqr;\\pqj;\\pqd;\\pql;TWO",
  ])
    compare("changedParagraph", stored, value);
  compare("changedParagraph", "PLAIN", "\\ptr3;X");

  for (const length of [256, 257]) {
    const property = "\\px" + ",".repeat(length - 4) + "tr3;";
    compare("changedParagraph", property + "A", property + "B");
  }

  for (const edit of [
    { replace: ["\ud83d", "X"] },
    { replace: ["\ude00B", "X"] },
    { replace: ["B", "\ud83d\n\ude00"] },
    { replace: ["B", "😀{a}\n\udc00"] },
    { replace: ["B", "\f\udc00"] },
    "\udc00",
    "😀\ud800",
  ])
    compare("changedParagraph", "A😀B", edit);

  const line = {
    kind: "line",
    layer: "Test",
    color: 7,
    trueColor: 1,
    colorBook: "Book",
    linetypeScale: 2,
    linetype: "Center",
    lineweight: 15,
    start: [1, 2],
  };

  for (const c of [
    {},
    { layer: "MAIN", linetype: "byblock", color: 256, lineweight: "ByBlock", linetypeScale: 1 },
    { trueColor: 0x4422ff, linetype: "bylayer", lineweight: "ByLayer" },
    { linetype: "unknown", lineweight: "Default" },
  ]) {
    assert.equal(compare("changedEntity", line, c, read).start, line.start);
  }

  for (const c of [
    { text: "bad" },
    { height: 2 },
    { width: 2 },
    { boxHeight: 0 },
    { attributes: {} },
  ])
    compare("changedEntity", line, c, read);

  const t = {
    kind: "text",
    style: "body",
    value: "old",
    height: 2,
    stored: [2, 3],
    alignAt: [45, 14],
    rotation: 30,
    widthFactor: 1,
  };

  for (const fields of [
    {},
    { align: "center" },
    { align: "right", valign: "bottom" },
    { align: "middle" },
    { align: "fit" },
    { align: "aligned" },
    { align: "center", backward: true },
    { align: "center", style: "Old" },
    { align: "right", style: "Missing" },
  ]) {
    const before = { ...t, ...fields };
    const placement = compare("placedText", before, "ABC", 3, textStyles);
    compare("storedStartProblem", "Text", false, before, { value: "ABC", height: 3 }, textStyles);

    const out = compare(
      "changedEntity",
      before,
      { text: { replace: ["old", "ABC"] }, height: 3 },
      read,
    );

    if (placement) {
      assert.equal(out.at, out.stored);

      if ([undefined, "aligned", "fit"].includes(fields.align))
        assert.equal(placement.stored, before.stored);
    } else assert.equal(out.at, before.alignAt);
  }

  compare(
    "storedStartProblem",
    "Attribute",
    true,
    { ...t, align: "right" },
    { value: " AA", height: 2 },
    textStyles,
  );
  const paragraph = { kind: "mtext", height: 1, value: "some", fieldText: "field", width: 2 };

  for (const c of [
    { height: 2 },
    { text: "new", width: 4 },
    { text: { replace: ["not here", ""] } },
  ])
    compare("changedEntity", paragraph, c, read);

  const insert = {
    kind: "insert",
    attributes: [
      { ...t, tag: "A" },
      { ...paragraph, tag: "B", paragraph: {} },
      { ...t, tag: "C" },
    ],
    tags: { A: true, B: true },
  };

  const updated = compare("changedEntity", insert, { attributes: { a: "next", b: "" } }, read);
  assert.equal(updated.attributes[0].stored, t.stored);
  assert.equal(updated.attributes[1].paragraph, insert.attributes[1].paragraph);
  assert.equal(updated.attributes[2], insert.attributes[2]);

  for (const attributes of [{ missing: "" }, { A: "a\nb" }, { A: "new", a: "next" }, {}])
    compare("changedEntity", insert, { attributes }, read);
  compare(
    "changedEntity",
    { ...insert, attributes: [...insert.attributes, { ...t, tag: "a" }] },
    { attributes: { A: "new" } },
    read,
  );

  const note = {
    kind: "multileader",
    text: "Old",
    textStyle: "Body",
    textHeight: 2,
    width: 0,
    textAt: [10, 20],
    direction: [1, 0],
    textAttachment: 1,
    roots: [{}],
    attachments: { left: 2, right: 4 },
    boxHeight: 12,
  };

  for (const fields of [
    {},
    { direction: [-1, 0], textAttachment: 3 },
    { vertical: true },
    { vertical: true, direction: [-1, 0], textAttachment: 2 },
    { roots: [] },
    { textAttachment: 3 },
    { textStyle: "Old" },
    { attachments: { left: 8, right: 8 } },
  ]) {
    const n = { ...note, ...fields };
    compare("notePlacement", n, { ...n, text: "New\\Pnote", textHeight: 3 }, read);
    compare("changedEntity", n, { text: "New\\Pnote", height: 3 }, read);
  }

  const file = "JetBrainsMono-Regular.ttf";

  const face = reference.readTextFont(
    file,
    readFileSync(new URL("../cli/assets/fonts/" + file, import.meta.url)),
  );

  const attached = reference.withTextFonts(
    {
      ...read,
      textStyles: ["Body", "Other"].map((name) => ({ name, font: file, family: face.family })),
    },
    [face],
  );

  const above = { ...note, text: "II", textHeight: 0.73, width: 5, vertical: true };
  const longer = { ...above, text: "IIII" };
  const placed = compare("notePlacement", above, longer, attached);
  assert.notDeepEqual(placed, reference.notePlacement(above, longer, read));
  compare("notePlacement", above, { ...longer, textStyle: "Other" }, attached);
  compare("notePlacement", above, { ...longer, text: "IIII\\PIIII" }, attached);
  compare("notePlacement", above, { ...longer, text: "中" }, attached);

  const precise = {
    ...read,
    textStyles: [{ ...textStyles[0], widthFactor: 1.0123456789, oblique: 2.3456789 }],
  };

  for (const fields of [{ vertical: true }, { direction: [-1, 0], textAttachment: 3 }]) {
    const n = { ...note, ...fields, textHeight: 1 / 7, width: 10 / 3 };
    const text = "Second\\Pline";
    compare("notePlacement", n, { ...n, text, textHeight: 1 / 3, width: 8 / 7 }, precise);
    compare("changedEntity", n, { text, height: 1 / 3, width: 8 / 7 }, precise);
  }

  for (const c of [{ text: "" }, { boxHeight: 0 }, { text: "a".repeat(5001) }])
    compare("changedEntity", note, c, read);

  for (const fields of [{ block: "B" }, { text: "" }, { roots: [{}, {}] }, { direction: [0, 1] }])
    compare("changedEntity", { ...note, ...fields }, { text: "test" }, read);
  assert.deepEqual([...methods], []);

  // Property codes that the text is allowed to retain depend on the
  // paragraph number. An unknown font code can be authorized by the file.
  for (const [before, after] of [
    ["abc", "\\pabc;X"],
    ["\\pabc;Y", "\\pabc;Z"],
    ["", "\\fUnknown;NEW"],
  ]) {
    assert.deepEqual(
      api.changedParagraph(before, after),
      reference.changedParagraph(before, after),
    );
  }

  const code = "\\fExampleFont;A";
  const custom = { ...read, model: { entities: [{ ...paragraph, value: code }] } };
  assert.deepEqual(
    api.changedEntity(paragraph, { text: code }, custom),
    reference.changedEntity(paragraph, { text: code }, custom),
  );

  const badRead = {
    ...read,
    get model() {
      throw new Error("file font scan");
    },
  };

  assert.throws(
    () => api.changedEntity(paragraph, { text: { replace: ["absent", ""] } }, badRead),
    /file font scan/,
  );
  assert.throws(
    () => api.changedEntity(insert, { attributes: { A: "bad\nvalue" } }, badRead),
    /file font scan/,
  );
  compare("changedEntity", insert, { attributes: { NO: "A" } }, badRead);

  const proxy = new Proxy(read, {
    getOwnPropertyDescriptor() {
      throw new Error("descriptor trap");
    },
  });

  assert.equal(api.layerNamed(proxy, "main"), layer);
  assert.equal(api.paragraphReads("\\😀"), reference.paragraphReads("\\😀"));
  const fallback = changesAPI(() => assert.fail("expected host fallback"));
  let reads = 0;
  assert.equal(
    fallback.layerNamed(
      {
        get layers() {
          reads++;

          return read.layers;
        },
      },
      "main",
    ),
    layer,
  );
  assert.equal(reads, 1);
  assert.equal(fallback.storedLength("\ud800"), 1);
  assert.throws(() => fallback.changedParagraph("test", undefined), TypeError);

  const live = {
    get replace() {
      reads++;

      return ["B", "\ud800"];
    },
  };

  const bad = { replace: ["B", "\ud800"] };
  assert.deepEqual(fallback.changedParagraph("AB", live), reference.changedParagraph("AB", bad));
  assert.equal(reads, 2);

  // The quoted needle itself cannot be encoded as a Blood string.
  const broken = { replace: ["\ud83d", "X"] };

  for (const text of ["A😀B😀", "plain", "\\S1/2;😀"]) {
    assert.deepEqual(api.changedParagraph(text, broken), reference.changedParagraph(text, broken));
  }

  assert.throws(() => fallback.layerNamed(null, "main"), TypeError);
  assert.deepEqual(
    fallback.changedViewport(viewport, { height: NaN }, read),
    reference.changedViewport(viewport, { height: NaN }, read),
  );
}
