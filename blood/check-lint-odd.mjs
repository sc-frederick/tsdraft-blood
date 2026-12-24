// Drawings with a value of the wrong type in them, from the sweep of the library's tests, which
// lint reads through the packet that lint-host.mjs writes.
import assert from "node:assert/strict";
import { BUILT_IN_STANDARD, lint } from "../src/index.ts";
import { cases, replaced } from "../test/shape-sweep.ts";
import { lintAPI } from "./lint.mjs";

const layers = [{ name: "0", color: 7 }];
const line = { kind: "line", layer: "0", from: [0, 0], to: [1, 1] };
const odd = { ...line, layer: "none", from: [0, "0"] };
const drawing = { format: 0, units: "in", dxf: "R2018", layers, entities: [line] };

// One object in many places. lint pays to read a list again and reports a malformed record once.
const shared = [
  { ...drawing, entities: [line, line, { ...line, layer: "none" }] },
  { ...drawing, entities: [odd, odd, line] },
  {
    ...drawing,
    blocks: ["A", "B"].map((name) => ({ name, base: [0, 0], entities: drawing.entities })),
  },
];

/** Compares every `step`th case with the reference, and counts those that Blood answers. */
export function checkLintOdd(call, step = 97) {
  let answered = 0;
  let total = 0;
  let reply;

  const api = lintAPI((symbol, input, size, optional) => {
    const output = call(symbol, input, size, optional);
    reply = output !== undefined;

    return output;
  });

  const settings = [undefined, { version: "R12" }, { standard: BUILT_IN_STANDARD }];

  function compare(drawing, name) {
    for (const options of settings) {
      reply = false;
      total++;
      const found = api.lint(drawing, options);

      if (reply) answered++;
      assert.deepEqual(found, lint(drawing, options), name);
    }
  }

  for (const drawing of shared) compare(drawing, "shared");

  for (const { drawing, path, smallest, value, count, whole } of cases()) {
    if (count % step !== 0) continue;
    compare(replaced(smallest.drawing, smallest.path, value), smallest.path.join("."));

    if (whole) compare(replaced(drawing, path, value), path.join("."));
  }

  // The rest have a number too large to measure, or only an entity that cannot be measured.
  assert.ok(answered >= total * 0.75, `Blood answered ${answered} of ${total}`);

  return { answered, total };
}
