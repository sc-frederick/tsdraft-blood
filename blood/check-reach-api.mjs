// Require a completed Blood reply for the final operation. A preparation
// call followed by a successful reference fallback is not a native hit.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as ts from "../src/index.ts";
import permit from "../examples/plan-set/set.ts";
import { reachAPI } from "./reach-api.mjs";

const decoder = new TextDecoder();
const encoder = new TextEncoder();

function maps(actual, expected) {
  assert.deepEqual(actual, expected);

  for (const key of Object.keys(expected)) {
    const item = expected[key];

    if (item instanceof Map || item instanceof Set)
      assert.deepEqual([...actual[key]], [...item], key);
  }
}

function fixture() {
  const insert = {
    kind: "insert",
    block: "Door",
    handle: "001a",
    attributes: [
      { tag: "A", handle: "1B" },
      { tag: "b", handle: "1C" },
      { tag: "b", handle: "01c" },
    ],
  };

  const model = {
    entities: [
      insert,
      { kind: "dimension", handle: "2", blockHandle: "b0" },
      { kind: "table", handle: "03", blockHandle: "B1" },
      { kind: "line", handle: "01a" },
      { kind: "insert", block: "Door" },
      { kind: "arc", handle: "04", blockHandle: "B2" },
    ],
    unread: [{ kind: "PROXY", handle: "05" }],
  };

  const layouts = [
    {
      name: "Sheet",
      entities: [{ kind: "line", handle: "8" }],
      unread: [{ kind: "OLE", handle: "F" }],
      viewports: [
        { handle: "0c", clipBy: "8" },
        { handle: "0e", clipBy: "8" },
      ],
    },
  ];

  const blocks = [
    {
      name: "*D1",
      handle: "B0",
      entities: [
        { kind: "line", handle: "d0" },
        { kind: "insert", block: "Arrow", handle: "D1", attributes: [{ handle: "D2", tag: "T" }] },
      ],
    },
    { name: "*T1", handle: "0b1", entities: [{ kind: "text", handle: "d3" }] },
    { name: "Regular", handle: "B2", entities: [{ kind: "circle", handle: "d4" }] },
    {
      name: "Door",
      handle: "Bb",
      entities: [
        { kind: "insert", block: "Pin", handle: "D5", attributes: [{ handle: "D6", tag: "ID" }] },
      ],
    },
  ];

  const xrefs = [
    { name: "MÉP", path: "ref.dwg" },
    { name: "A|B", path: "inner.dwg" },
    { name: "dup", path: "1.dwg" },
    { name: "DUP", path: "2.dwg" },
  ];

  return { model, layouts, blocks, xrefs };
}

