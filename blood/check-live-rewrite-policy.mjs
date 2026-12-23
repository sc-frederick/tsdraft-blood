// Probe the policy separately from provenance. These deliberately altered
// reads must never be handed to the writer as an editor's original read.
import assert from "node:assert/strict";

const encoder = new TextEncoder();
const symbol = "tsdraft_rewrite_supported";

function request(read, plan, dwg) {
  const a = encoder.encode(JSON.stringify(plan));
  const r = encoder.encode(JSON.stringify(read));
  const data = new Uint8Array(6 + a.length + r.length);
  new DataView(data.buffer).setUint32(0, a.length, true);
  data[4] = Number(dwg);
  // Defer lint so a lint refusal cannot hide a policy mistake.
  data[5] = 1;
  data.set(a, 6);
  data.set(r, 6 + a.length);

  return data;
}

export function checkRewritePolicy(call, dwg, read, move, previous, replay) {
  function check(source, plan, expected, change) {
    const copy = structuredClone(source);
    change?.(copy);
    const result = call(symbol, request(copy, plan, dwg), 2, true);
    assert.deepEqual([...result], expected);
  }

  check(read, move, [2, 0]);
  check(read, move, [0, 0], (r) => {
    r.model.entities.push(r.model.entities[0]);
  });
  check(read, move, [0, 0], (r) => {
    r.fields.push({ text: { handle: r.model.entities[0].handle } });
  });
  check(read, move, [0, 0], (r) => {
    r.model.entities.length = 0;
  });

  check(previous, replay, [2, 1]);
  check(previous, replay, [0, 0], (r) => {
    r.edits.push(r.edits[0]);
  });
  check(previous, replay, [0, 0], (r) => {
    r.model.entities.find((e) => e.mark).mark.id += "-changed";
  });
  check(previous, replay, [0, 0], (r) => {
    delete r.layouts[0].entities;
  });
  check(previous, replay, [0, 0], (r) => {
    r.blocks.push(r.blocks.find((b) => b.name === "Pin"));
  });

  const data = request(read, move, dwg);
  assert.equal(call(symbol, data, 1, true), undefined);
  assert.equal(call(symbol, data.subarray(0, 6), 2, true), undefined);
  data[5] = 2;
  assert.equal(call(symbol, data, 2, true), undefined);
  data[5] = 0;
  new DataView(data.buffer).setUint32(0, 0xffffffff, true);
  assert.equal(call(symbol, data, 2, true), undefined);
}
