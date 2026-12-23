// Live previews skip inapplicable operations, while a writer still refuses
// the same plan. Fail here if a successful comparison used the JS fallback.
import assert from "node:assert/strict";
import { checkDrawingRead, checkEdit, editedRead, editPreview } from "../src/index.ts";
import { previewAPI } from "./preview.mjs";

export function checkPreviewLive(call, read, previous, plan) {
  const fallback = () => assert.fail("The native preview declined a supported edit");
  let hits = 0;

  const api = previewAPI(
    (name, ...args) => {
      const data = call(name, ...args);

      if (name === "tsdraft_output" && data?.length > 4) hits++;

      return data;
    },
    { checkDrawingRead, checkEdit, editedRead: fallback, editPreview: fallback },
  );

  function compare(input, statements, extra = {}) {
    const edit = {
      format: 0,
      name: plan.name,
      file: plan.file,
      sha256: input.sha256,
      statements,
      ...extra,
    };

    assert.deepEqual(checkEdit(edit), []);
    const before = hits;
    const expected = editPreview(input, edit);
    const actual = api.editPreview(input, edit);
    assert.deepEqual(actual, expected);
    const edited = api.editedRead(input, edit);
    assert.deepEqual(edited, editedRead(input, edit));
    assert.equal(edited === input, expected.edited === input);
    assert.equal(actual.edited === input, expected.edited === input);

    if (expected.edited === input) {
      assert.equal(actual.drawn, input);
    }

    const saved = JSON.stringify(input);
    assert.deepEqual(
      api.editPreviewJSON(saved, JSON.stringify(edit)),
      editPreview(JSON.parse(saved), JSON.parse(JSON.stringify(edit))),
    );

    assert.equal(hits, before + 3, "Both live projections and the saved plan reached Blood");

    return actual;
  }

  const [first, second, third] = read.model.entities;
  const move = { kind: "move", handles: [first.handle], transform: { by: [1, 2] } };
  const missing = { kind: "change", handle: second.handle, changes: { layer: "missing" } };
  const frozen = { kind: "layer", name: "0", changes: { frozen: true } };
  const conflict = { kind: "erase", handles: [first.handle] };
  const badPath = { kind: "xref", name: "BASE", changes: { path: "bad.dxf" } };

  const host = {
    ...read,
    xrefs: [
      { overlay: false, name: "BASE", path: "before.dwg", handle: "AB11" },
      { overlay: false, name: "GRID", path: "grid.dwg", handle: "AB12" },
    ],
  };

  compare(read, [move], {
    units: undefined,
    sheets: undefined,
    only: undefined,
    ratio: undefined,
    additions: undefined,
    revision: undefined,
    workbooks: undefined,
  });
  compare(read, [
    { ...move, transform: { ...move.transform, scale: undefined, rotate: undefined } },
    { kind: "change", handle: second.handle, changes: { color: 5, lineweight: undefined } },
  ]);
  compare(previous, [], { additions: undefined });
  compare(read, [], {
    additions: {
      ...plan.additions,
      layouts: Object.assign(Object.create(null), plan.additions.layouts),
      definitions: Object.assign(Object.create(null), plan.additions.definitions),
    },
  });

  const same = compare(read, [
    { kind: "change", handle: first.handle, changes: { layer: first.layer } },
  ]);

  assert.notEqual(same.edited.model.entities[0], first);
  assert.equal(same.drawn.model.entities[0], same.edited.model.entities[0]);
  assert.equal(same.edited.model.entities[1], second);

  compare(host, [badPath]);
  compare(host, [badPath, move]);

  // A lone surrogate rejects its statement only. A literal escape or
  // replacement character stays in the applied path exactly as supplied,
  // including when another statement in the same edit needs a live tag.
  const literal = { ...badPath, name: "GRID", changes: { path: "grid\ufffd\\ud800.dwg" } };

  for (const path of [
    "site\ud800.dwg",
    "site\udc00.dwg",
    "site\ufffd.dwg",
    "site\\ud800.dwg",
    "site😊.dwg",
  ]) {
    const step = { ...badPath, changes: { path } };

    for (const statements of [[step], [step, literal, move]]) {
      const edit = { format: 0, file: plan.file, name: plan.name, sha256: host.sha256, statements };
      const before = hits;
      const result = api.editedRead(host, edit);
      const expected = editedRead(host, edit);
      assert.deepEqual(result, expected);
      assert.equal(result === host, expected === host);
      assert.deepEqual(api.editPreview(host, edit), editPreview(host, edit));
      assert.equal(hits, before + 2);
    }
  }

  compare(read, [missing, frozen]);
  compare(read, [move, conflict]);
  const mixed = compare(read, [move, missing]);
  assert.equal(mixed.edited.model.entities[1], second);
  assert.equal(mixed.drawn.model.entities[0], mixed.edited.model.entities[0]);

  const copy = (handles) => ({ kind: "copy", handles, transform: { by: [10, 0] } });
  compare(read, [copy([first.handle, first.handle, third.handle])]);
  compare(read, [copy(["FFFFFFF", second.handle])]);
  const header = { ...read.header };
  delete header.handseed;
  compare({ ...read, header }, [copy([first.handle]), missing]);
  compare({ ...read, header }, [move], { additions: plan.additions });
  const prior = previous.model.entities.find((e) => e.mark?.id === "wall");
  compare(previous, [copy([prior.handle])], { additions: plan.additions });

  // The snapshot boundary must neither observe an accessor nor repair
  // an invalid UTF-16 name before the reference reader sees it.
  const guarded = previewAPI(() => assert.fail("unsafe native edit"), {
    checkDrawingRead,
    checkEdit,
    editedRead: (source, edit) => {
      assert.equal(edit, unsafe);

      return source;
    },
  });

  let unsafe = { ...plan, unknown: undefined };
  assert.equal(guarded.editedRead(host, unsafe), host);
  unsafe = { ...plan, statements: [{ ...move, transform: { by: [1, 2], unknown: undefined } }] };
  assert.equal(guarded.editedRead(host, unsafe), host);
  unsafe = {
    ...plan,
    statements: new Proxy([], { ownKeys: () => assert.fail("preview observed the proxy") }),
  };
  assert.equal(guarded.editedRead(host, unsafe), host);
  unsafe = {
    ...plan,
    statements: [{ ...badPath, name: "BA\udc00SE", changes: { path: "site\ud800.dwg" } }],
  };
  assert.equal(guarded.editedRead(host, unsafe), host);
  Object.defineProperty(unsafe, "statements", {
    get: () => assert.fail("preview observed the edit accessor"),
  });
  assert.equal(guarded.editedRead(host, unsafe), host);

  return compare;
}
