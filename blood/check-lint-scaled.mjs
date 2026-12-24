// Exercise lint's unchecked JSON entry directly so no adapter can substitute
// the TypeScript report for a refusal from the port.
import assert from "node:assert/strict";
import { lint } from "../src/index.ts";
import { requestBytes } from "./response.mjs";

const base = { format: 0, dxf: "R2018", units: "in", layers: [{ name: "0", color: 7 }] };

const mark = {
  name: "D",
  textHeight: 0.1,
  arrowSize: 0.1,
  extensionOffset: 0.05,
  extensionBeyond: 0.1,
  textGap: 0.05,
  precision: 2,
  arrowhead: "architectural-tick",
};

const note = { name: "N", textHeight: 0.2, arrowSize: 0.12, landing: 0.3, gap: 0.08 };
const origin = [0, 0];

const linear = {
  kind: "linear-dimension",
  from: origin,
  to: [30, 0],
  line: [0, 1],
  textAt: [5, 3],
  textMove: "free",
};

const aligned = {
  kind: "aligned-dimension",
  from: origin,
  to: [30, 40],
  offset: 2,
  textBelow: "EQUAL",
};

const arc = {
  kind: "arc-length-dimension",
  center: origin,
  startAngle: 30,
  endAngle: 120,
  radius: 10,
  at: [0, 13],
};

const ordinate = {
  kind: "ordinate-dimension",
  origin,
  feature: [10, 5],
  axis: "x",
  leaderEnd: [10, 15],
  textAt: [11, 18],
  textMove: "leader",
};

const dimensions = [
  linear,
  aligned,
  arc,
  ordinate,
  { kind: "angular-dimension", vertex: origin, from: [1, 0], to: [1, 1], at: [0.5, 0.2] },
  { kind: "diameter-dimension", center: origin, point: [-3, 4], textFromCenter: -1 },
  { kind: "radius-dimension", center: origin, point: [3, 4], textFromCenter: 2 },
  {
    kind: "jogged-radius-dimension",
    center: origin,
    point: [30, 40],
    start: [25, 20],
    jog: [27, 30],
  },
];

const leader = {
  kind: "leader",
  layer: "0",
  style: "N",
  shafts: [[origin]],
  at: [3, 1],
  text: ["NOTE"],
};

function dimension(entity, style = {}) {
  return {
    ...base,
    dimensionStyles: [{ ...mark, ...style }],
    entities: [{ layer: "0", style: "D", ...entity }],
  };
}

function callout(fields, style = {}) {
  return { ...base, leaderStyles: [{ ...note, ...style }], entities: [{ ...leader, ...fields }] };
}

function polar(radius, degrees) {
  const turn = (degrees * Math.PI) / 180;

  return [radius * Math.cos(turn), radius * Math.sin(turn)];
}

function* cases() {
  yield* measured();

  for (const scale of [-1e103, -1, 0, 1e-14, 1e-6, 1e16, 1e99, 1e100, 1e103]) {
    for (const entity of dimensions) yield dimension({ ...entity, scale });
    yield dimension({ ...aligned, scale }, { arrowhead: "closed-filled" });
    yield callout({ side: "left" }, { scale });
  }

  for (const sign of [-1, 1]) {
    const far = sign * 1e99;
    yield dimension({ ...arc, startAngle: far });
    yield dimension({ ...arc, endAngle: far });
    yield dimension({ ...aligned, offset: far });
    yield dimension({
      kind: "diameter-dimension",
      center: origin,
      point: [3, 4],
      textFromCenter: far,
    });
  }

  yield dimension(linear, { lineExtension: 1e99 });
  yield dimension({ ...ordinate, scale: -1e103 }, { textGap: 0.125 });
  yield dimension({ ...linear, scale: 1e103 }, { arrowhead: "closed-filled", arrowSize: 0.505951 });
  yield callout({ side: "above", width: 1e99 });
  yield callout({ side: "left", landing: 1e99 });
  yield callout({ attachment: "last-line", textHeight: 1e99 });
  yield callout({ side: "left", gap: 8e99 });
  yield callout({ arrowSize: 9.99e99, at: [3, 0.5] });
  yield callout({ gap: 8e99 }, { scale: 10 });
  yield callout({ side: "right", gap: 8e99, farShafts: [[[20, 12]]] });

  for (const radius of [0.35, 8]) {
    yield {
      ...callout({ text: undefined, block: "KEY" }, { blockScale: 1e99 }),
      blocks: [{ name: "KEY", entities: [{ kind: "circle", layer: "0", center: origin, radius }] }],
    };
  }

  // A bad style or an earlier entity issue can suppress a picture error.
  // The independent scale check still runs, including in release 12.
  for (const value of [null, false, "bad", -1, 1e-14, 1e103]) {
    yield dimension({ ...linear, scale: 1e103 }, { textHeight: value });
    yield dimension({ ...aligned, scale: -1 }, { scale: value });
    yield callout({ gap: 1e99 }, { arrowSize: value });
    yield callout({ width: -1, textHeight: 1e99 }, { scale: value });
  }

  yield dimension({ ...linear, scale: 1e103, textBelow: "BAD" });
  yield { ...dimension({ ...linear, scale: 1e103 }), dxf: "R12" };
  yield { ...callout({ gap: 1e99 }), dxf: "R12" };
}

