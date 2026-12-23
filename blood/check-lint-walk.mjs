import assert from "node:assert/strict";
import { lint } from "../src/index.ts";
import { lintLimitCases } from "./lint-limit-cases.mjs";

const line = { kind: "line", layer: "0", from: [0, 0], to: [1, 1] };
const at = (block, x = 0) => ({ kind: "insert", block, layer: "0", at: [x, 0] });
const base = { format: 0, units: "ft", dxf: "R2018", layers: [{ name: "0", color: 7 }] };
const tree = [{ name: "T0", base: [0, 0], entities: [line] }];

for (let i = 1; i <= 20; i++) {
  const child = tree[i - 1].name;
  tree.push({ name: "T" + i, base: [0, 0], entities: [at(child), at(child, 1)] });
}

function drawing(branches, x = 1e-310, entities = [at("P", 100)]) {
  const q = { name: "Q", base: [0, 0], entities: [{ ...line, to: [x, 1] }] };
  const p = { name: "P", base: [0, 0], entities: [at("Q"), ...branches.map((i) => at("T" + i))] };

  return { ...base, blocks: [...tree, q, p], entities };
}

export function checkLintWalk(call) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  function compare(label, d, stopped) {
    const source = JSON.stringify(d);
    const expected = lint(JSON.parse(source));
    assert.equal(
      expected.some((item) => item.rule === "check-capped"),
      stopped,
      label,
    );
    const output = call("tsdraft_lint", encoder.encode(source), 8192, true);
    assert.ok(output, label + " declined");
    assert.deepEqual(JSON.parse(decoder.decode(output)), expected, label);
  }

  compare("a million plain lines", { ...base, blocks: tree, entities: [at("T20")] }, false);
  compare("rough child in a translated tree", drawing([19, 18]), true);
  compare("smallest subnormal", drawing([19], Number.MIN_VALUE), true);
  compare("smallest normal", drawing([19], 2 ** -1022), false);
  compare("rough but affordable", drawing([17]), false);
  compare(
    "earlier direct walks consume the budget",
    drawing([17], 1e-310, [at("T17"), line, at("P")]),
    true,
  );
  compare(
    "earlier cached boxes leave the walk budget intact",
    drawing([17], 1e-310, [at("T20"), at("P")]),
    false,
  );
  const sheet = { name: "East", paper: "ANSI A", viewports: [], entities: [line, at("P")] };
  compare(
    "shared model and layout walks",
    { ...drawing([17], 1e-310, [at("T17")]), layouts: [sheet] },
    true,
  );
  const nested = drawing([19], 1e-310, [at("Outer")]);
  nested.blocks.push({ name: "Outer", base: [0, 0], entities: [at("P", 10)] });
  compare("rough propagates after a translation hides the tiny endpoint", nested, true);
  const scaled = drawing([19], 2 ** -1022);
  scaled.blocks.at(-1).entities[0].scale = [0.5, 1];
  compare("scaling enters subnormal range", scaled, true);
  const inside = drawing([19], 1);
  inside.blocks.at(-2).entities.push({ ...line, to: [1e-310, 1] });
  compare("subnormal inside the box is not a corner", inside, false);
  // Tn enters 2^(n+1)-1 blocks. Each branch adds 16 to the allowance.
  // These nine branches leave the walk nine steps over. Each extra T3
  // enters 15 blocks and adds 16, moving it one step toward the limit.
  const edge = [17, 16, 15, 14, 12, 9, 6, 4, 4];

  for (const extra of [8, 9, 10]) {
    compare(
      "walk limit with " + extra + " small branches",
      drawing([...edge, ...Array(extra).fill(3)]),
      extra < 9,
    );
  }

  for (const [name, [d, stopped]] of Object.entries(lintLimitCases())) compare(name, d, stopped);
}
