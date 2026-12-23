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

function* cases() {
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

export function checkLintScaled(call) {
  const decoder = new TextDecoder();
  let count = 0;

  for (const drawing of cases()) {
    const text = JSON.stringify(drawing);

    const reply = requestBytes(
      call,
      "tsdraft_lint_input",
      Buffer.from(text),
      4096,
      32 * 1024 * 1024,
    );

    assert.ok(reply, text);
    assert.deepStrictEqual(JSON.parse(decoder.decode(reply)), lint(JSON.parse(text)), text);
    count++;
  }

  console.log("Scaled dimension and leader lint matched " + count + " direct requests.");
}
