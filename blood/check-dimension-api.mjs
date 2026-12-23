// Compares every public dimension function with the reference, down to signed
// zeros and the order of fields, and requires that Blood gave the answer.
import assert from "node:assert/strict";
import { ARROWHEADS } from "../src/arrowheads.ts";
import { dimensionDrawnProblem, fileOutsideText } from "../src/dimensions.ts";
import { isObjectOrArray } from "../src/guards.ts";
import * as reference from "../src/index.ts";
import { dimensionAPI, dimensionRules } from "./dimension-api.mjs";

const kinds = [
  "linear-dimension",
  "aligned-dimension",
  "radius-dimension",
  "diameter-dimension",
  "jogged-radius-dimension",
  "angular-dimension",
  "arc-length-dimension",
  "ordinate-dimension",
];

const style = {
  name: "PLAN",
  textHeight: 0.125,
  arrowSize: 0.125,
  extensionOffset: 0.0625,
  extensionBeyond: 0.125,
  textGap: 0.0625,
  precision: 2,
};

function generator(seed) {
  let state = seed;

  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;

    return state / 2 ** 32;
  };

  const pick = (values) => values[Math.floor(next() * values.length)];
  const maybe = (value) => (next() < 0.5 ? undefined : value());

  // Round numbers meet the boundaries, and the others the last digits.
  const number = (most) =>
    pick([
      () => Math.round((next() - 0.5) * 2 * most),
      () => Math.round((next() - 0.5) * 16 * most) / 8,
      () => (next() - 0.5) * 2 * most,
      () => pick([0, -0, -0.0000001, 0.0000004]),
    ])();

  const point = (most = 12) => [number(most), number(most)];

  const size = (most) =>
    pick([0, most / 2, most, next() * most, Math.round(next() * 8 * most) / 8]);

  return { maybe, next, number, pick, point, size };
}

// The same style without what the rules for a style refuse.
function soundStyle(look, { pick }) {
  const feet = look.units === "architectural";
  const fraction = feet ? look.fraction : undefined;
  const closed = (look.arrowhead ?? "closed-filled") === "closed-filled";

  const leads =
    (look.textMove ?? look.textFit) === "leader" && (look.textFit ?? "inside") !== "inside";

  return {
    ...look,
    suffix: look.suffix === undefined ? undefined : pick(["", " mm"]),
    suppressZeros: feet ? undefined : look.suppressZeros,
    feetInchZeros: feet ? look.feetInchZeros : undefined,
    fraction,
    fractionScale: (fraction ?? "inline") === "inline" ? undefined : look.fractionScale,
    textPlacement: closed && leads ? "above" : look.textPlacement,
  };
}

const values = [
  "<>",
  "",
  "<> TYP.",
  "%%c<>",
  "A\\X<>",
  "<>\\XMAX.",
  "\\S1/2;",
  "ONE\\PTWO",
  "Ø 5°",
];

function randomStyle({ maybe, pick, size, next }) {
  return {
    name: "RANDOM",
    textHeight: pick([0.1, 0.125, 0.18, 0.3333333, 1]),
    arrowSize: size(0.5),
    extensionOffset: size(0.25),
    extensionBeyond: size(0.25),
    textGap: size(0.25),
    precision: Math.floor(next() * 9),
    scale: maybe(() => pick([1, 2, 0.5, 1.5167215])),
    units: maybe(() => pick(["decimal", "architectural"])),
    prefix: maybe(() => pick(["", "~", "L="])),
    suffix: maybe(() => pick(["", " mm", "\\XREF"])),
    suppressZeros: maybe(() => pick(["leading", "trailing", "both"])),
    feetInchZeros: maybe(() => pick(["inches", "feet", "both", "neither"])),
    measurementScale: maybe(() => pick([1, 25.4, 0.1])),
    fraction: maybe(() => pick(["inline", "stacked", "diagonal"])),
    fractionScale: maybe(() => pick([0.7, 1])),
    angleUnits: maybe(() => pick(["degrees", "degrees-minutes-seconds", "grads", "radians"])),
    anglePrecision: maybe(() => Math.floor(next() * 9)),
    suppressAngleZeros: maybe(() => pick(["leading", "trailing", "both"])),
    arrowhead: maybe(() => pick(Object.keys(ARROWHEADS))),
    lineExtension: maybe(() => size(0.3)),
    textPlacement: maybe(() => pick(["above", "centered"])),
    textFit: maybe(() => pick(["inside", "leader", "outside"])),
    textMove: maybe(() => pick(["line", "leader", "free"])),
    radialText: maybe(() => pick(["aligned", "horizontal"])),
    arcSymbol: maybe(() => pick(["before", "above", "none"])),
    jogAngle: maybe(() => pick([5, 45, 62.5, 90])),
    textStyle: maybe(() => "NOTES"),
    dimensionLineweight: maybe(() => pick([0, 0.18, 2.11])),
    extensionLineweight: maybe(() => pick([0.09, 0.35])),
  };
}