export async function checkReachAPI(call) {
  const hits = new Map();
  let retries = 0;

  const api = reachAPI((name, input, ...args) => {
    assert.equal(name, "tsdraft_reach");
    const op = JSON.parse(decoder.decode(input)).op;
    const out = call(name, input, ...args);

    if (out?.length === 4) retries++;
    else if (out?.length) hits.set(op, (hits.get(op) ?? 0) + 1);

    return out;
  });

  const count = (op) => hits.get(op) ?? 0;

  const ops = {
    indexRead: "index",
    reachOf: "reach",
    editReach: "edit",
    xrefOf: "keys",
    xrefPathsHeld: "held",
    placeId: "place",
    additionIds: "ids",
    addsNothing: "nothing",
    writesAdditions: "writes",
    withReplacement: "with",
    fileKind: "file",
    markGroups: "groups",
    markHash: "hash",
    markUnchanged: "unchanged",
    recordAdditions: "records",
  };

  function check(name, ...args) {
    const op = ops[name];
    const n = count(op);
    const expected = ts[name](...args);
    const actual = api[name](...args);
    assert.equal(count(op), n + 1, "expected completed native " + name);

    if (name === "indexRead" || name === "editReach") maps(actual, expected);
    else assert.deepEqual(actual, expected, name);

    if (name === "xrefOf") assert.equal(actual, expected);

    if (name === "additionIds") {
      assert.deepEqual([...actual.keys()], [...expected.keys()]);

      for (const [id, item] of actual) assert.equal(item.entity, expected.get(id).entity);
    }

    return actual;
  }

  function replace(read, edit, op = "replace") {
    const n = count(op);
    const result = api.replacement(read, edit);
    assert.equal(count(op), n + 1, op);
    maps(result, ts.replacement(read, edit));

    return result;
  }

  function index(r) {
    const value = check("indexRead", r);
    const expected = ts.indexRead(r);
    assert.equal(api.indexRead(r), value);

    for (const [key, at] of value.byHandle) {
      const was = expected.byHandle.get(key);

      for (const k of ["entity", "viewport", "layout", "unread"]) assert.equal(at[k], was[k]);
    }

    for (const [name, block] of value.blocks) assert.equal(block, expected.blocks.get(name));

    return value;
  }

  const r = fixture();
  const x = index(r);
  assert.equal(x.byHandle.get("1A").space, x.byHandle.get("1B").space);
  assert.notEqual(x.byHandle.get("1A").space, x.byHandle.get("5").space);
  assert.equal(x.byHandle.get("8").space, x.byHandle.get("F").space);
  const shared = fixture();
  shared.model.entities.push(
    { kind: "dimension", blockHandle: "B0", handle: "D7" },
    { kind: "insert", block: "*t1", handle: "D8" },
  );
  index(shared);

  const steps = [
    { kind: "move", handles: ["1a", "01A", "002", "3", "c", "dead"] },
    { kind: "erase", handles: ["2", "3", "d1", "D3", "4"] },
    { kind: "change", handle: "1a", changes: { attributes: { B: "Value" } } },
    { kind: "change", handle: "1a", changes: { color: 3 } },
    { kind: "vertices", handle: "2" },
    { kind: "viewport", handle: "0c" },
    { kind: "layer", name: "Étage" },
    { kind: "xref", name: "MÉP", changes: { path: "ref.dwg" } },
    { kind: "copy", handles: ["5", "8", "E", "D5"] },
    { kind: "stretch", handles: ["1B", "D6", "E"] },
  ];

  for (const s of steps) check("reachOf", x, s);
  check("editReach", { statements: steps }, x);
  check("editReach", { statements: steps.toReversed() }, x);
  check("editReach", { statements: [] }, x);
  const called = [];

  const answers = api.reachOf(x, steps[0], (h) => {
    called.push(h);

    return h === "2";
  });

  assert.deepEqual(
    answers,
    ts.reachOf(x, steps[0], (h) => h === "2"),
  );
  assert.deepEqual(called, ["1A", "2", "3", "C", "DEAD"]);
  const fault = new Error("user callback");
  assert.throws(
    () =>
      api.reachOf(x, steps[0], () => {
        throw fault;
      }),
    (e) => e === fault,
  );

  for (const name of ["mép", "MÉP", "A|B", "Dup", "missing"])
    check("xrefOf", r, { kind: "xref", name });

  for (const statements of [
    [],
    [steps[7]],
    [steps[6]],
    [steps[7], steps[0]],
    [{ ...steps[7], changes: { path: "changed.dwg" } }],
  ])
    check("xrefPathsHeld", r, { statements });

  for (const layout of ["", "Sheets", undefined, "Résumé"]) check("placeId", layout, 123);

  for (const kind of [
    "polyline",
    "dimension",
    "angular-dimension",
    "ordinate-dimension",
    "arc-length-dimension",
    "radial-dimension",
    "underlay",
    "table",
    "solid",
    "3dsolid",
    "ole-frame",
    "line",
  ])
    check("fileKind", { kind });
  check("fileKind", { kind: "polyline", heavy: true });
  check("fileKind", { kind: "solid", trace: true });
  check("fileKind", { kind: "radial-dimension", type: "jogged-radius" });
  const empty = { name: "rev", statements: [] };

  const project = (model, layouts = {}, definitions = {}) => ({
    ...empty,
    additions: { model, layouts, definitions },
  });

  const next = project([{ kind: "line", id: "X" }, { kind: "circle" }], {
    Sheet: [{ kind: "paragraph" }, { kind: "leader", id: "X" }],
  });

  for (const edit of [
    empty,
    project([]),
    project([], {}, { layers: [{}] }),
    project([], { X: [{ kind: "point" }] }),
    next,
  ]) {
    check("addsNothing", edit);
    check("writesAdditions", {}, edit);
    check("additionIds", edit);
  }

  const none = replace({}, empty, "prior");
  assert.equal(none, api.replacement({}, empty));
  assert.equal(check("withReplacement", empty, none), empty);

  const groups = [
    { code: 1, value: "a" },
    { code: 2, value: " 0A " },
    { code: 1, value: "same" },
    { code: 1, value: "new" },
    { code: 2, value: "not a handle" },
    { code: 2, value: "BB" },
    { code: 1, value: 123 },
    { code: 2, value: "0002" },
  ];

  check("recordAdditions", groups);
  const source = encoder.encode(ts.toDXF(ts.createDrawing().circle([0, 0], 1).build()));
  const original = await ts.dxfEditor.read(source);

  function draw(read) {
    return ts
      .editDrawing({ file: "rev.dxf", sha256: read.sha256, name: "rev" }, (e) =>
        e.model((m) =>
          m.layer("0", () => {
            m.line([1, 2], [3, 4], { id: "First" });
            m.circle([5, 6], 1);
          }),
        ),
      )
      .build(read);
  }

  const action = ts
    .editDrawing({ file: "rev.dxf", sha256: original.sha256, name: "move" }, (e) =>
      e.move([original.model.entities[0].handle], { by: [1, 2] }),
    )
    .build(original);

  const where = ts.statementCall(action, 0);
  const originalIndex = index(original);
  check("editReach", action, originalIndex);
  assert.equal(check("withReplacement", action, none), action);
  assert.deepEqual(ts.statementCall(action, 0), where);
  const first = draw(original);
  const previous = await ts.dxfEditor.read(ts.dxfEditor.edit(source, first, original));
  const plan = draw(previous);
  const site = ts.callOf(plan.additions.model, 0);
  check("writesAdditions", previous, empty);
  check("additionIds", plan);
  const prior = replace(previous, plan);
  assert.ok(prior.reuse.size > 0);
  const withSteps = { ...plan, statements: [steps[0]] };
  const rewritten = check("withReplacement", withSteps, prior);
  assert.equal(rewritten.statements[0], steps[0]);
  assert.equal(rewritten.additions, withSteps.additions);
  assert.deepEqual(ts.callOf(rewritten.additions.model, 0), site);
  assert.deepEqual(
    ts.statementCall(rewritten, 0),
    ts.statementCall(ts.withReplacement(withSteps, prior), 0),
  );
  replace(previous, empty);
  replace(previous, project([{ id: "first", kind: "circle" }]));
  replace(previous, project([], { Sheet: [{ id: "first", kind: "line" }] }));
  const entities = previous.model.entities;
  const own = entities.find((e) => e.mark);
  check("markGroups", own.mark);
  check("markUnchanged", own);
  check("markUnchanged", { ...own, handle: "FF" });
  check("markUnchanged", { ...own, layer: "other" });

  const altered = {
    ...previous,
    model: {
      ...previous.model,
      entities: entities.map((e) => (e.mark ? { ...e, layer: "other" } : e)),
    },
  };

  replace(altered, plan);
  const missing = { ...previous, model: { ...previous.model, entities: [] } };
  replace(missing, plan);
  replace({ ...missing, only: {} }, plan);
  const record = previous.edits[0];
  const a = record.additions[0];
  replace(
    {
      ...previous,
      edits: [
        { ...record, additions: [{ id: "@layers/A", handle: a.handle }, a, { ...a, id: "later" }] },
      ],
    },
    plan,
  );
  replace(previous, { ...plan, statements: [{ kind: "erase", handles: [a.handle] }] });
  const big = fixture();
  big.model.entities = Array.from({ length: 3500 }, (_, i) => ({
    kind: "line",
    handle: (i + 0x1000).toString(16),
  }));
  index(big);

  for (const read of [
    previous,
    await ts.dwgEditor.read(readFileSync(new URL("../test/workshop.dwg", import.meta.url))),
    await ts.dxfEditor.read(encoder.encode(ts.toDXF(permit))),
    await ts.dwgEditor.read(ts.toDWG(permit)),
  ]) {
    const idx = index(read);
    const handles = [...idx.byHandle.keys()];
    check(
      "editReach",
      {
        statements: [
          { kind: "move", handles },
          { kind: "erase", handles },
        ],
      },
      idx,
    );
    const kinds = new Set();

    for (const at of idx.byHandle.values()) {
      if (at.kind !== "entity" || kinds.has(at.entity.kind)) continue;
      kinds.add(at.entity.kind);
      check("fileKind", at.entity);
      check("markHash", at.entity);
    }
  }

  for (const entity of [
    {
      kind: "hatch",
      pattern: "SOLID",
      loops: [
        {
          points: [
            [1, 2],
            [3, 4],
          ],
          edges: [{}],
          flags: 1,
        },
      ],
    },
    { kind: "multileader", roots: [], block: { name: "A", at: [1, 2], extra: 10 } },
    { kind: "image", at: [0.123456789, 4], path: "relative.png" },
    { kind: "underlay", page: 2, hidden: true },
    { kind: "leader", note: "AB", arrowhead: "OPEN" },
    { kind: "wipeout", points: [[1, 2]] },
    { kind: "body", layer: "One", handle: "00B", other: 123 },
  ])
    check("markHash", entity);

  // Operations on fields must not read geometry, attachments, or a
  // drawing's unrelated getters. Inherited enumerable lists do count.
  const unexpected = () => {
    throw new Error("unrelated property read");
  };

  check("fileKind", {
    kind: "line",
    get points() {
      return unexpected();
    },
  });
  check("addsNothing", {
    additions: {
      model: [
        {
          get kind() {
            return unexpected();
          },
        },
      ],
    },
    get statements() {
      return unexpected();
    },
  });
  check(
    "writesAdditions",
    {
      get edits() {
        return unexpected();
      },
    },
    next,
  );
  let reads = 0;

  const key = {
    get kind() {
      reads++;

      return "line";
    },
  };

  assert.equal(api.fileKind(key), "LINE");
  const actualReads = reads;
  reads = 0;
  ts.fileKind(key);
  assert.equal(actualReads, reads);
  assert.equal(api.addsNothing(project([], Object.create({ inherited: [{}] }))), false);
  const calls = count("file");
  assert.equal(api.fileKind(new Proxy({ kind: "table" }, {})), "ACAD_TABLE");
  assert.equal(count("file"), calls);

  const refused = reachAPI((symbol, input, ...args) =>
    JSON.parse(decoder.decode(input)).op === "reach" ? undefined : call(symbol, input, ...args),
  );

  const sequence = [];

  const fallback = refused.reachOf(x, steps[0], (h) => {
    sequence.push(h);

    return h === "2";
  });

  assert.deepEqual(sequence, called);
  assert.deepEqual(fallback, answers);
  const disabled = reachAPI(() => undefined);
  assert.deepEqual(disabled.replacement(previous, plan), ts.replacement(previous, plan));
  assert.equal(disabled.placeId(undefined, 1), "@model/1");
  assert.ok(retries > 0);

  for (const bad of ["", "{", "{}", '{"op":"unknown"}', '{"op":"file","kind":"\\ud800"}']) {
    assert.equal(call("tsdraft_reach", encoder.encode(bad), 64, true)?.length ?? 0, 0);
  }

  console.log("Checked reach, additions and marks", Object.fromEntries(hits), "retries", retries);
}
