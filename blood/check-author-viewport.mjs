// Check refusals at the call that made them, before build() or lint has
// a chance to observe an incorrectly committed viewport or layer name.
import assert from "node:assert/strict";
import * as ts from "../src/index.ts";
import { authorAPI } from "./author-api.mjs";

export function checkAuthorViewport(call) {
  const complete = [];

  const api = authorAPI((symbol, request, ...rest) => {
    const reply = call(symbol, request, ...rest);

    if (symbol === "tsdraft_author" && request[0] === 123 && reply?.length > 4) {
      const { op } = JSON.parse(new TextDecoder().decode(request));

      if (op === "viewport" || op === "frozenLayers") complete.push(op);
    }

    return reply;
  });

  function draw(backend) {
    const errors = [];
    const d = backend.createDrawing({ units: "ft", recordCalls: false });
    d.layer("WALL", {});
    d.xref("Base", "base.dwg");
    const view = { center: [3.141592653589793, -0], ratio: 48 };
    const paper = { paper: "ANSI A" };

    // The discarded viewport takes an id and an AUDIT key, then releases both.
    assert.throws(
      () =>
        d.layout("A", paper, (sheet) => {
          sheet.viewport([0, 0], 3, 4, { ...view, id: "V", frozenLayers: ["BASE|strasse"] });
          throw new Error("discard");
        }),
      /discard/,
    );

    d.layout("A", paper, (sheet) => {
      function rejected(options) {
        assert.throws(
          () => sheet.viewport([0, 0], 3, 4, { ...view, ...options }),
          (error) => {
            assert.ok(error instanceof ts.DrawingError);
            const { rule, layout, id, message } = error.diagnostics[0];
            errors.push({ rule, layout, id, message });

            return true;
          },
        );
      }

      rejected({ twist: 359.9999999, id: "V" });
      rejected({ ratio: 1e-8, id: "V" });
      rejected({ frozenLayers: ["base|strasse", "Missing"], id: "V" });
      rejected({ frozenLayers: ["base|straße", "base|strasse"], id: "V" });
      rejected({ frozenLayers: ["Base|A|B"], id: "V" });
      rejected({ frozenLayers: ["Base|" + "a".repeat(251)], id: "V" });

      const frozenLayers = ["base|straße", "Wall", "wall", "BASE|Straße", "0"];
      sheet.viewport([-0, 1], 3.12345678, 4, { ...view, id: "V", twist: -0, frozenLayers });
      frozenLayers[0] = "Changed";
      rejected({ frozenLayers: ["base|strasse"], id: "next" });
      sheet.viewport([5, 1], 3, 4, { ...view, id: "next", frozenLayers: [] });
      sheet.viewport([5, 5], 3, 4, view);
      view.center[0] = -100;
    });

    return { errors, drawing: d.build() };
  }

  const result = draw(api);
  const expected = draw(ts);
  assert.deepEqual(result, expected);
  assert.equal(JSON.stringify(result), JSON.stringify(expected));
  assert.deepEqual(result.drawing.layouts[0].viewports[0].frozenLayers, [
    "Base|straße",
    "WALL",
    "0",
  ]);
  assert.equal(complete.filter((op) => op === "viewport").length, 11);
  assert.equal(complete.filter((op) => op === "frozenLayers").length, 7);

  // A getter on a point or a layer list is observed only by the normal JS walk.
  function observed(backend) {
    const reads = [];
    const layer = ["0"];
    const center = [0, 0];
    Object.defineProperty(center, 1, {
      get() {
        reads.push("point");

        return 1;
      },
    });
    Object.defineProperty(layer, 0, {
      get() {
        reads.push("name");

        return "0";
      },
    });
    const drawing = backend.createDrawing();
    drawing.layout("A", { paper: "A4" }, (sheet) => {
      sheet.viewport([0, 0], 10, 20, { center, ratio: 1, frozenLayers: layer });
    });

    return { reads, drawing: drawing.build() };
  }

  complete.length = 0;
  assert.deepEqual(observed(api), observed(ts));
  assert.deepEqual(complete, []);
}
