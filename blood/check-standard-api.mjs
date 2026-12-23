import assert from "node:assert/strict";
import { defineStandard, DrawingError } from "../src/index.ts";
import { standardAPI } from "./export-standard.mjs";
import { requestBytes } from "./response.mjs";

export function checkStandard(call) {
  let completed = 0;

  const { standardJSON } = standardAPI((name, ...args) => {
    const reply = call(name, ...args);

    if (name === "tsdraft_standard" && reply?.length > 4) completed++;

    return reply;
  });

  function compare(doc, files) {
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
