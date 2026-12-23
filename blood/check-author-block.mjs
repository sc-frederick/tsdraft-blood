// Block and reference definitions share AUDIT names and three handles.
// A failed draw must free the block but keep references defined inside it.
import assert from "node:assert/strict";
import { createDrawing, DrawingError } from "../src/index.ts";
import { blockHandles } from "../src/blocks.ts";
import { layerAuditKey, layerKey } from "../src/layers.ts";
import { authorAPI } from "./author-api.mjs";

export function checkAuthorBlock(call) {
  const completed = [];
  const decoder = new TextDecoder();

  const engine = authorAPI((symbol, request, ...rest) => {
    const result = call(symbol, request, ...rest);

    if (symbol === "tsdraft_author" && request[0] === 123 && result?.length > 4) {
      const { op, name } = JSON.parse(decoder.decode(request));

      if (op === "block" || op === "xref") {
        const answer = JSON.parse(decoder.decode(result));
        assert.equal(answer.key, layerKey(name));
        assert.equal(answer.audit, layerAuditKey(name));
        const handles = blockHandles(name);
        assert.deepEqual(
          answer.claims,
          [handles.record, handles.begin, handles.end].map((h) => [
            h,
            `the ${op} ${JSON.stringify(name)}`,
          ]),
        );
        completed.push([op, answer.fields]);
      }
    }

    return result;
  });

  function build(create) {
    const d = create({ recordCalls: false });
    const errors = [];

    const rejected = (fn) =>
      assert.throws(fn, (error) => {
        assert.ok(error instanceof DrawingError);
        const { rule, message } = error.diagnostics[0];
        errors.push({ rule, message });

        return true;
      });

    const retry = new Error("try again");
    const base = [-0, 2.34567891];
    assert.throws(
      () =>
        d.block("Straße", { base }, () => {
          d.xref("Båse", "../site.dwg", { attach: true });
          d.line([0, 0], [3, 4], { id: "first" });
          throw retry;
        }),
      (e) => e === retry,
    );
    rejected(() => d.xref("båse", "../other.dwg"));
    d.block("Straße", { base }, () => d.line([1, 2], [3, 4], { id: "first" }));
    base[1] = 8;
    rejected(() => d.xref("STRASSE", "a.dwg"));
    rejected(() => d.block("bad/name", {}, () => {}));
    rejected(() => d.xref("A", "bad\nfile.dwg"));
    rejected(() => d.xref("A", "a.dwg", { attach: "yes" }));
    d.xref("A", "a.dwg", { attach: false });
    d.block("Valve", { base: [0, -0] }, () => d.line([0, 0], [1, 0]));
    d.insert("straße", [1, 1]);

    return { drawing: d.build(), errors };
  }

  assert.deepEqual(build(engine.createDrawing), build(createDrawing));
  assert.deepEqual(completed, [
    ["block", { name: "Straße", base: [-0, 2.34567891] }],
    ["xref", { name: "Båse", path: "../site.dwg", attach: true }],
    ["xref", { name: "båse", path: "../other.dwg" }],
    ["block", { name: "Straße", base: [-0, 2.34567891] }],
    ["xref", { name: "STRASSE", path: "a.dwg" }],
    ["xref", { name: "A", path: "a.dwg" }],
    ["block", { name: "Valve" }],
  ]);

  function observed(create) {
    const d = create({ recordCalls: false });
    let reads = 0;

    const opts = {
      get base() {
        reads++;

        return [reads, 2];
      },
    };

    d.block("Valve", opts, () => d.line([0, 0], [1, 0]));
    assert.throws(() => d.block("VALVE", opts, () => {}), DrawingError);

    return { drawing: d.build(), reads };
  }

  completed.length = 0;
  assert.deepEqual(observed(engine.createDrawing), observed(createDrawing));
  assert.deepEqual(completed, []);
}
