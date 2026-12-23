import assert from "node:assert/strict";
import { checkDrawingRead, createDrawing, readDXF, toDXF } from "../src/index.ts";
import { FIELD_PARTS } from "../src/read/fields.ts";
import { readBytes, readGuardBytes } from "./dwg-snapshot.mjs";
import { reviewAPI } from "./review.mjs";

export async function checkReadGuard(call) {
  // An attempted request or a four-byte resize reply is not a completed
  // check. A completed check followed by a reference call is also a miss.
  function compare(label, input, route = "native") {
    const expected = checkDrawingRead(input);
    let completed = 0;
    let fallback = 0;
    let requests = 0;

    const api = reviewAPI(
      (symbol, ...args) => {
        assert.equal(symbol, "tsdraft_check_read", label);
        requests++;
        const bytes = call(symbol, ...args);

        if (bytes?.length && bytes.length !== 4) completed++;

        return bytes;
      },
      {
        checkDrawingRead(value) {
          assert.equal(value, input, label);
          fallback++;

          return checkDrawingRead(value);
        },
      },
    );

    assert.deepEqual(api.checkDrawingRead(input), expected, label);
    assert.equal(fallback, route === "native" ? 0 : 1, label);
    assert.equal(completed, route === "refused" ? 0 : 1, label);

    if (route === "refused") assert.equal(requests, 0, label);

    return expected;
  }

  const draft = createDrawing({ units: "ft" });
  draft.layer("C-PROP", { color: 3 }, () => draft.line([0, 0], [10, 0]));
  const old = await readDXF(toDXF(draft.build(), { version: "R12" }));
  assert.ok(
    old.layers.some((layer) => Object.hasOwn(layer, "handle") && layer.handle === undefined),
  );
  assert.deepEqual(compare("R12 table handles", old), []);
  assert.equal(readBytes(old), undefined, "other snapshots stay strict");

  const sheet = createDrawing({ units: "in" });
  sheet.paragraph("A", { at: [1, 2], width: 2, height: 0.2 });
  sheet.layout("Sheet", { paper: "ANSI A" }, () => {});
  const read = await readDXF(toDXF(sheet.build()), { geometry: true });
  const layout = { ...read.layouts[0], handle: undefined };
  const base = { ...read, layouts: [layout] };
  const withEntities = (...entities) => ({ ...base, model: { ...base.model, entities } });
  const text = base.model.entities.find((e) => e.kind === "mtext");
  assert.ok(text);
  const part = { code: "", value: "", evaluation: 0 };

  for (const fieldText of [
    "not kept",
    "kept",
    { template: 1, parts: [] },
    { template: "", parts: [{ ...part, evaluation: -1 }] },
    { template: "", parts: Array(FIELD_PARTS).fill(part) },
    { template: "", parts: Array(FIELD_PARTS + 1).fill(part) },
  ]) {
    compare("field text with omitted layout handle", withEntities({ ...text, fieldText }));
  }

  const line = Object.freeze({
    kind: "line",
    handle: undefined,
    layer: "0",
    from: [0, 1],
    to: [2, 3],
  });

  const entities = Object.freeze([line, line]);

  const block = {
    name: "B",
    handle: undefined,
    base: [0, 0],
    anonymous: false,
    attributeDefinitions: [],
    entities,
    other: Object.create(null),
  };

  const shared = { ...base, blocks: [block], model: { ...base.model, entities } };
  assert.deepEqual(compare("shared block and model entities", shared), []);
  assert.ok(Object.hasOwn(line, "handle"));
  assert.equal(
    compare("present undefined slots", { ...base, blocks: Array.from({ length: 100 }) }).length,
    20,
  );
  compare("undefined and null entities", withEntities(undefined, null, line));

  for (const malformed of [null, [], false, 1, "word", {}, { format: true }])
    compare("invalid root", malformed);

  for (const style of [false, 3, "x", {}, { some: [] }, [null, false]]) {
    compare("malformed style lists", { ...base, textStyles: style, dimensionStyles: style });
  }

  compare("shape before version", { ...base, format: 9, sha256: "", layers: [{ name: 3 }] });
  compare("wrong digest and signed zero", { ...base, format: -0, sha256: "BAD" });
  compare("dictionary names", {
    ...base,
    otherFields: { ["__proto__"]: -1, 4: 0.1, 2: false, handle: null },
  });
  compare("literal replacement character", { ...base, ["x\ufffd"]: false });
  compare("split key must be returned intact", { ...base, ["a".repeat(78) + "😀"]: 1 }, "split");
  compare("large error needs a retry", withEntities({ kind: "x".repeat(10000) }));

  let traps = 0;

  const trap = () => {
    traps++;
    assert.fail("the guard must not run user code");
  };

  const getter = Object.defineProperty([1, 2], "0", { get: trap });
  const extra = Object.assign([1, 2], { toJSON: trap });

  for (const at of [new Array(2), getter, extra]) {
    compare("invalid point descriptor", withEntities({ ...text, at }), "refused");
  }

  const hidden = Object.defineProperty({}, "handle", { value: undefined });
  const accessor = Object.defineProperty({}, "handle", { get: trap, enumerable: true });

  const inherited = Object.create({ handle: "B" });

  for (const blocks of [new Array(1), getter, extra, [hidden], [accessor], [inherited]]) {
    compare("non-data block", { ...base, blocks }, "refused");
  }

  assert.equal(readGuardBytes(new Proxy(base, { ownKeys: trap })), undefined);
  assert.equal(traps, 0);
  compare("symbol key", { ...base, [Symbol()]: null }, "refused");
  compare("unpaired surrogate", { ...base, encoding: "\ud800" }, "refused");
  compare("non-finite number", { ...base, bytes: Infinity }, "refused");
  compare(
    "unknown undefined in dictionary",
    { ...base, otherFields: { handle: undefined } },
    "refused",
  );
  compare("unknown handle", { ...base, handle: undefined }, "refused");
  compare(
    "unknown key even on a handled item",
    withEntities({ ...line, other: undefined }),
    "refused",
  );
  compare("alias used as a dictionary", { ...shared, otherFields: line }, "refused");
  compare("same list used under a different key", { ...shared, blocksAsked: entities }, "refused");
  compare("other list with undefined", { ...base, blocksAsked: [undefined] }, "refused");
  compare("layout name slots", { ...base, only: { layouts: [undefined] } }, "refused");
  compare(
    "nullable list with undefined",
    withEntities({ kind: "multileader", roots: [{ shaftColors: [undefined] }] }),
    "refused",
  );
  compare(
    "undefined required handle",
    { ...base, edits: [{ name: "r", additions: [{ id: "a", handle: undefined }] }] },
    "refused",
  );
}
