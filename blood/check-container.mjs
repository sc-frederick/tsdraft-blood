import assert from "node:assert/strict";
import { createDrawing, toDWG } from "../src/index.ts";
import { readContainer } from "../src/read/dwg/container.ts";
import sitePlan from "../examples/site-plan.ts";
import permitSet from "../examples/plan-set/set.ts";

// Compare whole files, so every checksum, map, address and padding byte counts.
export function checkContainer(engine) {
  function check(label, drawing) {
    const expected = toDWG(drawing);
    const written = engine.toDWG(drawing);
    assert.deepEqual(written, expected, label);

    return written;
  }

  const empty = createDrawing().build();
  const first = check("empty drawing", empty);
  const kept = first.slice();
  check("site plan", sitePlan);
  check("permit set", permitSet);
  assert.deepEqual(first, kept, "output kept after later calls");

  // Each text adds a few bytes, which moves the end of the objects over a page
  // boundary and changes the padding after the last page.
  const counts = new Set();

  for (let length = 0; length <= 30_000; length += 1500) {
    const drawing = createDrawing();
    let seed = 17;
    let text = "";

    for (let i = 0; i < length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      text += String.fromCharCode(0x4e00 + (seed >>> 20));
    }

    drawing.text([1, 2], text);
    const file = check("text of " + length + " characters", drawing.build());
    counts.add(
      readContainer(file).sections.find((s) => s.name === "AcDb:AcDbObjects").pages.length,
    );
  }

  assert.ok(counts.size > 2, "the texts cross page boundaries");

  // A refused drawing gives the same diagnostics.
  const refused = {
    ...empty,
    entities: [{ kind: "line", layer: "missing", from: [0, 0], to: [1, 0] }],
  };

  let expected;
  assert.throws(
    () => toDWG(refused),
    (error) => {
      expected = error;

      return true;
    },
  );

  assert.throws(
    () => engine.toDWG(refused),
    (error) => {
      assert.equal(error.name, expected.name);
      assert.equal(error.message, expected.message);
      assert.deepEqual(error.diagnostics, expected.diagnostics);

      return true;
    },
  );
}