function randomDimension(kind, { maybe, number, pick, point, next }) {
  const drawn = {
    kind,
    layer: "0",
    style: "RANDOM",
    text: maybe(() => pick(values)),
    textBelow: next() < 0.2 ? pick(["", "MIN.", "TWO\\PLINES"]) : undefined,
    scale: maybe(() => pick([1, 3, 0.25])),
    textPlacement: maybe(() => pick(["above", "centered"])),
  };

  const move = { textMove: maybe(() => pick(["line", "leader", "free"])) };

  switch (kind) {
    case "linear-dimension":
      return {
        ...drawn,
        ...move,
        from: point(),
        to: point(),
        line: point(),
        angle: maybe(() => pick([0, 90, -90, 360, 45, number(360)])),
        textAt: maybe(point),
      };
    case "aligned-dimension":
      return {
        ...drawn,
        ...move,
        from: point(),
        to: point(),
        offset: number(5),
        textAt: maybe(point),
      };
    case "angular-dimension":
      return { ...drawn, vertex: point(), from: point(), to: point(), at: point() };
    case "arc-length-dimension":
      return {
        ...drawn,
        center: point(),
        radius: 0.5 + next() * 9,
        startAngle: number(360),
        endAngle: number(360),
        at: point(),
      };
    case "ordinate-dimension":
      return {
        ...drawn,
        ...move,
        origin: point(),
        feature: point(),
        leaderEnd: point(),
        axis: pick(["x", "y"]),
        textAt: maybe(point),
      };
    case "jogged-radius-dimension":
      return { ...drawn, center: point(), point: point(), start: point(), jog: point() };
    default:
      return {
        ...drawn,
        center: point(),
        point: point(),
        textFromCenter: maybe(() => next() * 15),
      };
  }
}

// Each place in a picture that holds the same object as an earlier one.
function shared(picture) {
  const first = new Map();
  const found = [];

  (function walk(value, path) {
    if (!isObjectOrArray(value)) return;

    if (first.has(value)) return void found.push(`${path} is ${first.get(value)}`);
    first.set(value, path);

    for (const key of Object.keys(value)) walk(value[key], `${path}.${key}`);
  })(picture, "picture");

  return found;
}

// Where points fall together, the reference can keep two that Blood joins.
const coincide = new Set(["linear-dimension", "aligned-dimension", "diameter-dimension"]);