// A paragraph's codes, and how much room an arc, a fraction of an inch and a
// hatch's lines need.
function* measured() {
  for (const value of [
    "\\T2;a",
    "a\\X b",
    "\\M+1abcd",
    "\\m+1abcd",
    "\\Oover\\o",
    "\\W0;a",
    "\\H-1;a",
    "\\Q90;a",
    "\\A3;a",
    "\\C300;a",
    "\\c-1;a",
    "\\Zb",
    "\\H2",
    "\\fArial|q1;a",
    "\\fArial|b0|b1;a",
    "\\pz1;a",
  ]) {
    const paragraph = { kind: "paragraph", layer: "0", at: origin, height: 0.2, rotation: 0 };
    yield { ...base, entities: [{ ...paragraph, value }] };
  }

  // An arc all but a whole turn round, and arrowheads too small for the angles
  // of an arc to tell their ends apart.
  const around = { kind: "angular-dimension", vertex: origin, from: [1e6, 0], at: [-1, 0] };
  yield dimension({ ...around, to: polar(1e6, 359.9999999) });
  yield dimension(
    { ...around, to: polar(1e6, 0.001), at: polar(1000, 0.0005) },
    { arrowhead: "closed-filled", arrowSize: 1e-6, textPlacement: "centered" },
  );

  const closed = { arrowhead: "closed-filled" };
  const styles = [closed, { ...closed, textPlacement: "centered" }, { textPlacement: "centered" }];

  for (const sweep of [1, 3, 5, 10, 20, 80, 200, 350, 358]) {
    for (const reach of [0.2, 0.5, 1, 5]) {
      const at = polar(reach, sweep / 2);
      const to = polar(3, sweep);
      const angle = { kind: "angular-dimension", vertex: origin, from: [3, 0], to, at };
      const length = { ...arc, startAngle: 0, endAngle: sweep, at: polar(10 + reach, sweep / 2) };

      for (const style of [...styles, { ...closed, textFit: "outside" }]) {
        yield dimension(angle, style);
        yield dimension(length, style);
      }
    }
  }

  for (const feetInchZeros of ["inches", "feet", "both", "neither"]) {
    for (const fraction of ["inline", "stacked", "diagonal"]) {
      const style = { units: "architectural", precision: 4, feetInchZeros, fraction };

      for (const length of [0.4375, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.0625, 1.2, 12, 12.5]) {
        const entity = { ...linear, to: [length, 0], textAt: undefined, textMove: undefined };
        yield dimension(entity, { ...style, textPlacement: "centered" });
      }
    }
  }

  const points = [origin, [20, 0], [20, 7], [0, 7]];

  for (const angle of [0, 30, 200]) {
    const pattern = { spacing: 1.3e-5, angle, crossed: angle === 30 };
    yield { ...base, entities: [{ kind: "hatch", layer: "0", loops: [{ points }], pattern }] };
  }
}

export function checkLintScaled(call) {
  const decoder = new TextDecoder();
  const limit = 32 * 1024 * 1024;
  let count = 0;

  function answer(text) {
    const reply = requestBytes(call, "tsdraft_lint_input", Buffer.from(text), 4096, limit);

    return reply && JSON.parse(decoder.decode(reply));
  }

  for (const drawing of cases()) {
    const text = JSON.stringify(drawing);
    assert.deepStrictEqual(answer(text), lint(JSON.parse(text)), text);
    count++;
  }

  // A shaft its style curves can pass the largest coordinate between points
  // that do not. Blood may leave that to TypeScript, but not call it sound.
  const bent = [[origin, [1e99, 9.9e99], [3e99, 9.9e99]]];

  for (const side of ["left", "right", "above"]) {
    const drawing = callout({ side, shafts: bent }, { shaft: "curved", landing: 9e99 });
    const expected = lint(drawing);
    assert.equal(expected.length, 1);
    assert.deepStrictEqual(answer(JSON.stringify(drawing)) ?? expected, expected);
  }

  console.log("Scaled dimension and leader lint matched " + count + " direct requests.");
}
