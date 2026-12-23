// Compare a live definition with the public builder and check its handle
// acquisitions directly. A successful retry in JS must not count as a port.
import assert from "node:assert/strict";
import { createDrawing } from "../src/index.ts";
import { layerAuditKey, layerKey } from "../src/layers.ts";
import { validDimensionStyleHandle, arrowheadEntityHandle } from "../src/dimensions.ts";
import { blockHandles } from "../src/blocks.ts";
import { validTableStyleHandle, tableStyleDictionaryHandle } from "../src/tables.ts";
import {
  validLeaderStyleHandle,
  leaderStyleDictionaryHandle,
  leaderArrowheadHandles,
} from "../src/leaders.ts";
import { authorAPI } from "./author-api.mjs";

const dimension = {
  textHeight: 1,
  arrowSize: 0.125,
  textGap: 0.03,
  extensionBeyond: 0,
  extensionOffset: -0,
  precision: 2,
};

const leader = { textHeight: 0.5, arrowSize: 1, landing: 0.75, gap: 0.25 };

export function checkAuthorAnnotation(call) {
  const completed = [];

  const api = authorAPI((...args) => {
    const result = call(...args);

    if (args[0] === "tsdraft_author" && result?.length > 4 && args[1][0] === 123) {
      const answer = JSON.parse(new TextDecoder().decode(result));

      if (answer.claims) completed.push(answer);
    }

    return result;
  });

  const a = createDrawing();
  const b = api.createDrawing();

  for (const d of [a, b]) d.textStyle({ name: "Body", font: "Arial" });

  function add(method, definition, handles) {
    const before = b.build();
    const snapshot = JSON.stringify(before);
    a[method](definition);
    assert.equal(b[method](definition), b);
    assert.equal(completed.length, 1, method + " " + definition.name);
    const result = completed.pop();
    assert.equal(result.key, layerKey(definition.name));
    assert.equal(result.audit, layerAuditKey(definition.name));
    assert.deepEqual(
      result.claims.map(([h]) => h),
      handles,
    );
    assert.deepEqual(b.build(), a.build());
    assert.equal(JSON.stringify(a.build()), JSON.stringify(b.build()));
    assert.equal(JSON.stringify(before), snapshot);
  }

  const mask = { color: 256 };
  const tick = "_ArchTick";
  const { record, begin, end } = blockHandles(tick);
  add(
    "dimensionStyle",
    {
      ...dimension,
      name: "Plän",
      textStyle: "BODY",
      arrowhead: "architectural-tick",
      scale: 1,
      prefix: "",
      suffix: " mm",
      textFit: "inside",
      textMask: mask,
      jogAngle: 45.0000001,
      arcSymbol: "before",
    },
    [validDimensionStyleHandle("Plän"), record, begin, end, arrowheadEntityHandle(tick)],
  );
  mask.color = 17;
  assert.equal(b.build().dimensionStyles[0].textMask.color, 256);
  add(
    "dimensionStyle",
    {
      ...dimension,
      name: "Second",
      arrowhead: "architectural-tick",
      textStyle: "STANdard",
      fraction: "inline",
      units: "decimal",
      fractionScale: 1,
      anglePrecision: 0,
      textMask: false,
    },
    [validDimensionStyleHandle("Second")],
  );

  for (const [i, arrowhead] of ["open", "open", "none", "dot", "closed-filled"].entries()) {
    const name = "Arrow" + i;
    const expected = [validLeaderStyleHandle(name)];

    if (i === 0) expected.push(validLeaderStyleHandle("Standard"), leaderStyleDictionaryHandle());
    const block = leaderArrowheadHandles(arrowhead);

    if (block && i !== 1) expected.push(block.record, block.begin, block.end, ...block.strokes);
    add(
      "leaderStyle",
      {
        ...leader,
        name,
        arrowhead,
        textStyle: "body",
        frame: i === 1,
        attachment: "first-line",
        direction: "horizontal",
        shaft: "straight",
        scale: 1,
        blockScale: 1,
        verticalAttachment: "center",
      },
      expected,
    );
  }

  const title = { fill: 8, textStyle: "STANDARD", lineweight: 0.35, textHeight: 0.3, color: 1 };
  add(
    "tableStyle",
    {
      name: "Legend",
      textHeight: 0.2,
      verticalMargin: -0,
      horizontalMargin: 0.1,
      textStyle: "boDY",
      title,
      header: { align: "center", textStyle: "body" },
      data: {},
    },
    [
      validTableStyleHandle("Legend"),
      validTableStyleHandle("Standard"),
      tableStyleDictionaryHandle(),
    ],
  );
  title.fill = 99;
  assert.equal(b.build().tableStyles[0].title.fill, 8);
  add("tableStyle", { name: "Index", textHeight: 1, textStyle: "Standard" }, [
    validTableStyleHandle("Index"),
  ]);

  for (const [op, definition] of [
    ["dimensionStyle", { name: "Plän", ...dimension }],
    ["leaderStyle", { name: "ArroW0", ...leader }],
    ["tableStyle", { name: "legend", textHeight: 1 }],
    ["dimensionStyle", { name: "Metrics", ...dimension, textStyle: "missing" }],
    ["dimensionStyle", { name: "Metrics", ...dimension, precision: 9 }],
    ["leaderStyle", { name: "Other", ...leader, frame: null }],
    ["tableStyle", { name: "Other", textHeight: 1, title: { textStyle: "absent" } }],
  ]) {
    assert.throws(
      () => a[op](definition),
      (err) => {
        assert.throws(
          () => b[op](definition),
          (other) => err.message === other.message,
        );

        return true;
      },
    );
    assert.deepEqual(b.build(), a.build());
  }
}