export function checkDimensionAPI(call, { count = 480, seed = 1 } = {}) {
  let completed = 0;

  const counted = (symbol, input, ...rest) => {
    assert.equal(symbol, "tsdraft_dimension");
    const reply = call(symbol, input, ...rest);

    if (reply?.length && reply.length !== 4) completed++;

    return reply;
  };

  const api = dimensionAPI(counted);
  const rules = dimensionRules(counted);

  // The problem and the warnings of a dimension as drawn, in the order found.
  function problem(...args) {
    const [expected, actual] = [dimensionDrawnProblem, rules.dimensionDrawnProblem].map((find) => {
      const said = [];
      said.push(find(...args, (message) => said.push(`warning: ${message}`)));

      return said;
    });

    assert.deepStrictEqual(actual, expected, JSON.stringify(args));
    assert.equal(rules.dimensionDrawnProblem(...args), expected.at(-1));

    return expected;
  }

  function same(name, args) {
    const expected = reference[name](...args);
    const actual = api[name](...args);

    try {
      assert.deepStrictEqual(actual, expected);
      // The order of the fields too, which shows in what a caller writes.
      assert.equal(JSON.stringify(actual), JSON.stringify(expected));
    } catch (cause) {
      throw new Error(`${name} differs for ${JSON.stringify(args)}`, { cause });
    }

    return actual;
  }

  function check(name, ...args) {
    const before = completed;
    const actual = same(name, args);
    assert.ok(completed > before, `${name} ran in TypeScript for ${JSON.stringify(args)}`);

    return actual;
  }

  // The same answer or the same error, without an answer from Blood.
  function guarded(name, ...args) {
    const before = completed;
    let expected;

    try {
      reference[name](...args);
    } catch (error) {
      expected = error;
    }

    if (expected) assert.throws(() => api[name](...args), expected);
    else same(name, args);
    assert.equal(completed, before, `${name} should leave ${name} to TypeScript`);
  }

  const random = generator(seed);
  const drawn = new Map(kinds.map((kind) => [kind, 0]));
  const judged = new Map(kinds.map((kind) => [kind, 0]));
  const found = new Set();
  let apart = 0;

  for (let i = 0; i < count; i++) {
    const kind = kinds[i % kinds.length];
    const look = randomStyle(random);
    const dimension = randomDimension(kind, random);
    const font = random.maybe(() => ({ font: "Arial", widthFactor: 0.9, obliqueAngle: 12 }));
    const before = completed;
    const picture = same("dimensionPicture", [dimension, look, font]);
    const points = shared(reference.dimensionPicture(dimension, look, font));

    if (!coincide.has(kind)) assert.deepEqual(shared(picture), points);
    else if (shared(picture).join() !== points.join()) apart++;

    // Some random points measure nothing, which only the reference draws.
    if (completed > before) {
      drawn.set(kind, drawn.get(kind) + 1);
      check("dimensionMeasure", dimension);
      const texts = check("pictureTexts", picture, font);
      assert.equal(texts[0].at, picture.textMiddle);
      assert.equal(texts[1]?.at, picture.below?.middle);

      for (const arc of picture.dimensionArcs) check("dimensionArcPoints", arc);

      if (kind === "arc-length-dimension") check("arcLengthArc", dimension);
    }

    // A style as random as this is mostly one that the rules refuse by itself.
    const sound = soundStyle(look, random);

    const plainly = {
      ...dimension,
      text: random.maybe(() => random.pick(["<> TYP.", "Ø<>", "A LONG NOTE ON <>"])),
      textBelow: random.next() < 0.2 ? "MIN." : undefined,
    };

    const asked = completed;

    for (const message of problem(plainly, sound, font)) found.add(String(message).slice(0, 60));

    if (completed > asked) judged.set(kind, judged.get(kind) + 1);
    problem(dimension, look, font);

    if (kind === "linear-dimension") check("dimensionAngle", dimension);
    check("dimensionFileText", dimension);
    check("dimensionTextMove", look);
    check("dimensionTexts", dimension, random.number(1000), look);
    check("angleNumber", random.next() * 7, look);
  }

  for (const [kind, times] of drawn) {
    assert.ok(times > (0.7 * count) / kinds.length, `Blood only drew ${times} of ${kind}`);
  }

  for (const [kind, times] of judged) {
    assert.ok(times > (0.8 * count) / kinds.length, `Blood only judged ${times} of ${kind}`);
  }

  assert.ok(found.size >= Math.min(12, count / 40), `Only ${found.size} different problems`);
  assert.ok(apart <= 2 + 0.02 * count, `${apart} of ${count} pictures share other points`);

  for (const radians of [0, -0, Math.PI, Math.PI / 4, 0.5235987755982988, 6.283185307179586]) {
    for (const anglePrecision of [undefined, 0, 2, 4, 6, 8, 3.7, -1, 12]) {
      for (const angleUnits of [undefined, "degrees-minutes-seconds", "grads", "radians"])
        check("angleNumber", radians, { angleUnits, anglePrecision });
    }
  }

  for (const angle of [undefined, 0, -0, 360, -360, 359.9999999, -0.0000001, 45.1234567, 720])
    check("dimensionAngle", { angle });

  for (const arrowhead of Object.keys(ARROWHEADS)) check("arrowheadHandles", arrowhead);

  for (const value of ["", "12", "Ø 5°", "\\A1;", "two\nlines", "漢字 😀"])
    check("mtextOfLabel", value);

  for (const name of ["PLAN", "Plan", "Étage 03", "standard"]) check("dimensionStyleHandle", name);

  for (const place of [
    { index: 0 },
    { index: 1200 },
    { index: 4, layout: "Sheet É1" },
    { id: "Door-1", index: 3 },
    { id: "door-1", layout: "A/B", index: -1 },
  ])
    check("dimensionPictureHandles", place);

  const drawing = { dimensionStyles: [style, { ...style, name: "plan" }, { ...style, name: "É" }] };
  assert.equal(check("findDimensionStyle", drawing, "plan"), style);
  assert.equal(check("findDimensionStyle", drawing, "é"), drawing.dimensionStyles[2]);
  check("findDimensionStyle", drawing, "none");
  check("dimensionFileText", {});
  check("dimensionFileText", { text: "" });
  check("dimensionTexts", {}, -2.5, { precision: 1 });

  // The same font twice, and a picture without one, are laid out alike.
  const linear = {
    kind: "linear-dimension",
    layer: "0",
    style: "PLAN",
    from: [0, 0],
    to: [8, 0],
    line: [0, 2],
  };

  const picture = check("dimensionPicture", linear, style);
  assert.equal(picture.dimensionLines[0], picture.dimensionLine);
  assert.equal(picture.arrowheadEntities[1].corners[2], picture.arrowheads[1][0]);
  check("dimensionPicture", linear, style, {});
  check("pictureTexts", picture);
  check("dimensionPicture", { ...linear, to: [-8, -0.0000001] }, { ...style, textStyle: "" });

  // A problem, a warning by itself, a sound one, and rules only the reference applies.
  const across = {
    ...linear,
    kind: "ordinate-dimension",
    origin: [0, 0],
    feature: [3, 2],
    axis: "x",
  };

  // The long axis of an ordinate leader is independent of the value
  // it measures. Check both axes, each shared bend and the last line.
  const large = {
    ...style,
    textHeight: 1,
    arrowSize: 1,
    extensionOffset: 0.5,
    extensionBeyond: 1,
    textGap: 0.5,
  };

  for (const axis of ["x", "y"]) {
    const at = (side, along) => (axis === "x" ? [side, along] : [along, side]);

    for (const [distance, end, look] of [
      [1e12, at(3.0001, 1e12 + 0.0001), large],
      [1e12, at(4, 1e12 + 0.0007), { ...large, arrowSize: 0.00014, extensionOffset: 0 }],
      [1e16, at(3, 1), { ...large, textPlacement: "centered" }],
      [1e16, at(3, 1), large],
      [1e16, at(4, 1), large],
      [-1e24, at(4, 1), large],
    ]) {
      const dim = { ...across, axis, feature: at(3, distance), leaderEnd: end };
      const result = check("dimensionPicture", dim, look);
      assert.deepEqual(shared(result), shared(reference.dimensionPicture(dim, look)));
    }
  }

  for (const [dimension, look, count] of [
    [linear, style, 1],
    [{ ...linear, to: [0.5, 0] }, style, 1],
    [{ ...linear, to: [0, 8] }, style, 1],
    [{ ...across, leaderEnd: [9, 4] }, style, 2],
  ]) {
    const before = completed;
    assert.equal(problem(dimension, look, undefined).length, count);
    assert.ok(completed > before, `Blood left ${JSON.stringify(dimension)} to TypeScript`);
  }

  for (const [dimension, look] of [
    [{ ...linear, angle: 400 }, style],
    [{ ...linear, text: "\\X" }, style],
    [linear, { ...style, prefix: "<>" }],
    [linear, { ...style, jogAngle: 2 }],
  ]) {
    const before = completed;
    problem(dimension, look, undefined);
    assert.equal(completed, before, "A dimension or style refused by itself is the reference's");
  }

  // What Blood can't carry or refuses.
  const lone = "\ud800";
  guarded("mtextOfLabel", lone);
  guarded("dimensionFileText", { text: lone, textBelow: "A" });
  guarded("dimensionStyleHandle", "BAD/NAME");
  guarded("dimensionStyleHandle", "");
  guarded("dimensionPictureHandles", { id: "a b", index: 0 });
  guarded("dimensionPictureHandles", { layout: "Model", index: 0 });
  guarded("dimensionPictureHandles", { index: 1.5 });
  guarded("dimensionPictureHandles", { index: 2 ** 53 });
  guarded("arrowheadHandles", "wrong");
  guarded("angleNumber", NaN, {});
  guarded("dimensionTexts", {}, Infinity, { precision: 1 });
  guarded("dimensionPicture", { ...linear, to: linear.from }, style);
  guarded("dimensionPicture", { ...linear, from: [0, NaN] }, style);
  guarded("dimensionPicture", { ...across, leaderEnd: [4, 1e100] }, style);
  guarded("dimensionPicture", { ...across, leaderEnd: [1e16, 1] }, style);
  guarded("dimensionPicture", linear, { ...style, precision: 9 });
  guarded("findDimensionStyle", {}, "PLAN");
  guarded("dimensionMeasure", { ...linear, to: linear.from });

  const kept = { ...style, textFit: "outside", textMove: "line" };
  fileOutsideText.add(kept);
  guarded(
    "dimensionPicture",
    { ...linear, kind: "radius-dimension", center: [0, 0], point: [3, 1] },
    kept,
  );
  const unjudged = completed;
  problem({ ...linear, kind: "radius-dimension", center: [0, 0], point: [3, 1] }, kept, undefined);
  assert.equal(completed, unjudged, "A style read from a file keeps what its reader noted");
  let reads = 0;

  const live = {
    ...linear,
    get text() {
      reads++;

      return "<> TYP.";
    },
  };

  assert.equal(api.dimensionFileText(live), "<> TYP.");
  assert.equal(reads, 1, "a getter runs once, for the reference");
  assert.throws(() => api.dimensionPicture(undefined, style), TypeError);
  assert.throws(() => api.dimensionTextMove(undefined), TypeError);

  return {
    completed,
    drawn: Object.fromEntries(drawn),
    judged: Object.fromEntries(judged),
    problems: found.size,
  };
}
