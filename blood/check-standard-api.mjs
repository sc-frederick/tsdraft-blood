import assert from "node:assert/strict";
import { BUILT_IN_STANDARD, createDrawing, defineStandard, DrawingError } from "../src/index.ts";
import { isObjectOrArray } from "../src/guards.ts";
import { adopted } from "../src/standard/made.ts";
import { BUILT_IN_DOCUMENT } from "../src/standard/default.ts";
import { standardAPI } from "./export-standard.mjs";
import { requestBytes } from "./response.mjs";

export function checkStandard(call) {
  let completed = 0;

  const { standardJSON, defineStandard: live } = standardAPI((name, ...args) => {
    const reply = call(name, ...args);

    if (name === "tsdraft_standard" && reply?.length > 4) completed++;

    return reply;
  });

  function checkFrozen(value) {
    if (!isObjectOrArray(value)) return;
    assert.ok(Object.isFrozen(value));

    for (const item of Object.values(value)) checkFrozen(item);
  }

  function resolved(doc, files) {
    const expected = defineStandard(doc, { files });
    const before = completed;
    const actual = live(doc, { files });
    assert.equal(completed, before + 1, "Blood must resolve the live object");
    assert.deepStrictEqual(actual, expected);
    assert.equal(JSON.stringify(actual), JSON.stringify(expected));
    assert.equal(adopted(actual), actual);
    checkFrozen(actual);

    return actual;
  }

  function compare(doc, files) {
    resolved(doc, files);
    const before = completed;
    const json = JSON.stringify(defineStandard(doc, { files }));
    const output = standardJSON(JSON.stringify(doc), { files: JSON.stringify(files) });
    assert.equal(completed, before + 1, "Blood must resolve the standard");
    assert.ok(output === json, "standard including defaults and provenance");

    return JSON.parse(output);
  }

  compare({ id: "one", version: "1", paperUnits: "in", minTextHeight: 1 / 16 });
  const base = compare({ id: "office", version: "2026.1", extends: "tsdraft/standard.json" });
  const child = compare({ id: "job", version: "1", extends: "local.json" }, { "local.json": base });

  const office = resolved({
    id: "studio",
    version: "2",
    extends: "tsdraft/standard.json",
    layers: { Wall: { color: 1 }, ["__proto__"]: { color: 5 }, 12: { color: 6 }, 2: { color: 7 } },
    fontFiles: ["shared/design.ttf"],
  });

  assert.equal(office.titleBlocks.plain, BUILT_IN_STANDARD.titleBlocks.plain);

  const job = resolved(
    { id: "on-site", version: "1", extends: "local", layers: { wall: { color: 1 } } },
    { local: office },
  );

  assert.equal(job.layers["__proto__"], office.layers["__proto__"]);
  assert.notEqual(job.layers.Wall, office.layers.Wall);
  assert.notEqual(job.fontFiles, office.fontFiles);
  assert.notEqual(job.chain[1], office.chain[0]);
  const sub = resolved({ id: "phase", version: "3", extends: job });
  assert.equal(sub.layers.Wall, job.layers.Wall);
  const authored = resolved(BUILT_IN_DOCUMENT);
  assert.equal(authored.titleBlocks.plain.block, BUILT_IN_STANDARD.titleBlocks.plain.block);
  const drawing = createDrawing({ standard: job });
  drawing.line([0, 0], [1, 1]);
  drawing.build();

  const root = { id: "small", version: "1", paperUnits: "in", minTextHeight: 0.0625 };
  const quiet = standardAPI(() => assert.fail("observable input reached Blood"));
  let reads = 0;

  const fromGetter = quiet.defineStandard(root, {
    get files() {
      reads++;

      return {};
    },
  });

  assert.equal(reads, 1);
  assert.deepStrictEqual(fromGetter, defineStandard(root));
  assert.throws(
    () =>
      quiet.defineStandard({
        ...root,
        get title() {
          return assert.fail("accessor read");
        },
      }),
    DrawingError,
  );
  const signed = { ...root, pens: { thin: { lineweight: -0 } } };
  const thin = resolved(signed);
  assert.ok(Object.is(thin.pens.thin.lineweight, -0));

  const signedJSON = standardJSON(
    '{"id":"small","version":"1","paperUnits":"in","minTextHeight":0.0625,"pens":{"thin":{"lineweight":-0}}}',
  );

  assert.equal(signedJSON, JSON.stringify(thin));

  for (const invalid of [
    {},
    { ...root, minTextHeight: -1 },
    { ...root, extends: sub, version: sub.version, id: sub.id },
    { ...root, layers: { x: { color: 1 }, X: { color: 2 } } },
  ]) {
    assert.throws(
      () => live(invalid),
      (error) => {
        assert.ok(error instanceof DrawingError);
        assert.throws(
          () => defineStandard(invalid),
          (expected) => {
            assert.deepStrictEqual(error.diagnostics, expected.diagnostics);

            return true;
          },
        );

        return true;
      },
    );
  }

  const encoder = new TextEncoder();

  function validate(resolved) {
    const doc = encoder.encode(JSON.stringify(resolved));
    const input = new Uint8Array(doc.length + 8);
    const view = new DataView(input.buffer);
    view.setUint32(0, 1, true);
    view.setUint32(4, doc.length, true);
    input.set(doc, 8);

    return requestBytes(call, "tsdraft_standard", input, 4);
  }

  assert.ok(new TextDecoder().decode(validate(child)) === JSON.stringify(child));
  assert.equal(validate({ ...child, minTextHeight: 0.2 }), undefined);
  assert.throws(() => standardJSON({}), TypeError);
  assert.throws(() => standardJSON("{"), SyntaxError);
  assert.throws(() => standardJSON("{}", { files: "" }), SyntaxError);
  assert.throws(() => standardJSON("{}"), DrawingError);
  assert.throws(() => standardJSON(JSON.stringify(child)), DrawingError);
}
