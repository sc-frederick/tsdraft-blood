import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as ref from "../src/index.ts";
import { LEADER_ATTACHMENTS } from "../src/rules.ts";
import { textFontOf } from "../src/text-font.ts";
import { leaderAPI } from "./leader-api.mjs";

export function checkLeaderAPI(call) {
  let completed = 0,
    pictures = 0,
    retries = 0,
    guarded = 0;

  const decoder = new TextDecoder();

  const api = leaderAPI((symbol, input, ...args) => {
    assert.equal(symbol, "tsdraft_leader");
    const result = call(symbol, input, ...args);

    if (result?.length === 4) retries++;
    else if (result?.length) {
      completed++;

      if (input[0] === 123 && JSON.parse(decoder.decode(input)).op === "picture") pictures++;
    }

    return result;
  });

  function check(name, ...args) {
    const expected = ref[name](...args);
    const before = completed;
    const actual = api[name](...args);
    assert.deepEqual(actual, expected);
    assert.ok(completed > before, name + " should run in Blood");

    return actual;
  }

  const style = { name: "S", textHeight: 0.1, arrowSize: 0.12, landing: 0.2, gap: 0.05, scale: 2 };

  const leader = {
    kind: "leader",
    layer: "0",
    style: "S",
    text: ["ONE", "TWO", "THREE"],
    at: [10, 5],
    shafts: [
      [[6, 2]],
      [
        [7, 0],
        [9, 1],
      ],
    ],
  };

  const far = [
    [
      [15, 9],
      [14, 5],
    ],
    [[17, 2]],
  ];

  function picture(fields = {}, overrides = {}, font) {
    const before = pictures;

    const result = check(
      "leaderPicture",
      { ...leader, ...fields },
      { ...style, ...overrides },
      font,
    );

    assert.equal(pictures, before + 1);
    assert.equal(result.note.at, result.location);

    if (result.landing) assert.equal(result.landing[0], result.connection);

    if (result.farLanding) assert.equal(result.farLanding[0], result.farConnection);

    if (!result.curved && !fields.shafts) assert.equal(result.shafts[1].at(-1), result.connection);

    return result;
  }

  picture();
  picture({ shafts: [] });
  picture({ at: [-0.0000001, -0], shafts: [[[0, -0.0000001]]], landing: -0, arrowSize: 0, gap: 0 });
  picture({ text: [""], arrowSize: 0, landing: 0, frame: true });
  picture(
    {
      text: ["LOWER CASE", "fixings ø12", "next"],
      width: 2.6,
      textStyle: "Wide",
      mask: { color: 255 },
    },
    { scale: 0.3333335 },
    { font: "Arial", obliqueAngle: -18, widthFactor: 1.3 },
  );
  picture(
    {
      at: [-15.8123642, 20.4593885],
      shafts: [
        [
          [10, 30],
          [50, 5],
        ],
      ],
      farShafts: far,
    },
    { arrowhead: "open", shaft: "curved", direction: "vertical" },
  );
  picture(
    {
      text: ["SMALL NOTE"],
      at: [-9, 0],
      shafts: [
        [
          [3, 0],
          [-2, 0],
        ],
      ],
      side: "left",
      frame: false,
    },
    { arrowhead: "none", frame: true },
  );
  picture(
    { text: ["yesterday", "TODAY"], at: [0, 0], shafts: [[[0, 0]]], side: "above" },
    { arrowhead: "dot" },
  );
  picture({ text: ["No backing plate"], landing: 0, gap: 0 }, { scale: 0.01 });
  picture(
    { text: ["MATERIAL", "SAFETY"], verticalAttachment: "line" },
    { direction: "vertical", scale: 1.5 },
  );

  picture({ shafts: [[], [[10, 5]]], arrowSize: 0 });
  picture({ text: ["", "SLOPE 2%", ""], frame: true, mask: true });

  for (const attachment of LEADER_ATTACHMENTS) {
    check("attachmentCode", attachment);
    check("leaderAttachment", { attachment }, { attachment: "middle" });
    check("leaderAttachment", {}, { attachment });
    picture({ attachment, side: "left", farShafts: far });
    picture(
      { width: 1.2, attachment, mask: { color: 4, offsetFactor: 1.25 } },
      { textStyle: "N" },
      { font: "Arial", widthFactor: 0.9, obliqueAngle: 15 },
    );
  }

  check("attachmentCode", "bogus");
  check("leaderAttachment", {}, {});
  check("leaderVerticalAttachment", {}, {});
  check("leaderVerticalAttachment", {}, { verticalAttachment: "line" });
  check(
    "leaderVerticalAttachment",
    { verticalAttachment: "center" },
    { verticalAttachment: "line" },
  );

  for (const side of ["above", "below", "left", "right"]) {
    for (const wraps of [true, false]) {
      check("noteAttachmentPoint", side, wraps);

      const fields = {
        side,
        farShafts: far,
        verticalAttachment: "line",
      };

      if (wraps) fields.width = 2.5;

      picture(fields, { frame: true });
      check("leaderOwnFlags", fields, { direction: "vertical" });
    }
  }

  for (const mode of ["line", "center"]) check("verticalAttachmentCode", mode);

  for (const arrowhead of Object.keys(ref.LEADER_ARROWHEADS)) {
    assert.equal(api.leaderArrowheadInfo(arrowhead), ref.LEADER_ARROWHEADS[arrowhead]);
    check("leaderArrowheadHandles", arrowhead);

    for (const shaft of ["straight", "curved"]) {
      const result = picture({ shaft, farShafts: far }, { arrowhead });
      assert.equal(result.shafts[0].at(-1), result.shafts[1].at(-1));

      if (arrowhead === "none") assert.equal(result.shafts[0][0], result.arrowheads[0].insert.at);
      picture({ shaft, side: "above", farShafts: far }, { arrowhead });
    }
  }

  const repeated = picture({
    side: "above",
    shaft: "curved",
    shafts: [
      [
        [1, 2],
        [1, 2],
        [2, 3],
      ],
      [
        [1, 2],
        [10, 5],
      ],
    ],
  });

  assert.equal(repeated.shafts[0].at(-1), repeated.connection);
  assert.notEqual(repeated.shafts[1].at(-1), repeated.connection);

  for (const font of Object.keys(ref.FONTS))
    picture({ text: ["GAS 2.5 m", "COOLING"], width: 1.7 }, {}, { font });
  picture({ shafts: [[[9.99, 5]]], shaft: "curved" });
  picture({
    shafts: [
      [
        [0, 0],
        [2, 3],
        [2, 3],
        [4, 1],
        [7, -1],
      ],
    ],
    shaft: "curved",
  });
  picture({ text: ["one", "ø A", "5°"] });

  for (const value of [-0, -0.0000001, 0, 0.0000005, 0.2323414989, 1.5555555, 99.999999999]) {
    check("leaderSide", { ...leader, at: [6 - value, 2 - value] }, style);
    check("leaderSide", { ...leader, at: [6 - value, 2 - value] }, { direction: "vertical" });
    check("leaderSizes", { arrowSize: value, landing: value }, { ...style, scale: 1.5167215 });
  }

  check(
    "leaderOwnFlags",
    {
      ...leader,
      frame: false,
      textHeight: 2,
      textStyle: "S",
      shaft: "straight",
      landing: 0,
      gap: 0,
      attachment: "middle",
      arrowSize: 1,
    },
    style,
  );
  check("leaderOwnFlags", { block: "TAG", width: 2 }, { direction: "vertical" });
  check("leaderOwnFlags", {}, { block: "TAG" });

  for (const name of ["S", "Standard", "Étage 03", "notes", "NOTES"])
    check("leaderStyleHandle", name);
  check("leaderStyleDictionaryHandle");
  assert.throws(() => api.leaderStyleHandle("BAD/NAME"), RangeError);
  assert.throws(() => api.leaderArrowheadHandles("wrong"), RangeError);
  const defs = [style, { ...style, name: "s" }, { ...style, name: "TAG", block: "ValVe" }];
  const entities = [leader, { ...leader, block: "BOX" }, { kind: "line" }];

  const drawing = {
    leaderStyles: defs,
    entities,
    layouts: [{ entities: [{ kind: "leader", style: "tag" }] }],
  };

  check("leaderCount", drawing);
  assert.equal(check("findLeaderStyle", drawing, "s"), style);
  check("findLeaderStyle", drawing, "unknown");
  const start = completed;
  const placed = api.leaderPlacesBlock(drawing);
  assert.ok(completed > start);
  const known = ref.leaderPlacesBlock(drawing);
  drawing.entities = [];

  for (const name of ["valve", "BOX", "other"]) assert.equal(placed(name), known(name));
  const attrs = { ID: "45" };
  const symbol = { ...leader, block: "A", text: undefined, attributes: attrs, farShafts: far };

  const blocks = [
    [],
    [
      { kind: "line", from: [0, 0], to: [5, 7] },
      { kind: "circle", center: [4, 2], radius: 1.5 },
    ],
    [
      {
        kind: "polyline",
        points: [
          [0, 0],
          [5, 1],
          [2, 4],
        ],
        closed: true,
        bulges: [1, 0, 0],
      },
    ],
    [{ kind: "arc", center: [1, 1], radius: 5, startAngle: 40, endAngle: 320 }],
    [{ kind: "ellipse", center: [0, 0], majorAxis: [3, 4], ratio: 0.5 }],
    [
      {
        kind: "ellipse",
        center: [12, 3],
        majorAxis: [2.1, 3.7],
        ratio: 0.45,
        startParameter: 45.4,
        endParameter: 234.7,
      },
    ],
    [
      {
        kind: "spline",
        degree: 2,
        knots: [0, 0, 0, 1, 1, 1],
        controlPoints: [
          [0, 2],
          [4, 5],
          [6, 0],
        ],
      },
    ],
    [
      {
        kind: "spline",
        fitPoints: [
          [0, 2],
          [4, 5],
          [6, 0],
          [4, -1],
        ],
      },
    ],
  ];

  for (const items of blocks) {
    const block = { name: "A", base: [1, 2], entities: items };
    const settings = { ...style, blockConnection: "insertion", blockScale: 1.75 };
    const expected = ref.leaderPicture(symbol, settings, undefined, () => block);
    const calls = [];
    const before = completed;

    const got = api.leaderPicture(symbol, settings, undefined, (key) => {
      calls.push(key);

      return block;
    });

    assert.deepEqual(calls, ["A"]);
    assert.deepEqual(got, expected);
    assert.equal(completed, before + 2, "outline and picture should both run in Blood");
    assert.equal(got.block.attributes, attrs);
    assert.notEqual(got.block.at, got.location);
  }

  const make = () => ({
    A: { name: "A", entities: [{ kind: "insert", block: "B", at: [2, 4] }] },
    B: { name: "B", entities: blocks[1] },
  });

  function resolve(engine) {
    const blocks = make(),
      calls = [];

    const lookup = (key) => {
      calls.push(key);

      return blocks[key];
    };

    const first = engine.leaderPicture(symbol, style, undefined, lookup);
    const second = engine.leaderPicture(symbol, style, undefined, lookup);

    return { first, second, calls };
  }

  assert.deepEqual(resolve(api), resolve(ref));
  assert.throws(
    () =>
      api.leaderPicture(symbol, style, undefined, () => {
        throw new Error("lookup");
      }),
    /lookup/,
  );
  let calls = 0;
  const refused = leaderAPI(() => undefined);
  const block = make().B;
  assert.deepEqual(
    refused.leaderPicture(symbol, style, undefined, () => {
      calls++;

      return block;
    }),
    ref.leaderPicture(symbol, style, undefined, () => block),
  );
  assert.equal(calls, 1);
  const reads = [];
  const point = [5, 1];
  Object.defineProperty(point, 0, {
    get() {
      reads.push("before");

      return 5;
    },
  });
  const at = [3, 1];
  Object.defineProperty(at, 0, {
    get() {
      reads.push("at");

      return 3;
    },
  });
  assert.equal(api.leaderSide({ shafts: [[point]], at }, style), "left");
  assert.deepEqual(reads, ["at", "before"]);
  const detail = { kind: "table", style: "T" };
  const held = api.heldByBlock([leader, detail]);
  assert.equal(held[0].shafts, leader.shafts);
  assert.equal(held[1], detail);
  const file = "JetBrainsMono-Regular.ttf";

  const face = ref.readTextFont(
    file,
    readFileSync(new URL("../cli/assets/fonts/" + file, import.meta.url)),
  );

  const supplied = ref.withTextFonts({ textStyles: [{ name: "From file", font: file }] }, [face])
    .textStyles[0];

  assert.ok(textFontOf(supplied));

  const sparse = [[[0, 1]]];
  sparse[2] = [[5, 6]];

  for (const [e, font] of [
    [leader, supplied],
    [leader, { font: "unavailable.shx" }],
    [{ ...leader, shafts: sparse }],
    [{ ...leader, text: ["🚪"] }],
  ]) {
    const before = completed;
    assert.deepEqual(api.leaderPicture(e, style, font), ref.leaderPicture(e, style, font));
    assert.equal(completed, before);
    guarded++;
  }

  assert.ok(retries > 0);
  console.log(
    "Leader API matched " +
      completed +
      " Blood results including " +
      pictures +
      " pictures, " +
      retries +
      " resized replies and " +
      guarded +
      " guarded fallbacks.",
  );
}
