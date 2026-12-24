// Synthetic modeler records. Use the same body for the two standalone
// helpers and for the end-to-end reader checks.
import assert from "node:assert/strict";
import { decipherSat, edgesInPlan, joinPicture, sabEdges, satEdges } from "../src/index.ts";
import { modelerAPI } from "./modeler.mjs";
import { modelerBinary, modelerText, records } from "./modeler-records.mjs";

export function checkModeler(call) {
  const hits = [0, 0, 0, 0, 0];
  let retry = 0;

  const api = modelerAPI((name, input, capacity, optional) => {
    assert.equal(name, "tsdraft_modeler");
    const reply = call(name, input, capacity, optional);

    if (reply?.length === 4) retry++;

    if (reply?.length > 4) hits[input[0]]++;

    return reply;
  });

  const bytes = modelerBinary();
  const expected = satEdges(modelerText);
  assert.deepEqual(
    expected.edges.map((e) => e.kind),
    ["line", "ellipse", "spline", "spline"],
  );
  assert.equal(expected.unread, 1);
  assert.deepEqual(sabEdges(bytes), expected);

  const texts = [
    modelerText,
    "",
    "18000\n\n\n",
    modelerText.replace("0 1 2 #", "0 1 2 @5 #{}🧭 #"),
    modelerText.replace("forward forward forward", "forward forward shear"),
    modelerText.replace("ref 0", "ref 3"),
    modelerText.replace("3.75", "\u00a00x1f").replace("21500 ", "21500\u2000"),
    modelerText.replace("nurbs 2", "nurbs 26"),
    modelerText.replace("ref 0", "{ ".repeat(5000) + "} ".repeat(5000)),
    modelerText.replace("0 0 1 8 12", "0 0 1 8e400 12"),
    modelerText.replace("End-of-ACIS-data", (records[13] + " #\n").repeat(200)),
  ];

  for (const text of texts) assert.deepEqual(api.satEdges(text), satEdges(text));

  for (const b of [
    bytes,
    Buffer.from(bytes),
    bytes.slice(0, -1),
    bytes.slice(0, 30),
    Uint8Array.from([...bytes, 255]),
  ]) {
    assert.deepEqual(api.sabEdges(b), sabEdges(b));
  }

  for (const text of ["", "1234", "Ω 🚀\t\n!~\0", modelerText]) {
    assert.equal(api.decipherSat(text), decipherSat(text));
  }

  const ellipse = {
    kind: "ellipse",
    center: [0, 0, 1],
    majorAxis: [4, 0, 0],
    normal: [0, 0, -1],
    ratio: 1,
  };

  const edges = [
    ...expected.edges,
    { kind: "line", from: [0, 0, 0], to: [0, 0, 8] },
    ellipse,
    { ...ellipse, startParameter: 90, endParameter: 280 },
    { ...ellipse, normal: [0, 1, 0] },
    { ...expected.edges[2], degree: 12 },
  ];

  for (const pen of [
    { color: 0, alpha: "ByBlock", lineweight: -2 },
    { color: 7, alpha: 127, lineweight: -3 },
    { trueColor: 0x12f450, color: 0, linetype: "DASHED", linetypeScale: 1.2, lineweight: 25 },
  ]) {
    const solid = { kind: "3dsolid", layer: "3D", edges, ...pen };
    const plan = api.edgesInPlan(solid);
    assert.deepEqual(plan, edgesInPlan(solid));
    assert.equal(plan[0].color, plan[1].color);
    assert.equal(plan[2].knots, edges[2].knots);
    assert.equal(plan[2].weights, edges[2].weights);
  }

  const run = (fragments) => ({
    kind: "fragments",
    open: "[",
    close: "]",
    between: "|",
    empty: "∅",
    fragments,
  });

  const marker = { kind: "defs" };

  const pieces = [
    "α",
    marker,
    run([
      { defs: ["x", "x", "missing"], svg: "a" },
      { defs: ["__proto__"], run: run([{ defs: ["y", "x"], svg: "b" }]) },
    ]),
    run([]),
    marker,
  ];

  for (const defs of [
    Object.assign(Object.create(null), { x: "X", y: "Y", ["__proto__"]: "P" }),
    { x: "" },
    {},
  ]) {
    assert.equal(api.joinPicture(pieces, defs), joinPicture(pieces, defs));
  }

  assert.deepEqual(hits, [texts.length, 5, 4, 3, 3]);
  assert.ok(retry > 0);

  // Accessors, malformed objects and lone surrogates keep the public
  // helper's original behavior, including exceptions.
  const before = [...hits];

  const getter = {
    get edges() {
      throw new RangeError("unreadable");
    },
  };

  assert.throws(() => api.edgesInPlan(getter), /unreadable/);
  assert.equal(api.decipherSat("\ud800"), "\ud800");
  assert.throws(() => api.edgesInPlan({ layer: "0" }), TypeError);
  assert.equal(api.joinPicture(pieces, Object.create({ x: "inherited" })), joinPicture(pieces, {}));
  const huge = { layer: "0", edges: [{ ...ellipse, majorAxis: [1e300, 1e300, 0] }] };
  assert.deepEqual(api.edgesInPlan(huge), edgesInPlan(huge));
  assert.deepEqual(hits, before);
  const fallback = modelerAPI(() => undefined);
  assert.deepEqual(fallback.satEdges(modelerText), expected);
  assert.deepEqual(fallback.sabEdges(bytes), expected);
  assert.equal(fallback.joinPicture(pieces, { x: "A" }), joinPicture(pieces, { x: "A" }));
}
