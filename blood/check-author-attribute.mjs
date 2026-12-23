import assert from "node:assert/strict";
import { createDrawing, DrawingError } from "../src/index.ts";
import { definitionHandle } from "../src/blocks.ts";
import { authorAPI } from "./author-api.mjs";

export function checkAuthorAttribute(call) {
  const complete = [];
  const decoder = new TextDecoder();

  const engine = authorAPI((symbol, request, ...rest) => {
    const result = call(symbol, request, ...rest);

    if (symbol === "tsdraft_author" && request[0] === 123 && result?.length > 4) {
      const { op, block, tag } = JSON.parse(decoder.decode(request));

      if (op === "attribute") {
        const { fields, handle } = JSON.parse(decoder.decode(result));
        assert.equal(handle, definitionHandle(block, tag));
        complete.push(fields);
      }
    }

    return result;
  });

  function collect(create) {
    const d = create({ recordCalls: false });
    const attempts = [];
    const at = [-0, 2.5];
    d.textStyle({ name: "Body", font: "Arial" });
    d.block("Pièce", {}, () => {
      function refused(tag, options) {
        assert.throws(
          () => d.attribute(tag, at, options),
          (error) => {
            assert.ok(error instanceof DrawingError);
            const { rule, message, block, attribute } = error.diagnostics[0];
            attempts.push({ rule, message, block, attribute });

            return true;
          },
        );
      }

      refused("key", {});
      refused("A", { prompt: "Bad\nprompt" });
      refused("A", { kind: "unknown" });
      refused("A", { width: 2 });
      refused("A", { align: "middle", valign: "top" });
      d.attribute("A", at, {
        prompt: "Valve",
        value: "V1",
        style: "bODY",
        align: "right",
        rotation: -25,
        height: 1,
      });
      refused("A", {});
      refused("B", { kind: "paragraph", lineSpacing: 4.1 });
      refused("B", { kind: "paragraph", value: "bad\\\ntext" });
      d.attribute("B", at, {
        kind: "paragraph",
        value: "Two\nlines",
        width: 4,
        style: "Body",
        lineSpacing: 1.5,
        lineSpacingStyle: "exactly",
        align: "center",
        valign: "bottom",
      });
      d.attribute("É", [0, 0]);
      d.attribute("é", [3, 4], {
        kind: "text",
        value: "",
        align: "left",
        valign: "baseline",
        style: "Standard",
      });
      at[1] = 11;
    });
    d.insert("Pièce", [0, 0]);

    return { attempts, model: d.build() };
  }

  const expected = collect(createDrawing);
  const actual = collect(engine.createDrawing);
  assert.deepEqual(actual, expected);
  assert.equal(JSON.stringify(actual), JSON.stringify(expected));
  const [a, b, c, d] = expected.model.blocks[0].attributes;
  // A duplicate has valid fields, but the live registry rejects it before
  // it can reserve a second handle.
  assert.deepEqual(complete, [
    a,
    { tag: "A", layer: "0", at: [-0, 2.5], value: "", height: 0.125, rotation: 0 },
    b,
    c,
    d,
  ]);

  function observed(create) {
    const drawing = create({ recordCalls: false });
    const reads = [];

    const options = {
      get prompt() {
        reads.push("prompt");

        return "Valve";
      },
      get value() {
        reads.push("value");

        return "V";
      },
    };

    drawing.block("P", {}, () => {
      drawing.attribute("V", [1, 2], options);
      assert.throws(() => drawing.attribute("V", [1, 3], options), DrawingError);
    });

    return { reads, model: drawing.build() };
  }

  complete.length = 0;
  assert.deepEqual(observed(engine.createDrawing), observed(createDrawing));
  assert.deepEqual(complete, []);
}
