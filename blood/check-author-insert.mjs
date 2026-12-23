// Exercise the npm builder before build() can lint or rewrite any result.
import assert from "node:assert/strict";
import * as ts from "../src/index.ts";
import { authorAPI } from "./author-api.mjs";

export function checkAuthorInsert(call) {
  const completions = [];

  const api = authorAPI((name, request, ...rest) => {
    const reply = call(name, request, ...rest);

    if (reply?.length && reply.length !== 4) {
      if (name === "tsdraft_author") {
        if (request[0] === 135) completions.push("placement");

        if (
          request[0] === 123 &&
          JSON.parse(new TextDecoder().decode(request)).op === "insertValues"
        )
          completions.push("attributes");
      } else if (name === "tsdraft_layout" && request[0] === 12) completions.push("paper");
    }

    return reply;
  });

  function draw(backend) {
    const drawing = backend.createDrawing({ units: "ft" });
    drawing.textStyle({ name: "Sloped", font: "Arial", obliqueAngle: 18, widthFactor: 1.1 });
    drawing.block("Door", { base: [-1, 2] }, () => {
      drawing.attribute("A", [1, 3], { style: "sloped", rotation: 12.5, height: 0.5 });
      drawing.attribute("INFO", [0, 1], { kind: "paragraph", width: 4, style: "Sloped" });
    });

    for (const scale of [1, -1, [-2, 3], [2, -3], [0.5, 1]]) {
      drawing.insert("door", [-0, 7], {
        scale,
        rotation: 13.125,
        attributes: { INFO: "Front\nEntry", A: "D-1" },
      });
    }

    drawing.insert("door", [1, 0]);
    drawing.insert("door", [2, 0], { attributes: {} });

    // Reject attempted replacements without consuming the id. The default
    // attribute text still has to fit when no value is supplied.
    for (const options of [
      { attributes: { A: "bad\nline" } },
      { attributes: { INFO: "\\\n" } },
      { attributes: { NONE: "?" } },
      { attributes: { A: undefined } },
      { scale: [1e-6, 1000] },
    ]) {
      assert.throws(
        () => drawing.insert("Door", [0, 0], { id: "next", ...options }),
        ts.DrawingError,
      );
    }

    let reads = 0;
    drawing.insert("Door", [2, 2], {
      id: "next",
      attributes: {
        get A() {
          reads++;

          return "D-2";
        },
      },
    });

    return [drawing.build(), reads];
  }

  const original = draw(ts);
  const actual = draw(api);
  assert.deepEqual(actual, original);
  assert.equal(JSON.stringify(actual), JSON.stringify(original));
  assert.equal(completions.filter((op) => op === "attributes").length, 7);
  completions.length = 0;

  function withView(backend) {
    const d = backend.createDrawing({ units: "ft", standard: ts.BUILT_IN_STANDARD });
    const view = d.view("plan", { scale: "1in-10ft" });
    d.block("Callout", {}, () => d.attribute("NAME", [0, 0], { role: "note" }));
    assert.throws(() => d.insert("Callout", [0, 0]), ts.DrawingError);
    assert.throws(() => d.insert("Callout", [0, 0], { view, scale: 2 }), ts.DrawingError);
    d.insert("callout", [1, 2], { view, attributes: { NAME: "A" } });

    return [view.paper(1), d.build()];
  }

  const a = withView(ts);
  const b = withView(api);
  assert.deepEqual(b, a);
  assert.equal(JSON.stringify(b), JSON.stringify(a));
  assert.deepEqual(completions, ["paper", "placement", "attributes", "paper"]);
}
